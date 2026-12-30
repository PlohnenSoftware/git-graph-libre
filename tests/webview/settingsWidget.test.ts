// SPDX-License-Identifier: AGPL-3.0-or-later

import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

import type { GitRepoConfig } from "@/backend/types";
import type { ExtensionSetting, GitRepoState } from "@/types";
import { COAUTHOR_AGENTS, CONTRIBUTOR_ERAS } from "@/webview/contributors";
import {
  classifyExtensionSetting,
  EXTENSION_SETTING_GROUP_ORDER,
  groupExtensionSettings,
  WORKFLOW_SHORTCUT_CONFIG_KEYS
} from "@/webview/settingsGroups";
import { renderSettingsWidget, type SettingsWidgetModel } from "@/webview/settingsWidget";
import type { StatusStripSnapshot } from "@/webview/statusStrip";
import { readWebviewCss } from "./utils/webviewCss";

const repoState: GitRepoState = { columnWidths: null };
const config: GitRepoConfig = {
  userName: { local: null, global: "Ada" },
  userEmail: { local: null, global: "ada@example.test" }
};

const labels: SettingsWidgetModel["labels"] = {
  title: "Settings",
  close: "Close settings",
  repositoryTab: "Repository",
  extensionTab: "Extension",
  contributorsTab: "Contributors",
  contributorsThanks: "Thanks to everyone.",
  contributorsEraLibre: "Libre era",
  contributorsEraFork: "Fork era",
  contributorsEraOriginal: "Original era",
  contributorsEraEngine: "Engine era",
  contributorsEraLibreLicense: "Libre license",
  contributorsEraForkLicense: "Fork license",
  contributorsEraOriginalLicense: "Original license",
  contributorsEraEngineLicense: "Engine license",
  contributorsMitNote: "MIT note.",
  contributorsAgents: "AI agents",
  contributorsAgentsNote: "Agents co-authored commits.",
  general: "General",
  repositoryName: "Repository name",
  repositoryWorktreesNote: "Git settings on this tab apply to every worktree of this repository.",
  edit: "Edit",
  clear: "Clear",
  showRemoteBranches: "Show remote branches",
  showStashes: "Show stashes",
  showTags: "Show tags",
  branchesOnLoad: "Branches shown on load",
  branchesOnLoadDefault: "As the extension setting says",
  branchesOnLoadAll: "All branches",
  branchesOnLoadSelected: "These branches",
  branchesOnLoadNames: "Branch names, separated by commas",
  branchesOnLoadHead: "and the checked-out branch",
  includeReflog: "Include reflog",
  includeOtherRefs: "Include other refs",
  includeUnreachableCommits: "Include unreachable commits",
  onlyFollowFirstParent: "Only follow first parent",
  defaultOn: "Default: On",
  defaultOff: "Default: Off",
  enabled: "Enabled",
  disabled: "Disabled",
  userDetails: "User Details",
  userName: "User name",
  userEmail: "User email",
  local: "Local",
  global: "Global",
  notSet: "Not set",
  addUserDetails: "Add user details",
  editUserDetails: "Edit user details",
  removeUserDetails: "Remove user details",
  remoteConfiguration: "Remote Configuration",
  remoteFetchUrl: "Fetch URL",
  remotePushUrl: "Push URL",
  remoteHidden: "Hidden",
  remoteVisible: "Visible",
  addRemote: "Add remote",
  editRemote: "Edit remote",
  deleteRemote: "Delete remote",
  fetchRemote: "Fetch",
  pruneRemote: "Prune",
  hideRemote: "Hide",
  showRemote: "Show",
  noRemotes: "No remotes",
  issueLinking: "Issue Linking",
  issuePattern: "Issue pattern",
  issueUrlTemplate: "Issue URL template",
  noIssueLinking: "No issue linking",
  addIssueLinking: "Add issue linking",
  removeIssueLinking: "Remove issue linking",
  pullRequestCreation: "Pull Request Creation",
  pullRequestRemote: "Remote",
  pullRequestBaseBranch: "Base branch",
  pullRequestUrlTemplate: "URL template",
  pullRequestPushBeforeCreate: "Push before create",
  noPullRequestCreation: "No pull request creation",
  configurePullRequest: "Configure pull request",
  removePullRequest: "Remove pull request",
  repositoryConfiguration: "Repository Configuration",
  exportRepositoryConfiguration: "Export Repository Configuration",
  importRepositoryConfiguration: "Import Repository Configuration",
  extensionSettings: "Extension Settings",
  extensionSettingsLoading: "Loading extension settings...",
  extensionSearchPlaceholder: "Search extension settings…",
  extensionSearchClear: "Clear search",
  extensionSearchCount: "Showing {0} of {1}",
  extensionSearchNoResults: "No matching extension settings.",
  extensionScopeDefault: "Default",
  extensionScopeGlobal: "Global",
  extensionScopeWorkspace: "Workspace",
  extensionScopeWorkspaceFolder: "Workspace Folder",
  extensionJsonEdit: "Edit JSON",
  extensionGraphColors: "Graph colors",
  extensionGraphColorsPreview: "Graph colors preview",
  extensionGraphColorsLightness: "Lightness",
  extensionGraphColorsChroma: "Chroma",
  exportExtensionSettings: "Export Extension Settings",
  importExtensionSettings: "Import Extension Settings",
  extensionGroupGraphAppearance: "Graph & Appearance",
  extensionGroupCommitsStagingDiff: "Commits, Staging & Diff",
  extensionGroupRepositoryBranchesWorktrees: "Repository, Branches & Worktrees",
  extensionGroupDialogs: "Dialogs",
  extensionGroupBlame: "Blame",
  extensionGroupWorkflowShortcuts: "Workflow Shortcuts",
  extensionGroupWorkflowShortcutsDescription:
    "Optional click-saving shortcuts for experienced users. All off by default so Git Graph Libre stays simple and atomic out of the box.",
  extensionGroupEngineTelemetryAdvanced: "Engine, Telemetry & Advanced",
  statusStrip: "Git Graph status",
  statusEngineUnavailable: "(Rust engine unavailable)",
  statusEngineOff: "(Rust off)"
};

