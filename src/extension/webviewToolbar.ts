// SPDX-License-Identifier: AGPL-3.0-or-later AND MIT

import { octicon } from "@/octicons";
import type { RemotesControlMode } from "@/types";

import type { LocalizedStrings } from "./webviewL10n";

function escapeAttribute(value: string): string {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll('"', "&quot;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;");
}

function buildToolbarButton(opts: {
  id: string;
  label: string;
  icon: string;
  hidden?: boolean;
}): string {
  const label = escapeAttribute(opts.label);
  const hidden = opts.hidden === true ? " hidden" : "";
  return `<button id="${opts.id}" class="toolbarIconButton" type="button" title="${label}" aria-label="${label}"${hidden}><span class="toolbarIcon" aria-hidden="true">${opts.icon}</span></button>`;
}

function buildToolbarDropdownGroup(opts: {
  id: string;
  label: string;
  selectId: string;
  hidden?: boolean;
}): string {
  const label = escapeAttribute(opts.label);
  const hidden = opts.hidden === true ? " hidden" : "";
  return `<span id="${opts.id}" class="toolbarGroup" title="${label}"${hidden}>
      <span class="toolbarLabel unselectable">${label}</span>
      <div id="${opts.selectId}" class="dropdown"></div>
    </span>`;
}

export type WebviewToolbarOptions = {
  /** Whether the engine-only Statistics tab can be offered (F3-03). Defaults to true. */
  statsTabAvailable?: boolean;
  /** Which control the toolbar renders for remote branches. Defaults to "checkbox". */
  remotesControl?: RemotesControlMode;
};

export function buildWebviewToolbar(
  l10n: LocalizedStrings,
  options: WebviewToolbarOptions = {}
): string {
  const showRemoteBranches = escapeAttribute(l10n.showRemoteBranches);
  const toolbar = escapeAttribute(l10n.toolbar);
  const findCommits = escapeAttribute(l10n.findCommits);
  const findCommitsPlaceholder = escapeAttribute(l10n.findCommitsPlaceholder);
  const useRemotesDropdown = options.remotesControl === "dropdown";
  const checkboxHidden = useRemotesDropdown ? " hidden" : "";

  return `<header id="controls" class="gitGraphToolbar" role="toolbar" aria-label="${toolbar}">
    ${buildToolbarDropdownGroup({ id: "repoControl", label: l10n.repo, selectId: "repoSelect" })}
    ${buildToolbarDropdownGroup({ id: "branchControl", label: l10n.branches, selectId: "branchSelect" })}
    ${buildToolbarDropdownGroup({ id: "authorControl", label: l10n.authors, selectId: "authorSelect" })}
    ${buildToolbarDropdownGroup({ id: "tagControl", label: l10n.tags, selectId: "tagSelect" })}
    <label id="showRemoteBranchesControl" class="toolbarCheckbox"${checkboxHidden}>
      <input type="checkbox" id="showRemoteBranchesCheckbox" value="1" checked>
      <span>${showRemoteBranches}</span>
    </label>
    ${buildToolbarDropdownGroup({ id: "remoteControl", label: l10n.remotes, selectId: "remoteSelect", hidden: !useRemotesDropdown })}
    <span id="findControl" class="toolbarFind" hidden>
      <input id="findInput" class="toolbarFindInput" type="search" aria-label="${findCommits}" placeholder="${findCommitsPlaceholder}" autocomplete="off" spellcheck="false">
      <span id="findMatchCount" class="toolbarFindCount" aria-live="polite"></span>
      ${buildToolbarButton({ id: "findSearchHistoryBtn", label: l10n.searchHistory, icon: octicon("history") })}
      ${buildToolbarButton({ id: "findPreviousBtn", label: l10n.findPrevious, icon: octicon("arrow-up") })}
      ${buildToolbarButton({ id: "findNextBtn", label: l10n.findNext, icon: octicon("arrow-down") })}
      ${buildToolbarButton({ id: "findClearBtn", label: l10n.findClear, icon: octicon("x") })}
    </span>
    <span class="toolbarActions">
      ${buildToolbarButton({ id: "findBtn", label: l10n.findCommits, icon: octicon("search") })}
      ${buildToolbarButton({ id: "blinkHeadBtn", label: l10n.locateHead, icon: octicon("crosshairs") })}
      ${buildToolbarButton({ id: "fetchBtn", label: l10n.fetch, icon: octicon("download"), hidden: true })}
      ${buildToolbarButton({ id: "pullBtn", label: l10n.pull, icon: octicon("repo-pull"), hidden: true })}
      ${buildToolbarButton({ id: "syncBtn", label: l10n.sync, icon: octicon("arrow-switch"), hidden: true })}
      ${buildToolbarButton({ id: "pushTagsBtn", label: l10n.pushAllTags, icon: octicon("upload"), hidden: true })}
      ${buildToolbarButton({ id: "reflogBtn", label: l10n.showReflog, icon: octicon("history") })}
      ${buildToolbarButton({ id: "statisticsBtn", label: l10n.showStatistics, icon: octicon("graph"), hidden: options.statsTabAvailable === false })}
      ${buildToolbarButton({ id: "worktreesBtn", label: l10n.worktrees, icon: octicon("file-directory") })}
      ${buildToolbarButton({ id: "settingsBtn", label: l10n.settings, icon: octicon("gear") })}
      ${buildToolbarButton({ id: "refreshBtn", label: l10n.refresh, icon: octicon("sync") })}
    </span>
  </header>`;
}
