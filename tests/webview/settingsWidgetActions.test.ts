// SPDX-License-Identifier: AGPL-3.0-or-later

import { describe, expect, it, vi } from "vitest";

import type { GitCommitNode, GitRepoInfo, GitWorktree } from "@/backend/types";
import { DEFAULT_CONTEXT_MENU_ACTIONS_VISIBILITY } from "@/contextMenuVisibility";
import type * as GGL from "@/types";

import { createVscodeMock, receive, setupHtml } from "./setup";

const REPO = "/workspace/my-repo";

type LoadBranchesRequest = Extract<GGL.RequestMessage, { command: "loadBranches" }>;
type LoadCommitsRequest = Extract<GGL.RequestMessage, { command: "loadCommits" }>;
type LoadRepoInfoRequest = Extract<GGL.RequestMessage, { command: "loadRepoInfo" }>;

// A repository with every optional setting populated, so the settings widget
// renders the remove/clear actions alongside the edit ones.
const repoState: GGL.GitRepoState = {
  columnWidths: null,
  displayName: "My Repo",
  issueLinking: { pattern: "#(\\d+)", urlTemplate: "https://example.test/issues/$1" },
  pullRequest: {
    remoteName: "origin",
    baseBranch: "main",
    urlTemplate: "https://example.test/compare/$1",
    pushBeforeCreate: false
  }
};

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
  initialLoadCommits: 300,
  lastActiveRepo: null,
  loadMoreCommits: 75,
  muteCommitsNotAncestorsOfHead: true,
  muteMergeCommits: false,
  boldCheckedOutCommit: false,
  showWorktreeChanges: false,
  fetchTagsByDefault: true,
  showTagRemotes: "all",
  mergeNoFastForward: true,
  pullBranchNoFastForward: false,
  createBranchCheckout: true,
  onlyFollowFirstParent: false,
  repos: { [REPO]: repoState },
  showCurrentBranchByDefault: false,
  showRemoteBranches: true,
  showStashes: true,
  showTags: true,
  shortHashLength: 4,
  language: "en",
  languages: [{ id: "en", label: "English" }]
};

const commits: GitCommitNode[] = [
  {
    hash: "abc123",
    parentHashes: [],
    author: "Ada",
    email: "ada@example.test",
    date: 1700000000,
    message: "Initial commit",
    refs: [{ hash: "abc123", name: "main", type: "head" }]
  }
];

const repoInfo: GitRepoInfo = {
  isRepo: true,
  head: "main",
  headCommit: "abc123",
  authors: ["Ada"],
  tags: [],
  remotes: [
    {
      name: "origin",
      fetchUrls: ["https://example.test/repo.git"],
      pushUrls: ["https://example.test/repo.git"]
    }
  ],
  stashes: [],
  stashCount: 0,
  config: {
    userName: { local: "Ada", global: "Ada Lovelace" },
    userEmail: { local: "ada@example.test", global: "ada@global.test" }
  }
};

let vscodeMock: ReturnType<typeof createVscodeMock>;

function latest<T extends GGL.RequestMessage["command"]>(command: T) {
  for (let i = vscodeMock.sentMessages.length - 1; i >= 0; i--) {
    const msg = vscodeMock.sentMessages[i];
    if (msg.command === command) return msg as Extract<GGL.RequestMessage, { command: T }>;
  }
  throw new Error(`Missing ${command} request`);
}

async function bootWithSettingsOpen(
  worktrees: GitWorktree[] = [],
  viewStateOverrides: Partial<GGL.GitGraphViewState> = {}
) {
  vi.resetModules();
  vi.spyOn(window, "scrollTo").mockImplementation(() => {});
  vscodeMock = createVscodeMock();
  setupHtml({ ...structuredClone(viewState), ...viewStateOverrides });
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
    worktrees,
    upstreams: {}
  });
  receive({
    command: "loadCommits",
    requestId: (latest("loadCommits") as LoadCommitsRequest).requestId,
    commits,
    head: "abc123",
    moreCommitsAvailable: false,
    hard: true,
    error: null
  } as unknown as GGL.ResponseMessage);
  document.getElementById("settingsBtn")?.dispatchEvent(new MouseEvent("click", { bubbles: true }));
  vscodeMock.clearMessages();
}

