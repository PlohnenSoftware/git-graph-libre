// SPDX-License-Identifier: AGPL-3.0-or-later

import type { GitRemote, GitRepoConfig } from "@/backend/types";
import { octicon } from "@/octicons";
import type {
  ExtensionSetting,
  GitRepoState,
  RepoBooleanOverride,
  SettingsWidgetTab
} from "@/types";

import {
  COAUTHOR_AGENTS,
  CONTRIBUTOR_ERAS,
  type CoauthorAgent,
  type ContributorEra
} from "./contributors";
import { type ExtensionSettingGroupId, groupExtensionSettings } from "./settingsGroups";
import type { StatusStripSnapshot } from "./statusStrip";
import { escapeHtml } from "./utils/html";
import { toOklch } from "./utils/oklchColor";

export const REPO_BOOLEAN_OVERRIDES = ["default", "enabled", "disabled"] as const;
export type RepoBooleanSettingKey =
  | "includeReflog"
  | "includeUnreachableCommits"
  | "onlyFollowFirstParent"
  | "showRemoteBranches"
  | "showStashes"
  | "showTags";

type SettingsLabels = {
  title: string;
  close: string;
  repositoryTab: string;
  extensionTab: string;
  contributorsTab: string;
  contributorsThanks: string;
  contributorsEraLibre: string;
  contributorsEraFork: string;
  contributorsEraOriginal: string;
  contributorsEraEngine: string;
  contributorsEraLibreLicense: string;
  contributorsEraForkLicense: string;
  contributorsEraOriginalLicense: string;
  contributorsEraEngineLicense: string;
  contributorsMitNote: string;
  contributorsAgents: string;
  contributorsAgentsNote: string;
  general: string;
  repositoryName: string;
  repositoryWorktreesNote: string;
  edit: string;
  clear: string;
  showRemoteBranches: string;
  showStashes: string;
  showTags: string;
  branchesOnLoad: string;
  branchesOnLoadDefault: string;
  branchesOnLoadAll: string;
  branchesOnLoadSelected: string;
  branchesOnLoadNames: string;
  branchesOnLoadHead: string;
  includeReflog: string;
  includeUnreachableCommits: string;
  onlyFollowFirstParent: string;
  defaultOn: string;
  defaultOff: string;
  enabled: string;
  disabled: string;
  userDetails: string;
  userName: string;
  userEmail: string;
  local: string;
  global: string;
  notSet: string;
  addUserDetails: string;
  editUserDetails: string;
  removeUserDetails: string;
  remoteConfiguration: string;
  remoteFetchUrl: string;
  remotePushUrl: string;
  remoteHidden: string;
  remoteVisible: string;
  addRemote: string;
  editRemote: string;
  deleteRemote: string;
  fetchRemote: string;
  pruneRemote: string;
  hideRemote: string;
  showRemote: string;
  noRemotes: string;
  issueLinking: string;
  issuePattern: string;
  issueUrlTemplate: string;
  noIssueLinking: string;
  addIssueLinking: string;
  removeIssueLinking: string;
  pullRequestCreation: string;
  pullRequestRemote: string;
  pullRequestBaseBranch: string;
  pullRequestUrlTemplate: string;
  pullRequestPushBeforeCreate: string;
  noPullRequestCreation: string;
  configurePullRequest: string;
  removePullRequest: string;
  repositoryConfiguration: string;
  exportRepositoryConfiguration: string;
  importRepositoryConfiguration: string;
  extensionSettings: string;
  extensionSettingsLoading: string;
  extensionSearchPlaceholder: string;
  extensionSearchClear: string;
  extensionSearchCount: string;
  extensionSearchNoResults: string;
  extensionScopeDefault: string;
  extensionScopeGlobal: string;
  extensionScopeWorkspace: string;
  extensionScopeWorkspaceFolder: string;
  extensionJsonEdit: string;
  extensionGraphColors: string;
  extensionGraphColorsPreview: string;
  extensionGraphColorsLightness: string;
  extensionGraphColorsChroma: string;
  exportExtensionSettings: string;
  importExtensionSettings: string;
  extensionGroupGraphAppearance: string;
  extensionGroupCommitsStagingDiff: string;
  extensionGroupRepositoryBranchesWorktrees: string;
  extensionGroupDialogs: string;
  extensionGroupBlame: string;
  extensionGroupWorkflowShortcuts: string;
  extensionGroupWorkflowShortcutsDescription: string;
  extensionGroupEngineTelemetryAdvanced: string;
  statusStrip: string;
  statusEngineUnavailable: string;
  statusEngineOff: string;
};

export type SettingsWidgetModel = {
  repo: string;
  repoState: GitRepoState;
  config: GitRepoConfig;
  remotes: GitRemote[];
  hasLinkedWorktrees: boolean;
  defaults: Record<RepoBooleanSettingKey, boolean>;
  activeTab: SettingsWidgetTab;
  extensionSettings: ExtensionSetting[] | null;
  extensionSearchQuery?: string;
  statusStrip?: StatusStripSnapshot;
  labels: SettingsLabels;
};

export type ExtensionSearchFilterResult = {
  matched: number;
  total: number;
  filtering: boolean;
};

export function tokenizeExtensionSearchQuery(query: string): string[] {
  return query
    .trim()
    .toLowerCase()
    .split(/\s+/)
    .filter((token) => token !== "");
}

