// SPDX-License-Identifier: AGPL-3.0-or-later

import { afterEach, describe, expect, it, vi } from "vitest";
import type { GitCommitNode, GitRemote, GitRepoInfo, GitWorktree } from "@/backend/types";
import { DEFAULT_CONTEXT_MENU_ACTIONS_VISIBILITY } from "@/contextMenuVisibility";
import type * as GGL from "@/types";
import {
  formatToolbarPullLabel,
  resolveToolbarPullState,
  type ToolbarPullLabels
} from "@/webview/toolbarPull";

import { createVscodeMock, receive, setupHtml } from "./setup";

const REPO = "/workspace/toolbar-pull-repo";
const SHOW_PULL_CONFIG_KEY = "showPullButton";
const SHOW_PULL_SETTING_KEY = `git-graph-libre.${SHOW_PULL_CONFIG_KEY}`;

const SAMPLE_LABELS: ToolbarPullLabels = {
  pull: "Pull",
  pullCurrentBranch: "Pull {0} from {1}",
  pullUnavailableDetached: "Pull (HEAD is detached)",
  pullUnavailableNoUpstream: "Pull (current branch has no upstream)",
  pullUnavailableBare: "Pull (bare repository)"
};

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

function makeViewState(opts: {
  showPullButton?: boolean;
  pullBranchNoFastForward?: boolean;
}): GGL.GitGraphViewState {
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
    fetchTagsByDefault: true,
    showTagRemotes: "origin",
    mergeNoFastForward: true,
    pullBranchNoFastForward: opts.pullBranchNoFastForward ?? false,
    createBranchCheckout: true,
    onlyFollowFirstParent: false,
    repos: { [REPO]: { columnWidths: null } },
    showCurrentBranchByDefault: false,
    showRemoteBranches: true,
    showStashes: true,
    showTags: true,
    ...(opts.showPullButton === undefined ? {} : { showPullButton: opts.showPullButton }),
    shortHashLength: 8,
    language: "en",
    languages: [{ id: "en", label: "English" }]
  };
}

