// SPDX-License-Identifier: AGPL-3.0-or-later

import { afterEach, describe, expect, it, vi } from "vitest";

import type { GitCommitNode } from "@/backend/types";
import { DEFAULT_CONTEXT_MENU_ACTIONS_VISIBILITY } from "@/contextMenuVisibility";
import type * as GGL from "@/types";

import { createVscodeMock, receive, setupHtml } from "./setup";

const REPO = "/workspace/first";
const OTHER_REPO = "/workspace/second";
const BRANCHES = ["main", "dev", "remotes/origin/main"];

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

function makeViewState(
  repos: GGL.GitRepoSet,
  showCurrentBranchByDefault: boolean
): GGL.GitGraphViewState {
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
    pullBranchNoFastForward: false,
    createBranchCheckout: true,
    onlyFollowFirstParent: false,
    repos,
    showCurrentBranchByDefault,
    showRemoteBranches: true,
    remotesControl: "checkbox",
    showStashes: true,
    showTags: true,
    showPullButton: false,
    shortHashLength: 8,
    language: "en",
    languages: [{ id: "en", label: "English" }]
  };
}

type Repository = { branches: string[]; head: string | null };
type VscodeMock = ReturnType<typeof createVscodeMock>;

function latest<T extends GGL.RequestMessage["command"]>(
  mock: VscodeMock,
  command: T
): Extract<GGL.RequestMessage, { command: T }> {
  const message = mock.sentMessages.findLast((sent) => sent.command === command);
  if (message === undefined) throw new Error(`Missing ${command} request`);
  return message as Extract<GGL.RequestMessage, { command: T }>;
}

/** Answers the pending reads and returns the branches that the commits were asked for. */
function answer(mock: VscodeMock, repository: Repository = { branches: BRANCHES, head: "main" }) {
  const info = latest(mock, "loadRepoInfo");
  receive({
    command: "loadRepoInfo",
    requestId: info.requestId,
    repoInfo: {
      isRepo: true,
      head: repository.head,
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
    },
    error: null
  });
  const branches = latest(mock, "loadBranches");
  receive({
    command: "loadBranches",
    requestId: branches.requestId,
    branches: repository.branches,
    head: repository.head,
    hard: branches.hard,
    isRepo: true,
    error: null,
    worktrees: [],
    upstreams: {}
  });
  const commits = latest(mock, "loadCommits");
  receive({
    command: "loadCommits",
    requestId: commits.requestId,
    commits: COMMITS,
    head: "abc123",
    moreCommitsAvailable: false,
    hard: commits.hard,
    error: null
  });
  return commits.branches;
}

/** Every boot adds a view; the earlier ones must not answer for a later one. */
const messageListeners: EventListenerOrEventListenerObject[] = [];
const addWindowListener = window.addEventListener.bind(window);

function dropViews() {
  for (const listener of messageListeners.splice(0)) {
    window.removeEventListener("message", listener);
  }
}

async function boot(
  repoState: Partial<GGL.GitRepoState> = {},
  options: { showCurrent?: boolean; saved?: WebViewState; repos?: GGL.GitRepoSet } = {}
) {
  dropViews();
  vi.resetModules();
  vi.spyOn(window, "scrollTo").mockImplementation(() => {});
  vi.spyOn(window, "addEventListener").mockImplementation((type, listener, opts) => {
    if (type === "message") messageListeners.push(listener);
    addWindowListener(type, listener, opts);
  });
  const mock = createVscodeMock(options.saved);
  const repos = options.repos ?? { [REPO]: { columnWidths: null, ...repoState } };
  setupHtml(makeViewState(repos, options.showCurrent ?? false));
  await import("@/webview/main");
  return mock;
}

function selectedSetting(names: string[], includeCheckedOut = false): GGL.BranchesOnLoad {
  return { mode: "selected", names, includeCheckedOut };
}

function refresh() {
  document.getElementById("refreshBtn")?.click();
}

