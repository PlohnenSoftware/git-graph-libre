// SPDX-License-Identifier: AGPL-3.0-or-later

import type { SimpleGit } from "simple-git";

import type { WorktreeReader } from "@/backend/queries/loadBranches";
import { otherOperationOf, rebaseStateDirOf } from "@/backend/queries/operationState";
import { parseGitVersion, parseMergeTreeOutput } from "@/backend/queries/rebasePrediction";
import { loadWorktrees } from "@/backend/queries/worktrees";
import type {
  BranchSyncStateKind,
  BranchSyncStateResult,
  GitWorktree,
  QueryResult
} from "@/backend/types";
import { resolveGitDirs } from "@/backend/utils/gitDirs";
import {
  type GitCommandRecorder,
  type GitExitResult,
  runGitAllowingExitCodes,
  runGitRaw
} from "@/backend/utils/gitRunner";
import { isSafeBranchName, LOCAL_PREFIX } from "@/backend/utils/localRefs";
import { toGitQueryError } from "@/backend/utils/queryError";

const FIELD_SEPARATOR = "\u0000";
const FORMAT = [
  "%(refname)",
  "%(upstream)",
  "%(upstream:remotename)",
  "%(upstream:remoteref)",
  "%(push:remotename)"
].join("%00");
const FULL_HASH = /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/i;
const GIT_ENV = { GIT_TERMINAL_PROMPT: "0" } as const;
/** `merge-tree --write-tree` arrived in Git 2.38; without it conflicts stay unknown. */
const MERGE_TREE_MIN = { major: 2, minor: 38 } as const;

export type BranchSyncStateInput = {
  repo: string;
  branch: string;
  /** Resolved git binary path (`config.gitPath()`), for the exit-code reads. */
  binary: string;
  recordGitCommand?: GitCommandRecorder;
  /** The worktree list reader; without one, `git worktree list` answers. */
  readWorktrees?: WorktreeReader;
};

/** A branch's upstream on a remote, with the names a fetch and a push need. */
export type SyncUpstream = {
  /** The upstream's full local ref, such as `refs/remotes/origin/main`. */
  upstream: string;
  upstreamRemote: string;
  /** The branch's full ref on that remote, such as `refs/heads/main`. */
  upstreamRemoteRef: string;
  pushRemote: string | null;
};

export type SyncUpstreamRead =
  | { kind: "missing" }
  | { kind: "noUpstream" }
  | { kind: "local"; upstream: string }
  | { kind: "remote"; upstream: SyncUpstream };

type ExitContext = {
  git: SimpleGit;
  repo: string;
  binary: string;
  record?: GitCommandRecorder;
};

function nullIfEmpty(value: string | undefined): string | null {
  return value === undefined || value === "" ? null : value;
}

async function syncError(key: string, ...args: string[]): Promise<Error> {
  // `@/l10n` needs the `vscode` module, so it loads on the failure path only.
  const { t } = await import("@/l10n");
  return new Error(t(key, ...args));
}

/**
 * Reads a branch's upstream in one `for-each-ref` call. The pattern matches
 * whole path segments, so `refs/heads/feat` also lists `refs/heads/feat/x`:
 * the row is matched on its full refname.
 */
export async function readSyncUpstream(
  git: SimpleGit,
  repo: string,
  branch: string,
  record?: GitCommandRecorder
): Promise<SyncUpstreamRead> {
  const refname = LOCAL_PREFIX + branch;
  const stdout = await runGitRaw(git, {
    label: "branchSyncState.upstream",
    args: ["for-each-ref", `--format=${FORMAT}`, refname],
    repo,
    record
  });
  const row = stdout
    .split("\n")
    .map((line) => line.split(FIELD_SEPARATOR))
    .find((fields) => fields[0] === refname);
  if (row === undefined) return { kind: "missing" };
  const upstream = nullIfEmpty(row[1]);
  if (upstream === null) return { kind: "noUpstream" };
  const remote = nullIfEmpty(row[2]);
  const remoteRef = nullIfEmpty(row[3]);
  if (remote === null || remote === "." || remoteRef === null) {
    return { kind: "local", upstream };
  }
  return {
    kind: "remote",
    upstream: {
      upstream,
      upstreamRemote: remote,
      upstreamRemoteRef: remoteRef,
      pushRemote: nullIfEmpty(row[4])
    }
  };
}

