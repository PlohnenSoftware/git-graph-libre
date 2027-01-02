// SPDX-License-Identifier: AGPL-3.0-or-later

import { describe, expect, it } from "vitest";
import type * as vscode from "vscode";
import type { Config } from "@/config";
import { DEFAULT_CONTEXT_MENU_ACTIONS_VISIBILITY } from "@/contextMenuVisibility";
import type { RepoManager } from "@/extension/repoManager";
import { isStatsTabAvailable } from "@/extension/statsTab/availability";
import { buildWebviewHtml } from "@/extension/webviewHtml";
import type { ExtensionState } from "@/extensionState";
import type { GitGraphViewState } from "@/types";

function makeConfig(): Config {
  return {
    autoCenterCommitDetailsView: () => true,
    blameHeatScheme: () => "default",
    commitDetailsCompactFolders: () => true,
    commitDetailsFormatMessage: () => true,
    commitDetailsFileViewMode: () => "list" as const,
    uncommittedFileViewMode: () => "list" as const,
    contextMenuActionsVisibility: () => ({
      ...DEFAULT_CONTEXT_MENU_ACTIONS_VISIBILITY,
      tag: { ...DEFAULT_CONTEXT_MENU_ACTIONS_VISIBILITY.tag, push: false }
    }),
    dateFormat: () => "Date & Time",
    dateType: () => "Author Date",
    explorerAddToGitignore: () => true,
    fetchAvatars: () => false,
    showSignatureColumn: () => false,
    graphColors: () => ["oklch(65% 0.16 250)"],
    customBranchGlobPatterns: () => [{ name: "Features", glob: "--glob=heads/feature/*" }],
    hideBranches: () => [],
    graphFontSize: () => 15,
    graphRowHeight: () => 30,
    graphStyle: () => "rounded",
    revealHighlightColor: () => "oklch(90% 0.25 150 / 0.42)",
    includeReflog: () => false,
    includeOtherRefs: () => false,
    includeUnreachableCommits: () => false,
    shortHashLength: () => 12,
    initialLoadCommits: () => 300,
    loadMoreCommits: () => 100,
    maxDepthOfRepoSearch: () => 0,
    muteCommitsNotAncestorsOfHead: () => true,
    muteMergeCommits: () => false,
    useMailmap: () => false,
    boldCheckedOutCommit: () => true,
    showWorktreeChanges: () => true,
    colorCommitTypes: () => true,
    fetchTagsByDefault: () => false,
    showTagRemotes: () => "off",
    refBadgeOverflow: () => "prioritized",
    worktreePathTemplate: () => "",
    worktreesOutsideWorkspace: () => true,
    addTagAutoIncrementName: () => true,
    addTagShowPushTargets: () => true,
    mergeNoFastForward: () => false,
    pullBranchNoFastForward: () => true,
    createBranchCheckout: () => true,
    createBranchShowPushTargets: () => true,
    multiMergeShowLaneMode: () => true,
    onlyFollowFirstParent: () => false,
    showCurrentBranchByDefault: () => false,
    showRemoteBranches: () => true,
    remotesControl: () => "checkbox" as const,
    showStashes: () => true,
    stashDisplay: () => "graph",
    showTags: () => true,
    showStatusBarItem: () => true,
    showStatusStrip: () => true,
    restoreTabOnStartup: () => true,
    repositoryOrder: () => "path",
    showUncommittedChanges: () => true,
    telemetryConsent: () => "enabled" as const,
    tabIconColorTheme: () => "color",
    showPushAllTagsButton: () => true,
    showPullButton: () => true,
    showSyncBranch: () => true,
    agentToolsEnabled: () => false,
    // Host-only: never called from the view state, but the mock is typed as
    // the whole config shape, so the accessor stays.
    backend: () => "auto",
    gitPath: () => "git"
  };
}

function extractViewState(html: string): GitGraphViewState {
  const match = html.match(/const viewState = (.*?);<\/script>/);
  if (match === null) throw new Error("Missing serialized viewState");
  return JSON.parse(match[1]) as GitGraphViewState;
}

