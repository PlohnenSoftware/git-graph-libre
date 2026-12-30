// SPDX-License-Identifier: AGPL-3.0-or-later

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { GitCommitNode, GitRef, GitWorktree } from "@/backend/types";
import { DEFAULT_CONTEXT_MENU_ACTIONS_VISIBILITY } from "@/contextMenuVisibility";
import type { RefBadgeOverflowMode } from "@/refBadgeOverflowMode";
import type * as GGL from "@/types";

import { createVscodeMock, receive, setupHtml } from "./setup";

const REPO = "/workspace/ref-badge-overflow-repo";
const HEAD = "a".repeat(40);
const TAGGED = "b".repeat(40);
const DETACHED_PATH = `${REPO}.worktrees/probe`;

// jsdom has no layout, so every box gets a width by what it is. A badge takes
// 100px with its margin, "+N" 35px, "…" 15px, and the cell loses 8px to padding.
const BADGE_WIDTH = 95;
const WIDTHS: [selector: string, width: () => number][] = [
  ["td", () => cellWidth],
  [".commitMessage", () => 400],
  [".refBadgeMore", () => 30],
  [".refBadgeEllipsis", () => 10],
  [".gitRef, .gitRefGroup, .worktreeHeadRef", () => BADGE_WIDTH]
];
const LAYOUT_CSS =
  "td { padding-left: 4px; padding-right: 4px; } " +
  ".gitRef, .gitRefGroup, .worktreeHeadRef, .refBadgeMore, .refBadgeEllipsis { margin-right: 5px; }";

let cellWidth = 300;
let resizeCallbacks: (() => void)[] = [];

