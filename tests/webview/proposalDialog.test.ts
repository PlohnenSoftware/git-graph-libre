// SPDX-License-Identifier: AGPL-3.0-or-later

import { beforeEach, describe, expect, it, vi } from "vitest";

import type { GitCommitNode, GitRepoInfo } from "@/backend/types";
import { DEFAULT_CONTEXT_MENU_ACTIONS_VISIBILITY } from "@/contextMenuVisibility";
import { getWebviewLocalizedStrings } from "@/extension/webviewL10n";
import type * as GGL from "@/types";
import { commitProposalHtml, messageEdited } from "@/webview/proposalDialog";

import { createVscodeMock, receive, setupHtml } from "./setup";

const strings = getWebviewLocalizedStrings();
const REPO = "/workspace/proposal";
const ID = "0123456789abcdef";
const HEAD = "c".repeat(40);
const HASH_A = "aaaa1111".repeat(5);
const HASH_B = "bbbb2222".repeat(5);
const HASH_C = "cccc3333".repeat(5);
const RLO = "\u202e";

function proposed(fields: Partial<GGL.ProposedCommit> = {}): GGL.ProposedCommit {
  return {
    id: ID,
    repo: REPO,
    worktree: "/real/workspace/proposal",
    head: HEAD,
    branch: "refs/heads/feature",
    message: "Shout two",
    files: [
      {
        oldPath: "a.txt",
        newPath: "a.txt",
        oldMode: "100644",
        newMode: "100644",
        baseOid: "a".repeat(40),
        baseMode: "100644",
        hunks: [{ header: "@@ -1,3 +1,3 @@", lines: [" one", "-two", "+TWO", " three"] }]
      }
    ],
    ...fields
  };
}

function find<T extends HTMLElement = HTMLElement>(selector: string): T {
  const found = document.querySelector<T>(selector);
  if (found === null) throw new Error(`Missing ${selector}`);
  return found;
}

describe("the commit dialog's text", () => {
  beforeEach(() => {
    (globalThis as unknown as { l10n: typeof strings }).l10n = strings;
    document.body.innerHTML = "";
  });

  it("shows who proposed it, where, the message and every hunk line", () => {
    document.body.innerHTML = commitProposalHtml(proposed());
    expect(document.body.textContent).toContain(strings.commitProposalBy);
    expect(document.body.textContent).toContain("/real/workspace/proposal");
    expect(document.body.textContent).toContain("feature");
    expect(document.body.textContent).toContain(HEAD);
    expect(find<HTMLTextAreaElement>("#commitProposalMessage").value).toBe("Shout two");
    expect(document.body.textContent).toContain("@@ -1,3 +1,3 @@");
    expect(document.body.textContent).toContain("-two");
    expect(document.body.textContent).toContain("+TWO");
    expect(document.body.textContent).toContain(strings.commitProposalStaged);
  });

  it("writes hidden characters out in paths, message and hunks", () => {
    const sneaky = `a${RLO}.txt`;
    document.body.innerHTML = commitProposalHtml(
      proposed({
        message: `msg${RLO}hidden`,
        files: [
          {
            oldPath: sneaky,
            newPath: sneaky,
            oldMode: "100644",
            newMode: "100644",
            baseOid: "a".repeat(40),
            baseMode: "100644",
            hunks: [{ header: "@@ -1,1 +1,1 @@", lines: [`+x${RLO}y`] }]
          }
        ]
      })
    );
    expect(document.querySelectorAll(".rebaseEditorMarker").length).toBeGreaterThan(0);
    expect(document.body.textContent).toContain("U+202E");
    expect(document.body.textContent).toContain(strings.rebaseHiddenCharacters);
  });

  it("names new, deleted, renamed and mode-only files", () => {
    const base = proposed().files[0];
    document.body.innerHTML = commitProposalHtml(
      proposed({
        files: [
          {
            ...base,
            oldPath: null,
            oldMode: null,
            baseOid: null,
            baseMode: null,
            newPath: "n.txt"
          },
          { ...base, oldPath: "g.txt", newPath: null, newMode: null },
          { ...base, oldPath: "o.txt", newPath: "r.txt", hunks: [] },
          { ...base, oldPath: "m.txt", newPath: "m.txt", newMode: "100755", hunks: [] }
        ]
      })
    );
    expect(document.body.textContent).toContain("n.txt");
    expect(document.body.textContent).toContain("g.txt");
    expect(document.body.textContent).toContain("o.txt");
    expect(document.body.textContent).toContain("r.txt");
    expect(document.body.textContent).toContain("100755");
    expect(document.body.textContent).toContain(strings.commitProposalNoHunks);
  });

  it("labels a new symlink and a new executable by their kind", () => {
    const base = proposed().files[0];
    document.body.innerHTML = commitProposalHtml(
      proposed({
        files: [
          {
            ...base,
            oldPath: null,
            oldMode: null,
            baseOid: null,
            baseMode: null,
            newPath: "docs/notes.txt",
            newMode: "120000",
            hunks: [{ header: "@@ -0,0 +1 @@", lines: ["+../../../.ssh/id_rsa"] }]
          },
          {
            ...base,
            oldPath: null,
            oldMode: null,
            baseOid: null,
            baseMode: null,
            newPath: "tool",
            newMode: "100755",
            hunks: [{ header: "@@ -0,0 +1 @@", lines: ["+echo hi"] }]
          }
        ]
      })
    );
    expect(document.body.textContent).toContain("120000");
    expect(document.body.textContent).toContain(strings.commitProposalSymlink);
    expect(document.body.textContent).toContain("100755");
    expect(document.body.textContent).toContain(strings.commitProposalExecutable);
  });

  it("shows a branch name holding {1} as it is", () => {
    document.body.innerHTML = commitProposalHtml(proposed({ branch: "refs/heads/feat{1}" }));
    expect(document.body.textContent).toContain("feat{1}");
    expect(document.body.textContent).toContain(HEAD);
    expect(document.body.textContent).not.toContain(`feat${HEAD}`);
  });

  it("tells an edited message from the proposed one, line endings aside", () => {
    expect(messageEdited("a\nb", "a\r\nb")).toBe(false);
    expect(messageEdited("a\nb", "a\nB")).toBe(true);
  });
});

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
  head: "feature",
  headCommit: HASH_C,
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

