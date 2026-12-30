// SPDX-License-Identifier: AGPL-3.0-or-later

import { beforeEach, describe, expect, it, vi } from "vitest";

import type { GitCommitNode, GitOperationStateResult, GitRepoInfo } from "@/backend/types";
import { DEFAULT_CONTEXT_MENU_ACTIONS_VISIBILITY } from "@/contextMenuVisibility";
import type * as GGL from "@/types";

import { createVscodeMock, receive, setupHtml } from "./setup";

/**
 * The multi-merge's two entry points (MM3), its dialogs and its banner, in
 * the real webview: what each sends to the extension host, never Git.
 */

const REPO = "/workspace/multi-merge";
const DEP_A = "aaaa000000000000000000000000000000000001";
const DEP_B = "bbbb000000000000000000000000000000000002";
const BRANCH_ITEM = "Multi-Merge into This Branch\u2026";
const SELECTION_ITEM = "Multi-Merge Selected Commits\u2026";
const viewState: GGL.GitGraphViewState = {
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
  initialLoadCommits: 250,
  lastActiveRepo: null,
  loadMoreCommits: 750,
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

function commit(hash: string, parents: string[], refs: GitCommitNode["refs"]): GitCommitNode {
  return {
    hash,
    parentHashes: parents,
    author: "Alice",
    email: "alice@example.com",
    date: 1_700_000_000,
    message: `subject of ${hash.slice(0, 4)}`,
    refs
  };
}

const commits = [
  commit("head123", ["root123"], [{ hash: "head123", name: "main", type: "head" }]),
  commit(
    DEP_A,
    ["root123"],
    [
      { hash: DEP_A, name: "origin/dep-a", type: "remote" },
      { hash: DEP_A, name: "origin/HEAD", type: "remote" }
    ]
  ),
  commit(DEP_B, ["root123"], []),
  commit("feat123", ["root123"], [{ hash: "feat123", name: "feature", type: "head" }]),
  commit("root123", [], [])
];

const repoInfo: GitRepoInfo = {
  isRepo: true,
  head: "main",
  headCommit: "head123",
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

function latestRequest<T extends GGL.RequestMessage["command"]>(
  messages: GGL.RequestMessage[],
  command: T
): Extract<GGL.RequestMessage, { command: T }> {
  const message = messages.findLast((candidate) => candidate.command === command);
  if (message === undefined) throw new Error(`Missing ${command} request`);
  return message as Extract<GGL.RequestMessage, { command: T }>;
}

async function boot(state = viewState) {
  const vscode = createVscodeMock();
  setupHtml(state);
  // The test page has no banner slot of its own; the real one sits in #topBar.
  const bannerSlot = document.createElement("div");
  bannerSlot.id = "rebaseBannerSlot";
  document.getElementById("topBar")?.appendChild(bannerSlot);
  await import("@/webview/main");
  receive({
    command: "loadRepoInfo",
    requestId: latestRequest(vscode.sentMessages, "loadRepoInfo").requestId,
    repoInfo,
    error: null
  });
  receive({
    command: "loadBranches",
    requestId: latestRequest(vscode.sentMessages, "loadBranches").requestId,
    branches: ["main", "feature", "remotes/origin/HEAD", "remotes/origin/dep-a"],
    head: "main",
    hard: true,
    isRepo: true,
    error: null,
    worktrees: [],
    upstreams: {}
  });
  receive({
    command: "loadCommits",
    requestId: latestRequest(vscode.sentMessages, "loadCommits").requestId,
    commits,
    head: "head123",
    moreCommitsAvailable: false,
    hard: true,
    error: null
  });
  return vscode;
}

function row(hash: string): HTMLElement {
  const element = document.querySelector<HTMLElement>(`tr[data-hash="${hash}"]`);
  if (element === null) throw new Error(`Missing row ${hash}`);
  return element;
}

function menuItem(label: string) {
  return Array.from(document.querySelectorAll<HTMLElement>("#contextMenu .contextMenuItem")).find(
    (item) => item.textContent === label
  );
}

function openBranchMenu(name: string) {
  const ref = Array.from(document.querySelectorAll<HTMLElement>(".gitRef.head")).find(
    (elem) => elem.textContent?.trim() === name
  );
  if (ref === undefined) throw new Error(`Missing branch label ${name}`);
  ref.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true }));
}