export function buildExtensionSettingSearchText(setting: ExtensionSetting): string {
  const parts: string[] = [
    setting.title,
    setting.description,
    setting.configKey,
    setting.key,
    ...(setting.enum ?? []),
    ...(setting.enumDescriptions ?? [])
  ];
  return parts
    .filter((part) => part !== "")
    .join(" ")
    .toLowerCase();
}

export function matchesSearchText(searchText: string, tokens: readonly string[]): boolean {
  if (tokens.length === 0) return true;
  return tokens.every((token) => searchText.includes(token));
}

export function matchesExtensionSettingSearch(setting: ExtensionSetting, query: string): boolean {
  const tokens = tokenizeExtensionSearchQuery(query);
  if (tokens.length === 0) return true;
  return matchesSearchText(buildExtensionSettingSearchText(setting), tokens);
}

export function formatExtensionSearchCount(
  template: string,
  matched: number,
  total: number
): string {
  return template.replace("{0}", String(matched)).replace("{1}", String(total));
}

/**
 * Filters rendered Extension tab rows in place without rebuilding the widget
 * DOM, preserving input focus and caret position while the user types.
 */
export function applyExtensionSettingsSearchFilter(
  container: ParentNode,
  query: string,
  countTemplate: string
): ExtensionSearchFilterResult {
  const clearBtn = container.querySelector<HTMLButtonElement>("#settingsExtensionSearchClear");
  if (clearBtn !== null) clearBtn.hidden = query === "";

  const tokens = tokenizeExtensionSearchQuery(query);
  const filtering = tokens.length > 0;
  const rows = container.querySelectorAll<HTMLElement>(".settingsExtensionRow");
  const total = rows.length;
  let matched = 0;

  for (const row of rows) {
    const searchText = row.dataset.searchText ?? "";
    const isMatch = matchesSearchText(searchText, tokens);
    row.hidden = !isMatch;
    if (isMatch) matched += 1;
  }

  for (const group of container.querySelectorAll<HTMLElement>(".settingsExtensionGroup")) {
    const groupRows = group.querySelectorAll<HTMLElement>(".settingsExtensionRow");
    const hasVisibleRow = Array.from(groupRows).some((row) => !row.hidden);
    group.hidden = !hasVisibleRow;
  }

  const countElem = container.querySelector<HTMLElement>("#settingsExtensionSearchCount");
  if (countElem !== null) {
    const showCount = filtering && total > 0;
    countElem.hidden = !showCount;
    countElem.textContent = showCount
      ? formatExtensionSearchCount(countTemplate, matched, total)
      : "";
  }

  const emptyElem = container.querySelector<HTMLElement>("#settingsExtensionSearchEmpty");
  if (emptyElem !== null) {
    emptyElem.hidden = !(filtering && total > 0 && matched === 0);
  }

  const statusSection = container.querySelector<HTMLElement>("#settingsStatusSection");
  if (statusSection !== null) {
    statusSection.hidden = filtering;
  }

  return { matched, total, filtering };
}

const booleanSettingOrder: Array<{ key: RepoBooleanSettingKey; label: keyof SettingsLabels }> = [
  { key: "showRemoteBranches", label: "showRemoteBranches" },
  { key: "showStashes", label: "showStashes" },
  { key: "showTags", label: "showTags" },
  { key: "includeReflog", label: "includeReflog" },
  { key: "includeUnreachableCommits", label: "includeUnreachableCommits" },
  { key: "onlyFollowFirstParent", label: "onlyFollowFirstParent" }
];

export function normalizeRepoBooleanOverride(value: unknown): RepoBooleanOverride {
  return (REPO_BOOLEAN_OVERRIDES as readonly unknown[]).includes(value)
    ? (value as RepoBooleanOverride)
    : "default";
}

export function resolveRepoBooleanOverride(
  value: RepoBooleanOverride | undefined,
  defaultValue: boolean
): boolean {
  const normalized = normalizeRepoBooleanOverride(value);
  if (normalized === "default") return defaultValue;
  return normalized === "enabled";
}

export function getRepoBasename(repo: string) {
  const normalized = repo.replaceAll("\\", "/");
  const parts = normalized.split("/").filter((part) => part !== "");
  return parts.at(-1) ?? repo;
}

export function getRepoDisplayName(repo: string, repoState: GitRepoState) {
  const displayName = repoState.displayName?.trim();
  return displayName === undefined || displayName === "" ? getRepoBasename(repo) : displayName;
}

function selectedAttr(value: string, selected: string) {
  return value === selected ? " selected" : "";
}

function renderOverrideSelect(model: SettingsWidgetModel, key: RepoBooleanSettingKey) {
  const labels = model.labels;
  const current = normalizeRepoBooleanOverride(model.repoState[key]);
  const defaultLabel = model.defaults[key] ? labels.defaultOn : labels.defaultOff;
  return `<select class="settingsOverrideSelect" data-setting="${key}">
    <option value="default"${selectedAttr("default", current)}>${escapeHtml(defaultLabel)}</option>
    <option value="enabled"${selectedAttr("enabled", current)}>${escapeHtml(labels.enabled)}</option>
    <option value="disabled"${selectedAttr("disabled", current)}>${escapeHtml(labels.disabled)}</option>
  </select>`;
}

