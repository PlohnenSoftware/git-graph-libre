// SPDX-License-Identifier: AGPL-3.0-or-later

import { afterEach, describe, expect, it, vi } from "vitest";
import type { GitCommitNode, GitRemote, GitRepoInfo } from "@/backend/types";
import { DEFAULT_CONTEXT_MENU_ACTIONS_VISIBILITY } from "@/contextMenuVisibility";
import type * as GGL from "@/types";

import { createVscodeMock, receive, setupHtml } from "./setup";

const REPO = "/workspace/add-tag-push-targets-repo";
const SETTING_CONFIG_KEY = "dialog.addTag.showPushTargets";
const SETTING_KEY = `git-graph-libre.${SETTING_CONFIG_KEY}`;

const TWO_REMOTES: GitRemote[] = [
  {
    name: "origin",
    fetchUrls: ["https://example.test/origin.git"],
    pushUrls: ["https://example.test/origin.git"]
  },
  {
    name: "upstream",
    fetchUrls: ["https://example.test/upstream.git"],
    pushUrls: ["https://example.test/upstream.git"]
  }
];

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

type LoadBranchesRequest = Extract<GGL.RequestMessage, { command: "loadBranches" }>;
type LoadCommitsRequest = Extract<GGL.RequestMessage, { command: "loadCommits" }>;
type LoadRepoInfoRequest = Extract<GGL.RequestMessage, { command: "loadRepoInfo" }>;

function makeViewState(addTagShowPushTargets?: boolean): GGL.GitGraphViewState {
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
    ...(addTagShowPushTargets === undefined ? {} : { addTagShowPushTargets }),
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

function receiveShowPushTargetsSetting(value: boolean) {
  receive({
    command: "updateExtensionSetting",
    key: SETTING_KEY,
    status: null,
    settings: [
      {
        key: SETTING_KEY,
        configKey: SETTING_CONFIG_KEY,
        title: SETTING_CONFIG_KEY,
        description: "",
        type: "boolean",
        value,
        defaultValue: false,
        scope: "global"
      }
    ]
  });
}

type TrackedListener = {
  target: EventTarget;
  type: string;
  listener: EventListenerOrEventListenerObject;
  options?: boolean | AddEventListenerOptions;
};

const trackedListeners: TrackedListener[] = [];

function trackGlobalListeners() {
  for (const target of [window, document]) {
    const original = target.addEventListener.bind(target);
    vi.spyOn(target, "addEventListener").mockImplementation((type, listener, options) => {
      if (listener !== null) trackedListeners.push({ target, type, listener, options });
      original(type, listener, options);
    });
  }
}

function cleanupTrackedListeners() {
  for (const { target, type, listener, options } of trackedListeners.splice(0)) {
    target.removeEventListener(type, listener, options);
  }
}

async function bootGraph(opts: { addTagShowPushTargets?: boolean; remotes?: GitRemote[] }) {
  cleanupTrackedListeners();
  vi.restoreAllMocks();
  vi.resetModules();
  vi.spyOn(window, "scrollTo").mockImplementation(() => {});
  trackGlobalListeners();
  const vscodeMock = createVscodeMock();
  setupHtml(makeViewState(opts.addTagShowPushTargets));
  await import("@/webview/main");

  const remotes = opts.remotes ?? TWO_REMOTES;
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

  return { vscodeMock };
}

function openAddTagDialog() {
  const row = document.querySelector<HTMLTableRowElement>('tr.commit[data-hash="abc123"]');
  if (row === null) throw new Error("Missing commit row");
  row.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true }));
  const item = Array.from(document.querySelectorAll("#contextMenu .contextMenuItem")).find((el) =>
    el.textContent?.includes("Add Tag")
  );
  if (item === undefined) throw new Error("Missing Add Tag context menu item");
  item.dispatchEvent(new MouseEvent("click", { bubbles: true }));
}

function setTagName(name: string) {
  const input = document.getElementById("dialogInput0") as HTMLInputElement | null;
  if (input === null) throw new Error("Missing tag name input");
  input.value = name;
  input.dispatchEvent(new KeyboardEvent("keyup", { key: "a" }));
}

function remoteCheckboxes(): HTMLInputElement[] {
  return Array.from(
    document.querySelectorAll<HTMLInputElement>(
      '#dialog .dialogFormCheckbox.grouped > label.checkRow > input[type="checkbox"]'
    )
  );
}

