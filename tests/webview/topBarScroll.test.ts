// SPDX-License-Identifier: AGPL-3.0-or-later

import { afterEach, describe, expect, it, vi } from "vitest";

import type { GitCommitDetails, GitCommitNode, GitRepoInfo } from "@/backend/types";
import { DEFAULT_CONTEXT_MENU_ACTIONS_VISIBILITY } from "@/contextMenuVisibility";
import type * as GGL from "@/types";
import { COMMIT_DETAILS_DEFAULT_HEIGHT } from "@/webview/commitDetailsView";
import { setStatusStrip } from "@/webview/statusStrip";

import { createVscodeMock, receive, setupHtml } from "./setup";

const REPO = "/workspace/topbar-scroll-repo";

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
  graphColors: ["oklch(59% 0.21 245)"],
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
  showTagRemotes: "off",
  mergeNoFastForward: true,
  pullBranchNoFastForward: false,
  createBranchCheckout: true,
  onlyFollowFirstParent: false,
  repos: { [REPO]: { columnWidths: null } },
  showCurrentBranchByDefault: false,
  showRemoteBranches: true,
  showStashes: true,
  stashDisplay: "both",
  showTags: true,
  shortHashLength: 8,
  language: "en",
  languages: [{ id: "en", label: "English" }]
};

const defaultCommits: GitCommitNode[] = [
  {
    hash: "abc12300",
    parentHashes: ["def45600"],
    author: "Alice",
    email: "alice@example.com",
    date: 1_700_000_000,
    message: "Head commit",
    refs: [{ hash: "abc12300", name: "main", type: "head" }]
  },
  {
    hash: "def45600",
    parentHashes: [],
    author: "Bob",
    email: "bob@example.com",
    date: 1_699_000_000,
    message: "Base commit",
    refs: []
  }
];

const sampleRepoInfo: GitRepoInfo = {
  isRepo: true,
  head: "main",
  headCommit: "abc12300",
  authors: ["Alice", "Bob"],
  tags: [],
  remotes: [],
  stashes: [
    {
      index: 0,
      ref: "stash@{0}",
      hash: "stash001",
      message: "WIP on main",
      date: 1_700_000_100,
      sourceHash: "abc12300"
    }
  ],
  stashCount: 1,
  config: {
    userName: { local: null, global: null },
    userEmail: { local: null, global: null }
  }
};

const sampleCommitDetails: GitCommitDetails = {
  hash: "abc12300",
  parents: ["def45600"],
  author: "Alice",
  email: "alice@example.com",
  authorDate: 1_700_000_000,
  committer: "Alice",
  committerEmail: "alice@example.com",
  committerDate: 1_700_000_000,
  body: "Head commit body",
  fileChanges: [
    {
      oldFilePath: "src/index.ts",
      newFilePath: "src/index.ts",
      type: "M",
      additions: 3,
      deletions: 1
    }
  ]
};

interface BootOptions {
  stripHeight?: number;
  controlsOffsetTop?: number;
  topBarHeight?: number;
  hideStatusStrip?: boolean;
  moreCommitsAvailable?: boolean;
  autoCenterCommitDetailsView?: boolean;
}

const cleanups: Array<() => void> = [];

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

  cleanups.push(() => {
    winSpy.mockRestore();
    docSpy.mockRestore();
    for (const remove of tracked) remove();
  });
}

function setLayout(
  element: HTMLElement,
  metrics: { height?: number; top?: number; clientHeight?: number }
) {
  if (metrics.height !== undefined || metrics.top !== undefined) {
    const current = element.getBoundingClientRect();
    const rect = new DOMRect(0, metrics.top ?? current.top, 0, metrics.height ?? current.height);
    element.getBoundingClientRect = () => rect;
    // Browsers round these two to whole pixels.
    Object.defineProperty(element, "offsetHeight", {
      value: Math.round(rect.height),
      configurable: true
    });
    Object.defineProperty(element, "offsetTop", {
      value: Math.round(rect.top),
      configurable: true
    });
  }
  if (metrics.clientHeight !== undefined) {
    Object.defineProperty(element, "clientHeight", {
      value: metrics.clientHeight,
      configurable: true
    });
  }
}

