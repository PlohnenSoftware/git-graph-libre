// SPDX-License-Identifier: AGPL-3.0-or-later

import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import type { GitCommitNode, GitRepoInfo } from "@/backend/types";
import { DEFAULT_CONTEXT_MENU_ACTIONS_VISIBILITY } from "@/contextMenuVisibility";
import type * as GGL from "@/types";
import {
  buildExtensionSettingSearchText,
  formatExtensionSearchCount,
  matchesExtensionSettingSearch,
  tokenizeExtensionSearchQuery
} from "@/webview/settingsWidget";

import { createVscodeMock, receive, setupHtml } from "./setup";

const REPO = "/workspace/settings-search-repo";

type LoadBranchesRequest = Extract<GGL.RequestMessage, { command: "loadBranches" }>;
type LoadCommitsRequest = Extract<GGL.RequestMessage, { command: "loadCommits" }>;
type LoadRepoInfoRequest = Extract<GGL.RequestMessage, { command: "loadRepoInfo" }>;

const viewState: GGL.GitGraphViewState = {
  autoCenterCommitDetailsView: true,
  dateFormat: "Date & Time",
  fetchAvatars: false,
  showSignatureColumn: false,
  graphColors: ["oklch(65% 0.16 250)"],
  customBranchGlobPatterns: [],
  commitDetailsCompactFolders: false,
  commitDetailsFormatMessage: false,
  commitDetailsFileViewMode: "tree",
  uncommittedFileViewMode: "tree",
  contextMenuActionsVisibility: DEFAULT_CONTEXT_MENU_ACTIONS_VISIBILITY,
  graphFontSize: 13,
  graphRowHeight: 24,
  graphStyle: "rounded",
  revealHighlightColor: "oklch(90% 0.25 150 / 0.42)",
  includeReflog: false,
  includeOtherRefs: false,
  includeUnreachableCommits: false,
  initialLoadCommits: 250,
  lastActiveRepo: null,
  loadMoreCommits: 750,
  muteCommitsNotAncestorsOfHead: true,
  muteMergeCommits: false,
  boldCheckedOutCommit: false,
  showWorktreeChanges: false,
  fetchTagsByDefault: true,
  showTagRemotes: "origin",
  mergeNoFastForward: true,
  pullBranchNoFastForward: false,
  createBranchCheckout: true,
  onlyFollowFirstParent: false,
  repos: { [REPO]: { columnWidths: null } },
  showCurrentBranchByDefault: false,
  showRemoteBranches: true,
  showStashes: true,
  showTags: true,
  shortHashLength: 8,
  language: "en",
  languages: [{ id: "en", label: "English" }]
};

const commits: GitCommitNode[] = [
  {
    hash: "abc12345",
    parentHashes: [],
    author: "Ada",
    email: "ada@example.test",
    date: 1700000000,
    message: "Initial commit",
    refs: [{ hash: "abc12345", name: "main", type: "head" }]
  }
];

const repoInfo: GitRepoInfo = {
  isRepo: true,
  head: "main",
  headCommit: "abc12345",
  authors: ["Ada"],
  tags: [],
  remotes: [],
  stashes: [],
  stashCount: 0,
  config: {
    userName: { local: null, global: "Ada" },
    userEmail: { local: null, global: "ada@example.test" }
  }
};

const sampleSettings: GGL.ExtensionSetting[] = [
  {
    key: "git-graph-libre.showPullButton",
    configKey: "showPullButton",
    title: "Show Pull Button",
    description: "Show a Pull button in the graph toolbar (opt-in).",
    type: "boolean",
    value: false,
    defaultValue: false,
    scope: "default"
  },
  {
    key: "git-graph-libre.remotesControl",
    configKey: "remotesControl",
    title: "Remotes Control",
    description: "Toolbar control used to filter remote branches.",
    type: "string",
    value: "checkbox",
    defaultValue: "checkbox",
    scope: "default",
    enum: ["checkbox", "dropdown"],
    enumDescriptions: ["Quick show-all checkbox", "Multi-select remote picker"]
  },
  {
    key: "git-graph-libre.graphStyle",
    configKey: "graphStyle",
    title: "Graph Style",
    description: "Style used to draw graph curves.",
    type: "string",
    value: "rounded",
    defaultValue: "rounded",
    scope: "global",
    enum: ["rounded", "angular"]
  },
  {
    key: "git-graph-libre.repository.showTags",
    configKey: "repository.showTags",
    title: "Show Tags",
    description: "Display tag labels on commits in the graph.",
    type: "boolean",
    value: true,
    defaultValue: true,
    scope: "global"
  }
];

