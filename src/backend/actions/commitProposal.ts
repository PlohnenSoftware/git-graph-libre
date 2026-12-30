// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * The Git work of a commit an agent proposed (AT19): build the tree the
 * exact hunks make on HEAD, show Git's own diff of it, and, for the person's
 * click only, commit that tree through an index of its own.
 *
 * The temporary index is seeded from the recorded HEAD with replace refs
 * ignored, the shown patch is applied exactly (no whitespace fixing, no
 * ignored whitespace), and an ordinary `git commit` on that index runs
 * hooks and signing as the person's own. Git runs in the worktree folder
 * with no ambient `GIT_*` variables besides the index file, so hooks see
 * what an ordinary commit would show them. The real index is never the
 * commit's index and no work-tree file is written. A proposal whose files
 * already hold staged work is refused; after a commit, entries that held
 * only the old HEAD follow to the new one (marks included), and anything
 * that could not follow, or that a hook changed beyond what was shown, is
 * reported in the result instead of failing a commit that already exists.
 */

import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";

import type { SimpleGit } from "simple-git";

import { GIT_TIMEOUT_MS, hardenedArgs, hardenedEnvironment } from "@/agent/git";
import {
  buildPatch,
  type CommitFile,
  type CommitHunk,
  type CommitStartRefusal,
  commitIndexConflict,
  type FileMode,
  type IndexStage,
  parseProposalFiles
} from "@/agent/proposal";
import { ALLOWED_GIT_ENVIRONMENT, createSimpleGit } from "@/backend/gitClient";
import { otherOperationOf, rebaseStateDirOf } from "@/backend/queries/operationState";
import { resolveGitDirs } from "@/backend/utils/gitDirs";
import {
  GitCommandError,
  type GitCommandRecorder,
  runGitWithEnv,
  runGitWithTimeout
} from "@/backend/utils/gitRunner";

export type CommitProposalInput = {
  repo: string;
  /** Resolved git binary path (`config.gitPath()` in the window). */
  binary: string;
  /** The HEAD the hunks were made against; null before the first commit. */
  head: string | null;
  files: readonly CommitFile[];
};

export type CommitProposalRunInput = CommitProposalInput & {
  message: string;
  /** The branch the dialog named; checked again here when given. */
  branch?: string | null;
  /** The tree the dialog showed; the rebuilt tree must still be this one. */
  tree?: string;
  /**
   * The caller's last checks (tools on, trust, worktree, operation, branch,
   * HEAD, files and policy together), run here immediately before
   * `git commit`. Throws a {@link CommitRefusalError} to refuse.
   */
  beforeCommit?: () => Promise<void>;
};

/** The tree the hunks make, and Git's own diff of it as the files to show. */
export type CheckedCommitPatch = { tree: string; files: CommitFile[] };

export type CommitProposalResult = {
  /** The new commit, full ID. */
  commit: string;
  /** The tree the commit actually holds. */
  tree: string;
  /** The tree that was shown: the recorded HEAD plus exactly the shown patch. */
  shownTree: string;
  /** Files a hook changed beyond what was shown; empty when there were none. */
  hookFiles: string[];
  /** Whether a hook changed the message that was shown. */
  messageChanged: boolean;
  /** Proposed files whose real-index entry could not follow the commit. */
  indexFiles: string[];
  /** What the person should be told about a commit that was still made. */
  warnings: string[];
};

/** A refusal before anything was committed, with its desk reason. */
export class CommitRefusalError extends Error {
  readonly reason: CommitStartRefusal;

  constructor(reason: CommitStartRefusal, message: string) {
    super(message);
    this.name = "CommitRefusalError";
    this.reason = reason;
    Object.setPrototypeOf(this, CommitRefusalError.prototype);
  }
}

/** Exact application, whatever `apply.*` configuration says. */
const APPLY_FLAGS: readonly string[] = [
  "--whitespace=nowarn",
  "--no-ignore-whitespace",
  "--no-ignore-space-change"
];

function scratch(): { dir: string; index: string; patch: string; message: string } {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "ggl-commit-"));
  return {
    dir,
    index: path.join(dir, "index"),
    patch: path.join(dir, "patch"),
    message: path.join(dir, "message")
  };
}

