// SPDX-License-Identifier: AGPL-3.0-or-later

import { describe, expect, it, vi } from "vitest";

import type { GitCommitNode, GitRepoInfo } from "@/backend/types";
import { DEFAULT_CONTEXT_MENU_ACTIONS_VISIBILITY } from "@/contextMenuVisibility";
import type * as GGL from "@/types";

import { createVscodeMock, receive, setupHtml } from "./setup";

const REPO = "/workspace/remote-branch-context-menu";
const REMOTE_REF = "origin/feature/menu";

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
  includeUnreachableCommits: false,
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

// The remote ref deliberately sits on a different commit from `main`, so it is
// rendered as a standalone `.gitRef.remote` rather than being folded into the
// checked-out branch's grouped badge.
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
    message: "Remote commit",
    refs: [{ hash: "def456", name: REMOTE_REF, type: "remote" }]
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

async function bootWebview(
  viewState: GGL.GitGraphViewState,
  info: GitRepoInfo = repoInfo,
  list: GitCommitNode[] = commits
) {
  vi.resetModules();
  const vscodeMock = createVscodeMock();
  setupHtml(viewState);
  await import("@/webview/main");

  receive({
    command: "loadRepoInfo",
    requestId: latestRequest(vscodeMock.sentMessages, "loadRepoInfo").requestId,
    repoInfo: info,
    error: null
  });
  receive({
    command: "loadBranches",
    requestId: latestRequest(vscodeMock.sentMessages, "loadBranches").requestId,
    branches: ["main", "feature/menu", `remotes/${REMOTE_REF}`],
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
    commits: list,
    head: "abc123",
    moreCommitsAvailable: false,
    hard: true,
    error: null
  });
  return vscodeMock;
}

function withRemoteBranchVisibility(
  overrides: Partial<GGL.ContextMenuActionsVisibility["remoteBranch"]>
): GGL.GitGraphViewState {
  return {
    ...defaultViewState,
    contextMenuActionsVisibility: {
      ...DEFAULT_CONTEXT_MENU_ACTIONS_VISIBILITY,
      remoteBranch: { ...DEFAULT_CONTEXT_MENU_ACTIONS_VISIBILITY.remoteBranch, ...overrides }
    }
  };
}

function openRemoteRefContextMenu() {
  const remoteRef = Array.from(document.querySelectorAll<HTMLElement>(".gitRef.remote")).find(
    (elem) => elem.textContent?.includes(REMOTE_REF)
  );
  expect(remoteRef).not.toBeUndefined();
  remoteRef?.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true }));
}

function contextMenuItems() {
  return Array.from(document.querySelectorAll("#contextMenu .contextMenuItem")).map(
    (item) => item.textContent ?? ""
  );
}

describe("remote branch context menu visibility", () => {
  it("offers Merge alongside the other remote branch actions by default", async () => {
    await bootWebview(defaultViewState);
    openRemoteRefContextMenu();

    expect(contextMenuItems()).toEqual([
      "Checkout Branch…",
      "Delete Remote Branch…",
      "Merge into current branch…",
      "Fetch into local branch…",
      "Pull Branch…",
      "Create Archive",
      "Create Worktree…",
      "Compare with HEAD",
      "Compare With…",
      "Copy Branch Name to Clipboard"
    ]);
  });

  // `isContextMenuActionVisible` treats an unknown action key as visible, so an
  // action that reads the wrong key still shows up under the defaults. Only
  // switching the key off proves `remoteBranch.merge` is the key actually read.
  it("hides only Merge when remoteBranch.merge is disabled", async () => {
    await bootWebview(withRemoteBranchVisibility({ merge: false }));
    openRemoteRefContextMenu();

    const items = contextMenuItems();
    expect(items).not.toContain("Merge into current branch…");
    expect(items).toContain("Delete Remote Branch…");
    expect(items).toContain("Fetch into local branch…");
    expect(items).toContain("Pull Branch…");
  });

  it("hides all disabled remote branch actions", async () => {
    await bootWebview(
      withRemoteBranchVisibility(
        Object.fromEntries(
          Object.keys(DEFAULT_CONTEXT_MENU_ACTIONS_VISIBILITY.remoteBranch).map((key) => [
            key,
            false
          ])
        ) as GGL.ContextMenuActionsVisibility["remoteBranch"]
      )
    );
    openRemoteRefContextMenu();

    expect(contextMenuItems()).toEqual([]);
    expect(document.querySelectorAll("#contextMenu .contextMenuDivider")).toHaveLength(0);
  });
});

