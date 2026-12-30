// SPDX-License-Identifier: AGPL-3.0-or-later

import { beforeAll, beforeEach, describe, expect, it } from "vitest";

import type { GitCommitDetails, GitCommitNode, GitRepoInfo } from "@/backend/types";
import { DEFAULT_CONTEXT_MENU_ACTIONS_VISIBILITY } from "@/contextMenuVisibility";
import type * as GGL from "@/types";

import { createVscodeMock, receive, setupHtml } from "./setup";

const REPO = "/workspace/commit-selection-checkout";

const viewState: GGL.GitGraphViewState = {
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
  lastActiveRepo: null,
  loadMoreCommits: 75,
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

const repoInfo: GitRepoInfo = {
  isRepo: true,
  head: "release/v3.0",
  headCommit: "bbb2222",
  authors: ["Alice", "Bob"],
  tags: ["v3.0.0"],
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
    userName: { local: null, global: null },
    userEmail: { local: null, global: null }
  }
};

const defaultBranches = [
  "release/v3.0",
  "release/v3.1",
  "remotes/origin/release/v3.0",
  "remotes/origin/release/v3.1",
  "remotes/origin/feature/new-flow"
];

const defaultCommits: GitCommitNode[] = [
  {
    hash: "aaa1111",
    parentHashes: ["bbb2222"],
    author: "Alice",
    email: "alice@example.com",
    date: 1_700_000_300,
    message: "style(login): loading",
    refs: [
      { hash: "aaa1111", name: "release/v3.1", type: "head" },
      { hash: "aaa1111", name: "origin/release/v3.1", type: "remote" }
    ]
  },
  {
    hash: "bbb2222",
    parentHashes: ["ccc3333"],
    author: "Bob",
    email: "bob@example.com",
    date: 1_700_000_200,
    message: "chore(release): 3.0.0",
    refs: [
      { hash: "bbb2222", name: "release/v3.0", type: "head" },
      { hash: "bbb2222", name: "origin/release/v3.0", type: "remote" },
      { hash: "bbb2222", name: "v3.0.0", type: "tag" }
    ]
  },
  {
    hash: "ccc3333",
    parentHashes: [],
    author: "Bob",
    email: "bob@example.com",
    date: 1_700_000_100,
    message: "feat(flow): remote only",
    refs: [{ hash: "ccc3333", name: "origin/feature/new-flow", type: "remote" }]
  }
];

function findRow(hash: string): HTMLTableRowElement | null {
  return document.querySelector<HTMLTableRowElement>(`tr.commit[data-hash="${hash}"]`);
}

function selectedHashes(): string[] {
  return Array.from(document.querySelectorAll<HTMLElement>("tr.commit.commitSelected")).map(
    (row) => row.dataset.hash ?? ""
  );
}

function findRef(selector: string, name: string): HTMLElement | null {
  return (
    Array.from(document.querySelectorAll<HTMLElement>(selector)).find(
      (elem) => elem.dataset.name === name
    ) ?? null
  );
}

function contextMenuItems(): string[] {
  return Array.from(document.querySelectorAll<HTMLElement>("#contextMenu .contextMenuItem")).map(
    (item) => item.textContent ?? ""
  );
}

function clickContextMenuItem(text: string) {
  const item = Array.from(
    document.querySelectorAll<HTMLElement>("#contextMenu .contextMenuItem")
  ).find((candidate) => candidate.textContent === text);
  expect(item).not.toBeUndefined();
  item?.click();
}

