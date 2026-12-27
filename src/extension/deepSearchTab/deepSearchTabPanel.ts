// SPDX-License-Identifier: AGPL-3.0-or-later

import * as vscode from "vscode";

import { config } from "@/config";
import {
  DEEP_SEARCH_PAGE_SIZE,
  type DeepSearchDisplay,
  type DeepSearchHostMessage,
  type DeepSearchLabels,
  type DeepSearchOpening,
  type DeepSearchSource,
  type DeepSearchStateMessage,
  type DeepSearchWebviewMessage,
  emptyDeepSearchResult,
  isDeepSearchable,
  MAX_DEEP_SEARCH_PAGE_SIZE,
  normalizeDeepSearchQuery
} from "@/deepSearchTabTypes";
import {
  copyCommitHash,
  type GraphRevealDeps,
  isRevealSettingOn,
  readCommitDisplay,
  readCommitMenuLabels,
  revealCommitInGraph
} from "@/extension/commitMenu";
import { buildCommitTabHtml } from "@/extension/commitTabHtml";
import type { RepoManager } from "@/extension/repoManager";
import { tabIconPaths } from "@/extension/tabIcon";
import { buildExtensionUri } from "@/extension/utils/extensionUri";
import * as l10n from "@/l10n";
import { normalizeReflogRecoveryAction } from "@/reflogTabTypes";
import type { TelemetryReporter } from "@/telemetry";
import { createTabOpenReporter, TAB_FEATURE_DEEP_SEARCH } from "@/telemetry/tabOpen";

export type DeepSearchTabDeps = Pick<GraphRevealDeps, "showInGraph"> & {
  extensionPath: string;
  /** Reports each open's outcome, once (T1); see `src/telemetry/tabOpen.ts`. */
  telemetry?: Pick<TelemetryReporter, "logFeature">;
  /** Display language for the webview's relative times; defaults to the editor's. */
  locale?: string;
  /** Closes the tab with its repository, and holds the settings "Show in Graph" may turn on. */
  repoManager?: Pick<RepoManager, "registerRepoRemovedCallback" | "deregisterRepoRemovedCallback"> &
    Partial<
      Pick<
        RepoManager,
        "getRepos" | "setRepoState" | "registerRepoStateCallback" | "deregisterRepoStateCallback"
      >
    >;
  /** Writes text to the clipboard; defaults to VS Code's. */
  copyText?: (text: string) => Promise<boolean>;
};

/** What a run asks for: a new search, the same one again with its rows kept, or its next page. */
type RunKind = "search" | "again" | "more";

type SearchState = Pick<
  DeepSearchStateMessage,
  "openId" | "repo" | "query" | "filters" | "status" | "result"
>;

// One tab at a time, reused like the Reflog tab.
let current: ReturnType<typeof createDeepSearchTab> | undefined;

/**
 * Open the Deep Search tab on a search, or reveal the one already open and
 * replace its search. A query that asks for nothing yet opens the tab ready to
 * type in.
 */
export function openDeepSearchTab(
  opening: DeepSearchOpening,
  source: DeepSearchSource,
  deps: DeepSearchTabDeps
): void {
  current ??= createDeepSearchTab(opening, source, deps);
  current(opening, source);
}

function folderName(repo: string): string {
  return repo.split("/").at(-1) || repo;
}