function setting(partial: Partial<ExtensionSetting> & Pick<ExtensionSetting, "key" | "configKey">) {
  return {
    title: partial.configKey,
    description: "",
    type: "string" as const,
    value: "",
    defaultValue: "",
    scope: "default" as const,
    ...partial
  };
}

function render(
  extensionSettings: ExtensionSetting[] | null,
  hasLinkedWorktrees = false,
  extensionSearchQuery = "",
  statusStrip?: StatusStripSnapshot
) {
  return renderSettingsWidget({
    repo: "/workspace/project",
    repoState,
    config,
    remotes: [],
    hasLinkedWorktrees,
    defaults: {
      includeReflog: false,
      includeOtherRefs: false,
      includeUnreachableCommits: false,
      onlyFollowFirstParent: false,
      showRemoteBranches: true,
      showStashes: true,
      showTags: true
    },
    activeTab: "extension",
    extensionSettings,
    extensionSearchQuery,
    statusStrip,
    labels
  });
}

describe("settings widget rendering", () => {
  it("shows the worktree note on the Repository tab when worktrees are linked", () => {
    const html = render(null, true);

    expect(html).toMatch(
      /id="settingsRepositoryPanel"[\s\S]*<p class="settingsRepoNote">Git settings on this tab apply to every worktree of this repository\.<\/p>/
    );
  });

  it("hides the worktree note when the repository has no linked worktrees", () => {
    const html = render(null, false);

    expect(html).not.toContain("settingsRepoNote");
    expect(html).not.toContain(labels.repositoryWorktreesNote);
  });

  it("renders the contributors tab with its role, aria wiring and panel", () => {
    const html = render(null);

    expect(html).toContain('id="settingsContributorsTab"');
    expect(html).toContain('data-settings-tab="contributors"');
    expect(html).toContain('aria-controls="settingsContributorsPanel"');
    expect(html).toMatch(
      /id="settingsContributorsPanel"[^>]*role="tabpanel"[^>]*aria-labelledby="settingsContributorsTab" hidden/
    );
    expect(html).toContain("Thanks to everyone.");
  });

  it("lists every era, every person, and the AI agents section", () => {
    const html = render(null);

    for (const heading of ["Libre era", "Fork era", "Original era", "Engine era", "AI agents"]) {
      expect(html).toContain(`<h3>${heading}</h3>`);
    }
    expect(html).toContain("Agents co-authored commits.");
    for (const person of CONTRIBUTOR_ERAS.flatMap((era) => era.people)) {
      expect(html).toContain(`<li>${person}</li>`);
    }
    for (const agent of COAUTHOR_AGENTS) expect(html).toContain(agent.name);
    expect(html).toContain(
      "Anthropic · Opus 5, Opus 5.5, Opus 5.6, Sonnet 5, Sonnet 5.5, Sonnet 5.6, Haiku 5.5"
    );
    expect(html).toContain(
      "Google · Gemini 4 Neon, Gemini 4 Argon, Gemini 4 Hydrogen, Gemini 4 Carbon, Gemini Helium"
    );
  });

  it("renders the extension tab loading state", () => {
    const html = render(null);

    expect(html).toContain('role="tablist"');
    expect(html).toContain('aria-selected="true"');
    expect(html).toContain("Loading extension settings...");
    expect(html).toContain("settingsRepositoryPanel");
  });

  it("renders generic extension editors without object stringification", () => {
    const html = render([
      setting({
        key: "git-graph-libre.repository.showTags",
        configKey: "repository.showTags",
        type: "boolean",
        value: true,
        defaultValue: true,
        scope: "global"
      }),
      setting({
        key: "git-graph-libre.graph.fontSize",
        configKey: "graph.fontSize",
        type: "number",
        value: 17,
        defaultValue: 13,
        minimum: 8,
        maximum: 24
      }),
      setting({
        key: "git-graph-libre.dateType",
        configKey: "dateType",
        type: "string",
        value: "Commit Date",
        defaultValue: "Author Date",
        enum: ["Author Date", "Commit Date"],
        enumDescriptions: ["Author date", "Commit date"]
      }),
      setting({
        key: "git-graph-libre.invalidString",
        configKey: "invalidString",
        type: "string",
        value: { nested: true },
        defaultValue: ""
      }),
      setting({
        key: "git-graph-libre.customBranchGlobPatterns",
        configKey: "customBranchGlobPatterns",
        type: "array",
        value: [{ name: "Feature", glob: "--glob=heads/feature/*" }],
        defaultValue: []
      }),
      setting({
        key: "git-graph-libre.graphColors",
        configKey: "graphColors",
        type: "array",
        value: ["oklch(63% 0.2 245)", "#ff0000"],
        defaultValue: []
      }),
      setting({
        key: "git-graph-libre.revealHighlightColor",
        configKey: "revealHighlightColor",
        type: "string",
        value: "oklch(90% 0.25 150 / 0.42)",
        defaultValue: "oklch(90% 0.25 150 / 0.42)"
      })
    ]);

    expect(html).toContain('type="checkbox"');
    expect(html).toContain('value="17" min="8" max="24"');
    expect(html).toContain('<option value="Commit Date" selected>Commit date</option>');
    expect(html).toContain("Edit JSON");
    expect(html).toContain("--glob=heads&#x2F;feature&#x2F;*");
    expect(html).toContain("settingsColorSwatch");
    expect(html).toContain("settingsColorStringEditor");
    expect(html).toContain("--settings-swatch:oklch(90% 0.25 150 &#x2F; 0.42)");
    expect(html).toContain('data-channel="lightness"');
    expect(html).not.toContain("[object Object]");
  });

  it("shows each era's license under its heading, and the MIT note once before AI agents", () => {
    const html = render(null);

    const eras: Array<[string, string]> = [
      ["Libre era", "Libre license"],
      ["Fork era", "Fork license"],
      ["Original era", "Original license"],
      ["Engine era", "Engine license"]
    ];
    for (const [heading, license] of eras) {
      const headingAt = html.indexOf(`<h3>${heading}</h3>`);
      expect(headingAt).toBeGreaterThanOrEqual(0);
      expect(
        html.indexOf(
          `<p class="settingsContributorMeta settingsContributorMetaBlock">${license}</p>`
        )
      ).toBeGreaterThan(headingAt);
    }
    const note = '<p class="settingsContributorMeta settingsContributorMetaBlock">MIT note.</p>';
    expect(html.split(note)).toHaveLength(2);
    expect(html.indexOf(note)).toBeGreaterThan(html.indexOf("<h3>Engine era</h3>"));
    expect(html.indexOf(note)).toBeLessThan(html.indexOf("<h3>AI agents</h3>"));
  });

  it("places the extension search input inside the Extension tab panel only", () => {
    const html = render([
      setting({
        key: "git-graph-libre.showPullButton",
        configKey: "showPullButton",
        title: "Show Pull Button",
        description: "Show a Pull button in the graph toolbar",
        type: "boolean",
        value: false,
        defaultValue: false
      }),
      setting({
        key: "git-graph-libre.dateType",
        configKey: "dateType",
        title: "Date Type",
        description: "Author or commit date",
        type: "string",
        value: "Author Date",
        defaultValue: "Author Date",
        enum: ["Author Date", "Commit Date"]
      })
    ]);

    const extensionPanelIndex = html.indexOf('id="settingsExtensionPanel"');
    const contributorsPanelIndex = html.indexOf('id="settingsContributorsPanel"');
    const searchInputIndex = html.indexOf('id="settingsExtensionSearchInput"');

    expect(searchInputIndex).toBeGreaterThan(extensionPanelIndex);
    expect(searchInputIndex).toBeLessThan(contributorsPanelIndex);
    expect(html).toContain('class="octicon octicon-search"');
    expect(html).toContain('id="settingsExtensionSearchClear"');
  });

  it("renders pre-filtered rows, match count, and empty state for an initial search query", () => {
    const settingsList = [
      setting({
        key: "git-graph-libre.showPullButton",
        configKey: "showPullButton",
        title: "Show Pull Button",
        description: "Show a Pull button in the graph toolbar",
        type: "boolean",
        value: false,
        defaultValue: false
      }),
      setting({
        key: "git-graph-libre.dateType",
        configKey: "dateType",
        title: "Date Type",
        description: "Author or commit date",
        type: "string",
        value: "Author Date",
        defaultValue: "Author Date"
      })
    ];

    const filteredHtml = render(settingsList, false, "pull button");
    expect(filteredHtml).toContain('value="pull button"');
    expect(filteredHtml).toContain("Showing 1 of 2");
    expect(filteredHtml).toMatch(
      /data-setting-key="git-graph-libre\.showPullButton" data-search-text="[^"]*">/
    );
    expect(filteredHtml).toMatch(
      /data-setting-key="git-graph-libre\.dateType" data-search-text="[^"]*" hidden>/
    );
    expect(filteredHtml).toMatch(/id="settingsExtensionSearchEmpty"[^>]* hidden>/);

    const emptyHtml = render(settingsList, false, "unmatched-term");
    expect(emptyHtml).toContain("Showing 0 of 2");
    expect(emptyHtml).not.toMatch(/id="settingsExtensionSearchEmpty"[^>]* hidden>/);
    expect(emptyHtml).toContain("No matching extension settings.");
  });

  it("omits the status section when the status strip is on", () => {
    const html = render(null);
    expect(html).not.toContain('id="settingsStatusSection"');
    expect(html).not.toContain('id="settingsComponentStatus"');
  });

  it("shows the status section right below the search bar when loading and when loaded, and hides it when searching", () => {
    const snapshot: StatusStripSnapshot = {
      state: "ready",
      engine: "unavailable",
      message: "Ready",
      versionText: "v1.12.3",
      versionTitle: "Version 1.12.3"
    };

    // Also shown while extension settings are still loading.
    const loadingHtml = render(null, false, "", snapshot);
    const searchIdx = loadingHtml.indexOf('class="settingsExtensionSearchBar"');
    const statusIdx = loadingHtml.indexOf('id="settingsStatusSection"');
    const loadingHeadingIdx = loadingHtml.indexOf("<h3>Extension Settings</h3>");
    expect(statusIdx).toBeGreaterThan(searchIdx);
    expect(statusIdx).toBeLessThan(loadingHeadingIdx);
    expect(loadingHtml).toContain('id="settingsStatusLine"');
    expect(loadingHtml).toContain('id="settingsComponentStatus"');
    expect(loadingHtml).toContain('data-engine="unavailable"');
    expect(loadingHtml).toContain("v1.12.3");
    expect(loadingHtml).not.toMatch(/id="settingsStatusSection"[^>]* hidden>/);
    // No hover/focus/tabindex interaction on the section itself.
    const sectionMarkup = loadingHtml.slice(statusIdx, loadingHeadingIdx);
    expect(sectionMarkup).not.toContain("tabindex=");

    // Hidden on render when a search query is active.
    const filteredHtml = render(
      [setting({ key: "git-graph-libre.showStatusStrip", configKey: "showStatusStrip" })],
      false,
      "status",
      snapshot
    );
    expect(filteredHtml).toMatch(/id="settingsStatusSection"[^>]* hidden>/);

    // CSS explicitly overrides `.settingsSection { display: grid }` when hidden.
    const css = readWebviewCss();
    expect(css).toContain(".settingsStatusSection[hidden]");
  });

  it("escapes version, status message, and labels in the Settings status section", () => {
    const html = render(null, false, "", {
      state: "error",
      engine: "active",
      message: 'Ready <script>alert("x")</script>',
      versionText: "v1.2.0<img src=x onerror=alert(1)>",
      versionTitle: 'Version "1.2.0"<b>bad</b>'
    });

    const host = document.createElement("div");
    host.innerHTML = html;
    const section = host.querySelector("#settingsStatusSection");
    expect(section).not.toBeNull();
    expect(section?.querySelector("script")).toBeNull();
    expect(section?.querySelector("img")).toBeNull();
    expect(section?.querySelector("b")).toBeNull();
    expect(section?.querySelector("#settingsStatusText")?.textContent).toBe(
      'Ready <script>alert("x")</script>'
    );
    expect(section?.querySelector("#settingsStatusVersion")?.textContent).toBe(
      "v1.2.0<img src=x onerror=alert(1)>"
    );
    expect(section?.querySelector("#settingsStatusVersion")?.getAttribute("title")).toBe(
      'Version "1.2.0"<b>bad</b>'
    );
  });
});