function checklistRows(): HTMLLabelElement[] {
  return Array.from(document.querySelectorAll<HTMLLabelElement>("#dialog .dialogChecklistRow"));
}

function tick(name: string) {
  const box = checklistRows()
    .find((label) => label.textContent === name)
    ?.querySelector<HTMLInputElement>("input");
  if (box === undefined || box === null) throw new Error(`Missing option ${name}`);
  box.click();
}

function note(): string {
  return document.querySelector("#dialog .dialogFormNote")?.textContent ?? "";
}

/** Picks a "Merge as" option (MM5) the way a user does: the select changes. */
function chooseMode(
  inputId: string,
  mode: string,
  expectedOptions = ["A chain of merges", "One octopus merge"]
) {
  const select = document.getElementById(inputId) as HTMLSelectElement | null;
  if (select === null) throw new Error(`Missing select ${inputId}`);
  expect(Array.from(select.options).map((option) => option.textContent)).toEqual(expectedOptions);
  select.value = mode;
  select.dispatchEvent(new Event("change", { bubbles: true }));
}

/** The "Sort by" select (MM6) at the given place among the dialog's inputs. */
function dateSelect(index: number): HTMLSelectElement {
  const select = document.getElementById(`dialogInput${index}`) as HTMLSelectElement | null;
  if (select === null) throw new Error(`Missing select ${index}`);
  return select;
}

function toggleCheckbox(inputId: string) {
  const box = document.getElementById(inputId) as HTMLInputElement | null;
  if (box === null) throw new Error(`Missing checkbox ${inputId}`);
  box.click();
}

function operationState(
  vscode: ReturnType<typeof createVscodeMock>,
  overrides: Partial<GitOperationStateResult>
) {
  receive({
    command: "operationState",
    requestId: latestRequest(vscode.sentMessages, "operationState").requestId,
    repo: REPO,
    kind: "merge",
    rebase: null,
    conflictFiles: [],
    error: null,
    ...overrides
  });
}

beforeEach(() => vi.resetModules());

