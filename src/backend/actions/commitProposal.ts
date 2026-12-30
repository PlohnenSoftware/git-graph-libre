// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * The Git work of a commit an agent proposed (AT19): build the tree the
 * exact hunks make on HEAD, show Git's own diff of it, and, for the person's
 * click only, commit that tree through an index of its own.
 *
 * The temporary index is seeded from the recorded HEAD with replace refs
 * ignored, the shown patch is applied exactly (no whitespace fixing, no
 * ignored whitespace), and an ordinary `git commit` on that index runs
 * hooks and signing as the person's own. For that commit the index sits
 * directly in the Git folder and is named the way Git names its own
 * (`.git/ggl-index-<id>`, or the full path in a linked worktree), so a
 * hook that makes a repository of its own stages into that one, not into
 * this commit. Git runs in the worktree folder with no ambient `GIT_*`
 * variables besides the index file and the person's author and committer
 * identity, so hooks see what an ordinary commit would show them. The
 * real index is never the commit's index and no work-tree file is
 * written. A proposal whose files already hold staged work is refused;
 * after a commit, every path that differs between the old and the new
 * HEAD follows in the real index while its entry still holds only the
 * old HEAD (marks included) — the files a hook added or changed too —
 * and anything that could not follow, or that a hook changed beyond what
 * was shown, is reported in the result instead of failing a commit that
 * already exists.
 */

import { randomBytes } from "node:crypto";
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
  parseShownCommitFiles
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
   * The caller's last checks that have to wait for something (worktree,
   * operation, branch, HEAD, files and policy together), run here before
   * `git commit`. Throws a {@link CommitRefusalError} to refuse.
   */
  beforeCommit?: () => Promise<void>;
  /**
   * Whether agents may still commit here (the setting and the trust list).
   * Read synchronously as the very last thing before `git commit` is
   * spawned, with nothing waited for in between, so taking the permission
   * back at any earlier point still stops the commit. False refuses with
   * reason `trust`.
   */
  permitted?: () => boolean;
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
  /** Paths of the commit whose real-index entry could not follow it. */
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

/**
 * Seeds the scratch index from HEAD and applies the patch to it, exactly.
 * A change of kind has no patch form Git accepts, so its hunks are
 * applied as a plain content change and the new mode is then set on the
 * blob they made, all still on the scratch index.
 */
async function seedAndApply(
  run: RunOnIndex,
  head: string | null,
  files: readonly CommitFile[],
  patchFile: string,
  applyLabel: string
): Promise<{ headTree: string; tree: string }> {
  if (head === null) await run("commitProposal.readTree", ["read-tree", "--empty"]);
  else await run("commitProposal.readTree", ["read-tree", head]);
  const headTree = (await run("commitProposal.headTree", ["write-tree"])).trim();
  await run(applyLabel, ["apply", "--cached", ...APPLY_FLAGS, patchFile]);
  const kindChanged = files.filter(
    (file) =>
      file.newPath !== null &&
      file.oldMode !== null &&
      file.newMode !== null &&
      (file.oldMode === "120000") !== (file.newMode === "120000")
  );
  if (kindChanged.length > 0) {
    const applied = parseStage(await run("commitProposal.appliedIndex", ["ls-files", "-s", "-z"]));
    for (const file of kindChanged) {
      const entry = onlyEntry(applied.get(file.newPath as string));
      if (entry === null) throw new Error("The hunks do not make the change they name.");
      await run("commitProposal.kind", [
        "update-index",
        "--add",
        "--cacheinfo",
        `${file.newMode},${entry.oid},${file.newPath}`
      ]);
    }
  }
  const tree = (await run("commitProposal.writeTree", ["write-tree"])).trim();
  if (tree === headTree) throw new Error("This plan changes nothing.");
  return { headTree, tree };
}

/** One side of a file in Git's diff: a rename arrives as its two sides. */
type DiffSide = "only" | "old" | "new";

type DiffChunk = {
  file: CommitFile;
  side: DiffSide;
  oldMode: string | null;
  newMode: string | null;
  hunks: CommitHunk[];
  current: CommitHunk | null;
};

/** Every hunk line one side of a rename holds, signs still on them. */
function sideLines(chunk: DiffChunk): string[] {
  return chunk.hunks.flatMap((hunk) => hunk.lines);
}