describe("extension settings grouping", () => {
  it("assigns every setting in package.json to exactly one group without dropping or duplicating any", () => {
    const manifest = JSON.parse(readFileSync(join(process.cwd(), "package.json"), "utf8")) as {
      contributes?: { configuration?: { properties?: Record<string, unknown> } };
    };
    const manifestKeys = Object.keys(manifest.contributes?.configuration?.properties ?? {}).map(
      (key) => key.replace(/^git-graph-libre\./, "")
    );
    expect(manifestKeys.length).toBeGreaterThan(0);

    const manifestSettings = manifestKeys.map((configKey) =>
      setting({ key: `git-graph-libre.${configKey}`, configKey })
    );
    const groups = groupExtensionSettings(manifestSettings);
    expect(groups.map((group) => group.id)).toEqual([...EXTENSION_SETTING_GROUP_ORDER]);

    const groupedKeys = groups.flatMap((group) => group.settings.map((item) => item.configKey));
    expect(groupedKeys).toHaveLength(manifestKeys.length);
    expect(new Set(groupedKeys)).toEqual(new Set(manifestKeys));
  });

  it("places showPullButton and pre-registered branch and tag shortcuts in Workflow Shortcuts", () => {
    expect(WORKFLOW_SHORTCUT_CONFIG_KEYS).toEqual([
      "showPushAllTagsButton",
      "showPullButton",
      "showSyncBranch",
      "dialog.createBranch.showPushTargets",
      "dialog.addTag.showPushTargets",
      "dialog.addTag.autoIncrementName"
    ]);
    for (const configKey of WORKFLOW_SHORTCUT_CONFIG_KEYS) {
      expect(classifyExtensionSetting(configKey)).toBe("workflowShortcuts");
    }
    expect(classifyExtensionSetting("dialog.createBranch.showPushTargets")).toBe(
      "workflowShortcuts"
    );
    expect(classifyExtensionSetting("showStatusStrip")).toBe("graphAppearance");
    expect(classifyExtensionSetting("commitDetails.formatMessage")).toBe("commitsStagingDiff");
    expect(classifyExtensionSetting("repository.colorCommitTypes")).toBe("graphAppearance");
  });

  it("routes unknown future setting keys to Engine, Telemetry & Advanced", () => {
    expect(classifyExtensionSetting("unrecognizedFutureSetting")).toBe("engineTelemetryAdvanced");
    expect(classifyExtensionSetting("toString")).toBe("engineTelemetryAdvanced");
    expect(classifyExtensionSetting("blame.newOption")).toBe("blame");
    expect(classifyExtensionSetting("dialog.newOption")).toBe("dialogs");
  });

  it("omits groups with zero matching settings", () => {
    const groups = groupExtensionSettings([
      setting({ key: "git-graph-libre.showPullButton", configKey: "showPullButton" })
    ]);
    expect(groups).toHaveLength(1);
    expect(groups[0].id).toBe("workflowShortcuts");
  });

  it("renders grouped sections, places showPullButton and tag shortcuts under Workflow Shortcuts with its subtitle, and hides empty groups during search", () => {
    const settingsList = [
      setting({
        key: "git-graph-libre.dateType",
        configKey: "dateType",
        title: "Date Type",
        description: "Author or commit date"
      }),
      setting({
        key: "git-graph-libre.showPullButton",
        configKey: "showPullButton",
        title: "Show Pull Button",
        description: "Show a Pull button in the graph toolbar",
        type: "boolean",
        value: false,
        defaultValue: false
      }),
      setting({
        key: "git-graph-libre.dialog.createBranch.showPushTargets",
        configKey: "dialog.createBranch.showPushTargets",
        title: "Show Branch Push Targets",
        type: "boolean",
        value: false,
        defaultValue: false
      }),
      setting({
        key: "git-graph-libre.dialog.addTag.showPushTargets",
        configKey: "dialog.addTag.showPushTargets",
        title: "Show Push Targets",
        type: "boolean",
        value: false,
        defaultValue: false
      }),
      setting({
        key: "git-graph-libre.dialog.addTag.autoIncrementName",
        configKey: "dialog.addTag.autoIncrementName",
        title: "Auto-increment Tag Name",
        type: "boolean",
        value: false,
        defaultValue: false
      }),
      setting({
        key: "git-graph-libre.futureSetting",
        configKey: "futureSetting",
        title: "Future Setting"
      })
    ];

    const html = render(settingsList);
    expect(html).toContain('data-settings-group="graphAppearance"');
    expect(html).toContain('data-settings-group="workflowShortcuts"');
    expect(html).toContain('data-settings-group="engineTelemetryAdvanced"');
    expect(html).not.toContain('data-settings-group="blame"');
    expect(html).toContain("<h3>Workflow Shortcuts</h3>");
    expect(html).toContain(
      `<p class="settingsGroupDescription">${labels.extensionGroupWorkflowShortcutsDescription}</p>`
    );

    const shortcutsIndex = html.indexOf('data-settings-group="workflowShortcuts"');
    const advancedIndex = html.indexOf('data-settings-group="engineTelemetryAdvanced"');
    for (const key of [
      "git-graph-libre.showPullButton",
      "git-graph-libre.dialog.createBranch.showPushTargets",
      "git-graph-libre.dialog.addTag.showPushTargets",
      "git-graph-libre.dialog.addTag.autoIncrementName"
    ]) {
      const rowIndex = html.indexOf(`data-setting-key="${key}"`);
      expect(rowIndex).toBeGreaterThan(shortcutsIndex);
      expect(rowIndex).toBeLessThan(advancedIndex);
    }

    const filteredHtml = render(settingsList, false, "pull button");
    expect(filteredHtml).toMatch(/data-settings-group="graphAppearance" hidden>/);
    expect(filteredHtml).toMatch(/data-settings-group="workflowShortcuts">/);
    expect(filteredHtml).toMatch(/data-settings-group="engineTelemetryAdvanced" hidden>/);
  });
});
