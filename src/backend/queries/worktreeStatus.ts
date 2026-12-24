// SPDX-License-Identifier: AGPL-3.0-or-later

import type { SimpleGit } from "simple-git";

import { type GitRun, MAX_WORKTREE_CHANGES, readWorktreeChanges } from "@/backend/actions/worktree";
import {
  type EngineStatusReader,
  engineStatusReader,
  statusOfCount,
  UNKNOWN_STATUS,
  WORKTREE_STATUS_ENGINE_CONCURRENCY,
  type WorktreeStatusGate
} from "@/backend/engine/worktreeStatus";
import type { WorktreeReader } from "@/backend/queries/loadBranches";
import { loadWorktrees } from "@/backend/queries/worktrees";
import type { GitWorktree, QueryResult, WorktreeChangeStatus } from "@/backend/types";
import { canonicalizePath } from "@/backend/utils/git";
import {
  type GitCommandRecorder,
  GitTimeoutError,
  runGitRaw,
  runGitWithTimeout
} from "@/backend/utils/gitRunner";
import { evalPromises, withTimeout } from "@/backend/utils/promise";

/** How long one worktree's read may take before its status says unknown. */
export const WORKTREE_STATUS_TIMEOUT_MS = 5000;

/**
 * How many worktrees Git reads at the same time; the rest wait for a slot. The
 * engine reads fewer: {@link WORKTREE_STATUS_ENGINE_CONCURRENCY}.
 */
export const WORKTREE_STATUS_CONCURRENCY = 3;

/** Without the gate's `backend` and `isVerified`, Git reads every worktree. */
type WorktreeStatusInput = WorktreeStatusGate & {
  repo: string;
  paths: string[];
  recordGitCommand?: GitCommandRecorder;
  /** The worktree list reader; without one, `git worktree list` answers. */
  readWorktrees?: WorktreeReader;
  /** The resolved Git binary; see {@link boundedRun}. */
  binary?: string;
  timeoutMs?: number;
};

/**
 * Runs a read's Git command, and rejects once it has taken `timeoutMs`. With
 * the Git binary known, the command is a process of its own, which is killed
 * then. Without it, the shared client runs the command, and giving up on it
 * leaves Git running.
 */
function boundedRun(git: SimpleGit, input: WorktreeStatusInput): GitRun {
  const { binary, timeoutMs = WORKTREE_STATUS_TIMEOUT_MS } = input;
  if (binary !== undefined) {
    return (command) => runGitWithTimeout({ ...command, binary, timeoutMs });
  }
  return (command) => {
    const expired = () => new GitTimeoutError(command.args, timeoutMs);
    return withTimeout(runGitRaw(git, command), timeoutMs, expired);
  };
}

/** Worktrees keyed by canonical path, so a path the webview sends matches however Git spelled it. */
async function listedByPath(worktrees: GitWorktree[]): Promise<Map<string, GitWorktree>> {
  const entries = await Promise.all(
    worktrees.map(async (worktree) => [await canonicalizePath(worktree.path), worktree] as const)
  );
  return new Map(entries);
}

/**
 * Reads one worktree: through the engine if it may, else with `git status`. A
 * read that fails or times out is unknown, because an empty answer is only
 * clean when the read succeeded.
 */
async function readStatus(
  git: SimpleGit,
  input: WorktreeStatusInput,
  fromEngine: EngineStatusReader | null,
  path: string
): Promise<WorktreeChangeStatus> {
  const { repo, recordGitCommand, timeoutMs = WORKTREE_STATUS_TIMEOUT_MS } = input;
  const status = await fromEngine?.(path, MAX_WORKTREE_CHANGES, timeoutMs);
  if (status) return status;
  try {
    const worktree = { repo, path, recordGitCommand };
    const { files, truncated } = await readWorktreeChanges(boundedRun(git, input), worktree);
    return statusOfCount(files.length, truncated);
  } catch {
    return UNKNOWN_STATUS;
  }
}

/**
 * The uncommitted-changes status of the given worktrees, read on demand when
 * the Worktrees popup opens (Y20 (a)). The worktrees are listed once, whatever
 * the number of paths. A few reads run at a time, each with a timeout, and the
 * next one starts as soon as any of them ends, so a slow worktree only holds
 * its own slot. Only a worktree Git lists, that is not stale or bare, is read:
 * anything else has no folder to inspect, so it is unknown rather than clean.
 */
export async function worktreeStatus(
  git: SimpleGit,
  input: WorktreeStatusInput
): Promise<QueryResult<"worktreeStatus">> {
  const readList = input.readWorktrees ?? loadWorktrees;
  const listing = await readList(git, input.repo, input.recordGitCommand);
  const listed: Map<string, GitWorktree> =
    listing.error === null ? await listedByPath(listing.value) : new Map();
  const fromEngine = engineStatusReader(input.repo, input);
  const statusOf = async (path: string) => {
    const target = listed.get(await canonicalizePath(path));
    if (target?.prunable !== null || target.bare) return UNKNOWN_STATUS;
    return readStatus(git, input, fromEngine, target.path);
  };
  const rows = await evalPromises(
    [...new Set(input.paths)],
    fromEngine === null ? WORKTREE_STATUS_CONCURRENCY : WORKTREE_STATUS_ENGINE_CONCURRENCY,
    async (path) => [path, await statusOf(path)] as const
  );
  return { statuses: Object.fromEntries(rows) };
}
