// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * The repository setting "Branches shown on load": which branches the graph
 * starts with when a repository is opened in it (RM7).
 */

import type { BranchesOnLoad } from "@/types";

/** The names in the text field: separated by commas, trimmed, each once. */
export function parseBranchNames(text: string): string[] {
  return [
    ...new Set(
      text
        .split(",")
        .map((name) => name.trim())
        .filter((name) => name !== "")
    )
  ];
}

/**
 * The branches to select, or null for all of them. `branches` are the listed
 * ones, remote branches as `remotes/origin/main`; `head` is null when HEAD is
 * detached. A name that is not listed is skipped, and a local branch wins over
 * a remote one of the same name, as it does in Git.
 */
export function branchesShownOnLoad(
  setting: BranchesOnLoad,
  branches: readonly string[],
  head: string | null
): string[] | null {
  if (setting.mode === "all") return null;

  const names =
    setting.includeCheckedOut && head !== null ? [...setting.names, head] : setting.names;
  const selected = new Set<string>();
  for (const name of names) {
    const branch = [name, `remotes/${name}`].find((candidate) => branches.includes(candidate));
    if (branch !== undefined) selected.add(branch);
  }
  return selected.size === 0 ? null : [...selected];
}
