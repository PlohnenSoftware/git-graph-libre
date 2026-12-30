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

/** `refName` comes as the backends send it, without `refs/`. */
async function bootWebview(viewState: GGL.GitGraphViewState, refName = OTHER_REF) {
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
    commits: [commits[0], { ...commits[1], refs: [{ ...commits[1].refs[0], name: refName }] }],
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

function dialogText() {
  return document.getElementById("dialog")?.textContent ?? "";
}

function clickMenuItem(label: string) {
  const item = Array.from(
    document.querySelectorAll<HTMLElement>("#contextMenu .contextMenuItem")
  ).find((elem) => elem.textContent === label);
  if (item === undefined) throw new Error(`Missing menu item "${label}"`);
  item.click();
}

// A ref below `refs/remotes/` that no remote owns is one like any other (issue #175).
const ORPHAN_REF = "remotes/pr/172";

describe("other ref badge", () => {
  it.each([OTHER_REF, ORPHAN_REF])(
    "is its own badge for %s, with the bookmark icon and the full ref name as its title",
    async (refName) => {
      await bootWebview(defaultViewState, refName);

      const badge = otherRefBadge();
      expect(badge.textContent).toContain(refName);
      expect(badge.getAttribute("title")).toBe(`refs/${refName}`);
      expect(badge.querySelector("svg.octicon-bookmark")).not.toBeNull();
      for (const kind of ["head", "tag", "remote"]) {
        expect(badge.classList.contains(kind)).toBe(false);
      }
    }
  );

  it("does not check anything out on double-click", async () => {
    const vscodeMock = await bootWebview(defaultViewState);

    const before = vscodeMock.sentMessages.length;
    otherRefBadge().dispatchEvent(new MouseEvent("dblclick", { bubbles: true }));

    expect(vscodeMock.sentMessages).toHaveLength(before);
  });
});

describe("other ref context menu", () => {
  it.each([OTHER_REF, ORPHAN_REF])(
    "offers for %s create branch, delete, compare and copy name, and nothing for a server",
    async (refName) => {
      await bootWebview(defaultViewState, refName);
      openOtherRefContextMenu();

      expect(contextMenuItems()).toEqual([
        "Create Branch…",
        "Delete Ref…",
        "Compare with HEAD",
        "Compare With…",
        "Copy Ref Name to Clipboard"
      ]);
    }
  );

  it.each([OTHER_REF, ORPHAN_REF])(
    "deletes %s by its full name, after saying what that does",
    async (refName) => {
      const vscodeMock = await bootWebview(defaultViewState, refName);
      openOtherRefContextMenu();
      clickMenuItem("Delete Ref…");

      expect(dialogText()).toContain(
        `Delete ref ${refName}? It is deleted only in this repository. Commits held only by this` +
          " ref become unreachable, and Git can remove them later."
      );
      expect(dialogText()).not.toMatch(/remote-tracking/i);
      document.getElementById("dialogAction")?.click();
      expect(vscodeMock.sentMessages.at(-1)).toEqual({
        command: "deleteOtherRef",
        repo: REPO,
        refName: `refs/${refName}`
      });
    }
  );

  it("deletes nothing when the dialog is canceled", async () => {
    const vscodeMock = await bootWebview(defaultViewState);
    openOtherRefContextMenu();
    clickMenuItem("Delete Ref…");
    document.getElementById("dialogCancel")?.click();

    expect(vscodeMock.sentMessages.map(({ command }) => command)).not.toContain("deleteOtherRef");
  });

  it("warns that git svn fetch may not bring back a ref of a Subversion repository", async () => {
    const warns = async (refName: string, tracked: boolean) => {
      await bootWebview(defaultViewState, refName);
      receive({ command: "subversionTrace", repo: REPO, tracked });
      openOtherRefContextMenu();
      clickMenuItem("Delete Ref…");
      return dialogText().includes("git svn fetch may not bring this branch back");
    };
    expect(await warns("remotes/origin/feature", true)).toBe(true);
    expect(await warns("remotes/origin/feature", false)).toBe(false);
    // `git svn` writes nowhere else.
    expect(await warns(OTHER_REF, true)).toBe(false);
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
          delete: false,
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
