// SPDX-License-Identifier: AGPL-3.0-or-later

import { afterEach, describe, expect, it, vi } from "vitest";
import type { GitCommitNode, GitQueryError, GitRepoInfo, GitWorktree } from "@/backend/types";
import { DEFAULT_CONTEXT_MENU_ACTIONS_VISIBILITY } from "@/contextMenuVisibility";
import type * as GGL from "@/types";

import { createVscodeMock, receive, setupHtml } from "./setup";

const REPO = "/workspace/worktree-head-menu-repo";
const HEAD = "a".repeat(40);
const DETACHED = "b".repeat(40);
const DETACHED_PATH = `${REPO}.worktrees/forge-regis`;
const STALE_PATH = `${REPO}.worktrees/stale-detached`;

function worktree(overrides: Partial<GitWorktree>): GitWorktree {
  return {
    path: REPO,
    head: HEAD,
    branch: "main",
    detached: false,
    bare: false,
    isMain: false,
    isCurrent: false,
    locked: null,
    prunable: null,
    ...overrides
  };
}

function makeViewState(): GGL.GitGraphViewState {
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
}

const repoInfo: GitRepoInfo = {
  isRepo: true,
  head: "main",
  headCommit: HEAD,
  authors: [],
  tags: ["v1.0.0"],
  remotes: [],
  stashes: [],
  stashCount: 0,
  config: {
    userName: { local: null, global: null },
    userEmail: { local: null, global: null }
  }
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

function commitNode(
  hash: string,
  parentHashes: string[],
  message: string,
  refs: GitCommitNode["refs"] = []
): GitCommitNode {
  return {
    hash,
    parentHashes,
    author: "Ada",
    email: "ada@example.com",
    date: 1_700_000_000,
    message,
    refs
  };
}

async function bootWebview(
  worktrees: GitWorktree[],
  commits: GitCommitNode[] = [
    commitNode(DETACHED, [HEAD], "detached work"),
    commitNode(HEAD, [], "base", [{ hash: HEAD, name: "main", type: "head" }])
  ]
) {
  vi.resetModules();
  vi.spyOn(window, "scrollTo").mockImplementation(() => {});
  const vscodeMock = createVscodeMock();
  setupHtml(makeViewState());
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
    worktrees,
    upstreams: { main: null }
  });
  receive({
    command: "loadCommits",
    requestId: latestRequest(vscodeMock.sentMessages, "loadCommits").requestId,
    commits,
    head: HEAD,
    moreCommitsAvailable: false,
    hard: true,
    error: null
  });
  return vscodeMock;
}

function findPill(worktreePath = DETACHED_PATH) {
  const pill = Array.from(document.querySelectorAll<HTMLElement>(".worktreeHeadRef")).find(
    (elem) => elem.dataset.worktreePath === worktreePath
  );
  expect(pill).not.toBeUndefined();
  return pill as HTMLElement;
}

function openPillContextMenu(worktreePath = DETACHED_PATH) {
  const pill = findPill(worktreePath);
  const event = new MouseEvent("contextmenu", { bubbles: true, cancelable: true });
  pill.dispatchEvent(event);
  return { pill, event };
}

function contextMenuLayout() {
  return Array.from(
    document.querySelectorAll<HTMLElement>("#contextMenu li:not(.contextMenuHeader)")
  ).map((item) => (item.classList.contains("contextMenuDivider") ? "—" : (item.textContent ?? "")));
}

function contextMenuHeader() {
  return document.querySelector("#contextMenu .contextMenuHeader")?.textContent ?? null;
}

function clickContextMenuItem(text: string) {
  const item = Array.from(document.querySelectorAll<HTMLElement>("#contextMenu .contextMenuItem"))
    .filter((elem) => elem.textContent === text)
    .at(0);
  expect(item).not.toBeUndefined();
  item?.dispatchEvent(new MouseEvent("click", { bubbles: true }));
}

function dialogText() {
  return document.querySelector("#dialog")?.textContent ?? "";
}

function submitDialog() {
  document.getElementById("dialogAction")?.dispatchEvent(new MouseEvent("click"));
}

