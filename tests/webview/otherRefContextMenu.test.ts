// SPDX-License-Identifier: AGPL-3.0-or-later

import { describe, expect, it, vi } from "vitest";

import type { GitCommitNode, GitRepoInfo } from "@/backend/types";
import { DEFAULT_CONTEXT_MENU_ACTIONS_VISIBILITY } from "@/contextMenuVisibility";
import type * as GGL from "@/types";

import { createVscodeMock, receive, setupHtml } from "./setup";

const REPO = "/workspace/other-ref-context-menu";
// As the backends send it: the full ref is `refs/original/backup/main`.
const OTHER_REF = "original/backup/main";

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
  graphColors: ["oklch(65% 0.16 250)"],
  customBranchGlobPatterns: [],
  graphFontSize: 13,
  graphRowHeight: 24,
  graphStyle: "rounded",
  revealHighlightColor: "oklch(90% 0.25 150 / 0.42)",
  includeReflog: false,
  includeOtherRefs: false,
  includeUnreachableCommits: true,
  initialLoadCommits: 300,
  lastActiveRepo: null,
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
  language: "en",
  languages: [{ id: "en", label: "English" }]
};

const repoInfo: GitRepoInfo = {
  isRepo: true,
  head: "main",
  headCommit: "abc123",
  authors: ["Alice"],
  tags: [],
  remotes: [],
  stashes: [],
  stashCount: 0,
  config: {
    userName: { local: null, global: null },
    userEmail: { local: null, global: null }
  }
};

const commits: GitCommitNode[] = [
  {
    hash: "abc123",
    parentHashes: ["def456"],
    author: "Alice",
    email: "alice@example.com",
    date: 1_700_000_000,
    message: "Head commit",
    refs: [{ hash: "abc123", name: "main", type: "head" }]
  },
  {
    hash: "def456",
    parentHashes: [],
    author: "Bob",
    email: "bob@example.com",
    date: 1_699_000_000,
    message: "Backed-up commit",
    refs: [{ hash: "def456", name: OTHER_REF, type: "other" }]
  }
];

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

async function bootWebview(viewState: GGL.GitGraphViewState) {
  vi.resetModules();
  const vscodeMock = createVscodeMock();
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
    requestId: latestRequest(vscodeMock.sentMessages, "loadCommits").requestId,
    commits,
    head: "abc123",
    moreCommitsAvailable: false,
    hard: true,
    error: null
  });
  return vscodeMock;
}

function otherRefBadge(): HTMLElement {
  const badge = document.querySelector<HTMLElement>(".gitRef.other");
  if (badge === null) throw new Error("Missing other ref badge");
  return badge;
}

function openOtherRefContextMenu() {
  otherRefBadge().dispatchEvent(new MouseEvent("contextmenu", { bubbles: true }));
}

function contextMenuItems() {
  return Array.from(document.querySelectorAll("#contextMenu .contextMenuItem")).map(
    (item) => item.textContent ?? ""
  );
}

function clickMenuItem(label: string) {
  const item = Array.from(
    document.querySelectorAll<HTMLElement>("#contextMenu .contextMenuItem")
  ).find((elem) => elem.textContent === label);
  if (item === undefined) throw new Error(`Missing menu item "${label}"`);
  item.click();
}

describe("other ref badge", () => {
  it("is its own badge with the bookmark icon and the full ref name as its title", async () => {
    await bootWebview(defaultViewState);

    const badge = otherRefBadge();
    expect(badge.textContent).toContain(OTHER_REF);
    expect(badge.getAttribute("title")).toBe(`refs/${OTHER_REF}`);
    expect(badge.querySelector("svg.octicon-bookmark")).not.toBeNull();
    expect(badge.classList.contains("head")).toBe(false);
    expect(badge.classList.contains("tag")).toBe(false);
  });

  it("does not check anything out on double-click", async () => {
    const vscodeMock = await bootWebview(defaultViewState);

    const before = vscodeMock.sentMessages.length;
    otherRefBadge().dispatchEvent(new MouseEvent("dblclick", { bubbles: true }));

    expect(vscodeMock.sentMessages).toHaveLength(before);
  });
});

describe("other ref context menu", () => {
  it("offers only create branch, compare and copy name", async () => {
    await bootWebview(defaultViewState);
    openOtherRefContextMenu();

    expect(contextMenuItems()).toEqual([
      "Create Branch…",
      "Compare with HEAD",
      "Compare With…",
      "Copy Ref Name to Clipboard"
    ]);
  });

  it("copies the full ref name", async () => {
    const vscodeMock = await bootWebview(defaultViewState);
    openOtherRefContextMenu();
    clickMenuItem("Copy Ref Name to Clipboard");

    expect(latestRequest(vscodeMock.sentMessages, "copyToClipboard")).toEqual({
      command: "copyToClipboard",
      type: "Ref Name",
      data: `refs/${OTHER_REF}`
    });
  });

  it("creates a branch at the ref's commit", async () => {
    const vscodeMock = await bootWebview(defaultViewState);
    openOtherRefContextMenu();
    clickMenuItem("Create Branch…");

    const input = document.querySelector<HTMLInputElement>('#dialog input[type="text"]');
    if (input === null) throw new Error("Missing branch name input");
    input.value = "recovered";
    input.dispatchEvent(new Event("keyup", { bubbles: true }));
    document.getElementById("dialogAction")?.click();

    const request = latestRequest(vscodeMock.sentMessages, "createBranch");
    expect(request.branchName).toBe("recovered");
    expect(request.commitHash).toBe("def456");
    expect(request.repo).toBe(REPO);
  });

  it("hides every action when the otherRef group is disabled", async () => {
    await bootWebview({
      ...defaultViewState,
      contextMenuActionsVisibility: {
        ...DEFAULT_CONTEXT_MENU_ACTIONS_VISIBILITY,
        otherRef: {
          createBranch: false,
          compareWithHead: false,
          compareWith: false,
          copyName: false
        }
      }
    });
    openOtherRefContextMenu();

    expect(contextMenuItems()).toEqual([]);
    expect(document.querySelectorAll("#contextMenu .contextMenuDivider")).toHaveLength(0);
  });
});
