// SPDX-License-Identifier: AGPL-3.0-or-later

import { afterEach, describe, expect, it, vi } from "vitest";

import type { GitCommitDetails, GitCommitNode, GitRepoInfo, GitWorktree } from "@/backend/types";
import { DEFAULT_CONTEXT_MENU_ACTIONS_VISIBILITY } from "@/contextMenuVisibility";
import { getWebviewLocalizedStrings } from "@/extension/webviewL10n";
import type * as GGL from "@/types";

import { createVscodeMock, receive, setupHtml } from "./setup";

const REPO = "/workspace/wt2-repo";
const OTHER = "/workspace/other-worktree";
const STRINGS = getWebviewLocalizedStrings();

const viewState: GGL.GitGraphViewState = {
  autoCenterCommitDetailsView: false,
  commitDetailsCompactFolders: false,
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
  includeUnreachableCommits: false,
  initialLoadCommits: 250,
  lastActiveRepo: null,
  loadMoreCommits: 750,
  muteCommitsNotAncestorsOfHead: false,
  muteMergeCommits: false,
  boldCheckedOutCommit: false,
  showWorktreeChanges: true,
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
  language: "en",
  languages: [{ id: "en", label: "English" }]
};

const repoInfo: GitRepoInfo = {
  isRepo: true,
  head: "main",
  headCommit: "abc12300",
  authors: [],
  tags: [],
  remotes: [],
  stashes: [],
  stashCount: 0,
  config: {
    userName: { local: null, global: null },
    userEmail: { local: null, global: null }
  }
};

function makeWorktree(overrides: Partial<GitWorktree> = {}): GitWorktree {
  return {
    path: REPO,
    head: "abc12300",
    branch: "main",
    detached: false,
    bare: false,
    isMain: true,
    isCurrent: true,
    locked: null,
    prunable: null,
    ...overrides
  };
}

function commit(hash: string, parents: string[], message: string): GitCommitNode {
  return {
    hash,
    parentHashes: parents,
    author: "Ada",
    email: "ada@example.com",
    date: 1_700_000_000,
    message,
    refs: hash === "abc12300" ? [{ hash, name: "main", type: "head" }] : []
  };
}

function uncommittedRow(): GitCommitNode {
  return { ...commit("*", ["abc12300"], "Uncommitted changes (1)"), author: "*", email: "" };
}

/** The backend page most tests run on; the row lands above `def45600` once the status answer arrives. */
function defaultCommits(): GitCommitNode[] {
  return [
    uncommittedRow(),
    commit("abc12300", ["def45600"], "Head commit"),
    commit("def45600", ["ghi78900"], "Middle commit"),
    commit("ghi78900", [""], "Root commit")
  ];
}

function defaultWorktrees(otherPath = OTHER): GitWorktree[] {
  return [
    makeWorktree(),
    makeWorktree({
      path: otherPath,
      head: "def45600",
      branch: "feature",
      isMain: false,
      isCurrent: false
    })
  ];
}

function detailsFor(hash: string, parents: string[]): GitCommitDetails {
  return {
    hash,
    parents,
    author: "Ada",
    email: "ada@example.com",
    authorDate: 1_700_000_000,
    committer: "Ada",
    committerEmail: "ada@example.com",
    committerDate: 1_700_000_000,
    body: `Body of ${hash}`,
    fileChanges: []
  };
}

function latest<T extends GGL.RequestMessage["command"]>(
  messages: GGL.RequestMessage[],
  command: T
): Extract<GGL.RequestMessage, { command: T }> {
  for (let i = messages.length - 1; i >= 0; i--) {
    const msg = messages[i];
    if (msg.command === command) return msg as Extract<GGL.RequestMessage, { command: T }>;
  }
  throw new Error(`Missing ${command} request`);
}

const registeredCleanups: Array<() => void> = [];

function trackGlobalListeners() {
  const originalWindowAdd = window.addEventListener.bind(window);
  const originalDocAdd = document.addEventListener.bind(document);
  const tracked: Array<() => void> = [];
  const winSpy = vi.spyOn(window, "addEventListener").mockImplementation(((
    type: string,
    listener: EventListenerOrEventListenerObject,
    options?: boolean | AddEventListenerOptions
  ) => {
    originalWindowAdd(type, listener, options);
    tracked.push(() => window.removeEventListener(type, listener, options));
  }) as typeof window.addEventListener);
  const docSpy = vi.spyOn(document, "addEventListener").mockImplementation(((
    type: string,
    listener: EventListenerOrEventListenerObject,
    options?: boolean | AddEventListenerOptions
  ) => {
    originalDocAdd(type, listener, options);
    tracked.push(() => document.removeEventListener(type, listener, options));
  }) as typeof document.addEventListener);
  registeredCleanups.push(() => {
    winSpy.mockRestore();
    docSpy.mockRestore();
    for (const remove of tracked) remove();
  });
}

