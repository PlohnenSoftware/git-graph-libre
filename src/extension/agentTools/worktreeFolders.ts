// SPDX-License-Identifier: AGPL-3.0-or-later

import * as path from "node:path";

import { canonicalizePath } from "@/backend/utils/git";
import { resolveGitDirs } from "@/backend/utils/gitDirs";

/** The canonical folders that tell one worktree from another. */
export type WorktreeFolders = { root: string; gitDir: string; commonDir: string };

/** The folders of a known repository, or null when its files contradict each other. */
export async function foldersOf(repo: string): Promise<WorktreeFolders | null> {
  const found = resolveGitDirs(path.resolve(repo));
  const [root, gitDir, commonDir] = await Promise.all(
    [repo, found.gitDir, found.commonDir].map(canonicalizePath)
  );
  // As in `resolveRepo`: a folder can't borrow the trust of a repository it only names.
  const belongs = gitDir === commonDir || path.posix.dirname(gitDir) === `${commonDir}/worktrees`;
  return belongs ? { root, gitDir, commonDir } : null;
}