describe("multi-merge from the branch menu", () => {
  it("offers every other branch, waits for two, and sends them as branch sources", async () => {
    const vscode = await boot();
    openBranchMenu("main");
    menuItem(BRANCH_ITEM)?.click();

    expect(checklistRows().map((label) => label.textContent)).toEqual(["feature", "origin/dep-a"]);
    expect(document.getElementById("dialog")?.className).toBe("active noInput");
    expect(note()).toBe("Tick at least two branches to merge.");

    tick("feature");
    tick("origin/dep-a");
    expect(document.getElementById("dialog")?.className).toBe("active");
    expect(note()).toContain("The 2 branches are merged oldest first");
    expect(note()).toContain("then main is fast-forwarded");

    document.getElementById("dialogAction")?.click();
    expect(latestRequest(vscode.sentMessages, "multiMerge")).toEqual({
      command: "multiMerge",
      repo: REPO,
      target: "main",
      sources: [
        { kind: "branch", name: "feature", remote: false },
        { kind: "branch", name: "origin/dep-a", remote: true }
      ],
      mode: "chain",
      dateType: "Commit Date"
    });
  });

  it("sends octopus mode when chosen, and says what it writes (MM5)", async () => {
    const vscode = await boot();
    openBranchMenu("main");
    menuItem(BRANCH_ITEM)?.click();
    tick("feature");
    tick("origin/dep-a");
    expect((document.getElementById("dialogInput1") as HTMLSelectElement).value).toBe("chain");
    expect(document.getElementById("dialogInputRow2")?.hidden).toBe(true);

    chooseMode("dialogInput1", "octopus");
    expect(document.getElementById("dialogInputRow2")?.hidden).toBe(false);
    expect(note()).toContain(
      "The 2 branches become the parents of one octopus merge commit, oldest first"
    );
    expect(note()).toContain("then main is fast-forwarded to it");

    document.getElementById("dialogAction")?.click();
    const request = latestRequest(vscode.sentMessages, "multiMerge");
    expect(request.mode).toBe("octopus");
    expect(request.reverseOctopus).toBeUndefined();
  });

  it("sends reverseOctopus when ticked in octopus mode and hides it again for chain mode", async () => {
    const vscode = await boot();
    openBranchMenu("main");
    menuItem(BRANCH_ITEM)?.click();
    tick("feature");
    tick("origin/dep-a");

    chooseMode("dialogInput1", "octopus");
    toggleCheckbox("dialogInput2");
    expect(note()).toContain("newest first");

    document.getElementById("dialogAction")?.click();
    expect(latestRequest(vscode.sentMessages, "multiMerge")).toMatchObject({
      mode: "octopus",
      dateType: "Commit Date",
      reverseOctopus: true
    });

    openBranchMenu("main");
    menuItem(BRANCH_ITEM)?.click();
    tick("feature");
    tick("origin/dep-a");
    chooseMode("dialogInput1", "octopus");
    toggleCheckbox("dialogInput2");
    chooseMode("dialogInput1", "chain");
    expect(document.getElementById("dialogInputRow2")?.hidden).toBe(true);
    document.getElementById("dialogAction")?.click();
    const chainRequest = latestRequest(vscode.sentMessages, "multiMerge");
    expect(chainRequest.mode).toBe("chain");
    expect(chainRequest.reverseOctopus).toBeUndefined();
  });

  it("shows the single-lane mode as a third option only when enabled in settings", async () => {
    const vscode = await boot();
    receive({
      command: "updateExtensionSetting",
      key: "git-graph-libre.dialog.multiMerge.showLaneMode",
      status: null,
      settings: [
        {
          key: "git-graph-libre.dialog.multiMerge.showLaneMode",
          configKey: "dialog.multiMerge.showLaneMode",
          title: "Multi-Merge Dialog: Show Single-Lane Mode",
          description: "",
          type: "boolean",
          value: true,
          defaultValue: false,
          scope: "global"
        }
      ]
    });

    openBranchMenu("main");
    menuItem(BRANCH_ITEM)?.click();
    tick("feature");
    tick("origin/dep-a");

    chooseMode("dialogInput1", "lane", [
      "A chain of merges",
      "One octopus merge",
      "A chain of merges (single lane)"
    ]);
    expect(document.getElementById("dialogInputRow2")?.hidden).toBe(true);
    expect(note()).toContain("onto one lane");

    document.getElementById("dialogAction")?.click();
    expect(latestRequest(vscode.sentMessages, "multiMerge")).toMatchObject({
      mode: "lane",
      dateType: "Commit Date"
    });
  });

  it.each([
    ["date", "Commit Date", "Commit date (suggested: this graph uses it)"],
    // Topological order sorts by no date, so the reason must not say that it does.
    ["topo", "Commit Date", "Commit date (suggested: most commonly used)"],
    ["author-date", "Author Date", "Author date (suggested: this graph uses it)"]
  ] as const)(
    "suggests a date for a graph in %s order, and says why (MM6)",
    async (commitOrdering, date, label) => {
      const vscode = await boot({
        ...viewState,
        repos: { [REPO]: { columnWidths: null, commitOrdering } }
      });
      openBranchMenu("main");
      menuItem(BRANCH_ITEM)?.click();
      tick("feature");
      tick("origin/dep-a");

      expect(dateSelect(3).value).toBe(date);
      expect(dateSelect(3).selectedOptions[0].textContent).toBe(label);
      expect(Array.from(dateSelect(3).options, (option) => option.value)).toEqual([
        "Commit Date",
        "Author Date"
      ]);
      document.getElementById("dialogAction")?.click();
      expect(latestRequest(vscode.sentMessages, "multiMerge").dateType).toBe(date);
    }
  );

  it("follows an order picked since the last dialog, and sends another date when chosen (MM6)", async () => {
    // The page writes the picked order into the repository's state, so this test has its own.
    const vscode = await boot({ ...viewState, repos: { [REPO]: { columnWidths: null } } });
    openBranchMenu("main");
    menuItem(BRANCH_ITEM)?.click();
    expect(dateSelect(3).value).toBe("Commit Date");
    document.getElementById("dialogDismiss")?.click();

    document
      .querySelector(".tableColHeader")
      ?.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true }));
    menuItem("Author Date Order")?.click();
    receive({
      command: "loadCommits",
      requestId: latestRequest(vscode.sentMessages, "loadCommits").requestId,
      commits,
      head: "head123",
      moreCommitsAvailable: false,
      hard: true,
      error: null
    });

    openBranchMenu("main");
    menuItem(BRANCH_ITEM)?.click();
    tick("feature");
    tick("origin/dep-a");
    expect(dateSelect(3).value).toBe("Author Date");
    dateSelect(3).value = "Commit Date";
    document.getElementById("dialogAction")?.click();
    expect(latestRequest(vscode.sentMessages, "multiMerge").dateType).toBe("Commit Date");
  });

  it("filters the checklist without confirming the dialog on Enter", async () => {
    const vscode = await boot();
    openBranchMenu("feature");
    menuItem(BRANCH_ITEM)?.click();
    const filter = document.querySelector<HTMLInputElement>("#dialog .dialogChecklistFilter");
    if (filter === null) throw new Error("Missing filter");

    filter.value = "DEP";
    filter.dispatchEvent(new Event("input", { bubbles: true }));
    filter.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));

    expect(checklistRows().map((label) => label.hidden)).toEqual([true, false]);
    expect(checklistRows().map((label) => label.textContent)).toEqual(["main", "origin/dep-a"]);
    expect(vscode.sentMessages.some((message) => message.command === "multiMerge")).toBe(false);
    expect(document.getElementById("dialog")?.classList.contains("active")).toBe(true);
  });

  it("hides the item when its visibility switch is off", async () => {
    await boot({
      ...viewState,
      contextMenuActionsVisibility: {
        ...DEFAULT_CONTEXT_MENU_ACTIONS_VISIBILITY,
        branch: { ...DEFAULT_CONTEXT_MENU_ACTIONS_VISIBILITY.branch, multiMerge: false }
      }
    });
    openBranchMenu("main");
    expect(menuItem("Create Worktree\u2026")).toBeDefined();
    expect(menuItem(BRANCH_ITEM)).toBeUndefined();
  });
});