function click(id: string) {
  const button = document.getElementById(id);
  if (button === null) throw new Error(`Missing settings control #${id}`);
  button.dispatchEvent(new MouseEvent("click", { bubbles: true }));
}

// Selecting the extension tab asks the host for the settings list; the tab's
// controls only render once that response arrives.
function openExtensionTab() {
  click("settingsExtensionTab");
  const settings: GGL.ExtensionSetting[] = [
    {
      key: "git-graph-libre.repository.showTags",
      configKey: "repository.showTags",
      title: "repository.showTags",
      description: "Show tags",
      type: "boolean",
      value: true,
      defaultValue: true,
      scope: "global"
    }
  ];
  receive({
    command: "loadExtensionSettings",
    requestId: latest("loadExtensionSettings").requestId,
    settings,
    status: null
  } as unknown as GGL.ResponseMessage);
}

function componentStatusRequests() {
  return vscodeMock.sentMessages.filter((msg) => msg.command === "componentStatus");
}

function dialogIsOpen() {
  const dialog = document.getElementById("dialog");
  return dialog !== null && dialog.innerHTML.trim() !== "";
}

const dialogActions = [
  "settingsEditRepoName",
  "settingsEditUserDetails",
  "settingsRemoveUserDetails",
  "settingsAddRemote",
  "settingsEditIssueLinking",
  "settingsEditPullRequest",
  "settingsExportRepoConfig",
  "settingsImportRepoConfig"
];

const messageActions = [
  "settingsClearRepoName",
  "settingsRemoveIssueLinking",
  "settingsRemovePullRequest"
];

// These two live on the extension tab, so they only exist once it is selected.
const extensionTabActions = ["settingsExportExtensionSettings", "settingsImportExtensionSettings"];

const mainWorktree: GitWorktree = {
  path: REPO,
  head: "abc123",
  branch: "main",
  detached: false,
  bare: false,
  isMain: true,
  isCurrent: true,
  locked: null,
  prunable: null
};