function setWindowScroll(y: number) {
  Object.defineProperty(window, "scrollY", { value: y, configurable: true });
  Object.defineProperty(window, "pageYOffset", { value: y, configurable: true });
}

function stickyTopVar(): string {
  return document.documentElement.style.getPropertyValue("--ngg-sticky-top");
}

async function flushMicrotasks() {
  await Promise.resolve();
  await Promise.resolve();
}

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

function requireTestElement(id: string): HTMLElement {
  const elem = document.getElementById(id);
  if (elem === null) throw new Error(`Missing #${id}`);
  return elem;
}

function runCleanups() {
  while (cleanups.length > 0) {
    cleanups.pop()?.();
  }
}

afterEach(() => {
  runCleanups();
  vi.restoreAllMocks();
});

async function bootTopBar(options: BootOptions = {}) {
  runCleanups();
  vi.resetModules();
  document.documentElement.style.removeProperty("--ngg-sticky-top");
  setWindowScroll(0);
  Object.defineProperty(window, "innerHeight", { value: 800, configurable: true });
  const scrollToSpy = vi.spyOn(window, "scrollTo").mockImplementation(() => {});

  const viewState: GGL.GitGraphViewState = {
    ...defaultViewState,
    autoCenterCommitDetailsView: options.autoCenterCommitDetailsView ?? true
  };
  const vscodeMock = createVscodeMock();
  setupHtml(viewState);
  trackGlobalListeners();

  const topBar = requireTestElement("topBar");
  const controls = requireTestElement("controls");
  const strip = document.getElementById("statusStrip");

  if (strip !== null) {
    if (options.hideStatusStrip) strip.hidden = true;
    setLayout(strip, { height: options.stripHeight ?? 24 });
  }
  setLayout(controls, { top: options.controlsOffsetTop ?? 144 });
  setLayout(topBar, { height: options.topBarHeight ?? 184 });

  await import("@/webview/main");

  receive({
    command: "loadRepoInfo",
    requestId: latestRequest(vscodeMock.sentMessages, "loadRepoInfo").requestId,
    repoInfo: sampleRepoInfo,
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
    commits: defaultCommits,
    head: "abc12300",
    moreCommitsAvailable: options.moreCommitsAvailable ?? true,
    hard: true,
    error: null
  });
  await flushMicrotasks();

  return {
    topBar,
    controls,
    strip: document.getElementById("statusStrip"),
    vscodeMock,
    scrollToSpy
  };
}