function renderBooleanSettingRows(model: SettingsWidgetModel) {
  return booleanSettingOrder
    .map(
      (setting) => `<div class="settingsRow">
        <span>${escapeHtml(String(model.labels[setting.label]))}</span>
        ${renderOverrideSelect(model, setting.key)}
      </div>`
    )
    .join("");
}

function renderBranchesOnLoadRows(model: SettingsWidgetModel) {
  const labels = model.labels;
  const setting = model.repoState.branchesOnLoad;
  const mode = setting?.mode ?? "default";
  const option = (value: string, label: string) =>
    `<option value="${value}"${selectedAttr(value, mode)}>${escapeHtml(label)}</option>`;
  const select = `<div class="settingsRow">
        <span>${escapeHtml(labels.branchesOnLoad)}</span>
        <select id="settingsBranchesOnLoad" class="settingsOverrideSelect" aria-label="${escapeHtml(labels.branchesOnLoad)}">
          ${option("default", labels.branchesOnLoadDefault)}
          ${option("all", labels.branchesOnLoadAll)}
          ${option("selected", labels.branchesOnLoadSelected)}
        </select>
      </div>`;
  if (setting?.mode !== "selected") return select;

  return `${select}
      <div class="settingsRow">
        <span>${escapeHtml(labels.branchesOnLoadNames)}</span>
        <input type="text" id="settingsBranchesOnLoadNames" class="settingsBranchNames" spellcheck="false" placeholder="main, origin/main" aria-label="${escapeHtml(labels.branchesOnLoadNames)}" value="${escapeHtml(setting.names.join(", "))}">
      </div>
      <div class="settingsRow">
        <span></span>
        <label class="settingsBranchHead"><input type="checkbox" id="settingsBranchesOnLoadHead"${setting.includeCheckedOut ? " checked" : ""}> ${escapeHtml(labels.branchesOnLoadHead)}</label>
      </div>`;
}

function configValueText(
  value: { local: string | null; global: string | null },
  labels: SettingsLabels
) {
  if (value.local !== null) return { text: value.local, scope: labels.local };
  if (value.global !== null) return { text: value.global, scope: labels.global };
  return { text: labels.notSet, scope: "" };
}

function renderConfigValue(
  value: { local: string | null; global: string | null },
  labels: SettingsLabels
) {
  const details = configValueText(value, labels);
  const scope =
    details.scope === "" ? "" : `<span class="settingsScope">${escapeHtml(details.scope)}</span>`;
  return `<span class="settingsValue" title="${escapeHtml(details.text)}">${escapeHtml(details.text)}</span>${scope}`;
}

function hasUserDetails(config: GitRepoConfig) {
  return (
    config.userName.local !== null ||
    config.userName.global !== null ||
    config.userEmail.local !== null ||
    config.userEmail.global !== null
  );
}

function firstRemoteUrl(urls: string[]) {
  return urls[0] ?? "";
}

function renderRemoteUrl(value: string, labels: SettingsLabels) {
  const text = value === "" ? labels.notSet : value;
  return `<span class="settingsValue" title="${escapeHtml(text)}">${escapeHtml(text)}</span>`;
}

function isRemoteHidden(remote: GitRemote, repoState: GitRepoState) {
  return (repoState.hiddenRemotes ?? []).includes(remote.name);
}

function renderRemoteRows(model: SettingsWidgetModel) {
  if (model.remotes.length === 0) {
    return `<div class="settingsRow settingsRowFull">${escapeHtml(model.labels.noRemotes)}</div>`;
  }

  return model.remotes
    .map((remote) => {
      const hidden = isRemoteHidden(remote, model.repoState);
      return `<div class="settingsRemoteRow" data-remote="${escapeHtml(remote.name)}">
        <div class="settingsRemoteSummary">
          <span class="settingsValue" title="${escapeHtml(remote.name)}">${escapeHtml(remote.name)}</span>
          <span class="settingsScope">${escapeHtml(hidden ? model.labels.remoteHidden : model.labels.remoteVisible)}</span>
        </div>
        <div class="settingsRemoteUrls">
          <span>${escapeHtml(model.labels.remoteFetchUrl)}</span>
          ${renderRemoteUrl(firstRemoteUrl(remote.fetchUrls), model.labels)}
          <span>${escapeHtml(model.labels.remotePushUrl)}</span>
          ${renderRemoteUrl(firstRemoteUrl(remote.pushUrls), model.labels)}
        </div>
        <div class="settingsActions">
          <button class="settingsTextButton settingsToggleRemoteVisibility" type="button" data-remote="${escapeHtml(remote.name)}">${escapeHtml(hidden ? model.labels.showRemote : model.labels.hideRemote)}</button>
          <button class="settingsTextButton settingsFetchRemote" type="button" data-remote="${escapeHtml(remote.name)}">${escapeHtml(model.labels.fetchRemote)}</button>
          <button class="settingsTextButton settingsPruneRemote" type="button" data-remote="${escapeHtml(remote.name)}">${escapeHtml(model.labels.pruneRemote)}</button>
          <button class="settingsTextButton settingsEditRemote" type="button" data-remote="${escapeHtml(remote.name)}">${escapeHtml(model.labels.editRemote)}</button>
          <button class="settingsTextButton danger settingsDeleteRemote" type="button" data-remote="${escapeHtml(remote.name)}">${escapeHtml(model.labels.deleteRemote)}</button>
        </div>
      </div>`;
    })
    .join("");
}