function closeContextMenu() {
  document.dispatchEvent(new MouseEvent("click", { bubbles: true }));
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

describe("commit selection and branch checkout (issue #69)", () => {
  let vscodeMock: ReturnType<typeof createVscodeMock>;

  function loadGraphState(
    headBranch = "release/v3.0",
    headHash = "bbb2222",
    branches = defaultBranches,
    commits = defaultCommits
  ) {
    receive({
      command: "loadRepoInfo",
      requestId: null,
      repoInfo: { ...repoInfo, head: headBranch, headCommit: headHash },
      error: null
    } as unknown as GGL.ResponseMessage);
    receive({
      command: "loadBranches",
      requestId: null,
      branches,
      head: headBranch,
      hard: true,
      isRepo: true,
      error: null,
      worktrees: [],
      upstreams: {}
    } as unknown as GGL.ResponseMessage);
    receive({
      command: "loadCommits",
      requestId: null,
      commits,
      head: headHash,
      moreCommitsAvailable: false,
      hard: true,
      error: null
    } as unknown as GGL.ResponseMessage);
  }

  function completeCheckoutRefresh(newHeadBranch: string, newHeadHash: string) {
    receive({ command: "checkoutBranch", status: null });
    receive({
      command: "loadRepoInfo",
      requestId: latestRequest(vscodeMock.sentMessages, "loadRepoInfo").requestId,
      repoInfo: { ...repoInfo, head: newHeadBranch, headCommit: newHeadHash },
      error: null
    });
    receive({
      command: "loadBranches",
      requestId: latestRequest(vscodeMock.sentMessages, "loadBranches").requestId,
      branches: defaultBranches,
      head: newHeadBranch,
      hard: true,
      isRepo: true,
      error: null,
      worktrees: [],
      upstreams: {}
    });
    receive({
      command: "loadCommits",
      requestId: latestRequest(vscodeMock.sentMessages, "loadCommits").requestId,
      commits: defaultCommits,
      head: newHeadHash,
      moreCommitsAvailable: false,
      hard: true,
      error: null
    });
  }

  beforeAll(async () => {
    vscodeMock = createVscodeMock();
    setupHtml(viewState);
    await import("@/webview/main");

    receive({
      command: "loadRepoInfo",
      requestId: latestRequest(vscodeMock.sentMessages, "loadRepoInfo").requestId,
      repoInfo,
      error: null
    });
    receive({
      command: "loadBranches",
      requestId: latestRequest(vscodeMock.sentMessages, "loadBranches").requestId,
      branches: defaultBranches,
      head: "release/v3.0",
      hard: true,
      isRepo: true,
      error: null,
      worktrees: [],
      upstreams: {}
    });
    receive({
      command: "loadCommits",
      requestId: latestRequest(vscodeMock.sentMessages, "loadCommits").requestId,
      commits: defaultCommits,
      head: "bbb2222",
      moreCommitsAvailable: false,
      hard: true,
      error: null
    });
  });

  beforeEach(() => {
    closeContextMenu();
    document.getElementById("dialogDismiss")?.click();
    // Flush commit selection, anchor, and expanded details by loading an empty
    // commit list before reloading the default graph fixture.
    loadGraphState("release/v3.0", "bbb2222", defaultBranches, []);
    loadGraphState("release/v3.0", "bbb2222", defaultBranches, defaultCommits);
    vscodeMock.clearMessages();
  });

  it("does not leave commitSelected after right-clicking a single commit while preserving contextMenuActive and shift-click anchoring", () => {
    const row = findRow("bbb2222");
    expect(row).not.toBeNull();

    row?.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true }));

    expect(document.getElementById("contextMenu")?.classList.contains("active")).toBe(true);
    expect(row?.classList.contains("contextMenuActive")).toBe(true);
    expect(row?.classList.contains("commitSelected")).toBe(false);
    expect(row?.getAttribute("aria-selected")).toBe("false");
    expect(selectedHashes()).toEqual([]);
    expect(contextMenuItems()).toContain("Checkout…");

    closeContextMenu();

    expect(document.getElementById("contextMenu")?.classList.contains("active")).toBe(false);
    expect(row?.classList.contains("contextMenuActive")).toBe(false);
    expect(row?.classList.contains("commitSelected")).toBe(false);
    expect(row?.getAttribute("aria-selected")).toBe("false");
    expect(selectedHashes()).toEqual([]);

    // Shift-click still uses the right-clicked commit as the range anchor.
    findRow("ccc3333")?.dispatchEvent(new MouseEvent("click", { bubbles: true, shiftKey: true }));
    expect(selectedHashes()).toEqual(["bbb2222", "ccc3333"]);
    expect(findRow("bbb2222")?.getAttribute("aria-selected")).toBe("true");
    expect(findRow("ccc3333")?.getAttribute("aria-selected")).toBe("true");
  });

  it("does not leak a right-clicked row into a later Ctrl-click selection", () => {
    findRow("bbb2222")?.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true }));
    closeContextMenu();

    findRow("ccc3333")?.dispatchEvent(new MouseEvent("click", { bubbles: true, ctrlKey: true }));
    expect(selectedHashes()).toEqual(["ccc3333"]);
    expect(findRow("bbb2222")?.classList.contains("commitSelected")).toBe(false);
  });

  it("preserves an explicit single Ctrl-click selection when right-clicking that same row", () => {
    findRow("bbb2222")?.dispatchEvent(new MouseEvent("click", { bubbles: true, ctrlKey: true }));
    expect(selectedHashes()).toEqual(["bbb2222"]);

    findRow("bbb2222")?.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true }));
    expect(contextMenuItems()).not.toContain("Compare Selected Commits");
    closeContextMenu();
    expect(selectedHashes()).toEqual(["bbb2222"]);

    findRow("ccc3333")?.dispatchEvent(new MouseEvent("click", { bubbles: true, ctrlKey: true }));
    expect(selectedHashes()).toEqual(["bbb2222", "ccc3333"]);
  });

  it("preserves explicit multi-selection on right-click inside it and clears it cleanly when right-clicking outside it", () => {
    findRow("aaa1111")?.dispatchEvent(new MouseEvent("click", { bubbles: true, ctrlKey: true }));
    findRow("bbb2222")?.dispatchEvent(new MouseEvent("click", { bubbles: true, ctrlKey: true }));
    expect(selectedHashes()).toEqual(["aaa1111", "bbb2222"]);

    findRow("bbb2222")?.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true }));
    expect(selectedHashes()).toEqual(["aaa1111", "bbb2222"]);
    expect(findRow("aaa1111")?.getAttribute("aria-selected")).toBe("true");
    expect(findRow("bbb2222")?.getAttribute("aria-selected")).toBe("true");
    expect(contextMenuItems()).toContain("Compare Selected Commits");

    closeContextMenu();
    expect(selectedHashes()).toEqual(["aaa1111", "bbb2222"]);

    // Right-clicking outside the multi-selection clears it without selecting the new row.
    findRow("ccc3333")?.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true }));
    expect(findRow("ccc3333")?.classList.contains("contextMenuActive")).toBe(true);
    expect(selectedHashes()).toEqual([]);
    expect(findRow("aaa1111")?.getAttribute("aria-selected")).toBe("false");
    expect(findRow("bbb2222")?.getAttribute("aria-selected")).toBe("false");
    expect(contextMenuItems()).not.toContain("Compare Selected Commits");

    closeContextMenu();
    expect(findRow("ccc3333")?.classList.contains("contextMenuActive")).toBe(false);
    expect(selectedHashes()).toEqual([]);
  });

  it("preserves commitDetailsOpen and aria-selected when right-clicking a commit whose details are open", () => {
    const row = findRow("bbb2222");
    row?.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    const details: GitCommitDetails = {
      hash: "bbb2222",
      parents: ["ccc3333"],
      author: "Bob",
      email: "bob@example.com",
      authorDate: 1_700_000_200,
      committer: "Bob",
      committerEmail: "bob@example.com",
      committerDate: 1_700_000_200,
      body: "Release commit",
      fileChanges: []
    };
    receive({ command: "commitDetails", commitDetails: details, error: null });
    expect(row?.classList.contains("commitDetailsOpen")).toBe(true);
    expect(row?.getAttribute("aria-selected")).toBe("true");

    row?.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true }));
    closeContextMenu();

    expect(row?.classList.contains("commitDetailsOpen")).toBe(true);
    expect(row?.classList.contains("commitSelected")).toBe(false);
    expect(row?.getAttribute("aria-selected")).toBe("true");
  });

  it("clears commitSelected immediately and across post-checkout reload when double-clicking a local branch badge", () => {
    findRow("bbb2222")?.dispatchEvent(new MouseEvent("click", { bubbles: true, ctrlKey: true }));
    expect(selectedHashes()).toEqual(["bbb2222"]);

    const branchBadge = findRef(".gitRef.head", "release/v3.1");
    expect(branchBadge).not.toBeNull();
    branchBadge?.dispatchEvent(new MouseEvent("dblclick", { bubbles: true }));

    expect(latestRequest(vscodeMock.sentMessages, "checkoutBranch")).toEqual({
      command: "checkoutBranch",
      repo: REPO,
      branchName: "release/v3.1",
      remoteBranch: null
    });
    expect(selectedHashes()).toEqual([]);
    expect(findRow("bbb2222")?.getAttribute("aria-selected")).toBe("false");

    completeCheckoutRefresh("release/v3.1", "aaa1111");

    expect(selectedHashes()).toEqual([]);
    expect(findRow("bbb2222")?.classList.contains("commitSelected")).toBe(false);
    expect(findRow("bbb2222")?.getAttribute("aria-selected")).toBe("false");

    // Pre-checkout anchor is also cleared so a later Shift-click does not revive row bbb2222.
    findRow("ccc3333")?.dispatchEvent(new MouseEvent("click", { bubbles: true, shiftKey: true }));
    expect(selectedHashes()).toEqual([]);
  });

  it("clears stale commitSelected when checking out a local branch from the branch context menu", () => {
    findRow("bbb2222")?.dispatchEvent(new MouseEvent("click", { bubbles: true, ctrlKey: true }));
    findRow("ccc3333")?.dispatchEvent(new MouseEvent("click", { bubbles: true, ctrlKey: true }));
    expect(selectedHashes()).toEqual(["bbb2222", "ccc3333"]);

    const branchBadge = findRef(".gitRef.head", "release/v3.1");
    expect(branchBadge).not.toBeNull();
    branchBadge?.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true }));
    clickContextMenuItem("Checkout Branch");

    expect(latestRequest(vscodeMock.sentMessages, "checkoutBranch")).toEqual({
      command: "checkoutBranch",
      repo: REPO,
      branchName: "release/v3.1",
      remoteBranch: null
    });
    expect(selectedHashes()).toEqual([]);

    completeCheckoutRefresh("release/v3.1", "aaa1111");
    expect(selectedHashes()).toEqual([]);
    expect(findRow("bbb2222")?.getAttribute("aria-selected")).toBe("false");
    expect(findRow("ccc3333")?.getAttribute("aria-selected")).toBe("false");
  });

  it("clears stale commitSelected when double-clicking a remote branch badge without a local branch", () => {
    findRow("bbb2222")?.dispatchEvent(new MouseEvent("click", { bubbles: true, ctrlKey: true }));
    expect(selectedHashes()).toEqual(["bbb2222"]);

    const remoteBadge = findRef(".gitRef.remote", "origin/feature/new-flow");
    expect(remoteBadge).not.toBeNull();
    remoteBadge?.dispatchEvent(new MouseEvent("dblclick", { bubbles: true }));

    expect(selectedHashes()).toEqual([]);
    expect(findRow("bbb2222")?.getAttribute("aria-selected")).toBe("false");

    document.getElementById("dialogAction")?.dispatchEvent(new MouseEvent("click"));
    expect(latestRequest(vscodeMock.sentMessages, "checkoutBranch")).toEqual({
      command: "checkoutBranch",
      repo: REPO,
      branchName: "feature/new-flow",
      remoteBranch: "origin/feature/new-flow"
    });

    completeCheckoutRefresh("feature/new-flow", "ccc3333");
    expect(selectedHashes()).toEqual([]);
  });

  it("clears stale commitSelected when checking out a remote branch whose local branch exists via context menu", () => {
    findRow("bbb2222")?.dispatchEvent(new MouseEvent("click", { bubbles: true, ctrlKey: true }));
    expect(selectedHashes()).toEqual(["bbb2222"]);

    const remoteBadge = findRef(".gitRef.remote", "origin/release/v3.1");
    expect(remoteBadge).not.toBeNull();
    remoteBadge?.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true }));
    clickContextMenuItem("Checkout Branch…");

    expect(selectedHashes()).toEqual([]);
    const switchChoice = Array.from(
      document.querySelectorAll<HTMLElement>("#dialog .dialogChoice")
    ).find((choice) => choice.textContent?.includes("Switch to branch"));
    expect(switchChoice).not.toBeUndefined();
    switchChoice?.click();

    expect(latestRequest(vscodeMock.sentMessages, "checkoutBranch")).toEqual({
      command: "checkoutBranch",
      repo: REPO,
      branchName: "release/v3.1",
      remoteBranch: null
    });

    completeCheckoutRefresh("release/v3.1", "aaa1111");
    expect(selectedHashes()).toEqual([]);
  });

  it("leaves explicit commit selection intact when double-clicking a tag badge", () => {
    findRow("aaa1111")?.dispatchEvent(new MouseEvent("click", { bubbles: true, ctrlKey: true }));
    findRow("bbb2222")?.dispatchEvent(new MouseEvent("click", { bubbles: true, ctrlKey: true }));

    const tagBadge = findRef(".gitRef.tag", "v3.0.0");
    expect(tagBadge).not.toBeNull();
    tagBadge?.dispatchEvent(new MouseEvent("dblclick", { bubbles: true }));

    expect(vscodeMock.sentMessages.some((msg) => msg.command === "checkoutBranch")).toBe(false);
    expect(selectedHashes()).toEqual(["aaa1111", "bbb2222"]);
  });
});
