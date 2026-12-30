// SPDX-License-Identifier: AGPL-3.0-or-later

import { beforeEach, describe, expect, it, vi } from "vitest";

import type { GitCommitNode, GitRepoInfo } from "@/backend/types";
import { DEFAULT_CONTEXT_MENU_ACTIONS_VISIBILITY } from "@/contextMenuVisibility";
import type * as GGL from "@/types";

import { createVscodeMock, receive, setupHtml } from "./setup";

// Hidden columns are `display: none`, so they take no slot in the table. A row
// that spans them anyway adds an empty column, which halves the description
// column in the fixed layout. jsdom has no layout, so these tests compare the
// slots each full-width row takes with the columns that are shown.

const REPO = "/workspace/my-repo";

const viewState: GGL.GitGraphViewState = {
  autoCenterCommitDetailsView: true,
  dateFormat: "Date & Time",
  fetchAvatars: false,
  showSignatureColumn: false,
  graphColors: ["oklch(65% 0.16 250)"],
  customBranchGlobPatterns: [],
  commitDetailsCompactFolders: false,
  commitDetailsFormatMessage: false,
  commitDetailsFileViewMode: "tree",
  uncommittedFileViewMode: "tree",
  contextMenuActionsVisibility: DEFAULT_CONTEXT_MENU_ACTIONS_VISIBILITY,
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
  shortHashLength: 4,
  language: "en",
  languages: [{ id: "en", label: "English" }]
};

const uncommittedNode: GitCommitNode = {
  hash: "*",
  parentHashes: [],
  author: "*",
  email: "",
  date: 1701000000,
  message: "Uncommitted changes (2)",
  refs: []
};

const headCommit: GitCommitNode = {
  hash: "abc123",
  parentHashes: [],
  author: "Alice",
  email: "alice@example.com",
  date: 1700000000,
  message: "Add feature",
  refs: []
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

let vscodeMock: ReturnType<typeof createVscodeMock>;

function latest<T extends GGL.RequestMessage["command"]>(
  command: T
): Extract<GGL.RequestMessage, { command: T }> {
  const found = vscodeMock.sentMessages.findLast(
    (msg): msg is Extract<GGL.RequestMessage, { command: T }> => msg.command === command
  );
  if (found === undefined) throw new Error(`Missing ${command} request`);
  return found;
}

async function boot(commits: GitCommitNode[], branches = ["main"]) {
  vi.resetModules();
  vi.spyOn(window, "scrollTo").mockImplementation(() => {});
  vscodeMock = createVscodeMock();
  setupHtml(viewState);
  await import("@/webview/main");
  receive({
    command: "loadRepoInfo",
    requestId: latest("loadRepoInfo").requestId,
    repoInfo,
    error: null
  });
  receive({
    command: "loadBranches",
    requestId: latest("loadBranches").requestId,
    branches,
    head: branches[0] ?? null,
    hard: true,
    isRepo: true,
    error: null,
    worktrees: [],
    upstreams: {}
  });
  receive({
    command: "loadCommits",
    requestId: latest("loadCommits").requestId,
    commits,
    head: commits.length > 0 ? "abc123" : null,
    moreCommitsAvailable: false,
    hard: true,
    error: null
  });
}

function toggleColumn(title: string) {
  document
    .querySelector(".tableColHeader")
    ?.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true }));
  const item = Array.from(document.querySelectorAll("#contextMenu .contextMenuItem")).find(
    (candidate) => candidate.textContent?.includes(title)
  );
  if (item === undefined) throw new Error(`Missing ${title} column toggle`);
  item.dispatchEvent(new MouseEvent("click", { bubbles: true }));
}

function shownColumns(): number {
  const table = document.getElementById("commitTable");
  const hidden = Array.from(table?.classList ?? []).filter((name) => /^hide\w+Col$/.test(name));
  return document.querySelectorAll(".tableColHeader").length - hidden.length;
}

function slots(selector: string): number {
  const row = document.querySelector<HTMLTableRowElement>(selector);
  if (row === null) throw new Error(`Missing ${selector}`);
  return Array.from(row.cells).reduce((total, cell) => total + cell.colSpan, 0);
}

function openCommitDetails() {
  document.querySelector("tr.commit")?.dispatchEvent(new MouseEvent("click", { bubbles: true }));
  receive({
    command: "commitDetails",
    commitDetails: {
      hash: "abc123",
      parents: [],
      author: "Alice",
      email: "alice@example.com",
      authorDate: 1700000000,
      committer: "Alice",
      committerEmail: "alice@example.com",
      committerDate: 1700000000,
      body: "Add feature",
      fileChanges: []
    },
    error: null
  });
}

function answerUncommittedDetails() {
  receive({
    command: "uncommittedDetails",
    requestId: latest("uncommittedDetails").requestId,
    worktree: null,
    changes: { staged: [], unstaged: [] },
    error: null
  });
}

function openUncommittedDetails() {
  document
    .querySelector("tr.unsavedChanges")
    ?.dispatchEvent(new MouseEvent("click", { bubbles: true }));
  answerUncommittedDetails();
}

const columnCases = [
  { name: "the default columns", toggles: [], shown: 5 },
  { name: "every column", toggles: ["Signature"], shown: 6 },
  { name: "Date hidden too", toggles: ["Date"], shown: 4 },
  { name: "only the graph and description", toggles: ["Date", "Author", "Commit"], shown: 2 }
];

const panelCases = [
  { panel: "commit details", open: openCommitDetails },
  { panel: "uncommitted changes", open: openUncommittedDetails }
];

const emptyCases = [
  { selector: "tr.emptyGraphRow", branches: ["main"] },
  { selector: "tr.noCommitsRow", branches: [] }
];

describe.each(columnCases)("full-width rows with $name", ({ toggles, shown }) => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  it.each(panelCases)("fits $panel to the shown columns", async ({ open }) => {
    await boot([uncommittedNode, headCommit]);
    for (const title of toggles) toggleColumn(title);
    open();

    expect(shownColumns()).toBe(shown);
    expect(slots("#commitDetails")).toBe(shown);
  });

  it.each(emptyCases)("fits $selector to the shown columns", async ({ selector, branches }) => {
    await boot([], branches);
    for (const title of toggles) toggleColumn(title);

    expect(shownColumns()).toBe(shown);
    expect(slots(selector)).toBe(shown);
  });
});

describe("toggling a column while details are open", () => {
  it("refits commit details", async () => {
    await boot([uncommittedNode, headCommit]);
    openCommitDetails();
    expect(slots("#commitDetails")).toBe(5);

    toggleColumn("Author");
    expect(slots("#commitDetails")).toBe(4);
  });

  it("refits the uncommitted changes, which are read again", async () => {
    await boot([uncommittedNode, headCommit]);
    openUncommittedDetails();
    expect(slots("#commitDetails")).toBe(5);

    toggleColumn("Author");
    answerUncommittedDetails();
    expect(slots("#commitDetails")).toBe(4);
  });
});