function removeScratch(dir: string): void {
  fs.rmSync(dir, { recursive: true, force: true });
}

type RunOnIndex = (label: string, args: readonly string[]) => Promise<string>;

/** One hardened, time-limited Git read (or scratch-index write) for a check. */
function checkGit(
  input: CommitProposalInput,
  index: string,
  record?: GitCommandRecorder
): RunOnIndex {
  return (label, args) =>
    runGitWithTimeout({
      label,
      kind: "query",
      args: hardenedArgs(args),
      repo: input.repo,
      binary: input.binary,
      timeoutMs: GIT_TIMEOUT_MS,
      extraEnv: { ...hardenedEnvironment(), GIT_INDEX_FILE: index, GIT_NO_REPLACE_OBJECTS: "1" },
      record
    });
}

/** Seeds the scratch index from HEAD and applies the patch to it, exactly. */
async function seedAndApply(
  run: RunOnIndex,
  head: string | null,
  patchFile: string,
  applyLabel: string
): Promise<{ headTree: string; tree: string }> {
  if (head === null) await run("commitProposal.readTree", ["read-tree", "--empty"]);
  else await run("commitProposal.readTree", ["read-tree", head]);
  const headTree = (await run("commitProposal.headTree", ["write-tree"])).trim();
  await run(applyLabel, ["apply", "--cached", ...APPLY_FLAGS, patchFile]);
  const tree = (await run("commitProposal.writeTree", ["write-tree"])).trim();
  if (tree === headTree) throw new Error("This plan changes nothing.");
  return { headTree, tree };
}

type DiffChunk = {
  file: CommitFile;
  oldMode: string | null;
  newMode: string | null;
  hunks: CommitHunk[];
  current: CommitHunk | null;
};

/**
 * Git's own diff of HEAD against the scratch tree, read back as the files
 * to show. Where the hunks landed, which modes changed and which files
 * went with them are then Git's words, never the header an agent claimed.
 */
function parseShownDiff(diff: string, files: readonly CommitFile[]): CommitFile[] {
  const headerOf = (file: CommitFile) =>
    `diff --git a/${file.oldPath ?? file.newPath} b/${file.newPath ?? file.oldPath}`;
  const byHeader = new Map(files.map((file) => [headerOf(file), file]));
  const chunks = new Map<CommitFile, DiffChunk>();
  let chunk: DiffChunk | null = null;
  const lines = diff.split("\n");
  for (const [at, line] of lines.entries()) {
    if (line.startsWith("diff --git ")) {
      const file = byHeader.get(line);
      if (file === undefined || chunks.has(file)) {
        throw new Error(
          "The hunks change a file the plan does not name. Make a new plan from diff."
        );
      }
      chunk = { file, oldMode: null, newMode: null, hunks: [], current: null };
      chunks.set(file, chunk);
      continue;
    }
    if (chunk === null) {
      if (line !== "") throw new Error("Git's diff of the plan could not be read.");
      continue;
    }
    if (line.startsWith("@@ ")) {
      chunk.current = { header: line, lines: [] };
      chunk.hunks.push(chunk.current);
      continue;
    }
    if (chunk.current !== null) {
      if (line === "" && at === lines.length - 1) continue;
      chunk.current.lines.push(line);
      continue;
    }
    if (line.startsWith("Binary files")) {
      const name = chunk.file.newPath ?? chunk.file.oldPath;
      throw new Error(`"${name}" is binary; exact hunks cannot show it.`);
    }
    if (line.startsWith("new file mode ")) chunk.newMode = line.slice("new file mode ".length);
    else if (line.startsWith("deleted file mode ")) {
      chunk.oldMode = line.slice("deleted file mode ".length);
    } else if (line.startsWith("old mode ")) chunk.oldMode = line.slice("old mode ".length);
    else if (line.startsWith("new mode ")) chunk.newMode = line.slice("new mode ".length);
    else if (
      line.startsWith("rename from ") &&
      line.slice("rename from ".length) !== chunk.file.oldPath
    ) {
      throw new Error("The hunks rename a file the plan does not name. Make a new plan from diff.");
    } else if (
      line.startsWith("rename to ") &&
      line.slice("rename to ".length) !== chunk.file.newPath
    ) {
      throw new Error("The hunks rename a file the plan does not name. Make a new plan from diff.");
    }
  }
  if (chunks.size !== files.length) {
    throw new Error("The hunks do not make the change they name. Make a new plan from diff.");
  }
  const shown = files.map((file) => {
    const found = chunks.get(file) as DiffChunk;
    return {
      ...file,
      oldMode: file.oldPath === null ? null : ((found.oldMode as FileMode | null) ?? file.oldMode),
      newMode: file.newPath === null ? null : ((found.newMode as FileMode | null) ?? file.newMode),
      hunks: found.hunks
    };
  });
  const checked = parseProposalFiles(shown);
  if (typeof checked === "string") throw new Error(checked);
  buildPatch(checked);
  return checked;
}