function renderIssueLinkingSection(model: SettingsWidgetModel) {
  const labels = model.labels;
  const config = model.repoState.issueLinking ?? null;
  const body =
    config === null
      ? `<div class="settingsRow settingsRowFull">${escapeHtml(labels.noIssueLinking)}</div>
        <div class="settingsActions">
          <button id="settingsEditIssueLinking" class="settingsTextButton" type="button">${escapeHtml(labels.addIssueLinking)}</button>
        </div>`
      : `<div class="settingsRow">
          <span>${escapeHtml(labels.issuePattern)}</span>
          <span class="settingsValue" title="${escapeHtml(config.pattern)}">${escapeHtml(config.pattern)}</span>
        </div>
        <div class="settingsRow">
          <span>${escapeHtml(labels.issueUrlTemplate)}</span>
          <span class="settingsValue" title="${escapeHtml(config.urlTemplate)}">${escapeHtml(config.urlTemplate)}</span>
        </div>
        <div class="settingsActions">
          <button id="settingsEditIssueLinking" class="settingsTextButton" type="button">${escapeHtml(labels.edit)}</button>
          <button id="settingsRemoveIssueLinking" class="settingsTextButton danger" type="button">${escapeHtml(labels.removeIssueLinking)}</button>
        </div>`;

  return `<section class="settingsSection">
    <h3>${escapeHtml(labels.issueLinking)}</h3>
    ${body}
  </section>`;
}

function renderPullRequestSection(model: SettingsWidgetModel) {
  const labels = model.labels;
  const config = model.repoState.pullRequest ?? null;
  let pushBeforeCreateLabel = "";
  if (config !== null) {
    pushBeforeCreateLabel = config.pushBeforeCreate ? labels.enabled : labels.disabled;
  }
  const body =
    config === null
      ? `<div class="settingsRow settingsRowFull">${escapeHtml(labels.noPullRequestCreation)}</div>
        <div class="settingsActions">
          <button id="settingsEditPullRequest" class="settingsTextButton" type="button">${escapeHtml(labels.configurePullRequest)}</button>
        </div>`
      : `<div class="settingsRow">
          <span>${escapeHtml(labels.pullRequestRemote)}</span>
          <span class="settingsValue" title="${escapeHtml(config.remoteName)}">${escapeHtml(config.remoteName)}</span>
        </div>
        <div class="settingsRow">
          <span>${escapeHtml(labels.pullRequestBaseBranch)}</span>
          <span class="settingsValue" title="${escapeHtml(config.baseBranch)}">${escapeHtml(config.baseBranch)}</span>
        </div>
        <div class="settingsRow">
          <span>${escapeHtml(labels.pullRequestUrlTemplate)}</span>
          <span class="settingsValue" title="${escapeHtml(config.urlTemplate)}">${escapeHtml(config.urlTemplate)}</span>
        </div>
        <div class="settingsRow">
          <span>${escapeHtml(labels.pullRequestPushBeforeCreate)}</span>
          <span class="settingsValue">${escapeHtml(pushBeforeCreateLabel)}</span>
        </div>
        <div class="settingsActions">
          <button id="settingsEditPullRequest" class="settingsTextButton" type="button">${escapeHtml(labels.edit)}</button>
          <button id="settingsRemovePullRequest" class="settingsTextButton danger" type="button">${escapeHtml(labels.removePullRequest)}</button>
        </div>`;

  return `<section class="settingsSection">
    <h3>${escapeHtml(labels.pullRequestCreation)}</h3>
    ${body}
  </section>`;
}

function renderRepositoryConfigurationSection(model: SettingsWidgetModel) {
  const labels = model.labels;
  return `<section class="settingsSection">
    <h3>${escapeHtml(labels.repositoryConfiguration)}</h3>
    <div class="settingsActions">
      <button id="settingsExportRepoConfig" class="settingsTextButton" type="button">${escapeHtml(labels.exportRepositoryConfiguration)}</button>
      <button id="settingsImportRepoConfig" class="settingsTextButton" type="button">${escapeHtml(labels.importRepositoryConfiguration)}</button>
    </div>
  </section>`;
}

/** Git's own settings are shared by every worktree, so say so once when there are any (W34F). */
function renderWorktreeNote(model: SettingsWidgetModel) {
  if (!model.hasLinkedWorktrees) return "";
  return `<p class="settingsRepoNote">${escapeHtml(model.labels.repositoryWorktreesNote)}</p>`;
}

