// SPDX-License-Identifier: AGPL-3.0-or-later

import * as fs from "node:fs";
import * as path from "node:path";

import type { SimpleGit } from "simple-git";

import {
  isUpstreamRewritten,
  readBranchWorktree,
  readSyncUpstream,
  type SyncUpstream
} from "@/backend/queries/branchSyncState";
import type { WorktreeReader } from "@/backend/queries/loadBranches";
import { otherOperationOf, rebaseStateDirOf } from "@/backend/queries/operationState";
import { type ActionPayload, GIT_SYNC_BRANCH_METHODS } from "@/backend/types";
import { resolveGitDirs } from "@/backend/utils/gitDirs";
import {
  type GitCommandRecorder,
  type GitExitResult,
  runGitAllowingExitCodes
} from "@/backend/utils/gitRunner";
import { isSafeBranchName, LOCAL_PREFIX } from "@/backend/utils/localRefs";
import { toGitQueryError } from "@/backend/utils/queryError";

const FULL_HASH = /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/i;
const REMOTE_PREFIX = "refs/remotes/";
const GIT_ENV = { GIT_TERMINAL_PROMPT: "0", GIT_EDITOR: "true" } as const;

export type SyncBranchInput = ActionPayload<"syncBranch"> & {
  repo: string;
  /** Resolved git binary path (`config.gitPath()`). */
  binary: string;
  recordGitCommand?: GitCommandRecorder;
  /** The worktree list reader; without one, `git worktree list` answers. */
  readWorktrees?: WorktreeReader;
};

type SyncContext = {
  git: SimpleGit;
  repo: string;
  binary: string;
  record?: GitCommandRecorder;
};

async function text(key: string, ...args: string[]): Promise<string> {
  const { t } = await import("@/l10n");
  return t(key, ...args);
}

function gitReason(error: unknown): string {
  const { stderr, message } = toGitQueryError(error, "Git refused");
  return (stderr ?? message).trim();
}

function isFile(candidate: string): boolean {
  try {
    return fs.statSync(candidate).isFile();
  } catch {
    return false;
  }
}

/** `origin/main` for `refs/remotes/origin/main`, as a person names the upstream. */
function upstreamLabel(upstream: string): string {
  return upstream.startsWith(REMOTE_PREFIX) ? upstream.slice(REMOTE_PREFIX.length) : upstream;
}

function run(
  ctx: SyncContext,
  label: string,
  args: string[],
  allowedExitCodes: readonly number[] = []
): Promise<GitExitResult> {
  return runGitAllowingExitCodes(ctx.git, {
    label: `syncBranch.${label}`,
    kind: "action",
    args,
    repo: ctx.repo,
    binary: ctx.binary,
    env: GIT_ENV,
    record: ctx.record,
    allowedExitCodes
  });
}

async function readTip(ctx: SyncContext, ref: string): Promise<string> {
  const { stdout } = await run(ctx, "tip", [
    "rev-parse",
    "--verify",
    "--quiet",
    "--end-of-options",
    `${ref}^{commit}`
  ]);
  const hash = stdout.trim().toLowerCase();
  if (!FULL_HASH.test(hash)) throw new Error(`"${ref}" is not an existing commit.`);
  return hash;
}

/** A plain push of the one branch to its upstream's remote and name. Hooks stay on. */
async function pushUpstream(ctx: SyncContext, branch: string, upstream: SyncUpstream) {
  await run(ctx, "push", [
    "push",
    "--porcelain",
    upstream.upstreamRemote,
    `${LOCAL_PREFIX}${branch}:${upstream.upstreamRemoteRef}`
  ]);
}