async function shownFiles(
  run: RunOnIndex,
  headTree: string,
  files: readonly CommitFile[]
): Promise<CommitFile[]> {
  const diff = await run("commitProposal.diff", [
    "-c",
    "core.quotePath=false",
    "-c",
    "color.ui=false",
    "-c",
    "diff.mnemonicPrefix=false",
    "diff",
    "--no-ext-diff",
    "--no-textconv",
    "--cached",
    "--find-renames",
    "--unified=3",
    headTree,
    "--"
  ]);
  return parseShownDiff(diff, files);
}

/**
 * Builds the tree the shown hunks make on HEAD and reads Git's diff of it
 * back. Only a scratch index outside the repository is applied to; HEAD
 * and the real index do not move (the built blobs and trees stay as
 * unreachable objects, as with any trial merge). Throws Git's refusal
 * when the hunks do not apply exactly as named.
 */
export async function checkCommitPatch(
  input: CommitProposalInput,
  record?: GitCommandRecorder
): Promise<CheckedCommitPatch> {
  const files = scratch();
  try {
    fs.writeFileSync(files.patch, buildPatch(input.files), "utf8");
    const run = checkGit(input, files.index, record);
    const { headTree, tree } = await seedAndApply(
      run,
      input.head,
      files.patch,
      "commitProposal.check"
    );
    return { tree, files: await shownFiles(run, headTree, input.files) };
  } finally {
    removeScratch(files.dir);
  }
}

type StageEntry = IndexStage & { tag: string };

/** The entries of an index by path, with their `ls-files -v` marks. */
export function parseStage(output: string): Map<string, StageEntry[]> {
  const byPath = new Map<string, StageEntry[]>();
  for (const record of output.split("\0")) {
    if (record === "") continue;
    const tab = record.indexOf("\t");
    if (tab === -1) continue;
    const fields = record.slice(0, tab).split(" ");
    const [tag, mode, oid, stage] =
      fields.length === 4 ? fields : ["H", fields[0], fields[1], fields[2]];
    const file = record.slice(tab + 1);
    if (mode === undefined || oid === undefined || stage === undefined) continue;
    const known = byPath.get(file) ?? [];
    known.push({ tag, mode, oid, stage });
    byPath.set(file, known);
  }
  return byPath;
}

function onlyEntry(entries: readonly StageEntry[] | undefined): StageEntry | null {
  return entries?.length === 1 && entries[0].stage === "0" ? entries[0] : null;
}

/**
 * What every Git process of the commit runs with: the person's own
 * environment without ambient `GIT_*` variables (which could point Git, and
 * then its hooks, at another repository), plus only the index this run
 * means. The repository is found from the working folder, as Git would.
 */
function commitEnvironment(indexFile: string | undefined): Record<string, string | undefined> {
  const dropped = Object.keys(process.env)
    .filter((name) => {
      const key = name.toUpperCase();
      return key.startsWith("GIT_") && !ALLOWED_GIT_ENVIRONMENT.includes(key);
    })
    .map((name) => [name, undefined] as const);
  return {
    ...Object.fromEntries(dropped),
    LC_ALL: "C",
    GIT_TERMINAL_PROMPT: "0",
    GIT_EDITOR: "true",
    GIT_NO_REPLACE_OBJECTS: "1",
    GIT_INDEX_FILE: indexFile
  };
}