function renderRepositoryTab(model: SettingsWidgetModel) {
  const labels = model.labels;
  const repoName = getRepoDisplayName(model.repo, model.repoState);
  const hasDetails = hasUserDetails(model.config);
  return `${renderWorktreeNote(model)}<section class="settingsSection">
      <h3>${escapeHtml(labels.general)}</h3>
      <div class="settingsRow">
        <span>${escapeHtml(labels.repositoryName)}</span>
        <span class="settingsNameCell">
          <span class="settingsValue" title="${escapeHtml(model.repo)}">${escapeHtml(repoName)}</span>
          <button id="settingsEditRepoName" class="settingsTextButton" type="button">${escapeHtml(labels.edit)}</button>
          ${
            model.repoState.displayName === undefined || model.repoState.displayName === null
              ? ""
              : `<button id="settingsClearRepoName" class="settingsTextButton" type="button">${escapeHtml(labels.clear)}</button>`
          }
        </span>
      </div>
      ${renderBooleanSettingRows(model)}
      ${renderBranchesOnLoadRows(model)}
    </section>
    <section class="settingsSection">
      <h3>${escapeHtml(labels.userDetails)}</h3>
      <div class="settingsRow">
        <span>${escapeHtml(labels.userName)}</span>
        <span>${renderConfigValue(model.config.userName, labels)}</span>
      </div>
      <div class="settingsRow">
        <span>${escapeHtml(labels.userEmail)}</span>
        <span>${renderConfigValue(model.config.userEmail, labels)}</span>
      </div>
      <div class="settingsActions">
        <button id="settingsEditUserDetails" class="settingsTextButton" type="button">${escapeHtml(hasDetails ? labels.editUserDetails : labels.addUserDetails)}</button>
        ${
          hasDetails
            ? `<button id="settingsRemoveUserDetails" class="settingsTextButton danger" type="button">${escapeHtml(labels.removeUserDetails)}</button>`
            : ""
        }
      </div>
    </section>
    <section class="settingsSection">
      <h3>${escapeHtml(labels.remoteConfiguration)}</h3>
      ${renderRemoteRows(model)}
      <div class="settingsActions">
        <button id="settingsAddRemote" class="settingsTextButton" type="button">${escapeHtml(labels.addRemote)}</button>
      </div>
    </section>
    ${renderIssueLinkingSection(model)}
    ${renderPullRequestSection(model)}
    ${renderRepositoryConfigurationSection(model)}`;
}

function renderExtensionSearchBar(
  model: SettingsWidgetModel,
  query: string,
  matchedCount: number,
  totalCount: number
) {
  const labels = model.labels;
  const hasQuery = query !== "";
  const tokens = tokenizeExtensionSearchQuery(query);
  const showCount = model.extensionSettings !== null && tokens.length > 0 && totalCount > 0;
  const countText = showCount
    ? formatExtensionSearchCount(labels.extensionSearchCount, matchedCount, totalCount)
    : "";
  const actions =
    model.extensionSettings === null
      ? ""
      : `<div class="settingsExtensionHeaderActions">
          <button id="settingsExportExtensionSettings" class="settingsTextButton" type="button">${escapeHtml(labels.exportExtensionSettings)}</button>
          <button id="settingsImportExtensionSettings" class="settingsTextButton" type="button">${escapeHtml(labels.importExtensionSettings)}</button>
        </div>`;

  return `<div class="settingsExtensionSearchBar">
      <div class="settingsExtensionSearchField">
        <span class="settingsExtensionSearchIcon" aria-hidden="true">${octicon("search")}</span>
        <input id="settingsExtensionSearchInput" class="settingsExtensionSearchInput" type="text" value="${escapeHtml(query)}" placeholder="${escapeHtml(labels.extensionSearchPlaceholder)}" aria-label="${escapeHtml(labels.extensionSearchPlaceholder)}" autocomplete="off" spellcheck="false">
        <button id="settingsExtensionSearchClear" class="settingsExtensionSearchClear" type="button" title="${escapeHtml(labels.extensionSearchClear)}" aria-label="${escapeHtml(labels.extensionSearchClear)}"${hasQuery ? "" : " hidden"}>${octicon("x")}</button>
      </div>
      <span id="settingsExtensionSearchCount" class="settingsExtensionSearchCount" role="status" aria-live="polite"${showCount ? "" : " hidden"}>${escapeHtml(countText)}</span>
      ${actions}
    </div>`;
}

function extensionGroupTitle(groupId: ExtensionSettingGroupId, labels: SettingsLabels): string {
  const titles: Record<ExtensionSettingGroupId, string> = {
    graphAppearance: labels.extensionGroupGraphAppearance,
    commitsStagingDiff: labels.extensionGroupCommitsStagingDiff,
    repositoryBranchesWorktrees: labels.extensionGroupRepositoryBranchesWorktrees,
    dialogs: labels.extensionGroupDialogs,
    blame: labels.extensionGroupBlame,
    workflowShortcuts: labels.extensionGroupWorkflowShortcuts,
    engineTelemetryAdvanced: labels.extensionGroupEngineTelemetryAdvanced
  };
  return titles[groupId];
}

function extensionGroupDescription(
  groupId: ExtensionSettingGroupId,
  labels: SettingsLabels
): string {
  return groupId === "workflowShortcuts" ? labels.extensionGroupWorkflowShortcutsDescription : "";
}

function renderExtensionSettingGroup(
  groupId: ExtensionSettingGroupId,
  rowsHtml: string,
  labels: SettingsLabels,
  hidden: boolean
) {
  const title = extensionGroupTitle(groupId, labels);
  const description = extensionGroupDescription(groupId, labels);
  const descriptionHtml =
    description === "" ? "" : `<p class="settingsGroupDescription">${escapeHtml(description)}</p>`;
  return `<section class="settingsSection settingsExtensionList settingsExtensionGroup" data-settings-group="${escapeHtml(groupId)}"${hidden ? " hidden" : ""}>
      <h3>${escapeHtml(title)}</h3>
      ${descriptionHtml}
      ${rowsHtml}
    </section>`;
}