describe("extension settings search matching", () => {
  it("tokenizes whitespace-separated queries case-insensitively", () => {
    expect(tokenizeExtensionSearchQuery("")).toEqual([]);
    expect(tokenizeExtensionSearchQuery("   \t\n  ")).toEqual([]);
    expect(tokenizeExtensionSearchQuery("  Pull   BUTTON  ")).toEqual(["pull", "button"]);
  });

  it("matches across title, description, configKey, key, enum, and enumDescriptions", () => {
    const pull = sampleSettings[0];
    const remotes = sampleSettings[1];
    const style = sampleSettings[2];

    expect(matchesExtensionSettingSearch(pull, "")).toBe(true);
    expect(matchesExtensionSettingSearch(pull, "   ")).toBe(true);
    expect(matchesExtensionSettingSearch(pull, "pull button")).toBe(true);
    expect(matchesExtensionSettingSearch(pull, "showPullButton")).toBe(true);
    expect(matchesExtensionSettingSearch(pull, "git-graph-libre.showPullButton")).toBe(true);
    expect(matchesExtensionSettingSearch(pull, "TOOLBAR opt-in")).toBe(true);
    expect(matchesExtensionSettingSearch(pull, "pull missing")).toBe(false);

    expect(matchesExtensionSettingSearch(remotes, "dropdown")).toBe(true);
    expect(matchesExtensionSettingSearch(remotes, "multi-select picker")).toBe(true);
    expect(matchesExtensionSettingSearch(style, "ANGULAR")).toBe(true);
    expect(matchesExtensionSettingSearch(style, "rounded curves")).toBe(true);
  });

  it("treats regex metacharacters as literal search text", () => {
    const pull = sampleSettings[0];
    expect(matchesExtensionSettingSearch(pull, "(opt-in)")).toBe(true);
    expect(matchesExtensionSettingSearch(pull, ".*")).toBe(false);
    expect(matchesExtensionSettingSearch(pull, "[invalid")).toBe(false);
    expect(buildExtensionSettingSearchText(pull)).toContain("(opt-in)");
  });

  it("formats match count templates", () => {
    expect(formatExtensionSearchCount("Showing {0} of {1}", 3, 48)).toBe("Showing 3 of 48");
    expect(formatExtensionSearchCount("Showing {0} of {1}", 0, 48)).toBe("Showing 0 of 48");
  });
});