/**
 * Commits exactly the shown hunks. The caller has already refused a moved
 * HEAD, a changed file, staged work in the same place, a running operation
 * and a forbidden policy; the caller's `beforeCommit` then repeats those
 * checks here, immediately before `git commit`, and HEAD and the branch
 * are read once more after it. The small gap Git leaves before it reads
 * HEAD itself stays (the README says so). Throws with Git's words when the
 * patch, a hook or signing refuses, and a {@link CommitRefusalError} when a
 * check here refuses; once the commit exists it is always returned, with
 * warnings for an index that could not follow or a hook that changed more.
 */
export async function runCommitProposal(
  input: CommitProposalRunInput,
  record?: GitCommandRecorder
): Promise<CommitProposalResult> {
  const repo = path.resolve(input.repo);
  const { gitDir } = resolveGitDirs(repo);
  const git: SimpleGit = createSimpleGit({ baseDir: repo, binary: input.binary, trimmed: false });
  const files = scratch();
  const run = (label: string, args: string[], env: Record<string, string | undefined>) =>
    runGitWithEnv(git, { label, kind: "action", args, repo, binary: input.binary, env, record });
  const onScratch: RunOnIndex = (label, args) =>
    run(label, [...args], commitEnvironment(files.index));
  const onReal: RunOnIndex = (label, args) => run(label, [...args], commitEnvironment(undefined));

  try {
    if (fs.existsSync(path.join(gitDir, "index.lock"))) {
      throw new Error(
        "The index is locked (index.lock exists), so no commit was made. Finish the Git command that holds it, or remove the stale lock, then ask for the commit again."
      );
    }
    fs.writeFileSync(files.patch, buildPatch(input.files), "utf8");
    const message = input.message.endsWith("\n") ? input.message : `${input.message}\n`;
    fs.writeFileSync(files.message, message, "utf8");

    const realBefore = parseStage(
      await onReal("commitProposal.realIndex", ["ls-files", "-v", "-s", "-z"])
    );
    const conflict = commitIndexConflict(input.files, realBefore);
    if (conflict !== null) {
      throw new CommitRefusalError("staged", `"${conflict}" already holds staged work.`);
    }

    const { tree } = await seedAndApply(onScratch, input.head, files.patch, "commitProposal.apply");
    if (input.tree !== undefined && tree !== input.tree) {
      throw new CommitRefusalError("patch", "The hunks no longer make the tree that was shown.");
    }

    await input.beforeCommit?.();

    if (fs.existsSync(path.join(gitDir, "index.lock"))) {
      throw new Error(
        "The index is locked (index.lock exists), so no commit was made. Finish the Git command that holds it, or remove the stale lock, then ask for the commit again."
      );
    }
    const inProgress =
      rebaseStateDirOf(gitDir) !== null ||
      otherOperationOf(gitDir) !== null ||
      fs.existsSync(path.join(gitDir, "sequencer", "todo")) ||
      fs.existsSync(path.join(gitDir, "BISECT_LOG"));
    if (inProgress) {
      throw new CommitRefusalError("operation", "An operation is in progress in this worktree.");
    }
    const headNow = (
      await onScratch("commitProposal.head", [
        "rev-parse",
        "--verify",
        "--quiet",
        "--end-of-options",
        "HEAD^{commit}"
      ]).catch((error: unknown) => {
        if (error instanceof GitCommandError && input.head === null) return "";
        throw error;
      })
    ).trim();
    if ((headNow || null) !== input.head) {
      throw new CommitRefusalError("head", "HEAD has moved.");
    }
    if (input.branch !== undefined) {
      const branchNow = (
        await onScratch("commitProposal.branch", ["symbolic-ref", "--quiet", "HEAD"]).catch(
          (error: unknown) => {
            if (error instanceof GitCommandError && error.record.error?.exitCode === 1) return "";
            throw error;
          }
        )
      ).trim();
      if ((branchNow || null) !== input.branch) {
        throw new CommitRefusalError("branch", "Another branch is checked out.");
      }
    }

    await onScratch("commitProposal.commit", [
      "-c",
      "i18n.commitEncoding=UTF-8",
      "commit",
      "--cleanup=verbatim",
      "--no-edit",
      "--no-verbose",
      "-F",
      files.message
    ]);
    const commit = (await onReal("commitProposal.newHead", ["rev-parse", "HEAD"])).trim();
    return await finishCommit(input, { onScratch, onReal, commit, shownTree: tree, message });
  } finally {
    removeScratch(files.dir);
  }
}

