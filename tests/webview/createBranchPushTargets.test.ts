// SPDX-License-Identifier: AGPL-3.0-or-later

import { beforeEach, describe, expect, it, vi } from "vitest";

import type { GitCommitNode, GitRemote, GitRepoInfo } from "@/backend/types";
import { DEFAULT_CONTEXT_MENU_ACTIONS_VISIBILITY } from "@/contextMenuVisibility";
import type * as GGL from "@/types";

import { createVscodeMock, receive, setupHtml } from "./setup";

const REPO = "/workspace/create-branch-push-targets";
const HEAD_HASH = "aaaa000000000000000000000000000000000001";

const baseViewState: GGL.GitGraphViewState = {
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
  showWorktreeChanges: false,
  fetchTagsByDefault: true,
  showTagRemotes: "off",
  mergeNoFastForward: true,
  pullBranchNoFastForward: false,
  createBranchCheckout: true,
  createBranchShowPushTargets: false,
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

const twoRemotes: GitRemote[] = [
  { name: "origin", fetchUrls: ["https://example.com/origin.git"], pushUrls: [] },
  { name: "upstream", fetchUrls: ["https://example.com/upstream.git"], pushUrls: [] }
];

const commits: GitCommitNode[] = [
  {
    hash: HEAD_HASH,
    parentHashes: [],
    author: "Alice",
    email: "alice@example.com",
    date: 1_700_000_000,
    message: "Initial commit",
    refs: [{ hash: HEAD_HASH, name: "main", type: "head" }]
  }
];

function makeRepoInfo(remotes: GitRemote[]): GitRepoInfo {
  return {
    isRepo: true,
    head: "main",
    headCommit: HEAD_HASH,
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

function latestRequest<T extends GGL.RequestMessage["command"]>(
  messages: GGL.RequestMessage[],
  command: T
): Extract<GGL.RequestMessage, { command: T }> {
  const match = messages.findLast((msg) => msg.command === command);
  if (match === undefined) throw new Error(`Missing ${command} request`);
  return match as Extract<GGL.RequestMessage, { command: T }>;
}

async function boot(
  overrides: Partial<GGL.GitGraphViewState> = {},
  remotes: GitRemote[] = twoRemotes
) {
  vi.resetModules();
  vi.spyOn(window, "scrollTo").mockImplementation(() => {});
  const vscodeMock = createVscodeMock();
  setupHtml({ ...baseViewState, ...overrides });
  await import("@/webview/main");

  receive({
    command: "loadRepoInfo",
    requestId: latestRequest(vscodeMock.sentMessages, "loadRepoInfo").requestId,
    repoInfo: makeRepoInfo(remotes),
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
    commits,
    head: HEAD_HASH,
    moreCommitsAvailable: false,
    hard: true,
    error: null
  });
  return vscodeMock;
}

function openCreateBranchDialog() {
  const row = document.querySelector<HTMLTableRowElement>(`tr.commit[data-hash="${HEAD_HASH}"]`);
  if (row === null) throw new Error("Missing commit row");
  row.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true }));
  const item = Array.from(
    document.querySelectorAll<HTMLElement>("#contextMenu .contextMenuItem")
  ).find((entry) => (entry.textContent ?? "").includes("Create Branch"));
  if (item === undefined) throw new Error("Missing Create Branch context menu item");
  item.click();
}

function setBranchName(name: string) {
  const input = document.querySelector<HTMLInputElement>('#dialog input[type="text"]');
  if (input === null) throw new Error("Missing branch name input");
  input.value = name;
  input.dispatchEvent(new Event("keyup", { bubbles: true }));
}

function dialogCheckboxes(): Array<{
  label: string;
  input: HTMLInputElement;
  grouped: boolean;
}> {
  return Array.from(document.querySelectorAll<HTMLSpanElement>("#dialog .dialogFormCheckbox")).map(
    (wrapper) => {
      const input = wrapper.querySelector<HTMLInputElement>('input[type="checkbox"]');
      const label = wrapper.querySelector<HTMLLabelElement>("label.checkRow");
      if (input === null || label === null) throw new Error("Malformed checkbox row");
      return {
        label: label.textContent ?? "",
        input,
        grouped: wrapper.classList.contains("grouped")
      };
    }
  );
}

