// SPDX-License-Identifier: AGPL-3.0-or-later

import { describe, expect, it, vi } from "vitest";

import type { GitCommitNode, GitRepoInfo, GitWorktree } from "@/backend/types";
import { DEFAULT_CONTEXT_MENU_ACTIONS_VISIBILITY } from "@/contextMenuVisibility";
import type * as GGL from "@/types";

import { createVscodeMock, receive, setupHtml } from "./setup";

const REPO = "/workspace/checkout-remote-existing";
const OTHER_WORKTREE = "/workspace/worktrees/admin é";
const REMOTE_REF = "origin/feat/admin-gui";
const LOCAL_NAME = "feat/admin-gui";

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

function commitsWithRemoteRef(refName: string): GitCommitNode[] {
  return [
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
      refs: [{ hash: "def456", name: refName, type: "remote" }]
    }
  ];
}

function worktree(overrides: Partial<GitWorktree>): GitWorktree {
  return {
    path: REPO,
    head: "abc123",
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

type BootOptions = {
  refName?: string;
  branches: string[];
  head?: string | null;
  commitHead?: string | null;
  commits?: GitCommitNode[];
  upstreams?: Record<string, string | null>;
  worktrees?: GitWorktree[];
};

async function bootWebview(options: BootOptions) {
  vi.resetModules();
  const vscodeMock = createVscodeMock();
  setupHtml(viewState);
  await import("@/webview/main");

  const head = options.head === undefined ? "main" : options.head;
  const commitHead = options.commitHead === undefined ? "abc123" : options.commitHead;

  receive({
    command: "loadRepoInfo",
    requestId: latestRequest(vscodeMock.sentMessages, "loadRepoInfo").requestId,
    repoInfo: { ...repoInfo, head, headCommit: commitHead },
    error: null
  });
  receive({
    command: "loadBranches",
    requestId: latestRequest(vscodeMock.sentMessages, "loadBranches").requestId,
    branches: options.branches,
    head,
    hard: true,
    isRepo: true,
    error: null,
    worktrees: options.worktrees ?? [worktree({ branch: head, head: commitHead })],
    upstreams: options.upstreams ?? {}
  });
  receive({
    command: "loadCommits",
    requestId: latestRequest(vscodeMock.sentMessages, "loadCommits").requestId,
    commits: options.commits ?? commitsWithRemoteRef(options.refName ?? REMOTE_REF),
    head: commitHead,
    moreCommitsAvailable: false,
    hard: true,
    error: null
  });
  return vscodeMock;
}

function findRemoteRef(refName: string) {
  const remoteRef = Array.from(document.querySelectorAll<HTMLElement>(".gitRef.remote")).find(
    (elem) => elem.dataset.name === refName || elem.textContent?.includes(refName)
  );
  expect(remoteRef).not.toBeUndefined();
  return remoteRef as HTMLElement;
}

function openCheckoutDialog(refName: string) {
  const remoteRef = findRemoteRef(refName);
  remoteRef.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true }));

  const checkout = Array.from(
    document.querySelectorAll<HTMLElement>("#contextMenu .contextMenuItem")
  ).find((item) => item.textContent === "Checkout Branch…");
  expect(checkout).not.toBeUndefined();
  checkout?.click();
}

function dialogText() {
  return document.querySelector("#dialog")?.textContent ?? "";
}

function submitDialog() {
  document.getElementById("dialogAction")?.dispatchEvent(new MouseEvent("click"));
}

function dialogChoices() {
  return Array.from(document.querySelectorAll<HTMLElement>("#dialog .dialogChoice"));
}

function dialogChoiceLabels() {
  return dialogChoices().map((elem) => elem.querySelector(".dialogChoiceLabel")?.textContent);
}

function clickDialogChoice(text: string) {
  const choice = dialogChoices().find((elem) => elem.textContent?.includes(text));
  expect(choice).not.toBeUndefined();
  choice?.click();
}