describe("top bar sticky scroll offset", () => {
  it("sets a negative sticky top and pinned --ngg-sticky-top for a ready strip and stashes", async () => {
    const { topBar } = await bootTopBar({
      stripHeight: 24,
      controlsOffsetTop: 144,
      topBarHeight: 184
    });

    expect(topBar.style.top).toBe("-144px");
    expect(stickyTopVar()).toBe("40px");

    // When a rebase banner adds height below #controls, the fold stays the same
    // and only the pinned height grows.
    setLayout(topBar, { height: 220 });
    window.dispatchEvent(new Event("resize"));
    expect(topBar.style.top).toBe("-144px");
    expect(stickyTopVar()).toBe("76px");
  });

  it("keeps fractional heights so the column headers meet the bar at any zoom", async () => {
    // At 150% a 1px border is 0.667px high. Rounding the height up would leave
    // a gap under the toolbar through which the rows show.
    const { topBar, controls } = await bootTopBar({
      stripHeight: 23.75,
      controlsOffsetTop: 23.75,
      topBarHeight: 100.625
    });

    expect(topBar.style.top).toBe("-23.75px");
    expect(stickyTopVar()).toBe("76.875px");

    // Re-measuring while scrolled (where #topBar sits at its negative sticky
    // top and #controls is at y = 0) must cancel the sticky offset rather than
    // adding to the fold and scrolling into the toolbar's own padding.
    setLayout(topBar, { top: -23.75, height: 100.625 });
    setLayout(controls, { top: 0 });
    window.dispatchEvent(new Event("resize"));
    expect(topBar.style.top).toBe("-23.75px");
    expect(stickyTopVar()).toBe("76.875px");

    setStatusStrip("loading", "Refreshing graph");
    await flushMicrotasks();
    expect(topBar.style.top).toBe("0px");
    expect(stickyTopVar()).toBe("100.625px");
  });

  it("recomputes the offset and --ngg-sticky-top when data-state changes on #statusStrip", async () => {
    const { topBar } = await bootTopBar({
      stripHeight: 24,
      controlsOffsetTop: 144,
      topBarHeight: 184
    });

    expect(topBar.style.top).toBe("-144px");
    expect(stickyTopVar()).toBe("40px");

    setStatusStrip("loading", "Refreshing graph");
    await flushMicrotasks();
    expect(topBar.style.top).toBe("-120px");
    expect(stickyTopVar()).toBe("64px");

    setStatusStrip("action", "Pushing Tag...");
    await flushMicrotasks();
    expect(topBar.style.top).toBe("-120px");
    expect(stickyTopVar()).toBe("64px");

    setStatusStrip("error", "Unable to load commit signatures");
    await flushMicrotasks();
    expect(topBar.style.top).toBe("-120px");
    expect(stickyTopVar()).toBe("64px");

    setStatusStrip("ready", "Ready");
    await flushMicrotasks();
    expect(topBar.style.top).toBe("-144px");
    expect(stickyTopVar()).toBe("40px");
  });

  it("keeps the top bar at 0px when busy with no stashes", async () => {
    const { topBar } = await bootTopBar({
      stripHeight: 24,
      controlsOffsetTop: 24,
      topBarHeight: 64
    });

    expect(topBar.style.top).toBe("-24px");
    expect(stickyTopVar()).toBe("40px");

    setStatusStrip("loading", "Refreshing graph");
    await flushMicrotasks();
    expect(topBar.style.top).toBe("0px");
    expect(stickyTopVar()).toBe("64px");
  });

  it("adds no pinned height when #statusStrip is hidden", async () => {
    const { topBar } = await bootTopBar({
      hideStatusStrip: true,
      stripHeight: 0,
      controlsOffsetTop: 120,
      topBarHeight: 160
    });

    expect(topBar.style.top).toBe("-120px");
    expect(stickyTopVar()).toBe("40px");

    // Busy and error states on a hidden strip must never pin it.
    setStatusStrip("loading", "Refreshing graph");
    await flushMicrotasks();
    expect(topBar.style.top).toBe("-120px");
    expect(stickyTopVar()).toBe("40px");

    setStatusStrip("error", "Unable to load commit signatures");
    await flushMicrotasks();
    expect(topBar.style.top).toBe("-120px");
    expect(stickyTopVar()).toBe("40px");

    const hiddenNoStashes = await bootTopBar({
      hideStatusStrip: true,
      stripHeight: 0,
      controlsOffsetTop: 0,
      topBarHeight: 40
    });
    expect(hiddenNoStashes.topBar.style.top).toBe("0px");
    expect(stickyTopVar()).toBe("40px");
  });

  it("handles an absent #statusStrip element without throwing", async () => {
    const { topBar, controls, strip } = await bootTopBar({
      stripHeight: 24,
      controlsOffsetTop: 144,
      topBarHeight: 184
    });
    strip?.remove();
    setLayout(controls, { top: 120 });
    setLayout(topBar, { height: 160 });
    window.dispatchEvent(new Event("resize"));
    expect(topBar.style.top).toBe("-120px");
    expect(stickyTopVar()).toBe("40px");
  });

  it("recomputes through ResizeObserver and when #statusStrip toggles hidden live", async () => {
    const resizeCallbacks: Array<() => void> = [];
    const observed: Element[] = [];
    const originalResizeObserver = globalThis.ResizeObserver;
    globalThis.ResizeObserver = class MockResizeObserver {
      constructor(cb: ResizeObserverCallback) {
        resizeCallbacks.push(() => cb([], this));
      }
      observe(target: Element) {
        observed.push(target);
      }
      unobserve() {}
      disconnect() {}
    };
    try {
      const { topBar, controls, strip } = await bootTopBar({
        stripHeight: 24,
        controlsOffsetTop: 144,
        topBarHeight: 184
      });

      expect(observed).toContain(topBar);
      // One for the top bar, one for the ref badges in the Description column.
      expect(resizeCallbacks).toHaveLength(2);
      expect(topBar.style.top).toBe("-144px");
      expect(stickyTopVar()).toBe("40px");

      setLayout(topBar, { height: 210 });
      for (const trigger of resizeCallbacks) trigger();
      expect(topBar.style.top).toBe("-144px");
      expect(stickyTopVar()).toBe("66px");

      // Live hide while busy: strip stops pinning and contributes 0px.
      setStatusStrip("loading", "Refreshing graph");
      await flushMicrotasks();
      expect(topBar.style.top).toBe("-120px");
      expect(stickyTopVar()).toBe("90px");

      if (strip === null) throw new Error("Missing #statusStrip");
      setLayout(strip, { height: 0 });
      setLayout(controls, { top: 120 });
      setLayout(topBar, { height: 186 });
      strip.hidden = true;
      await flushMicrotasks();
      expect(topBar.style.top).toBe("-120px");
      expect(stickyTopVar()).toBe("66px");
    } finally {
      globalThis.ResizeObserver = originalResizeObserver;
    }
  });

  it("never toggles a scrolled class on #topBar and still auto-loads commits on scroll", async () => {
    const { topBar, vscodeMock } = await bootTopBar({
      stripHeight: 24,
      controlsOffsetTop: 144,
      topBarHeight: 184,
      moreCommitsAvailable: true
    });
    const loadCommitsBefore = vscodeMock.sentMessages.filter(
      (msg) => msg.command === "loadCommits"
    ).length;

    setWindowScroll(200);
    document.dispatchEvent(new Event("scroll"));
    expect(topBar.classList.contains("scrolled")).toBe(false);
    expect(topBar.style.top).toBe("-144px");
    expect(stickyTopVar()).toBe("40px");

    setWindowScroll(0);
    document.dispatchEvent(new Event("scroll"));
    expect(topBar.classList.contains("scrolled")).toBe(false);

    // Scrolling near the bottom still triggers auto-loading more commits.
    setWindowScroll(10_000);
    document.dispatchEvent(new Event("scroll"));
    expect(topBar.classList.contains("scrolled")).toBe(false);
    const loadCommitsAfter = vscodeMock.sentMessages.filter(
      (msg) => msg.command === "loadCommits"
    ).length;
    expect(loadCommitsAfter).toBe(loadCommitsBefore + 1);
  });

  function mockCommitDetailsOffsetTop(value: number) {
    const originalOffsetTop = Object.getOwnPropertyDescriptor(HTMLElement.prototype, "offsetTop");
    Object.defineProperty(HTMLElement.prototype, "offsetTop", {
      configurable: true,
      get(this: HTMLElement) {
        if (this.id === "commitDetails") return value;
        return originalOffsetTop?.get?.call(this) ?? 0;
      }
    });
    cleanups.push(() => {
      if (originalOffsetTop !== undefined) {
        Object.defineProperty(HTMLElement.prototype, "offsetTop", originalOffsetTop);
      }
    });
  }

  function openFirstCommitDetails(scrollToSpy: ReturnType<typeof vi.spyOn>) {
    scrollToSpy.mockClear();
    const firstCommitRow = document.querySelector<HTMLElement>("#commitTable tr.commit");
    if (firstCommitRow === null) throw new Error("Missing commit row");
    firstCommitRow.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    receive({
      command: "commitDetails",
      commitDetails: sampleCommitDetails,
      error: null
    });
    return firstCommitRow;
  }

  it("adds the top-bar fold when centering opened commit details", async () => {
    const detailsOffsetTop = 600;
    const colHeadersHeight = 31;
    const stickyOverlay = 40 + colHeadersHeight;
    const baseCenteredY =
      detailsOffsetTop +
      40 +
      (COMMIT_DETAILS_DEFAULT_HEIGHT + defaultViewState.graphRowHeight) / 2 -
      (800 + stickyOverlay) / 2;

    // No stashes: fold is 24px (ready strip only).
    const noStashes = await bootTopBar({
      stripHeight: 24,
      controlsOffsetTop: 24,
      topBarHeight: 64,
      autoCenterCommitDetailsView: true
    });
    setLayout(requireTestElement("tableColHeaders"), { clientHeight: colHeadersHeight });
    mockCommitDetailsOffsetTop(detailsOffsetTop);
    openFirstCommitDetails(noStashes.scrollToSpy);
    expect(noStashes.scrollToSpy).toHaveBeenLastCalledWith(0, baseCenteredY + 24);

    // With stashes (120px): fold is 144px (24px strip + 120px stash list).
    const withStashes = await bootTopBar({
      stripHeight: 24,
      controlsOffsetTop: 144,
      topBarHeight: 184,
      autoCenterCommitDetailsView: true
    });
    setLayout(requireTestElement("tableColHeaders"), { clientHeight: colHeadersHeight });
    mockCommitDetailsOffsetTop(detailsOffsetTop);
    openFirstCommitDetails(withStashes.scrollToSpy);
    expect(withStashes.scrollToSpy).toHaveBeenLastCalledWith(0, baseCenteredY + 144);
  });

  it("adds the top-bar fold when scrolling an above-viewport commit details row into view", async () => {
    const detailsOffsetTop = 600;
    const colHeadersHeight = 31;
    const stickyOverlay = 40 + colHeadersHeight;
    const baseTopY = detailsOffsetTop - stickyOverlay - 8;

    // No stashes: fold is 24px.
    const noStashes = await bootTopBar({
      stripHeight: 24,
      controlsOffsetTop: 24,
      topBarHeight: 64,
      autoCenterCommitDetailsView: false
    });
    setLayout(requireTestElement("tableColHeaders"), { clientHeight: colHeadersHeight });
    mockCommitDetailsOffsetTop(detailsOffsetTop);
    setWindowScroll(1000);
    openFirstCommitDetails(noStashes.scrollToSpy);
    expect(noStashes.scrollToSpy).toHaveBeenLastCalledWith(0, baseTopY + 24);

    // With stashes (120px): fold is 144px.
    const withStashes = await bootTopBar({
      stripHeight: 24,
      controlsOffsetTop: 144,
      topBarHeight: 184,
      autoCenterCommitDetailsView: false
    });
    setLayout(requireTestElement("tableColHeaders"), { clientHeight: colHeadersHeight });
    mockCommitDetailsOffsetTop(detailsOffsetTop);
    setWindowScroll(1000);
    const firstCommitRow = openFirstCommitDetails(withStashes.scrollToSpy);
    expect(withStashes.scrollToSpy).toHaveBeenLastCalledWith(0, baseTopY + 144);

    // Close details, turn strip busy (fold shrinks by 24px to 120px, pinned
    // sticky overlay grows by 24px to 95px), and re-open.
    firstCommitRow.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    setStatusStrip("loading", "Refreshing graph");
    await flushMicrotasks();

    setWindowScroll(1000);
    openFirstCommitDetails(withStashes.scrollToSpy);
    expect(withStashes.scrollToSpy).toHaveBeenLastCalledWith(
      0,
      detailsOffsetTop + 120 - (64 + colHeadersHeight) - 8
    );
  });

  it("adds the top-bar fold when scrolling a below-viewport commit details row into view", async () => {
    const detailsOffsetTop = 700;
    const colHeadersHeight = 31;
    const baseBottomY = detailsOffsetTop + COMMIT_DETAILS_DEFAULT_HEIGHT - 800 + 48;

    // No stashes: fold is 24px.
    const noStashes = await bootTopBar({
      stripHeight: 24,
      controlsOffsetTop: 24,
      topBarHeight: 64,
      autoCenterCommitDetailsView: false
    });
    setLayout(requireTestElement("tableColHeaders"), { clientHeight: colHeadersHeight });
    mockCommitDetailsOffsetTop(detailsOffsetTop);
    setWindowScroll(0);
    openFirstCommitDetails(noStashes.scrollToSpy);
    expect(noStashes.scrollToSpy).toHaveBeenLastCalledWith(0, baseBottomY + 24);

    // With stashes (120px): fold is 144px.
    const withStashes = await bootTopBar({
      stripHeight: 24,
      controlsOffsetTop: 144,
      topBarHeight: 184,
      autoCenterCommitDetailsView: false
    });
    setLayout(requireTestElement("tableColHeaders"), { clientHeight: colHeadersHeight });
    mockCommitDetailsOffsetTop(detailsOffsetTop);
    setWindowScroll(0);
    openFirstCommitDetails(withStashes.scrollToSpy);
    expect(withStashes.scrollToSpy).toHaveBeenLastCalledWith(0, baseBottomY + 144);
  });
});
