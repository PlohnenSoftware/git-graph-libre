// SPDX-License-Identifier: AGPL-3.0-or-later

import type { SimpleGit } from "simple-git";

import { type GitCommandRecorder, runGitRaw } from "@/backend/utils/gitRunner";

/**
 * The commits that only a reflog holds on to: everything a reflog entry of any
 * worktree reaches and no ref does, the entry's ancestors included. Git keeps
 * them until the entry expires. Null when Git cannot say.
 */
export async function loadReflogHeldCommits(
  git: SimpleGit,
  repo: string,
  record?: GitCommandRecorder
): Promise<Set<string> | null> {
  try {
    const stdout = await runGitRaw(git, {
      label: "lostCommits.reflogHeld",
      args: ["rev-list", "--reflog", "--not", "--all"],
      repo,
      record
    });
    return new Set(stdout.split("\n").filter((line) => line !== ""));
  } catch {
    return null;
  }
}
