// SPDX-License-Identifier: AGPL-3.0-or-later
import { afterEach, beforeEach, describe, expect, it, type MockInstance, vi } from "vitest";

import type { GitCommitNode, GitRepoInfo } from "@/backend/types";
import { DEFAULT_CONTEXT_MENU_ACTIONS_VISIBILITY } from "@/contextMenuVisibility";
import { getWebviewLocalizedStrings } from "@/extension/webviewL10n";
import type * as GGL from "@/types";

import { createVscodeMock, receive, setupHtml } from "./setup";

// Each boot imports a new page module. Remove the previous page's global
// listeners as a real document replacement does; otherwise an old instance also
// answers the broadcast `showCommit` against its detached table.
let listeners: MockInstance<typeof window.addEventListener>;
beforeEach(() => {
  listeners = vi.spyOn(window, "addEventListener");
});
afterEach(() => {
  window.dispatchEvent(new Event("pagehide"));
  for (const [type, listener, options] of listeners.mock.calls) {
    window.removeEventListener(type, listener, options);
  }
  listeners.mockRestore();
});

/**
 * "Show Commit in Graph" from the Blame and Reflog tabs reaches the graph as a
 * `showCommit` message. A commit the loaded page does not hold used to get one
 * reload of the same first page, then an error. The graph now reads bigger
 * pages until the commit is in one, and draws only the last.
 */

const strings = getWebviewLocalizedStrings();
const REPO = "/workspace/reveal";
const FIRST_PAGE = 5;

const hashOf = (index: number) => index.toString(16).padStart(40, "0");

/** A straight history of `count` commits, newest first, `hashOf(0)` being HEAD. */
function history(count: number): GitCommitNode[] {
  return Array.from({ length: count }, (_, index) => ({
    hash: hashOf(index),
    parentHashes: index + 1 < count ? [hashOf(index + 1)] : [],
    author: "Alice",
    email: "alice@example.test",
    date: 1_000 - index,
    message: `Commit ${index}`,
    refs: index === 0 ? [{ hash: hashOf(0), name: "main", type: "head" as const }] : []
  }));
}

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
  graphColors: ["oklch(59% 0.21 255)"],
  graphFontSize: 13,
  graphRowHeight: 24,
  graphStyle: "rounded",
  revealHighlightColor: "oklch(68% 0.16 245)",
  customBranchGlobPatterns: [],
  includeReflog: false,
  includeOtherRefs: false,
  includeUnreachableCommits: false,
  initialLoadCommits: FIRST_PAGE,
  loadMoreCommits: FIRST_PAGE,
  muteCommitsNotAncestorsOfHead: false,
  muteMergeCommits: false,
  boldCheckedOutCommit: false,
  showWorktreeChanges: false,
  fetchTagsByDefault: true,
  showTagRemotes: "origin",
  worktreePathTemplate: "",
  mergeNoFastForward: true,
  pullBranchNoFastForward: false,
  createBranchCheckout: true,
  lastActiveRepo: REPO,
  onlyFollowFirstParent: false,
  repos: { [REPO]: { columnWidths: null } },
  repoLayout: { worktrees: {}, outside: [] },
  showCurrentBranchByDefault: false,
  showRemoteBranches: true,
  showStashes: true,
  stashDisplay: "both",
  showTags: true,
  shortHashLength: 8,
  language: "en",
  languages: [{ id: "en", label: "English" }]
};

/**
 * Boots the real graph against a repository of `all`, answering its loads the
 * way the backend does: the first `maxCommits` commits, and whether more exist.
 */
async function bootGraph(all: GitCommitNode[]) {
  vi.resetModules();
  setupHtml(viewState);
  const vscodeMock = createVscodeMock();
  (globalThis as unknown as { viewState: GGL.GitGraphViewState }).viewState = viewState;
  (globalThis as unknown as { l10n: typeof strings }).l10n = strings;
  await import("@/webview/main");

  const latest = <K extends GGL.RequestMessage["command"]>(command: K) => {
    const message = [...vscodeMock.sentMessages].reverse().find((m) => m.command === command);
    if (message === undefined) throw new Error(`Missing request ${command}`);
    return message as Extract<GGL.RequestMessage, { command: K }>;
  };
  const loads = () => vscodeMock.sentMessages.filter((m) => m.command === "loadCommits").length;
  /**
   * Answers the newest `loadCommits` request, returning the page size it asked
   * for. An `endless` repository always says there is more, and `hide` keeps one
   * commit out of the page.
   */
  const answerLoad = (options: { endless?: boolean; hide?: string } = {}) => {
    const request = latest("loadCommits");
    receive({
      command: "loadCommits",
      requestId: request.requestId,
      commits: all.slice(0, request.maxCommits).filter((c) => c.hash !== options.hide),
      head: all[0].hash,
      moreCommitsAvailable: options.endless === true || all.length > request.maxCommits,
      hard: true,
      error: null
    });
    return request.maxCommits;
  };

  const repoInfo: GitRepoInfo = {
    isRepo: true,
    head: "main",
    headCommit: all[0].hash,
    authors: ["Alice"],
    tags: [],
    remotes: [],
    stashes: [],
    stashCount: 0,
    config: {
      userName: { local: "Alice", global: null },
      userEmail: { local: "alice@example.test", global: null }
    }
  };
  receive({
    command: "loadRepoInfo",
    requestId: latest("loadRepoInfo").requestId,
    repoInfo,
    error: null
  });
  receive({
    command: "loadBranches",
    requestId: latest("loadBranches").requestId,
    branches: ["main"],
    head: "main",
    hard: true,
    isRepo: true,
    error: null,
    worktrees: [],
    upstreams: {}
  });
  answerLoad();
  return { answerLoad, latest, loads };
}

