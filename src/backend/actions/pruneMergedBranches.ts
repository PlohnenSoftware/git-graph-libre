// SPDX-License-Identifier: AGPL-3.0-or-later

import type { SimpleGit } from "simple-git";

import {
  type MergedBranches,
  type MergedBranchesInput,
  readMergedBranches
} from "@/backend/queries/mergedBranches";
import type { GitPrunedBranches } from "@/backend/types";
import { runGitRaw } from "@/backend/utils/gitRunner";
import { isSafeBranchName } from "@/backend/utils/localRefs";
import { toGitQueryError } from "@/backend/utils/queryError";
import { mapSequential } from "@/backend/utils/sequential";

type PruneMergedInput = MergedBranchesInput & { branches: string[] };

/** Why a branch must stay, as a localization key, or null when Git may be asked to delete it. */
function refusal(branch: string, state: MergedBranches): string | null {
  if (state.branches.includes(branch)) return null;
  if (state.skippedCheckedOut.includes(branch)) return "error.pruneMergedCheckedOut";
  if (!isSafeBranchName(branch) || !state.local.has(branch)) return "error.pruneMergedMissing";
  return "error.pruneMergedNotMerged";
}

/**
 * Deletes local branches that are merged into the target. The state is read
 * again first, so a branch that moved or was checked out since the dialog
 * opened is refused. Each branch gets its own `git branch -d`, never `-D`: one
 * that Git refuses does not keep the others from being deleted, and with one
 * command for all, only Git's translated text would say which failed.
 */
export async function pruneMergedBranches(
  git: SimpleGit,
  input: PruneMergedInput
): Promise<GitPrunedBranches> {
  const state = await readMergedBranches(git, input);
  const result: GitPrunedBranches = { deleted: [], failed: [] };

  await mapSequential([...new Set(input.branches)], async (branch) => {
    const key = refusal(branch, state);
    if (key !== null) {
      const { t } = await import("@/l10n");
      result.failed.push({ branch, reason: t(key, input.targetBranch) });
      return;
    }
    try {
      await runGitRaw(git, {
        label: "pruneMergedBranches",
        kind: "action",
        args: ["branch", "-d", "--", branch],
        repo: input.repo,
        record: input.recordGitCommand
      });
      result.deleted.push(branch);
    } catch (error: unknown) {
      const { stderr, message } = toGitQueryError(error, "Unable to delete the branch");
      result.failed.push({ branch, reason: (stderr ?? message).trim() });
    }
  });
  return result;
}
