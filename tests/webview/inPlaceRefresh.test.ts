// SPDX-License-Identifier: AGPL-3.0-or-later

import { afterEach, describe, expect, it, vi } from "vitest";

import type {
  GitCommitDetails,
  GitCommitNode,
  GitRepoInfo,
  GitUncommittedChanges,
  GitWorktree
} from "@/backend/types";
import { DEFAULT_CONTEXT_MENU_ACTIONS_VISIBILITY } from "@/contextMenuVisibility";
import { getWebviewLocalizedStrings } from "@/extension/webviewL10n";
import type * as GGL from "@/types";

import { createVscodeMock, receive, setupHtml } from "./setup";

const REPO = "/workspace/in-place-repo";
const STRINGS = getWebviewLocalizedStrings();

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

const defaultRepoInfo: GitRepoInfo = {
  isRepo: true,
  head: "main",
  headCommit: "abc12300",
  authors: ["Alice"],
  tags: ["v1.0.0"],
  remotes: [
    {
      name: "origin",
      fetchUrls: ["https://example.test/repo.git"],
      pushUrls: ["https://example.test/repo.git"]
    }
  ],
  stashes: [
    {
      index: 0,
      ref: "stash@{0}",
      hash: "stash001",
      message: "WIP on main",
      date: 1_700_000_100,
      sourceHash: "abc12300"
    }
  ],
  stashCount: 1,
  config: {
    userName: { local: null, global: null },
    userEmail: { local: null, global: null }
  }
};

const defaultCommits: GitCommitNode[] = [
  {
    hash: "abc12300",
    parentHashes: ["def45600"],
    author: "Alice",
    email: "alice@example.com",
    date: 1_700_000_000,
    message: "Head commit",
    refs: [
      { hash: "abc12300", name: "main", type: "head" },
      { hash: "abc12300", name: "v1.0.0", type: "tag" }
    ]
  },
  {
    hash: "def45600",
    parentHashes: [],
    author: "Alice",
    email: "alice@example.com",
    date: 1_699_000_000,
    message: "Feature commit",
    refs: [{ hash: "def45600", name: "feature", type: "head" }]
  }
];

const uncommittedNode: GitCommitNode = {
  hash: "*",
  parentHashes: ["abc12300"],
  author: "*",
  email: "",
  date: 1_700_000_500,
  message: "Uncommitted changes (2)",
  refs: []
};

const newHeadCommit: GitCommitNode = {
  hash: "fed98700",
  parentHashes: ["abc12300"],
  author: "Bob",
  email: "bob@example.com",
  date: 1_700_000_200,
  message: "New head commit",
  refs: [{ hash: "fed98700", name: "main", type: "head" }]
};

/** A refresh answer after `main` moved onto a new commit above the old head (a pull, a terminal commit). */
function newHeadRefresh() {
  return {
    commits: [
      newHeadCommit,
      {
        ...defaultCommits[0],
        refs: [{ hash: "abc12300", name: "v1.0.0", type: "tag" as const }]
      },
      defaultCommits[1]
    ],
    commitHead: newHeadCommit.hash,
    worktrees: [makeWorktree({ head: newHeadCommit.hash })]
  };
}