type Finish = {
  onScratch: RunOnIndex;
  onReal: RunOnIndex;
  commit: string;
  shownTree: string;
  message: string;
};

/**
 * What happens once the commit exists: compare it with what was shown and
 * move the real index entries that held only the old HEAD. The real index
 * is read again here, never from before the hooks, and an entry that no
 * longer holds the old HEAD keeps its staged blob. Nothing here throws:
 * the commit is reported with warnings instead of as a failure.
 */
async function finishCommit(
  input: CommitProposalRunInput,
  { onScratch, onReal, commit, shownTree, message }: Finish
): Promise<CommitProposalResult> {
  const warnings: string[] = [];
  let tree = shownTree;
  let hookFiles: string[] = [];
  let messageChanged = false;
  try {
    tree = (await onReal("commitProposal.newTree", ["rev-parse", "HEAD^{tree}"])).trim();
    if (tree !== shownTree) {
      const names = await onReal("commitProposal.hookDiff", [
        "diff",
        "--name-only",
        "-z",
        shownTree,
        tree
      ]);
      hookFiles = names.split("\0").filter(Boolean);
      warnings.push(`A hook changed more than was shown: ${hookFiles.join(", ")}.`);
    }
    const raw = await onReal("commitProposal.newMessage", ["cat-file", "commit", "HEAD"]);
    const split = raw.indexOf("\n\n");
    messageChanged = split !== -1 && raw.slice(split + 2) !== message;
    if (messageChanged) warnings.push("A hook changed the commit message.");
  } catch {
    warnings.push("The new commit could not be compared with what was shown.");
  }

  const left: string[] = [];
  try {
    const fresh = parseStage(
      await onReal("commitProposal.realIndexAfter", ["ls-files", "-v", "-s", "-z"])
    );
    const made = parseStage(
      await onScratch("commitProposal.newIndex", ["ls-files", "-v", "-s", "-z"])
    );
    const heldHead = (name: string | null, oid: string | null, mode: string | null): boolean => {
      if (name === null) return true;
      const entry = onlyEntry(fresh.get(name));
      if (oid === null) return entry === null && fresh.get(name) === undefined;
      return entry?.oid === oid && entry.mode === mode;
    };
    const update = (label: string, args: string[]) =>
      onReal(label, ["--literal-pathspecs", "update-index", ...args]);
    for (const file of input.files) {
      if (file.oldPath === null || file.oldPath === file.newPath) continue;
      if (!heldHead(file.oldPath, file.baseOid, file.baseMode)) {
        left.push(file.oldPath);
        continue;
      }
      try {
        await update("commitProposal.followRemove", ["--force-remove", "--", file.oldPath]);
      } catch {
        left.push(file.oldPath);
      }
    }
    for (const file of input.files) {
      if (file.newPath === null) continue;
      const heldOnlyHead =
        file.newPath === file.oldPath
          ? heldHead(file.newPath, file.baseOid, file.baseMode)
          : fresh.get(file.newPath) === undefined;
      const entry = onlyEntry(made.get(file.newPath));
      if (!heldOnlyHead || entry === null) {
        left.push(file.newPath);
        continue;
      }
      try {
        await update("commitProposal.followAdd", [
          "--add",
          "--cacheinfo",
          `${entry.mode},${entry.oid},${file.newPath}`
        ]);
        const marked = file.newPath === file.oldPath ? file.newPath : file.oldPath;
        const tag = marked === null ? undefined : onlyEntry(fresh.get(marked))?.tag;
        if (tag === "S") {
          await update("commitProposal.followSkip", ["--skip-worktree", "--", file.newPath]);
        } else if (tag !== undefined && tag !== tag.toUpperCase()) {
          await update("commitProposal.followAssume", ["--assume-unchanged", "--", file.newPath]);
        }
      } catch {
        left.push(file.newPath);
      }
    }
  } catch {
    for (const file of input.files) left.push(file.newPath ?? (file.oldPath as string));
  }
  const indexFiles = [...new Set(left)];
  if (indexFiles.length > 0) {
    warnings.push(`The index could not follow the commit for ${indexFiles.join(", ")}.`);
  }
  return { commit, tree, shownTree, hookFiles, messageChanged, indexFiles, warnings };
}
