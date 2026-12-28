// SPDX-License-Identifier: AGPL-3.0-or-later
import * as vscode from "vscode";

import type {
  BoardDataMessage,
  BoardLabels,
  BoardRow,
  BoardSnapshot,
  BoardWebviewMessage
} from "@/boardTabTypes";
import { config } from "@/config";
import { readDisplay } from "@/extension/reflogTab/reflogTabPanel";
import { tabIconPaths } from "@/extension/tabIcon";
import { buildExtensionUri } from "@/extension/utils/extensionUri";
import * as l10n from "@/l10n";
import { RepoFileWatcher } from "@/repoFileWatcher";

import { type BoardRead, readBoard } from "./boardData";
import { buildBoardTabHtml } from "./boardTabHtml";

/** The file watcher's part the panel uses; tests substitute their own. */
export type BoardWatcher = Pick<RepoFileWatcher, "start" | "stop">;

export type BoardTabDeps = {
  extensionPath: string;
  outputChannel: Pick<vscode.OutputChannel, "appendLine">;
  /** Reads one round; tests substitute their own. */
  read?: (input: BoardRead) => Promise<BoardSnapshot>;
  createWatcher?: (onRefresh: () => void) => BoardWatcher;
  locale?: string;
};

// One tab at a time, reused like the Statistics tab.
let current: ReturnType<typeof createBoardTab> | undefined;

/** Open the Worktree Board for `repo`, or reveal and retarget the one already open. */
export function openBoardTab(repo: string, deps: BoardTabDeps): void {
  current ??= createBoardTab(deps);
  current(repo);
}

function folderName(repo: string): string {
  return repo.split("/").at(-1) || repo;
}

/**
 * A round starts from a bare list of worktrees. Until a row is read again, it
 * shows what the last round read, so a refresh does not blank the board.
 */
function carryOver(rows: BoardRow[], before: readonly BoardRow[]): BoardRow[] {
  return rows.map((row) => {
    const old = before.find((candidate) => candidate.path === row.path);
    if (old?.details === undefined || row.failure !== undefined || row.missing) return row;
    const overlaps = row.overlapFailure === undefined ? (row.overlaps ?? old.overlaps) : undefined;
    return { ...row, details: row.details ?? old.details, overlaps };
  });
}

const DISPLAY_SETTINGS = ["git-graph-libre.shortHashLength", "git-graph-libre.dateFormat"];

function createBoardTab(deps: BoardTabDeps) {
  const panel = vscode.window.createWebviewPanel(
    "git-graph-libre.boardTab",
    l10n.t("board.title", ""),
    vscode.ViewColumn.Active,
    {
      enableScripts: true,
      retainContextWhenHidden: true,
      localResourceRoots: [
        buildExtensionUri(deps.extensionPath, "media"),
        buildExtensionUri(deps.extensionPath, "out")
      ]
    }
  );
  panel.iconPath = tabIconPaths(deps.extensionPath, config.tabIconColorTheme());
  panel.webview.html = buildBoardTabHtml(panel.webview, deps.extensionPath);

  let ready = false;
  let disposed = false;
  let repo = "";
  let last: BoardDataMessage | undefined;
  let requestId = 0;
  let running = false;
  /** A change arrived that no round has read yet. */
  let stale = false;
  /** The tab was opened again: the round that reads it is not to be waited after. */
  let asked = false;
  /** When the next round that nobody asked for may start. */
  let notBefore = 0;
  let waiting: ReturnType<typeof setTimeout> | undefined;

  const post = (): void => {
    if (ready && last !== undefined) void panel.webview.postMessage(last);
  };

  const show = (snapshot: BoardSnapshot, id: number, loading: boolean): void => {
    last = {
      command: "boardData",
      requestId: id,
      repo,
      locale: deps.locale ?? vscode.env.language,
      labels: readLabels(),
      display: readDisplay(repo, {}),
      loading,
      ...snapshot
    };
    post();
  };

  /** One round at a time: while one runs, a change is only noted. */
  const load = async (): Promise<void> => {
    if (disposed) return;
    if (running) {
      stale = true;
      return;
    }
    running = true;
    stale = false;
    asked = false;
    clearTimeout(waiting);
    waiting = undefined;
    const started = Date.now();
    const id = ++requestId;
    const target = repo;
    const cancelled = () => disposed || target !== repo;
    // The rows of the last round stay on screen until this one has its list.
    const before = last?.repo === target ? last : undefined;
    show({ rows: before?.rows ?? [], total: before?.total ?? 0, failure: null }, id, true);
    const snapshot = await (deps.read ?? readBoard)({
      repo: target,
      gitPath: config.gitPath(),
      cancelled,
      onUpdate: (partial) => {
        if (cancelled()) return;
        show({ ...partial, rows: carryOver(partial.rows, before?.rows ?? []) }, id, true);
      }
    });
    running = false;
    if (!cancelled()) show(snapshot, id, false);
    // After a round, wait as long as it took: a slow repository that keeps
    // changing would otherwise run Git all the time.
    notBefore = asked || cancelled() ? 0 : 2 * Date.now() - started;
    if (stale) refreshIfVisible();
  };

  /** A round for a change, not before {@link notBefore}. */
  const refreshIfVisible = (): void => {
    const wait = notBefore - Date.now();
    if (panel.visible && !running && wait <= 0) {
      void load();
      return;
    }
    stale = true;
    if (panel.visible && !running) {
      waiting ??= setTimeout(() => {
        waiting = undefined;
        if (stale) refreshIfVisible();
      }, wait);
    }
  };

  const watcher = (deps.createWatcher ?? ((onRefresh) => new RepoFileWatcher(onRefresh)))(() => {
    deps.outputChannel.appendLine(`[boardTab] refresh repo=${repo}`);
    refreshIfVisible();
  });

  const open = (nextRepo: string): void => {
    repo = nextRepo;
    panel.title = l10n.t("board.title", folderName(repo));
    panel.reveal(vscode.ViewColumn.Active);
    watcher.start(repo);
    // A round for another repository is cancelled, and this one follows it.
    notBefore = 0;
    const busy = running;
    void load();
    if (busy) asked = true;
  };

  const received = panel.webview.onDidReceiveMessage((message: BoardWebviewMessage) => {
    if (message.command === "ready") {
      ready = true;
      post();
    } else if (message.command === "refresh" && !running) {
      void load();
    }
  });
  const viewState = panel.onDidChangeViewState(() => {
    if (panel.visible && stale && !running) refreshIfVisible();
  });
  const settings = vscode.workspace.onDidChangeConfiguration((event) => {
    if (last !== undefined && DISPLAY_SETTINGS.some((name) => event.affectsConfiguration(name))) {
      last = { ...last, display: readDisplay(repo, {}) };
      post();
    }
  });
  panel.onDidDispose(() => {
    disposed = true;
    clearTimeout(waiting);
    received.dispose();
    viewState.dispose();
    settings.dispose();
    watcher.stop();
    if (current === open) current = undefined;
  });
  return open;
}