function makeViewState(refBadgeOverflow: unknown): GGL.GitGraphViewState {
  return {
    autoCenterCommitDetailsView: false,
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
    lastActiveRepo: null,
    loadMoreCommits: 75,
    muteCommitsNotAncestorsOfHead: false,
    muteMergeCommits: false,
    boldCheckedOutCommit: false,
    showWorktreeChanges: false,
    fetchTagsByDefault: false,
    showTagRemotes: "origin",
    refBadgeOverflow: refBadgeOverflow as RefBadgeOverflowMode,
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
}

function latest<T extends GGL.RequestMessage["command"]>(
  messages: GGL.RequestMessage[],
  command: T
): Extract<GGL.RequestMessage, { command: T }> {
  const found = messages.findLast((msg) => msg.command === command);
  if (found === undefined) throw new Error(`Missing ${command} request`);
  return found as Extract<GGL.RequestMessage, { command: T }>;
}

function commitNode(hash: string, parentHashes: string[], refs: Omit<GitRef, "hash">[]) {
  return {
    hash,
    parentHashes,
    author: "Ada",
    email: "ada@example.com",
    date: 1_700_000_000,
    message: "docs(changelog): describe the release",
    refs: refs.map((ref) => ({ ...ref, hash }))
  } satisfies GitCommitNode;
}

const DETACHED_WORKTREE: GitWorktree = {
  path: DETACHED_PATH,
  head: HEAD,
  branch: null,
  detached: true,
  bare: false,
  isMain: false,
  isCurrent: false,
  locked: null,
  prunable: null
};

// On the row as: main, v<1>, zed, origin/topic, HEAD of worktree probe. The
// checked-out branch is drawn first; the rest keep their order.
const HEAD_REFS: Omit<GitRef, "hash">[] = [
  { name: "v<1>", type: "tag" },
  { name: "main", type: "head" },
  { name: "zed", type: "head" },
  { name: "origin/topic", type: "remote" }
];

async function boot(mode: unknown = "prioritized") {
  vi.resetModules();
  const vscodeMock = createVscodeMock();
  setupHtml(makeViewState(mode));
  await import("@/webview/main");
  const sent = vscodeMock.sentMessages;
  receive({
    command: "loadRepoInfo",
    requestId: latest(sent, "loadRepoInfo").requestId,
    repoInfo: {
      isRepo: true,
      head: "main",
      headCommit: HEAD,
      authors: [],
      tags: ["v<1>", "t1", "t2"],
      remotes: [{ name: "origin", fetchUrls: [], pushUrls: [] }],
      stashes: [],
      stashCount: 0,
      config: {
        userName: { local: null, global: null },
        userEmail: { local: null, global: null }
      }
    },
    error: null
  });
  receive({
    command: "loadBranches",
    requestId: latest(sent, "loadBranches").requestId,
    branches: ["main", "zed"],
    head: "main",
    hard: true,
    isRepo: true,
    error: null,
    worktrees: [DETACHED_WORKTREE],
    upstreams: { main: null, zed: null }
  });
  loadCommits(sent);
  return sent;
}

function loadCommits(sent: GGL.RequestMessage[]) {
  receive({
    command: "loadCommits",
    requestId: latest(sent, "loadCommits").requestId,
    commits: [
      commitNode(HEAD, [TAGGED], HEAD_REFS),
      commitNode(
        TAGGED,
        [],
        [
          { name: "t1", type: "tag" },
          { name: "t2", type: "tag" }
        ]
      )
    ],
    head: HEAD,
    moreCommitsAvailable: false,
    hard: true,
    error: null
  });
}

function row(hash = HEAD) {
  const found = document.querySelector<HTMLElement>(`tr.commit[data-hash="${hash}"]`);
  if (found === null) throw new Error(`Missing row ${hash}`);
  return found;
}

/** What the row shows before the message. */
function shown(hash = HEAD) {
  const cell = row(hash).querySelector("td:nth-child(2)");
  return Array.from(cell?.children ?? [])
    .filter((elem) => !elem.matches(".commitHeadDot, .commitMessage, .refBadgeCollapsed"))
    .map((elem) => elem.textContent);
}

function marker(hash = HEAD) {
  const found = row(hash).querySelector<HTMLButtonElement>(".refBadgeMore");
  if (found === null) throw new Error("Missing +N");
  return found;
}

function list() {
  return document.querySelector<HTMLElement>(".refBadgePopover");
}

function openList(hash = HEAD) {
  marker(hash).click();
  const opened = list();
  if (opened === null) throw new Error("The list did not open");
  return opened;
}

function listed(selector: string) {
  const badge = list()?.querySelector<HTMLElement>(selector);
  if (!badge) throw new Error(`Missing ${selector} in the list`);
  return badge;
}

function mouse(target: Element, type: string) {
  target.dispatchEvent(new MouseEvent(type, { bubbles: true, cancelable: true }));
}

function pressEscape() {
  const target = document.activeElement ?? document.body;
  for (const type of ["keydown", "keyup"]) {
    target.dispatchEvent(
      new KeyboardEvent(type, { key: "Escape", bubbles: true, cancelable: true })
    );
  }
}

function isActive(id: "contextMenu" | "dialog") {
  return document.getElementById(id)?.classList.contains("active");
}

function resizeTo(width: number) {
  cellWidth = width;
  for (const callback of resizeCallbacks) callback();
}

function count(sent: GGL.RequestMessage[], command: GGL.RequestMessage["command"]) {
  return sent.filter((msg) => msg.command === command).length;
}

beforeEach(() => {
  cellWidth = 300;
  resizeCallbacks = [];
  vi.spyOn(window, "scrollTo").mockImplementation(() => {});
  vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(function (
    this: HTMLElement
  ) {
    const width = WIDTHS.find(([selector]) => this.matches(selector))?.[1]() ?? 0;
    return new DOMRect(0, 0, width, 18);
  });
  vi.stubGlobal(
    "ResizeObserver",
    class {
      constructor(callback: ResizeObserverCallback) {
        resizeCallbacks.push(() => callback([], this));
      }
      observe() {}
      unobserve() {}
      disconnect() {}
    }
  );
  const style = document.createElement("style");
  style.textContent = LAYOUT_CSS;
  document.head.replaceChildren(style);
});

afterEach(() => {
  document.head.replaceChildren();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("ref badges that don't fit in the Description column (#120)", () => {
  it("keeps the checked-out branch and the message when prioritized", async () => {
    await boot();

    expect(shown()).toEqual(["main", "+4"]);
    expect(row().querySelector(".commitMessage")?.previousElementSibling).toBe(marker());
  });

  it("keeps the leading badges when in order", async () => {
    cellWidth = 450;
    await boot("inOrder");

    expect(shown()).toEqual(["main", "v<1>", "+3"]);
  });

  it("cuts the first badge in a column narrower than it, and restores it", async () => {
    cellWidth = 120;
    await boot();
    const main = row().querySelector<HTMLElement>('.gitRef[data-name="main"]');
    expect(shown()).toEqual(["main", "+4"]);
    expect(main?.classList.contains("refBadgeCut")).toBe(true);
    // 112px inside the cell, less "+N", the "…" of the message and the margin.
    expect(main?.style.maxWidth).toBe("57px");

    resizeTo(130);
    expect(main?.style.maxWidth).toBe("67px");

    resizeTo(300);
    expect(main?.classList.contains("refBadgeCut")).toBe(false);
    expect(main?.style.maxWidth).toBe("");
  });

  it("collapses nothing where everything fits", async () => {
    cellWidth = 900;
    await boot();

    expect(document.querySelector(".refBadgeMore, .refBadgeCollapsed")).toBeNull();
  });

  it("means prioritized by any unknown mode", async () => {
    await boot("everything");

    expect(shown()).toEqual(["main", "+4"]);
  });

  it("recalculates in both directions when the column is resized", async () => {
    await boot();
    openList();

    resizeTo(450);
    expect(shown()).toEqual(["main", "zed", "+3"]);
    expect(list()).toBeNull();

    resizeTo(900);
    expect(shown()).toHaveLength(5);

    resizeTo(300);
    expect(shown()).toEqual(["main", "+4"]);
  });

  it("names the hidden refs for the pointer and the count for a screen reader", async () => {
    await boot();
    const button = marker();

    expect(button.title.split("\n")).toEqual([
      "v<1>",
      "zed",
      "origin/topic",
      expect.stringContaining("probe")
    ]);
    expect(button.getAttribute("aria-label")).toBe("4 more refs");
    expect(button.getAttribute("aria-haspopup")).toBe("dialog");
    expect(button.type).toBe("button");
  });

  it("measures again after a reply about remote tags redraws the badges", async () => {
    cellWidth = 390;
    const sent = await boot();
    expect(shown(TAGGED)).toEqual(["t1", "t2"]);
    openList();

    const request = latest(sent, "remoteTags");
    // The names of the remotes make a badge wider.
    WIDTHS.unshift([".gitRefGroup", () => 195]);
    try {
      receive({
        command: "remoteTags",
        requestId: request.requestId,
        repo: REPO,
        tags: {
          t1: { hash: TAGGED, remotes: ["origin"] },
          t2: { hash: TAGGED, remotes: ["origin"] }
        },
        unavailableRemotes: [],
        error: null
      });
    } finally {
      WIDTHS.shift();
    }

    expect(shown(TAGGED)).toEqual(["t1origin", "+1"]);
    expect(list()).toBeNull();
    expect(row().querySelectorAll(".refBadgeMore")).toHaveLength(1);
  });
});

describe("a table that is hidden when it is rendered", () => {
  it("is measured once, also when a tag reply comes before the resize", async () => {
    cellWidth = 0;
    const sent = await boot();
    expect(document.querySelector(".refBadgeMore")).toBeNull();

    // A collapsed badge has no width, so a second measurement would believe it fits.
    WIDTHS.unshift([".refBadgeCollapsed", () => 0]);
    try {
      cellWidth = 300;
      receive({
        command: "remoteTags",
        requestId: latest(sent, "remoteTags").requestId,
        repo: REPO,
        tags: {},
        unavailableRemotes: [],
        error: null
      });
      expect(shown()).toEqual(["main", "+4"]);

      resizeTo(900);
    } finally {
      WIDTHS.shift();
    }
    expect(shown()).toHaveLength(5);
    expect(document.querySelector(".refBadgeMore, .refBadgeCollapsed")).toBeNull();
  });
});

describe("the list behind +N", () => {
  it("shows the hidden badges in the lane color without opening the commit", async () => {
    const sent = await boot();
    const opened = openList();

    expect(Array.from(opened.children, (elem) => elem.textContent)).toEqual([
      "v<1>",
      "zed",
      "origin/topic",
      expect.stringContaining("probe")
    ]);
    expect(opened.querySelector(".refBadgeCollapsed")).toBeNull();
    expect(opened.dataset.color).toBe(row().dataset.color);
    expect(marker().getAttribute("aria-expanded")).toBe("true");
    expect(count(sent, "commitDetails")).toBe(0);

    marker().click();
    expect(list()).toBeNull();
    expect(marker().getAttribute("aria-expanded")).toBe("false");
  });

  it.each(["Enter", " "])("leaves the key %j to the button, not to the row", async (key) => {
    const sent = await boot();
    marker().dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true }));

    expect(count(sent, "commitDetails")).toBe(0);
  });

  it("gives a badge its menu, which knows the commit", async () => {
    cellWidth = 200;
    const sent = await boot();
    openList(TAGGED);
    mouse(listed('.gitRef[data-name="t2"]'), "contextmenu");
    expect(isActive("contextMenu")).toBe(true);

    const item = Array.from(document.querySelectorAll<HTMLElement>(".contextMenuItem")).find(
      (elem) => elem.textContent === "Compare with HEAD"
    );
    item?.click();

    expect(latest(sent, "commitComparison")).toMatchObject({ commitHash: TAGGED });
    expect(list()).toBeNull();
  });

  it("checks a branch out on double-click and closes", async () => {
    const sent = await boot();
    openList();
    mouse(listed('.gitRef[data-name="zed"]'), "dblclick");

    expect(latest(sent, "checkoutBranch")).toMatchObject({ branchName: "zed" });
    expect(list()).toBeNull();
  });

  it("keeps a worktree's HEAD what it is: its own menu and no checkout", async () => {
    const sent = await boot();
    openList();
    const pill = listed(".worktreeHeadRef");
    expect(pill.dataset.worktreePath).toBe(DETACHED_PATH);

    mouse(pill, "dblclick");
    expect(count(sent, "checkoutBranch")).toBe(0);
    expect(list()).not.toBeNull();

    mouse(pill, "contextmenu");
    expect(document.querySelector("#contextMenu .contextMenuHeader")?.textContent).toContain(
      "probe"
    );
  });

  it("closes the menu on the first Escape, then itself, and gives the focus back", async () => {
    await boot();
    openList();
    mouse(listed('.gitRef[data-name="zed"]'), "contextmenu");

    pressEscape();
    expect(isActive("contextMenu")).toBe(false);
    expect(list()).not.toBeNull();

    pressEscape();
    expect(list()).toBeNull();
    expect(document.activeElement).toBe(marker());
  });

  it("closes on a press outside, but not on one inside or in its menu", async () => {
    await boot();
    openList();
    mouse(listed(".gitRef"), "mousedown");
    mouse(document.getElementById("contextMenu") as HTMLElement, "mousedown");
    expect(list()).not.toBeNull();

    mouse(row(TAGGED), "mousedown");
    expect(list()).toBeNull();
    expect(document.activeElement).not.toBe(marker());
  });

  it("closes when the graph scrolls, but not when the list itself does", async () => {
    await boot();
    openList().dispatchEvent(new Event("scroll"));
    expect(list()).not.toBeNull();

    document.dispatchEvent(new Event("scroll"));
    expect(list()).toBeNull();
  });
});