/**
 * The hunks to show for a change Git read as a deletion and a new file —
 * a rename, or a file that becomes a link (or the other way) — paired
 * again by the name the plan gave them. Both sides holding the same
 * lines is a change of name or mode only, shown with no hunks.
 */
function pairedHunks(before: DiffChunk, after: DiffChunk): CommitHunk[] {
  const oldLines = sideLines(before);
  const newLines = sideLines(after);
  const unchanged =
    oldLines.length === newLines.length &&
    oldLines.every((line, at) => {
      const other = newLines[at];
      if (line.startsWith("\\") || other?.startsWith("\\")) return line === other;
      return line.startsWith("-") && other?.startsWith("+") && line.slice(1) === other.slice(1);
    });
  return unchanged ? [] : [...before.hunks, ...after.hunks];
}

/**
 * Git's own diff of HEAD against the scratch tree, read back as the files
 * to show. Where the hunks landed, which modes changed and which files
 * went with them are then Git's words, never the header an agent claimed.
 * The diff is read with rename detection off, so a move the plan names as
 * a deletion and a new file stays those two files, and a rename the plan
 * names arrives as a deletion and a new file that are paired here by the
 * plan's own names — never by a pairing Git guessed from like contents.
 */
function parseShownDiff(diff: string, files: readonly CommitFile[]): CommitFile[] {
  const headerOf = (name: string) => `diff --git a/${name} b/${name}`;
  const byHeader = new Map<string, { file: CommitFile; side: DiffSide }>();
  for (const file of files) {
    if (file.oldPath !== null && file.newPath !== null && file.oldPath !== file.newPath) {
      byHeader.set(headerOf(file.oldPath), { file, side: "old" });
      byHeader.set(headerOf(file.newPath), { file, side: "new" });
    } else {
      byHeader.set(headerOf(file.oldPath ?? (file.newPath as string)), { file, side: "only" });
    }
  }
  const chunks = new Map<CommitFile, DiffChunk[]>();
  let chunk: DiffChunk | null = null;
  const lines = diff.split("\n");
  for (const [at, line] of lines.entries()) {
    if (line.startsWith("diff --git ")) {
      const found = byHeader.get(line);
      const known = found === undefined ? undefined : chunks.get(found.file);
      // One name in one place can arrive twice, as a deletion and a new
      // file, when only its kind changes (a file becomes a link).
      const repeated =
        found?.side === "only"
          ? (known?.length ?? 0) >= 2
          : (known?.some((one) => one.side === found?.side) ?? false);
      if (found === undefined || repeated) {
        throw new Error("The hunks change a file the plan does not name.");
      }
      chunk = {
        file: found.file,
        side: found.side,
        oldMode: null,
        newMode: null,
        hunks: [],
        current: null
      };
      chunks.set(found.file, [...(known ?? []), chunk]);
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
    else if (line.startsWith("rename from ") || line.startsWith("rename to ")) {
      throw new Error("The hunks rename a file the plan does not name.");
    }
  }
  const shown = files.map((file) => {
    const found = chunks.get(file) ?? [];
    const renamed = file.oldPath !== null && file.newPath !== null && file.oldPath !== file.newPath;
    if (!renamed) {
      if (found.length === 2 && file.oldPath !== null && file.newPath !== null) {
        const before = found.find((one) => one.oldMode !== null) ?? (found[0] as DiffChunk);
        const after = found.find((one) => one !== before) as DiffChunk;
        return {
          ...file,
          oldMode: (before.oldMode as FileMode | null) ?? file.oldMode,
          newMode: (after.newMode as FileMode | null) ?? file.newMode,
          hunks: pairedHunks(before, after)
        };
      }
      if (found.length !== 1) {
        throw new Error("The hunks do not make the change they name.");
      }
      const [only] = found as [DiffChunk];
      return {
        ...file,
        oldMode: file.oldPath === null ? null : ((only.oldMode as FileMode | null) ?? file.oldMode),
        newMode: file.newPath === null ? null : ((only.newMode as FileMode | null) ?? file.newMode),
        hunks: only.hunks
      };
    }
    const before = found.find((one) => one.side === "old");
    const after = found.find((one) => one.side === "new");
    if (before === undefined || after === undefined || found.length !== 2) {
      throw new Error("The hunks do not make the change they name.");
    }
    return {
      ...file,
      oldMode: (before.oldMode as FileMode | null) ?? file.oldMode,
      newMode: (after.newMode as FileMode | null) ?? file.newMode,
      hunks: pairedHunks(before, after)
    };
  });
  const checked = parseShownCommitFiles(shown);
  if (typeof checked === "string") throw new Error(checked);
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
    "-c",
    "diff.suppressBlankEmpty=false",
    "diff",
    "--no-ext-diff",
    "--no-textconv",
    "--no-color",
    "--src-prefix=a/",
    "--dst-prefix=b/",
    "--text",
    "--no-renames",
    "--cached",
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
      input.files,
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
 * means. The person's `GIT_AUTHOR_*` and `GIT_COMMITTER_*` stay: they name
 * who the commit is by, as under an ordinary commit, and point Git
 * nowhere. The repository is found from the working folder, as Git would.
 */
function commitEnvironment(indexFile: string | undefined): Record<string, string | undefined> {
  const dropped = Object.keys(process.env)
    .filter((name) => {
      const key = name.toUpperCase();
      return (
        key.startsWith("GIT_") &&
        !ALLOWED_GIT_ENVIRONMENT.includes(key) &&
        !key.startsWith("GIT_AUTHOR_") &&
        !key.startsWith("GIT_COMMITTER_")
      );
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
 * Where the commit's index lives and how `GIT_INDEX_FILE` names it. The
 * file sits directly in the Git folder, and in an ordinary worktree its
 * name is the relative `.git/ggl-index-<id>` — the way Git itself names
 * `.git/index` for its hooks — so a hook that changes into a repository
 * of its own and stages there writes into that repository's folder, not
 * into this commit. In a linked worktree (and anywhere `.git` is not the
 * folder itself) Git names its index by the full path, and so does this.
 */
function commitIndex(repo: string, gitDir: string): { file: string; named: string } {
  const name = `ggl-index-${randomBytes(8).toString("hex")}`;
  const file = path.join(gitDir, name);
  const local = path.join(repo, ".git");
  let ordinary = false;
  try {
    ordinary =
      fs.statSync(local).isDirectory() &&
      (process.platform === "win32"
        ? path.resolve(gitDir).toLowerCase() === path.resolve(local).toLowerCase()
        : path.resolve(gitDir) === path.resolve(local));
  } catch {
    ordinary = false;
  }
  return { file, named: ordinary ? `.git/${name}` : file };
}

/**
 * Commits exactly the shown hunks. The caller has already refused a moved
 * HEAD, a changed file, staged work in the same place, a running operation
 * and a forbidden policy; the caller's `beforeCommit` then repeats those
 * checks here before `git commit`, HEAD and the branch are read once
 * more after it, and permission is read last, synchronously, before the
 * commit is spawned. The small gap Git leaves before it reads HEAD
 * itself stays (the README says so). Throws with Git's words when the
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
  const index = commitIndex(repo, gitDir);
  const run = (label: string, args: string[], env: Record<string, string | undefined>) =>
    runGitWithEnv(git, { label, kind: "action", args, repo, binary: input.binary, env, record });
  const onScratch: RunOnIndex = (label, args) =>
    run(label, [...args], commitEnvironment(index.named));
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

    const { tree } = await seedAndApply(
      onScratch,
      input.head,
      input.files,
      files.patch,
      "commitProposal.apply"
    );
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

    // Permission is read last and synchronously: nothing is waited for
    // between this read and the commit process it allows.
    if (input.permitted !== undefined && !input.permitted()) {
      throw new CommitRefusalError(
        "trust",
        "Agents may not propose changes to this repository any more."
      );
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
    // A post-commit hook may point HEAD at another branch; the commit was
    // made on the branch that was shown, so that ref names it.
    const madeOn = typeof input.branch === "string" && input.branch !== "" ? input.branch : "HEAD";
    const commit = (
      await onReal("commitProposal.newHead", [
        "rev-parse",
        "--verify",
        "--quiet",
        "--end-of-options",
        `${madeOn}^{commit}`
      ]).catch(() => onReal("commitProposal.newHead", ["rev-parse", "HEAD"]))
    ).trim();
    return await finishCommit(input, { onReal, commit, shownTree: tree, message });
  } finally {
    removeScratch(files.dir);
    fs.rmSync(index.file, { force: true });
    fs.rmSync(`${index.file}.lock`, { force: true });
  }
}

type Finish = {
  onReal: RunOnIndex;
  commit: string;
  shownTree: string;
  message: string;
};

type TreeEntry = { mode: string; oid: string };

/** Every leaf of a tree as `ls-tree -r -z` names it, by exact path. */
function parseTree(output: string): Map<string, TreeEntry> {
  const byPath = new Map<string, TreeEntry>();
  for (const record of output.split("\0")) {
    if (record === "") continue;
    const tab = record.indexOf("\t");
    if (tab === -1) continue;
    const [mode, , oid] = record.slice(0, tab).split(" ");
    if (mode !== undefined && oid !== undefined) byPath.set(record.slice(tab + 1), { mode, oid });
  }
  return byPath;
}

async function treeEntries(
  onReal: RunOnIndex,
  label: string,
  commit: string | null
): Promise<Map<string, TreeEntry>> {
  if (commit === null) return new Map();
  return parseTree(await onReal(label, ["ls-tree", "-r", "-z", "--full-tree", commit, "--"]));
}

/**
 * What happens once the commit exists: compare it with what was shown and
 * move the real index entries that held only the old HEAD. Every path
 * that differs between the old HEAD and the made commit is followed —
 * the proposed files and whatever a hook added, changed or deleted with
 * them, an amend from a post-commit hook included — so the person's next
 * commit does not carry the made one backwards. The real index is read
 * again here, never from before the hooks, and an entry that no longer
 * holds the old HEAD keeps its staged blob. Nothing here throws: the
 * commit is reported with warnings instead of as a failure.
 */
async function finishCommit(
  input: CommitProposalRunInput,
  { onReal, commit, shownTree, message }: Finish
): Promise<CommitProposalResult> {
  const warnings: string[] = [];
  let tree = shownTree;
  let hookFiles: string[] = [];
  let messageChanged = false;
  try {
    tree = (await onReal("commitProposal.newTree", ["rev-parse", `${commit}^{tree}`])).trim();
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
    const raw = await onReal("commitProposal.newMessage", ["cat-file", "commit", commit]);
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
    const before = await treeEntries(onReal, "commitProposal.oldTree", input.head);
    const after = await treeEntries(onReal, "commitProposal.madeTree", commit);
    const changed = [...new Set([...before.keys(), ...after.keys()])].filter((name) => {
      const old = before.get(name);
      const made = after.get(name);
      return old?.oid !== made?.oid || old?.mode !== made?.mode;
    });
    const heldOld = (name: string): boolean => {
      const old = before.get(name);
      if (old === undefined) return fresh.get(name) === undefined;
      const entry = onlyEntry(fresh.get(name));
      return entry?.oid === old.oid && entry.mode === old.mode;
    };
    // A sparse index holds whole folders as one entry; writing a file of
    // such a folder into it as it stands would leave the folder entry
    // beside the file and corrupt the next commit. Writing it expanded
    // (`index.sparse=false`) keeps one entry per file.
    const update = (label: string, args: string[]) =>
      onReal(label, ["-c", "index.sparse=false", "--literal-pathspecs", "update-index", ...args]);
    const renameSource = new Map(
      input.files
        .filter(
          (file) => file.oldPath !== null && file.newPath !== null && file.oldPath !== file.newPath
        )
        .map((file) => [file.newPath as string, file.oldPath as string])
    );
    for (const name of changed.filter((one) => !after.has(one))) {
      if (!heldOld(name)) {
        left.push(name);
        continue;
      }
      try {
        await update("commitProposal.followRemove", ["--force-remove", "--", name]);
      } catch {
        left.push(name);
      }
    }
    for (const name of changed.filter((one) => after.has(one))) {
      const entry = after.get(name) as TreeEntry;
      if (!heldOld(name)) {
        left.push(name);
        continue;
      }
      try {
        await update("commitProposal.followAdd", [
          "--add",
          "--cacheinfo",
          `${entry.mode},${entry.oid},${name}`
        ]);
        // The marks of a renamed file sit on its old name in the fresh
        // index. A lowercase tag is assume-unchanged, on any letter; `s`
        // carries both marks, and both are put back.
        const tag = onlyEntry(fresh.get(renameSource.get(name) ?? name))?.tag;
        if (tag?.toUpperCase() === "S") {
          await update("commitProposal.followSkip", ["--skip-worktree", "--", name]);
        }
        if (tag !== undefined && tag !== tag.toUpperCase()) {
          await update("commitProposal.followAssume", ["--assume-unchanged", "--", name]);
        }
      } catch {
        left.push(name);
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
