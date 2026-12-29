// SPDX-License-Identifier: AGPL-3.0-or-later

import type { SimpleGit } from "simple-git";

import { createBranch } from "@/backend/actions/branch";
import { checkoutCommit, resetToCommit } from "@/backend/actions/commit";
import { addTag } from "@/backend/actions/tag";
import { loadReflogEntryStates } from "@/backend/queries/reflog";
import type { GitCommandRecorder } from "@/backend/utils/gitRunner";
import type { ReflogRecoveryAction, ReflogRecoveryResult } from "@/reflogTabTypes";

export type RecoveryActionDeps = {
  /** A Git instance rooted at the repository written to. */
  createGit: (repo: string) => SimpleGit;
  /** The resolved Git binary (`config.gitPath()`), read live per action. */
  gitPath: () => string;
  record?: GitCommandRecorder;
};

async function executeRecoveryWrite(
  git: SimpleGit,
  targetRepo: string,
  action: ReflogRecoveryAction,
  record: GitCommandRecorder | undefined
): Promise<void> {
  if (action.kind === "createBranch") {
    await createBranch(
      git,
      {
        repo: targetRepo,
        branchName: action.branchName,
        commitHash: action.commitHash,
        checkout: false
      },
      record
    );
    return;
  }
  if (action.kind === "addTag") {
    if (action.lightweight) {
      await addTag(
        git,
        {
          repo: targetRepo,
          tagName: action.tagName,
          commitHash: action.commitHash,
          lightweight: true
        },
        record
      );
    } else {
      await addTag(
        git,
        {
          repo: targetRepo,
          tagName: action.tagName,
          commitHash: action.commitHash,
          lightweight: false,
          message: action.message ?? ""
        },
        record
      );
    }
    return;
  }
  if (action.kind === "checkoutCommit") {
    await checkoutCommit(git, { repo: targetRepo, commitHash: action.commitHash }, record);
    return;
  }
  await resetToCommit(
    git,
    { repo: targetRepo, commitHash: action.commitHash, resetMode: action.resetMode },
    record
  );
}

/**
 * Runs one of the commit menu's writes (F1-06) in `repo`, for every tab that
 * offers the menu. A commit that garbage collection has already removed is
 * named as such instead of failing inside Git.
 */
export async function runRecoveryAction(
  deps: RecoveryActionDeps,
  repo: string,
  action: ReflogRecoveryAction
): Promise<ReflogRecoveryResult> {
  const git = deps.createGit(repo);
  const gitBinary = deps.gitPath();
  if (gitBinary !== "") {
    const stateResult = await loadReflogEntryStates(
      git,
      repo,
      [action.commitHash],
      gitBinary,
      deps.record
    );
    if (stateResult.states[action.commitHash] === "missing") {
      return { error: "This commit object no longer exists in Git, so it cannot be recovered." };
    }
  }
  try {
    await executeRecoveryWrite(git, repo, action, deps.record);
    return { error: null };
  } catch (error: unknown) {
    return { error: error instanceof Error ? error.message : String(error) };
  }
}
