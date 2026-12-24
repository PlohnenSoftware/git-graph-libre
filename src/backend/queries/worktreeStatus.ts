// SPDX-License-Identifier: AGPL-3.0-or-later

import type { SimpleGit } from "simple-git";

import { type GitRun, readWorktreeChanges } from "@/backend/actions/worktree";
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
import { evalPromises } from "@/backend/utils/promise";

/** How long one worktree's read may take before its status says unknown. */
export const WORKTREE_STATUS_TIMEOUT_MS = 5000;

/** How many worktrees are read at the same time; the rest wait for a slot. */
export const WORKTREE_STATUS_CONCURRENCY = 3;

const UNKNOWN: WorktreeChangeStatus = { state: "unknown", count: 0, truncated: false };

type WorktreeStatusInput = {
  repo: string;
  paths: string[];
  recordGitCommand?: GitCommandRecorder;
  /** The worktree list reader; without one, `git worktree list` answers. */
  readWorktrees?: WorktreeReader;
  /** The resolved Git binary; see {@link boundedRun}. */
  binary?: string;
  timeoutMs?: number;
};

function toStatus(changes: { files: string[]; truncated: boolean }): WorktreeChangeStatus {
  const { files, truncated } = changes;
  if (files.length === 0 && !truncated) return { state: "clean", count: 0, truncated: false };
  return { state: "dirty", count: files.length, truncated };
}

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
    let timer: ReturnType<typeof setTimeout> | undefined;
    const expired = new Promise<never>((_, reject) => {
      timer = setTimeout(() => reject(new GitTimeoutError(command.args, timeoutMs)), timeoutMs);
    });
    return Promise.race([runGitRaw(git, command), expired]).finally(() => clearTimeout(timer));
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
 * Reads one path. Only a worktree Git lists, that is not stale or bare, is
 * read: anything else has no folder to inspect, so it is unknown rather than
 * clean. So is a read that fails or times out: an empty answer is only clean
 * when the read succeeded.
 */
async function statusOf(
  git: SimpleGit,
  input: WorktreeStatusInput,
  listed: Map<string, GitWorktree>,
  path: string
): Promise<WorktreeChangeStatus> {
  const target = listed.get(await canonicalizePath(path));
  if (target?.prunable !== null || target.bare) return UNKNOWN;
  try {
    const { repo, recordGitCommand } = input;
    const worktree = { repo, path: target.path, recordGitCommand };
    return toStatus(await readWorktreeChanges(boundedRun(git, input), worktree));
  } catch {
    return UNKNOWN;
  }
}

/**
 * The uncommitted-changes status of the given worktrees, read on demand when
 * the Worktrees popup opens (Y20 (a)). The worktrees are listed once, whatever
 * the number of paths. A few reads run at a time, each with a timeout, and the
 * next one starts as soon as any of them ends, so a slow worktree only holds
 * its own slot. Nothing is read for a path Git does not list.
 */
export async function worktreeStatus(
  git: SimpleGit,
  input: WorktreeStatusInput
): Promise<QueryResult<"worktreeStatus">> {
  const readList = input.readWorktrees ?? loadWorktrees;
  const listing = await readList(git, input.repo, input.recordGitCommand);
  const listed: Map<string, GitWorktree> =
    listing.error === null ? await listedByPath(listing.value) : new Map();
  const rows = await evalPromises(
    [...new Set(input.paths)],
    WORKTREE_STATUS_CONCURRENCY,
    async (path) => [path, await statusOf(git, input, listed, path)] as const
  );
  return { statuses: Object.fromEntries(rows) };
}
