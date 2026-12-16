// SPDX-License-Identifier: AGPL-3.0-or-later

import type { SimpleGit } from "simple-git";

import type { QueryResult } from "@/backend/types";
import { type GitCommandRecorder, runGitRaw } from "@/backend/utils/gitRunner";

export type NearestTagInput = {
  repo: string;
  commitHash: string;
};

/**
 * A full object name: SHA-1 (40 digits) or SHA-256 (64 digits), either letter
 * case. The Add Tag dialog only ever asks about a graph row's full hash, so
 * nothing else (no ref name, no revision expression, nothing starting with
 * `-` that Git would read as an option) reaches the argument list.
 */
const FULL_HASH = /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/i;

/**
 * Resolves the nearest reachable ancestor tag of `input.commitHash` via
 * `git describe --tags --abbrev=0 <commitHash>`.
 *
 * Returns `{ tagName: null }` cleanly when no ancestor tag exists (Git exits
 * 128), when `commitHash` is not a full commit hash, or when the commit
 * cannot be described, so the Add Tag dialog never surfaces an error toast.
 */
export async function loadNearestTag(
  git: SimpleGit,
  input: NearestTagInput,
  record?: GitCommandRecorder
): Promise<QueryResult<"nearestTag">> {
  const { commitHash } = input;
  if (!FULL_HASH.test(commitHash)) return { tagName: null };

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