describe("extension settings search UX in the settings modal", () => {
  let vscodeMock: ReturnType<typeof createVscodeMock>;
  let extensionSettingsLoaded = false;

  function latest<T extends GGL.RequestMessage["command"]>(command: T) {
    for (let i = vscodeMock.sentMessages.length - 1; i >= 0; i--) {
      const msg = vscodeMock.sentMessages[i];
      if (msg.command === command) return msg as Extract<GGL.RequestMessage, { command: T }>;
    }
    throw new Error(`Missing ${command} request`);
  }

  beforeAll(async () => {
    vi.resetModules();
    vi.spyOn(window, "scrollTo").mockImplementation(() => {});
    vscodeMock = createVscodeMock();
    setupHtml(structuredClone(viewState));
    await import("@/webview/main");
    receive({
      command: "loadRepoInfo",
      requestId: (latest("loadRepoInfo") as LoadRepoInfoRequest).requestId,
      repoInfo,
      error: null
    });
    receive({
      command: "loadBranches",
      requestId: (latest("loadBranches") as LoadBranchesRequest).requestId,
      branches: ["main"],
      head: "main",
      hard: true,
      isRepo: true,
      error: null,
      worktrees: [],
      upstreams: {}
    });
    receive({
      command: "loadCommits",
      requestId: (latest("loadCommits") as LoadCommitsRequest).requestId,
      commits,
      head: "abc12345",
      moreCommitsAvailable: false,
      hard: true,
      error: null
    } as unknown as GGL.ResponseMessage);
  });

  beforeEach(() => {
    document.getElementById("dialog")?.classList.remove("active");
    document.getElementById("contextMenu")?.classList.remove("active");
    if (document.getElementById("findControl")?.hidden === false) {
      document
        .getElementById("findClearBtn")
        ?.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    }
    if (document.getElementById("settingsWidget")?.hidden === false) {
      document
        .getElementById("settingsCloseBtn")
        ?.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    }
    document
      .getElementById("settingsBtn")
      ?.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    document
      .getElementById("settingsRepositoryTab")
      ?.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    vscodeMock.clearMessages();
  });

  function deliverExtensionSettings(settings = sampleSettings) {
    receive({
      command: "loadExtensionSettings",
      requestId: latest("loadExtensionSettings").requestId,
      settings,
      status: null
    } as unknown as GGL.ResponseMessage);
    extensionSettingsLoaded = true;
  }

  function openExtensionTab(settings = sampleSettings) {
    document
      .getElementById("settingsExtensionTab")
      ?.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    if (!extensionSettingsLoaded) {
      deliverExtensionSettings(settings);
    }
  }

  function searchInput() {
    const input = document.getElementById("settingsExtensionSearchInput");
    if (!(input instanceof HTMLInputElement)) throw new Error("Missing settings search input");
    return input;
  }

  function visibleSettingKeys() {
    return Array.from(document.querySelectorAll<HTMLElement>(".settingsExtensionRow"))
      .filter((row) => !row.hidden)
      .map((row) => row.dataset.settingKey);
  }

  function typeQuery(value: string) {
    const input = searchInput();
    input.focus();
    input.value = value;
    input.setSelectionRange(value.length, value.length);
    input.dispatchEvent(new Event("input", { bubbles: true }));
  }

  it("routes Ctrl+F / Cmd+F to settings search while open without opening commit find", () => {
    expect(document.getElementById("settingsRepositoryPanel")?.hidden).toBe(false);
    expect(document.getElementById("findControl")?.hidden).toBe(true);

    // Pressing Ctrl+F on the Repository tab switches to Extension and focuses search.
    const ctrlF = new KeyboardEvent("keydown", {
      key: "f",
      ctrlKey: true,
      bubbles: true,
      cancelable: true
    });
    document.dispatchEvent(ctrlF);

    expect(ctrlF.defaultPrevented).toBe(true);
    expect(document.getElementById("findControl")?.hidden).toBe(true);
    expect(document.getElementById("settingsExtensionPanel")?.hidden).toBe(false);
    expect(document.activeElement).toBe(searchInput());

    // Typing while extension settings load keeps focus, caret, and applies filter upon arrival.
    typeQuery("pull");
    deliverExtensionSettings();

    expect(searchInput().value).toBe("pull");
    expect(document.activeElement).toBe(searchInput());
    expect(searchInput().selectionStart).toBe(4);
    expect(visibleSettingKeys()).toEqual(["git-graph-libre.showPullButton"]);

    // Cmd+F while already on Extension tab refocuses and selects the search input.
    document.getElementById("settingsWidget")?.focus();
    const cmdF = new KeyboardEvent("keydown", {
      key: "f",
      metaKey: true,
      bubbles: true,
      cancelable: true
    });
    document.dispatchEvent(cmdF);

    expect(cmdF.defaultPrevented).toBe(true);
    expect(document.getElementById("findControl")?.hidden).toBe(true);
    expect(document.activeElement).toBe(searchInput());
    expect(searchInput().selectionStart).toBe(0);
    expect(searchInput().selectionEnd).toBe("pull".length);

    // When a modal dialog is open on top of Settings, Ctrl+F does not steal focus.
    document.getElementById("dialog")?.classList.add("active");
    document.getElementById("settingsWidget")?.focus();
    const blockedCtrlF = new KeyboardEvent("keydown", {
      key: "f",
      ctrlKey: true,
      bubbles: true,
      cancelable: true
    });
    document.dispatchEvent(blockedCtrlF);
    expect(blockedCtrlF.defaultPrevented).toBe(false);
    document.getElementById("dialog")?.classList.remove("active");

    // Once Settings closes, Ctrl+F opens the graph commit find bar again.
    document
      .getElementById("settingsCloseBtn")
      ?.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    expect(document.getElementById("settingsWidget")?.hidden).toBe(true);

    const graphCtrlF = new KeyboardEvent("keydown", {
      key: "f",
      ctrlKey: true,
      bubbles: true,
      cancelable: true
    });
    document.dispatchEvent(graphCtrlF);
    expect(graphCtrlF.defaultPrevented).toBe(true);
    expect(document.getElementById("findControl")?.hidden).toBe(false);
  });

  it("filters rows in place while keeping input identity, focus, and caret intact", () => {
    openExtensionTab();

    // Search bar belongs to the Extension panel, not the shared tab bar or other panels.
    expect(document.querySelector(".settingsTabs #settingsExtensionSearchInput")).toBeNull();
    expect(
      document.querySelector("#settingsExtensionPanel #settingsExtensionSearchInput")
    ).not.toBeNull();

    const inputBefore = searchInput();
    const pullRowBefore = document.querySelector<HTMLElement>(
      '.settingsExtensionRow[data-setting-key="git-graph-libre.showPullButton"]'
    );
    const clearBtn = document.getElementById("settingsExtensionSearchClear");
    const countElem = document.getElementById("settingsExtensionSearchCount");
    const emptyElem = document.getElementById("settingsExtensionSearchEmpty");

    expect(clearBtn?.hidden).toBe(true);
    expect(countElem?.hidden).toBe(true);
    expect(emptyElem?.hidden).toBe(true);
    expect(visibleSettingKeys()).toHaveLength(4);

    typeQuery("pull button");

    expect(searchInput()).toBe(inputBefore);
    expect(document.activeElement).toBe(inputBefore);
    expect(inputBefore.selectionStart).toBe("pull button".length);
    expect(
      document.querySelector<HTMLElement>(
        '.settingsExtensionRow[data-setting-key="git-graph-libre.showPullButton"]'
      )
    ).toBe(pullRowBefore);
    expect(visibleSettingKeys()).toEqual(["git-graph-libre.showPullButton"]);
    expect(clearBtn?.hidden).toBe(false);
    expect(countElem?.hidden).toBe(false);
    expect(countElem?.textContent).toBe("Showing 1 of 4");
    expect(emptyElem?.hidden).toBe(true);
    expect(
      document.querySelector<HTMLElement>(
        '.settingsExtensionGroup[data-settings-group="workflowShortcuts"]'
      )?.hidden
    ).toBe(false);
    expect(
      document.querySelector<HTMLElement>(
        '.settingsExtensionGroup[data-settings-group="graphAppearance"]'
      )?.hidden
    ).toBe(true);
    expect(
      document.querySelector<HTMLElement>(
        '.settingsExtensionGroup[data-settings-group="repositoryBranchesWorktrees"]'
      )?.hidden
    ).toBe(true);

    // Enum values and descriptions match too.
    typeQuery("multi-select");
    expect(visibleSettingKeys()).toEqual(["git-graph-libre.remotesControl"]);
    expect(countElem?.textContent).toBe("Showing 1 of 4");
    expect(
      document.querySelector<HTMLElement>(
        '.settingsExtensionGroup[data-settings-group="repositoryBranchesWorktrees"]'
      )?.hidden
    ).toBe(false);
    expect(
      document.querySelector<HTMLElement>(
        '.settingsExtensionGroup[data-settings-group="workflowShortcuts"]'
      )?.hidden
    ).toBe(true);

    // Zero matches shows the empty state and 0-of-N count.
    typeQuery("does-not-exist");
    expect(visibleSettingKeys()).toEqual([]);
    expect(countElem?.hidden).toBe(false);
    expect(countElem?.textContent).toBe("Showing 0 of 4");
    expect(emptyElem?.hidden).toBe(false);
    expect(emptyElem?.textContent).toBe("No matching extension settings.");
    for (const group of document.querySelectorAll<HTMLElement>(".settingsExtensionGroup")) {
      expect(group.hidden).toBe(true);
    }
  });

  it("clears the filter and refocuses the input from the clear button", () => {
    openExtensionTab();

    typeQuery("angular");
    expect(visibleSettingKeys()).toEqual(["git-graph-libre.graphStyle"]);

    const clearBtn = document.getElementById("settingsExtensionSearchClear");
    expect(clearBtn?.hidden).toBe(false);
    clearBtn?.dispatchEvent(new MouseEvent("click", { bubbles: true }));

    expect(searchInput().value).toBe("");
    expect(document.activeElement).toBe(searchInput());
    expect(clearBtn?.hidden).toBe(true);
    expect(document.getElementById("settingsExtensionSearchCount")?.hidden).toBe(true);
    expect(document.getElementById("settingsExtensionSearchEmpty")?.hidden).toBe(true);
    expect(visibleSettingKeys()).toHaveLength(4);
    for (const group of document.querySelectorAll<HTMLElement>(".settingsExtensionGroup")) {
      expect(group.hidden).toBe(false);
    }
  });

  it("clears a non-empty query on first Escape and closes the modal on second Escape", () => {
    openExtensionTab();

    typeQuery("showPullButton");
    expect(visibleSettingKeys()).toEqual(["git-graph-libre.showPullButton"]);

    const firstEscape = new KeyboardEvent("keydown", {
      key: "Escape",
      bubbles: true,
      cancelable: true
    });
    searchInput().dispatchEvent(firstEscape);

    expect(firstEscape.defaultPrevented).toBe(true);
    expect(document.getElementById("settingsWidget")?.hidden).toBe(false);
    expect(searchInput().value).toBe("");
    expect(document.activeElement).toBe(searchInput());
    expect(visibleSettingKeys()).toHaveLength(4);

    const secondEscape = new KeyboardEvent("keydown", {
      key: "Escape",
      bubbles: true,
      cancelable: true
    });
    searchInput().dispatchEvent(secondEscape);

    expect(secondEscape.defaultPrevented).toBe(true);
    expect(document.getElementById("settingsWidget")?.hidden).toBe(true);
  });

  it("preserves the search query across setting edits and clears it when the modal closes", () => {
    openExtensionTab();

    typeQuery("pull button");
    expect(visibleSettingKeys()).toEqual(["git-graph-libre.showPullButton"]);

    const updatedSettings = sampleSettings.map((item) =>
      item.key === "git-graph-libre.showPullButton"
        ? { ...item, value: true, scope: "global" as const }
        : item
    );
    receive({
      command: "updateExtensionSetting",
      key: "git-graph-libre.showPullButton",
      settings: updatedSettings,
      status: null
    } as unknown as GGL.ResponseMessage);

    expect(searchInput().value).toBe("pull button");
    expect(visibleSettingKeys()).toEqual(["git-graph-libre.showPullButton"]);
    expect(document.getElementById("settingsExtensionSearchCount")?.textContent).toBe(
      "Showing 1 of 4"
    );
    expect(
      document.querySelector<HTMLInputElement>(
        'input[data-setting-key="git-graph-libre.showPullButton"]'
      )?.checked
    ).toBe(true);

    // Closing and reopening clears the filter query.
    document
      .getElementById("settingsCloseBtn")
      ?.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    document
      .getElementById("settingsBtn")
      ?.dispatchEvent(new MouseEvent("click", { bubbles: true }));

    expect(searchInput().value).toBe("");
    expect(document.getElementById("settingsExtensionSearchClear")?.hidden).toBe(true);
    expect(document.getElementById("settingsExtensionSearchCount")?.hidden).toBe(true);
    expect(visibleSettingKeys()).toHaveLength(4);
  });

  it("hides the Settings status section while searching and restores it when cleared", () => {
    openExtensionTab();

    // Hide the status strip live so #settingsStatusSection appears on the Extension tab.
    receive({
      command: "updateExtensionSetting",
      key: "git-graph-libre.showStatusStrip",
      status: null,
      settings: [
        ...sampleSettings,
        {
          key: "git-graph-libre.showStatusStrip",
          configKey: "showStatusStrip",
          title: "Show Status Strip",
          description: "Show status strip above the graph.",
          type: "boolean",
          value: false,
          defaultValue: true,
          scope: "global"
        }
      ]
    } as unknown as GGL.ResponseMessage);

    const statusSection = () => document.getElementById("settingsStatusSection");
    expect(statusSection()).not.toBeNull();
    expect(statusSection()?.hidden).toBe(false);

    typeQuery("pull");
    expect(statusSection()?.hidden).toBe(true);

    document
      .getElementById("settingsExtensionSearchClear")
      ?.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    expect(statusSection()?.hidden).toBe(false);

    typeQuery("angular");
    expect(statusSection()?.hidden).toBe(true);

    searchInput().dispatchEvent(
      new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true })
    );
    expect(statusSection()?.hidden).toBe(false);

    // Restore default state for any subsequent tests sharing this module instance.
    receive({
      command: "updateExtensionSetting",
      key: "git-graph-libre.showStatusStrip",
      status: null,
      settings: sampleSettings.concat({
        key: "git-graph-libre.showStatusStrip",
        configKey: "showStatusStrip",
        title: "Show Status Strip",
        description: "Show status strip above the graph.",
        type: "boolean",
        value: true,
        defaultValue: true,
        scope: "global"
      })
    } as unknown as GGL.ResponseMessage);
  });
});
