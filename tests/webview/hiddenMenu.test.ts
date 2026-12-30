// SPDX-License-Identifier: AGPL-3.0-or-later

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { DEFAULT_CONTEXT_MENU_ACTIONS_VISIBILITY } from "@/contextMenuVisibility";
import type * as GGL from "@/types";

import { createVscodeMock, receive, setupHtml } from "./setup";
import { readWebviewCss } from "./utils/webviewCss";

/**
 * The language switcher behind a double right-click on the version.
 *
 * It stays in English whatever the interface is set to: its purpose is to be
 * usable when the interface is in a language the reader cannot navigate, and
 * translating it would put the escape hatch behind the door it exists to open.
 */

const REPO = "/workspace/repo";

const viewStateFixture: GGL.GitGraphViewState = {
  autoCenterCommitDetailsView: true,
  commitDetailsCompactFolders: false,
  commitDetailsFormatMessage: false,
  commitDetailsFileViewMode: "tree",
  uncommittedFileViewMode: "tree",
  contextMenuActionsVisibility: DEFAULT_CONTEXT_MENU_ACTIONS_VISIBILITY,
  dateFormat: "Date & Time",
  fetchAvatars: false,
  showSignatureColumn: false,
  graphColors: ["oklch(65% 0.16 250)"],
  customBranchGlobPatterns: [],
  graphFontSize: 13,
  graphRowHeight: 24,
  graphStyle: "rounded",
  revealHighlightColor: "oklch(90% 0.25 150 / 0.42)",
  includeReflog: false,
  includeOtherRefs: false,
  includeUnreachableCommits: false,
  initialLoadCommits: 300,
  lastActiveRepo: REPO,
  loadMoreCommits: 75,
  muteCommitsNotAncestorsOfHead: false,
  muteMergeCommits: false,
  boldCheckedOutCommit: false,
  showWorktreeChanges: false,
  fetchTagsByDefault: true,
  showTagRemotes: "all",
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
  language: "pl",
  languages: [
    { id: "en", label: "English" },
    { id: "nl", label: "Dutch" },
    { id: "pl", label: "Polish" }
  ]
};

function rightClick(target: HTMLElement) {
  target.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true }));
}

const messageListeners: EventListenerOrEventListenerObject[] = [];

async function mount(overrides: Partial<GGL.GitGraphViewState> = {}) {
  setupHtml({ ...viewStateFixture, ...overrides });
  const mock = createVscodeMock(null);
  const originalAdd = window.addEventListener.bind(window);
  const addSpy = vi.spyOn(window, "addEventListener").mockImplementation((type, listener, opts) => {
    if (type === "message" && listener !== null) messageListeners.push(listener);
    return originalAdd(type, listener, opts);
  });
  try {
    vi.resetModules();
    await import("@/webview/main");
  } finally {
    addSpy.mockRestore();
  }
  return {
    version: document.getElementById("statusVersion") as HTMLElement,
    menu: document.getElementById("contextMenu") as HTMLElement,
    sent: mock.sentMessages
  };
}