/** Renders one remote-tracking badge and opens its menu. */
async function openTrackingRefMenu(refName: string, remoteName: string) {
  const vscodeMock = await bootWebview(
    defaultViewState,
    { ...repoInfo, remotes: [{ name: remoteName, fetchUrls: [], pushUrls: [] }] },
    [commits[0], { ...commits[1], refs: [{ ...commits[1].refs[0], name: refName }] }]
  );
  const badge = document.querySelector<HTMLElement>(`.gitRef.remote[data-name="${refName}"]`);
  expect(badge).not.toBeNull();
  badge?.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true }));
  return vscodeMock;
}

function clickItem(title: string) {
  Array.from(document.querySelectorAll<HTMLElement>("#contextMenu .contextMenuItem"))
    .find((item) => item.textContent === title)
    ?.click();
}

describe("remote-tracking ref of no configured remote (issue #175)", () => {
  it("offers a local delete and no action that contacts a server", async () => {
    await openTrackingRefMenu("pr/172", "origin");

    expect(contextMenuItems()).toEqual([
      "Checkout Branch…",
      "Delete Remote-Tracking Branch…",
      "Merge into current branch…",
      "Create Archive",
      "Create Worktree…",
      "Compare with HEAD",
      "Compare With…",
      "Copy Branch Name to Clipboard"
    ]);
  });

  it("says nothing on a server is touched and asks only for the local delete", async () => {
    const vscodeMock = await openTrackingRefMenu("pr/172", "origin");
    clickItem("Delete Remote-Tracking Branch…");

    expect(document.getElementById("dialog")?.textContent).toContain(
      "nothing on a server is touched"
    );
    document.getElementById("dialogAction")?.click();
    expect(vscodeMock.sentMessages.at(-1)).toEqual({
      command: "deleteRemoteTrackingBranch",
      repo: REPO,
      refName: "pr/172"
    });
  });

  it("says that commits only this ref holds can be lost", async () => {
    await openTrackingRefMenu("pr/172", "origin");
    clickItem("Delete Remote-Tracking Branch…");

    expect(document.getElementById("dialog")?.textContent).toContain(
      "Commits held only by this ref become unreachable, and Git can remove them later."
    );
  });

  it("warns that git svn fetch may not bring it back, in a Subversion repository only", async () => {
    const warning = "git svn fetch may not bring this branch back";
    const openDelete = async (tracked: boolean) => {
      await openTrackingRefMenu("origin/feature", "upstream");
      receive({ command: "subversionTrace", repo: REPO, tracked });
      clickItem("Delete Remote-Tracking Branch…");
      return document.getElementById("dialog")?.textContent ?? "";
    };
    expect(await openDelete(true)).toContain(warning);
    expect(await openDelete(false)).not.toContain(warning);
  });

  it("keeps the server delete for a remote whose name has a slash", async () => {
    const vscodeMock = await openTrackingRefMenu("team/upstream/feature/x", "team/upstream");
    expect(contextMenuItems()).not.toContain("Delete Remote-Tracking Branch…");
    clickItem("Delete Remote Branch…");
    document.getElementById("dialogAction")?.click();

    expect(vscodeMock.sentMessages.at(-1)).toEqual({
      command: "deleteRemoteBranch",
      repo: REPO,
      remote: "team/upstream",
      branchName: "feature/x"
    });
  });
});
