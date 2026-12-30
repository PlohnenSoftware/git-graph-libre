// SPDX-License-Identifier: AGPL-3.0-or-later

import { afterEach, describe, expect, it, vi } from "vitest";
import type { GitCommitNode, GitRemote, GitRepoInfo } from "@/backend/types";
import { DEFAULT_CONTEXT_MENU_ACTIONS_VISIBILITY } from "@/contextMenuVisibility";
import type * as GGL from "@/types";

import { createVscodeMock, receive, setupHtml } from "./setup";

const REPO = "/workspace/toolbar-push-tags-repo";
const SHOW_PUSH_CONFIG_KEY = "showPushAllTagsButton";
const SHOW_PUSH_SETTING_KEY = `git-graph-libre.${SHOW_PUSH_CONFIG_KEY}`;

type LoadBranchesRequest = Extract<GGL.RequestMessage, { command: "loadBranches" }>;
type LoadCommitsRequest = Extract<GGL.RequestMessage, { command: "loadCommits" }>;
type LoadRepoInfoRequest = Extract<GGL.RequestMessage, { command: "loadRepoInfo" }>;

const ORIGIN_REMOTE: GitRemote = {
  name: "origin",
  fetchUrls: ["https://example.test/repo.git"],
  pushUrls: ["https://example.test/repo.git"]
};

const COMMITS: GitCommitNode[] = [
  {
    hash: "abc123",
    parentHashes: [],
    author: "Alice",
    email: "alice@example.com",
    date: 1_700_000_000,
    message: "Initial commit",
    refs: [{ hash: "abc123", name: "main", type: "head" }]
  }
];

function makeViewState(opts: { showPushAllTagsButton?: boolean }): GGL.GitGraphViewState {
  return {
    autoCenterCommitDetailsView: false,
    commitDetailsCompactFolders: false,
    commitDetailsFileViewMode: "tree",
    commitDetailsFormatMessage: false,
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
    showTagRemotes: "origin",
    mergeNoFastForward: true,
    pullBranchNoFastForward: false,
    createBranchCheckout: true,
    onlyFollowFirstParent: false,
    repos: { [REPO]: { columnWidths: null } },
    showCurrentBranchByDefault: false,
    showRemoteBranches: true,
    showStashes: true,
    showTags: true,
    ...(opts.showPushAllTagsButton === undefined
      ? {}
      : { showPushAllTagsButton: opts.showPushAllTagsButton }),
    shortHashLength: 8,
    language: "en",
    languages: [{ id: "en", label: "English" }]
  };
}

function makeRepoInfo(remotes: GitRemote[]): GitRepoInfo {
  return {
    isRepo: true,
    head: "main",
    headCommit: "abc123",
    authors: ["Alice"],
    tags: [],
    remotes,
    stashes: [],
    stashCount: 0,
    config: {
      userName: { local: null, global: null },
      userEmail: { local: null, global: null }
    }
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

function receiveShowPushAllTagsSetting(value: boolean) {
  receive({
    command: "updateExtensionSetting",
    key: SHOW_PUSH_SETTING_KEY,
    status: null,
    settings: [
      {
        key: SHOW_PUSH_SETTING_KEY,
        configKey: SHOW_PUSH_CONFIG_KEY,
        title: SHOW_PUSH_CONFIG_KEY,
        description: "",
        type: "boolean",
        value,
        defaultValue: false,
        scope: "global"
      }
    ]
  });
}

async function bootToolbar(opts: { showPushAllTagsButton?: boolean; remotes?: GitRemote[] }) {
  vi.resetModules();
  vi.spyOn(window, "scrollTo").mockImplementation(() => {});
  const vscodeMock = createVscodeMock();
  setupHtml(makeViewState({ showPushAllTagsButton: opts.showPushAllTagsButton }));
  await import("@/webview/main");

  const remotes = opts.remotes ?? [ORIGIN_REMOTE];

  const loadRepoInfoRequest: LoadRepoInfoRequest = latest(vscodeMock.sentMessages, "loadRepoInfo");
  receive({
    command: "loadRepoInfo",
    requestId: loadRepoInfoRequest.requestId,
    repoInfo: makeRepoInfo(remotes),
    error: null
  });
  const loadBranchesRequest: LoadBranchesRequest = latest(vscodeMock.sentMessages, "loadBranches");
  receive({
    command: "loadBranches",
    requestId: loadBranchesRequest.requestId,
    branches: ["main"],
    head: "main",
    hard: true,
    isRepo: true,
    error: null,
    worktrees: [],
    upstreams: {}
  });
  const loadCommitsRequest: LoadCommitsRequest = latest(vscodeMock.sentMessages, "loadCommits");
  receive({
    command: "loadCommits",
    requestId: loadCommitsRequest.requestId,
    commits: COMMITS,
    head: "abc123",
    moreCommitsAvailable: false,
    hard: true,
    error: null
  });

  const pushTagsBtn = document.getElementById("pushTagsBtn") as HTMLButtonElement | null;
  if (pushTagsBtn === null) throw new Error("Missing #pushTagsBtn");
  return { vscodeMock, pushTagsBtn };
}

describe("toolbar Push All Tags button", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("stays hidden by default even when the repository has a remote", async () => {
    const { pushTagsBtn } = await bootToolbar({});
    const fetchBtn = document.getElementById("fetchBtn") as HTMLButtonElement | null;

    expect(fetchBtn?.hidden).toBe(false);
    expect(pushTagsBtn.hidden).toBe(true);
    expect(pushTagsBtn.disabled).toBe(true);

    const off = await bootToolbar({ showPushAllTagsButton: false });
    expect(off.pushTagsBtn.hidden).toBe(true);
    expect(off.pushTagsBtn.disabled).toBe(true);
  });

  it("shows when the setting is on and the repository has a remote", async () => {
    const { pushTagsBtn } = await bootToolbar({ showPushAllTagsButton: true });

    expect(pushTagsBtn.hidden).toBe(false);
    expect(pushTagsBtn.disabled).toBe(false);
  });

  it("stays hidden without a remote even when the setting is on", async () => {
    const { pushTagsBtn } = await bootToolbar({ showPushAllTagsButton: true, remotes: [] });

    expect(pushTagsBtn.hidden).toBe(true);
    expect(pushTagsBtn.disabled).toBe(true);
  });

  it("shows and hides live when toggled from the settings hub", async () => {
    const { pushTagsBtn } = await bootToolbar({ showPushAllTagsButton: false });
    expect(pushTagsBtn.hidden).toBe(true);

    receiveShowPushAllTagsSetting(true);
    expect(pushTagsBtn.hidden).toBe(false);
    expect(pushTagsBtn.disabled).toBe(false);

    receiveShowPushAllTagsSetting(false);
    expect(pushTagsBtn.hidden).toBe(true);
    expect(pushTagsBtn.disabled).toBe(true);
  });

  it("still opens the Push All Tags dialog and submits pushAllTags on click", async () => {
    const { vscodeMock, pushTagsBtn } = await bootToolbar({ showPushAllTagsButton: true });

    pushTagsBtn.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    expect(document.getElementById("dialog")?.textContent).toContain("Push all tags?");

    vscodeMock.clearMessages();
    document.getElementById("dialogAction")?.dispatchEvent(new MouseEvent("click"));

    expect(vscodeMock.sentMessages.find((msg) => msg.command === "pushAllTags")).toEqual({
      command: "pushAllTags",
      repo: REPO,
      remotes: ["origin"],
      noVerify: false,
      mode: "normal"
    });
  });
});
