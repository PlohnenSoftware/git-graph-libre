// SPDX-License-Identifier: AGPL-3.0-or-later AND MIT
import type * as vscode from "vscode";

import type { AvatarManager } from "@/avatarManager";
import type { Config } from "@/config";
import type { ExtensionState } from "@/extensionState";
import type { RepoFileWatcher } from "@/repoFileWatcher";
import type { TelemetryReporter } from "@/telemetry";
import { isConsentPending } from "@/telemetry/consentPrompt";
import { createTabOpenReporter, TAB_FEATURE_DEEP_SEARCH } from "@/telemetry/tabOpen";
import type {
  GitRepoSet,
  GraphRevealSetting,
  ProposedCommit,
  ProposedRebase,
  RepoLayout
} from "@/types";

import { buildComponentStatus, describeEngineStatus } from "./componentStatus";
import type { RepoManager } from "./repoManager";
import { registerRepositoryRecovery } from "./repositoryRecovery";
import { tabIconPaths } from "./tabIcon";
import type { WebviewBridge } from "./webviewBridge";
import { buildWebviewHtml } from "./webviewHtml";
import { listWebviewLanguages } from "./webviewLanguages";
import type { RepoSearch } from "./workspaceSearch";

let currentWebviewPanel:
  | {
      showCommit(repo: string, commitHash: string, enable?: GraphRevealSetting | null): void;
    }
  | undefined;

/**
 * Reveals `commitHash` in the open graph panel (F1-06 "Show in Graph").
 * Returns `false` when no graph panel is open yet.
 */
export function showCommitInGraph(
  repo: string,
  commitHash: string,
  enable: GraphRevealSetting | null = null
): boolean {
  if (currentWebviewPanel === undefined) return false;
  currentWebviewPanel.showCommit(repo, commitHash, enable);
  return true;
}