describe("the list behind +N and the rest of the graph", () => {
  function pressInList(init: KeyboardEventInit) {
    const event = new KeyboardEvent("keydown", { bubbles: true, cancelable: true, ...init });
    (list() ?? document.body).dispatchEvent(event);
    return event;
  }

  it("closes when a refresh takes the table away, and stays closed when it fails", async () => {
    const sent = await boot();
    openList();
    pressInList({ key: "r", ctrlKey: true });
    expect(document.getElementById("loadingHeader")).not.toBeNull();
    expect(list()).toBeNull();

    receive({
      command: "loadBranches",
      requestId: latest(sent, "loadBranches").requestId,
      branches: [],
      head: null,
      hard: true,
      isRepo: true,
      error: { message: "fatal: broken", stderr: null, exitCode: 128, task: null },
      worktrees: [],
      upstreams: {}
    });
    expect(document.body.classList.contains("unableToLoad")).toBe(true);
    expect(list()).toBeNull();
  });

  it("closes when a background refresh fails", async () => {
    const sent = await boot();
    receive({ command: "refresh" } as GGL.ResponseMessage);
    openList();
    receive({
      command: "loadBranches",
      requestId: latest(sent, "loadBranches").requestId,
      branches: [],
      head: null,
      hard: false,
      isRepo: true,
      error: { message: "fatal: broken", stderr: null, exitCode: 128, task: null },
      worktrees: [],
      upstreams: {}
    });

    expect(document.body.classList.contains("unableToLoad")).toBe(true);
    expect(list()).toBeNull();
  });

  it.each(["ArrowDown", "ArrowUp"])(
    "scrolls with %s while commit details are open",
    async (key) => {
      const sent = await boot();
      row(key === "ArrowDown" ? HEAD : TAGGED).click();
      const details = count(sent, "commitDetails");
      expect(details).toBe(1);
      openList();

      expect(pressInList({ key }).defaultPrevented).toBe(false);
      expect(count(sent, "commitDetails")).toBe(details);
      expect(list()).not.toBeNull();
    }
  );
});