describe("multi-merge from the multi-selection (MM4)", () => {
  it("sends every selected commit, named by its branch when it has one, into the current branch", async () => {
    const vscode = await boot();
    for (const hash of [DEP_A, DEP_B]) {
      row(hash).dispatchEvent(new MouseEvent("click", { bubbles: true, ctrlKey: true }));
    }
    row(DEP_A).dispatchEvent(new MouseEvent("contextmenu", { bubbles: true }));
    menuItem(SELECTION_ITEM)?.click();

    const items = Array.from(document.querySelectorAll("#dialog .dialogList li")).map(
      (item) => item.textContent
    );
    expect(items).toEqual(["aaaa0000 (origin/dep-a) subject of aaaa", "bbbb0000 subject of bbbb"]);
    expect((document.getElementById("dialogInput1") as HTMLSelectElement).value).toBe("main");
    expect(note()).toContain("then main is fast-forwarded");

    document.getElementById("dialogAction")?.click();
    expect(latestRequest(vscode.sentMessages, "multiMerge")).toEqual({
      command: "multiMerge",
      repo: REPO,
      target: "main",
      sources: [
        { kind: "commit", hash: DEP_A, branch: { name: "origin/dep-a", remote: true } },
        { kind: "commit", hash: DEP_B, branch: null }
      ],
      mode: "chain",
      dateType: "Commit Date"
    });
  });

  it("sends the selected commits as one octopus merge when chosen (MM5)", async () => {
    const vscode = await boot();
    for (const hash of [DEP_A, DEP_B]) {
      row(hash).dispatchEvent(new MouseEvent("click", { bubbles: true, ctrlKey: true }));
    }
    row(DEP_A).dispatchEvent(new MouseEvent("contextmenu", { bubbles: true }));
    menuItem(SELECTION_ITEM)?.click();
    expect(document.getElementById("dialogInputRow3")?.hidden).toBe(true);

    chooseMode("dialogInput2", "octopus");
    expect(document.getElementById("dialogInputRow3")?.hidden).toBe(false);
    expect(note()).toContain(
      "The commits become the parents of one octopus merge commit, oldest first"
    );
    expect(note()).toContain("then main is fast-forwarded to it");

    toggleCheckbox("dialogInput3");
    expect(note()).toContain(
      "The commits become the parents of one octopus merge commit, newest first"
    );
    expect(dateSelect(4).value).toBe("Commit Date");
    dateSelect(4).value = "Author Date";

    document.getElementById("dialogAction")?.click();
    const request = latestRequest(vscode.sentMessages, "multiMerge");
    expect(request.mode).toBe("octopus");
    expect(request.reverseOctopus).toBe(true);
    expect(request.dateType).toBe("Author Date");
    expect(request.target).toBe("main");
  });

  it("offers single-lane mode in the selected-commits dialog when enabled", async () => {
    const vscode = await boot({ ...viewState, multiMergeShowLaneMode: true });
    for (const hash of [DEP_A, DEP_B]) {
      row(hash).dispatchEvent(new MouseEvent("click", { bubbles: true, ctrlKey: true }));
    }
    row(DEP_A).dispatchEvent(new MouseEvent("contextmenu", { bubbles: true }));
    menuItem(SELECTION_ITEM)?.click();

    chooseMode("dialogInput2", "lane", [
      "A chain of merges",
      "One octopus merge",
      "A chain of merges (single lane)"
    ]);
    expect(note()).toContain("onto one lane");

    document.getElementById("dialogAction")?.click();
    expect(latestRequest(vscode.sentMessages, "multiMerge")).toMatchObject({
      mode: "lane",
      dateType: "Commit Date",
      target: "main"
    });
  });

  it("is not offered for a single selected commit", async () => {
    await boot();
    row(DEP_A).dispatchEvent(new MouseEvent("contextmenu", { bubbles: true }));
    expect(menuItem("Copy Commit Hash to Clipboard")).toBeDefined();
    expect(menuItem(SELECTION_ITEM)).toBeUndefined();
  });
});