function renderExtensionStatusSection(model: SettingsWidgetModel, hidden: boolean) {
  const status = model.statusStrip;
  if (status === undefined) return "";
  const labels = model.labels;
  const busy = status.state === "loading" || status.state === "action" ? "true" : "false";
  return `<section id="settingsStatusSection" class="settingsSection settingsStatusSection" aria-label="${escapeHtml(labels.statusStrip)}"${hidden ? " hidden" : ""}>
      <h3>${escapeHtml(labels.statusStrip)}</h3>
      <div class="settingsStatusBody">
        <div id="settingsStatusLine" class="settingsStatusLine" role="status" aria-live="polite" aria-atomic="true" aria-busy="${busy}" data-state="${escapeHtml(status.state)}" data-engine="${escapeHtml(status.engine)}">
          <span class="settingsStatusSummary">
            <span class="statusIndicator" aria-hidden="true"></span>
            <span id="settingsStatusText">${escapeHtml(status.message)}</span>
            <span id="settingsStatusEngineNote" class="statusEngineNote">${escapeHtml(labels.statusEngineUnavailable)}</span>
            <span id="settingsStatusEngineOffNote" class="statusEngineNote">${escapeHtml(labels.statusEngineOff)}</span>
          </span>
          <span id="settingsStatusVersion" class="settingsStatusVersion" title="${escapeHtml(status.versionTitle)}">${escapeHtml(status.versionText)}</span>
        </div>
        <div id="settingsComponentStatus" class="settingsComponentStatus"></div>
      </div>
    </section>`;
}

function renderExtensionTab(model: SettingsWidgetModel) {
  const labels = model.labels;
  const query = model.extensionSearchQuery ?? "";
  const tokens = tokenizeExtensionSearchQuery(query);
  const statusSection = renderExtensionStatusSection(model, tokens.length > 0);
  if (model.extensionSettings === null) {
    return `${renderExtensionSearchBar(model, query, 0, 0)}
    ${statusSection}
    <section class="settingsSection">
      <h3>${escapeHtml(labels.extensionSettings)}</h3>
      <div class="settingsRow settingsRowFull">${escapeHtml(labels.extensionSettingsLoading)}</div>
    </section>`;
  }

  let matchedCount = 0;
  const groupsHtml = groupExtensionSettings(model.extensionSettings)
    .map((group) => {
      let groupMatched = 0;
      const rows = group.settings
        .map((setting) => {
          const searchText = buildExtensionSettingSearchText(setting);
          const matched = matchesSearchText(searchText, tokens);
          if (matched) {
            matchedCount += 1;
            groupMatched += 1;
          }
          return renderExtensionSettingRow(setting, labels, searchText, !matched);
        })
        .join("");
      return renderExtensionSettingGroup(group.id, rows, labels, groupMatched === 0);
    })
    .join("");
  const showEmpty = tokens.length > 0 && model.extensionSettings.length > 0 && matchedCount === 0;

  return `${renderExtensionSearchBar(model, query, matchedCount, model.extensionSettings.length)}
    ${statusSection}
    ${groupsHtml}
    <div id="settingsExtensionSearchEmpty" class="settingsRowFull settingsExtensionSearchEmpty"${showEmpty ? "" : " hidden"}>${escapeHtml(labels.extensionSearchNoResults)}</div>`;
}

function renderExtensionSettingRow(
  setting: ExtensionSetting,
  labels: SettingsLabels,
  searchText: string,
  hidden: boolean
) {
  // A boolean setting is a checkbox row: the whole row is a <label> (the
  // shared .checkRow, checkbox.css), so a click anywhere on it toggles the
  // box. A label takes phrasing content only, so its inner blocks are spans;
  // every other row keeps its divs and their inputs.
  const toggle = isToggleSetting(setting);
  const part = toggle ? "span" : "div";
  const description =
    setting.description === ""
      ? ""
      : `<span class="settingsDescription">${escapeHtml(setting.description)}</span>`;
  const body = `<${part} class="settingsExtensionMeta">
      <span class="settingsValue" title="${escapeHtml(setting.key)}">${escapeHtml(setting.title)}</span>
      <span class="settingsScope">${escapeHtml(scopeLabel(setting.scope, labels))}</span>
      ${description}
    </${part}>
    <${part} class="settingsExtensionEditor">
      ${renderExtensionSettingEditor(setting, labels)}
    </${part}>`;
  const attrs = `data-setting-key="${escapeHtml(setting.key)}" data-search-text="${escapeHtml(searchText)}"${hidden ? " hidden" : ""}`;
  if (toggle) {
    return `<label class="settingsExtensionRow checkRow" ${attrs}>${body}</label>`;
  }
  return `<div class="settingsExtensionRow" ${attrs}>${body}</div>`;
}

/** A boolean setting the editor renders as a checkbox, the same test as renderExtensionSettingEditor. */
function isToggleSetting(setting: ExtensionSetting) {
  return setting.type === "boolean" && setting.enum === undefined;
}