async function fastForward(
  ctx: SyncContext,
  branch: string,
  upstream: SyncUpstream,
  worktreePath: string | null
) {
  if (worktreePath !== null) {
    // In that folder, so its files and index move with the branch. Git stops
    // rather than overwriting a file with uncommitted changes.
    await run(ctx, "fastForward", ["-C", worktreePath, "merge", "--ff-only", upstream.upstream]);
    return;
  }
  // No worktree has the branch: a local fetch moves only its name, and Git
  // refuses anything but a fast-forward.
  await run(ctx, "fastForward", [
    "fetch",
    "--no-tags",
    ".",
    `${upstream.upstream}:${LOCAL_PREFIX}${branch}`
  ]);
}

/** The unmerged paths, NUL-separated so no path needs quoting. Empty when unreadable. */
async function readUnmerged(ctx: SyncContext, worktreePath: string): Promise<string[]> {
  try {
    const { stdout } = await run(ctx, "unmerged", [
      "-C",
      worktreePath,
      "diff",
      "--name-only",
      "--diff-filter=U",
      "-z"
    ]);
    return stdout.split("\0").filter((name) => name !== "");
  } catch {
    return [];
  }
}

async function rebaseOnto(ctx: SyncContext, worktreePath: string, upstream: SyncUpstream) {
  try {
    await run(ctx, "rebase", ["-C", worktreePath, "rebase", upstream.upstream]);
  } catch (error: unknown) {
    const { gitDir } = resolveGitDirs(worktreePath);
    // No rebase state: Git refused before it began, so nothing is half done.
    if (rebaseStateDirOf(gitDir) === null) throw error;
    const files = await readUnmerged(ctx, worktreePath);
    await run(ctx, "rebaseAbort", ["-C", worktreePath, "rebase", "--abort"]);
    throw new Error(
      files.length > 0
        ? await text("error.syncRebaseConflict", files.join(", "))
        : await text("error.syncRebaseFailed", gitReason(error))
    );
  }
}

/**
 * The name to hand to `git merge`: Git writes it into the merge commit's
 * subject, so the short name (`origin/main`) is what belongs in history.
 * But a local branch or a tag with that name shadows the remote-tracking
 * ref, so the short name is used only when it resolves to exactly the
 * upstream's full name; otherwise the full name merges the right commit
 * with an uglier subject. The message itself stays Git's, so `merge.log`,
 * `merge.suppressDest` and the user's hooks keep working.
 */
async function mergeRef(ctx: SyncContext, worktreePath: string, upstream: SyncUpstream) {
  const short = upstreamLabel(upstream.upstream);
  if (short === upstream.upstream || short.startsWith("-")) return upstream.upstream;
  try {
    // No `--end-of-options`: `rev-parse` echoes it back as an output line.
    const { stdout } = await run(ctx, "mergeRef", [
      "-C",
      worktreePath,
      "rev-parse",
      "--symbolic-full-name",
      short
    ]);
    return stdout.trim() === upstream.upstream ? short : upstream.upstream;
  } catch {
    return upstream.upstream;
  }
}

async function mergeFrom(ctx: SyncContext, worktreePath: string, upstream: SyncUpstream) {
  try {
    await run(ctx, "merge", [
      "-C",
      worktreePath,
      "merge",
      "--no-edit",
      await mergeRef(ctx, worktreePath, upstream)
    ]);
  } catch (error: unknown) {
    const { gitDir } = resolveGitDirs(worktreePath);
    if (!isFile(path.join(gitDir, "MERGE_HEAD"))) throw error;
    const files = await readUnmerged(ctx, worktreePath);
    await run(ctx, "mergeAbort", ["-C", worktreePath, "merge", "--abort"]);
    throw new Error(
      files.length > 0
        ? await text("error.syncMergeConflict", files.join(", "))
        : await text("error.syncMergeFailed", gitReason(error))
    );
  }
}