export function createWebviewPanel(opts: {
  panel: vscode.WebviewPanel;
  bridge: WebviewBridge;
  config: Config;
  repoFileWatcher: RepoFileWatcher;
  extensionPath: string;
  extensionState: ExtensionState;
  avatarManager: AvatarManager;
  repoManager: RepoManager;
  repoSearch?: RepoSearch;
  extensionVersion: string;
  outputChannel?: Pick<vscode.OutputChannel, "appendLine"> &
    Partial<Pick<vscode.OutputChannel, "show">>;
  telemetry?: Pick<TelemetryReporter, "logFeature">;
  onDispose: () => void;
  onPanelShown: () => void;
  /** The graph's document ended, and every dialog in it: closed, or built again. */
  onPageGone?: () => void;
}) {
  const {
    panel,
    bridge,
    config,
    repoFileWatcher,
    extensionPath,
    extensionState,
    avatarManager,
    repoManager,
    extensionVersion,
    outputChannel,
    telemetry,
    onDispose,
    onPanelShown,
    onPageGone
  } = opts;

  const disposables: vscode.Disposable[] = [];
  // The panel is created with `retainContextWhenHidden: true`, so the graph
  // document — and every state the webview keeps inside it — stays alive while
  // the panel is hidden, and re-showing it is instant. Re-assigning
  // `panel.webview.html` destroys that document, so it is reserved for genuine
  // document transitions: initial build, consent changes, and switching
  // between the startup diagnostics and graph documents.
  let isGraphViewLoaded = false;
  /**
   * Language override for this panel only, set from the webview's language
   * switcher. Held in this closure on purpose: nothing persists it, so
   * closing the graph tab ends it and the next open is back in the editor's
   * own language. Someone helping at another person's keyboard cannot leave
   * their editor changed.
   */
  let temporaryLanguage: string | undefined;
  let isPanelVisible = panel.visible;
  let hadRepositories = Object.keys(repoManager.getRepos()).length > 0;
  let disposed = false;
  let webviewReady = false;
  let pendingFileHistory: { repo: string; filePath: string } | null = null;
  /** A full history search asked for before the graph was listening, as below. */
  let pendingHistorySearch = false;
  /**
   * A reveal asked for before the webview was listening. A graph document that
   * has just been built cannot receive messages yet, and one posted to it is
   * lost, so the latest request waits here for `graphReady`.
   */
  let pendingShowCommit: {
    repo: string;
    commitHash: string;
    enable: GraphRevealSetting | null;
  } | null = null;
  /** A rebase that an agent proposed before the graph was listening. */
  let pendingProposal: ProposedRebase | null = null;
  /** A commit that an agent proposed before the graph was listening. */
  let pendingCommitProposal: ProposedCommit | null = null;
  const recovery = opts.repoSearch
    ? registerRepositoryRecovery(bridge, {
        config,
        repoSearch: opts.repoSearch,
        outputChannel,
        telemetry,
        visible: () => !disposed && panel.visible
      })
    : undefined;

  panel.iconPath = tabIconPaths(extensionPath, config.tabIconColorTheme());

  function update() {
    const result = buildWebviewHtml({
      webview: panel.webview,
      config,
      extensionPath,
      extensionState,
      repoManager,
      extensionVersion,
      language: temporaryLanguage
    });
    outputChannel?.appendLine(
      `[panel] render repos=${Object.keys(repoManager.getRepos()).length} graph=${result.isGraphLoaded}`
    );
    // "Did the engine start?" answered in the log, at the moment the graph
    // that would use it is built.
    if (result.engine !== null) {
      outputChannel?.appendLine(`[engine] ${describeEngineStatus(result.engine)}`);
    }
    panel.webview.html = result.html;
    webviewReady = false;
    pendingProposal = null;
    pendingCommitProposal = null;
    onPageGone?.();
    // Recovery is the startup screen giving way to the graph. A graph rebuilt
    // in place (a language switch) recovered from nothing, so a failure still
    // on screen must not count as a new appearance.
    if (result.isGraphLoaded && !isGraphViewLoaded) recovery?.clearFailure();
    isGraphViewLoaded = result.isGraphLoaded;
    // A reveal belongs to a graph document, and a startup screen has none to
    // receive it, so one that is still waiting would only fire much later.
    if (!result.isGraphLoaded) {
      pendingShowCommit = null;
      pendingHistorySearch = false;
    }
    hadRepositories = Object.keys(repoManager.getRepos()).length > 0;
  }

  // Bring a re-shown panel up to date without disturbing the retained
  // document: push fresh repo and graph data over the bridge instead of
  // rebuilding the HTML, which would reload the webview and drop its live
  // state. Startup diagnostics also receive live messages; only a transition
  // between startup and graph needs a fresh document.
  function syncRetainedView() {
    // The view callback ignores hidden panels, so a zero/nonzero transition
    // from while hidden is still unapplied: swap documents now, whichever
    // side of it is mounted, exactly as the visible path would have.
    if (hadRepositories !== Object.keys(repoManager.getRepos()).length > 0) {
      update();
      return;
    }
    if (!isGraphViewLoaded) {
      if (!hadRepositories) void recovery?.refresh();
      return;
    }
    bridge.post({
      command: "loadRepos",
      repos: repoManager.getRepos(),
      lastActiveRepo: extensionState.getLastActiveRepo(),
      layout: repoManager.getLayout()
    });
    bridge.post({ command: "refresh" });
  }

  function dispose() {
    if (disposed) return;
    disposed = true;
    pendingFileHistory = null;
    pendingShowCommit = null;
    pendingProposal = null;
    pendingCommitProposal = null;
    onPageGone?.();
    if (currentWebviewPanel === instance) currentWebviewPanel = undefined;
    onDispose();
    recovery?.dispose();
    panel.dispose();
    avatarManager.deregisterBridge();
    repoFileWatcher.stop();
    repoManager.deregisterViewCallback();
    while (disposables.length) {
      const x = disposables.pop();
      if (x) x.dispose();
    }
  }

  bridge.onMessage("graphReady", () => {
    webviewReady = true;
    if (pendingFileHistory !== null) {
      const next = pendingFileHistory;
      pendingFileHistory = null;
      bridge.post({ command: "showFileHistory", ...next });
    }
    if (pendingShowCommit !== null) {
      const next = pendingShowCommit;
      pendingShowCommit = null;
      bridge.post({ command: "showCommit", ...next });
    }
    if (pendingProposal !== null) {
      const proposal = pendingProposal;
      pendingProposal = null;
      bridge.post({ command: "showRebaseProposal", proposal });
    }
    if (pendingHistorySearch) {
      pendingHistorySearch = false;
      bridge.post({ command: "startHistorySearch" });
    }
    if (pendingCommitProposal !== null) {
      const proposal = pendingCommitProposal;
      pendingCommitProposal = null;
      bridge.post({ command: "showCommitProposal", proposal });
    }
  });

  bridge.onMessage("setTemporaryLanguage", (msg) => {
    if (!listWebviewLanguages(extensionPath).some((entry) => entry.id === msg.language)) return;
    temporaryLanguage = msg.language;
    outputChannel?.appendLine(`[panel] temporary language ${msg.language}`);
    telemetry?.logFeature("setTemporaryLanguage", true);
    // A rebuild rather than a message: every string in the document was
    // baked in at build time, including the toolbar and the status strip.
    update();
  });

  update();
  panel.onDidDispose(() => dispose(), null, disposables);
  panel.onDidChangeViewState(
    () => {
      if (panel.visible !== isPanelVisible) {
        if (panel.visible) {
          onPanelShown();
          syncRetainedView();
        } else {
          repoFileWatcher.stop();
        }
        isPanelVisible = panel.visible;
      }
    },
    null,
    disposables
  );

  repoManager.registerViewCallback((repos: GitRepoSet, numRepos: number, layout: RepoLayout) => {
    if (!panel.visible) return;
    outputChannel?.appendLine(`[panel] repos update repos=${numRepos} graph=${isGraphViewLoaded}`);
    if (hadRepositories !== numRepos > 0) {
      // Startup and graph have different markup and entry points.
      update();
      return;
    }
    if (!isGraphViewLoaded) return;
    bridge.post({
      command: "loadRepos",
      repos,
      lastActiveRepo: extensionState.getLastActiveRepo(),
      layout
    });
  });

  const instance = {
    /** The temporary language override, if the switcher has set one. */
    getLanguage() {
      return temporaryLanguage;
    },
    reveal(column?: vscode.ViewColumn) {
      panel.reveal(column);
      if (!isGraphViewLoaded && !hadRepositories) void recovery?.refresh();
    },
    /** Brings the graph to the front and leaves the keyboard focus where it is. */
    revealQuietly() {
      panel.reveal(undefined, true);
    },
    /**
     * Hands a proposed rebase to the graph, which answers with
     * `rebaseProposalState`. False on the startup and consent screens.
     */
    showProposal(proposal: ProposedRebase): boolean {
      if (!isGraphViewLoaded) return false;
      if (webviewReady) bridge.post({ command: "showRebaseProposal", proposal });
      else pendingProposal = proposal;
      return true;
    },
    closeProposal(id: string, reason: string) {
      if (pendingProposal?.id === id) pendingProposal = null;
      else if (isGraphViewLoaded) bridge.post({ command: "closeRebaseProposal", id, reason });
    },
    /**
     * Hands a proposed commit to the graph, which answers with
     * `commitProposalState`. False on the startup and consent screens.
     */
    showCommitProposal(proposal: ProposedCommit): boolean {
      if (!isGraphViewLoaded) return false;
      if (webviewReady) bridge.post({ command: "showCommitProposal", proposal });
      else pendingCommitProposal = proposal;
      return true;
    },
    closeCommitProposal(id: string, reason: string) {
      if (pendingCommitProposal?.id === id) pendingCommitProposal = null;
      else if (isGraphViewLoaded) bridge.post({ command: "closeCommitProposal", id, reason });
    },
    /**
     * Opens the Deep Search tab for the repository the graph shows, with its
     * Find text and filters. Only the graph knows those, so it is asked, once
     * it is listening. Without a graph there is nothing to search.
     */
    startHistorySearch() {
      if (!isGraphViewLoaded) {
        createTabOpenReporter(telemetry, TAB_FEATURE_DEEP_SEARCH)(false);
      } else if (webviewReady) {
        bridge.post({ command: "startHistorySearch" });
      } else {
        pendingHistorySearch = true;
      }
    },
    /** Re-reads the other worktrees' statuses, when the window is focused again. */
    refreshWorktreeChanges() {
      if (!isGraphViewLoaded) return;
      bridge.post({ command: "refreshWorktreeChanges" });
    },
    /** Opens file history for one repository-relative path in the graph's search results list. */
    showFileHistory(repo: string, filePath: string) {
      if (!webviewReady) {
        pendingFileHistory = { repo, filePath };
      }
      bridge.post({ command: "showFileHistory", repo, filePath });
    },
    /** Opens the Prune Stale Worktrees preview for the repository the graph shows. */
    showPruneWorktrees() {
      bridge.post({ command: "showPruneWorktrees" });
    },
    /**
     * Reveals a commit in the graph tab (F1-06 "Show in Graph"): brings the
     * panel to the front, turns on the setting the commit needs when the
     * user confirmed that, and tells the graph to focus the commit. A graph that has
     * just been built, such as one opened for this very request, is not
     * listening yet, so the request is held until it says so.
     */
    showCommit(repo: string, commitHash: string, enable: GraphRevealSetting | null = null) {
      if (enable !== null) {
        const existing = repoManager.getRepos()[repo];
        if (existing !== undefined) {
          repoManager.setRepoState?.(repo, { ...existing, [enable]: "enabled" });
        }
      }
      panel.reveal();
      if (!isGraphViewLoaded) return;
      if (!webviewReady) {
        pendingShowCommit = { repo, commitHash, enable };
        return;
      }
      bridge.post({ command: "showCommit", repo, commitHash, enable });
    },
    /**
     * Pushes fresh component status to the graph unasked. Called when the
     * backend setting or `git.path` changes, so the status indicator follows
     * them without a reload. Startup diagnostics receive their own status.
     */
    async refreshComponentStatus() {
      if (!isGraphViewLoaded) {
        if (!hadRepositories) await recovery?.refresh();
        return;
      }
      const components = await buildComponentStatus({
        preference: config.backend(),
        gitPath: config.gitPath()
      });
      outputChannel?.appendLine(`[engine] ${describeEngineStatus(components.engine)}`);
      bridge.post({ command: "componentStatus", components });
    },
    /**
     * Swaps between the consent screen and the graph when the answer changes.
     *
     * They are different documents, so this is a rebuild rather than a
     * message — and a rebuild only when what is mounted contradicts the
     * answer: the graph is up while the question has been reopened, or a
     * placeholder is up when it no longer is. An enabled ↔ disabled change
     * shows nothing new, and rebuilding then would reload the webview and
     * drop the graph's live state.
     */
    applyTelemetryConsentChange() {
      if (isGraphViewLoaded !== isConsentPending(config.telemetryConsent())) return;
      update();
    },
    dispose
  };
  currentWebviewPanel = instance;
  return instance;
}

export type WebviewPanel = ReturnType<typeof createWebviewPanel>;
