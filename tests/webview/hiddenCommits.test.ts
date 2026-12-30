// SPDX-License-Identifier: AGPL-3.0-or-later

import { describe, expect, it, vi } from "vitest";

import type { GitCommitNode, GitRepoInfo } from "@/backend/types";
import { DEFAULT_CONTEXT_MENU_ACTIONS_VISIBILITY } from "@/contextMenuVisibility";
import type * as GGL from "@/types";

import { createVscodeMock, receive, setupHtml } from "./setup";

/** The graph's side of the hidden commits: its settings, header menu and Deep Search. */
const REPO = "/workspace/hidden-commits";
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

function latest<K extends GGL.RequestMessage["command"]>(
  mock: ReturnType<typeof createVscodeMock>,
  command: K
) {
  return latestRequest(mock.sentMessages, command);
}

function openHeaderMenu() {
  document
    .querySelector(".tableColHeader")
    ?.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true }));
  const item = Array.from(
    document.querySelectorAll<HTMLElement>("#contextMenu .contextMenuItem")
  ).filter((element) => element.textContent?.includes("Show all hidden commits"));
  expect(item).toHaveLength(1);
  return item[0];
}

const SETTINGS = ["includeReflog", "includeOtherRefs", "includeUnreachableCommits"] as const;

describe("hidden commits in the graph", () => {
  it.each(SETTINGS)("asks for them as %s says, and starts Deep Search with them", async (key) => {
    const mock = await bootWebview({ ...defaultViewState, [key]: true });
    expect(latest(mock, "loadCommits")[key]).toBe(true);
    receive({ command: "startHistorySearch" });
    expect(latest(mock, "showDeepSearch").query.includeUnreachable).toBe(true);
  });

  it("leaves them out of a search while all three settings are off", async () => {
    const mock = await bootWebview(defaultViewState);
    receive({ command: "startHistorySearch" });
    expect(latest(mock, "showDeepSearch").query.includeUnreachable).toBe(false);
  });

  it("toggles only the third setting from the header menu, ticked for that one alone", async () => {
    const mock = await bootWebview({ ...defaultViewState, includeOtherRefs: true });
    const item = openHeaderMenu();
    expect(item.getAttribute("aria-checked")).toBe("false");
    item
      .querySelector(".contextMenuCheck")
      ?.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    receive({
      command: "loadBranches",
      requestId: latest(mock, "loadBranches").requestId,
      branches: ["main"],
      head: "main",
      hard: true,
      isRepo: true,
      error: null,
      worktrees: [],
      upstreams: {}
    });
    const load = latest(mock, "loadCommits");
    expect(load.includeUnreachableCommits).toBe(true);
    expect(load.includeOtherRefs).toBe(true);
    expect(latest(mock, "saveRepoState").state).not.toHaveProperty("includeOtherRefs");
  });

  it("turns on a setting accepted in a notification and reloads", async () => {
    const mock = await bootWebview(defaultViewState);
    const loads = () => mock.sentMessages.filter((m) => m.command === "loadRepoInfo").length;
    const before = loads();
    receive({ command: "enableRepoSetting", repo: REPO, setting: "includeOtherRefs" });
    expect(latest(mock, "saveRepoState").state.includeOtherRefs).toBe("enabled");
    expect(loads()).toBe(before + 1);
  });
});
