// SPDX-License-Identifier: AGPL-3.0-or-later

import { afterEach, describe, expect, it, vi } from "vitest";

import type { GitCommitNode, GitRepoInfo, GitUncommittedChanges } from "@/backend/types";
import { DEFAULT_CONTEXT_MENU_ACTIONS_VISIBILITY } from "@/contextMenuVisibility";
import type * as GGL from "@/types";

import { createVscodeMock, receive, setupHtml } from "./setup";

const REPO = "/workspace/find-marks-repo";

const defaultViewState: GGL.GitGraphViewState = {
  autoCenterCommitDetailsView: true,
  commitDetailsCompactFolders: false,
  commitDetailsFormatMessage: false,
  commitDetailsFileViewMode: "tree",
  uncommittedFileViewMode: "tree",
  contextMenuActionsVisibility: DEFAULT_CONTEXT_MENU_ACTIONS_VISIBILITY,
  dateFormat: "Date & Time",
  fetchAvatars: false,
  showSignatureColumn: false,
  graphColors: ["oklch(59% 0.21 245)"],
  customBranchGlobPatterns: [],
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
  muteCommitsNotAncestorsOfHead: false,
  muteMergeCommits: false,
  boldCheckedOutCommit: false,
  showWorktreeChanges: false,
  fetchTagsByDefault: true,
  showTagRemotes: "off",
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

const defaultRepoInfo: GitRepoInfo = {
  isRepo: true,
  head: "main",
  headCommit: "abc12300",
  authors: ["Alice", "Bob"],
  tags: [],
  remotes: [],
  stashes: [],
  stashCount: 0,
  config: {
    userName: { local: null, global: null },
    userEmail: { local: null, global: null }
  }
};

const baseCommits: GitCommitNode[] = [
  {
    hash: "abc12300",
    parentHashes: ["def45600"],
    author: "Alice",
    email: "alice@example.com",
    date: 1_700_000_200,
    message: "Add search feature",
    refs: [{ hash: "abc12300", name: "main", type: "head" }]
  },
  {
    hash: "def45600",
    parentHashes: ["ghi78900"],
    author: "Bob",
    email: "bob@example.com",
    date: 1_700_000_100,
    message: "Polish search output",
    refs: []
  },
  {
    hash: "ghi78900",
    parentHashes: [],
    author: "Cara",
    email: "cara@other.test",
    date: 1_700_000_000,
    message: "Initial commit",
    refs: []
  }
];

const uncommittedNode: GitCommitNode = {
  hash: "*",
  parentHashes: ["abc12300"],
  author: "*",
  email: "",
  date: 1_700_000_500,
  message: "Uncommitted changes (1)",
  refs: []
};

const stashNode: GitCommitNode = {
  hash: "feed1234",
  parentHashes: ["abc12300"],
  author: "",
  email: "",
  date: 1_700_000_250,
  message: "WIP on main: stash search polish",
  refs: [],
  stash: { ref: "stash@{0}" }
};

function latestRequest<T extends GGL.RequestMessage["command"]>(
  messages: GGL.RequestMessage[],
  command: T
): Extract<GGL.RequestMessage, { command: T }> {
  for (let i = messages.length - 1; i >= 0; i--) {
    const msg = messages[i];
    if (msg.command === command) return msg as Extract<GGL.RequestMessage, { command: T }>;
  }
  throw new Error(`Missing ${command} request`);
}

function countRequests(
  messages: GGL.RequestMessage[],
  command: GGL.RequestMessage["command"]
): number {
  return messages.filter((msg) => msg.command === command).length;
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
  while (registeredCleanups.length > 0) {
    registeredCleanups.pop()?.();
  }
  vi.restoreAllMocks();
});

interface BootOptions {
  commits?: GitCommitNode[];
  branches?: string[];
  branchHead?: string | null;
  commitHead?: string | null;
}