function renderExtensionSettingEditor(setting: ExtensionSetting, labels: SettingsLabels) {
  if (setting.key === "git-graph-libre.graphColors")
    return renderGraphColorsEditor(setting, labels);
  if (setting.key === "git-graph-libre.revealHighlightColor")
    return renderColorStringEditor(setting);
  if (setting.enum !== undefined) return renderEnumEditor(setting);
  if (setting.type === "boolean") return renderBooleanEditor(setting);
  if (setting.type === "number") return renderNumberEditor(setting);
  if (setting.type === "string") return renderStringEditor(setting);
  return renderJsonEditor(setting, labels);
}

function renderBooleanEditor(setting: ExtensionSetting) {
  const checked = setting.value === true ? " checked" : "";
  return `<input class="settingsExtensionInput" type="checkbox" data-setting-key="${escapeHtml(setting.key)}" data-setting-type="boolean"${checked}>`;
}

function renderNumberEditor(setting: ExtensionSetting) {
  const minimum = setting.minimum === undefined ? "" : ` min="${setting.minimum}"`;
  const maximum = setting.maximum === undefined ? "" : ` max="${setting.maximum}"`;
  return `<input class="settingsExtensionInput settingsNumberInput" type="number" data-setting-key="${escapeHtml(setting.key)}" data-setting-type="number" value="${escapeHtml(scalarSettingValue(setting.value))}"${minimum}${maximum}>`;
}

function renderStringEditor(setting: ExtensionSetting) {
  return `<input class="settingsExtensionInput settingsStringInput" type="text" data-setting-key="${escapeHtml(setting.key)}" data-setting-type="string" value="${escapeHtml(scalarSettingValue(setting.value))}">`;
}

function renderColorStringEditor(setting: ExtensionSetting) {
  const value = scalarSettingValue(setting.value);
  return `<span class="settingsColorStringEditor">
    ${renderColorSwatch(value)}
    ${renderStringEditor(setting)}
  </span>`;
}

function renderEnumEditor(setting: ExtensionSetting) {
  const value = scalarSettingValue(setting.value);
  const options = setting.enum ?? [];
  return `<select class="settingsExtensionInput settingsEnumInput" data-setting-key="${escapeHtml(setting.key)}" data-setting-type="string">
    ${options
      .map((option, index) => {
        const selected = option === value ? " selected" : "";
        const label = setting.enumDescriptions?.[index] ?? option;
        return `<option value="${escapeHtml(option)}"${selected}>${escapeHtml(label)}</option>`;
      })
      .join("")}
  </select>`;
}

function renderJsonEditor(setting: ExtensionSetting, labels: SettingsLabels) {
  const value = JSON.stringify(setting.value, null, 2);
  return `<span class="settingsValue settingsJsonValue" title="${escapeHtml(value)}">${escapeHtml(value)}</span>
    <button class="settingsTextButton settingsEditJsonSetting" type="button" data-setting-key="${escapeHtml(setting.key)}">${escapeHtml(labels.extensionJsonEdit)}</button>`;
}

function renderGraphColorsEditor(setting: ExtensionSetting, labels: SettingsLabels) {
  const colors = Array.isArray(setting.value)
    ? setting.value.filter((value): value is string => typeof value === "string")
    : [];
  const firstColor = colors[0] === undefined ? null : toOklch(colors[0]);
  const lightness = firstColor?.l ?? 63;
  const chroma = firstColor?.c ?? 0.2;
  return `<div class="settingsGraphColorsEditor">
    <div class="settingsColorGrid" aria-label="${escapeHtml(labels.extensionGraphColors)}">
      ${colors.map((color) => renderColorSwatch(color)).join("")}
    </div>
    <div class="settingsColorPreview" aria-label="${escapeHtml(labels.extensionGraphColorsPreview)}">
      ${colors
        .slice(0, 8)
        .map((color) => `<span style="--settings-swatch:${escapeHtml(color)}"></span>`)
        .join("")}
    </div>
    <label class="settingsPaletteSliderRow">
      <span>${escapeHtml(labels.extensionGraphColorsLightness)}</span>
      <input class="settingsPaletteSlider" type="range" min="0" max="100" step="1" value="${escapeHtml(String(Math.round(lightness)))}" data-setting-key="${escapeHtml(setting.key)}" data-channel="lightness">
    </label>
    <label class="settingsPaletteSliderRow">
      <span>${escapeHtml(labels.extensionGraphColorsChroma)}</span>
      <input class="settingsPaletteSlider" type="range" min="0" max="0.4" step="0.01" value="${escapeHtml(String(Math.round(chroma * 100) / 100))}" data-setting-key="${escapeHtml(setting.key)}" data-channel="chroma">
    </label>
    ${renderJsonEditor(setting, labels)}
  </div>`;
}

function renderColorSwatch(color: string) {
  return `<span class="settingsColorSwatch" title="${escapeHtml(color)}" style="--settings-swatch:${escapeHtml(color)}"></span>`;
}

function scalarSettingValue(value: ExtensionSetting["value"]) {
  if (typeof value === "string" || typeof value === "number" || typeof value === "boolean") {
    return String(value);
  }
  return "";
}

function scopeLabel(scope: ExtensionSetting["scope"], labels: SettingsLabels) {
  const scopeLabels: Record<ExtensionSetting["scope"], string> = {
    default: labels.extensionScopeDefault,
    global: labels.extensionScopeGlobal,
    workspace: labels.extensionScopeWorkspace,
    workspaceFolder: labels.extensionScopeWorkspaceFolder
  };
  return scopeLabels[scope];
}

