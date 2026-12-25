// SPDX-License-Identifier: AGPL-3.0-or-later

import type { SimpleGit } from "simple-git";

import { removeWorktree } from "@/backend/actions/worktree";
import {
  type MergedBranches,
  type MergedBranchesInput,
  readMergedBranches
} from "@/backend/queries/mergedBranches";
import { worktreeObstacles } from "@/backend/queries/mergedInWorktrees";
import type { GitPrunedBranches, GitWorktree, MergedWorktreeObstacle } from "@/backend/types";
import { runGitRaw } from "@/backend/utils/gitRunner";
import { isSafeBranchName } from "@/backend/utils/localRefs";
import { toGitQueryError } from "@/backend/utils/queryError";
import { mapSequential } from "@/backend/utils/sequential";

type PruneMergedInput = MergedBranchesInput & {
  branches: string[];
  /** Branches to delete together with the worktree that has each checked out. */
  worktreeBranches?: string[];
};

const OBSTACLE_REASONS: Record<MergedWorktreeObstacle, string> = {
  locked: "error.pruneMergedWorktreeLocked",
  changed: "error.pruneMergedWorktreeChanged",
  unreadable: "error.pruneMergedWorktreeUnreadable",
  notDeletable: "error.pruneMergedWorktreeNotDeletable"
};

/** Why a branch must stay, as a localization key, or null when Git may be asked to delete it. */
function refusal(branch: string, state: MergedBranches): string | null {
  if (state.branches.includes(branch)) return null;
  if (state.skippedCheckedOut.includes(branch)) return "error.pruneMergedCheckedOut";
  if (!isSafeBranchName(branch) || !state.local.has(branch)) return "error.pruneMergedMissing";
  return "error.pruneMergedNotMerged";
}

async function text(key: string, ...args: string[]): Promise<string> {
  const { t } = await import("@/l10n");
  return t(key, ...args);
}

function gitReason(error: unknown, fallback: string): string {
  const { stderr, message } = toGitQueryError(error, fallback);
  return (stderr ?? message).trim();
}

/** Asks Git to delete one branch, never by force. Answers Git's reason when it refuses. */
async function deleteMerged(
  git: SimpleGit,
  input: PruneMergedInput,
  branch: string
): Promise<string | null> {
  try {
    await runGitRaw(git, {
      label: "pruneMergedBranches",
      kind: "action",
      args: ["branch", "-d", "--", branch],
      repo: input.repo,
      record: input.recordGitCommand
    });
    return null;
  } catch (error: unknown) {
    return gitReason(error, "Unable to delete the branch");
  }
}

/** Deletes a branch that no worktree holds, unless it must stay. Answers why, or null. */
async function pruneFree(
  git: SimpleGit,
  input: PruneMergedInput,
  branch: string,
  state: MergedBranches
): Promise<string | null> {
  const key = refusal(branch, state);
  return key === null ? deleteMerged(git, input, branch) : text(key, input.targetBranch);
}

/** Removes the worktree that holds `branch`, unless both must stay. Answers why, or null. */
async function removeHolder(
  git: SimpleGit,
  input: PruneMergedInput,
  branch: string,
  holder: GitWorktree
): Promise<string | null> {
  const obstacle = (await worktreeObstacles(git, input, new Map([[branch, holder]]))).get(branch);
  if (obstacle != null) return text(OBSTACLE_REASONS[obstacle], holder.path);
  try {
    const { repo, recordGitCommand } = input;
    const request = { repo, path: holder.path, force: false, unlock: false };
    await removeWorktree(git, request, recordGitCommand);
    return null;
  } catch (error: unknown) {
    return gitReason(error, "Unable to remove the worktree");
  }
}

/**
 * Deletes one branch that a worktree has checked out, the worktree first.
 * Answers why the branch was kept, or null. The state is read anew for each: a
 * folder is deleted here, and the ones before it in the list took time and may
 * have been this one's upstream.
 */
async function pruneWithWorktree(
  git: SimpleGit,
  input: PruneMergedInput,
  branch: string,
  removedWorktrees: string[]
): Promise<string | null> {
  const state = await readMergedBranches(git, input);
  const holder = state.holders.get(branch);
  // Checked out nowhere by now: an ordinary merged branch, or none any more.
  if (holder === undefined) return pruneFree(git, input, branch, state);
  const kept = await removeHolder(git, input, branch, holder);
  if (kept !== null) return kept;
  removedWorktrees.push(holder.path);
  const reason = await deleteMerged(git, input, branch);
  return reason === null ? null : text("error.pruneMergedWorktreeRemoved", holder.path, reason);
}

/**
 * Deletes local branches that are merged into the target. The state is read
 * again first, so a branch that moved or was checked out since the dialog
 * opened is refused. Each branch gets its own `git branch -d`, never `-D`: one
 * that Git refuses does not keep the others from being deleted, and with one
 * command for all, only Git's translated text would say which failed.
 *
 * The branches of `worktreeBranches` go together with the worktree that has
 * each checked out, and that worktree is removed only when Git will be able to
 * delete the branch without force.
 */
export async function pruneMergedBranches(
  git: SimpleGit,
  input: PruneMergedInput
): Promise<GitPrunedBranches> {
  const state = await readMergedBranches(git, input);
  const result: GitPrunedBranches = { deleted: [], failed: [], removedWorktrees: [] };
  const free = new Set(input.branches);
  const held = new Set(input.worktreeBranches ?? []);

  await mapSequential([...new Set([...free, ...held])], async (branch) => {
    const reason = await (free.has(branch)
      ? pruneFree(git, input, branch, state)
      : pruneWithWorktree(git, input, branch, result.removedWorktrees));
    if (reason === null) result.deleted.push(branch);
    else result.failed.push({ branch, reason });
  });
  return result;
}