const featureDetails: GitCommitDetails = {
  hash: "def45600",
  parents: [],
  author: "Alice",
  email: "alice@example.com",
  authorDate: 1_699_000_000,
  committer: "Alice",
  committerEmail: "alice@example.com",
  committerDate: 1_699_000_000,
  body: "Feature commit body",
  fileChanges: [
    {
      oldFilePath: "src/feature.ts",
      newFilePath: "src/feature.ts",
      type: "M",
      additions: 5,
      deletions: 1
    }
  ]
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

function setWindowScroll(x: number, y: number) {
  Object.defineProperty(window, "scrollX", { value: x, configurable: true });
  Object.defineProperty(window, "scrollY", { value: y, configurable: true });
  Object.defineProperty(window, "pageYOffset", { value: y, configurable: true });
}

interface BootOptions {
  commits?: GitCommitNode[];
  branches?: string[];
  branchHead?: string | null;
  commitHead?: string | null;
  worktrees?: GitWorktree[];
  withRebaseBannerSlot?: boolean;
  showWorktreeChanges?: boolean;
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

async function bootWebview(options: BootOptions = {}) {
  vi.resetModules();
  setWindowScroll(0, 0);
  trackGlobalListeners();
  const scrollToSpy = vi.spyOn(window, "scrollTo").mockImplementation(() => {});
  const vscodeMock = createVscodeMock(null);
  setupHtml({ ...defaultViewState, showWorktreeChanges: options.showWorktreeChanges ?? false });
  if (options.withRebaseBannerSlot) {
    const bannerSlot = document.createElement("div");
    bannerSlot.id = "rebaseBannerSlot";
    document.getElementById("topBar")?.appendChild(bannerSlot);
  }
  await import("@/webview/main");

  const initialCommits = options.commits ?? defaultCommits;
  const initialBranches = options.branches ?? ["main", "feature"];
  const initialBranchHead = options.branchHead === undefined ? "main" : options.branchHead;
  const initialCommitHead = options.commitHead === undefined ? "abc12300" : options.commitHead;
  const initialWorktrees = options.worktrees ?? [makeWorktree()];

  receive({
    command: "loadRepoInfo",
    requestId: latestRequest(vscodeMock.sentMessages, "loadRepoInfo").requestId,
    repoInfo: defaultRepoInfo,
    error: null
  });
  receive({
    command: "loadBranches",
    requestId: latestRequest(vscodeMock.sentMessages, "loadBranches").requestId,
    branches: initialBranches,
    head: initialBranchHead,
    hard: true,
    isRepo: true,
    error: null,
    worktrees: initialWorktrees,
    upstreams: {}
  });
  receive({
    command: "loadCommits",
    requestId: latestRequest(vscodeMock.sentMessages, "loadCommits").requestId,
    commits: initialCommits,
    head: initialCommitHead,
    moreCommitsAvailable: false,
    hard: true,
    error: null
  });

  // Settle initial remoteTags snapshot when tags are visible.
  if (countRequests(vscodeMock.sentMessages, "remoteTags") > 0) {
    const tagReq = latestRequest(vscodeMock.sentMessages, "remoteTags");
    receive({
      command: "remoteTags",
      requestId: tagReq.requestId,
      repo: REPO,
      tags: { "v1.0.0": { hash: "abc12300", remotes: [] } },
      unavailableRemotes: [],
      error: null
    });
  }

  scrollToSpy.mockClear();
  return { vscodeMock, scrollToSpy };
}

function answerRefresh(
  messages: GGL.RequestMessage[],
  options: {
    branches?: string[];
    branchHead?: string | null;
    commits?: GitCommitNode[];
    commitHead?: string | null;
    worktrees?: GitWorktree[];
    repoInfo?: GitRepoInfo;
  } = {}
) {
  const repoInfoReq = latestRequest(messages, "loadRepoInfo");
  receive({
    command: "loadRepoInfo",
    requestId: repoInfoReq.requestId,
    repoInfo: options.repoInfo ?? defaultRepoInfo,
    error: null
  });
  const branchesReq = latestRequest(messages, "loadBranches");
  receive({
    command: "loadBranches",
    requestId: branchesReq.requestId,
    branches: options.branches ?? ["main", "feature"],
    head: options.branchHead === undefined ? "main" : options.branchHead,
    hard: branchesReq.hard,
    isRepo: true,
    error: null,
    worktrees: options.worktrees ?? [makeWorktree()],
    upstreams: {}
  });
  const commitsReq = latestRequest(messages, "loadCommits");
  receive({
    command: "loadCommits",
    requestId: commitsReq.requestId,
    commits: options.commits ?? defaultCommits,
    head: options.commitHead === undefined ? "abc12300" : options.commitHead,
    moreCommitsAvailable: false,
    hard: commitsReq.hard,
    error: null
  });
}

const OTHER_WORKTREE = "/workspace/in-place-other";

function otherWorktree(): GitWorktree {
  return makeWorktree({
    path: OTHER_WORKTREE,
    head: "def45600",
    branch: "feature",
    isMain: false,
    isCurrent: false
  });
}

function answerWorktreeStatus(
  messages: GGL.RequestMessage[],
  statuses: Record<
    string,
    { state: "clean" | "dirty" | "unknown"; count: number; truncated: boolean }
  >,
  repo: string = REPO
) {
  const request = latestRequest(messages, "worktreeStatus");
  receive({ command: "worktreeStatus", requestId: request.requestId, repo, statuses });
}

function dirtyStatus(count: number) {
  return { [OTHER_WORKTREE]: { state: "dirty" as const, count, truncated: false } };
}

async function bootWithWorktreeRow(count = 3) {
  const boot = await bootWebview({
    showWorktreeChanges: true,
    worktrees: [makeWorktree(), otherWorktree()]
  });
  answerWorktreeStatus(boot.vscodeMock.sentMessages, dirtyStatus(count));
  return boot;
}

function statusStripState() {
  return {
    state: document.getElementById("statusStrip")?.dataset.state,
    text: document.getElementById("statusText")?.textContent
  };
}

describe("non-destructive in-place refresh after mutations (issue #81)", () => {
  it("refreshes checkoutBranch in place without wiping the table, preserves expandedCommit and scroll, and skips remoteTags", async () => {
    const { vscodeMock, scrollToSpy } = await bootWebview();

    // Expand an unrelated commit (`def45600`).
    const featureRow = document.querySelector<HTMLElement>('tr.commit[data-hash="def45600"]');
    expect(featureRow).not.toBeNull();
    featureRow?.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    receive({ command: "commitDetails", commitDetails: featureDetails, error: null });
    expect(document.getElementById("commitDetails")).not.toBeNull();

    // User scrolled down before triggering Checkout Branch.
    setWindowScroll(0, 360);
    scrollToSpy.mockClear();

    // Trigger Checkout Branch from the ref badge menu.
    const featureRef = document.querySelector<HTMLElement>('.gitRef.head[data-name="feature"]');
    featureRef?.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true }));
    const checkoutItem = [...document.querySelectorAll<HTMLElement>("#contextMenu li")].find(
      (item) => item.textContent === STRINGS.checkoutBranch
    );
    expect(checkoutItem).toBeDefined();
    checkoutItem?.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    expect(latestRequest(vscodeMock.sentMessages, "checkoutBranch")).toMatchObject({
      repo: REPO,
      branchName: "feature"
    });

    const remoteTagsBefore = countRequests(vscodeMock.sentMessages, "remoteTags");
    const detailsBefore = countRequests(vscodeMock.sentMessages, "commitDetails");

    receive({ command: "checkoutBranch", status: null });

    // Immediately after action success: status strip pulsing, DOM NOT wiped.
    expect(document.getElementById("loadingHeader")).toBeNull();
    expect(document.querySelector("#commitTable table")).not.toBeNull();
    expect(document.getElementById("stashList")).not.toBeNull();
    expect(statusStripState()).toEqual({
      state: "loading",
      text: STRINGS.statusRefreshingGraph
    });
    expect(latestRequest(vscodeMock.sentMessages, "loadBranches").hard).toBe(false);

    // Complete refresh with HEAD now on `feature` (`def45600`).
    answerRefresh(vscodeMock.sentMessages, {
      branchHead: "feature",
      commitHead: "def45600",
      worktrees: [makeWorktree({ branch: "feature", head: "def45600" })]
    });

    expect(document.getElementById("loadingHeader")).toBeNull();
    expect(statusStripState()).toEqual({ state: "ready", text: STRINGS.statusReady });
    expect(
      document.querySelector('.gitRef.head[data-name="feature"]')?.classList.contains("active")
    ).toBe(true);
    expect(
      document.querySelector('.gitRef.head[data-name="main"]')?.classList.contains("active")
    ).toBe(false);
    // HEAD moved with the checkout: the graph marks the newly checked-out commit.
    expect(
      document.querySelector('tr.commit[data-hash="def45600"]')?.getAttribute("aria-current")
    ).toBe("true");
    expect(
      document.querySelector('tr.commit[data-hash="abc12300"]')?.hasAttribute("aria-current")
    ).toBe(false);
    // Unrelated expanded commit stays open without re-requesting commitDetails.
    expect(document.getElementById("commitDetails")?.textContent).toContain("Feature commit body");
    expect(countRequests(vscodeMock.sentMessages, "commitDetails")).toBe(detailsBefore);
    // Scroll position preserved rather than auto-centered onto commitDetails.
    expect(scrollToSpy).toHaveBeenCalledTimes(1);
    expect(scrollToSpy).toHaveBeenCalledWith(0, 360);
    // Local checkout must not re-query remote tags.
    expect(countRequests(vscodeMock.sentMessages, "remoteTags")).toBe(remoteTagsBefore);
  });

  it("draws the commits a successful pullBranch brought in, in place, keeping the open commit and the scroll", async () => {
    const { vscodeMock, scrollToSpy } = await bootWebview();

    const featureRow = document.querySelector<HTMLElement>('tr.commit[data-hash="def45600"]');
    featureRow?.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    receive({ command: "commitDetails", commitDetails: featureDetails, error: null });
    setWindowScroll(0, 120);
    scrollToSpy.mockClear();
    const remoteTagsBefore = countRequests(vscodeMock.sentMessages, "remoteTags");
    const detailsBefore = countRequests(vscodeMock.sentMessages, "commitDetails");

    receive({ command: "pullBranch", status: null });
    expect(document.getElementById("loadingHeader")).toBeNull();
    expect(document.querySelector('tr.commit[data-hash="abc12300"]')).not.toBeNull();

    answerRefresh(vscodeMock.sentMessages, newHeadRefresh());

    expect(document.getElementById("loadingHeader")).toBeNull();
    expect(statusStripState()).toEqual({ state: "ready", text: STRINGS.statusReady });
    expect(
      document.querySelector('tr.commit[data-hash="fed98700"]')?.getAttribute("aria-current")
    ).toBe("true");
    expect(document.querySelectorAll("#commitTable tr.commit")).toHaveLength(3);
    expect(document.getElementById("commitDetails")?.textContent).toContain("Feature commit body");
    expect(countRequests(vscodeMock.sentMessages, "commitDetails")).toBe(detailsBefore);
    expect(scrollToSpy).toHaveBeenCalledTimes(1);
    expect(scrollToSpy).toHaveBeenCalledWith(0, 120);
    // A pull is not a tag or remote action, and no shown tag left the snapshot.
    expect(countRequests(vscodeMock.sentMessages, "remoteTags")).toBe(remoteTagsBefore);
  });

  it("closes a context menu left open while the action ran, as the hard refresh did", async () => {
    const { vscodeMock } = await bootWebview();
    const contextMenu = document.getElementById("contextMenu");

    document
      .querySelector<HTMLElement>('tr.commit[data-hash="def45600"]')
      ?.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true }));
    expect(contextMenu?.classList.contains("active")).toBe(true);

    receive({ command: "pushBranch", status: null });

    expect(contextMenu?.classList.contains("active")).toBe(false);
    expect(document.getElementById("loadingHeader")).toBeNull();
    answerRefresh(vscodeMock.sentMessages);
    expect(statusStripState()).toEqual({ state: "ready", text: STRINGS.statusReady });
  });

  it("re-renders the active branch badge in place when checking out another branch on the same commit", async () => {
    const sharedCommit: GitCommitNode[] = [
      {
        ...defaultCommits[0],
        refs: [
          { hash: "abc12300", name: "main", type: "head" },
          { hash: "abc12300", name: "feature", type: "head" }
        ]
      },
      { ...defaultCommits[1], refs: [] }
    ];
    const { vscodeMock } = await bootWebview({ commits: sharedCommit });
    expect(
      document.querySelector('.gitRef.head[data-name="main"]')?.classList.contains("active")
    ).toBe(true);

    receive({ command: "checkoutBranch", status: null });
    answerRefresh(vscodeMock.sentMessages, {
      commits: sharedCommit,
      branchHead: "feature",
      commitHead: "abc12300",
      worktrees: [makeWorktree({ branch: "feature", head: "abc12300" })]
    });

    expect(
      document.querySelector('.gitRef.head[data-name="feature"]')?.classList.contains("active")
    ).toBe(true);
    expect(
      document.querySelector('.gitRef.head[data-name="main"]')?.classList.contains("active")
    ).toBe(false);
    expect(statusStripState()).toEqual({ state: "ready", text: STRINGS.statusReady });
  });

  it("returns #statusStrip from loading back to ready when pushBranch succeeds with an unchanged commit list", async () => {
    const { vscodeMock } = await bootWebview();
    const tableBefore = document.querySelector("#commitTable table");
    const remoteTagsBefore = countRequests(vscodeMock.sentMessages, "remoteTags");

    receive({ command: "pushBranch", status: null });

    expect(document.getElementById("loadingHeader")).toBeNull();
    expect(statusStripState()).toEqual({
      state: "loading",
      text: STRINGS.statusRefreshingGraph
    });

    // Unchanged branches and commits take the fast path.
    answerRefresh(vscodeMock.sentMessages);

    expect(document.querySelector("#commitTable table")).toBe(tableBefore);
    expect(statusStripState()).toEqual({ state: "ready", text: STRINGS.statusReady });
    expect(countRequests(vscodeMock.sentMessages, "remoteTags")).toBe(remoteTagsBefore);
  });

  it("revalidates remote tags in place on pushTag, addTag, and fetchTags", async () => {
    const { vscodeMock } = await bootWebview();

    // 1. pushTag (commits unchanged): still in place, revalidates remoteTags, restores ready.
    const beforePushTag = countRequests(vscodeMock.sentMessages, "remoteTags");
    receive({ command: "pushTag", status: null });
    expect(document.getElementById("loadingHeader")).toBeNull();
    answerRefresh(vscodeMock.sentMessages);
    expect(statusStripState()).toEqual({ state: "ready", text: STRINGS.statusReady });
    expect(countRequests(vscodeMock.sentMessages, "remoteTags")).toBe(beforePushTag + 1);
    const pushedTagReq = latestRequest(vscodeMock.sentMessages, "remoteTags");
    receive({
      command: "remoteTags",
      requestId: pushedTagReq.requestId,
      repo: REPO,
      tags: { "v1.0.0": { hash: "abc12300", remotes: ["origin"] } },
      unavailableRemotes: [],
      error: null
    });
    expect(document.querySelectorAll(".gitRef.tag.gitRefAlias")).toHaveLength(1);

    // 2. addTag (new tag added to commit): in place + revalidates remoteTags.
    const beforeAddTag = countRequests(vscodeMock.sentMessages, "remoteTags");
    const commitsWithV2: GitCommitNode[] = [
      {
        ...defaultCommits[0],
        refs: [...defaultCommits[0].refs, { hash: "abc12300", name: "v2.0.0", type: "tag" }]
      },
      defaultCommits[1]
    ];
    receive({ command: "addTag", status: null });
    expect(document.getElementById("loadingHeader")).toBeNull();
    answerRefresh(vscodeMock.sentMessages, { commits: commitsWithV2 });
    expect(statusStripState()).toEqual({ state: "ready", text: STRINGS.statusReady });
    expect(countRequests(vscodeMock.sentMessages, "remoteTags")).toBe(beforeAddTag + 1);
    receive({
      command: "remoteTags",
      requestId: latestRequest(vscodeMock.sentMessages, "remoteTags").requestId,
      repo: REPO,
      tags: {
        "v1.0.0": { hash: "abc12300", remotes: ["origin"] },
        "v2.0.0": { hash: "abc12300", remotes: [] }
      },
      unavailableRemotes: [],
      error: null
    });

    // 3. fetchTags (unchanged commits): in place + revalidates remoteTags + restores ready.
    const beforeFetchTags = countRequests(vscodeMock.sentMessages, "remoteTags");
    receive({ command: "fetchTags", status: null });
    expect(document.getElementById("loadingHeader")).toBeNull();
    answerRefresh(vscodeMock.sentMessages, { commits: commitsWithV2 });
    expect(statusStripState()).toEqual({ state: "ready", text: STRINGS.statusReady });
    expect(countRequests(vscodeMock.sentMessages, "remoteTags")).toBe(beforeFetchTags + 1);
  });

  it("refreshes open uncommitted staging details in place after stageFiles even when commit rows are unchanged", async () => {
    const commitsWithUncommitted = [uncommittedNode, ...defaultCommits];
    const { vscodeMock } = await bootWebview({ commits: commitsWithUncommitted });

    const unsavedRow = document.querySelector<HTMLElement>("tr.unsavedChanges");
    unsavedRow?.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    const initialChanges: GitUncommittedChanges = {
      staged: [],
      unstaged: [{ path: "work.txt", oldPath: null, stagedKind: null, unstagedKind: "M" }]
    };
    receive({
      command: "uncommittedDetails",
      requestId: latestRequest(vscodeMock.sentMessages, "uncommittedDetails").requestId,
      worktree: null,
      changes: initialChanges,
      error: null
    });
    expect(document.getElementById("commitDetails")).not.toBeNull();

    const detailsBefore = countRequests(vscodeMock.sentMessages, "uncommittedDetails");
    // Stage via the row button so the action-running dialog is open before the reply arrives.
    const stageBtn = document.querySelector<HTMLElement>(
      '.uncommittedMoveFile[data-filepath="work.txt"]'
    );
    expect(stageBtn).not.toBeNull();
    stageBtn?.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    expect(document.getElementById("dialog")?.classList.contains("active")).toBe(true);
    expect(statusStripState().state).toBe("action");

    receive({ command: "stageFiles", status: null });
    expect(document.getElementById("dialog")?.classList.contains("active")).toBe(false);
    expect(document.getElementById("loadingHeader")).toBeNull();
    expect(statusStripState()).toEqual({
      state: "loading",
      text: STRINGS.statusRefreshingGraph
    });

    answerRefresh(vscodeMock.sentMessages, { commits: commitsWithUncommitted });
    expect(statusStripState()).toEqual({ state: "ready", text: STRINGS.statusReady });
    expect(countRequests(vscodeMock.sentMessages, "uncommittedDetails")).toBe(detailsBefore + 1);

    // The re-queried panel shows the file where the stage put it.
    receive({
      command: "uncommittedDetails",
      requestId: latestRequest(vscodeMock.sentMessages, "uncommittedDetails").requestId,
      worktree: null,
      changes: {
        staged: [{ path: "work.txt", oldPath: null, stagedKind: "M", unstagedKind: null }],
        unstaged: []
      },
      error: null
    });
    expect(
      document.querySelector(
        '.uncommittedPane[data-section="staged"] .uncommittedFile[data-filepath="work.txt"]'
      )
    ).not.toBeNull();
    expect(
      document.querySelector(
        '.uncommittedPane[data-section="unstaged"] .uncommittedFile[data-filepath="work.txt"]'
      )
    ).toBeNull();
  });

  it("re-queries an open working-tree comparison after a mutation without wiping the table or scrolling", async () => {
    const { vscodeMock, scrollToSpy } = await bootWebview();

    // Open Compare with Working Tree on `def45600`.
    const featureRow = document.querySelector<HTMLElement>('tr.commit[data-hash="def45600"]');
    featureRow?.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true }));
    const compareItem = [...document.querySelectorAll<HTMLElement>("#contextMenu li")].find(
      (item) => item.textContent === STRINGS.compareWithWorkingTree
    );
    expect(compareItem).toBeDefined();
    compareItem?.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    receive({ command: "commitComparison", commitDetails: featureDetails, error: null });
    expect(document.getElementById("commitDetails")).not.toBeNull();

    const comparisonsBefore = countRequests(vscodeMock.sentMessages, "commitComparison");
    scrollToSpy.mockClear();

    receive({ command: "resetFileToRevision", status: null });
    expect(document.getElementById("loadingHeader")).toBeNull();
    answerRefresh(vscodeMock.sentMessages);

    expect(countRequests(vscodeMock.sentMessages, "commitComparison")).toBe(comparisonsBefore + 1);
    expect(latestRequest(vscodeMock.sentMessages, "commitComparison")).toMatchObject({
      repo: REPO,
      commitHash: "def45600",
      baseRef: "def45600",
      compareRef: "*"
    });
    receive({ command: "commitComparison", commitDetails: featureDetails, error: null });
    expect(scrollToSpy).not.toHaveBeenCalled();
  });

  it("keeps a refreshed comparison from scrolling when the table is rebuilt again before its reply", async () => {
    const { vscodeMock, scrollToSpy } = await bootWebview();

    const featureRow = document.querySelector<HTMLElement>('tr.commit[data-hash="def45600"]');
    featureRow?.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true }));
    [...document.querySelectorAll<HTMLElement>("#contextMenu li")]
      .find((item) => item.textContent === STRINGS.compareWithWorkingTree)
      ?.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    receive({ command: "commitComparison", commitDetails: featureDetails, error: null });

    receive({ command: "resetFileToRevision", status: null });
    answerRefresh(vscodeMock.sentMessages);
    const comparisonsAfterAction = countRequests(vscodeMock.sentMessages, "commitComparison");
    scrollToSpy.mockClear();

    // A watcher refresh brings a new commit and redraws the table (and the
    // cached comparison) before the re-queried comparison answers.
    receive({ command: "refresh" });
    answerRefresh(vscodeMock.sentMessages, newHeadRefresh());
    expect(document.querySelector('tr.commit[data-hash="fed98700"]')).not.toBeNull();
    expect(countRequests(vscodeMock.sentMessages, "commitComparison")).toBe(comparisonsAfterAction);

    receive({ command: "commitComparison", commitDetails: featureDetails, error: null });
    expect(document.getElementById("commitDetails")?.textContent).toContain("Feature commit body");
    expect(scrollToSpy).not.toHaveBeenCalled();
  });

  it("still scrolls details into view on the reply to the click that opened them, after a rebuild in between", async () => {
    const { vscodeMock, scrollToSpy } = await bootWebview();

    document
      .querySelector<HTMLElement>('tr.commit[data-hash="def45600"]')
      ?.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    const detailsAfterClick = countRequests(vscodeMock.sentMessages, "commitDetails");

    // The table is rebuilt before the details arrive: the restore asks again.
    receive({ command: "refresh" });
    answerRefresh(vscodeMock.sentMessages, newHeadRefresh());
    expect(countRequests(vscodeMock.sentMessages, "commitDetails")).toBe(detailsAfterClick + 1);
    expect(latestRequest(vscodeMock.sentMessages, "commitDetails")).toMatchObject({
      repo: REPO,
      commitHash: "def45600"
    });
    scrollToSpy.mockClear();

    receive({ command: "commitDetails", commitDetails: featureDetails, error: null });
    expect(document.getElementById("commitDetails")?.textContent).toContain("Feature commit body");
    expect(scrollToSpy).toHaveBeenCalled();
  });

  it("keeps the Worktree Created choice dialog open while addWorktree refreshes in place", async () => {
    const { vscodeMock } = await bootWebview();

    // Trigger Create Worktree on `feature`.
    const featureRef = document.querySelector<HTMLElement>('.gitRef.head[data-name="feature"]');
    featureRef?.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true }));
    const createWorktreeItem = [...document.querySelectorAll<HTMLElement>("#contextMenu li")].find(
      (item) => item.textContent?.includes("Create Worktree")
    );
    expect(createWorktreeItem).toBeDefined();
    createWorktreeItem?.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    document.getElementById("dialogAction")?.dispatchEvent(new MouseEvent("click"));

    const remoteTagsBefore = countRequests(vscodeMock.sentMessages, "remoteTags");
    receive({ command: "addWorktree", status: null });

    expect(document.getElementById("loadingHeader")).toBeNull();
    expect(document.getElementById("dialog")?.classList.contains("active")).toBe(true);
    expect(document.querySelectorAll(".dialogChoice").length).toBeGreaterThan(0);

    // Answer the in-place refresh with the newly created worktree.
    answerRefresh(vscodeMock.sentMessages, {
      worktrees: [
        makeWorktree(),
        makeWorktree({
          path: "/workspace/in-place-repo.worktrees/feature",
          head: "def45600",
          branch: "feature",
          isMain: false,
          isCurrent: false
        })
      ]
    });

    // Choice dialog must stay open; status strip returns to ready; no remoteTags revalidation.
    expect(document.getElementById("dialog")?.classList.contains("active")).toBe(true);
    expect(document.querySelectorAll(".dialogChoice").length).toBeGreaterThan(0);
    expect(statusStripState()).toEqual({ state: "ready", text: STRINGS.statusReady });
    expect(countRequests(vscodeMock.sentMessages, "remoteTags")).toBe(remoteTagsBefore);
  });

  it("refreshes rebase banner controls in place without revalidating remote tags", async () => {
    const { vscodeMock } = await bootWebview({ withRebaseBannerSlot: true });
    const opReq = latestRequest(vscodeMock.sentMessages, "operationState");
    receive({
      command: "operationState",
      requestId: opReq.requestId,
      repo: REPO,
      kind: "rebase",
      rebase: {
        backend: "merge",
        stoppedHash: "abc12300",
        subject: "Head commit",
        current: 1,
        total: 2,
        branch: "main",
        onto: "def45600",
        stopReason: "edit"
      },
      conflictFiles: [],
      error: null
    });

    const remoteTagsBefore = countRequests(vscodeMock.sentMessages, "remoteTags");
    document
      .querySelector<HTMLButtonElement>('#rebaseBannerSlot button[data-action="continue"]')
      ?.click();
    receive({ command: "continueRebase", status: null });

    expect(document.getElementById("loadingHeader")).toBeNull();
    expect(statusStripState()).toEqual({
      state: "loading",
      text: STRINGS.statusRefreshingGraph
    });
    expect(latestRequest(vscodeMock.sentMessages, "operationState").requestId).toBeGreaterThan(
      opReq.requestId
    );
    answerRefresh(vscodeMock.sentMessages);
    expect(statusStripState()).toEqual({ state: "ready", text: STRINGS.statusReady });
    expect(countRequests(vscodeMock.sentMessages, "remoteTags")).toBe(remoteTagsBefore);
  });

  it("still performs a hard refresh (loading spinner, collapsed details, remoteTags revalidation) on #refreshBtn click", async () => {
    const { vscodeMock } = await bootWebview();

    const featureRow = document.querySelector<HTMLElement>('tr.commit[data-hash="def45600"]');
    featureRow?.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    receive({ command: "commitDetails", commitDetails: featureDetails, error: null });
    expect(document.getElementById("commitDetails")).not.toBeNull();

    const remoteTagsBefore = countRequests(vscodeMock.sentMessages, "remoteTags");
    document.getElementById("refreshBtn")?.dispatchEvent(new MouseEvent("click"));

    expect(document.getElementById("loadingHeader")).not.toBeNull();
    expect(document.getElementById("commitDetails")).toBeNull();
    expect(latestRequest(vscodeMock.sentMessages, "loadBranches").hard).toBe(true);

    answerRefresh(vscodeMock.sentMessages);
    expect(document.getElementById("commitDetails")).toBeNull();
    expect(statusStripState()).toEqual({ state: "ready", text: STRINGS.statusReady });
    expect(countRequests(vscodeMock.sentMessages, "remoteTags")).toBe(remoteTagsBefore + 1);
  });

  it("falls back to a hard refresh when the commit table is not currently mounted", async () => {
    const { vscodeMock } = await bootWebview();

    // Simulate an error screen replacing the mounted commit table.
    receive({ command: "refresh" });
    const errBranchesReq = latestRequest(vscodeMock.sentMessages, "loadBranches");
    receive({
      command: "loadBranches",
      requestId: errBranchesReq.requestId,
      branches: [],
      head: null,
      hard: false,
      isRepo: false,
      error: { message: "transient failure", stderr: null, exitCode: 128, task: null },
      worktrees: [],
      upstreams: {}
    });
    expect(document.querySelector("#commitTable table")).toBeNull();

    receive({ command: "checkoutBranch", status: null });

    expect(document.getElementById("loadingHeader")).not.toBeNull();
    expect(latestRequest(vscodeMock.sentMessages, "loadBranches").hard).toBe(true);
  });

  it("shows the error dialog and sets #statusStrip to error on a failed action without refreshing", async () => {
    const { vscodeMock } = await bootWebview();
    const loadBranchesBefore = countRequests(vscodeMock.sentMessages, "loadBranches");

    receive({
      command: "checkoutBranch",
      status: "error: Your local changes would be overwritten by checkout."
    });

    expect(statusStripState()).toEqual({
      state: "error",
      text: STRINGS.unableToCheckoutBranch
    });
    expect(document.getElementById("dialog")?.classList.contains("active")).toBe(true);
    expect(document.getElementById("dialog")?.textContent).toContain(
      STRINGS.unableToCheckoutBranch
    );
    expect(document.getElementById("dialog")?.textContent).toContain(
      "Your local changes would be overwritten by checkout."
    );
    expect(document.getElementById("loadingHeader")).toBeNull();
    expect(countRequests(vscodeMock.sentMessages, "loadBranches")).toBe(loadBranchesBefore);
  });
});