/** Rebase or merge in the branch's worktree, then push. A refused push keeps the local result. */
async function integrateAndPush(
  ctx: SyncContext,
  input: SyncBranchInput,
  upstream: SyncUpstream,
  worktreePath: string
) {
  const { gitDir } = resolveGitDirs(worktreePath);
  if (rebaseStateDirOf(gitDir) !== null || otherOperationOf(gitDir) !== null) {
    throw new Error(await text("error.syncOperationInProgress"));
  }
  const { stdout } = await run(ctx, "status", [
    "-C",
    worktreePath,
    "status",
    "--porcelain",
    "-z",
    "--untracked-files=normal"
  ]);
  if (stdout !== "") throw new Error(await text("error.syncWorktreeDirty"));

  if (input.method === "rebase") await rebaseOnto(ctx, worktreePath, upstream);
  else await mergeFrom(ctx, worktreePath, upstream);

  try {
    await pushUpstream(ctx, input.branchName, upstream);
  } catch (error: unknown) {
    const key =
      input.method === "rebase" ? "error.syncRebasedNotPushed" : "error.syncMergedNotPushed";
    throw new Error(await text(key, upstreamLabel(upstream.upstream), gitReason(error)));
  }
}

/**
 * Does the one sync step that was chosen for a branch. Everything is read
 * again first: a branch without an upstream on a remote, one whose pushes go
 * to another remote, and tips that moved since the question was asked all
 * stop without changing anything. A rebase or merge that conflicts is
 * undone, so the branch, the index and the files are as before. There is no
 * force and no `--no-verify` anywhere in this file.
 */
export async function syncBranch(git: SimpleGit, input: SyncBranchInput): Promise<void> {
  if (!isSafeBranchName(input.branchName)) {
    throw new Error(await text("error.syncNoBranch", String(input.branchName)));
  }
  if (!GIT_SYNC_BRANCH_METHODS.includes(input.method)) {
    throw new Error(`Unsupported sync method "${String(input.method)}".`);
  }
  if (!FULL_HASH.test(input.localHash) || !FULL_HASH.test(input.upstreamHash)) {
    throw new Error("A sync needs the full hashes of both branch tips.");
  }
  const ctx: SyncContext = {
    git,
    repo: input.repo,
    binary: input.binary,
    record: input.recordGitCommand
  };
  const read = await readSyncUpstream(git, input.repo, input.branchName, input.recordGitCommand);
  if (read.kind === "missing") {
    throw new Error(await text("error.syncNoBranch", input.branchName));
  }
  if (read.kind !== "remote") {
    throw new Error(await text("error.syncNoUpstream", input.branchName));
  }
  const { upstream } = read;
  if (
    input.method !== "fastForward" &&
    upstream.pushRemote !== null &&
    upstream.pushRemote !== upstream.upstreamRemote
  ) {
    throw new Error(
      await text("error.syncPushElsewhere", upstream.pushRemote, upstream.upstreamRemote)
    );
  }

  const localRef = LOCAL_PREFIX + input.branchName;
  const [localHash, upstreamHash] = await Promise.all([
    readTip(ctx, localRef),
    readTip(ctx, upstream.upstream)
  ]);
  if (
    localHash !== input.localHash.toLowerCase() ||
    upstreamHash !== input.upstreamHash.toLowerCase()
  ) {
    throw new Error(await text("error.syncChangedMeanwhile"));
  }

  if (
    input.method !== "fastForward" &&
    (await isUpstreamRewritten(
      git,
      input.repo,
      input.binary,
      localRef,
      upstream.upstream,
      input.recordGitCommand
    ))
  ) {
    throw new Error(await text("error.syncRewritten", upstreamLabel(upstream.upstream)));
  }

  const worktree = await readBranchWorktree(
    git,
    input.repo,
    input.branchName,
    input.recordGitCommand,
    input.readWorktrees
  );
  const worktreePath = worktree?.path ?? null;

  if (input.method === "fastForward") {
    await fastForward(ctx, input.branchName, upstream, worktreePath);
    return;
  }
  if (input.method === "push") {
    await pushUpstream(ctx, input.branchName, upstream);
    return;
  }
  if (worktreePath === null) {
    throw new Error(await text("error.syncNotCheckedOut", input.branchName));
  }
  await integrateAndPush(ctx, input, upstream, worktreePath);
}
