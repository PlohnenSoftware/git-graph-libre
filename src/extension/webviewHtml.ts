// SPDX-License-Identifier: AGPL-3.0-or-later AND MIT

import * as vscode from "vscode";

import { engineComponentStatus } from "@/backend/engine/index";
import { getNonce } from "@/backend/utils/nonce";
import type { Config } from "@/config";
import { buildExtensionUri } from "@/extension/utils/extensionUri";
import type { ExtensionState } from "@/extensionState";
import * as l10n from "@/l10n";
import { isConsentPending } from "@/telemetry/consentPrompt";
import { resolveBundleLanguage } from "@/telemetry/language";
import type { EngineComponentStatus, GitGraphViewState } from "@/types";

import type { RepoManager } from "./repoManager";
import { isStatsTabAvailable } from "./statsTab/availability";
import { buildTelemetryConsentScreen } from "./webviewConsentScreen";
import { getWebviewLocalizedStrings } from "./webviewL10n";
import { createBundleTranslator, listWebviewLanguages } from "./webviewLanguages";
import { buildStartupScreen } from "./webviewStartupScreen";
import { buildWebviewStatusStrip } from "./webviewStatusStrip";
import { buildWebviewToolbar } from "./webviewToolbar";

/**
 * Safely escape JSON for embedding in HTML script tags.
 * Prevents XSS by escaping characters that could break out of script context.
 */
function escapeJsonForHtml(obj: object): string {
  return JSON.stringify(obj)
    .replaceAll("<", String.raw`\u003c`)
    .replaceAll(">", String.raw`\u003e`)
    .replaceAll("&", String.raw`\u0026`);
}