function readLabels(): BoardLabels {
  return {
    title: l10n.t("board.title"),
    loading: l10n.t("board.loading"),
    refresh: l10n.t("ui.refresh"),
    empty: l10n.t("ui.worktreesEmpty"),
    failed: l10n.t("board.failed"),
    timedOut: l10n.t("board.timedOut"),
    checking: l10n.t("ui.worktreeChangesChecking"),
    columnWorktree: l10n.t("board.column.worktree"),
    columnBranch: l10n.t("board.column.branch"),
    columnChanges: l10n.t("board.column.changes"),
    columnUpstream: l10n.t("board.column.upstream"),
    columnActivity: l10n.t("board.column.activity"),
    columnOperation: l10n.t("board.column.operation"),
    columnOverlaps: l10n.t("board.column.overlaps"),
    badgeMain: l10n.t("ui.worktreeBadgeMain"),
    badgeCurrent: l10n.t("ui.worktreeBadgeCurrent"),
    badgeBare: l10n.t("ui.worktreeBadgeBare"),
    bareNoBranch: l10n.t("ui.worktreeBareNoBranch"),
    detachedAt: l10n.t("ui.worktreeDetachedAt"),
    locked: l10n.t("ui.worktreeLocked"),
    lockedNoReason: l10n.t("ui.worktreeLockedNoReason"),
    missing: l10n.t("ui.worktreeMissing"),
    changesClean: l10n.t("ui.worktreeChangesClean"),
    changesOne: l10n.t("ui.worktreeChangesOne"),
    changesMany: l10n.t("ui.worktreeChangesMany"),
    aheadBehind: l10n.t("board.aheadBehind"),
    noUpstream: l10n.t("board.noUpstream"),
    upstreamGone: l10n.t("board.upstreamGone"),
    operationInProgress: l10n.t("board.operation"),
    rebaseInProgress: l10n.t("rebase.inProgress"),
    amInProgress: l10n.t("board.operation.am"),
    bisectInProgress: l10n.t("board.operation.bisect"),
    merge: l10n.t("reflog.action.merge"),
    cherryPick: l10n.t("reflog.action.cherry-pick"),
    revert: l10n.t("reflog.action.revert"),
    noOverlap: l10n.t("board.overlap.none"),
    overlapOne: l10n.t("board.overlap.one"),
    overlapMany: l10n.t("board.overlap.many"),
    likely: l10n.t("board.overlap.likely"),
    likelyFile: l10n.t("board.overlap.likelyFile"),
    moreFiles: l10n.t("board.overlap.moreFiles"),
    notCompared: l10n.t("board.overlap.notCompared"),
    rowsShown: l10n.t("board.rowsShown")
  };
}