describe("with the setting off", () => {
  it("shows a plain … that names the hidden refs and leaves the click to the row", async () => {
    const sent = await boot("off");
    expect(shown()).toEqual(["main", "v<1>", "…"]);
    expect(document.querySelector(".refBadgeMore")).toBeNull();

    const ellipsis = row().querySelector<HTMLElement>(".refBadgeEllipsis");
    expect(ellipsis?.title.split("\n").slice(0, 2)).toEqual(["zed", "origin/topic"]);
    ellipsis?.click();

    expect(latest(sent, "commitDetails")).toMatchObject({ commitHash: HEAD });
    expect(list()).toBeNull();
  });
});

describe("a change in the settings", () => {
  it.each([
    ["off", "…"],
    ["everything", "+4"]
  ])("applies the raw value %j without loading the history again", async (value, last) => {
    const sent = await boot("inOrder");
    const loads = count(sent, "loadCommits");
    receive({
      command: "updateExtensionSetting",
      key: "git-graph-libre.repository.refBadgeOverflow",
      status: null,
      settings: [
        {
          key: "git-graph-libre.repository.refBadgeOverflow",
          configKey: "repository.refBadgeOverflow",
          title: "Badges That Don't Fit",
          description: "",
          type: "string",
          value,
          defaultValue: "prioritized",
          scope: "global"
        }
      ]
    });

    expect(shown().at(-1)).toBe(last);
    expect(count(sent, "loadCommits")).toBe(loads);
  });
});