afterEach(() => {
  while (registeredCleanups.length > 0) registeredCleanups.pop()?.();
  vi.restoreAllMocks();
});

async function boot(commits: GitCommitNode[], worktrees: GitWorktree[]) {
  vi.resetModules();
  trackGlobalListeners();
  vi.spyOn(window, "scrollTo").mockImplementation(() => {});
  HTMLElement.prototype.scrollIntoView = vi.fn();
  const vscodeMock = createVscodeMock(null);
  setupHtml(viewState);
  await import("@/webview/main");

  receive({
    command: "loadRepoInfo",
    requestId: latest(vscodeMock.sentMessages, "loadRepoInfo").requestId,
    repoInfo,
    error: null
  });
  receive({
    command: "loadBranches",
    requestId: latest(vscodeMock.sentMessages, "loadBranches").requestId,
    branches: ["main", "feature"],
    head: "main",
    hard: true,
    isRepo: true,
    error: null,
    worktrees,
    upstreams: {}
  });
  receive({
    command: "loadCommits",
    requestId: latest(vscodeMock.sentMessages, "loadCommits").requestId,
    commits,
    head: "abc12300",
    moreCommitsAvailable: false,
    hard: true,
    error: null
  });
  // Every other worktree on the page has three changes.
  const others = worktrees.filter((worktree) => !worktree.isCurrent && !worktree.bare);
  if (others.length > 0) {
    const statuses = Object.fromEntries(
      others.map((worktree) => [
        worktree.path,
        { state: "dirty" as const, count: 3, truncated: false }
      ])
    );
    receive({
      command: "worktreeStatus",
      requestId: latest(vscodeMock.sentMessages, "worktreeStatus").requestId,
      repo: REPO,
      statuses
    });
  }
  return vscodeMock;
}

function worktreeRowElement() {
  return document.querySelector<HTMLElement>("tr.worktreeChangesRow");
}

function menuTitles() {
  return [...document.querySelectorAll<HTMLElement>("#contextMenu li")].map(
    (item) => item.textContent
  );
}

function clickMenuItem(title: string) {
  const item = [...document.querySelectorAll<HTMLElement>("#contextMenu li")].find(
    (entry) => entry.textContent === title
  );
  expect(item).toBeDefined();
  item?.dispatchEvent(new MouseEvent("click", { bubbles: true }));
}