describe("repository settings widget actions", () => {
  it.each([
    {
      name: "with a linked worktree",
      worktrees: [
        mainWorktree,
        { ...mainWorktree, path: `${REPO}-feat`, branch: "feat", isMain: false, isCurrent: false }
      ],
      shown: true
    },
    { name: "with only the main worktree", worktrees: [mainWorktree], shown: false }
  ])(
    "shows the worktree note on the Repository tab $name: $shown",
    async ({ worktrees, shown }) => {
      await bootWithSettingsOpen(worktrees);

      const note = document.querySelector("#settingsRepositoryPanel .settingsRepoNote");
      expect(note !== null).toBe(shown);
    }
  );

  it.each(["deleteUserDetails", "editUserDetails"] as const)(
    "reads the details again when %s changed only one of them",
    async (command) => {
      await bootWithSettingsOpen();

      receive({ command, status: "user.name stayed" });

      expect(latest("loadRepoInfo")).toBeDefined();
      expect(document.getElementById("dialog")?.textContent).toContain("user.name stayed");
    }
  );

  it("opens the widget from the toolbar", async () => {
    await bootWithSettingsOpen();

    expect(document.getElementById("settingsWidget")?.hasAttribute("hidden")).toBe(false);
    expect(document.getElementById("settingsBtn")?.getAttribute("aria-pressed")).toBe("true");
  });

  it("closes the widget from its close control", async () => {
    await bootWithSettingsOpen();

    click("settingsCloseBtn");

    expect(document.getElementById("settingsWidget")?.hasAttribute("hidden")).toBe(true);
  });

  it.each(dialogActions)("opens a dialog from %s", async (id) => {
    await bootWithSettingsOpen();

    click(id);

    expect(dialogIsOpen()).toBe(true);
  });

  it.each(messageActions)("sends a request from %s", async (id) => {
    await bootWithSettingsOpen();

    click(id);

    expect(vscodeMock.sentMessages.length).toBeGreaterThan(0);
  });

  it.each(extensionTabActions)("sends a request from %s on the extension tab", async (id) => {
    await bootWithSettingsOpen();
    openExtensionTab();
    vscodeMock.clearMessages();

    click(id);

    expect(vscodeMock.sentMessages.length).toBeGreaterThan(0);
  });

  it("switches between the repository and extension tabs", async () => {
    await bootWithSettingsOpen();

    click("settingsExtensionTab");
    expect(document.getElementById("settingsExtensionPanel")?.hasAttribute("hidden")).toBe(false);

    click("settingsRepositoryTab");
    expect(document.getElementById("settingsRepositoryPanel")?.hasAttribute("hidden")).toBe(false);
  });

  it("toggles a boolean setting once from anywhere on its row", async () => {
    // Issue #41: a boolean setting is a checkbox row, so a click on its text
    // toggles the box through the row's label, and the change sends exactly
    // one update. A click on the box itself still sends exactly one.
    const key = "git-graph-libre.repository.showTags";
    const updates = () =>
      vscodeMock.sentMessages.filter((msg) => msg.command === "updateExtensionSetting");
    await bootWithSettingsOpen();
    openExtensionTab();
    vscodeMock.clearMessages();

    const row = document.querySelector<HTMLLabelElement>(
      `label.settingsExtensionRow[data-setting-key="${key}"]`
    );
    const box = row?.querySelector<HTMLInputElement>(".settingsExtensionInput") ?? null;
    expect(box?.checked).toBe(true);

    row
      ?.querySelector(".settingsValue")
      ?.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true }));
    expect(box?.checked).toBe(false);
    expect(updates()).toEqual([
      { command: "updateExtensionSetting", key, value: false, global: true }
    ]);

    vscodeMock.clearMessages();
    box?.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true }));
    expect(box?.checked).toBe(true);
    expect(updates()).toEqual([
      { command: "updateExtensionSetting", key, value: true, global: true }
    ]);
  });

  it("offers to reload the window when VS Code doesn't know the setting yet", async () => {
    const key = "git-graph-libre.repository.showTags";
    const box = () =>
      document.querySelector<HTMLInputElement>(
        `.settingsExtensionRow[data-setting-key="${key}"] .settingsExtensionInput`
      );
    await bootWithSettingsOpen();
    openExtensionTab();
    box()?.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true }));
    expect(box()?.checked).toBe(false);
    vscodeMock.clearMessages();

    receive({
      command: "updateExtensionSetting",
      key,
      status: "raw message from VS Code",
      settings: [],
      reloadRequired: true
    });

    const dialog = document.getElementById("dialog");
    expect(dialog?.querySelector(".errorReason")?.textContent).toContain("Reload the window");
    expect(dialog?.textContent).not.toContain("raw message");
    // Nothing was saved, so the checkbox shows the stored value again.
    expect(box()?.checked).toBe(true);

    click("dialogAction");
    expect(vscodeMock.sentMessages).toEqual([{ command: "reloadWindow" }]);
    expect(dialog?.classList.contains("active")).toBe(false);
  });

  it("reaches the contributors tab with the arrow keys and wraps back", async () => {
    await bootWithSettingsOpen();
    const press = (id: string, key: string) =>
      document
        .getElementById(id)
        ?.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true }));

    press("settingsRepositoryTab", "ArrowRight");
    press("settingsExtensionTab", "ArrowRight");
    expect(document.getElementById("settingsContributorsPanel")?.hasAttribute("hidden")).toBe(
      false
    );
    expect(document.getElementById("settingsExtensionPanel")?.hasAttribute("hidden")).toBe(true);
    expect(document.getElementById("settingsContributorsTab")?.getAttribute("aria-selected")).toBe(
      "true"
    );

    press("settingsContributorsTab", "ArrowRight");
    expect(document.getElementById("settingsRepositoryPanel")?.hasAttribute("hidden")).toBe(false);

    press("settingsRepositoryTab", "End");
    expect(document.getElementById("settingsContributorsPanel")?.hasAttribute("hidden")).toBe(
      false
    );
  });

  it("toggles showStatusStrip live in Settings, showing and removing the inline status section without reopening", async () => {
    const activeStatus: GGL.ComponentStatus = {
      git: { state: "ok", path: "git", version: "git version 2.51.0" },
      engine: { state: "active", version: "2.0.0", platform: "linux-x64" },
      graphLoad: "engine"
    };
    const makeStatusStripSetting = (value: boolean): GGL.ExtensionSetting => ({
      key: "git-graph-libre.showStatusStrip",
      configKey: "showStatusStrip",
      title: "Show Status Strip",
      description: "Show status strip above the graph.",
      type: "boolean",
      value,
      defaultValue: true,
      scope: "global"
    });

    await bootWithSettingsOpen();
    click("settingsExtensionTab");
    receive({
      command: "loadExtensionSettings",
      requestId: latest("loadExtensionSettings").requestId,
      settings: [makeStatusStripSetting(true)],
      status: null
    } as unknown as GGL.ResponseMessage);

    // Default: strip visible, no status section in Settings, no componentStatus requested.
    expect(document.getElementById("statusStrip")?.hidden).toBe(false);
    expect(document.getElementById("settingsStatusSection")).toBeNull();
    expect(componentStatusRequests()).toHaveLength(0);

    // Open the Components popup while the strip is on, then turn the strip off live.
    document
      .getElementById("statusSummary")
      ?.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    expect(document.getElementById("componentStatusPopup")?.hidden).toBe(false);
    vscodeMock.clearMessages();

    receive({
      command: "updateExtensionSetting",
      key: "git-graph-libre.showStatusStrip",
      status: null,
      settings: [makeStatusStripSetting(false)]
    } as unknown as GGL.ResponseMessage);

    // Strip hides at once, popup closes, status section appears right below the search bar.
    expect(document.getElementById("statusStrip")?.hidden).toBe(true);
    expect(document.getElementById("componentStatusPopup")?.hidden).toBe(true);
    const panel = document.getElementById("settingsExtensionPanel");
    const section = document.getElementById("settingsStatusSection");
    expect(section).not.toBeNull();
    expect(section?.hidden).toBe(false);
    expect(panel?.children[0]?.classList.contains("settingsExtensionSearchBar")).toBe(true);
    expect(panel?.children[1]?.id).toBe("settingsStatusSection");
    expect(componentStatusRequests()).toHaveLength(1);

    // Turning it back on reverses both immediately.
    receive({
      command: "updateExtensionSetting",
      key: "git-graph-libre.showStatusStrip",
      status: null,
      settings: [makeStatusStripSetting(true)]
    } as unknown as GGL.ResponseMessage);
    expect(document.getElementById("statusStrip")?.hidden).toBe(false);
    expect(document.getElementById("settingsStatusSection")).toBeNull();

    // Deliver a component status while on, then turn off again: no "Checking…" flash.
    receive({ command: "componentStatus", components: activeStatus });
    vscodeMock.clearMessages();
    receive({
      command: "updateExtensionSetting",
      key: "git-graph-libre.showStatusStrip",
      status: null,
      settings: [makeStatusStripSetting(false)]
    } as unknown as GGL.ResponseMessage);
    expect(document.getElementById("settingsComponentStatus")?.textContent).toContain(
      "git version 2.51.0"
    );
    expect(document.getElementById("settingsComponentStatus")?.textContent).not.toContain(
      "Checking…"
    );
  });

  it("keeps the Settings status section live on refresh and engine updates, requests status once, and keeps statistics working", async () => {
    await bootWithSettingsOpen([], { showStatusStrip: false });

    // Strip is hidden from boot, and statistics button works identically.
    expect(document.getElementById("statusStrip")?.hidden).toBe(true);
    const statsBtn = document.getElementById("statisticsBtn") as HTMLButtonElement | null;
    expect(statsBtn?.hidden).toBe(false);
    expect(statsBtn?.disabled).toBe(false);
    statsBtn?.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    expect(vscodeMock.sentMessages).toContainEqual({ command: "showStatistics", repo: REPO });
    vscodeMock.clearMessages();

    // Switch to Extension tab before loadExtensionSettings arrives: section shows while loading
    // and asks the host for componentStatus once.
    click("settingsExtensionTab");
    const loadSettingsRequestId = latest("loadExtensionSettings").requestId;
    expect(document.getElementById("settingsStatusSection")).not.toBeNull();
    expect(document.getElementById("settingsExtensionPanel")?.textContent).toContain(
      "Loading extension settings..."
    );
    expect(componentStatusRequests()).toHaveLength(1);

    // Host sends componentStatus; details and links render in place.
    receive({
      command: "componentStatus",
      components: {
        git: { state: "ok", path: "git", version: "git version 2.51.0" },
        engine: { state: "active", version: "2.0.0", platform: "win32-x64" },
        graphLoad: "engine"
      }
    });
    expect(document.getElementById("settingsComponentStatus")?.textContent).toContain(
      "Active, version 2.0.0 (win32-x64)"
    );
    const links = Array.from(
      document.querySelectorAll<HTMLAnchorElement>(
        "#settingsComponentStatus .componentStatusLinks a"
      )
    );
    expect(links).toHaveLength(2);
    vscodeMock.clearMessages();
    links[0]?.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true }));
    links[1]?.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true }));
    expect(vscodeMock.sentMessages).toEqual([
      { command: "copyDiagnostics" },
      { command: "openLogFile" }
    ]);

    // When loadExtensionSettings arrives and re-renders Settings, componentStatus is NOT requested
    // a second time and the last known status stays filled (no "Checking…" flash).
    vscodeMock.clearMessages();
    receive({
      command: "loadExtensionSettings",
      requestId: loadSettingsRequestId,
      settings: [
        {
          key: "git-graph-libre.showStatusStrip",
          configKey: "showStatusStrip",
          title: "Show Status Strip",
          description: "Show status strip",
          type: "boolean",
          value: false,
          defaultValue: true,
          scope: "global"
        }
      ],
      status: null
    } as unknown as GGL.ResponseMessage);
    expect(componentStatusRequests()).toHaveLength(0);
    expect(document.getElementById("settingsComponentStatus")?.textContent).toContain(
      "git version 2.51.0"
    );
    expect(document.getElementById("settingsComponentStatus")?.textContent).not.toContain(
      "Checking…"
    );

    // No hover/click popup or right-click hidden menu on the inline status section.
    const statusVersion = document.getElementById("settingsStatusVersion");
    statusVersion?.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true }));
    statusVersion?.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true }));
    expect(document.getElementById("contextMenu")?.className).not.toContain("active");
    document
      .querySelector(".settingsStatusSummary")
      ?.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    expect(document.getElementById("componentStatusPopup")).toBeNull();

    // A refresh updates the open Settings status line to "Refreshing graph" and back to "Ready".
    click("refreshBtn");
    expect(document.getElementById("settingsStatusLine")?.dataset.state).toBe("loading");
    expect(document.getElementById("settingsStatusText")?.textContent).toBe("Refreshing graph");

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
      head: "abc123",
      moreCommitsAvailable: false,
      hard: true,
      error: null
    } as unknown as GGL.ResponseMessage);
    expect(document.getElementById("settingsStatusLine")?.dataset.state).toBe("ready");
    expect(document.getElementById("settingsStatusText")?.textContent).toBe("Ready");

    // Engine off and unavailable updates flow to the inline status line, details, and statisticsBtn.
    receive({
      command: "componentStatus",
      components: {
        git: { state: "ok", path: "git", version: "git version 2.51.0" },
        engine: { state: "off" },
        graphLoad: "setting"
      }
    });
    expect(document.getElementById("settingsStatusLine")?.dataset.engine).toBe("off");
    expect(document.getElementById("settingsComponentStatus")?.textContent).toContain(
      "Off: the backend setting is git-cli"
    );
    expect(statsBtn?.hidden).toBe(true);

    receive({
      command: "componentStatus",
      components: {
        git: { state: "ok", path: "git", version: "git version 2.51.0" },
        engine: {
          state: "unavailable",
          reason: "missing",
          platform: "win32-x64",
          detail: null
        },
        graphLoad: "unavailable"
      }
    });
    expect(document.getElementById("settingsStatusLine")?.dataset.engine).toBe("unavailable");
    expect(document.getElementById("settingsComponentStatus")?.textContent).toContain(
      "Unavailable: not included in this installation (win32-x64)"
    );
    expect(statsBtn?.hidden).toBe(true);
  });
});

