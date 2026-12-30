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

const REPO = "/workspace/wt2-repo";
const OTHER = "/workspace/other-worktree";
const STRINGS = getWebviewLocalizedStrings();

const viewState: GGL.GitGraphViewState = {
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
  initialLoadCommits: 250,
  lastActiveRepo: null,
  loadMoreCommits: 750,
  muteCommitsNotAncestorsOfHead: false,
  muteMergeCommits: false,
  boldCheckedOutCommit: false,
  showWorktreeChanges: true,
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
  headCommit: "abc12300",
  authors: [],
  tags: [],
  remotes: [],
  stashes: [],
  stashCount: 0,
  config: {
    userName: { local: null, global: null },
    userEmail: { local: null, global: null }
  }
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

function commit(hash: string, parents: string[], message: string): GitCommitNode {
  return {
    hash,
    parentHashes: parents,
    author: "Ada",
    email: "ada@example.com",
    date: 1_700_000_000,
    message,
    refs: hash === "abc12300" ? [{ hash, name: "main", type: "head" }] : []
  };
}

function uncommittedRow(): GitCommitNode {
  return { ...commit("*", ["abc12300"], "Uncommitted changes (1)"), author: "*", email: "" };
}

/** The backend page most tests run on; the row lands above `def45600` once the status answer arrives. */
function defaultCommits(): GitCommitNode[] {
  return [
    uncommittedRow(),
    commit("abc12300", ["def45600"], "Head commit"),
    commit("def45600", ["ghi78900"], "Middle commit"),
    commit("ghi78900", [""], "Root commit")
  ];
}

function defaultWorktrees(otherPath = OTHER): GitWorktree[] {
  return [
    makeWorktree(),
    makeWorktree({
      path: otherPath,
      head: "def45600",
      branch: "feature",
      isMain: false,
      isCurrent: false
    })
  ];
}

function detailsFor(hash: string, parents: string[]): GitCommitDetails {
  return {
    hash,
    parents,
    author: "Ada",
    email: "ada@example.com",
    authorDate: 1_700_000_000,
    committer: "Ada",
    committerEmail: "ada@example.com",
    committerDate: 1_700_000_000,
    body: `Body of ${hash}`,
    fileChanges: []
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
  while (registeredCleanups.length > 0) registeredCleanups.pop()?.();
  vi.restoreAllMocks();
});

async function boot(commits: GitCommitNode[], worktrees: GitWorktree[]) {
  vi.resetModules();
  trackGlobalListeners();
  vi.spyOn(window, "scrollTo").mockImplementation(() => {});
  HTMLElement.prototype.scrollIntoView = vi.fn();
  const vscodeMock = createVscodeMock(null);
  setupHtml(viewState);
  await import("@/webview/main");

  receive({
    command: "loadRepoInfo",
    requestId: latest(vscodeMock.sentMessages, "loadRepoInfo").requestId,
    repoInfo,
    error: null
  });
  receive({
    command: "loadBranches",
    requestId: latest(vscodeMock.sentMessages, "loadBranches").requestId,
    branches: ["main", "feature"],
    head: "main",
    hard: true,
    isRepo: true,
    error: null,
    worktrees,
    upstreams: {}
  });
  receive({
    command: "loadCommits",
    requestId: latest(vscodeMock.sentMessages, "loadCommits").requestId,
    commits,
    head: "abc12300",
    moreCommitsAvailable: false,
    hard: true,
    error: null
  });
  // Every other worktree on the page has three changes.
  const others = worktrees.filter((worktree) => !worktree.isCurrent && !worktree.bare);
  if (others.length > 0) {
    const statuses = Object.fromEntries(
      others.map((worktree) => [
        worktree.path,
        { state: "dirty" as const, count: 3, truncated: false }
      ])
    );
    receive({
      command: "worktreeStatus",
      requestId: latest(vscodeMock.sentMessages, "worktreeStatus").requestId,
      repo: REPO,
      statuses
    });
  }
  return vscodeMock;
}

function worktreeRowElement() {
  return document.querySelector<HTMLElement>("tr.worktreeChangesRow");
}

function menuTitles() {
  return [...document.querySelectorAll<HTMLElement>("#contextMenu li")].map(
    (item) => item.textContent
  );
}

function clickMenuItem(title: string) {
  const item = [...document.querySelectorAll<HTMLElement>("#contextMenu li")].find(
    (entry) => entry.textContent === title
  );
  expect(item).toBeDefined();
  item?.dispatchEvent(new MouseEvent("click", { bubbles: true }));
}

describe("worktree change rows in the graph (WT2)", () => {
  it("renders the folder pill and count, with no date, and not as a commit or the open row", async () => {
    await boot(defaultCommits(), defaultWorktrees());

    const row = worktreeRowElement();
    expect(row).not.toBeNull();
    expect(row?.classList.contains("commit")).toBe(false);
    expect(row?.classList.contains("unsavedChanges")).toBe(false);
    expect(row?.dataset.worktreePath).toBe(OTHER);
    const pill = row?.querySelector<HTMLElement>(".worktreeChangesRef");
    expect(pill?.textContent).toContain("other-worktree");
    expect(pill?.title).toBe(OTHER);
    expect(row?.querySelector(".worktreeChangesMessage")?.textContent).toBe(
      "Uncommitted Changes (3)"
    );
    expect(row?.children[2]?.textContent).toBe("");
    expect(document.querySelectorAll("tr.unsavedChanges")).toHaveLength(1);
  });

  it("escapes the folder name and path in the pill", async () => {
    const oddPath = "/workspace/<img>";
    await boot(defaultCommits(), defaultWorktrees(oddPath));

    const row = worktreeRowElement();
    expect(row?.querySelector("img")).toBeNull();
    expect(row?.querySelector(".worktreeChangesRef")?.textContent).toContain("<img>");
    expect(row?.querySelector<HTMLElement>(".worktreeChangesRef")?.title).toBe(oddPath);
  });

  it("offers only the four go-to actions, never Stash, Reset or Clean", async () => {
    await boot(defaultCommits(), defaultWorktrees());

    worktreeRowElement()?.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true }));

    expect(menuTitles()).toEqual([
      STRINGS.worktreeOpenNewWindow,
      STRINGS.worktreeOpenHere,
      STRINGS.worktreeSwitchGraph,
      STRINGS.worktreeCopyPath
    ]);
  });

  it("keeps Reset and Clean on the open worktree's own row only", async () => {
    await boot(defaultCommits(), defaultWorktrees());

    document
      .querySelector<HTMLElement>("tr.unsavedChanges")
      ?.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true }));

    const titles = menuTitles();
    expect(titles.some((title) => title?.startsWith(STRINGS.resetUncommittedChanges))).toBe(true);
    expect(titles.some((title) => title?.startsWith(STRINGS.cleanUntrackedFiles))).toBe(true);
    expect(titles.some((title) => title?.startsWith(STRINGS.stashUncommittedChanges))).toBe(true);
  });

  it("keeps its menu on right-click, and copies the path and switches from it", async () => {
    const vscodeMock = await boot(defaultCommits(), defaultWorktrees());

    worktreeRowElement()?.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true }));
    expect(document.getElementById("contextMenu")?.classList.contains("active")).toBe(true);
    clickMenuItem(STRINGS.worktreeCopyPath);
    expect(latest(vscodeMock.sentMessages, "copyToClipboard")).toMatchObject({
      type: "Worktree Path",
      data: OTHER
    });

    worktreeRowElement()?.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true }));
    expect(document.getElementById("contextMenu")?.classList.contains("active")).toBe(true);
    clickMenuItem(STRINGS.worktreeSwitchGraph);
    expect(latest(vscodeMock.sentMessages, "switchGraphToWorktree")).toMatchObject({
      repo: REPO,
      path: OTHER
    });
  });

  it("never enters a commit selection on a modified click", async () => {
    await boot(defaultCommits(), defaultWorktrees());

    worktreeRowElement()?.dispatchEvent(new MouseEvent("click", { bubbles: true, ctrlKey: true }));

    expect(document.getElementById("contextMenu")?.classList.contains("active")).toBe(false);
    expect(document.querySelectorAll(".commitSelected")).toHaveLength(0);
  });

  it("steps over the row between open details, both ways", async () => {
    const vscodeMock = await boot(defaultCommits(), defaultWorktrees());

    document
      .querySelector<HTMLElement>('tr.commit[data-hash="abc12300"]')
      ?.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    receive({
      command: "commitDetails",
      commitDetails: detailsFor("abc12300", ["def45600"]),
      error: null
    });

    document.dispatchEvent(
      new KeyboardEvent("keydown", { key: "ArrowDown", bubbles: true, cancelable: true })
    );
    expect(latest(vscodeMock.sentMessages, "commitDetails").commitHash).toBe("def45600");
    receive({
      command: "commitDetails",
      commitDetails: detailsFor("def45600", ["ghi78900"]),
      error: null
    });

    document.dispatchEvent(
      new KeyboardEvent("keydown", { key: "ArrowUp", bubbles: true, cancelable: true })
    );
    expect(latest(vscodeMock.sentMessages, "commitDetails").commitHash).toBe("abc12300");
  });

  it("opens the open worktree's panel below its own row while a worktree row is shown", async () => {
    // The other worktree sits on the open one's HEAD commit, so its row
    // stands directly below the open worktree's row on the page.
    const commits = [uncommittedRow(), commit("abc12300", [""], "Head commit")];
    const worktrees = [
      makeWorktree(),
      makeWorktree({
        path: OTHER,
        head: "abc12300",
        branch: null,
        detached: true,
        isMain: false,
        isCurrent: false
      })
    ];
    const vscodeMock = await boot(commits, worktrees);
    expect(document.querySelector("tr.worktreeChangesRow")).not.toBeNull();

    const openRow = document.querySelector<HTMLElement>("tr.unsavedChanges");
    expect(openRow).not.toBeNull();
    expect(document.querySelectorAll("tr.unsavedChanges")).toHaveLength(1);
    openRow?.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    receive({
      command: "uncommittedDetails",
      requestId: latest(vscodeMock.sentMessages, "uncommittedDetails").requestId,
      worktree: null,
      changes: { staged: [], unstaged: [] },
      error: null
    });

    const details = document.getElementById("commitDetails");
    expect(details).not.toBeNull();
    expect(details?.previousElementSibling).toBe(openRow);
  });
});