describe("Add Tag opt-in remote push targets", () => {
  afterEach(() => {
    cleanupTrackedListeners();
    vi.restoreAllMocks();
  });

  it("omits remote checkboxes by default even when remotes exist", async () => {
    // No value in the view state at all: the setting's default, false, applies.
    const { vscodeMock } = await bootGraph({});

    openAddTagDialog();

    expect(document.querySelector("#dialog .dialogFormGroup")).toBeNull();
    expect(remoteCheckboxes()).toHaveLength(0);

    setTagName("v1.0.0");
    vscodeMock.clearMessages();
    document.getElementById("dialogAction")?.dispatchEvent(new MouseEvent("click"));

    expect(vscodeMock.sentMessages).toEqual([
      {
        command: "addTag",
        repo: REPO,
        tagName: "v1.0.0",
        commitHash: "abc123",
        lightweight: false,
        message: ""
      }
    ]);
    expect(document.getElementById("actionRunning")).toBeNull();
  });

  it("shows unchecked grouped remote checkboxes when enabled and submits only checked remotes", async () => {
    const { vscodeMock } = await bootGraph({ addTagShowPushTargets: true });

    openAddTagDialog();

    expect(document.querySelector("#dialog .dialogFormGroup")?.textContent).toBe("Remotes");
    const boxes = remoteCheckboxes();
    expect(boxes).toHaveLength(2);
    expect(boxes.map((box) => box.checked)).toEqual([false, false]);
    expect(boxes.map((box) => box.closest("label.checkRow")?.textContent)).toEqual([
      "Push to origin",
      "Push to upstream"
    ]);

    // Submitting with nothing checked stays local-only.
    setTagName("v1.0.1");
    vscodeMock.clearMessages();
    document.getElementById("dialogAction")?.dispatchEvent(new MouseEvent("click"));
    expect(vscodeMock.sentMessages).toEqual([
      {
        command: "addTag",
        repo: REPO,
        tagName: "v1.0.1",
        commitHash: "abc123",
        lightweight: false,
        message: ""
      }
    ]);
    expect(document.getElementById("actionRunning")).toBeNull();

    // Checking only the second remote submits pushToRemotes with that remote.
    openAddTagDialog();
    setTagName("v1.1.0");
    const messageInput = document.getElementById("dialogInput2") as HTMLInputElement | null;
    if (messageInput === null) throw new Error("Missing message input");
    messageInput.value = "Release 1.1.0";
    const secondDialogBoxes = remoteCheckboxes();
    secondDialogBoxes[1].checked = true;

    vscodeMock.clearMessages();
    document.getElementById("dialogAction")?.dispatchEvent(new MouseEvent("click"));

    expect(vscodeMock.sentMessages).toEqual([
      {
        command: "addTag",
        repo: REPO,
        tagName: "v1.1.0",
        commitHash: "abc123",
        lightweight: false,
        message: "Release 1.1.0",
        pushToRemotes: ["upstream"]
      }
    ]);
    expect(document.getElementById("actionRunning")?.textContent).toContain("Pushing Tag");
  });

  it("keeps remote push targets working for lightweight tags", async () => {
    const { vscodeMock } = await bootGraph({ addTagShowPushTargets: true });

    openAddTagDialog();
    setTagName("v1.2.0-lw");
    const tagType = document.getElementById("dialogInput1") as HTMLSelectElement | null;
    if (tagType === null) throw new Error("Missing tag type select");
    tagType.value = "lightweight";
    tagType.dispatchEvent(new Event("change", { bubbles: true }));

    const boxes = remoteCheckboxes();
    expect(boxes).toHaveLength(2);
    expect(boxes.map((box) => box.closest("tr")?.hidden)).toEqual([false, false]);
    boxes[0].checked = true;
    boxes[1].checked = true;

    vscodeMock.clearMessages();
    document.getElementById("dialogAction")?.dispatchEvent(new MouseEvent("click"));

    expect(vscodeMock.sentMessages).toEqual([
      {
        command: "addTag",
        repo: REPO,
        tagName: "v1.2.0-lw",
        commitHash: "abc123",
        lightweight: true,
        pushToRemotes: ["origin", "upstream"]
      }
    ]);
  });

  it("updates live when toggled from the Settings Hub", async () => {
    await bootGraph({ addTagShowPushTargets: false });

    openAddTagDialog();
    expect(remoteCheckboxes()).toHaveLength(0);
    document.getElementById("dialogDismiss")?.dispatchEvent(new MouseEvent("click"));

    receiveShowPushTargetsSetting(true);
    openAddTagDialog();
    expect(remoteCheckboxes()).toHaveLength(2);
    expect(remoteCheckboxes().every((box) => !box.checked)).toBe(true);
    document.getElementById("dialogDismiss")?.dispatchEvent(new MouseEvent("click"));

    receiveShowPushTargetsSetting(false);
    openAddTagDialog();
    expect(remoteCheckboxes()).toHaveLength(0);
    expect(document.querySelector("#dialog .dialogFormGroup")).toBeNull();
  });

  it("shows no remote rows when enabled in a repository with zero remotes", async () => {
    await bootGraph({ addTagShowPushTargets: true, remotes: [] });

    openAddTagDialog();

    expect(document.querySelector("#dialog .dialogFormGroup")).toBeNull();
    expect(remoteCheckboxes()).toHaveLength(0);
  });

  it("refreshes the graph and displays Unable to Push Tag on partial push failure", async () => {
    const { vscodeMock } = await bootGraph({ addTagShowPushTargets: true });

    openAddTagDialog();
    setTagName("v2.0.0");
    remoteCheckboxes()[0].checked = true;
    vscodeMock.clearMessages();
    document.getElementById("dialogAction")?.dispatchEvent(new MouseEvent("click"));

    vscodeMock.clearMessages();
    receive({
      command: "addTag",
      status: "remote rejected refs/tags/v2.0.0",
      pushFailed: true
    });

    // Graph refresh was triggered so the newly created local tag loads.
    const branchesReq = latest(vscodeMock.sentMessages, "loadBranches");
    expect(branchesReq.hard).toBe(true);
    expect(document.getElementById("dialog")?.classList.contains("active")).toBe(true);
    expect(document.querySelector("#dialog .dialogErrorText")?.textContent).toBe(
      "Unable to Push Tag"
    );
    expect(document.querySelector("#dialog .errorReason")?.textContent).toBe(
      "remote rejected refs/tags/v2.0.0"
    );
    expect(document.getElementById("statusStrip")?.dataset.state).toBe("error");

    // Completing the hard refresh renders the new local tag while keeping the error dialog open.
    receive({
      command: "loadBranches",
      requestId: branchesReq.requestId,
      branches: ["main"],
      head: "main",
      hard: true,
      isRepo: true,
      error: null,
      worktrees: [],
      upstreams: {}
    });
    const commitsReq = latest(vscodeMock.sentMessages, "loadCommits");
    receive({
      command: "loadCommits",
      requestId: commitsReq.requestId,
      commits: [
        {
          ...COMMITS[0],
          refs: [
            { hash: "abc123", name: "main", type: "head" },
            { hash: "abc123", name: "v2.0.0", type: "tag" }
          ]
        }
      ],
      head: "abc123",
      moreCommitsAvailable: false,
      hard: true,
      error: null
    });

    expect(document.querySelector('.gitRef.tag[data-name="v2.0.0"]')).not.toBeNull();
    expect(document.getElementById("dialog")?.classList.contains("active")).toBe(true);
    expect(document.querySelector("#dialog .dialogErrorText")?.textContent).toBe(
      "Unable to Push Tag"
    );
  });

  it("displays Unable to Add Tag without refreshing when local creation fails", async () => {
    const { vscodeMock } = await bootGraph({ addTagShowPushTargets: true });

    vscodeMock.clearMessages();
    receive({
      command: "addTag",
      status: "fatal: tag 'v2.0.0' already exists"
    });

    expect(vscodeMock.sentMessages.some((msg) => msg.command === "loadBranches")).toBe(false);
    expect(document.querySelector("#dialog .dialogErrorText")?.textContent).toBe(
      "Unable to Add Tag"
    );
    expect(document.querySelector("#dialog .errorReason")?.textContent).toBe(
      "fatal: tag 'v2.0.0' already exists"
    );
  });

  it("HTML-escapes special characters and preserves $& sequences in remote names", async () => {
    const xssRemote = '<img src=x onerror="alert(1)">';
    const dollarRemote = "prod$&mirror";
    const { vscodeMock } = await bootGraph({
      addTagShowPushTargets: true,
      remotes: [
        {
          name: xssRemote,
          fetchUrls: ["https://example.test/a.git"],
          pushUrls: ["https://example.test/a.git"]
        },
        {
          name: dollarRemote,
          fetchUrls: ["https://example.test/b.git"],
          pushUrls: ["https://example.test/b.git"]
        }
      ]
    });

    openAddTagDialog();

    expect(document.querySelector("#dialog img")).toBeNull();
    const boxes = remoteCheckboxes();
    expect(boxes).toHaveLength(2);
    expect(boxes.map((box) => box.closest("label.checkRow")?.textContent)).toEqual([
      `Push to ${xssRemote}`,
      `Push to ${dollarRemote}`
    ]);

    setTagName("v3.0.0");
    boxes[0].checked = true;
    boxes[1].checked = true;
    vscodeMock.clearMessages();
    document.getElementById("dialogAction")?.dispatchEvent(new MouseEvent("click"));

    expect(vscodeMock.sentMessages).toEqual([
      {
        command: "addTag",
        repo: REPO,
        tagName: "v3.0.0",
        commitHash: "abc123",
        lightweight: false,
        message: "",
        pushToRemotes: [xssRemote, dollarRemote]
      }
    ]);
  });
});