describe("worktree change rows in the graph (WT2)", () => {
  it("renders the folder pill and count, with no date, and not as a commit or the open row", async () => {
    await boot(defaultCommits(), defaultWorktrees());

    const row = worktreeRowElement();
    expect(row).not.toBeNull();
    expect(row?.classList.contains("commit")).toBe(false);
    expect(row?.classList.contains("unsavedChanges")).toBe(false);
    expect(row?.dataset.worktreePath).toBe(OTHER);
    const pill = row?.querySelector<HTMLElement>(".worktreeChangesRef");
    expect(pill?.textContent).toContain("other-worktree");
    expect(pill?.title).toBe(OTHER);
    expect(row?.querySelector(".worktreeChangesMessage")?.textContent).toBe(
      "Uncommitted Changes (3)"
    );
    expect(row?.children[2]?.textContent).toBe("");
    expect(document.querySelectorAll("tr.unsavedChanges")).toHaveLength(1);
  });

  it("escapes the folder name and path in the pill", async () => {
    const oddPath = "/workspace/<img>";
    await boot(defaultCommits(), defaultWorktrees(oddPath));

    const row = worktreeRowElement();
    expect(row?.querySelector("img")).toBeNull();
    expect(row?.querySelector(".worktreeChangesRef")?.textContent).toContain("<img>");
    expect(row?.querySelector<HTMLElement>(".worktreeChangesRef")?.title).toBe(oddPath);
  });

  it("offers only the four go-to actions, never Stash, Reset or Clean", async () => {
    await boot(defaultCommits(), defaultWorktrees());

    worktreeRowElement()?.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true }));

    expect(menuTitles()).toEqual([
      STRINGS.worktreeOpenNewWindow,
      STRINGS.worktreeOpenHere,
      STRINGS.worktreeSwitchGraph,
      STRINGS.worktreeCopyPath
    ]);
  });

  it("keeps Reset and Clean on the open worktree's own row only", async () => {
    await boot(defaultCommits(), defaultWorktrees());

    document
      .querySelector<HTMLElement>("tr.unsavedChanges")
      ?.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true }));

    const titles = menuTitles();
    expect(titles.some((title) => title?.startsWith(STRINGS.resetUncommittedChanges))).toBe(true);
    expect(titles.some((title) => title?.startsWith(STRINGS.cleanUntrackedFiles))).toBe(true);
    expect(titles.some((title) => title?.startsWith(STRINGS.stashUncommittedChanges))).toBe(true);
  });

  it("opens its menu on click and on Enter, and copies the path from it", async () => {
    const vscodeMock = await boot(defaultCommits(), defaultWorktrees());

    worktreeRowElement()?.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    expect(document.getElementById("contextMenu")?.classList.contains("active")).toBe(true);
    clickMenuItem(STRINGS.worktreeCopyPath);
    expect(latest(vscodeMock.sentMessages, "copyToClipboard")).toMatchObject({
      type: "Worktree Path",
      data: OTHER
    });

    worktreeRowElement()?.dispatchEvent(
      new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true })
    );
    expect(document.getElementById("contextMenu")?.classList.contains("active")).toBe(true);
    clickMenuItem(STRINGS.worktreeSwitchGraph);
    expect(latest(vscodeMock.sentMessages, "switchGraphToWorktree")).toMatchObject({
      repo: REPO,
      path: OTHER
    });
  });

  it("never enters a commit selection on a modified click", async () => {
    await boot(defaultCommits(), defaultWorktrees());

    worktreeRowElement()?.dispatchEvent(new MouseEvent("click", { bubbles: true, ctrlKey: true }));

    expect(document.getElementById("contextMenu")?.classList.contains("active")).toBe(false);
    expect(document.querySelectorAll(".commitSelected")).toHaveLength(0);
  });

  it("steps over the row between open details, both ways", async () => {
    const vscodeMock = await boot(defaultCommits(), defaultWorktrees());

    document
      .querySelector<HTMLElement>('tr.commit[data-hash="abc12300"]')
      ?.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    receive({
      command: "commitDetails",
      commitDetails: detailsFor("abc12300", ["def45600"]),
      error: null
    });

    document.dispatchEvent(
      new KeyboardEvent("keydown", { key: "ArrowDown", bubbles: true, cancelable: true })
    );
    expect(latest(vscodeMock.sentMessages, "commitDetails").commitHash).toBe("def45600");
    receive({
      command: "commitDetails",
      commitDetails: detailsFor("def45600", ["ghi78900"]),
      error: null
    });

    document.dispatchEvent(
      new KeyboardEvent("keydown", { key: "ArrowUp", bubbles: true, cancelable: true })
    );
    expect(latest(vscodeMock.sentMessages, "commitDetails").commitHash).toBe("abc12300");
  });

  it("opens the open worktree's panel below its own row while a worktree row is shown", async () => {
    // The other worktree sits on the open one's HEAD commit, so its row
    // stands directly below the open worktree's row on the page.
    const commits = [uncommittedRow(), commit("abc12300", [""], "Head commit")];
    const worktrees = [
      makeWorktree(),
      makeWorktree({
        path: OTHER,
        head: "abc12300",
        branch: null,
        detached: true,
        isMain: false,
        isCurrent: false
      })
    ];
    await boot(commits, worktrees);
    expect(document.querySelector("tr.worktreeChangesRow")).not.toBeNull();

    const openRow = document.querySelector<HTMLElement>("tr.unsavedChanges");
    expect(openRow).not.toBeNull();
    expect(document.querySelectorAll("tr.unsavedChanges")).toHaveLength(1);
    openRow?.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    receive({
      command: "uncommittedDetails",
      changes: { staged: [], unstaged: [] },
      error: null
    });

    const details = document.getElementById("commitDetails");
    expect(details).not.toBeNull();
    expect(details?.previousElementSibling).toBe(openRow);
  });
});