/**
 * The worktree that has `branch` checked out, or null when none has. Throws
 * when the list cannot be read: nobody then knows where a rebase would run.
 */
export async function readBranchWorktree(
  git: SimpleGit,
  repo: string,
  branch: string,
  record?: GitCommandRecorder,
  readWorktrees?: WorktreeReader
): Promise<GitWorktree | null> {
  const read = readWorktrees ?? loadWorktrees;
  const result = await read(git, repo, record);
  if (result.error !== null) throw new Error(result.error.message);
  return result.value.find((worktree) => worktree.branch === branch) ?? null;
}

/**
 * Runs one Git command whose non-zero exits can be answers. Output text is
 * never read for meaning: Git translates it, so exit codes decide (FG4).
 */
function runExit(
  ctx: ExitContext,
  label: string,
  args: string[],
  allowedExitCodes: readonly number[] = []
): Promise<GitExitResult> {
  return runGitAllowingExitCodes(ctx.git, {
    label: `branchSyncState.${label}`,
    args,
    repo: ctx.repo,
    binary: ctx.binary,
    env: GIT_ENV,
    record: ctx.record,
    allowedExitCodes
  });
}

async function readTip(ctx: ExitContext, ref: string): Promise<string> {
  const { stdout } = await runExit(ctx, "tip", [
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

/**
 * Fetches the one upstream branch. A branch the remote deleted still has its
 * old remote-tracking ref here, so a failed fetch is checked against
 * `ls-remote --exit-code`: only its exit code 2 means "gone". Any other
 * failure keeps the fetch's own error.
 */
async function fetchUpstream(ctx: ExitContext, upstream: SyncUpstream): Promise<boolean> {
  try {
    await runExit(ctx, "fetch", [
      "fetch",
      "--no-tags",
      upstream.upstreamRemote,
      upstream.upstreamRemoteRef
    ]);
    return false;
  } catch (fetchError: unknown) {
    try {
      const listed = await runExit(
        ctx,
        "lsRemote",
        ["ls-remote", "--exit-code", upstream.upstreamRemote, upstream.upstreamRemoteRef],
        [2]
      );
      if (listed.exitCode === 2) return true;
    } catch {
      // The fetch's error below is the one that says what happened.
    }
    throw fetchError instanceof Error ? fetchError : new Error(String(fetchError));
  }
}

/**
 * Whether the remote branch was rewritten. The fork point is the last state
 * of the remote-tracking ref that the local branch is built on; normally it
 * is still part of that ref. No fork point (exit 1, for example with the
 * reflog gone) reads as a normal branch.
 */
async function wasRewritten(
  ctx: ExitContext,
  localRef: string,
  upstream: string
): Promise<boolean> {
  const fork = await runExit(
    ctx,
    "forkPoint",
    ["merge-base", "--fork-point", "--end-of-options", upstream, localRef],
    [1]
  );
  const point = fork.stdout.trim().toLowerCase();
  if (fork.exitCode !== 0 || !FULL_HASH.test(point)) return false;
  const ancestor = await runExit(
    ctx,
    "isAncestor",
    ["merge-base", "--is-ancestor", "--end-of-options", point, upstream],
    [1]
  );
  return ancestor.exitCode === 1;
}

/**
 * The rewritten check on its own, for the sync action: a push of a branch
 * whose remote was rewritten can look like a fast-forward to the server
 * and bring removed commits back, so the action refuses it too.
 */
export function isUpstreamRewritten(
  git: SimpleGit,
  repo: string,
  binary: string,
  localRef: string,
  upstream: string,
  record?: GitCommandRecorder
): Promise<boolean> {
  return wasRewritten({ git, repo, binary, record }, localRef, upstream);
}

function parseCount(stdout: string, what: string): number {
  const value = Number.parseInt(stdout.trim(), 10);
  if (!Number.isSafeInteger(value) || value < 0 || String(value) !== stdout.trim()) {
    throw new Error(`Unexpected ${what} count "${stdout.trim()}".`);
  }
  return value;
}

async function readCounts(
  ctx: ExitContext,
  localRef: string,
  upstream: string
): Promise<{ ahead: number; behind: number }> {
  const { stdout } = await runExit(ctx, "counts", [
    "rev-list",
    "--left-right",
    "--count",
    "--end-of-options",
    `${localRef}...${upstream}`
  ]);
  const [ahead = "", behind = ""] = stdout.trim().split(/\s+/);
  return {
    ahead: parseCount(ahead, "ahead"),
    behind: parseCount(behind, "behind")
  };
}

async function readMergeCommits(ctx: ExitContext, localRef: string, upstream: string) {
  const { stdout } = await runExit(ctx, "mergeCommits", [
    "rev-list",
    "--merges",
    "--count",
    "--end-of-options",
    `${upstream}..${localRef}`
  ]);
  return parseCount(stdout, "merge commit");
}

/** One config value read as "rebase it": true, false, or null when unset or unreadable. */
async function readRebaseConfig(ctx: ExitContext, key: string): Promise<boolean | null> {
  const { stdout, exitCode } = await runExit(ctx, "config", ["config", "--get", key], [1]);
  if (exitCode !== 0) return null;
  const value = stdout.trim().toLowerCase();
  if (value === "true" || value === "merges" || value === "interactive") return true;
  if (value === "false") return false;
  return null;
}

/** What `git pull` would pick: `branch.<name>.rebase`, then `pull.rebase`, else a merge. */
async function readPreferredMethod(ctx: ExitContext, branch: string) {
  const own = await readRebaseConfig(ctx, `branch.${branch}.rebase`);
  if (own !== null) return own ? ("rebase" as const) : ("merge" as const);
  const pull = await readRebaseConfig(ctx, "pull.rebase");
  return pull === true ? ("rebase" as const) : ("merge" as const);
}

async function supportsMergeTree(ctx: ExitContext): Promise<boolean> {
  try {
    const { stdout } = await runExit(ctx, "version", ["--version"]);
    const version = parseGitVersion(stdout);
    if (version === null) return false;
    return (
      version.major > MERGE_TREE_MIN.major ||
      (version.major === MERGE_TREE_MIN.major && version.minor >= MERGE_TREE_MIN.minor)
    );
  } catch {
    return false;
  }
}

/**
 * The files a merge of the two tips would conflict in, from
 * `merge-tree --write-tree`, which touches no file. Null when Git is too old
 * or the answer cannot be read: unknown, never "no conflicts".
 */
async function readMergeConflicts(
  ctx: ExitContext,
  localRef: string,
  upstream: string
): Promise<string[] | null> {
  if (!(await supportsMergeTree(ctx))) return null;
  try {
    const run = await runExit(
      ctx,
      "mergeTree",
      [
        "-c",
        "core.quotePath=false",
        "merge-tree",
        "--write-tree",
        "-z",
        "--name-only",
        "--no-messages",
        localRef,
        upstream
      ],
      [1]
    );
    return parseMergeTreeOutput(run.stdout, run.exitCode)?.conflictFiles ?? null;
  } catch {
    return null;
  }
}

/** Whether one worktree is clean; null when the read failed, which blocks like dirty. */
async function readWorktreeClean(ctx: ExitContext, worktreePath: string): Promise<boolean | null> {
  try {
    const { stdout } = await runExit(ctx, "status", [
      "-C",
      worktreePath,
      "status",
      "--porcelain",
      "-z",
      "--untracked-files=normal"
    ]);
    return stdout === "";
  } catch {
    return null;
  }
}

function operationIn(worktreePath: string): BranchSyncStateResult["operation"] {
  try {
    const { gitDir } = resolveGitDirs(worktreePath);
    if (rebaseStateDirOf(gitDir) !== null) return "rebase";
    return otherOperationOf(gitDir);
  } catch {
    // A worktree whose folder is gone: the clean read below fails too, and
    // an unknown state blocks a rebase or merge like a dirty one.
    return null;
  }
}

function emptyResult(): BranchSyncStateResult {
  return {
    state: null,
    ahead: 0,
    behind: 0,
    upstream: null,
    upstreamRemote: null,
    upstreamRemoteRef: null,
    pushRemote: null,
    pushElsewhere: false,
    worktreePath: null,
    localHash: null,
    upstreamHash: null,
    preferredMethod: "merge",
    mergeConflictFiles: null,
    worktreeClean: null,
    operation: null,
    mergeCommits: 0,
    error: null
  };
}

function kindOf(ahead: number, behind: number): BranchSyncStateKind {
  if (ahead === 0 && behind === 0) return "upToDate";
  if (ahead === 0) return "behind";
  if (behind === 0) return "ahead";
  return "diverged";
}

/**
 * Fetches the branch's one upstream branch, then says where the branch
 * stands. The fetch is the only change this read makes: it moves the
 * remote-tracking ref, as every fetch does, and brings no tags. A rewritten
 * remote branch and a push remote that differs from the upstream's are
 * reported, never acted on.
 */
export async function branchSyncState(
  git: SimpleGit,
  input: BranchSyncStateInput
): Promise<QueryResult<"branchSyncState">> {
  const result = emptyResult();
  const ctx: ExitContext = {
    git,
    repo: input.repo,
    binary: input.binary,
    record: input.recordGitCommand
  };
  try {
    if (!isSafeBranchName(input.branch)) {
      throw await syncError("error.syncNoBranch", String(input.branch));
    }
    const read = await readSyncUpstream(git, input.repo, input.branch, input.recordGitCommand);
    if (read.kind === "missing") throw await syncError("error.syncNoBranch", input.branch);
    if (read.kind === "noUpstream") return { ...result, state: "noUpstream" };
    if (read.kind === "local") {
      return { ...result, state: "localUpstream", upstream: read.upstream };
    }
    const { upstream } = read;
    result.upstream = upstream.upstream;
    result.upstreamRemote = upstream.upstreamRemote;
    result.upstreamRemoteRef = upstream.upstreamRemoteRef;
    result.pushRemote = upstream.pushRemote;
    result.pushElsewhere =
      upstream.pushRemote !== null && upstream.pushRemote !== upstream.upstreamRemote;

    const worktree = await readBranchWorktree(
      git,
      input.repo,
      input.branch,
      input.recordGitCommand,
      input.readWorktrees
    );
    result.worktreePath = worktree?.path ?? null;

    if (await fetchUpstream(ctx, upstream)) {
      return { ...result, state: "remoteBranchGone" };
    }

    const localRef = LOCAL_PREFIX + input.branch;
    const [counts, localHash, upstreamHash] = await Promise.all([
      readCounts(ctx, localRef, upstream.upstream),
      readTip(ctx, localRef),
      readTip(ctx, upstream.upstream)
    ]);
    result.ahead = counts.ahead;
    result.behind = counts.behind;
    result.localHash = localHash;
    result.upstreamHash = upstreamHash;

    if (counts.ahead > 0) {
      result.mergeCommits = await readMergeCommits(ctx, localRef, upstream.upstream);
      if (await wasRewritten(ctx, localRef, upstream.upstream)) {
        return { ...result, state: "rewritten" };
      }
    }

    const state = kindOf(counts.ahead, counts.behind);
    if (state === "diverged") {
      result.preferredMethod = await readPreferredMethod(ctx, input.branch);
      result.mergeConflictFiles = await readMergeConflicts(ctx, localRef, upstream.upstream);
      if (result.worktreePath !== null) {
        result.operation = operationIn(result.worktreePath);
        result.worktreeClean = await readWorktreeClean(ctx, result.worktreePath);
      }
    }
    return { ...result, state };
  } catch (error: unknown) {
    return {
      ...result,
      state: null,
      error: toGitQueryError(error, `Unable to read the sync state of ${input.branch}.`)
    };
  }
}
