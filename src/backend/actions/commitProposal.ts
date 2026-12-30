// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * The Git work of a commit an agent proposed (AT19): check that exact hunks
 * apply to HEAD, and, for the person's click only, commit them through an
 * index of their own. The temporary index is seeded from the recorded HEAD,
 * the shown patch is applied with `apply --cached`, and an ordinary
 * `git commit` on that index runs hooks and signing as the person's own.
 * The real index is never the commit's index and no work-tree file is
 * written; after the commit, real-index entries that held only the old HEAD
 * move to the new one, and entries with staged work keep their blob.
 */

import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";

import type { SimpleGit } from "simple-git";

import { GIT_TIMEOUT_MS, hardenedArgs, hardenedEnvironment } from "@/agent/git";
import { buildPatch, type CommitFile } from "@/agent/proposal";
import { createSimpleGit } from "@/backend/gitClient";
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

export type CommitProposalRunInput = CommitProposalInput & { message: string };

export type CommitProposalResult = {
  /** The new commit, full ID. */
  commit: string;
  /** Its tree: the recorded HEAD plus exactly the shown patch. */
  tree: string;
};

/* The empty tree is read from Git (an empty scratch index), never spelled out. */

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

/** One hardened, time-limited Git read (or scratch-index write) for a check. */
function checkGit(input: CommitProposalInput, index: string, record?: GitCommandRecorder) {
  return (args: readonly string[], label: string) =>
    runGitWithTimeout({
      label,
      kind: "query",
      args: hardenedArgs(args),
      repo: input.repo,
      binary: input.binary,
      timeoutMs: GIT_TIMEOUT_MS,
      extraEnv: { ...hardenedEnvironment(), GIT_INDEX_FILE: index },
      record
    });
}

async function seedIndex(
  run: (args: readonly string[], label: string) => Promise<string>,
  head: string | null
): Promise<void> {
  if (head === null) await run(["read-tree", "--empty"], "commitProposal.readTree");
  else await run(["read-tree", head], "commitProposal.readTree");
}

/**
 * Whether the shown hunks apply to HEAD. Applies nothing: the index is a
 * scratch file outside the repository and `--check` writes no blob.
 * Throws Git's refusal when they do not apply.
 */
export async function checkCommitPatch(
  input: CommitProposalInput,
  record?: GitCommandRecorder
): Promise<void> {
  const files = scratch();
  try {
    fs.writeFileSync(files.patch, buildPatch(input.files), "utf8");
    const run = checkGit(input, files.index, record);
    await seedIndex(run, input.head);
    await run(["apply", "--cached", "--check", files.patch], "commitProposal.check");
  } finally {
    removeScratch(files.dir);
  }
}

type StageEntry = { mode: string; oid: string; stage: string };

/** The stage-0 entries of an index by path; unmerged paths keep every stage. */
function parseStage(output: string): Map<string, StageEntry[]> {
  const byPath = new Map<string, StageEntry[]>();
  for (const record of output.split("\0")) {
    if (record === "") continue;
    const tab = record.indexOf("\t");
    if (tab === -1) continue;
    const [mode, oid, stage] = record.slice(0, tab).split(" ");
    const file = record.slice(tab + 1);
    if (mode === undefined || oid === undefined || stage === undefined) continue;
    const known = byPath.get(file) ?? [];
    known.push({ mode, oid, stage });
    byPath.set(file, known);
  }
  return byPath;
}

function onlyEntry(entries: StageEntry[] | undefined): StageEntry | null {
  return entries?.length === 1 && entries[0].stage === "0" ? entries[0] : null;
}

/**
 * Commits exactly the shown hunks. The caller has already refused a moved
 * HEAD, a changed file, a running operation and a forbidden policy; HEAD is
 * read once more here, last, and the small gap Git leaves before it reads
 * HEAD itself stays (the README says so). Throws with Git's words when the
 * patch, a hook or signing refuses; HEAD then has not moved by this run,
 * except where a hook itself moved it.
 */