describe("the files behind a worktree row (WT3)", () => {
  const THIRD = "/workspace/third-worktree";

  const otherChanges: GitUncommittedChanges = {
    staged: [
      { path: "added.txt", oldPath: null, stagedKind: "A", unstagedKind: null },
      { path: "new.txt", oldPath: "old.txt", stagedKind: "R", unstagedKind: null }
    ],
    unstaged: [
      { path: "work.txt", oldPath: null, stagedKind: null, unstagedKind: "M" },
      { path: "gone.txt", oldPath: null, stagedKind: null, unstagedKind: "D" },
      { path: "fresh.txt", oldPath: null, stagedKind: null, unstagedKind: "?" },
      { path: "sub/", oldPath: null, stagedKind: null, unstagedKind: "?" }
    ]
  };

  function twoOtherWorktrees(): GitWorktree[] {
    return [
      makeWorktree(),
      makeWorktree({
        path: OTHER,
        head: "def45600",
        branch: "feature",
        isMain: false,
        isCurrent: false
      }),
      makeWorktree({
        path: THIRD,
        head: "ghi78900",
        branch: "third",
        isMain: false,
        isCurrent: false
      })
    ];
  }

  function rowFor(worktreePath: string): HTMLElement {
    const row = [...document.querySelectorAll<HTMLElement>("tr.worktreeChangesRow")].find(
      (entry) => entry.dataset.worktreePath === worktreePath
    );
    expect(row).toBeDefined();
    return row as HTMLElement;
  }

  function clickRow(messages: GGL.RequestMessage[], worktreePath: string) {
    rowFor(worktreePath).dispatchEvent(new MouseEvent("click", { bubbles: true }));
    return latest(messages, "uncommittedDetails");
  }

  function answerDetails(
    request: Extract<GGL.RequestMessage, { command: "uncommittedDetails" }>,
    changes: GitUncommittedChanges
  ) {
    receive({
      command: "uncommittedDetails",
      requestId: request.requestId,
      worktree: request.worktree,
      changes,
      error: null
    });
  }

  function detailsRequests(messages: GGL.RequestMessage[]): number {
    return messages.filter((msg) => msg.command === "uncommittedDetails").length;
  }

  function refreshStatuses(
    messages: GGL.RequestMessage[],
    statuses: Record<string, { state: "clean" | "dirty"; count: number; truncated: boolean }>
  ) {
    receive({ command: "refreshWorktreeChanges" });
    const request = latest(messages, "worktreeStatus");
    receive({
      command: "worktreeStatus",
      requestId: request.requestId,
      repo: REPO,
      statuses
    });
  }

  it("shows the row's files under its row, and opens each kind from there", async () => {
    const vscodeMock = await boot(defaultCommits(), defaultWorktrees());
    const messages = vscodeMock.sentMessages;

    const request = clickRow(messages, OTHER);
    expect(request).toMatchObject({ repo: REPO, worktree: OTHER });
    answerDetails(request, otherChanges);

    const panel = document.getElementById("commitDetails");
    expect(panel).not.toBeNull();
    expect(panel?.previousElementSibling).toBe(rowFor(OTHER));
    expect(panel?.querySelector(".uncommittedMoveFile")).toBeNull();
    expect(panel?.querySelector('[draggable="true"]')).toBeNull();

    const file = (name: string) =>
      panel?.querySelector<HTMLElement>(`.uncommittedFile[data-filepath="${name}"]`) ?? null;

    file("work.txt")?.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    expect(latest(messages, "viewDiff")).toEqual({
      command: "viewDiff",
      repo: OTHER,
      commitHash: "def45600",
      oldRef: "def45600",
      newRef: "*",
      oldFilePath: "work.txt",
      newFilePath: "work.txt",
      type: "M"
    });

    file("gone.txt")?.dispatchEvent(
      new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true })
    );
    expect(latest(messages, "viewDiff")).toMatchObject({
      repo: OTHER,
      newFilePath: "gone.txt",
      type: "D"
    });

    file("new.txt")?.dispatchEvent(
      new KeyboardEvent("keydown", { key: " ", bubbles: true, cancelable: true })
    );
    expect(latest(messages, "viewDiff")).toMatchObject({
      repo: OTHER,
      oldFilePath: "old.txt",
      newFilePath: "new.txt",
      type: "R"
    });

    file("added.txt")?.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    expect(latest(messages, "openFile")).toEqual({
      command: "openFile",
      repo: OTHER,
      filePath: "added.txt"
    });

    file("fresh.txt")?.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    expect(latest(messages, "openFile")).toMatchObject({ repo: OTHER, filePath: "fresh.txt" });

    // An untracked folder opens nothing and carries no button affordance.
    const folder = file("sub%2F");
    expect(folder?.classList.contains("uncommittedFileClickable")).toBe(false);
    const sentBefore = messages.length;
    folder?.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    expect(messages).toHaveLength(sentBefore);
  });

  it("drops a slow answer for the first row, and a click on the second row replaces the panel", async () => {
    const vscodeMock = await boot(defaultCommits(), twoOtherWorktrees());
    const messages = vscodeMock.sentMessages;
    const thirdChanges: GitUncommittedChanges = {
      staged: [],
      unstaged: [{ path: "third.txt", oldPath: null, stagedKind: null, unstagedKind: "M" }]
    };

    const first = clickRow(messages, OTHER);
    const second = clickRow(messages, THIRD);
    expect(first.worktree).toBe(OTHER);
    expect(second.worktree).toBe(THIRD);

    answerDetails(first, otherChanges);
    expect(document.getElementById("commitDetails")).toBeNull();

    answerDetails(second, thirdChanges);
    let panel = document.getElementById("commitDetails");
    expect(panel?.previousElementSibling).toBe(rowFor(THIRD));
    expect(panel?.querySelector('.uncommittedFile[data-filepath="third.txt"]')).not.toBeNull();

    // While that panel is open, a click on the other row swaps the panel.
    const third = clickRow(messages, OTHER);
    answerDetails(third, otherChanges);
    expect(document.querySelectorAll("#commitDetails")).toHaveLength(1);
    panel = document.getElementById("commitDetails");
    expect(panel?.previousElementSibling).toBe(rowFor(OTHER));
    expect(panel?.querySelector('.uncommittedFile[data-filepath="work.txt"]')).not.toBeNull();

    // A click on the open row closes its panel without asking again.
    const before = detailsRequests(messages);
    rowFor(OTHER).dispatchEvent(new MouseEvent("click", { bubbles: true }));
    expect(document.getElementById("commitDetails")).toBeNull();
    expect(detailsRequests(messages)).toBe(before);
  });

  it("sends no stage or unstage while another worktree's panel is open, even for a faked drop", async () => {
    const vscodeMock = await boot(defaultCommits(), defaultWorktrees());
    const messages = vscodeMock.sentMessages;
    answerDetails(clickRow(messages, OTHER), otherChanges);
    expect(document.getElementById("commitDetails")).not.toBeNull();

    const drop = (zone: Element | null, payload: string) => {
      zone?.dispatchEvent(
        Object.assign(new Event("drop", { bubbles: true }), {
          dataTransfer: { getData: () => payload }
        })
      );
    };
    drop(document.getElementById("commitDetailsSummary"), "unstaged work.txt");
    drop(document.getElementById("commitDetailsFiles"), "staged added.txt");

    expect(messages.some((msg) => msg.command === "stageFiles")).toBe(false);
    expect(messages.some((msg) => msg.command === "unstageFiles")).toBe(false);
  });

  it("keeps the panel across a refresh, and closes it when its row disappears", async () => {
    const vscodeMock = await boot(defaultCommits(), twoOtherWorktrees());
    const messages = vscodeMock.sentMessages;
    answerDetails(clickRow(messages, OTHER), otherChanges);
    expect(document.getElementById("commitDetails")).not.toBeNull();

    // The third worktree comes out clean: its row goes, the table is drawn
    // again, and the open panel is asked for once more under its own row.
    refreshStatuses(messages, {
      [OTHER]: { state: "dirty", count: 3, truncated: false },
      [THIRD]: { state: "clean", count: 0, truncated: false }
    });
    const restored = latest(messages, "uncommittedDetails");
    expect(restored.worktree).toBe(OTHER);
    answerDetails(restored, otherChanges);
    expect(document.getElementById("commitDetails")?.previousElementSibling).toBe(rowFor(OTHER));

    // Now its own row disappears: the panel closes and nothing is re-asked.
    const before = detailsRequests(messages);
    refreshStatuses(messages, { [OTHER]: { state: "clean", count: 0, truncated: false } });
    expect(document.querySelector("tr.worktreeChangesRow")).toBeNull();
    expect(document.getElementById("commitDetails")).toBeNull();
    expect(detailsRequests(messages)).toBe(before);
  });

  it("opens from Enter on the row, like the open worktree's row does", async () => {
    const vscodeMock = await boot(defaultCommits(), defaultWorktrees());
    const messages = vscodeMock.sentMessages;

    rowFor(OTHER).dispatchEvent(
      new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true })
    );

    const request = latest(messages, "uncommittedDetails");
    expect(request.worktree).toBe(OTHER);
    answerDetails(request, otherChanges);
    expect(document.getElementById("commitDetails")).not.toBeNull();
  });
});