function answerChanges(
  vscodeMock: { sentMessages: GGL.RequestMessage[] },
  files: string[],
  extra: { truncated?: boolean; error?: GitQueryError | null } = {}
) {
  const request = latestRequest(vscodeMock.sentMessages, "worktreeChanges");
  receive({
    command: "worktreeChanges",
    requestId: request.requestId,
    path: request.path,
    files,
    truncated: extra.truncated ?? false,
    error: extra.error ?? null
  });
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe("detached worktree pill (.worktreeHeadRef) context menu", () => {
  it("opens the worktree menu instead of the commit menu and never starts branch checkout", async () => {
    const vscodeMock = await bootWebview([
      worktree({ path: REPO, branch: "main", isMain: true, isCurrent: true }),
      worktree({ path: DETACHED_PATH, branch: null, detached: true, head: DETACHED })
    ]);

    const { pill, event } = openPillContextMenu();
    expect(event.defaultPrevented).toBe(true);
    expect(pill.classList.contains("gitRef")).toBe(false);
    expect(contextMenuHeader()).toBe("HEAD of worktree forge-regis");
    expect(contextMenuLayout()).toEqual([
      "Open Worktree…",
      "Lock Worktree…",
      "Move Worktree…",
      "Remove Worktree…"
    ]);
    expect(contextMenuLayout()).not.toContain("Add Tag…");
    expect(contextMenuLayout()).not.toContain("Create Branch…");
    expect(contextMenuLayout()).not.toContain("Drop Commit…");

    pill.dispatchEvent(new MouseEvent("dblclick", { bubbles: true }));
    expect(vscodeMock.sentMessages.some((msg) => msg.command === "checkoutBranch")).toBe(false);
  });

  it("adds divider and Prune Stale Worktrees… when unlocked stale entries exist", async () => {
    await bootWebview([
      worktree({ path: REPO, branch: "main", isMain: true, isCurrent: true }),
      worktree({ path: DETACHED_PATH, branch: null, detached: true, head: DETACHED }),
      worktree({
        path: STALE_PATH,
        branch: null,
        detached: true,
        head: DETACHED,
        prunable: { reason: "gitdir file points to non-existent location" }
      })
    ]);

    openPillContextMenu();
    expect(contextMenuLayout()).toEqual([
      "Open Worktree…",
      "Lock Worktree…",
      "Move Worktree…",
      "Remove Worktree…",
      "—",
      "Prune Stale Worktrees…"
    ]);
  });

  it("opens the detached worktree via Open Worktree… dialog", async () => {
    const vscodeMock = await bootWebview([
      worktree({ path: REPO, branch: "main", isMain: true, isCurrent: true }),
      worktree({ path: DETACHED_PATH, branch: null, detached: true, head: DETACHED })
    ]);

    openPillContextMenu();
    clickContextMenuItem("Open Worktree…");
    expect(dialogText()).toContain(DETACHED_PATH);
    expect(document.getElementById("dialogAction")?.textContent).toBe("Open in New Window");

    submitDialog();
    expect(latestRequest(vscodeMock.sentMessages, "openWorktree")).toEqual({
      command: "openWorktree",
      repo: REPO,
      path: DETACHED_PATH,
      newWindow: true
    });
  });

  it("removes a clean detached worktree through confirmation -> worktreeChanges -> removeWorktree", async () => {
    const vscodeMock = await bootWebview([
      worktree({ path: REPO, branch: "main", isMain: true, isCurrent: true }),
      worktree({ path: DETACHED_PATH, branch: null, detached: true, head: DETACHED })
    ]);

    openPillContextMenu();
    clickContextMenuItem("Remove Worktree…");

    expect(dialogText()).toContain(DETACHED_PATH);
    expect(document.getElementById("dialogAction")?.textContent).toBe("Remove");
    expect(vscodeMock.sentMessages.some((msg) => msg.command === "worktreeChanges")).toBe(false);
    expect(vscodeMock.sentMessages.some((msg) => msg.command === "removeWorktree")).toBe(false);

    submitDialog();
    expect(latestRequest(vscodeMock.sentMessages, "worktreeChanges")).toMatchObject({
      repo: REPO,
      path: DETACHED_PATH
    });
    expect(vscodeMock.sentMessages.some((msg) => msg.command === "removeWorktree")).toBe(false);

    answerChanges(vscodeMock, []);
    expect(latestRequest(vscodeMock.sentMessages, "removeWorktree")).toEqual({
      command: "removeWorktree",
      repo: REPO,
      path: DETACHED_PATH,
      force: false,
      unlock: false
    });
  });

  it("requires second confirmation for --force and unlocks locked detached worktrees", async () => {
    const vscodeMock = await bootWebview([
      worktree({ path: REPO, branch: "main", isMain: true, isCurrent: true }),
      worktree({
        path: DETACHED_PATH,
        branch: null,
        detached: true,
        head: DETACHED,
        locked: { reason: "agent busy" }
      })
    ]);

    openPillContextMenu();
    expect(contextMenuLayout()).toEqual([
      "Open Worktree…",
      "Unlock Worktree",
      "Move Worktree…",
      "Remove Worktree…"
    ]);

    clickContextMenuItem("Remove Worktree…");
    expect(dialogText()).toContain("agent busy");
    submitDialog();
    answerChanges(vscodeMock, ["wip.ts"]);

    expect(vscodeMock.sentMessages.some((msg) => msg.command === "removeWorktree")).toBe(false);
    expect(dialogText()).toContain("wip.ts");
    submitDialog();

    expect(latestRequest(vscodeMock.sentMessages, "removeWorktree")).toEqual({
      command: "removeWorktree",
      repo: REPO,
      path: DETACHED_PATH,
      force: true,
      unlock: true
    });
  });

  it("never offers Lock, Move, or Remove Worktree… for a detached main worktree", async () => {
    await bootWebview([
      worktree({ path: DETACHED_PATH, branch: "main", isMain: false, isCurrent: true }),
      worktree({ path: REPO, branch: null, detached: true, head: DETACHED, isMain: true })
    ]);

    openPillContextMenu(REPO);
    expect(contextMenuLayout()).toEqual(["Open Worktree…"]);
  });

  it("offers Remove Stale Worktree Entry, Repair Worktree…, and Prune for a stale pill", async () => {
    const vscodeMock = await bootWebview([
      worktree({ path: REPO, branch: "main", isMain: true, isCurrent: true }),
      worktree({
        path: STALE_PATH,
        branch: null,
        detached: true,
        head: DETACHED,
        prunable: { reason: "gitdir file points to non-existent location" }
      })
    ]);

    openPillContextMenu(STALE_PATH);
    expect(contextMenuHeader()).toBe("HEAD of worktree stale-detached");
    expect(contextMenuLayout()).toEqual([
      "Remove Stale Worktree Entry",
      "Repair Worktree…",
      "—",
      "Prune Stale Worktrees…"
    ]);

    clickContextMenuItem("Repair Worktree…");
    expect(latestRequest(vscodeMock.sentMessages, "repairWorktree")).toEqual({
      command: "repairWorktree",
      repo: REPO,
      path: STALE_PATH,
      newPath: null
    });

    openPillContextMenu(STALE_PATH);
    clickContextMenuItem("Remove Stale Worktree Entry");
    expect(vscodeMock.sentMessages.some((msg) => msg.command === "worktreeChanges")).toBe(false);
    expect(latestRequest(vscodeMock.sentMessages, "removeWorktree")).toEqual({
      command: "removeWorktree",
      repo: REPO,
      path: STALE_PATH,
      force: false,
      unlock: false
    });
  });

  it("omits Prune Stale Worktrees… when the only stale detached pill is locked", async () => {
    await bootWebview([
      worktree({ path: REPO, branch: "main", isMain: true, isCurrent: true }),
      worktree({
        path: STALE_PATH,
        branch: null,
        detached: true,
        head: DETACHED,
        locked: { reason: "keep" },
        prunable: { reason: "gitdir file points to non-existent location" }
      })
    ]);

    openPillContextMenu(STALE_PATH);
    expect(contextMenuLayout()).toEqual(["Remove Stale Worktree Entry", "Repair Worktree…"]);
  });

  it("keeps the pill context menu working after remoteTags patches a tagged commit row", async () => {
    const vscodeMock = await bootWebview(
      [
        worktree({ path: REPO, branch: "main", isMain: true, isCurrent: true }),
        worktree({ path: DETACHED_PATH, branch: null, detached: true, head: DETACHED })
      ],
      [
        commitNode(DETACHED, [HEAD], "tagged detached", [
          { hash: DETACHED, name: "v1.0.0", type: "tag" }
        ]),
        commitNode(HEAD, [], "base", [{ hash: HEAD, name: "main", type: "head" }])
      ]
    );

    const remoteTagsRequest = latestRequest(vscodeMock.sentMessages, "remoteTags");
    receive({
      ...remoteTagsRequest,
      tags: { "v1.0.0": { hash: DETACHED, remotes: [] } },
      unavailableRemotes: [],
      error: null
    });

    openPillContextMenu();
    expect(contextMenuHeader()).toBe("HEAD of worktree forge-regis");
    expect(contextMenuLayout()).toContain("Remove Worktree…");
  });
});