async function bootWebview(options: BootOptions = {}) {
  vi.resetModules();
  trackGlobalListeners();
  vi.spyOn(window, "scrollTo").mockImplementation(() => {});

  const originalScrollIntoView = HTMLElement.prototype.scrollIntoView;
  const scrollCalls: Array<{
    element: HTMLElement;
    arg: boolean | ScrollIntoViewOptions | undefined;
  }> = [];
  HTMLElement.prototype.scrollIntoView = function (
    this: HTMLElement,
    arg?: boolean | ScrollIntoViewOptions
  ) {
    scrollCalls.push({ element: this, arg });
  };
  registeredCleanups.push(() => {
    HTMLElement.prototype.scrollIntoView = originalScrollIntoView;
  });

  const vscodeMock = createVscodeMock(null);
  setupHtml(defaultViewState);
  await import("@/webview/main");

  const commits = options.commits ?? baseCommits;
  const branches = options.branches ?? ["main", "feature"];
  const branchHead = options.branchHead === undefined ? "main" : options.branchHead;
  const commitHead = options.commitHead === undefined ? "abc12300" : options.commitHead;

  receive({
    command: "loadRepoInfo",
    requestId: latestRequest(vscodeMock.sentMessages, "loadRepoInfo").requestId,
    repoInfo: defaultRepoInfo,
    error: null
  });
  receive({
    command: "loadBranches",
    requestId: latestRequest(vscodeMock.sentMessages, "loadBranches").requestId,
    branches,
    head: branchHead,
    hard: true,
    isRepo: true,
    error: null,
    worktrees: [],
    upstreams: {}
  });
  receive({
    command: "loadCommits",
    requestId: latestRequest(vscodeMock.sentMessages, "loadCommits").requestId,
    commits,
    head: commitHead,
    moreCommitsAvailable: false,
    hard: true,
    error: null
  });

  scrollCalls.length = 0;
  return { vscodeMock, scrollCalls };
}

function openFind() {
  document.getElementById("findBtn")?.dispatchEvent(new MouseEvent("click", { bubbles: true }));
}

function setFindQuery(query: string) {
  const input = document.getElementById("findInput") as HTMLInputElement | null;
  if (input === null) throw new Error("Missing findInput");
  input.value = query;
  input.dispatchEvent(new Event("input", { bubbles: true }));
}

function stepFindNext() {
  document.getElementById("findNextBtn")?.dispatchEvent(new MouseEvent("click", { bubbles: true }));
}

function clearFind() {
  document
    .getElementById("findClearBtn")
    ?.dispatchEvent(new MouseEvent("click", { bubbles: true }));
}

function commitRow(hash: string) {
  return document.querySelector<HTMLTableRowElement>(`tr.commit[data-hash="${hash}"]`);
}

function stashRow(hash: string) {
  return document.querySelector<HTMLTableRowElement>(`tr.stashGraphRow[data-hash="${hash}"]`);
}