describe("hidden menu", () => {
  beforeEach(() => {
    vi.useRealTimers();
  });

  afterEach(() => {
    for (const listener of messageListeners.splice(0)) {
      window.removeEventListener("message", listener);
    }
  });

  it("stays shut on a single right-click", async () => {
    const { version, menu } = await mount();

    rightClick(version);

    expect(menu.className).not.toContain("active");
  });

  it("opens on a second right-click", async () => {
    const { version, menu } = await mount();

    rightClick(version);
    rightClick(version);

    expect(menu.className).toContain("active");
    expect(menu.querySelector(".contextMenuHeaderTitle")?.textContent).toBe("Hidden menu");
    expect(menu.querySelector(".contextMenuHeaderCaption")?.textContent).toContain("this tab only");
  });

  it("lists every shipped language, marking the active one", async () => {
    const { version, menu } = await mount();

    rightClick(version);
    rightClick(version);

    const items = [...menu.querySelectorAll(".contextMenuItem")].map((item) => item.textContent);
    expect(items).toEqual([
      "English",
      "Dutch",
      "✓Polish",
      "Reload once with Git CLI",
      "Show diagnostics",
      "Open log file",
      "Copy recent log"
    ]);
  });

  // The startup screen's "Show diagnostics", for when a graph did load but
  // something about it is in doubt.
  it("opens the diagnostics output, as the startup screen's button does", async () => {
    const { version, menu, sent } = await mount();

    rightClick(version);
    rightClick(version);
    const before = sent.length;
    const diagnostics = [...menu.querySelectorAll(".contextMenuItem")].find(
      (item) => item.textContent === "Show diagnostics"
    ) as HTMLElement;
    diagnostics.click();

    expect(sent.slice(before)).toEqual([{ command: "showOutput" }]);
    expect(menu.className).not.toContain("active");
  });

  it.each([
    ["Open log file", "openLogFile"],
    ["Copy recent log", "copyRecentLog"]
  ])("sends %s to the host", async (title, command) => {
    const { version, menu, sent } = await mount();

    rightClick(version);
    rightClick(version);
    const before = sent.length;
    const entry = [...menu.querySelectorAll(".contextMenuItem")].find(
      (item) => item.textContent === title
    ) as HTMLElement;
    entry.click();

    expect(sent.slice(before)).toEqual([{ command }]);
    expect(menu.className).not.toContain("active");
  });

  // An escape hatch for when the engine's answer is in doubt: one full reload
  // through the Git CLI, leaving the backend setting alone.
  it("reloads once through the Git CLI, and only once", async () => {
    const { version, menu, sent } = await mount();

    rightClick(version);
    rightClick(version);
    const reload = [...menu.querySelectorAll(".contextMenuItem")].find(
      (item) => item.textContent === "Reload once with Git CLI"
    ) as HTMLElement;
    const before = sent.length;
    reload.click();

    const repoInfo = sent
      .slice(before)
      .find(
        (msg): msg is Extract<GGL.RequestMessage, { command: "loadRepoInfo" }> =>
          msg.command === "loadRepoInfo"
      );
    expect(repoInfo?.forceCli).toBe(true);
    const branches = sent
      .slice(before)
      .find(
        (msg): msg is Extract<GGL.RequestMessage, { command: "loadBranches" }> =>
          msg.command === "loadBranches"
      );
    receive({
      command: "loadBranches",
      requestId: branches?.requestId ?? -1,
      branches: ["main"],
      head: "main",
      hard: true,
      isRepo: true,
      error: null,
      worktrees: [],
      upstreams: {}
    });
    const loads = sent.filter(
      (msg): msg is Extract<GGL.RequestMessage, { command: "loadCommits" }> =>
        msg.command === "loadCommits"
    );
    expect(loads.at(-1)?.forceCli).toBe(true);

    // The next ordinary refresh is back on the configured backend.
    receive({ command: "refresh" });
    receive({
      command: "loadBranches",
      requestId:
        sent.findLast(
          (msg): msg is Extract<GGL.RequestMessage, { command: "loadBranches" }> =>
            msg.command === "loadBranches"
        )?.requestId ?? -1,
      branches: ["main"],
      head: "main",
      hard: false,
      isRepo: true,
      error: null,
      worktrees: [],
      upstreams: {}
    });
    const next = sent.findLast(
      (msg): msg is Extract<GGL.RequestMessage, { command: "loadCommits" }> =>
        msg.command === "loadCommits"
    );
    expect(next).not.toBe(loads.at(-1));
    expect(next?.forceCli).toBeUndefined();
  });

  it("asks the extension host for the language it was given", async () => {
    const { version, menu, sent } = await mount();

    rightClick(version);
    rightClick(version);
    const dutch = [...menu.querySelectorAll(".contextMenuItem")].find(
      (item) => item.textContent === "Dutch"
    ) as HTMLElement;
    dutch.click();

    expect(sent).toContainEqual({ command: "setTemporaryLanguage", language: "nl" });
  });

  // Two right-clicks minutes apart are two right-clicks, not a double.
  it("does not treat a slow pair as a double", async () => {
    vi.useFakeTimers();
    const { version, menu } = await mount();

    rightClick(version);
    vi.advanceTimersByTime(5000);
    rightClick(version);

    expect(menu.className).not.toContain("active");
  });

  it("never shows the platform menu over the version", async () => {
    const { version } = await mount();
    const event = new MouseEvent("contextmenu", { bubbles: true, cancelable: true });

    version.dispatchEvent(event);

    expect(event.defaultPrevented).toBe(true);
  });

  it("cannot be opened when the status strip is off from the start", async () => {
    const { version, menu } = await mount({ showStatusStrip: false });

    expect(document.getElementById("statusStrip")?.hidden).toBe(true);
    rightClick(version);
    rightClick(version);

    expect(menu.className).not.toContain("active");
  });

  it("cannot be opened after turning the status strip off live", async () => {
    const { version, menu } = await mount({ showStatusStrip: true });

    receive({
      command: "updateExtensionSetting",
      key: "git-graph-libre.showStatusStrip",
      status: null,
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
      ]
    });

    expect(document.getElementById("statusStrip")?.hidden).toBe(true);
    rightClick(version);
    rightClick(version);

    expect(menu.className).not.toContain("active");
  });
});

describe("hidden menu styles", () => {
  const css = readWebviewCss();

  it("styles the header as presentational chrome", () => {
    const header = css.match(/^\.contextMenuHeader \{[^}]+\}/m)?.[0] ?? "";

    expect(header).toContain("cursor: default;");
    expect(header).toContain("var(--vscode-menu-separatorBackground");
    expect(css).toContain(".contextMenuHeaderTitle");
    expect(css).toContain(".contextMenuHeaderCaption");
  });

  it("lines the header up with the items it heads", () => {
    const header = css.match(/^\.contextMenuHeader \{[^}]+\}/m)?.[0] ?? "";
    const item = css.match(/^#contextMenu li\.contextMenuItem \{[^}]+\}/m)?.[0] ?? "";
    const divider = css.match(/^#contextMenu li\.contextMenuDivider \{[^}]+\}/m)?.[0] ?? "";

    // The rule is inset as far as a divider, and the title starts where the
    // items' text starts: 6px of margin plus 10px of padding is their 16px.
    expect(divider).toContain("margin: 4px 6px;");
    expect(header).toContain("margin: 0 6px 4px;");
    expect(header).toContain("padding: 5px 10px 6px;");
    expect(item).toContain("padding: 4px 16px;");
    // In a menu with a check slot the text starts at 26px, and so does the title.
    const checkHeader = css.match(
      /^#contextMenu:has\(> \.contextMenuItemCheckbox\) > \.contextMenuHeader \{[^}]+\}/m
    )?.[0];
    expect(checkHeader).toContain("padding-left: 20px;");
  });

  it("wraps a long header caption instead of widening the menu", () => {
    const header = css.match(/^\.contextMenuHeader \{[^}]+\}/m)?.[0] ?? "";
    // A worktree's path and state once stretched the menu across the window.
    expect(header).toContain("contain: inline-size;");
    const withHeader = css.match(/^#contextMenu:has\(> \.contextMenuHeader\) \{[^}]+\}/m)?.[0];
    expect(withHeader).toContain("min-width: 280px;");
  });
});