export async function runCommitProposal(
  input: CommitProposalRunInput,
  record?: GitCommandRecorder
): Promise<CommitProposalResult> {
  const repo = path.resolve(input.repo);
  const { gitDir, commonDir } = resolveGitDirs(repo);
  const git: SimpleGit = createSimpleGit({ baseDir: repo, binary: input.binary, trimmed: false });
  const files = scratch();
  const pinned = {
    GIT_DIR: gitDir,
    GIT_COMMON_DIR: commonDir,
    GIT_WORK_TREE: repo,
    LC_ALL: "C",
    GIT_TERMINAL_PROMPT: "0",
    GIT_EDITOR: "true"
  };
  const run = (label: string, args: string[], env: Record<string, string>) =>
    runGitWithEnv(git, { label, kind: "action", args, repo, binary: input.binary, env, record });
  const onScratch = (label: string, args: string[]) =>
    run(label, args, { ...pinned, GIT_INDEX_FILE: files.index });
  // The real index by its usual name, whatever the ambient one says.
  const realIndex = path.join(gitDir, "index");
  const onReal = (label: string, args: string[]) =>
    run(label, args, { ...pinned, GIT_INDEX_FILE: realIndex });

  try {
    fs.writeFileSync(files.patch, buildPatch(input.files), "utf8");
    const message = input.message.endsWith("\n") ? input.message : `${input.message}\n`;
    fs.writeFileSync(files.message, message, "utf8");

    // The real index before anything moves: what staged work there is.
    const realBefore = parseStage(
      await onReal("commitProposal.realIndex", ["ls-files", "--stage", "-z"])
    );
    for (const file of input.files) {
      for (const name of [file.oldPath, file.newPath]) {
        if (name !== null && (realBefore.get(name)?.length ?? 0) > 1) {
          throw new Error(`"${name}" has unresolved conflicts.`);
        }
      }
    }

    if (input.head === null) await onScratch("commitProposal.readTree", ["read-tree", "--empty"]);
    else await onScratch("commitProposal.readTree", ["read-tree", input.head]);
    const headTree = (await onScratch("commitProposal.headTree", ["write-tree"])).trim();
    await onScratch("commitProposal.apply", ["apply", "--cached", files.patch]);
    const tree = (await onScratch("commitProposal.writeTree", ["write-tree"])).trim();
    if (tree === headTree) throw new Error("This plan changes nothing.");

    // HEAD last, then the commit at once: the parent Git picks is this HEAD.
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
    if ((headNow || null) !== input.head) throw new Error("HEAD has moved.");

    await onScratch("commitProposal.commit", [
      "-c",
      "i18n.commitEncoding=UTF-8",
      "commit",
      "--cleanup=verbatim",
      "-F",
      files.message
    ]);
    const commit = (await onReal("commitProposal.newHead", ["rev-parse", "HEAD"])).trim();

    // Entries that held only the old HEAD follow it; staged blobs stay.
    const newTree = parseStage(
      await onScratch("commitProposal.newIndex", ["ls-files", "--stage", "-z"])
    );
    for (const file of input.files) {
      const untouched = (name: string | null, oid: string | null, mode: string | null) => {
        if (name === null) return true;
        const entry = onlyEntry(realBefore.get(name));
        if (oid === null) return entry === null && realBefore.get(name) === undefined;
        return entry?.oid === oid && entry.mode === mode;
      };
      if (file.oldPath !== null && file.oldPath !== file.newPath) {
        if (untouched(file.oldPath, file.baseOid, file.baseMode)) {
          await onReal("commitProposal.followRemove", [
            "update-index",
            "--force-remove",
            "--",
            file.oldPath
          ]);
        }
      }
      if (file.newPath === null) continue;
      const heldOnlyHead =
        file.newPath === file.oldPath
          ? untouched(file.newPath, file.baseOid, file.baseMode)
          : realBefore.get(file.newPath) === undefined;
      if (!heldOnlyHead) continue;
      const entry = onlyEntry(newTree.get(file.newPath));
      if (entry === null) continue;
      await onReal("commitProposal.followAdd", [
        "update-index",
        "--add",
        "--cacheinfo",
        `${entry.mode},${entry.oid},${file.newPath}`
      ]);
    }
    return { commit, tree };
  } finally {
    removeScratch(files.dir);
  }
}