describe("repository settings dialogs", () => {
  function field(index: number) {
    const input = document.getElementById(`dialogInput${index}`);
    if (!(input instanceof HTMLInputElement)) throw new Error(`Missing dialog field ${index}`);
    return input;
  }

  function enter(index: number, value: string) {
    field(index).value = value;
    field(index).dispatchEvent(new Event("input", { bubbles: true }));
  }

  function saves() {
    return vscodeMock.sentMessages.filter((msg) => msg.command === "saveRepoState");
  }

  // What the host sends when the graph tab is shown again.
  function reloadRepos() {
    receive({
      command: "loadRepos",
      repos: { [REPO]: structuredClone(repoState) },
      lastActiveRepo: REPO
    });
  }

  it.each(["settingsEditRepoName", "settingsEditIssueLinking", "settingsEditUserDetails"])(
    "%s puts the caret in the first field and keeps it there",
    async (button) => {
      await bootWithSettingsOpen();
      document.getElementById(button)?.focus();
      click(button);
      expect(document.activeElement).toBe(field(0));
      expect(field(0).selectionStart).toBe(field(0).value.length);

      reloadRepos();
      expect(document.activeElement).toBe(field(0));

      click("dialogDismiss");
      expect(document.activeElement?.id).toBe(button);
    }
  );

  const note = () => document.querySelector(".dialogFormNote");

  it("keeps a pasted issue link and says what is wrong", async () => {
    await bootWithSettingsOpen();
    click("settingsEditIssueLinking");
    expect(note()?.classList.contains("error")).toBe(false);

    enter(1, "https://github.com/o/r/issues/123");
    click("dialogAction");
    expect(saves()).toHaveLength(0);
    expect(field(1).value).toBe("https://github.com/o/r/issues/123");
    expect(note()?.classList.contains("error")).toBe(true);
    expect(note()?.getAttribute("role")).toBe("alert");
  });

  it.each([
    ["", "https://example.test/$1", "Issue pattern and URL template cannot be empty."],
    ["#(\\d+)", "example.test/$1", "URL must use http or https."],
    ["(", "https://example.test/$1", "Invalid regular expression"]
  ])("blocks issue pattern %j with template %j", async (pattern, template, message) => {
    await bootWithSettingsOpen();
    click("settingsEditIssueLinking");
    enter(0, pattern);
    enter(1, template);
    click("dialogAction");
    expect(saves()).toHaveLength(0);
    expect(note()?.textContent).toContain(message);
  });

  // Chromium fires `change` when an edited field loses the focus, also when that
  // is because the field is being removed. Only the blur exists in this DOM.
  it("stays closed when Escape is pressed in an edited field", async () => {
    await bootWithSettingsOpen();
    click("settingsEditIssueLinking");
    const input = field(0);
    const dialog = document.getElementById("dialog");
    let openAtChange: string | undefined;
    input.addEventListener("blur", () => {
      openAtChange = dialog?.className;
      input.dispatchEvent(new Event("change", { bubbles: true }));
    });
    input.focus();
    enter(0, "#(\\d+)x");
    input.dispatchEvent(new KeyboardEvent("keyup", { key: "Escape", bubbles: true }));

    expect(openAtChange).toBe("active");
    expect(dialog?.className).toBe("");
    expect(document.getElementById("dialogBacking")?.className).toBe("");
    expect(dialogIsOpen()).toBe(false);
    expect(saves()).toHaveLength(0);
  });

  it("keeps the pull request dialog open while its URL is wrong", async () => {
    await bootWithSettingsOpen();
    click("settingsEditPullRequest");
    enter(2, "example.test/compare");
    click("dialogAction");
    expect(saves()).toHaveLength(0);
    expect(field(2).value).toBe("example.test/compare");
    expect(note()?.textContent).toBe("URL must use http or https.");
  });

  it.each([
    ["settingsEditRepoName", 0, "Renamed"],
    ["settingsEditIssueLinking", 1, "https://new.test/issues/$1"],
    ["settingsEditPullRequest", 2, "https://new.test/compare"]
  ])(
    "%s shows and keeps its change after the repositories reload",
    async (button, index, value) => {
      await bootWithSettingsOpen();
      click(button);
      reloadRepos();
      enter(index, value);
      click("dialogAction");
      expect(document.getElementById("settingsRepositoryPanel")?.textContent).toContain(value);

      // The next change must not send the old value back.
      click(
        button === "settingsEditIssueLinking"
          ? "settingsRemovePullRequest"
          : "settingsRemoveIssueLinking"
      );
      expect(JSON.stringify(latest("saveRepoState").state)).toContain(value);
    }
  );

  it("writes nothing when the dialog's repository is gone", async () => {
    const other = "/workspace/other";
    await bootWithSettingsOpen([], {
      repos: { [REPO]: structuredClone(repoState), [other]: { columnWidths: null } }
    });
    click("settingsEditRepoName");
    const action = document.getElementById("dialogAction");
    enter(0, "Renamed");
    receive({
      command: "loadRepos",
      repos: { [other]: { columnWidths: null } },
      lastActiveRepo: other
    });
    // The repository is gone: nothing may be written to the one now shown.
    action?.click();
    expect(saves()).toHaveLength(0);
  });
});
