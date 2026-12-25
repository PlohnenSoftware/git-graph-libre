// SPDX-License-Identifier: AGPL-3.0-or-later

import type { GitCommitNode, GitWorktree, WorktreeChangeStatus } from "@/backend/types";

import { statusCandidates } from "./worktreeList";

/**
 * The graph page's rows for other worktrees' uncommitted changes (WT2).
 *
 * This module has no access to the page: it turns a loaded page, the
 * repository's worktrees and their change statuses into a page with one
 * extra row above the commit of each worktree that has changes. The rows
 * are the page's own — no backend ever sends them — so every rebuild
 * starts by taking the old ones out, which also keeps a restored saved
 * state from gaining a second set.
 */

const HASH_PREFIX = "worktree:";

/** The row's hash: one name per worktree, and no object name contains a colon. */
export function worktreeRowHash(worktreePath: string): string {
  return `${HASH_PREFIX}${worktreePath}`;
}

/** A row for a commit in Git, not the uncommitted changes of any worktree or a stash. */
export function isCommitRow(commit: GitCommitNode): boolean {
  return commit.hash !== "*" && commit.stash === undefined && commit.worktreeChanges === undefined;
}

/** The row's text: the uncommitted-changes wording with the count, or `20+` when capped. */
export function worktreeChangesMessage(
  template: string,
  status: Pick<WorktreeChangeStatus, "count" | "truncated">
): string {
  const count = status.truncated ? `${status.count}+` : String(status.count);
  return template.replace("{0}", () => count);
}

function worktreeRow(
  worktree: GitWorktree,
  head: string,
  status: WorktreeChangeStatus,
  uncommittedChangesTemplate: string
): GitCommitNode {
  return {
    hash: worktreeRowHash(worktree.path),
    parentHashes: [head],
    author: "",
    email: "",
    // Unknown when the changes were made; the row renders an empty date cell.
    date: 0,
    message: worktreeChangesMessage(uncommittedChangesTemplate, status),
    refs: [],
    // Null, as on stash rows: leaving it out would make the page ask Git to
    // verify this "commit".
    signature: null,
    worktreeChanges: { path: worktree.path, count: status.count, truncated: status.truncated }
  };
}

/** The page with one row above the commit of each worktree that has changes. */
export function withWorktreeRows(
  commits: readonly GitCommitNode[],
  worktrees: readonly GitWorktree[],
  statuses: ReadonlyMap<string, WorktreeChangeStatus>,
  uncommittedChangesTemplate: string
): GitCommitNode[] {
  const rowsByHead = new Map<string, GitCommitNode[]>();
  for (const worktree of statusCandidates(worktrees)) {
    const status = statuses.get(worktree.path);
    if (worktree.head === null || status?.state !== "dirty") continue;
    const rows = rowsByHead.get(worktree.head) ?? [];
    rows.push(worktreeRow(worktree, worktree.head, status, uncommittedChangesTemplate));
    rowsByHead.set(worktree.head, rows);
  }
  // A child must come before its parent, so each row stands directly above
  // its commit; in the other order the graph layout never ends. A commit
  // that is not on the page gets no row, which covers filters too.
  return commits
    .filter((commit) => commit.worktreeChanges === undefined)
    .flatMap((commit) => [...(rowsByHead.get(commit.hash) ?? []), commit]);
}