function createDeepSearchTab(
  opening: DeepSearchOpening,
  firstSource: DeepSearchSource,
  deps: DeepSearchTabDeps
) {
  // `retainContextWhenHidden` keeps what is typed and the scroll position
  // while the tab is in the background.
  const panel = vscode.window.createWebviewPanel(
    "git-graph-libre.deepSearchTab",
    l10n.t("deepSearch.title", folderName(opening.repo)),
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
  panel.webview.html = buildCommitTabHtml(panel.webview, deps.extensionPath, {
    id: "deepSearchTab",
    styles: [
      ["refs.css"],
      ["reflog-tab", "reflog-tab.css"],
      ["deep-search-tab", "deep-search-tab.css"]
    ]
  });
  const reportOpen = createTabOpenReporter(deps.telemetry, TAB_FEATURE_DEEP_SEARCH);

  let source = firstSource;
  let state: SearchState = {
    ...opening,
    openId: 0,
    status: "idle",
    result: emptyDeepSearchResult()
  };
  let ready = false;
  let disposed = false;
  let openPending = false;
  /** The search in flight; a newer one, a cancel or the tab closing aborts it. */
  let running: AbortController | null = null;

  const post = (message: DeepSearchHostMessage): void => {
    if (ready && !disposed) void panel.webview.postMessage(message);
  };
  let display = readDisplay(state.repo, deps);
  const postState = (): void => {
    display = readDisplay(state.repo, deps);
    post({
      command: "deepSearchState",
      ...state,
      locale: deps.locale ?? vscode.env.language,
      labels: readLabels(),
      display
    });
  };
  const update = (change: Partial<SearchState>): void => {
    state = { ...state, ...change };
    postState();
  };
  /** The open's outcome is that of its first search (T1); what follows is use. */
  const settleOpen = (ok: boolean): void => {
    if (!openPending) return;
    openPending = false;
    reportOpen(ok);
  };
  const abortRunning = (): boolean => {
    if (running === null) return false;
    running.abort();
    running = null;
    return true;
  };

  const run = async (kind: RunKind): Promise<void> => {
    abortRunning();
    if (!isDeepSearchable(state.query)) {
      update({ status: "idle", result: emptyDeepSearchResult() });
      settleOpen(true);
      return;
    }
    const controller = new AbortController();
    running = controller;
    const shown = kind === "search" ? [] : state.result.commits;
    if (kind === "more") update({ status: "loadingMore" });
    else {
      update({ status: "searching", result: { ...emptyDeepSearchResult(), commits: shown } });
    }

    const { repo, query, filters } = state;
    const page = await source
      .search(
        {
          repo,
          query,
          filters,
          offset: kind === "more" ? shown.length : 0,
          // The same search again keeps the pages already loaded, up to a limit.
          pageSize:
            kind === "again"
              ? Math.min(Math.max(shown.length, DEEP_SEARCH_PAGE_SIZE), MAX_DEEP_SEARCH_PAGE_SIZE)
              : DEEP_SEARCH_PAGE_SIZE
        },
        controller.signal
      )
      .catch((error: unknown) =>
        emptyDeepSearchResult(error instanceof Error ? error.message : String(error))
      );
    // Whatever stopped this search has already said what the tab shows now.
    if (running !== controller) return;
    running = null;
    if (kind !== "more") {
      update({ status: "done", result: page });
      settleOpen(page.error === null);
      return;
    }
    const failed = page.error !== null && page.commits.length === 0;
    update({
      status: "done",
      result: {
        ...page,
        commits: [...shown, ...page.commits],
        // A page that failed can be asked for again.
        hasMore: failed || page.hasMore
      }
    });
  };

  const cancel = (): void => {
    const stopped = abortRunning();
    if (!stopped) return;
    // Rows from before stay: canceling a further page loses nothing.
    update({ status: state.status === "loadingMore" ? "done" : "canceled" });
    settleOpen(true);
  };

  const runAction = async (raw: unknown): Promise<void> => {
    const action = normalizeReflogRecoveryAction(raw);
    if (action === null) return;
    const { repo } = state;
    // The tab lists its own repository only, never another worktree's.
    const result = await source.runAction(repo, { ...action, worktreePath: null });
    post({ command: "reflogActionResult", action: action.kind, error: result.error });
    // A new branch or tag makes the commit and all below it reachable.
    if (result.error === null && !disposed && repo === state.repo) void run("again");
  };

  const copyHash = async (rawHash: unknown): Promise<void> => {
    const reply = await copyCommitHash(rawHash, deps.copyText);
    if (reply !== null) post(reply);
  };

  const received = panel.webview.onDidReceiveMessage((message: DeepSearchWebviewMessage) => {
    if (message.command === "ready") {
      // Also after a reload or a restore: the new document needs the state.
      ready = true;
      postState();
    } else if (message.command === "search") {
      state = { ...state, query: normalizeDeepSearchQuery(message.query) };
      void run("search");
    } else if (message.command === "cancel") {
      cancel();
    } else if (message.command === "loadMore") {
      if (state.status === "done" && state.result.hasMore) void run("more");
    } else if (message.command === "action") {
      void runAction(message.action);
    } else if (message.command === "copyHash") {
      void copyHash(message.hash);
    } else if (message.command === "showInGraph") {
      const enabled = revealCommitInGraph(state.repo, message.hash, message.enable, deps);
      if (enabled !== null) postState();
    }
  });
  // The rows follow the graph's display settings; the search itself stands.
  const settings = vscode.workspace.onDidChangeConfiguration((event) => {
    if (
      event.affectsConfiguration("git-graph-libre.shortHashLength") ||
      event.affectsConfiguration("git-graph-libre.dateFormat") ||
      event.affectsConfiguration("git-graph-libre.repository.includeReflog") ||
      event.affectsConfiguration("git-graph-libre.repository.includeOtherRefs") ||
      event.affectsConfiguration("git-graph-libre.repository.includeUnreachableCommits")
    ) {
      postState();
    }
  });
  // The graph also saves the state of a repository for what this tab does not
  // show, such as a column width.
  const followRepo = (changed: string): void => {
    if (changed !== state.repo) return;
    const next = readDisplay(changed, deps);
    const drawn = ["includeReflog", "includeOtherRefs", "includeUnreachableCommits"] as const;
    if (drawn.some((setting) => next[setting] !== display[setting])) postState();
  };
  deps.repoManager?.registerRepoStateCallback?.(followRepo);
  const closeWithRepo = (removed: string): void => {
    if (removed === state.repo && !disposed) panel.dispose();
  };
  deps.repoManager?.registerRepoRemovedCallback(closeWithRepo);

  const show = (next: DeepSearchOpening, nextSource: DeepSearchSource): void => {
    source = nextSource;
    state = { ...state, ...next, openId: state.openId + 1 };
    panel.title = l10n.t("deepSearch.title", folderName(next.repo));
    panel.reveal(vscode.ViewColumn.Active);
    openPending = true;
    void run("search");
  };

  panel.onDidDispose(() => {
    disposed = true;
    abortRunning();
    received.dispose();
    settings.dispose();
    deps.repoManager?.deregisterRepoRemovedCallback(closeWithRepo);
    deps.repoManager?.deregisterRepoStateCallback?.(followRepo);
    if (current === show) current = undefined;
  });
  return show;
}

function readDisplay(repo: string, { repoManager }: DeepSearchTabDeps): DeepSearchDisplay {
  return {
    ...readCommitDisplay(),
    includeReflog: isRevealSettingOn(repo, "includeReflog", repoManager),
    includeOtherRefs: isRevealSettingOn(repo, "includeOtherRefs", repoManager),
    includeUnreachableCommits: isRevealSettingOn(repo, "includeUnreachableCommits", repoManager)
  };
}

function readLabels(): DeepSearchLabels {
  return {
    ...readCommitMenuLabels(),
    searchPlaceholder: l10n.t("deepSearch.searchPlaceholder"),
    search: l10n.t("deepSearch.search"),
    cancel: l10n.t("dialog.cancel"),
    includeHidden: l10n.t("deepSearch.includeHidden"),
    onlyHidden: l10n.t("deepSearch.onlyHidden"),
    graphFilters: l10n.t("deepSearch.graphFilters"),
    branches: l10n.t("ui.branches"),
    authors: l10n.t("ui.authors"),
    tags: l10n.t("ui.tags"),
    searching: l10n.t("status.searchingHistory"),
    prompt: l10n.t("deepSearch.prompt"),
    noResults: l10n.t("dialog.searchHistory.noResults"),
    noHidden: l10n.t("deepSearch.noHidden"),
    canceled: l10n.t("deepSearch.canceled"),
    error: l10n.t("deepSearch.error"),
    loadMore: l10n.t("ui.loadMore"),
    hiddenNote: l10n.t("deepSearch.hiddenNote"),
    unreachable: l10n.t("deepSearch.unreachable"),
    otherRefs: l10n.t("deepSearch.otherRefs"),
    settingReflog: l10n.t("settings.includeReflog"),
    settingOtherRefs: l10n.t("settings.includeOtherRefs"),
    settingAllHidden: l10n.t("settings.includeUnreachableCommits"),
    onlyInReflog: l10n.t("reflog.onlyInReflog"),
    columnCommit: l10n.t("ui.commit"),
    columnDate: l10n.t("ui.date"),
    columnMessage: l10n.t("reflog.column.message"),
    columnAuthor: l10n.t("ui.author"),
    columnState: l10n.t("reflog.column.state"),
    showInGraphConfirm: l10n.t("deepSearch.showInGraph.confirm"),
    showInGraphNote: l10n.t("deepSearch.showInGraph.note"),
    showInGraphSubmit: l10n.t("deepSearch.showInGraph.submit")
  };
}