describe("worktree change rows on refresh (WT2)", () => {
  it("asks nothing while the setting is off, on boot or on a refresh", async () => {
    const { vscodeMock } = await bootWebview({ worktrees: [makeWorktree(), otherWorktree()] });

    expect(countRequests(vscodeMock.sentMessages, "worktreeStatus")).toBe(0);
    receive({ command: "refresh" });
    answerRefresh(vscodeMock.sentMessages, { worktrees: [makeWorktree(), otherWorktree()] });
    expect(countRequests(vscodeMock.sentMessages, "worktreeStatus")).toBe(0);
    expect(document.querySelector("tr.worktreeChangesRow")).toBeNull();
  });

  it("asks after the graph is drawn and puts the row above its commit", async () => {
    const { vscodeMock } = await bootWebview({
      showWorktreeChanges: true,
      worktrees: [makeWorktree(), otherWorktree()]
    });

    expect(document.querySelector("tr.worktreeChangesRow")).toBeNull();
    expect(latestRequest(vscodeMock.sentMessages, "worktreeStatus")).toMatchObject({
      repo: REPO,
      paths: [OTHER_WORKTREE]
    });
    answerWorktreeStatus(vscodeMock.sentMessages, dirtyStatus(3));

    const row = document.querySelector<HTMLElement>("tr.worktreeChangesRow");
    expect(row?.dataset.worktreePath).toBe(OTHER_WORKTREE);
    expect((row?.nextElementSibling as HTMLElement | null)?.dataset.hash).toBe("def45600");
  });

  it("keeps the active Find match when a row arrives above it", async () => {
    // Three matches and the last one active: the row above it moves it by one.
    const [head, feature] = defaultCommits;
    const oldest: GitCommitNode = { ...feature, hash: "ghi78900", message: "Oldest", refs: [] };
    const { vscodeMock } = await bootWebview({
      commits: [head, { ...feature, parentHashes: [oldest.hash] }, oldest],
      showWorktreeChanges: true,
      worktrees: [makeWorktree(), otherWorktree()]
    });
    const click = (id: string) =>
      document.getElementById(id)?.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    const activeHash = () =>
      document.querySelector<HTMLElement>("tr.commit.findMatchActive")?.dataset.hash;
    click("findBtn");
    const input = document.getElementById("findInput") as HTMLInputElement;
    input.value = "00";
    input.dispatchEvent(new Event("input", { bubbles: true }));
    click("findNextBtn");
    click("findNextBtn");
    expect(activeHash()).toBe("ghi78900");

    answerWorktreeStatus(vscodeMock.sentMessages, dirtyStatus(3));

    expect(document.querySelector("tr.worktreeChangesRow")).not.toBeNull();
    expect(activeHash()).toBe("ghi78900");
  });

  it("draws nothing on a refresh whose answer has the same rows and counts", async () => {
    const { vscodeMock } = await bootWithWorktreeRow();
    const worktreeRowBefore = document.querySelector("tr.worktreeChangesRow");
    const commitRowBefore = document.querySelector('tr.commit[data-hash="abc12300"]');

    receive({ command: "refresh" });
    answerRefresh(vscodeMock.sentMessages, { worktrees: [makeWorktree(), otherWorktree()] });
    answerWorktreeStatus(vscodeMock.sentMessages, dirtyStatus(3));

    expect(document.querySelector("tr.worktreeChangesRow")).toBe(worktreeRowBefore);
    expect(document.querySelector('tr.commit[data-hash="abc12300"]')).toBe(commitRowBefore);
  });

  it("rewrites only the count text when the same row's count changes, then removes a clean row", async () => {
    const { vscodeMock } = await bootWithWorktreeRow();
    const worktreeRowBefore = document.querySelector("tr.worktreeChangesRow");
    const commitRowBefore = document.querySelector('tr.commit[data-hash="abc12300"]');

    receive({ command: "refresh" });
    answerRefresh(vscodeMock.sentMessages, { worktrees: [makeWorktree(), otherWorktree()] });
    answerWorktreeStatus(vscodeMock.sentMessages, dirtyStatus(7));

    expect(document.querySelector("tr.worktreeChangesRow")).toBe(worktreeRowBefore);
    expect(document.querySelector('tr.commit[data-hash="abc12300"]')).toBe(commitRowBefore);
    expect(
      document.querySelector("tr.worktreeChangesRow .worktreeChangesMessage")?.textContent
    ).toBe(STRINGS.uncommittedChanges.replace("{0}", "7"));

    receive({ command: "refresh" });
    answerRefresh(vscodeMock.sentMessages, { worktrees: [makeWorktree(), otherWorktree()] });
    answerWorktreeStatus(vscodeMock.sentMessages, {
      [OTHER_WORKTREE]: { state: "clean", count: 0, truncated: false }
    });
    expect(document.querySelector("tr.worktreeChangesRow")).toBeNull();
  });

  it("drops an answer for another repository and a stale answer", async () => {
    const { vscodeMock } = await bootWebview({
      showWorktreeChanges: true,
      worktrees: [makeWorktree(), otherWorktree()]
    });
    const first = latestRequest(vscodeMock.sentMessages, "worktreeStatus");

    receive({
      command: "worktreeStatus",
      requestId: first.requestId,
      repo: "/workspace/elsewhere",
      statuses: dirtyStatus(3)
    });
    expect(document.querySelector("tr.worktreeChangesRow")).toBeNull();

    receive({
      command: "worktreeStatus",
      requestId: first.requestId,
      repo: REPO,
      statuses: dirtyStatus(3)
    });
    expect(document.querySelector("tr.worktreeChangesRow")).not.toBeNull();

    receive({ command: "refresh" });
    answerRefresh(vscodeMock.sentMessages, { worktrees: [makeWorktree(), otherWorktree()] });
    receive({
      command: "worktreeStatus",
      requestId: first.requestId,
      repo: REPO,
      statuses: dirtyStatus(9)
    });
    expect(
      document.querySelector("tr.worktreeChangesRow .worktreeChangesMessage")?.textContent
    ).toBe(STRINGS.uncommittedChanges.replace("{0}", "3"));
  });

  it("asks at once when the setting is turned on and removes the rows when it is turned off", async () => {
    const { vscodeMock } = await bootWebview({ worktrees: [makeWorktree(), otherWorktree()] });
    const setting = (value: boolean): GGL.ExtensionSetting => ({
      key: "git-graph-libre.repository.showWorktreeChanges",
      configKey: "repository.showWorktreeChanges",
      title: "repository.showWorktreeChanges",
      description: "",
      type: "boolean",
      value,
      defaultValue: false,
      scope: "default"
    });

    receive({
      command: "updateExtensionSetting",
      key: "git-graph-libre.repository.showWorktreeChanges",
      status: null,
      settings: [setting(true)]
    });
    expect(countRequests(vscodeMock.sentMessages, "worktreeStatus")).toBe(1);
    answerWorktreeStatus(vscodeMock.sentMessages, dirtyStatus(2));
    expect(document.querySelector("tr.worktreeChangesRow")).not.toBeNull();

    receive({
      command: "updateExtensionSetting",
      key: "git-graph-libre.repository.showWorktreeChanges",
      status: null,
      settings: [setting(false)]
    });
    expect(document.querySelector("tr.worktreeChangesRow")).toBeNull();
  });

  it("keeps one status read at a time and queues exactly one more", async () => {
    const { vscodeMock } = await bootWebview({
      showWorktreeChanges: true,
      worktrees: [makeWorktree(), otherWorktree()]
    });

    // The boot read is still out; two more asks must not add a second read.
    receive({ command: "refreshWorktreeChanges" });
    receive({ command: "refreshWorktreeChanges" });
    expect(countRequests(vscodeMock.sentMessages, "worktreeStatus")).toBe(1);

    answerWorktreeStatus(vscodeMock.sentMessages, dirtyStatus(3));
    expect(countRequests(vscodeMock.sentMessages, "worktreeStatus")).toBe(2);

    answerWorktreeStatus(vscodeMock.sentMessages, dirtyStatus(3));
    expect(countRequests(vscodeMock.sentMessages, "worktreeStatus")).toBe(2);
  });

  it("re-reads only the statuses on a focus refresh, without loading the graph", async () => {
    const { vscodeMock } = await bootWithWorktreeRow();
    const commitsBefore = countRequests(vscodeMock.sentMessages, "loadCommits");
    const branchesBefore = countRequests(vscodeMock.sentMessages, "loadBranches");
    const statusBefore = countRequests(vscodeMock.sentMessages, "worktreeStatus");

    receive({ command: "refreshWorktreeChanges" });

    expect(countRequests(vscodeMock.sentMessages, "worktreeStatus")).toBe(statusBefore + 1);
    expect(countRequests(vscodeMock.sentMessages, "loadCommits")).toBe(commitsBefore);
    expect(countRequests(vscodeMock.sentMessages, "loadBranches")).toBe(branchesBefore);
  });

  it("keeps the view still when a row appears above the visible part", async () => {
    const { vscodeMock } = await bootWebview({
      showWorktreeChanges: true,
      worktrees: [makeWorktree(), otherWorktree()]
    });
    answerWorktreeStatus(vscodeMock.sentMessages, {
      [OTHER_WORKTREE]: { state: "clean", count: 0, truncated: false }
    });

    const scrollBySpy = vi.spyOn(window, "scrollBy").mockImplementation(() => {});
    const originalRect = HTMLElement.prototype.getBoundingClientRect;
    HTMLElement.prototype.getBoundingClientRect = function (this: HTMLElement) {
      const id = Number(this.dataset?.id ?? 0);
      const top = id * 24 - window.scrollY;
      return {
        x: 0,
        y: top,
        top,
        bottom: top + 24,
        left: 0,
        right: 0,
        width: 0,
        height: 24,
        toJSON: () => ({})
      } as DOMRect;
    };
    try {
      setWindowScroll(0, 24);
      receive({ command: "refresh" });
      answerRefresh(vscodeMock.sentMessages, { worktrees: [makeWorktree(), otherWorktree()] });
      answerWorktreeStatus(vscodeMock.sentMessages, dirtyStatus(3));
    } finally {
      HTMLElement.prototype.getBoundingClientRect = originalRect;
    }

    expect(document.querySelector("tr.worktreeChangesRow")).not.toBeNull();
    expect(scrollBySpy).toHaveBeenCalledWith(0, 24);
  });
});
