// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * Whether a merged branch that another worktree has checked out can go
 * together with that worktree. Removing a worktree deletes a folder, so both
 * questions are answered before anything is touched: would Git delete the
 * branch without force afterwards, and is there nothing uncommitted to lose.
 */

import type { SimpleGit } from "simple-git";

import type { WorktreeReader } from "@/backend/queries/loadBranches";
import { worktreeStatus } from "@/backend/queries/worktreeStatus";
import type { GitWorktree, MergedWorktreeObstacle, WorktreeChangeStatus } from "@/backend/types";
import { type GitCommandRecorder, runGitRaw } from "@/backend/utils/gitRunner";
import { LOCAL_PREFIX } from "@/backend/utils/localRefs";

const NUL = "\0";

export type WorktreeObstacleInput = {
  repo: string;
  recordGitCommand?: GitCommandRecorder;
  /** The worktree list reader; without one, `git worktree list` answers. */
  readWorktrees?: WorktreeReader;
  /** The resolved Git binary, so that a status read that hangs can be ended. */
  binary?: string;
};

async function listRefs(
  git: SimpleGit,
  { repo, recordGitCommand: record }: WorktreeObstacleInput,
  args: string[]
): Promise<string[]> {
  const label = "mergedInWorktrees.refs";
  const stdout = await runGitRaw(git, { label, args: ["for-each-ref", ...args], repo, record });
  return stdout.split("\n").filter((line) => line !== "");
}

/** The refs of `refs` that are merged into `reference`. */
async function mergedInto(
  git: SimpleGit,
  input: WorktreeObstacleInput,
  reference: string,
  refs: string[]
): Promise<string[]> {
  try {
    return await listRefs(git, input, [`--merged=${reference}`, "--format=%(refname)", ...refs]);
  } catch (error: unknown) {
    // A HEAD without a commit contains nothing. Any other reference was just listed.
    if (reference === "HEAD") return [];
    throw error;
  }
}

/**
 * The branches of `names` that `git branch -d` would delete if no worktree had
 * them checked out. Git compares a branch with its upstream, or with HEAD when
 * it has none or the upstream is gone; the target of a prune plays no part. It
 * has no dry run, and it names a checked-out branch as the only reason, so the
 * rule is applied here. Decided from the refs that are printed, never from an
 * exit code or a message.
 */
export async function deletableWithoutForce(
  git: SimpleGit,
  input: WorktreeObstacleInput,
  names: readonly string[]
): Promise<Set<string>> {
  if (names.length === 0) return new Set();
  const refs = names.map((name) => LOCAL_PREFIX + name);
  const upstreams = new Map(
    (await listRefs(git, input, ["--format=%(refname)%00%(upstream)", ...refs])).map((line) => {
      const [ref, upstream = ""] = line.split(NUL);
      return [ref, upstream] as const;
    })
  );
  const wanted = [...new Set(upstreams.values())].filter((upstream) => upstream !== "");
  const existing = new Set(
    wanted.length === 0 ? [] : await listRefs(git, input, ["--format=%(refname)", ...wanted])
  );
  const groups = new Map<string, string[]>();
  for (const ref of refs) {
    const upstream = upstreams.get(ref);
    // Not listed: the branch is gone, and nothing can be said about it.
    if (upstream === undefined) continue;
    const reference = existing.has(upstream) ? upstream : "HEAD";
    groups.set(reference, [...(groups.get(reference) ?? []), ref]);
  }
  const merged = await Promise.all(
    [...groups].map(([reference, group]) => mergedInto(git, input, reference, group))
  );
  const found = new Set(merged.flat());
  return new Set(names.filter((name) => found.has(LOCAL_PREFIX + name)));
}

/** An unreadable worktree is never taken for a clean one. */
function obstacleOf(status: WorktreeChangeStatus | undefined): MergedWorktreeObstacle | null {
  if (status?.state === "clean") return null;
  return status?.state === "dirty" ? "changed" : "unreadable";
}

/**
 * Why each branch of `holders` has to stay with its worktree, or null when both
 * can go. A locked worktree is never unlocked here: the lock says that somebody
 * wants it. One whose folder is gone has nothing on disk to lose. The changes
 * are read by Git and name untracked files whatever `status.showUntrackedFiles`
 * says, because `git worktree remove` does not see them when it says `no`.
 */
export async function worktreeObstacles(
  git: SimpleGit,
  input: WorktreeObstacleInput,
  holders: ReadonlyMap<string, GitWorktree>
): Promise<Map<string, MergedWorktreeObstacle | null>> {
  const deletable = await deletableWithoutForce(git, input, [...holders.keys()]);
  const early = (branch: string, worktree: GitWorktree): MergedWorktreeObstacle | null => {
    if (worktree.locked !== null) return "locked";
    return deletable.has(branch) ? null : "notDeletable";
  };
  const unread = [...holders].filter(
    ([branch, worktree]) => early(branch, worktree) === null && worktree.prunable === null
  );
  const paths = unread.map(([, worktree]) => worktree.path);
  const { statuses } =
    paths.length === 0 ? { statuses: {} } : await worktreeStatus(git, { ...input, paths });
  const readable: Record<string, WorktreeChangeStatus | undefined> = statuses;
  return new Map(
    [...holders].map(([branch, worktree]) => {
      const obstacle = early(branch, worktree);
      if (obstacle !== null || worktree.prunable !== null) return [branch, obstacle] as const;
      return [branch, obstacleOf(readable[worktree.path])] as const;
    })
  );
}
