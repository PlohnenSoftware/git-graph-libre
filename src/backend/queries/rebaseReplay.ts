// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * Conflict prediction for the plain (non-interactive) rebase of `HEAD` onto a
 * target, behind the Rebase dialog (OI5): lists the commits Git will replay and
 * hands them to the interactive editor's simulation as plain picks.
 */

import type { SimpleGit } from "simple-git";

import {
  DEFAULT_PREDICTION_PROBE_LIMIT,
  type MergeTreeSupportCheck,
  predictRebaseConflicts
} from "@/backend/queries/rebasePrediction";
import type { GitRebasePredictionResult } from "@/backend/types";
import { type GitCommandRecorder, runGitRaw } from "@/backend/utils/gitRunner";
import { toGitQueryError } from "@/backend/utils/queryError";

export type PlainRebasePredictionInput = {
  readonly repo: string;
  /** The revision the current branch is about to be rebased onto. */
  readonly target: string;
  /** Resolved git binary path (`config.gitPath()`). */
  readonly binary: string;
  readonly checkMergeTreeSupport?: MergeTreeSupportCheck;
  readonly recordGitCommand?: GitCommandRecorder;
};

/**
 * The commits `git rebase <target>` replays, oldest first. Git's own rebase
 * leaves out merge commits and commits whose change the target already has
 * (`--cherry-pick` over the symmetric range), and orders the rest topologically.
 */
export async function loadRebaseReplay(
  git: SimpleGit,
  input: Pick<PlainRebasePredictionInput, "repo" | "target" | "recordGitCommand">
): Promise<string[]> {
  const stdout = await runGitRaw(git, {
    label: "rebasePrediction.replay",
    kind: "query",
    args: [
      "rev-list",
      "--reverse",
      "--topo-order",
      "--no-merges",
      "--right-only",
      "--cherry-pick",
      "--end-of-options",
      `${input.target}...HEAD`,
      "--"
    ],
    repo: input.repo,
    record: input.recordGitCommand
  });
  return stdout
    .split("\n")
    .map((line) => line.trim())
    .filter((line) => line !== "");
}

export async function predictPlainRebaseConflicts(
  git: SimpleGit,
  input: PlainRebasePredictionInput
): Promise<GitRebasePredictionResult> {
  let hashes: string[];
  try {
    hashes = await loadRebaseReplay(git, input);
  } catch (error: unknown) {
    return {
      status: "error",
      conflictHash: null,
      conflictFiles: [],
      probedCount: 0,
      totalSteps: 0,
      probeLimit: DEFAULT_PREDICTION_PROBE_LIMIT,
      error: toGitQueryError(error, "Unable to predict rebase conflicts")
    };
  }
  return predictRebaseConflicts(git, {
    repo: input.repo,
    base: input.target,
    entries: hashes.map((hash) => ({ action: "pick", hash })),
    binary: input.binary,
    checkMergeTreeSupport: input.checkMergeTreeSupport,
    recordGitCommand: input.recordGitCommand
  });
}
