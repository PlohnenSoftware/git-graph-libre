// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * The name a repository has in the lists. The page shows it, and the host sorts
 * by it, so both read it here.
 */

import type { GitRepoState } from "@/types";

export function getRepoBasename(repo: string) {
  const normalized = repo.replaceAll("\\", "/");
  const parts = normalized.split("/").filter((part) => part !== "");
  return parts.at(-1) ?? repo;
}

export function getRepoDisplayName(repo: string, repoState: GitRepoState) {
  const displayName = repoState.displayName?.trim();
  return displayName === undefined || displayName === "" ? getRepoBasename(repo) : displayName;
}
