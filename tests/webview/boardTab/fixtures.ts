// SPDX-License-Identifier: AGPL-3.0-or-later

import * as fs from "node:fs";
import * as path from "node:path";

import type { BoardDataMessage, BoardLabels, BoardRow } from "@/boardTabTypes";

const bundle: Record<string, string> = JSON.parse(
  fs.readFileSync(path.resolve(__dirname, "../../../l10n/bundle.l10n.json"), "utf8")
);
const text = (key: string) => bundle[key] ?? key;

export const labels: BoardLabels = {
  title: text("board.title"),
  loading: text("board.loading"),
  refresh: text("ui.refresh"),
  empty: text("ui.worktreesEmpty"),
  failed: text("board.failed"),
  timedOut: text("board.timedOut"),
  checking: text("ui.worktreeChangesChecking"),
  columnWorktree: text("board.column.worktree"),
  columnBranch: text("board.column.branch"),
  columnChanges: text("board.column.changes"),
  columnUpstream: text("board.column.upstream"),
  columnActivity: text("board.column.activity"),
  columnOperation: text("board.column.operation"),
  columnOverlaps: text("board.column.overlaps"),
  badgeMain: text("ui.worktreeBadgeMain"),
  badgeCurrent: text("ui.worktreeBadgeCurrent"),
  badgeBare: text("ui.worktreeBadgeBare"),
  bareNoBranch: text("ui.worktreeBareNoBranch"),
  detachedAt: text("ui.worktreeDetachedAt"),
  locked: text("ui.worktreeLocked"),
  lockedNoReason: text("ui.worktreeLockedNoReason"),
  missing: text("ui.worktreeMissing"),
  changesClean: text("ui.worktreeChangesClean"),
  changesOne: text("ui.worktreeChangesOne"),
  changesMany: text("ui.worktreeChangesMany"),
  aheadBehind: text("board.aheadBehind"),
  noUpstream: text("board.noUpstream"),
  upstreamGone: text("board.upstreamGone"),
  operationInProgress: text("board.operation"),
  rebaseInProgress: text("rebase.inProgress"),
  amInProgress: text("board.operation.am"),
  bisectInProgress: text("board.operation.bisect"),
  merge: text("reflog.action.merge"),
  cherryPick: text("reflog.action.cherry-pick"),
  revert: text("reflog.action.revert"),
  noOverlap: text("board.overlap.none"),
  overlapOne: text("board.overlap.one"),
  overlapMany: text("board.overlap.many"),
  likely: text("board.overlap.likely"),
  likelyFile: text("board.overlap.likelyFile"),
  moreFiles: text("board.overlap.moreFiles"),
  notCompared: text("board.overlap.notCompared"),
  rowsShown: text("board.rowsShown")
};

export function boardRow(more: Partial<BoardRow> = {}): BoardRow {
  return {
    path: "/repos/one",
    head: "0123456789abcdef0123456789abcdef01234567",
    branch: "main",
    bare: false,
    isMain: true,
    isCurrent: true,
    locked: null,
    missing: false,
    details: { changes: 0, upstream: null, operation: null, lastActivity: 1_700_000_000 },
    overlaps: { with: [], notCompared: 0 },
    ...more
  };
}

export function boardMessage(more: Partial<BoardDataMessage> = {}): BoardDataMessage {
  return {
    command: "boardData",
    requestId: 1,
    repo: "/repos/one",
    locale: "en",
    labels,
    display: {
      shortHashLength: 8,
      dateFormat: "Date & Time",
      datePattern: "DD MM YYYY",
      needMonthName: false,
      months: [],
      includeReflog: false
    },
    loading: false,
    rows: [boardRow()],
    total: 1,
    failure: null,
    ...more
  };
}