describe("webview HTML", () => {
  it("passes visual settings to style variables and view state", () => {
    const result = buildWebviewHtml({
      webview: {
        cspSource: "vscode-webview:",
        asWebviewUri: (uri: vscode.Uri) => `webview://${uri.fsPath}` as unknown as vscode.Uri
      } as unknown as vscode.Webview,
      config: makeConfig(),
      extensionPath: "/extension",
      extensionState: {
        isAvatarStorageAvailable: () => true,
        getLastActiveRepo: () => "/repo"
      } as ExtensionState,
      repoManager: {
        getRepos: () => ({ "/repo": { columnWidths: null } }),
        getLayout: () => ({ worktrees: {}, outside: [] })
      } as unknown as RepoManager,
      extensionVersion: "1.2.0"
    });

    const viewState = extractViewState(result.html);

    expect(result.html).toContain("--git-graph-font-size:15px;");
    expect(result.html).toContain("--git-graph-row-height:30px;");
    expect(result.html).toContain("--ngg-reveal-highlight:oklch(90% 0.25 150 / 0.42);");
    expect(viewState.commitDetailsCompactFolders).toBe(true);
    expect(viewState.commitDetailsFormatMessage).toBe(true);
    expect(viewState.commitDetailsFileViewMode).toBe("list");
    expect(viewState.showSignatureColumn).toBe(false);
    expect(viewState.stashDisplay).toBe("graph");
    expect(viewState.createBranchCheckout).toBe(true);
    expect(viewState.createBranchShowPushTargets).toBe(true);
    expect(viewState.multiMergeShowLaneMode).toBe(true);
    expect(viewState.contextMenuActionsVisibility.tag.push).toBe(false);
    expect(viewState.graphFontSize).toBe(15);
    expect(viewState.graphRowHeight).toBe(30);
    expect(viewState.revealHighlightColor).toBe("oklch(90% 0.25 150 / 0.42)");
    expect(viewState.includeUnreachableCommits).toBe(false);
    expect(viewState.customBranchGlobPatterns).toEqual([
      { name: "Features", glob: "--glob=heads/feature/*" }
    ]);
    expect(viewState.muteCommitsNotAncestorsOfHead).toBe(true);
    expect(viewState.muteMergeCommits).toBe(false);
    // Both carry non-default values here, so the assertion proves the config
    // accessor reaches the view state rather than matching a coincidental default.
    expect(viewState.boldCheckedOutCommit).toBe(true);
    expect(viewState.showWorktreeChanges).toBe(true);
    expect(viewState.colorCommitTypes).toBe(true);
    expect(viewState.fetchTagsByDefault).toBe(false);
    expect(viewState.showTagRemotes).toBe("off");
    expect(viewState.refBadgeOverflow).toBe("prioritized");
    expect(viewState.addTagAutoIncrementName).toBe(true);
    expect(viewState.addTagShowPushTargets).toBe(true);
    expect(viewState.mergeNoFastForward).toBe(false);
    expect(viewState.pullBranchNoFastForward).toBe(true);
    expect(viewState.showPushAllTagsButton).toBe(true);
    expect(viewState.showPullButton).toBe(true);
    expect(viewState.showSyncBranch).toBe(true);
    expect(viewState.showStatusStrip).toBe(true);
    expect(viewState.remotesControl).toBe("checkbox");
    expect(viewState.shortHashLength).toBe(12);
    expect(result.html).toContain('id="pullBtn"');
    expect(result.html).toContain("octicon-repo-pull");
    expect(result.html).toContain('id="settingsWidgetBacking" hidden');
    expect(result.html).toContain('id="settingsWidget" role="dialog" aria-modal="true"');
  });

  it("wraps the status strip and toolbar in a floating top bar", () => {
    const result = buildWebviewHtml({
      webview: {
        cspSource: "vscode-webview:",
        asWebviewUri: (uri: vscode.Uri) => `webview://${uri.fsPath}` as unknown as vscode.Uri
      } as unknown as vscode.Webview,
      config: makeConfig(),
      extensionPath: "/extension",
      extensionState: {
        isAvatarStorageAvailable: () => true,
        getLastActiveRepo: () => "/repo"
      } as ExtensionState,
      repoManager: {
        getRepos: () => ({ "/repo": { columnWidths: null } }),
        getLayout: () => ({ worktrees: {}, outside: [] })
      } as unknown as RepoManager,
      extensionVersion: "1.2.0"
    });

    const topBarIndex = result.html.indexOf('<div id="topBar">');
    const statusIndex = result.html.indexOf('id="statusStrip"');
    const controlsIndex = result.html.indexOf('id="controls"');
    expect(topBarIndex).toBeGreaterThan(-1);
    expect(statusIndex).toBeGreaterThan(topBarIndex);
    expect(controlsIndex).toBeGreaterThan(statusIndex);
    expect(result.html).not.toContain("scrollShadow");
  });

  it("hides the status strip in HTML on first paint when showStatusStrip is off", () => {
    const result = buildWebviewHtml({
      webview: {
        cspSource: "vscode-webview:",
        asWebviewUri: (uri: vscode.Uri) => `webview://${uri.fsPath}` as unknown as vscode.Uri
      } as unknown as vscode.Webview,
      config: { ...makeConfig(), showStatusStrip: () => false },
      extensionPath: "/extension",
      extensionState: {
        isAvatarStorageAvailable: () => true,
        getLastActiveRepo: () => "/repo"
      } as ExtensionState,
      repoManager: {
        getRepos: () => ({ "/repo": { columnWidths: null } }),
        getLayout: () => ({ worktrees: {}, outside: [] })
      } as unknown as RepoManager,
      extensionVersion: "1.2.0"
    });

    const viewState = extractViewState(result.html);
    expect(viewState.showStatusStrip).toBe(false);
    const stripTag = result.html.match(/<section id="statusStrip"[^>]*>/)?.[0] ?? "";
    expect(stripTag).toContain(" hidden>");
  });

  it("builds the startup screen, not a generic message, when no repository is open", () => {
    const result = buildWebviewHtml({
      webview: {
        cspSource: "vscode-webview:",
        asWebviewUri: (uri: vscode.Uri) => `webview://${uri.fsPath}` as unknown as vscode.Uri
      } as unknown as vscode.Webview,
      config: makeConfig(),
      extensionPath: "/extension",
      extensionState: {
        isAvatarStorageAvailable: () => true,
        getLastActiveRepo: () => null
      } as ExtensionState,
      repoManager: {
        getRepos: () => ({}),
        getLayout: () => ({ worktrees: {}, outside: [] })
      } as unknown as RepoManager,
      extensionVersion: "1.2.0"
    });

    expect(result.isGraphLoaded).toBe(false);
    expect(result.html).toContain('id="startupTitle"');
    expect(result.html).toContain("startup.min.js");
    expect(result.html).not.toContain("web.min.js");
    expect(result.html).toContain(
      '<input id="repoSearchDepth" type="number" min="0" max="20" step="1" required'
    );
    // The old placeholder guessed at both causes at once.
    expect(result.html).not.toContain("Either the current workspace");
  });

  it("hides the Statistics toolbar button in HTML when the backend is git-cli (F3-03)", () => {
    const cliResult = buildWebviewHtml({
      webview: {
        cspSource: "vscode-webview:",
        asWebviewUri: (uri: vscode.Uri) => `webview://${uri.fsPath}` as unknown as vscode.Uri
      } as unknown as vscode.Webview,
      config: { ...makeConfig(), backend: () => "git-cli" },
      extensionPath: "/extension",
      extensionState: {
        isAvatarStorageAvailable: () => true,
        getLastActiveRepo: () => "/repo"
      } as ExtensionState,
      repoManager: {
        getRepos: () => ({ "/repo": { columnWidths: null } }),
        getLayout: () => ({ worktrees: {}, outside: [] })
      } as unknown as RepoManager,
      extensionVersion: "1.2.0"
    });
    const cliBtn = cliResult.html.match(/<button id="statisticsBtn"[^>]*>/)?.[0] ?? "";
    expect(cliBtn).toContain(" hidden>");

    const autoResult = buildWebviewHtml({
      webview: {
        cspSource: "vscode-webview:",
        asWebviewUri: (uri: vscode.Uri) => `webview://${uri.fsPath}` as unknown as vscode.Uri
      } as unknown as vscode.Webview,
      config: makeConfig(),
      extensionPath: "/extension",
      extensionState: {
        isAvatarStorageAvailable: () => true,
        getLastActiveRepo: () => "/repo"
      } as ExtensionState,
      repoManager: {
        getRepos: () => ({ "/repo": { columnWidths: null } }),
        getLayout: () => ({ worktrees: {}, outside: [] })
      } as unknown as RepoManager,
      extensionVersion: "1.2.0"
    });
    const autoBtn = autoResult.html.match(/<button id="statisticsBtn"[^>]*>/)?.[0] ?? "";
    const expectedAvailable = isStatsTabAvailable({ backend: () => "auto" });
    expect(autoBtn.includes(" hidden>")).toBe(!expectedAvailable);
  });

  it("allows data URIs for both file icon images and icon fonts in CSP", () => {
    const result = buildWebviewHtml({
      webview: {
        cspSource: "vscode-webview:",
        asWebviewUri: (uri: vscode.Uri) => `webview://${uri.fsPath}` as unknown as vscode.Uri
      } as unknown as vscode.Webview,
      config: makeConfig(),
      extensionPath: "/extension",
      extensionState: {
        isAvatarStorageAvailable: () => true,
        getLastActiveRepo: () => "/repo"
      } as ExtensionState,
      repoManager: {
        getRepos: () => ({ "/repo": { columnWidths: null } }),
        getLayout: () => ({ worktrees: {}, outside: [] })
      } as unknown as RepoManager,
      extensionVersion: "1.2.0"
    });

    const csp =
      result.html.match(/http-equiv="Content-Security-Policy" content="([^"]+)"/)?.[1] ?? "";
    expect(csp).toContain("img-src data:;");
    expect(csp).toContain("font-src data:;");
  });
});