export function buildWebviewHtml(opts: {
  webview: vscode.Webview;
  config: Config;
  extensionPath: string;
  extensionState: ExtensionState;
  repoManager: RepoManager;
  extensionVersion: string;
  /** Temporary override; absent means the editor's display language. */
  language?: string;
}): { html: string; isGraphLoaded: boolean; engine: EngineComponentStatus | null } {
  const { webview, config, extensionPath, extensionState, repoManager, extensionVersion } = opts;
  const nonce = getNonce();
  const languages = listWebviewLanguages(extensionPath);
  const language =
    opts.language ??
    resolveBundleLanguage(
      vscode.env.language,
      languages.map((entry) => entry.id)
    );
  const l10nStrings =
    opts.language === undefined
      ? getWebviewLocalizedStrings()
      : getWebviewLocalizedStrings(createBundleTranslator(extensionPath, opts.language));
  const viewState: GitGraphViewState = {
    autoCenterCommitDetailsView: config.autoCenterCommitDetailsView(),
    commitDetailsCompactFolders: config.commitDetailsCompactFolders(),
    commitDetailsFormatMessage: config.commitDetailsFormatMessage(),
    commitDetailsFileViewMode: config.commitDetailsFileViewMode(),
    uncommittedFileViewMode: config.uncommittedFileViewMode(),
    contextMenuActionsVisibility: config.contextMenuActionsVisibility(),
    dateFormat: config.dateFormat(),
    fetchAvatars: config.fetchAvatars() && extensionState.isAvatarStorageAvailable(),
    showSignatureColumn: config.showSignatureColumn(),
    graphColors: config.graphColors(),
    customBranchGlobPatterns: config.customBranchGlobPatterns(),
    graphFontSize: config.graphFontSize(),
    graphRowHeight: config.graphRowHeight(),
    graphStyle: config.graphStyle(),
    revealHighlightColor: config.revealHighlightColor(),
    includeReflog: config.includeReflog(),
    includeOtherRefs: config.includeOtherRefs(),
    includeUnreachableCommits: config.includeUnreachableCommits(),
    initialLoadCommits: config.initialLoadCommits(),
    lastActiveRepo: extensionState.getLastActiveRepo(),
    loadMoreCommits: config.loadMoreCommits(),
    muteCommitsNotAncestorsOfHead: config.muteCommitsNotAncestorsOfHead(),
    muteMergeCommits: config.muteMergeCommits(),
    boldCheckedOutCommit: config.boldCheckedOutCommit(),
    showWorktreeChanges: config.showWorktreeChanges(),
    colorCommitTypes: config.colorCommitTypes(),
    fetchTagsByDefault: config.fetchTagsByDefault(),
    showTagRemotes: config.showTagRemotes(),
    refBadgeOverflow: config.refBadgeOverflow(),
    worktreePathTemplate: config.worktreePathTemplate(),
    addTagAutoIncrementName: config.addTagAutoIncrementName(),
    addTagShowPushTargets: config.addTagShowPushTargets(),
    mergeNoFastForward: config.mergeNoFastForward(),
    createBranchCheckout: config.createBranchCheckout(),
    createBranchShowPushTargets: config.createBranchShowPushTargets(),
    pullBranchNoFastForward: config.pullBranchNoFastForward(),
    multiMergeShowLaneMode: config.multiMergeShowLaneMode(),
    onlyFollowFirstParent: config.onlyFollowFirstParent(),
    repos: repoManager.getRepos(),
    repoLayout: repoManager.getLayout(),
    showCurrentBranchByDefault: config.showCurrentBranchByDefault(),
    showRemoteBranches: config.showRemoteBranches(),
    remotesControl: config.remotesControl(),
    showStashes: config.showStashes(),
    stashDisplay: config.stashDisplay(),
    showTags: config.showTags(),
    showPushAllTagsButton: config.showPushAllTagsButton(),
    showPullButton: config.showPullButton(),
    showSyncBranch: config.showSyncBranch(),
    showStatusStrip: config.showStatusStrip(),
    shortHashLength: config.shortHashLength(),
    language,
    languages
  };

  const numRepos = Object.keys(viewState.repos).length;
  let styleVars = `--git-graph-font-size:${viewState.graphFontSize}px; --git-graph-row-height:${viewState.graphRowHeight}px; --ngg-reveal-highlight:${viewState.revealHighlightColor}; `,
    colorParams = "";
  for (let i = 0; i < viewState.graphColors.length; i++) {
    styleVars += `--git-graph-color${i}:${viewState.graphColors[i]}; `;
    colorParams += `[data-color="${i}"]{--git-graph-color:var(--git-graph-color${i});} `;
  }

  const mediaUri = (file: string) =>
    webview.asWebviewUri(buildExtensionUri(extensionPath, "media", file));
  const compiledOutputUri = (file: string) =>
    webview.asWebviewUri(buildExtensionUri(extensionPath, "out", file));

  // Order matters: a workspace with no repository cannot show a graph at all,
  // so that screen states the more fundamental blocker and comes first.
  const consentGate = numRepos > 0 && isConsentPending(config.telemetryConsent());

  let body: string;
  // Read only for the graph document, the one that shows it: a placeholder
  // has nothing to read with, so it has no reason to load the addon.
  let engine: EngineComponentStatus | null = null;
  if (consentGate) {
    body = buildTelemetryConsentScreen(l10nStrings, nonce, styleVars);
  } else if (numRepos > 0) {
    engine = engineComponentStatus(config.backend());
    const statsTabAvailable = isStatsTabAvailable({ backend: config.backend });
    body = `<body style="${styleVars}">
		<div id="topBar">
		${buildWebviewStatusStrip(l10nStrings, extensionVersion, engine.state, viewState.showStatusStrip)}
		<div id="stashListSlot"></div>
		${buildWebviewToolbar(l10nStrings, { statsTabAvailable, remotesControl: viewState.remotesControl })}
		<div id="rebaseBannerSlot"></div>
		</div>
		<div id="settingsWidgetBacking" hidden></div>
		<aside id="settingsWidget" role="dialog" aria-modal="true" tabindex="-1" aria-label="${l10nStrings.settings}" hidden></aside>
		<div id="content">
			<div id="commitGraph"></div>
			<div id="commitTable"></div>
		</div>
		<div id="footer"></div>
		<ul id="contextMenu" role="menu"></ul>
			<div id="dialogBacking"></div>
			<div id="dialog"></div>
		<script nonce="${nonce}">const viewState = ${escapeJsonForHtml(viewState)};</script>
		<script nonce="${nonce}">const l10n = ${escapeJsonForHtml(l10nStrings)};</script>
		<script src="${compiledOutputUri("web.min.js")}"></script>
		</body>`;
  } else {
    body = buildStartupScreen(l10nStrings, styleVars).replace(
      "</body>",
      `
      <script nonce="${nonce}">const l10n = ${escapeJsonForHtml(l10nStrings)};</script>
      <script src="${compiledOutputUri("startup.min.js")}"></script></body>`
    );
  }

  const html = `<!DOCTYPE html>
	<html lang="en">
		<head>
			<meta charset="UTF-8">
			<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src ${webview.cspSource} 'unsafe-inline'; script-src ${webview.cspSource} 'nonce-${nonce}'; img-src data:; font-src data:;">
			<meta name="viewport" content="width=device-width, initial-scale=1.0">
			<link rel="stylesheet" type="text/css" href="${mediaUri("tokens.css")}">
			<link rel="stylesheet" type="text/css" href="${mediaUri("base.css")}">
			<link rel="stylesheet" type="text/css" href="${mediaUri("checkbox.css")}">
			<link rel="stylesheet" type="text/css" href="${mediaUri("select.css")}">
			<link rel="stylesheet" type="text/css" href="${mediaUri("table.css")}">
			<link rel="stylesheet" type="text/css" href="${mediaUri("commit-details.css")}">
			<link rel="stylesheet" type="text/css" href="${mediaUri("refs.css")}">
			<link rel="stylesheet" type="text/css" href="${mediaUri("toolbar.css")}">
			<link rel="stylesheet" type="text/css" href="${mediaUri("settings.css")}">
			<link rel="stylesheet" type="text/css" href="${mediaUri("dialogs.css")}">
			<link rel="stylesheet" type="text/css" href="${mediaUri("dropdown.css")}">
			<link rel="stylesheet" type="text/css" href="${mediaUri("rebase-banner.css")}">
			<link rel="stylesheet" type="text/css" href="${mediaUri("rebase-editor.css")}">
			<title>${l10n.t("outputChannel.text")}</title>
			<style>${colorParams}"</style>
		</head>
		${body}
	</html>`;

  return { html, isGraphLoaded: numRepos > 0 && !consentGate, engine };
}