const showCommit = (commitHash: string) =>
  receive({ command: "showCommit", repo: REPO, commitHash, enable: null });
const row = (hash: string) => document.querySelector<HTMLElement>(`tr.commit[data-hash="${hash}"]`);
const drawnRows = () => document.querySelectorAll("tr.commit").length;
const dialogText = () => document.getElementById("dialog")?.textContent ?? "";

describe("Show Commit in Graph for a commit the graph has not loaded", () => {
  it("reveals a commit that is already loaded without reloading anything", async () => {
    const { loads } = await bootGraph(history(40));
    const before = loads();

    showCommit(hashOf(2));

    expect(loads()).toBe(before);
    expect(row(hashOf(2))?.classList.contains("blinking")).toBe(true);
  });

  it("reads bigger pages until the commit is in one, and draws only the last", async () => {
    const all = history(40);
    const target = hashOf(30);
    const { answerLoad, loads } = await bootGraph(all);
    expect(drawnRows()).toBe(FIRST_PAGE);
    expect(row(target)).toBeNull();
    const before = loads();

    showCommit(target);
    // The first reload is at the size the graph already has, with filters cleared.
    expect(loads()).toBe(before + 1);

    // Each answer that lacks the commit is followed by a request for a page at
    // least twice as big, and nothing is drawn in between but the loading state.
    const asked: number[] = [];
    for (let step = 0; step < 6 && row(target) === null && drawnRows() === 0; step++) {
      asked.push(answerLoad());
      if (row(target) === null) {
        expect(document.getElementById("loadingHeader")).not.toBeNull();
        expect(drawnRows()).toBe(0);
      }
    }

    expect(asked).toEqual([5, 10, 20, 40]);
    expect(row(target)?.classList.contains("blinking")).toBe(true);
    expect(drawnRows()).toBe(40);
    expect(dialogText()).not.toContain(strings.unableToShowSearchResult);
  });

  it("says so, and stops asking, when the commit is not in the repository's view at all", async () => {
    const all = history(12);
    const { answerLoad, loads } = await bootGraph(all);

    showCommit(hashOf(99));
    const asked: number[] = [];
    for (let step = 0; step < 6 && document.getElementById("loadingHeader") !== null; step++) {
      asked.push(answerLoad());
    }

    // 5 and 10 leave commits unread, so each asks for more; 20 holds all twelve.
    expect(asked).toEqual([5, 10, 20]);
    const total = loads();
    expect(drawnRows()).toBe(12);
    expect(dialogText()).toContain(strings.unableToShowSearchResult);
    // Nothing keeps asking once everything has been read.
    expect(loads()).toBe(total);
  });

  /** Reads pages that never hold `hash`, in an endless repository, until the graph asks. */
  const readUntilAsked = (answer: (options: { endless: boolean; hide: string }) => number) => {
    const asked: number[] = [];
    const hash = hashOf(11);
    for (let step = 0; step < 40 && !dialogText().includes("commits back"); step++) {
      asked.push(answer({ endless: true, hide: hash }));
    }
    return asked;
  };
  const ASKED_AT = (50_000).toLocaleString();

  it("asks before reading past the ceiling, and draws nothing while it waits", async () => {
    const { answerLoad, loads } = await bootGraph(history(12));

    showCommit(hashOf(11));
    const asked = readUntilAsked(answerLoad);

    // The page doubles from 5 up to 40,960, and the next step is cut to the ceiling.
    expect(asked.slice(-2)).toEqual([40_960, 50_000]);
    expect(dialogText()).toContain(strings.dialogRevealSearchFurther.replace("{0}", ASKED_AT));
    expect(document.getElementById("loadingHeader")).not.toBeNull();
    expect(drawnRows()).toBe(0);
    // Nothing is read while the question is open.
    const total = loads();
    expect(loads()).toBe(total);
  });

  it("reads further after a yes, asking again at twice the size", async () => {
    const { answerLoad, latest } = await bootGraph(history(12));
    showCommit(hashOf(11));
    readUntilAsked(answerLoad);

    document.getElementById("dialogAction")?.click();
    expect(latest("loadCommits").maxCommits).toBe(100_000);
    answerLoad({ endless: true, hide: hashOf(11) });
    expect(dialogText()).toContain(
      strings.dialogRevealSearchFurther.replace("{0}", (100_000).toLocaleString())
    );
  });

  it("reveals the commit when a yes reaches it", async () => {
    const { answerLoad } = await bootGraph(history(12));
    showCommit(hashOf(11));
    readUntilAsked(answerLoad);

    document.getElementById("dialogAction")?.click();
    answerLoad({ endless: false });

    expect(row(hashOf(11))?.classList.contains("blinking")).toBe(true);
    expect(dialogText()).not.toContain(strings.unableToShowSearchResult);
  });

  it.each([
    ["Cancel", () => document.getElementById("dialogDismiss")?.click()],
    ["Escape", () => document.dispatchEvent(new KeyboardEvent("keyup", { key: "Escape" }))]
  ])("goes back to the graph as it was after %s", async (_name, decline) => {
    const { answerLoad, latest, loads } = await bootGraph(history(12));
    showCommit(hashOf(11));
    readUntilAsked(answerLoad);
    const before = loads();

    decline();
    // The size from before the reveal, not the one it had grown to.
    expect(loads()).toBe(before + 1);
    expect(latest("loadCommits").maxCommits).toBe(FIRST_PAGE);
    answerLoad({ endless: false });

    expect(drawnRows()).toBe(FIRST_PAGE);
    expect(dialogText()).not.toContain(strings.unableToShowSearchResult);
    expect(dialogText()).not.toContain("commits back");
  });
});
