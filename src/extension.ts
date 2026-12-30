// SPDX-License-Identifier: AGPL-3.0-or-later AND MIT

import * as os from "node:os";

import * as vscode from "vscode";

import { AvatarManager } from "./avatarManager";
import { closeAllEngineRepositories } from "./backend/engine/index";
import { pruneInstalledEngineBinaries } from "./backend/engine/prune";
import { gitClientFactory } from "./backend/gitClient";
import { formatGitCommandRecord } from "./backend/utils/gitCommandLog";
import { setOperationLog } from "./backend/utils/operationLog";
import { config } from "./config";
import { DiffDocProvider } from "./diffDocProvider";
import { createWindowChannel } from "./extension/agentTools/channelServer";
import { createCheckpoints } from "./extension/agentTools/checkpointDialog";
import { createVsCodeCheckpointUi, unsavedFiles } from "./extension/agentTools/checkpointUi";
import { createProposals } from "./extension/agentTools/proposals";
import { createAgentTools } from "./extension/agentTools/register";
import { createCommandManager } from "./extension/commandManager";
import { openDiffTab } from "./extension/diffTab/diffTabPanel";
import {
  createEngineDiffTabSource,
  setDiffTabAvailableContext
} from "./extension/diffTab/engineSource";
import { explicitExtensionSettings } from "./extension/extensionSettings";
import { createHolidayGreeting, seasonalTabIconHoliday } from "./extension/holidayGreeting";
import { registerMessageHandlers } from "./extension/messageHandler";
import { createRepoManager } from "./extension/repoManager";
import { createGitTrustCommand } from "./extension/repositoryRecovery";
import { logSessionHeader } from "./extension/sessionHeader";
import { setStatsTabAvailableContext } from "./extension/statsTab/availability";
import { setSeasonalTabIconHoliday } from "./extension/tabIcon";
import { createTimelineRegistration } from "./extension/timeline";
import { buildExtensionUri } from "./extension/utils/extensionUri";
import { createLogger } from "./extension/utils/logger";
import { createVscodeDeprecationWarning } from "./extension/vscodeDeprecationWarning";
import { type WebviewBridge, webviewBridgeFactory } from "./extension/webviewBridge";
import { createWebviewPanel, type WebviewPanel } from "./extension/webviewPanel";
import { createRepoSearch } from "./extension/workspaceSearch";
import { createRepoWatcher } from "./extension/workspaceWatcher";
import { createWorktreeDiscovery } from "./extension/worktreeDiscovery";
import { ExtensionState } from "./extensionState";
import * as l10n from "./l10n";
import { initL10n } from "./l10n";
import { RepoFileWatcher } from "./repoFileWatcher";
import { StatusBarItem } from "./statusBarItem";
import { createTelemetryReporter } from "./telemetry";
import { buildActivationPayload } from "./telemetry/activationSnapshot";
import { createConsentPrompt } from "./telemetry/consentPrompt";
import { buildLanguagePayload, listBundleLanguages } from "./telemetry/language";