describe("Find marks rows without redrawing the table (FG5)", () => {
  it("keeps the same row elements across typing a query and stepping to the next match", async () => {
    await bootWebview();

    const firstBefore = commitRow("abc12300");
    const secondBefore = commitRow("def45600");
    const thirdBefore = commitRow("ghi78900");
    expect(firstBefore).not.toBeNull();
    expect(secondBefore).not.toBeNull();
    expect(thirdBefore).not.toBeNull();

    openFind();
    setFindQuery("search");

    expect(commitRow("abc12300")).toBe(firstBefore);
    expect(commitRow("def45600")).toBe(secondBefore);
    expect(commitRow("ghi78900")).toBe(thirdBefore);
    expect(firstBefore?.classList.contains("findMatch")).toBe(true);
    expect(firstBefore?.classList.contains("findMatchActive")).toBe(true);
    expect(secondBefore?.classList.contains("findMatch")).toBe(true);
    expect(secondBefore?.classList.contains("findMatchActive")).toBe(false);
    expect(thirdBefore?.classList.contains("findMatch")).toBe(false);
    expect(thirdBefore?.classList.contains("findMatchActive")).toBe(false);

    stepFindNext();

    expect(commitRow("abc12300")).toBe(firstBefore);
    expect(commitRow("def45600")).toBe(secondBefore);
    expect(commitRow("ghi78900")).toBe(thirdBefore);
    expect(firstBefore?.classList.contains("findMatch")).toBe(true);
    expect(firstBefore?.classList.contains("findMatchActive")).toBe(false);
    expect(secondBefore?.classList.contains("findMatch")).toBe(true);
    expect(secondBefore?.classList.contains("findMatchActive")).toBe(true);
    expect(thirdBefore?.classList.contains("findMatch")).toBe(false);
  });

  it("sends no uncommittedDetails request and keeps the staging panel open while finding and stepping", async () => {
    const { vscodeMock } = await bootWebview({ commits: [uncommittedNode, ...baseCommits] });

    document
      .querySelector<HTMLElement>("tr.unsavedChanges")
      ?.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    const changes: GitUncommittedChanges = {
      staged: [],
      unstaged: [{ path: "work.txt", oldPath: null, stagedKind: null, unstagedKind: "M" }]
    };
    receive({
      command: "uncommittedDetails",
      requestId: latestRequest(vscodeMock.sentMessages, "uncommittedDetails").requestId,
      worktree: null,
      changes,
      error: null
    });

    const panelBefore = document.getElementById("commitDetails");
    expect(panelBefore).not.toBeNull();
    expect(panelBefore?.querySelector('.uncommittedFile[data-filepath="work.txt"]')).not.toBeNull();
    const requestsBefore = countRequests(vscodeMock.sentMessages, "uncommittedDetails");

    openFind();
    setFindQuery("search");
    stepFindNext();

    expect(countRequests(vscodeMock.sentMessages, "uncommittedDetails")).toBe(requestsBefore);
    expect(document.getElementById("commitDetails")).toBe(panelBefore);
    expect(panelBefore?.querySelector('.uncommittedFile[data-filepath="work.txt"]')).not.toBeNull();
    expect(document.querySelector("tr.unsavedChanges")?.classList.contains("findMatch")).toBe(
      false
    );
  });

  it("leaves the error message on the page when typing in Find after a failed load", async () => {
    const { vscodeMock } = await bootWebview();

    receive({ command: "refresh" });
    receive({
      command: "loadBranches",
      requestId: latestRequest(vscodeMock.sentMessages, "loadBranches").requestId,
      branches: ["main", "feature"],
      head: "main",
      hard: false,
      isRepo: true,
      error: null,
      worktrees: [],
      upstreams: {}
    });
    receive({
      command: "loadCommits",
      requestId: latestRequest(vscodeMock.sentMessages, "loadCommits").requestId,
      commits: [],
      head: null,
      moreCommitsAvailable: false,
      hard: false,
      error: {
        message: "fatal: bad object HEAD",
        stderr: "fatal: bad object HEAD",
        exitCode: 128,
        task: "loadCommits"
      }
    });

    expect(document.body.classList.contains("unableToLoad")).toBe(true);
    expect(document.querySelector(".errorReason")?.textContent).toContain("fatal: bad object HEAD");
    expect(document.querySelectorAll("tr.commit")).toHaveLength(0);

    openFind();
    setFindQuery("search");

    expect(document.body.classList.contains("unableToLoad")).toBe(true);
    expect(document.querySelector(".errorReason")?.textContent).toContain("fatal: bad object HEAD");
    expect(document.querySelectorAll("tr.commit")).toHaveLength(0);
  });

  it("marks a matching stash row with both classes and scrolls to it", async () => {
    const { scrollCalls } = await bootWebview({ commits: [stashNode, ...baseCommits] });

    const stashBefore = stashRow("feed1234");
    expect(stashBefore).not.toBeNull();

    openFind();
    setFindQuery("stash@{0}");

    expect(stashRow("feed1234")?.classList.contains("findMatch")).toBe(true);
    expect(stashRow("feed1234")?.classList.contains("findMatchActive")).toBe(true);
    expect(document.getElementById("findMatchCount")?.textContent).toBe("1 of 1");
    expect(scrollCalls).toHaveLength(1);
    expect(scrollCalls[0].element).toBe(stashBefore);
    expect(scrollCalls[0].arg).toEqual({ block: "center" });
    expect(stashRow("feed1234")).toBe(stashBefore);
  });

  it("removes both find classes from commit and stash rows when clearing Find", async () => {
    await bootWebview({ commits: [stashNode, ...baseCommits] });

    const stashBefore = stashRow("feed1234");
    const firstBefore = commitRow("abc12300");
    const secondBefore = commitRow("def45600");

    openFind();
    setFindQuery("search");

    expect(stashBefore?.classList.contains("findMatch")).toBe(true);
    expect(stashBefore?.classList.contains("findMatchActive")).toBe(true);
    expect(firstBefore?.classList.contains("findMatch")).toBe(true);
    expect(secondBefore?.classList.contains("findMatch")).toBe(true);

    clearFind();

    expect(stashRow("feed1234")).toBe(stashBefore);
    expect(commitRow("abc12300")).toBe(firstBefore);
    expect(commitRow("def45600")).toBe(secondBefore);
    expect(document.querySelectorAll(".findMatch")).toHaveLength(0);
    expect(document.querySelectorAll(".findMatchActive")).toHaveLength(0);
    expect(document.getElementById("findControl")?.hidden).toBe(true);
  });

  it("reapplies the same find classes on moved rows after a refresh", async () => {
    const { vscodeMock } = await bootWebview();

    openFind();
    setFindQuery("search");
    stepFindNext();

    expect(commitRow("abc12300")?.dataset.id).toBe("0");
    expect(commitRow("def45600")?.dataset.id).toBe("1");
    expect(commitRow("def45600")?.classList.contains("findMatchActive")).toBe(true);
    expect(document.getElementById("findMatchCount")?.textContent).toBe("2 of 2");

    const newHeadCommit: GitCommitNode = {
      hash: "zzz99900",
      parentHashes: ["abc12300"],
      author: "Dan",
      email: "dan@other.test",
      date: 1_700_000_900,
      message: "Unrelated head commit",
      refs: [{ hash: "zzz99900", name: "main", type: "head" }]
    };

    receive({ command: "refresh" });
    receive({
      command: "loadBranches",
      requestId: latestRequest(vscodeMock.sentMessages, "loadBranches").requestId,
      branches: ["main", "feature"],
      head: "main",
      hard: false,
      isRepo: true,
      error: null,
      worktrees: [],
      upstreams: {}
    });
    receive({
      command: "loadCommits",
      requestId: latestRequest(vscodeMock.sentMessages, "loadCommits").requestId,
      commits: [newHeadCommit, { ...baseCommits[0], refs: [] }, baseCommits[1], baseCommits[2]],
      head: newHeadCommit.hash,
      moreCommitsAvailable: false,
      hard: false,
      error: null
    });

    expect(commitRow("zzz99900")?.dataset.id).toBe("0");
    expect(commitRow("zzz99900")?.classList.contains("findMatch")).toBe(false);
    expect(commitRow("abc12300")?.dataset.id).toBe("1");
    expect(commitRow("abc12300")?.classList.contains("findMatch")).toBe(true);
    expect(commitRow("abc12300")?.classList.contains("findMatchActive")).toBe(false);
    expect(commitRow("def45600")?.dataset.id).toBe("2");
    expect(commitRow("def45600")?.classList.contains("findMatch")).toBe(true);
    expect(commitRow("def45600")?.classList.contains("findMatchActive")).toBe(true);
    expect(document.getElementById("findMatchCount")?.textContent).toBe("2 of 2");
  });

  it("still runs a pending table redraw after typing in Find", async () => {
    const sharedCommits: GitCommitNode[] = [
      {
        ...baseCommits[0],
        refs: [
          { hash: "abc12300", name: "main", type: "head" },
          { hash: "abc12300", name: "feature", type: "head" }
        ]
      },
      baseCommits[1]
    ];
    const { vscodeMock } = await bootWebview({ commits: sharedCommits, branchHead: "main" });

    expect(
      document.querySelector('.gitRef.head[data-name="main"]')?.classList.contains("active")
    ).toBe(true);
    expect(
      document.querySelector('.gitRef.head[data-name="feature"]')?.classList.contains("active")
    ).toBe(false);

    // A branch-head change queues a pending redraw without drawing yet.
    receive({ command: "refresh" });
    receive({
      command: "loadBranches",
      requestId: latestRequest(vscodeMock.sentMessages, "loadBranches").requestId,
      branches: ["main", "feature"],
      head: "feature",
      hard: false,
      isRepo: true,
      error: null,
      worktrees: [],
      upstreams: {}
    });

    const rowBefore = commitRow("abc12300");
    openFind();
    setFindQuery("search");

    // Find marked the rows in place and did not consume pendingTableRender.
    expect(commitRow("abc12300")).toBe(rowBefore);
    expect(rowBefore?.classList.contains("findMatchActive")).toBe(true);
    expect(
      document.querySelector('.gitRef.head[data-name="feature"]')?.classList.contains("active")
    ).toBe(false);

    // An unchanged commit list still triggers the queued redraw because
    // pendingTableRender stayed true.
    receive({
      command: "loadCommits",
      requestId: latestRequest(vscodeMock.sentMessages, "loadCommits").requestId,
      commits: sharedCommits,
      head: "abc12300",
      moreCommitsAvailable: false,
      hard: false,
      error: null
    });

    expect(
      document.querySelector('.gitRef.head[data-name="feature"]')?.classList.contains("active")
    ).toBe(true);
    expect(
      document.querySelector('.gitRef.head[data-name="main"]')?.classList.contains("active")
    ).toBe(false);
    expect(commitRow("abc12300")?.classList.contains("findMatch")).toBe(true);
    expect(commitRow("abc12300")?.classList.contains("findMatchActive")).toBe(true);
  });
});