function makeRepoInfo(remotes: GitRemote[], head: string | null): GitRepoInfo {
  return {
    isRepo: true,
    head,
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

function receiveShowPullSetting(value: boolean) {
  receive({
    command: "updateExtensionSetting",
    key: SHOW_PULL_SETTING_KEY,
    status: null,
    settings: [
      {
        key: SHOW_PULL_SETTING_KEY,
        configKey: SHOW_PULL_CONFIG_KEY,
        title: SHOW_PULL_CONFIG_KEY,
        description: "",
        type: "boolean",
        value,
        defaultValue: false,
        scope: "global"
      }
    ]
  });
}

async function bootToolbar(opts: {
  showPullButton?: boolean;
  pullBranchNoFastForward?: boolean;
  remotes?: GitRemote[];
  head?: string | null;
  upstreams?: Record<string, string | null>;
  worktrees?: GitWorktree[];
}) {
  vi.resetModules();
  vi.spyOn(window, "scrollTo").mockImplementation(() => {});
  const vscodeMock = createVscodeMock();
  setupHtml(
    makeViewState({
      showPullButton: opts.showPullButton,
      pullBranchNoFastForward: opts.pullBranchNoFastForward
    })
  );
  await import("@/webview/main");

  const remotes = opts.remotes ?? [ORIGIN_REMOTE];
  const head = opts.head === undefined ? "main" : opts.head;
  const upstreams = opts.upstreams ?? { main: "origin/main" };
  const worktrees = opts.worktrees ?? [];

  const loadRepoInfoRequest: LoadRepoInfoRequest = latest(vscodeMock.sentMessages, "loadRepoInfo");
  receive({
    command: "loadRepoInfo",
    requestId: loadRepoInfoRequest.requestId,
    repoInfo: makeRepoInfo(remotes, head),
    error: null
  });
  const loadBranchesRequest: LoadBranchesRequest = latest(vscodeMock.sentMessages, "loadBranches");
  receive({
    command: "loadBranches",
    requestId: loadBranchesRequest.requestId,
    branches: head === null ? ["main"] : [head],
    head,
    hard: true,
    isRepo: true,
    error: null,
    worktrees,
    upstreams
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

  const pullBtn = document.getElementById("pullBtn") as HTMLButtonElement | null;
  if (pullBtn === null) throw new Error("Missing #pullBtn");
  return { vscodeMock, pullBtn };
}

describe("resolveToolbarPullState", () => {
  it("hides the button when disabled by config or when no remotes exist", () => {
    expect(
      resolveToolbarPullState({
        enabled: false,
        hasRemotes: true,
        isBare: false,
        branchHead: "main",
        upstreams: { main: "origin/main" },
        remoteNames: ["origin"]
      })
    ).toEqual({ visible: false });

    expect(
      resolveToolbarPullState({
        enabled: true,
        hasRemotes: false,
        isBare: false,
        branchHead: "main",
        upstreams: { main: "origin/main" },
        remoteNames: []
      })
    ).toEqual({ visible: false });
  });

  it("disables the button with a reason for bare repos, detached HEAD, or missing upstreams", () => {
    const bareState = resolveToolbarPullState({
      enabled: true,
      hasRemotes: true,
      isBare: true,
      branchHead: "main",
      upstreams: { main: "origin/main" },
      remoteNames: ["origin"]
    });
    expect(bareState).toEqual({ visible: true, disabled: true, reason: "bare" });
    expect(formatToolbarPullLabel(bareState, SAMPLE_LABELS)).toBe("Pull (bare repository)");

    const detachedState = resolveToolbarPullState({
      enabled: true,
      hasRemotes: true,
      isBare: false,
      branchHead: null,
      upstreams: {},
      remoteNames: ["origin"]
    });
    expect(detachedState).toEqual({ visible: true, disabled: true, reason: "detached" });
    expect(formatToolbarPullLabel(detachedState, SAMPLE_LABELS)).toBe("Pull (HEAD is detached)");

    const noUpstreamState = resolveToolbarPullState({
      enabled: true,
      hasRemotes: true,
      isBare: false,
      branchHead: "local-only",
      upstreams: { "local-only": null },
      remoteNames: ["origin"]
    });
    expect(noUpstreamState).toEqual({ visible: true, disabled: true, reason: "noUpstream" });
    expect(formatToolbarPullLabel(noUpstreamState, SAMPLE_LABELS)).toBe(
      "Pull (current branch has no upstream)"
    );

    const localTrackingState = resolveToolbarPullState({
      enabled: true,
      hasRemotes: true,
      isBare: false,
      branchHead: "topic",
      upstreams: { topic: "main" },
      remoteNames: ["origin"]
    });
    expect(localTrackingState).toEqual({ visible: true, disabled: true, reason: "noUpstream" });

    const localSlashTrackingState = resolveToolbarPullState({
      enabled: true,
      hasRemotes: true,
      isBare: false,
      branchHead: "topic",
      upstreams: { topic: "feat/base" },
      remoteNames: ["origin"]
    });
    expect(localSlashTrackingState).toEqual({
      visible: true,
      disabled: true,
      reason: "noUpstream"
    });
  });

  it("resolves nested branch and slash-carrying remote names cleanly", () => {
    const state = resolveToolbarPullState({
      enabled: true,
      hasRemotes: true,
      isBare: false,
      branchHead: "feat/toolbar-pull",
      upstreams: { "feat/toolbar-pull": "team/upstream/feat/toolbar-pull" },
      remoteNames: ["team", "team/upstream"]
    });
    expect(state).toEqual({
      visible: true,
      disabled: false,
      target: {
        branchHead: "feat/toolbar-pull",
        upstreamRef: "team/upstream/feat/toolbar-pull",
        remote: "team/upstream",
        remoteBranch: "feat/toolbar-pull"
      }
    });
    expect(formatToolbarPullLabel(state, SAMPLE_LABELS)).toBe(
      "Pull feat/toolbar-pull from team/upstream/feat/toolbar-pull"
    );
  });

  it("falls back to the base Pull label when hidden", () => {
    expect(formatToolbarPullLabel({ visible: false }, SAMPLE_LABELS)).toBe("Pull");
  });
});

describe("toolbar pull button", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("stays hidden by default even when remotes and an upstream exist", async () => {
    const { pullBtn } = await bootToolbar({ showPullButton: false });
    const fetchBtn = document.getElementById("fetchBtn") as HTMLButtonElement | null;

    expect(fetchBtn?.hidden).toBe(false);
    expect(pullBtn.hidden).toBe(true);
    expect(pullBtn.disabled).toBe(true);
  });

  it("opens the Pull Branch dialog for the current upstream and submits pullBranch", async () => {
    const { vscodeMock, pullBtn } = await bootToolbar({
      showPullButton: true,
      pullBranchNoFastForward: true,
      head: "feat/demo",
      upstreams: { "feat/demo": "origin/feat/demo" }
    });

    expect(pullBtn.hidden).toBe(false);
    expect(pullBtn.disabled).toBe(false);
    expect(pullBtn.title).toBe("Pull feat/demo from origin/feat/demo");
    expect(pullBtn.getAttribute("aria-label")).toBe("Pull feat/demo from origin/feat/demo");

    pullBtn.dispatchEvent(new MouseEvent("click", { bubbles: true }));

    expect(document.getElementById("dialog")?.textContent).toContain("origin/feat/demo");
    expect((document.getElementById("dialogInput0") as HTMLInputElement | null)?.checked).toBe(
      true
    );

    vscodeMock.clearMessages();
    document.getElementById("dialogAction")?.dispatchEvent(new MouseEvent("click"));

    expect(vscodeMock.sentMessages.find((msg) => msg.command === "pullBranch")).toEqual({
      command: "pullBranch",
      repo: REPO,
      remote: "origin",
      branchName: "feat/demo",
      createNewCommit: true,
      squash: false,
      noCommit: false,
      noVerify: false
    });
  });

  it("confirms the Pull dialog with Enter right after the button was clicked", async () => {
    const { vscodeMock, pullBtn } = await bootToolbar({ showPullButton: true });
    // A real mouse click focuses the button before the click event fires.
    pullBtn.focus();
    pullBtn.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    expect(document.activeElement).toBe(document.getElementById("dialog"));

    vscodeMock.clearMessages();
    document.activeElement?.dispatchEvent(
      new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true })
    );

    expect(vscodeMock.sentMessages.map((msg) => msg.command)).toContain("pullBranch");
  });

  it("disables the button with a clear tooltip when HEAD is detached, has no upstream, or is bare", async () => {
    const detached = await bootToolbar({ showPullButton: true, head: null, upstreams: {} });
    expect(detached.pullBtn.hidden).toBe(false);
    expect(detached.pullBtn.disabled).toBe(true);
    expect(detached.pullBtn.title).toBe("Pull (HEAD is detached)");

    const noUpstream = await bootToolbar({
      showPullButton: true,
      head: "local-only",
      upstreams: { "local-only": null }
    });
    expect(noUpstream.pullBtn.hidden).toBe(false);
    expect(noUpstream.pullBtn.disabled).toBe(true);
    expect(noUpstream.pullBtn.title).toBe("Pull (current branch has no upstream)");

    const bare = await bootToolbar({
      showPullButton: true,
      head: "main",
      upstreams: { main: "origin/main" },
      worktrees: [
        {
          path: REPO,
          head: null,
          branch: null,
          detached: false,
          bare: true,
          isMain: true,
          isCurrent: true,
          locked: null,
          prunable: null
        }
      ]
    });
    expect(bare.pullBtn.hidden).toBe(false);
    expect(bare.pullBtn.disabled).toBe(true);
    expect(bare.pullBtn.title).toBe("Pull (bare repository)");
  });

  it("stays hidden when the repository has no remotes even if the setting is enabled", async () => {
    const { pullBtn } = await bootToolbar({ showPullButton: true, remotes: [] });

    expect(pullBtn.hidden).toBe(true);
    expect(pullBtn.disabled).toBe(true);
  });

  it("shows and hides live when toggled from the settings hub", async () => {
    const { pullBtn } = await bootToolbar({ showPullButton: false });
    expect(pullBtn.hidden).toBe(true);

    receiveShowPullSetting(true);
    expect(pullBtn.hidden).toBe(false);
    expect(pullBtn.disabled).toBe(false);
    expect(pullBtn.title).toBe("Pull main from origin/main");

    receiveShowPullSetting(false);
    expect(pullBtn.hidden).toBe(true);
    expect(pullBtn.disabled).toBe(true);
  });
});
