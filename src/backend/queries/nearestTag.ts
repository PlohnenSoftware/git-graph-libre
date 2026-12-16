// SPDX-License-Identifier: AGPL-3.0-or-later

import type { SimpleGit } from "simple-git";

import type { QueryResult } from "@/backend/types";
import { type GitCommandRecorder, runGitRaw } from "@/backend/utils/gitRunner";

export type NearestTagInput = {
  repo: string;
  commitHash: string;
};

function hasWhitespaceOrControl(value: string): boolean {
  for (const char of value) {
    const code = char.codePointAt(0) ?? 0;
    if (code < 32 || code === 127 || char.trim() === "") return true;
  }
  return false;
}

function isSafeCommitRef(ref: string): boolean {
  return ref !== "" && !ref.startsWith("-") && !hasWhitespaceOrControl(ref) && !ref.includes(":");
}

/**
 * Resolves the nearest reachable ancestor tag of `input.commitHash` via
 * `git describe --tags --abbrev=0 <commitHash>`.
 *
 * Returns `{ tagName: null }` cleanly when no ancestor tag exists (Git exits
 * 128), when `commitHash` is rejected by ref validation, or when the commit
 * cannot be described, so the Add Tag dialog never surfaces an error toast.
 */
export async function loadNearestTag(
  git: SimpleGit,
  input: NearestTagInput,
  record?: GitCommandRecorder
): Promise<QueryResult<"nearestTag">> {
  const commitHash = input.commitHash.trim();
  if (!isSafeCommitRef(commitHash)) return { tagName: null };

  try {
    const stdout = await runGitRaw(git, {
      label: "nearestTag.read",
      args: ["describe", "--tags", "--abbrev=0", commitHash],
      repo: input.repo,
      record
    });
    const tagName = stdout.trim();
    return { tagName: tagName === "" ? null : tagName };
  } catch {
    // `git describe` exits 128 when no ancestor tag is reachable; treat any
    // inability to describe as "no suggestion" rather than an error toast.
    return { tagName: null };
  }
}