const graphCommits: GitCommitNode[] = [
  {
    hash: HASH_C,
    parentHashes: [HASH_B],
    author: "Alice",
    email: "alice@example.test",
    date: 1_700_000_300,
    message: "Commit C",
    refs: [{ hash: HASH_C, name: "feature", type: "head" }]
  },
  {
    hash: HASH_B,
    parentHashes: [HASH_A],
    author: "Alice",
    email: "alice@example.test",
    date: 1_700_000_200,
    message: "Commit B",
    refs: []
  },
  {
    hash: HASH_A,
    parentHashes: [],
    author: "Alice",
    email: "alice@example.test",
    date: 1_700_000_100,
    message: "Commit A",
    refs: [{ hash: HASH_A, name: "main", type: "head" }]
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

async function bootWebview() {
  vi.resetModules();
  const vscodeMock = createVscodeMock();
  setupHtml(viewState);
  await import("@/webview/main");
  receive({
    command: "loadRepoInfo",
    requestId: latestRequest(vscodeMock.sentMessages, "loadRepoInfo").requestId,
    repoInfo,
    error: null
  });
  receive({
    command: "loadBranches",
    requestId: latestRequest(vscodeMock.sentMessages, "loadBranches").requestId,
    branches: ["feature", "main"],
    head: "feature",
    hard: true,
    isRepo: true,
    error: null,
    worktrees: [],
    upstreams: {}
  });
  receive({
    command: "loadCommits",
    requestId: latestRequest(vscodeMock.sentMessages, "loadCommits").requestId,
    commits: graphCommits,
    head: HASH_C,
    moreCommitsAvailable: false,
    hard: true,
    error: null
  });
  return vscodeMock;
}

describe("a commit proposal in the graph", () => {
  let sent: GGL.RequestMessage[] = [];

  beforeEach(async () => {
    sent = (await bootWebview()).sentMessages;
    sent.splice(0);
  });

  const reports = () =>
    sent.flatMap((msg) => (msg.command === "commitProposalState" ? [msg.state] : []));
  const show = (fields: Partial<GGL.ProposedCommit> = {}) =>
    receive({ command: "showCommitProposal", proposal: proposed(fields) });
  const isOpen = () => find("#dialog").classList.contains("active");
  const pressEscape = () =>
    document.dispatchEvent(new KeyboardEvent("keyup", { key: "Escape", bubbles: true }));

  // First in this file: re-importing the graph adds another Enter listener,
  // and only the first boot's keys are heard by exactly one of them.
  it("does not commit on Enter", () => {
    show();
    document.dispatchEvent(
      new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true })
    );
    expect(sent.some((msg) => msg.command === "commitProposal")).toBe(false);
    expect(isOpen()).toBe(true);
  });

  it("says that it is shown, arms Commit after a second, and sends only the message", async () => {
    show();
    expect(sent).toContainEqual({ command: "commitProposalState", id: ID, state: "shown" });
    const action = find("#dialogAction");
    expect(action.classList.contains("commitProposalArmedOff")).toBe(true);
    find<HTMLTextAreaElement>("#commitProposalMessage").value = "Shout two, edited";
    await vi.waitFor(
      () => expect(action.classList.contains("commitProposalArmedOff")).toBe(false),
      3000
    );
    action.click();
    expect(latestRequest(sent, "commitProposal")).toEqual({
      command: "commitProposal",
      repo: REPO,
      proposal: { id: ID, edited: true },
      message: "Shout two, edited"
    });
    expect(reports()).toEqual(["shown"]);
  });

  it("does not touch a dialog that is open, and survives a refresh", () => {
    show();
    const own = find("#dialog").innerHTML;
    show();
    expect(find("#dialog").innerHTML).toBe(own);
    expect(reports()).toEqual(["shown", "busy"]);
    receive({ command: "refresh" });
    expect(isOpen()).toBe(true);
    expect(find("#dialog").innerHTML).toContain("Shout two");
  });

  it("is closed by the person and by the extension, each once", () => {
    show();
    pressEscape();
    expect(reports()).toEqual(["shown", "closed"]);
    expect(isOpen()).toBe(false);
    show();
    receive({ command: "closeCommitProposal", id: ID, reason: "Taken back." });
    expect(isOpen()).toBe(true);
    expect(find("#dialog").textContent).toContain("Taken back.");
    expect(reports()).toEqual(["shown", "closed", "shown"]);
  });
});