describe("the stopped multi-merge's banner", () => {
  it("names the merge it stopped on and holds Continue while conflicts remain", async () => {
    const vscode = await boot();
    operationState(vscode, {
      conflictFiles: ["a.txt"],
      multiMerge: {
        target: "main",
        phase: "conflict",
        step: 1,
        total: 2,
        merging: { kind: "remote", name: "origin/dep-a" },
        octopus: false,
        mergeInProgress: true
      }
    });

    const banner = document.querySelector<HTMLElement>("#rebaseBannerSlot .multiMergeBanner");
    expect(banner?.querySelector(".rebaseBannerText")?.textContent).toBe(
      "Multi-merge into main: merging origin/dep-a (1 of 2)"
    );
    expect(banner?.querySelector<HTMLButtonElement>('[data-action="continue"]')?.disabled).toBe(
      true
    );
    expect(banner?.querySelector('[data-action="skip"]')).toBeNull();
  });

  it("names an octopus merge's stop as such (MM5)", async () => {
    const vscode = await boot();
    operationState(vscode, {
      conflictFiles: ["a.txt"],
      multiMerge: {
        target: "main",
        phase: "conflict",
        step: 1,
        total: 3,
        merging: { kind: "branch", name: "feature" },
        octopus: true,
        mergeInProgress: true
      }
    });

    expect(
      document.querySelector("#rebaseBannerSlot .multiMergeBanner .rebaseBannerText")?.textContent
    ).toBe("Octopus merge into main: merging feature (1 of 3)");
  });

  it("continues a resolved merge and aborts after confirmation", async () => {
    const vscode = await boot();
    operationState(vscode, {
      multiMerge: {
        target: "main",
        phase: "conflict",
        step: 2,
        total: 2,
        merging: { kind: "commit", name: DEP_B },
        octopus: false,
        mergeInProgress: true
      }
    });
    const slot = document.getElementById("rebaseBannerSlot");
    expect(slot?.querySelector(".rebaseBannerText")?.textContent).toBe(
      "Multi-merge into main: merging bbbb0000 (2 of 2)"
    );

    slot?.querySelector<HTMLButtonElement>('[data-action="continue"]')?.click();
    expect(latestRequest(vscode.sentMessages, "continueMultiMerge")).toEqual({
      command: "continueMultiMerge",
      repo: REPO
    });
    receive({ command: "continueMultiMerge", status: "Unmerged paths remain." });

    slot?.querySelector<HTMLButtonElement>('[data-action="abort"]')?.click();
    expect(vscode.sentMessages.some((message) => message.command === "abortMultiMerge")).toBe(
      false
    );
    document.getElementById("dialogAction")?.click();
    expect(latestRequest(vscode.sentMessages, "abortMultiMerge")).toEqual({
      command: "abortMultiMerge",
      repo: REPO
    });
  });
});