function clickOption(dropdownId: string, index: number) {
  const root = document.getElementById(dropdownId);
  if (!root?.classList.contains("dropdownOpen")) {
    root?.querySelector<HTMLElement>(".dropdownCurrentValue")?.click();
  }
  const option = root?.querySelectorAll<HTMLElement>(".dropdownOption")[index];
  if (option === undefined) throw new Error(`Missing option ${index} of ${dropdownId}`);
  option.click();
}

/** The first option of the Branches dropdown is "Show All". */
function chooseAllBranches() {
  clickOption("branchSelect", 0);
}

afterEach(() => {
  dropViews();
  vi.restoreAllMocks();
});

describe("Branches shown on load", () => {
  const choices: [string, GGL.BranchesOnLoad | undefined, boolean, string[] | null][] = [
    ["the extension setting, off", undefined, false, null],
    ["the extension setting, on", undefined, true, ["main"]],
    [
      "all branches, setting off",
      { mode: "all", names: [], includeCheckedOut: false },
      false,
      null
    ],
    ["all branches, setting on", { mode: "all", names: [], includeCheckedOut: false }, true, null],
    [
      "these branches, setting off",
      selectedSetting(["dev", "origin/main"]),
      false,
      ["dev", "remotes/origin/main"]
    ],
    ["these branches, setting on", selectedSetting(["dev"], true), true, ["dev", "main"]]
  ];

  it.each(choices)("starts with %s", async (_name, branchesOnLoad, showCurrent, expected) => {
    const mock = await boot({ branchesOnLoad }, { showCurrent });

    expect(answer(mock)).toEqual(expected);
  });

  it("adds no checked-out branch for a detached HEAD", async () => {
    const mock = await boot({ branchesOnLoad: selectedSetting(["dev"], true) });

    expect(answer(mock, { branches: BRANCHES, head: null })).toEqual(["dev"]);
  });

  it("skips a deleted branch, and shows all when the selection is gone later", async () => {
    const mock = await boot(
      { branchesOnLoad: selectedSetting(["gone", "dev"]) },
      { showCurrent: true }
    );
    expect(answer(mock)).toEqual(["dev"]);

    refresh();

    expect(answer(mock, { branches: ["main"], head: "main" })).toBeNull();
  });

  it("skips a branch of a hidden remote, which the host does not list", async () => {
    const mock = await boot({
      branchesOnLoad: selectedSetting(["origin/main", "dev"]),
      hiddenRemotes: ["origin"]
    });
    expect(latest(mock, "loadBranches").hiddenRemotes).toEqual(["origin"]);

    expect(answer(mock, { branches: ["main", "dev"], head: "main" })).toEqual(["dev"]);
  });

  it("keeps what the user chose after a refresh", async () => {
    const mock = await boot({ branchesOnLoad: selectedSetting(["dev"]) });
    answer(mock);
    chooseAllBranches();

    refresh();

    expect(answer(mock)).toBeNull();
  });

  it("does not follow a later checkout on refresh", async () => {
    const mock = await boot({ branchesOnLoad: selectedSetting([], true) });
    expect(answer(mock)).toEqual(["main"]);

    refresh();

    expect(answer(mock, { branches: BRANCHES, head: "dev" })).toEqual(["main"]);
  });

  it("keeps what the user chose in a restored tab", async () => {
    const branchesOnLoad = selectedSetting(["dev"]);
    const first = await boot({ branchesOnLoad });
    answer(first);
    chooseAllBranches();

    const restored = await boot({ branchesOnLoad }, { saved: first.getState() ?? undefined });

    expect(answer(restored)).toBeNull();
  });

  it("still applies to a tab that was saved before its first load", async () => {
    const branchesOnLoad = selectedSetting(["dev"]);
    const first = await boot({ branchesOnLoad });

    const restored = await boot({ branchesOnLoad }, { saved: first.getState() ?? undefined });

    expect(answer(restored)).toEqual(["dev"]);
  });

  it("works with old stored settings and an old saved tab", async () => {
    const first = await boot();
    answer(first);
    const saved = { ...(first.getState() as WebViewState) };
    delete saved.branchChoices;

    const restored = await boot({}, { saved });

    expect(answer(restored)).toBeNull();
  });
});