function checkboxByLabel(expected: string): HTMLInputElement {
  const found = dialogCheckboxes().find((entry) => entry.label === expected);
  if (found === undefined) throw new Error(`Missing checkbox "${expected}"`);
  return found.input;
}

function submitDialog() {
  const action = document.getElementById("dialogAction");
  if (action === null) throw new Error("Missing dialogAction button");
  action.click();
}

function toggleShowPushTargetsSetting(enabled: boolean) {
  receive({
    command: "updateExtensionSetting",
    key: "git-graph-libre.dialog.createBranch.showPushTargets",
    status: null,
    settings: [
      {
        key: "git-graph-libre.dialog.createBranch.showPushTargets",
        configKey: "dialog.createBranch.showPushTargets",
        title: "Create Branch Dialog: Show Push Targets",
        description: "",
        type: "boolean",
        value: enabled,
        defaultValue: false,
        scope: "global"
      }
    ]
  });
}

describe("Create Branch dialog opt-in remote push targets", () => {
  beforeEach(() => {
    document.body.innerHTML = "";
  });

  it("keeps the Create Branch dialog strictly local when showPushTargets is false", async () => {
    const vscodeMock = await boot({ createBranchShowPushTargets: false }, twoRemotes);
    openCreateBranchDialog();

    expect(document.querySelector("#dialog .dialogFormGroup")).toBeNull();
    const boxes = dialogCheckboxes();
    expect(
      boxes.map((b) => ({ label: b.label, checked: b.input.checked, grouped: b.grouped }))
    ).toEqual([
      {
        label: "Check out the branch after creating it",
        checked: true,
        grouped: false
      }
    ]);

    setBranchName("feat/default-local");
    submitDialog();

    expect(vscodeMock.sentMessages.at(-1)).toEqual({
      command: "createBranch",
      repo: REPO,
      branchName: "feat/default-local",
      commitHash: HEAD_HASH,
      checkout: true
    });
    expect(document.getElementById("actionRunning")).toBeNull();
  });

  it("shows unchecked remote checkboxes and checked Set upstream when enabled, submitting only checked remotes", async () => {
    const vscodeMock = await boot({ createBranchShowPushTargets: true }, twoRemotes);
    openCreateBranchDialog();

    expect(document.querySelector("#dialog .dialogFormGroup")?.textContent).toBe("Remotes");
    const boxes = dialogCheckboxes();
    expect(
      boxes.map((b) => ({ label: b.label, checked: b.input.checked, grouped: b.grouped }))
    ).toEqual([
      {
        label: "Check out the branch after creating it",
        checked: true,
        grouped: false
      },
      { label: "Push to origin", checked: false, grouped: true },
      { label: "Push to upstream", checked: false, grouped: true },
      { label: "Set upstream", checked: true, grouped: false }
    ]);

    checkboxByLabel("Push to upstream").checked = true;
    setBranchName("feat/opt-in-push");
    submitDialog();

    expect(vscodeMock.sentMessages.at(-1)).toEqual({
      command: "createBranch",
      repo: REPO,
      branchName: "feat/opt-in-push",
      commitHash: HEAD_HASH,
      checkout: true,
      pushToRemotes: ["upstream"],
      setUpstream: true
    });
    expect(document.getElementById("actionRunning")).not.toBeNull();
  });

  it("creates locally without pushing when showPushTargets is true but no remote is checked", async () => {
    const vscodeMock = await boot({ createBranchShowPushTargets: true }, twoRemotes);
    openCreateBranchDialog();

    setBranchName("feat/unchecked-remotes");
    submitDialog();

    expect(vscodeMock.sentMessages.at(-1)).toEqual({
      command: "createBranch",
      repo: REPO,
      branchName: "feat/unchecked-remotes",
      commitHash: HEAD_HASH,
      checkout: true
    });
  });

  it("honors unchecked Check out and unchecked Set upstream when pushing", async () => {
    const vscodeMock = await boot({ createBranchShowPushTargets: true }, twoRemotes);
    openCreateBranchDialog();

    checkboxByLabel("Check out the branch after creating it").checked = false;
    checkboxByLabel("Push to origin").checked = true;
    checkboxByLabel("Set upstream").checked = false;
    setBranchName("feat/no-upstream");
    submitDialog();

    expect(vscodeMock.sentMessages.at(-1)).toEqual({
      command: "createBranch",
      repo: REPO,
      branchName: "feat/no-upstream",
      commitHash: HEAD_HASH,
      checkout: false,
      pushToRemotes: ["origin"],
      setUpstream: false
    });
  });

  it("updates live when dialog.createBranch.showPushTargets is toggled via the Settings Hub", async () => {
    await boot({ createBranchShowPushTargets: false }, twoRemotes);

    openCreateBranchDialog();
    expect(document.querySelector("#dialog .dialogFormGroup")).toBeNull();
    document.getElementById("dialogDismiss")?.click();

    toggleShowPushTargetsSetting(true);
    openCreateBranchDialog();
    expect(document.querySelector("#dialog .dialogFormGroup")?.textContent).toBe("Remotes");
    expect(dialogCheckboxes().filter((b) => b.grouped)).toHaveLength(2);
    document.getElementById("dialogDismiss")?.click();

    toggleShowPushTargetsSetting(false);
    openCreateBranchDialog();
    expect(document.querySelector("#dialog .dialogFormGroup")).toBeNull();
    expect(dialogCheckboxes()).toHaveLength(1);
  });

  it("shows no remote group or Set upstream row when the repository has zero remotes", async () => {
    await boot({ createBranchShowPushTargets: true }, []);
    openCreateBranchDialog();

    expect(document.querySelector("#dialog .dialogFormGroup")).toBeNull();
    const boxes = dialogCheckboxes();
    expect(boxes.map((b) => b.label)).toEqual(["Check out the branch after creating it"]);
  });

  it("refreshes the graph and shows Unable to Push Branch on partial push failure", async () => {
    const vscodeMock = await boot({ createBranchShowPushTargets: true }, twoRemotes);
    vscodeMock.clearMessages();

    receive({
      command: "createBranch",
      status: null,
      pushStatus: "fatal: could not read from remote repository"
    });

    const sentCommands = vscodeMock.sentMessages.map((msg) => msg.command);
    expect(sentCommands).toContain("loadRepoInfo");
    expect(sentCommands).toContain("loadBranches");
    expect(document.getElementById("dialog")?.classList.contains("active")).toBe(true);
    expect(document.querySelector("#dialog .dialogErrorTitle")?.textContent).toContain(
      "Unable to Push Branch"
    );
    expect(document.querySelector("#dialog .errorReason")?.textContent).toContain(
      "fatal: could not read from remote repository"
    );

    vscodeMock.clearMessages();
    receive({
      command: "createBranch",
      status: "fatal: a branch named 'main' already exists"
    });

    expect(vscodeMock.sentMessages.map((msg) => msg.command)).not.toContain("loadBranches");
    expect(document.querySelector("#dialog .dialogErrorTitle")?.textContent).toContain(
      "Unable to Create Branch"
    );
    expect(document.querySelector("#dialog .errorReason")?.textContent).toContain(
      "fatal: a branch named 'main' already exists"
    );
  });

  it("HTML-escapes remote names safely in remote checkbox labels", async () => {
    const hostileRemote = "<img src=x onerror=alert(1)>&$&";
    const vscodeMock = await boot({ createBranchShowPushTargets: true }, [
      { name: hostileRemote, fetchUrls: ["https://example.com/hostile.git"], pushUrls: [] }
    ]);

    openCreateBranchDialog();

    expect(document.querySelector("#dialog img")).toBeNull();
    const remoteBox = dialogCheckboxes().find((entry) => entry.grouped);
    expect(remoteBox?.label).toBe(`Push to ${hostileRemote}`);

    if (remoteBox === undefined) throw new Error("Missing hostile remote checkbox");
    remoteBox.input.checked = true;
    setBranchName("feat/escaped-remote");
    submitDialog();

    expect(vscodeMock.sentMessages.at(-1)).toEqual({
      command: "createBranch",
      repo: REPO,
      branchName: "feat/escaped-remote",
      commitHash: HEAD_HASH,
      checkout: true,
      pushToRemotes: [hostileRemote],
      setUpstream: true
    });
  });
});