function eraHeading(id: ContributorEra["id"], labels: SettingsLabels) {
  const headings = {
    libre: labels.contributorsEraLibre,
    fork: labels.contributorsEraFork,
    original: labels.contributorsEraOriginal,
    engine: labels.contributorsEraEngine
  };
  return headings[id];
}

function eraLicense(id: ContributorEra["id"], labels: SettingsLabels) {
  const licenses = {
    libre: labels.contributorsEraLibreLicense,
    fork: labels.contributorsEraForkLicense,
    original: labels.contributorsEraOriginalLicense,
    engine: labels.contributorsEraEngineLicense
  };
  return licenses[id];
}

function agentDetail(agent: CoauthorAgent) {
  const variants = agent.variants.join(", ");
  return [agent.maker, variants].filter((part) => part !== undefined && part !== "").join(" · ");
}

function renderAgentItem(agent: CoauthorAgent) {
  const detail = agentDetail(agent);
  const detailHtml =
    detail === "" ? "" : ` <span class="settingsContributorMeta">${escapeHtml(detail)}</span>`;
  return `<li>${escapeHtml(agent.name)}${detailHtml}</li>`;
}

function renderPersonItem(person: string) {
  return `<li>${escapeHtml(person)}</li>`;
}

function renderEraSection(era: ContributorEra, labels: SettingsLabels) {
  const items = era.people.map(renderPersonItem).join("");
  return `<section class="settingsSection settingsContributorsSection">
      <h3>${escapeHtml(eraHeading(era.id, labels))}</h3>
      <p class="settingsContributorMeta settingsContributorMetaBlock">${escapeHtml(eraLicense(era.id, labels))}</p>
      <ul class="settingsContributorList">${items}</ul>
    </section>`;
}

function renderContributorsTab(labels: SettingsLabels) {
  const eras = CONTRIBUTOR_ERAS.map((era) => renderEraSection(era, labels)).join("");
  const agents = COAUTHOR_AGENTS.map(renderAgentItem).join("");
  return `<p class="settingsContributorsThanks">${escapeHtml(labels.contributorsThanks)}</p>
    ${eras}
    <p class="settingsContributorMeta settingsContributorMetaBlock">${escapeHtml(labels.contributorsMitNote)}</p>
    <section class="settingsSection settingsContributorsSection">
      <h3>${escapeHtml(labels.contributorsAgents)}</h3>
      <div class="settingsContributorsAgents">
        <p class="settingsContributorsNote">${escapeHtml(labels.contributorsAgentsNote)}</p>
        <ul class="settingsContributorList">${agents}</ul>
      </div>
    </section>`;
}

function tabSelectedAttr(activeTab: SettingsWidgetTab, tab: SettingsWidgetTab) {
  return activeTab === tab ? "true" : "false";
}

function tabHiddenAttr(activeTab: SettingsWidgetTab, tab: SettingsWidgetTab) {
  return activeTab === tab ? "" : " hidden";
}

export function renderSettingsWidget(model: SettingsWidgetModel) {
  const labels = model.labels;
  return `<div class="settingsWidgetHead">
    <div class="settingsWidgetHeader">
      <h2>${escapeHtml(labels.title)}</h2>
      <button id="settingsCloseBtn" class="settingsCloseButton" type="button" title="${escapeHtml(labels.close)}" aria-label="${escapeHtml(labels.close)}">${octicon("x")}</button>
    </div>
    <div class="settingsTabs" role="tablist" aria-label="${escapeHtml(labels.title)}">
      <button id="settingsRepositoryTab" class="settingsTab" role="tab" type="button" aria-selected="${tabSelectedAttr(model.activeTab, "repository")}" aria-controls="settingsRepositoryPanel" tabindex="${model.activeTab === "repository" ? "0" : "-1"}" data-settings-tab="repository">${escapeHtml(labels.repositoryTab)}</button>
      <button id="settingsExtensionTab" class="settingsTab" role="tab" type="button" aria-selected="${tabSelectedAttr(model.activeTab, "extension")}" aria-controls="settingsExtensionPanel" tabindex="${model.activeTab === "extension" ? "0" : "-1"}" data-settings-tab="extension">${escapeHtml(labels.extensionTab)}</button>
      <button id="settingsContributorsTab" class="settingsTab" role="tab" type="button" aria-selected="${tabSelectedAttr(model.activeTab, "contributors")}" aria-controls="settingsContributorsPanel" tabindex="${model.activeTab === "contributors" ? "0" : "-1"}" data-settings-tab="contributors">${escapeHtml(labels.contributorsTab)}</button>
    </div>
    </div>
    <div id="settingsRepositoryPanel" class="settingsTabPanel" role="tabpanel" aria-labelledby="settingsRepositoryTab"${tabHiddenAttr(model.activeTab, "repository")}>
      ${renderRepositoryTab(model)}
    </div>
    <div id="settingsExtensionPanel" class="settingsTabPanel" role="tabpanel" aria-labelledby="settingsExtensionTab"${tabHiddenAttr(model.activeTab, "extension")}>
      ${renderExtensionTab(model)}
    </div>
    <div id="settingsContributorsPanel" class="settingsTabPanel" role="tabpanel" aria-labelledby="settingsContributorsTab"${tabHiddenAttr(model.activeTab, "contributors")}>
      ${renderContributorsTab(labels)}
    </div>`;
}