function typeIntoDialogInput(index: number, value: string) {
  const input = document.getElementById(`dialogInput${index}`) as HTMLInputElement;
  input.value = value;
  input.dispatchEvent(new Event("input", { bubbles: true }));
  input.dispatchEvent(new KeyboardEvent("keyup", { bubbles: true }));
}

function checkoutMessages(vscodeMock: { sentMessages: GGL.RequestMessage[] }) {
  return vscodeMock.sentMessages.filter(
    (msg) => msg.command === "checkoutBranch" || msg.command === "checkoutAndFastForward"
  );
}

describe("checking out a remote branch whose local branch exists (W24)", () => {
  it("offers switch, fast-forward and another name as buttons on a name collision, and switch sends a plain checkout", async () => {
    const vscodeMock = await bootWebview({
      branches: ["main", LOCAL_NAME, `remotes/${REMOTE_REF}`]
    });
    openCheckoutDialog(REMOTE_REF);

    expect(dialogText()).toContain(`A local branch named ${LOCAL_NAME} already exists.`);
    // One button per choice, no native dropdown and no generic submit.
    expect(dialogChoiceLabels()).toEqual([
      "Switch to branch",
      "Switch and fast-forward",
      "Create another branch…"
    ]);
    expect(document.querySelector("#dialog .dialogTitle")?.textContent).toBe(
      "Local branch already exists"
    );
    expect(document.querySelector(".dialogChoiceMessage code")?.textContent).toBe(LOCAL_NAME);
    expect(dialogChoices()[1]?.querySelector(".dialogChoiceDescription")?.textContent).toBe(
      `Update to ${REMOTE_REF} using fast-forward only.`
    );
    for (const choice of dialogChoices()) {
      expect(document.getElementById(choice.getAttribute("aria-labelledby") ?? "")).toBe(
        choice.querySelector(".dialogChoiceLabel")
      );
      expect(document.getElementById(choice.getAttribute("aria-describedby") ?? "")).toBe(
        choice.querySelector(".dialogChoiceDescription")
      );
    }
    expect(document.activeElement).toBe(dialogChoices()[0]);
    expect(document.querySelector("#dialog select")).toBeNull();
    expect(document.getElementById("dialogAction")).toBeNull();
    expect(dialogChoices()[0]?.className).toContain("dialogBtnPrimary");
    expect(document.getElementById("dialogDismiss")?.className).not.toContain("dialogBtnPrimary");

    dialogChoices()[0]?.click();

    expect(checkoutMessages(vscodeMock)).toEqual([
      { command: "checkoutBranch", repo: REPO, branchName: LOCAL_NAME, remoteBranch: null }
    ]);
  });

  it("switch and fast-forward sends checkoutAndFastForward to the clicked remote-tracking ref", async () => {
    const vscodeMock = await bootWebview({
      branches: ["main", LOCAL_NAME, `remotes/${REMOTE_REF}`]
    });
    openCheckoutDialog(REMOTE_REF);
    clickDialogChoice("Switch and fast-forward");

    expect(checkoutMessages(vscodeMock)).toEqual([
      { command: "checkoutAndFastForward", repo: REPO, branchName: LOCAL_NAME, target: REMOTE_REF }
    ]);
  });

  it.each(["Enter", " "])(
    "takes a choice with %j without submitting the name prompt it opens",
    async (key) => {
      const vscodeMock = await bootWebview({
        branches: ["main", LOCAL_NAME, `remotes/${REMOTE_REF}`]
      });
      openCheckoutDialog(REMOTE_REF);

      const create = dialogChoices().find((elem) =>
        elem.textContent?.includes("Create another branch…")
      );
      create?.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true }));

      // The name prompt is open, empty and unsubmitted: the same Enter must
      // not have confirmed it through the document-level handler.
      const input = document.getElementById("dialogInput0") as HTMLInputElement | null;
      expect(input?.value).toBe("");
      expect(document.getElementById("dialog")?.className).toContain("noInput");
      expect(checkoutMessages(vscodeMock)).toEqual([]);
    }
  );

  it.each(["Enter", " "])("cancels with %j without sending an action", async (key) => {
    const vscodeMock = await bootWebview({
      branches: ["main", LOCAL_NAME, `remotes/${REMOTE_REF}`]
    });
    openCheckoutDialog(REMOTE_REF);
    const cancel = document.getElementById("dialogDismiss");
    expect(cancel?.tabIndex).toBe(0);
    cancel?.focus();
    cancel?.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true }));

    expect(document.getElementById("dialog")?.classList.contains("active")).toBe(false);
    expect(checkoutMessages(vscodeMock)).toEqual([]);
  });

  it("renders long refs with markup characters as literal text in context and descriptions", async () => {
    const branch = `feature/${"long-name-".repeat(12)}<topic>&$&`;
    const remoteRef = `origin/${branch}`;
    const vscodeMock = await bootWebview({
      refName: remoteRef,
      branches: ["main", branch, `remotes/${remoteRef}`]
    });
    openCheckoutDialog(remoteRef);

    expect(document.querySelector(".dialogChoiceMessage code")?.textContent).toBe(branch);
    expect(dialogChoices()[1]?.querySelector(".dialogChoiceDescription")?.textContent).toBe(
      `Update to ${remoteRef} using fast-forward only.`
    );
    expect(document.querySelector("#dialog topic")).toBeNull();
    clickDialogChoice("Switch and fast-forward");
    expect(checkoutMessages(vscodeMock)).toEqual([
      { command: "checkoutAndFastForward", repo: REPO, branchName: branch, target: remoteRef }
    ]);
  });

  it("finds a local branch tracking the clicked remote branch under another name", async () => {
    const vscodeMock = await bootWebview({
      branches: ["main", "admin-gui", `remotes/${REMOTE_REF}`],
      upstreams: { main: "origin/main", "admin-gui": REMOTE_REF }
    });
    openCheckoutDialog(REMOTE_REF);

    expect(dialogText()).toContain(`The local branch admin-gui already tracks ${REMOTE_REF}.`);
    clickDialogChoice("Switch and fast-forward");

    expect(checkoutMessages(vscodeMock)).toEqual([
      { command: "checkoutAndFastForward", repo: REPO, branchName: "admin-gui", target: REMOTE_REF }
    ]);
  });

  it("creates a branch with another name from the remote branch", async () => {
    const vscodeMock = await bootWebview({
      branches: ["main", LOCAL_NAME, `remotes/${REMOTE_REF}`]
    });
    openCheckoutDialog(REMOTE_REF);
    clickDialogChoice("Create another branch…");

    // The same-name collision leaves no free default to offer.
    const input = document.getElementById("dialogInput0") as HTMLInputElement;
    expect(input.value).toBe("");
    typeIntoDialogInput(0, "feat/admin-copy");
    submitDialog();

    expect(checkoutMessages(vscodeMock)).toEqual([
      {
        command: "checkoutBranch",
        repo: REPO,
        branchName: "feat/admin-copy",
        remoteBranch: REMOTE_REF
      }
    ]);
  });

  it("offers the suggested name in the other-name prompt when a tracking branch leaves it free", async () => {
    const vscodeMock = await bootWebview({
      branches: ["main", "admin-gui", `remotes/${REMOTE_REF}`],
      upstreams: { "admin-gui": REMOTE_REF }
    });
    openCheckoutDialog(REMOTE_REF);
    clickDialogChoice("Create another branch…");

    const input = document.getElementById("dialogInput0") as HTMLInputElement;
    expect(input.value).toBe(LOCAL_NAME);
    submitDialog();

    expect(checkoutMessages(vscodeMock)).toEqual([
      { command: "checkoutBranch", repo: REPO, branchName: LOCAL_NAME, remoteBranch: REMOTE_REF }
    ]);
  });

  it("blocks a taken name inline in the other-name prompt, and submits nothing", async () => {
    const vscodeMock = await bootWebview({
      branches: ["main", LOCAL_NAME, `remotes/${REMOTE_REF}`]
    });
    openCheckoutDialog(REMOTE_REF);
    clickDialogChoice("Create another branch…");
    typeIntoDialogInput(0, "main");

    const dialog = document.getElementById("dialog");
    expect(dialog?.className).toContain("inputInvalid");
    expect(document.getElementById("dialogAction")?.title).toContain("already exists");
    // The reason also stands under the field, where it can be read.
    expect(document.getElementById("dialogInputError0")?.textContent).toContain("already exists");
    expect(document.getElementById("dialogInput0")?.getAttribute("aria-invalid")).toBe("true");
    const before = vscodeMock.sentMessages.length;
    submitDialog();

    expect(vscodeMock.sentMessages).toHaveLength(before);
    expect(checkoutMessages(vscodeMock)).toEqual([]);
  });

  it("offers the worktree, not the switch choices, when another worktree holds the tracking branch", async () => {
    const vscodeMock = await bootWebview({
      branches: ["main", "admin-gui", `remotes/${REMOTE_REF}`],
      upstreams: { "admin-gui": REMOTE_REF },
      worktrees: [
        worktree({}),
        worktree({ path: OTHER_WORKTREE, branch: "admin-gui", isMain: false, isCurrent: false })
      ]
    });
    openCheckoutDialog(REMOTE_REF);

    // The sentence names the worktree by its folder; the path is on hover.
    expect(dialogText()).toContain("admin é");
    expect(dialogText()).not.toContain(OTHER_WORKTREE);
    const chip = [...document.querySelectorAll<HTMLElement>("#dialog code[title]")].find(
      (code) => code.title === OTHER_WORKTREE
    );
    expect(chip?.textContent).toBe("admin é");
    expect(dialogChoiceLabels()).toEqual(["Open in New Window", "Create another branch…"]);
    dialogChoices()[0]?.click();

    expect(vscodeMock.sentMessages.at(-1)).toEqual({
      command: "openWorktree",
      repo: REPO,
      path: OTHER_WORKTREE,
      newWindow: true
    });
    expect(checkoutMessages(vscodeMock)).toEqual([]);
  });

  it("omits Switch to branch and promotes Fast-forward when origin/main is checked out on main (issues #39 & #68)", async () => {
    const vscodeMock = await bootWebview({
      refName: "origin/main",
      branches: ["main", "remotes/origin/main"],
      upstreams: { main: "origin/main" }
    });
    openCheckoutDialog("origin/main");

    expect(dialogText()).toContain("The local branch main is already checked out.");
    expect(dialogChoiceLabels()).toEqual(["Fast-forward", "Create another branch…"]);
    expect(dialogChoices()[0]?.className).toContain("dialogBtnPrimary");
    expect(dialogChoices()[0]?.querySelector(".dialogChoiceDescription")?.textContent).toBe(
      "Update to origin/main using fast-forward only."
    );
    expect(document.activeElement).toBe(dialogChoices()[0]);
    clickDialogChoice("Fast-forward");

    expect(checkoutMessages(vscodeMock)).toEqual([
      {
        command: "checkoutAndFastForward",
        repo: REPO,
        branchName: "main",
        target: "origin/main",
        skipCheckout: true
      }
    ]);
  });

  it("opens the choice dialog on double-click without silently fast-forwarding when local branch is already HEAD (issue #68)", async () => {
    const localBranch = "fix/issue-1176-translate-directive-dynamic-key";
    const remoteRef = `origin/${localBranch}`;
    const vscodeMock = await bootWebview({
      refName: remoteRef,
      head: localBranch,
      branches: ["main", localBranch, `remotes/${remoteRef}`],
      upstreams: { [localBranch]: remoteRef },
      commits: [
        {
          hash: "def456",
          parentHashes: ["abc123"],
          author: "Bob",
          email: "bob@example.com",
          date: 1_700_000_100,
          message: "Remote commit ahead",
          refs: [{ hash: "def456", name: remoteRef, type: "remote" }]
        },
        {
          hash: "abc123",
          parentHashes: [],
          author: "Alice",
          email: "alice@example.com",
          date: 1_700_000_000,
          message: "Checked-out local commit",
          refs: [{ hash: "abc123", name: localBranch, type: "head" }]
        }
      ]
    });

    findRemoteRef(remoteRef).dispatchEvent(new MouseEvent("dblclick", { bubbles: true }));

    // Double-click must ask explicitly instead of silently moving HEAD.
    expect(checkoutMessages(vscodeMock)).toEqual([]);
    expect(dialogText()).toContain(`The local branch ${localBranch} is already checked out.`);
    expect(dialogChoiceLabels()).toEqual(["Fast-forward", "Create another branch…"]);
    expect(dialogChoices()[0]?.className).toContain("dialogBtnPrimary");
    clickDialogChoice("Fast-forward");

    expect(checkoutMessages(vscodeMock)).toEqual([
      {
        command: "checkoutAndFastForward",
        repo: REPO,
        branchName: localBranch,
        target: remoteRef,
        skipCheckout: true
      }
    ]);
  });

  it("notes tracking and omits Switch to branch when a checked-out branch tracks the remote under another name", async () => {
    const vscodeMock = await bootWebview({
      head: "admin-gui",
      branches: ["main", "admin-gui", `remotes/${REMOTE_REF}`],
      upstreams: { "admin-gui": REMOTE_REF }
    });
    openCheckoutDialog(REMOTE_REF);

    expect(dialogText()).toContain(
      `The local branch admin-gui is already checked out and tracks ${REMOTE_REF}.`
    );
    expect(dialogChoiceLabels()).toEqual(["Fast-forward", "Create another branch…"]);
    expect(dialogChoices()[0]?.className).toContain("dialogBtnPrimary");

    clickDialogChoice("Create another branch…");
    const input = document.getElementById("dialogInput0") as HTMLInputElement;
    expect(input.value).toBe(LOCAL_NAME);
    expect(checkoutMessages(vscodeMock)).toEqual([]);
  });

  it("offers only Create another branch when HEAD already points at the clicked remote ref's commit", async () => {
    const vscodeMock = await bootWebview({
      refName: "origin/main",
      branches: ["main", "remotes/origin/main"],
      upstreams: { main: "origin/main" },
      commits: [
        {
          hash: "abc123",
          parentHashes: [],
          author: "Alice",
          email: "alice@example.com",
          date: 1_700_000_000,
          message: "Shared commit",
          refs: [
            { hash: "abc123", name: "main", type: "head" },
            { hash: "abc123", name: "origin/main", type: "remote" }
          ]
        }
      ]
    });
    openCheckoutDialog("origin/main");

    expect(dialogText()).toContain(
      "The local branch main is already checked out and up to date with origin/main."
    );
    expect(dialogChoiceLabels()).toEqual(["Create another branch…"]);
    expect(dialogChoices()[0]?.className).toContain("dialogBtnPrimary");
    expect(document.getElementById("dialogDismiss")?.className).not.toContain("dialogBtnPrimary");
    expect(document.activeElement).toBe(dialogChoices()[0]);
    expect(checkoutMessages(vscodeMock)).toEqual([]);
  });

  it("notes tracking and up-to-date status when a checked-out tracking branch already matches the remote commit", async () => {
    await bootWebview({
      head: "admin-gui",
      branches: ["main", "admin-gui", `remotes/${REMOTE_REF}`],
      upstreams: { "admin-gui": REMOTE_REF },
      commits: [
        {
          hash: "abc123",
          parentHashes: [],
          author: "Alice",
          email: "alice@example.com",
          date: 1_700_000_000,
          message: "Shared commit",
          refs: [
            { hash: "abc123", name: "admin-gui", type: "head" },
            { hash: "abc123", name: REMOTE_REF, type: "remote" }
          ]
        }
      ]
    });
    openCheckoutDialog(REMOTE_REF);

    expect(dialogText()).toContain(
      `The local branch admin-gui is already checked out, tracks ${REMOTE_REF}, and is up to date.`
    );
    expect(dialogChoiceLabels()).toEqual(["Create another branch…"]);
    expect(dialogChoices()[0]?.className).toContain("dialogBtnPrimary");
  });

  it("still detects up-to-date HEAD when an uncommitted-changes row is at the top of the graph", async () => {
    await bootWebview({
      refName: "origin/main",
      branches: ["main", "remotes/origin/main"],
      upstreams: { main: "origin/main" },
      commits: [
        {
          hash: "*",
          parentHashes: ["abc123"],
          author: "*",
          email: "",
          date: 1_700_000_200,
          message: "Uncommitted Changes (1)",
          refs: []
        },
        {
          hash: "abc123",
          parentHashes: [],
          author: "Alice",
          email: "alice@example.com",
          date: 1_700_000_000,
          message: "Shared commit",
          refs: [
            { hash: "abc123", name: "main", type: "head" },
            { hash: "abc123", name: "origin/main", type: "remote" }
          ]
        }
      ]
    });
    openCheckoutDialog("origin/main");

    expect(dialogChoiceLabels()).toEqual(["Create another branch…"]);
    expect(dialogChoices()[0]?.className).toContain("dialogBtnPrimary");
  });

  it("still offers Fast-forward when HEAD is not among loaded commits", async () => {
    await bootWebview({
      refName: "origin/main",
      commitHead: "unloaded999",
      branches: ["main", "remotes/origin/main"],
      upstreams: { main: "origin/main" }
    });
    openCheckoutDialog("origin/main");

    expect(dialogText()).toContain("The local branch main is already checked out.");
    expect(dialogChoiceLabels()).toEqual(["Fast-forward", "Create another branch…"]);
    expect(dialogChoices()[0]?.className).toContain("dialogBtnPrimary");
  });

  it("keeps Switch to branch when HEAD is detached", async () => {
    await bootWebview({
      head: null,
      branches: ["main", LOCAL_NAME, `remotes/${REMOTE_REF}`]
    });
    openCheckoutDialog(REMOTE_REF);

    expect(dialogText()).toContain(`A local branch named ${LOCAL_NAME} already exists.`);
    expect(dialogChoiceLabels()).toEqual([
      "Switch to branch",
      "Switch and fast-forward",
      "Create another branch…"
    ]);
    expect(dialogChoices()[0]?.className).toContain("dialogBtnPrimary");
  });
});