export function activate(context: vscode.ExtensionContext) {
  initL10n(context.extensionPath);
  const logger = createLogger(l10n.t("outputChannel.text"), {
    logDirectory: context.logUri.fsPath
  });
  context.subscriptions.push(setOperationLog(logger.log), { dispose: () => void logger.dispose() });
  void logSessionHeader(
    {
      extensionVersion: String(context.extension.packageJSON.version ?? "unknown"),
      hostVersion: vscode.version,
      appName: vscode.env.appName,
      platform: process.platform,
      arch: process.arch,
      osRelease: os.release(),
      timezoneOffsetMinutes: new Date().getTimezoneOffset(),
      logFilePath: logger.logFilePath(),
      backend: config.backend()
    },
    config.gitPath(),
    logger.log
  );
  setDiffTabAvailableContext({ backend: config.backend });
  setStatsTabAvailableContext({ backend: config.backend });
  // The universal VSIX carries every platform's engine binary; drop the ones
  // this host can never load. Production installs only — a development host
  // runs from the repository, whose built binaries are the developer's own.
  // Best effort and off the activation path: it must never delay or fail it.
  if (context.extensionMode === vscode.ExtensionMode.Production) {
    void pruneInstalledEngineBinaries(context.extensionPath).then(({ removed, freedBytes }) => {
      if (removed.length > 0) {
        logger.log(
          `[engine] removed ${removed.length} unused platform binaries (${(freedBytes / 1_000_000).toFixed(1)} MB): ${removed.join(", ")}`
        );
      }
    });
  }
  const extensionState = new ExtensionState(context);
  const avatarManager = new AvatarManager(config.gitPath, extensionState, config.backend, (repo) =>
    repoSearch.isVerified(repo)
  );
  const statusBarItem = new StatusBarItem(context, config, logger);
  // Usage telemetry. Gated twice: by VS Code's global telemetry setting,
  // which always wins, and by git-graph-libre.telemetry.enabled. With no
  // endpoint compiled in it is a total no-op.
  const telemetry = createTelemetryReporter({ config, logger });
  // Nothing is sent while the consent setting is `unset`, so the question has
  // to be put to the user. Asked once here and again on every graph open until
  // it is answered; dismissing the notification leaves it open.
  const consentPrompt = createConsentPrompt({ config, logger });
  // During a holiday window every tab carries that holiday's seasonal icon
  // pair instead of the standard color one (see `tabIcon.ts`). Resolved once
  // here, where `globalState` lives; "Never Show Again" clears it again for
  // tabs opened afterwards.
  setSeasonalTabIconHoliday(seasonalTabIconHoliday(context.globalState));
  // Warns hosts below the planned 1.101 minimum while a release that still
  // runs on them can reach them; does nothing on a current host.
  const vscodeDeprecationWarning = createVscodeDeprecationWarning({ logger });
  const holidayGreeting = createHolidayGreeting({
    config,
    storage: context.globalState,
    logger,
    onSuppressed: () => setSeasonalTabIconHoliday(null)
  });
  const gitClient = gitClientFactory(
    extensionState.getLastActiveRepo() ?? "",
    config.gitPath(),
    logger.log
  );
  const repoManager = createRepoManager(extensionState, statusBarItem, config);
  const worktreeDiscovery = createWorktreeDiscovery({
    repoManager,
    config,
    roots: () =>
      (vscode.workspace.workspaceFolders ?? []).map((folder) =>
        folder.uri.fsPath.replaceAll("\\", "/")
      )
  });
  const repoSearch = createRepoSearch(repoManager, config, logger, worktreeDiscovery);
  const repoWatcher = createRepoWatcher(repoManager, config, repoSearch);
  const timelineRegistration = createTimelineRegistration({
    config,
    repoManager,
    logger,
    telemetry
  });
  timelineRegistration.sync();
  const agentTools = createAgentTools({
    context,
    extensionVersion: String(context.extension.packageJSON.version ?? "unknown"),
    enabled: config.agentToolsEnabled,
    gitPath: config.gitPath,
    log: logger.log
  });
  void agentTools.sync();
  let currentPanel: WebviewPanel | undefined;
  const proposals = createProposals({
    enabled: config.agentToolsEnabled,
    workspaceTrusted: () => vscode.workspace.isTrusted,
    repositories: () => Object.keys(repoManager.getRepos()),
    gitPath: config.gitPath,
    record: (record) => logger.log(formatGitCommandRecord(record)),
    log: logger.log,
    view: {
      show(proposal) {
        if (currentPanel === undefined) openGraphView(undefined, undefined, true);
        return currentPanel?.showProposal(proposal) ?? false;
      },
      showCommit(proposal) {
        if (currentPanel === undefined) openGraphView(undefined, undefined, true);
        return currentPanel?.showCommitProposal(proposal) ?? false;
      },
      reveal: () => currentPanel?.revealQuietly(),
      close: (id, reason) => currentPanel?.closeProposal(id, reason),
      closeCommit: (id, reason) => currentPanel?.closeCommitProposal(id, reason),
      warnCommit: (message) => {
        void vscode.window.showWarningMessage(message);
      },
      focusRepository(repo) {
        if (extensionState.getLastActiveRepo() === repo) return;
        extensionState.setLastActiveRepo(repo);
        repoManager.sendRepos();
      }
    }
  });
  const checkpoints = createCheckpoints({
    enabled: config.agentToolsEnabled,
    workspaceTrusted: () => vscode.workspace.isTrusted,
    repositories: () => {
      const active = extensionState.getLastActiveRepo();
      const known = Object.keys(repoManager.getRepos());
      return known.sort((a, b) => Number(b === active) - Number(a === active));
    },
    gitPath: config.gitPath,
    unsavedFiles,
    ui: createVsCodeCheckpointUi(),
    record: (record) => logger.log(formatGitCommandRecord(record)),
    log: logger.log
  });
  const windowChannel = createWindowChannel({
    extensionVersion: String(context.extension.packageJSON.version ?? "unknown"),
    enabled: config.agentToolsEnabled,
    workspaceTrusted: () => vscode.workspace.isTrusted,
    repositories: () => Object.keys(repoManager.getRepos()),
    proposals,
    checkpoints,
    log: logger.log
  });
  void windowChannel.sync();

  function openGraphView(
    targetRepo?: string,
    restoredPanel?: vscode.WebviewPanel,
    /** Leaves the keyboard focus where the person has it. */
    preserveFocus = false
  ) {
    logger.log(`[panel] open target=${JSON.stringify(targetRepo ?? null)}`);
    void consentPrompt.promptIfUnset();
    void holidayGreeting.maybeShow();
    if (targetRepo) extensionState.setLastActiveRepo(targetRepo);
    const column = vscode.window.activeTextEditor?.viewColumn;
    if (currentPanel) {
      logger.log("[panel] reveal existing");
      // A restored duplicate tab yields to the live panel; dispose it or the
      // tab VS Code recreated stays behind blank and unmanaged.
      restoredPanel?.dispose();
      currentPanel.reveal(column);
      return;
    }
    const panel =
      restoredPanel ??
      vscode.window.createWebviewPanel(
        "git-graph-libre",
        l10n.t("outputChannel.text"),
        { viewColumn: column ?? vscode.ViewColumn.One, preserveFocus },
        {
          enableScripts: true,
          retainContextWhenHidden: true,
          localResourceRoots: [
            buildExtensionUri(context.extensionPath, "media"),
            buildExtensionUri(context.extensionPath, "out")
          ]
        }
      );
    panel.webview.options = {
      enableScripts: true,
      localResourceRoots: [
        buildExtensionUri(context.extensionPath, "media"),
        buildExtensionUri(context.extensionPath, "out")
      ]
    };
    let bridge!: WebviewBridge;
    const repoFileWatcher = new RepoFileWatcher(
      () => {
        if (panel.visible) bridge.post({ command: "refresh" });
        const activeRepo = extensionState.getLastActiveRepo();
        if (activeRepo !== null) timelineRegistration.notifyRepoChanged(activeRepo);
      },
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      // While the rows are shown, staging in another worktree refreshes too.
      () => config.showWorktreeChanges()
    );
    bridge = webviewBridgeFactory(panel.webview, repoFileWatcher);
    avatarManager.registerBridge(bridge.post.bind(bridge));
    const { onPanelShown, dispose: disposeHandlers } = registerMessageHandlers(bridge, {
      config,
      gitClient,
      repoManager,
      repoSearch,
      extensionState,
      avatarManager,
      repoFileWatcher,
      extensionPath: context.extensionPath,
      getLanguage: () => currentPanel?.getLanguage(),
      outputChannel: logger,
      telemetry,
      telemetryConsentPrompt: consentPrompt,
      proposals
    });
    currentPanel = createWebviewPanel({
      panel,
      bridge,
      config,
      repoFileWatcher,
      extensionPath: context.extensionPath,
      extensionState,
      avatarManager,
      repoManager,
      repoSearch,
      extensionVersion: String(context.extension.packageJSON.version ?? "unknown"),
      outputChannel: logger,
      telemetry,
      onDispose: () => {
        currentPanel = undefined;
        disposeHandlers();
      },
      onPanelShown,
      onPageGone: proposals.pageGone
    });
  }

  const commandManager = createCommandManager({
    extensionVersion: String(context.extension.packageJSON.version ?? "unknown"),
    outputChannel: logger,
    logAccess: logger,
    changedSettings: () => Object.keys(explicitExtensionSettings(context.extensionPath)),
    config,
    extensionState,
    repoManager,
    avatarManager,
    openGraphView,
    getCurrentPanel: () => currentPanel,
    trustRepository: createGitTrustCommand({ config, repoSearch, outputChannel: logger }),
    openScmDiffTab: (request) =>
      openDiffTab(
        request,
        createEngineDiffTabSource({
          gitPath: config.gitPath,
          backend: config.backend,
          isVerified: (repo) => repoSearch.isVerified(repo)
        }),
        { extensionPath: context.extensionPath, outputChannel: logger, telemetry }
      ),
    isVerified: (repo) => repoSearch.isVerified(repo),
    telemetry,
    checkpoints,
    setUpAgentTools: async () => {
      // Loaded on demand: activation has no use for the agent's Git reads.
      const { setUpAgentTools } = await import("./extension/agentTools/setup");
      const { createVsCodeSetupUi } = await import("./extension/agentTools/setupUi");
      await setUpAgentTools({
        ui: createVsCodeSetupUi(),
        enabled: config.agentToolsEnabled,
        sync: agentTools.sync,
        launcher: agentTools.launcher,
        workspaceTrusted: () => vscode.workspace.isTrusted,
        workspaceFolders: () =>
          (vscode.workspace.workspaceFolders ?? []).map((folder) => folder.uri.fsPath),
        repositories: () => Object.keys(repoManager.getRepos()),
        gitPath: config.gitPath,
        log: logger.log
      });
    }
  });

  // One activation event per session. It is the denominator every feature
  // ratio is measured against, and its settings flags are how dead settings
  // get identified. Reading the manifest can throw on a damaged install, and
  // telemetry must never be the reason activation fails.
  try {
    telemetry.logActivate({
      ...buildActivationPayload(explicitExtensionSettings(context.extensionPath)),
      // Which translation the user is reading, and which one they asked for.
      // The pair is the point: a mismatch is an unanswered request for a
      // language this build does not ship.
      ...buildLanguagePayload({
        displayLanguage: vscode.env.language,
        available: listBundleLanguages(context.extensionPath)
      })
    });
  } catch (error: unknown) {
    logger.log(`[telemetry] activation snapshot skipped: ${String(error)}`);
  }

  void vscodeDeprecationWarning.maybeShow();
  void consentPrompt.promptIfUnset();
  void holidayGreeting.maybeShow();

  void (async () => {
    repoManager.removeReposNotInWorkspace();
    if (!(await repoManager.checkReposExist())) repoManager.sendRepos();
    await repoSearch.searchWorkspaceForRepos();
    repoWatcher.startWatching();
  })();

  context.subscriptions.push(
    logger.channel,
    // Registered even when restoring is off: without a serializer, a tab VS
    // Code had already saved would come back blank and never be filled.
    vscode.window.registerWebviewPanelSerializer("git-graph-libre", {
      async deserializeWebviewPanel(panel) {
        if (!config.restoreTabOnStartup()) {
          logger.log("[panel] restore skipped (restoreTabOnStartup=false)");
          panel.dispose();
          return;
        }
        openGraphView(undefined, panel);
        await repoSearch.searchWorkspaceForRepos();
      }
    }),
    vscode.window.onDidChangeWindowState((state) => {
      if (!state.focused) return;
      void repoSearch.searchWorkspaceForRepos();
      // A file saved in another worktree trips no watcher in this window, so
      // coming back to it re-reads the worktree statuses on its own (WT2).
      currentPanel?.refreshWorktreeChanges();
    }),
    telemetry,
    ...commandManager.registerAll(),
    vscode.workspace.registerFileSystemProvider(
      DiffDocProvider.scheme,
      new DiffDocProvider({
        backend: config.backend,
        gitPath: config.gitPath,
        isVerified: (repo) => repoSearch.isVerified(repo)
      }),
      { isReadonly: true, isCaseSensitive: true }
    ),
    vscode.workspace.onDidChangeConfiguration((e) => {
      if (e.affectsConfiguration("git-graph-libre.showStatusBarItem")) {
        statusBarItem.refresh();
      } else if (e.affectsConfiguration("git-graph-libre.maxDepthOfRepoSearch")) {
        repoSearch.maxDepthChanged();
      } else if (e.affectsConfiguration("git-graph-libre.repository.order")) {
        repoManager.sendRepos();
      } else if (e.affectsConfiguration("git-graph-libre.repository.worktreesOutsideWorkspace")) {
        // Whether outside-workspace worktrees are listed is decided at a
        // scan, so the setting takes effect on the open graph by rescanning.
        void repoSearch.searchWorkspaceForRepos(true);
      } else if (e.affectsConfiguration("git-graph-libre.backend")) {
        // Readers take the preference live, so only the status indicator
        // has to be told: it would otherwise keep the old engine state.
        setDiffTabAvailableContext({ backend: config.backend });
        setStatsTabAvailableContext({ backend: config.backend });
        timelineRegistration.sync();
        void currentPanel?.refreshComponentStatus();
      } else if (e.affectsConfiguration("git-graph-libre.telemetry.enabled")) {
        // Answering the prompt writes this setting, so this is what swaps the
        // consent screen for the graph the moment the user chooses.
        currentPanel?.applyTelemetryConsentChange();
      }
      if (
        e.affectsConfiguration("git-graph-libre.agentTools.enabled") ||
        e.affectsConfiguration("git.path")
      ) {
        void agentTools.sync();
        void windowChannel.sync();
        proposals.sync();
        checkpoints.sync();
      }
      if (e.affectsConfiguration("git.path")) {
        // The binary changed under us: known repositories were validated
        // with the old one, so point the client at the new binary and
        // re-scan, pushing the updated list to the graph. Force the scan so an
        // in-flight scan started with the previous binary does not swallow it,
        // and refresh component status after the rescan publishes fresh state.
        const nextGitPath = config.gitPath();
        gitClient.setGitPath(nextGitPath);
        logger.log(
          `[config] git.path changed (${JSON.stringify(nextGitPath)}); rescanning workspace repositories`
        );
        void repoSearch
          .searchWorkspaceForRepos(true)
          .catch(() => undefined)
          .then(() => {
            void currentPanel?.refreshComponentStatus();
          });
      }
    }),
    timelineRegistration,
    repoWatcher,
    agentTools,
    windowChannel
  );

  logger.log("Extension activated successfully");
}

export function deactivate() {
  // Drop every engine handle so open packs and caches do not outlive the
  // window. Best effort: deactivation must succeed without an addon.
  closeAllEngineRepositories();
}
