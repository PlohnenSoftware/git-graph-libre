// SPDX-License-Identifier: AGPL-3.0-or-later

/** Types shared by the extension host and the Worktree Board tab's webview. */

import type { Operation, Upstream } from "./agent/commands/briefSections";
import type { OverlapFile } from "./agent/commands/overlap";
import type { ReflogDisplay } from "./reflogTabTypes";

export type BoardOperation = Operation;
export type BoardUpstream = Upstream;
export type BoardFileLines = OverlapFile["lines"];

/** The graph's date and hash settings, as the Reflog tab receives them. */
export type BoardDisplay = ReflogDisplay;

/** What `git worktree list` says about one worktree. */
export type BoardWorktree = {
  path: string;
  head: string | null;
  branch: string | null;
  bare: boolean;
  isMain: boolean;
  isCurrent: boolean;
  /** The lock's reason, empty when it has none; null when not locked. */
  locked: string | null;
  /** Its folder is gone, so nothing in it is read. */
  missing: boolean;
};

export type BoardDetails = {
  /** Files with staged, unstaged, untracked or conflicted changes, each once. */
  changes: number;
  upstream: BoardUpstream | null;
  operation: BoardOperation | null;
  /** The newest HEAD reflog entry, in seconds: a commit or a checkout. */
  lastActivity: number | null;
};

export type BoardSharedFile = { path: string; lines: BoardFileLines };

export type BoardOverlap = {
  /** The other worktree's folder. */
  path: string;
  shared: number;
  /** Listed shared files whose lines likely overlap. */
  likely: number;
  files: BoardSharedFile[];
};

export type BoardOverlaps = {
  /** Only those that share a file. */
  with: BoardOverlap[];
  /** Other worktrees that could not be, or were not, compared. */
  notCompared: number;
};

/** Shared files named under one overlap; the rest are counted, and not sent. */
export const BOARD_FILES_SHOWN = 20;

/** Why a row has no data: the time limit, a folder that is gone, or Git's own words. */
export type BoardFailure =
  { kind: "timeout" } | { kind: "missing" } | { kind: "error"; message: string };

export type BoardRow = BoardWorktree & {
  /** Undefined until read; a missing or bare worktree is never read. */
  details?: BoardDetails;
  overlaps?: BoardOverlaps;
  /** The row could not be read at all. */
  failure?: BoardFailure;
  /** The row was read, but its overlaps could not be. */
  overlapFailure?: BoardFailure;
};

export type BoardLabels = {
  title: string;
  loading: string;
  refresh: string;
  empty: string;
  failed: string;
  timedOut: string;
  checking: string;
  columnWorktree: string;
  columnBranch: string;
  columnChanges: string;
  columnUpstream: string;
  columnActivity: string;
  columnOperation: string;
  columnOverlaps: string;
  badgeMain: string;
  badgeCurrent: string;
  badgeBare: string;
  bareNoBranch: string;
  detachedAt: string;
  locked: string;
  lockedNoReason: string;
  missing: string;
  changesClean: string;
  changesOne: string;
  changesMany: string;
  aheadBehind: string;
  noUpstream: string;
  upstreamGone: string;
  operationInProgress: string;
  rebaseInProgress: string;
  amInProgress: string;
  bisectInProgress: string;
  merge: string;
  cherryPick: string;
  revert: string;
  noOverlap: string;
  overlapOne: string;
  overlapMany: string;
  likely: string;
  likelyFile: string;
  moreFiles: string;
  notCompared: string;
  rowsShown: string;
};

export type BoardSnapshot = {
  rows: BoardRow[];
  /** Worktrees Git lists, when more than are shown. */
  total: number;
  /** The list of worktrees itself could not be read. */
  failure: BoardFailure | null;
};

/** Extension host to webview: the board as far as it is read. */
export type BoardDataMessage = BoardSnapshot & {
  command: "boardData";
  /** The round of reads that produced it; an older one is dropped. */
  requestId: number;
  repo: string;
  locale: string;
  labels: BoardLabels;
  display: BoardDisplay;
  loading: boolean;
};

export type BoardHostMessage = BoardDataMessage;

/** Webview to extension host. Nothing here changes a repository. */
export type BoardWebviewMessage = { command: "ready" } | { command: "refresh" };