describe("Branches shown on load, across repositories", () => {
  const repos = (): GGL.GitRepoSet => ({
    [REPO]: { columnWidths: null, branchesOnLoad: selectedSetting(["dev"]) },
    [OTHER_REPO]: { columnWidths: null }
  });
  /** The repository dropdown lists the two in this order. */
  const chooseRepo = (index: number) => clickOption("repoSelect", index);

  it("keeps the choice made in a repository that is opened again", async () => {
    const mock = await boot({}, { repos: repos() });
    expect(answer(mock)).toEqual(["dev"]);
    chooseAllBranches();

    chooseRepo(1);
    expect(answer(mock)).toBeNull();
    chooseRepo(0);

    expect(answer(mock)).toBeNull();
  });

  it("keeps it when the host switches the repository", async () => {
    const set = repos();
    const mock = await boot({}, { repos: set });
    answer(mock);
    chooseAllBranches();

    receive({ command: "loadRepos", repos: set, lastActiveRepo: OTHER_REPO });
    answer(mock);
    receive({ command: "loadRepos", repos: set, lastActiveRepo: REPO });

    expect(answer(mock)).toBeNull();
  });

  it("starts a repository without the setting afresh, as before", async () => {
    const mock = await boot({}, { repos: repos(), showCurrent: true });
    answer(mock);
    chooseRepo(1);
    expect(answer(mock)).toEqual(["main"]);
    chooseAllBranches();

    chooseRepo(0);
    answer(mock);
    chooseRepo(1);

    expect(answer(mock)).toEqual(["main"]);
  });
});

describe("Branches shown on load, in the repository settings", () => {
  const openSettings = () => document.getElementById("settingsBtn")?.click();
  const mode = () => document.getElementById("settingsBranchesOnLoad") as HTMLSelectElement;
  const names = () => document.getElementById("settingsBranchesOnLoadNames") as HTMLInputElement;
  const checkedOut = () =>
    document.getElementById("settingsBranchesOnLoadHead") as HTMLInputElement;
  const choose = (value: string) => {
    mode().value = value;
    mode().dispatchEvent(new Event("change"));
  };
  const saved = (mock: VscodeMock) => latest(mock, "saveRepoState").state.branchesOnLoad;

  it("saves the choice, the names and the box, without reloading the graph", async () => {
    const mock = await boot();
    answer(mock);
    openSettings();
    expect(mode().value).toBe("default");
    expect(names()).toBeNull();
    mock.clearMessages();

    choose("selected");
    names().value = "dev, origin/main,";
    names().dispatchEvent(new Event("input"));
    checkedOut().checked = true;
    checkedOut().dispatchEvent(new Event("change"));

    expect(saved(mock)).toEqual(selectedSetting(["dev", "origin/main"], true));
    expect(mock.sentMessages.filter((sent) => sent.command === "loadCommits")).toEqual([]);
  });

  it("keeps the names through all branches, and forgets the setting on the default", async () => {
    const mock = await boot({ branchesOnLoad: selectedSetting(["dev"]) });
    answer(mock);
    openSettings();
    expect(names().value).toBe("dev");

    choose("all");
    expect(names()).toBeNull();
    choose("selected");
    expect(names().value).toBe("dev");

    choose("default");
    expect(latest(mock, "saveRepoState").state).not.toHaveProperty("branchesOnLoad");
  });

  it("keeps the focus and the caret in the name field when the widget is redrawn", async () => {
    const mock = await boot({ branchesOnLoad: selectedSetting(["dev"]) });
    answer(mock);
    openSettings();
    names().focus();
    names().setSelectionRange(1, 1);

    refresh();
    answer(mock);

    expect(document.activeElement).toBe(names());
    expect(names().selectionStart).toBe(1);
  });
});