describe("checking out a remote branch with no local branch (unchanged, W24)", () => {
  it("keeps today's name prompt and sends the remote checkout", async () => {
    const vscodeMock = await bootWebview({ branches: ["main", `remotes/${REMOTE_REF}`] });
    openCheckoutDialog(REMOTE_REF);

    const input = document.getElementById("dialogInput0") as HTMLInputElement;
    expect(input.value).toBe(LOCAL_NAME);
    // The prompt asks for a new branch's name, not for the remote ref's name.
    expect(dialogText()).toContain("Enter a name for the new branch from");
    submitDialog();

    expect(checkoutMessages(vscodeMock)).toEqual([
      { command: "checkoutBranch", repo: REPO, branchName: LOCAL_NAME, remoteBranch: REMOTE_REF }
    ]);
  });

  it("blocks the prompt inline when the name is edited to an existing branch", async () => {
    const vscodeMock = await bootWebview({ branches: ["main", `remotes/${REMOTE_REF}`] });
    openCheckoutDialog(REMOTE_REF);
    typeIntoDialogInput(0, "main");

    expect(document.getElementById("dialog")?.className).toContain("inputInvalid");
    expect(document.getElementById("dialogAction")?.title).toContain("already exists");
    expect(document.getElementById("dialogInputError0")?.textContent).toContain("already exists");

    // Invalid characters get their own reason in the same line, and a free,
    // valid name clears it again.
    typeIntoDialogInput(0, "bad name");
    expect(document.getElementById("dialogInputError0")?.textContent).toContain(
      "invalid characters"
    );
    typeIntoDialogInput(0, "fresh-name");
    expect(document.getElementById("dialogInputError0")?.textContent).toBe("");
    expect(document.getElementById("dialogInput0")?.getAttribute("aria-invalid")).toBeNull();
    typeIntoDialogInput(0, "main");
    const before = vscodeMock.sentMessages.length;
    submitDialog();

    expect(vscodeMock.sentMessages).toHaveLength(before);
    expect(checkoutMessages(vscodeMock)).toEqual([]);
  });
});
