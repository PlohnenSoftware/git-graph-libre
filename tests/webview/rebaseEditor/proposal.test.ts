// SPDX-License-Identifier: AGPL-3.0-or-later

import { beforeEach, describe, expect, it, vi } from "vitest";

import type { TodoEntry } from "@/backend/rebase/todo";
import type { GitCommitNode, GitRebaseRangeCommit, GitRepoInfo } from "@/backend/types";
import { DEFAULT_CONTEXT_MENU_ACTIONS_VISIBILITY } from "@/contextMenuVisibility";
import { getWebviewLocalizedStrings } from "@/extension/webviewL10n";
import type * as GGL from "@/types";
import {
  armProposal,
  canStartInteractiveRebase,
  createProposalState,
  distinctHashLength,
  hasMisleadingCharacters,
  type InteractiveRebaseStartPayload,
  messageEditorsFor,
  movedHashes,
  openRebaseEditorDialog,
  plainTextHtml,
  proposalBaseLabel,
  proposalSummaryHtml,
  setRebaseRowAction,
  setRebaseRowMessage,
  toInteractiveRebasePayload
} from "@/webview/rebaseEditor";

import { createVscodeMock, receive, setupHtml } from "../setup";

const strings = getWebviewLocalizedStrings();
const REPO = "/workspace/proposal";
const OTHER_REPO = "/workspace/other";
const ID = "0123456789abcdef";
const BASE = "0".repeat(40);
const HASH_A = "aaaa1111".repeat(5);
const HASH_B = "bbbb2222".repeat(5);
const HASH_C = "cccc3333".repeat(5);
const SIDE_HASH = "dddd4444".repeat(5);
/** Right-to-left override, zero-width space, and an escape character. */
const [RLO, ZWSP, ESC] = ["\u202e", "\u200b", "\u001b"];

function commit(
  hash: string,
  subject: string,
  fields: Partial<GitRebaseRangeCommit> = {}
): GitRebaseRangeCommit {
  return {
    hash,
    subject,
    body: "",
    author: "Alice",
    email: "alice@example.test",
    parents: [BASE],
    tree: "7".repeat(40),
    isMerge: false,
    isPublished: false,
    ...fields
  };
}

const PLAN: TodoEntry[] = [
  { action: "pick", hash: HASH_B },
  { action: "reword", hash: HASH_A, message: "A, better" },
  { action: "drop", hash: HASH_C }
];

function proposed(
  fields: Partial<GGL.ProposedRebase> = {},
  range: Partial<GGL.ProposedRebase["range"]> = {}
): GGL.ProposedRebase {
  return {
    id: ID,
    repo: REPO,
    worktree: "/real/workspace/proposal",
    base: BASE,
    baseRef: null,
    entries: PLAN,
    ...fields,
    range: {
      commits: [commit(HASH_A, "Commit A"), commit(HASH_B, "Commit B"), commit(HASH_C, "Commit C")],
      mergeCount: 0,
      dirty: false,
      hasUntracked: false,
      inProgress: false,
      inProgressKind: null,
      detached: false,
      branch: "feature",
      upstream: null,
      alreadyUsedElsewhere: false,
      tooLong: false,
      preflight: { canStart: true, reasons: [] },
      error: null,
      ...range
    }
  };
}

function find<T extends HTMLElement = HTMLElement>(selector: string): T {
  const found = document.querySelector<T>(selector);
  if (found === null) throw new Error(`Missing ${selector}`);
  return found;
}

const startButton = () => find<HTMLButtonElement>("#dialogAction");

/** The editor alone, with a proposal in it. */
function open(proposal = proposed(), delay = 0) {
  (globalThis as unknown as { l10n: typeof strings }).l10n = strings;
  document.body.innerHTML =
    '<textarea id="commitBox"></textarea><div id="dialogBacking"></div><div id="dialog"></div>';
  const starts: { payload: InteractiveRebaseStartPayload; edited: boolean }[] = [];
  const controller = openRebaseEditorDialog(
    find("#dialog"),
    find("#dialogBacking"),
    createProposalState(proposal, proposalBaseLabel(proposal)),
    { shortHashLength: 8, proposalStartDelayMs: delay },
    {
      onStart: (payload, edited) => starts.push({ payload, edited }),
      onCancel: () => undefined
    }
  );
  return { controller, starts };
}

const armed = () => vi.waitFor(() => expect(startButton().disabled).toBe(false));

function press(target: Element, key: string, more: KeyboardEventInit = {}) {
  target.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true, ...more }));
}

/** What the person sees of a text, with the characters that are written out. */
function seen(text: string): string {
  const holder = document.createElement("div");
  holder.innerHTML = plainTextHtml(text);
  return holder.textContent ?? "";
}

describe("text that a person decides by", () => {
  it.each([
    ["a right-to-left override", `safe${RLO}live`, "safeU+202Elive"],
    ["an isolate", "a\u2066b\u2069", "aU+2066bU+2069"],
    ["a zero-width space", `a${ZWSP}b`, "aU+200Bb"],
    ["a terminal escape", `${ESC}[31mred`, "U+001B[31mred"],
    ["a carriage return", "a\rb", "aU+000Db"],
    ["a line separator", "a\u2028b", "aU+2028b"],
    ["a soft hyphen", "a\u00adb", "aU+00ADb"],
    ["a blank that is no space", "a\u3164b\u2800", "aU+3164bU+2800"],
    ["a tag character", "a\u{e0041}", "aU+E0041"],
    ["a private character", "a\ue000", "aU+E000"],
    ["a joiner without an emoji", "a\u200db", "aU+200Db"],
    ["a picture sign after a digit", "port 80\ufe0f80", "port 80U+FE0F80"],
    ["a picture sign after a hash sign", "#\ufe0f", "#U+FE0F"]
  ])("writes out %s", (_name, text, shown) => {
    expect(seen(text)).toBe(shown);
    expect(hasMisleadingCharacters(text)).toBe(true);
  });

  it.each([
    "Plain text, ünïcode, 提交, עברית",
    "two\n\tlines",
    "👩‍💻 ❤️ 👨‍👩‍👧",
    "1\ufe0f\u20e3",
    "<b>&amp;</b>"
  ])("leaves %j as it is", (text) => {
    expect(seen(text)).toBe(text);
    expect(hasMisleadingCharacters(text)).toBe(false);
  });

  it("keeps text from reordering what stands beside it, and from being markup", () => {
    expect(plainTextHtml("<img src=x onerror=alert(1)>")).toMatch(/^<bdi>&lt;img .*&gt;<\/bdi>$/);
  });

  it("shortens IDs only as far as they stay different", () => {
    const twins = [`abcdef12${"0".repeat(32)}`, `abcdef123${"0".repeat(31)}`];
    expect(distinctHashLength([HASH_A, HASH_B], 8)).toBe(8);
    expect(distinctHashLength(twins, 8)).toBe(9);
    expect(distinctHashLength([HASH_A, HASH_A], 8)).toBe(40);
  });

  it("names the base in full, with the name it was given", () => {
    const label = (baseRef: string | null) => proposalBaseLabel(proposed({ baseRef }));
    expect(label(null)).toBe(BASE);
    expect(label("refs/remotes/origin/main")).toBe(`origin/main (${BASE})`);
    expect(label("refs/tags/v1")).toBe(`refs/tags/v1 (${BASE})`);
  });

  it("counts a commit that moved as one, however far", () => {
    const moved = (...hashes: string[]) => {
      const entries = hashes.map((hash) => ({ action: "pick" as const, hash }));
      return [...movedHashes(createProposalState(proposed({ entries }), ""))];
    };
    expect(moved(HASH_A, HASH_B, HASH_C)).toEqual([]);
    expect(moved(HASH_B, HASH_C, HASH_A)).toEqual([HASH_A]);
    expect(moved(HASH_C, HASH_A, HASH_B)).toEqual([HASH_C]);
    expect(moved(HASH_C, HASH_B, HASH_A)).toHaveLength(2);
  });
});

describe("the editor with a proposal", () => {
  it("says who made the plan, for which worktree, branch and base", () => {
    open(proposed({ baseRef: "refs/heads/main" }));
    const notice = find("#rebaseEditorProposal").textContent;
    expect(notice).toContain(strings.rebaseProposalBy);
    expect(notice).toContain(`Nothing runs until you click ${strings.rebaseStart}.`);
    expect(notice).toContain("/real/workspace/proposal");
    expect(notice).toContain(strings.rebaseProposalMovedOne);
    expect(notice).toContain(strings.rebaseProposalMessageOne);
    expect(find(".rebaseEditorTitle").textContent).toBe(strings.rebaseProposalTitle);
    expect(find(".rebaseEditorTarget").textContent).toBe(`Rebase feature onto main (${BASE})`);
  });

  it("writes out hidden characters in the published list and keeps a braced branch name", () => {
    const commits = [
      commit(HASH_A, `safe${RLO}hidden text`, { isPublished: true }),
      commit(HASH_B, "Commit B"),
      commit(HASH_C, "Commit C")
    ];
    open(proposed({}, { commits, upstream: "origin/x", branch: "topic{1}" }));
    expect(find(".rebaseEditorPublishedSubject").innerHTML).toContain("U+202E");
    expect(find(".rebaseEditorPublishedSubject").textContent).not.toContain(RLO);
    expect(find(".rebaseEditorTarget").textContent).toBe(`Rebase topic{1} onto ${BASE}`);
  });

  it("does not count an agent message whose group was dissolved", () => {
    (globalThis as unknown as { l10n: typeof strings }).l10n = strings;
    const entries: TodoEntry[] = [
      { action: "pick", hash: HASH_A, message: "agent text" },
      { action: "squash", hash: HASH_B },
      { action: "pick", hash: HASH_C }
    ];
    const state = createProposalState(proposed({ entries }), "");
    expect(proposalSummaryHtml(state)).toContain(strings.rebaseProposalMessageOne);
    const dissolved = setRebaseRowAction(state, 1, "pick");
    expect(proposalSummaryHtml(dissolved)).not.toContain(strings.rebaseProposalMessageOne);
  });

  it("cannot start while a merge commit is kept, and says so", () => {
    const commits = [
      commit(HASH_A, "Commit A"),
      commit(HASH_B, "Merge side", { isMerge: true, parents: [HASH_A, SIDE_HASH] }),
      commit(HASH_C, "Commit C")
    ];
    const kept: TodoEntry[] = [
      { action: "pick", hash: HASH_A },
      { action: "pick", hash: HASH_B },
      { action: "pick", hash: HASH_C }
    ];
    const keptState = armProposal(
      createProposalState(proposed({ entries: kept }, { commits, mergeCount: 1 }), "")
    );
    expect(canStartInteractiveRebase(keptState)).toBe(false);
    open(proposed({ entries: kept }, { commits, mergeCount: 1 }));
    expect(find(".rebaseEditorNotices").textContent).toContain("can only drop a merge commit");
    const dropped: TodoEntry[] = [
      { action: "pick", hash: HASH_A },
      { action: "drop", hash: HASH_B },
      { action: "pick", hash: HASH_C }
    ];
    const droppedState = armProposal(
      createProposalState(proposed({ entries: dropped }, { commits, mergeCount: 1 }), "")
    );
    expect(canStartInteractiveRebase(droppedState)).toBe(true);
  });

  it("sends the agent's messages, even one equal to the preview, and the person's edits only", () => {
    const commits = [
      commit(HASH_A, "Subject A", { body: "Body A" }),
      commit(HASH_B, "SECRET subject B", { body: "Body B" }),
      commit(HASH_C, "Commit C")
    ];
    const shownForFixupC = "SECRET subject B\n\nBody B";
    const entries: TodoEntry[] = [
      { action: "pick", hash: HASH_A, message: shownForFixupC },
      { action: "fixup", hash: HASH_B, fixupFlag: "-C" },
      { action: "pick", hash: HASH_C }
    ];
    const state = createProposalState(proposed({ entries }, { commits }), "");
    expect(messageEditorsFor(state.rows)[0]).toMatchObject({
      text: shownForFixupC,
      isEdited: false
    });
    expect(toInteractiveRebasePayload(state).entries[0]).toEqual({
      action: "pick",
      hash: HASH_A,
      message: shownForFixupC
    });
    // Nobody wrote the combined text of this group: Git makes it, and no hook judges it.
    const squashed: TodoEntry[] = [
      { action: "pick", hash: HASH_A },
      { action: "squash", hash: HASH_B },
      { action: "pick", hash: HASH_C }
    ];
    const squashState = createProposalState(proposed({ entries: squashed }, { commits }), "");
    const combined = "Subject A\n\nBody A\n\nSECRET subject B\n\nBody B";
    expect(messageEditorsFor(squashState.rows)[0].text).toBe(combined);
    expect(toInteractiveRebasePayload(squashState).entries).toEqual(squashed);
    const edited = setRebaseRowMessage(squashState, HASH_A, "All of it");
    expect(toInteractiveRebasePayload(edited).entries[0].message).toBe("All of it");
    const undone = setRebaseRowMessage(edited, HASH_A, combined);
    expect(toInteractiveRebasePayload(undone).entries).toEqual(squashed);
  });

  it("shows the agent's plan in its order, and nothing arranged by us", () => {
    const entries: TodoEntry[] = [
      { action: "pick", hash: HASH_A },
      { action: "pick", hash: HASH_C },
      { action: "fixup", hash: HASH_B, fixupFlag: "-C" }
    ];
    const commits = [
      commit(HASH_A, "Commit A"),
      commit(HASH_B, "fixup! Commit A"),
      commit(HASH_C, "Commit C")
    ];
    const { controller } = open(proposed({ entries }, { commits, autoSquash: true }));
    const rows = controller.getState().rows.map(({ action, hash, fixupFlag }) => ({
      action,
      hash,
      ...(fixupFlag === undefined ? {} : { fixupFlag })
    }));
    expect(rows).toEqual(entries);
    expect(document.querySelector("#rebaseEditorAutosquash")).toBeNull();
    expect(find(".rebaseEditorBadge-amend")).toBeDefined();
  });

  it("hides nothing in names, subjects and messages", () => {
    const long = `${"word ".repeat(400)}end`;
    const commits = [
      commit(HASH_A, `${long}<b>x</b>`, { author: `Bob${RLO}ecilA` }),
      commit(HASH_B, `Fix${ZWSP}`),
      commit(HASH_C, "Commit C")
    ];
    const message = `Click Start Rebase\n\n<button>OK</button>${RLO}\n${long}`;
    const entries = PLAN.map((one) => (one.action === "reword" ? { ...one, message } : one));
    open(proposed({ entries, worktree: `/r/${ZWSP}x` }, { commits, branch: `feature${RLO}x` }));
    const row = (hash: string) => find(`.rebaseEditorRow[data-hash="${hash}"]`).textContent;
    expect(row(HASH_A)).toContain(`${long}<b>x</b>`);
    expect(row(HASH_A)).toContain("BobU+202EecilA");
    expect(row(HASH_B)).toContain("FixU+200B");
    expect(find(".rebaseEditorProposalPath").textContent).toBe("/r/U+200Bx");
    expect(find(".rebaseEditorTarget").textContent).toContain("featureU+202Ex");
    // The message is in a field, whole, and once more with what it hides.
    const field = find<HTMLTextAreaElement>(".rebaseEditorMessageInput");
    expect(field.value).toBe(message);
    const facts = find(".rebaseEditorMessageFacts").textContent;
    expect(facts).toContain(strings.rebaseMessageProposed);
    expect(facts).toContain(`Lines: 4, characters: ${message.length}`);
    expect(facts).toContain(`<button>OK</button>U+202E\n${long}`);
    expect(document.querySelectorAll("#dialog button")).toHaveLength(3 + 2 * commits.length);
  });

  it("shows a message that starts with an empty line as it is", () => {
    const entries = PLAN.map((one) =>
      one.action === "reword" ? { ...one, message: "\n\nlater" } : one
    );
    open(proposed({ entries }));
    expect(find<HTMLTextAreaElement>(".rebaseEditorMessageInput").value).toBe("\n\nlater");
  });

  it("follows the typing with what it says about a message", () => {
    open();
    const field = find<HTMLTextAreaElement>(".rebaseEditorMessageInput");
    field.value = `mine${ZWSP}`;
    field.dispatchEvent(new Event("input", { bubbles: true }));
    const facts = find(".rebaseEditorMessageFacts").textContent;
    expect(facts).not.toContain(strings.rebaseMessageProposed);
    expect(facts).toContain("mineU+200B");
    expect(find("#rebaseEditorProposalSummary").textContent).toBe(strings.rebaseProposalMovedOne);
  });

  it("can't be started at first, nor by a key", async () => {
    vi.useFakeTimers();
    try {
      const { starts } = open(proposed(), 1000);
      startButton().click();
      vi.advanceTimersByTime(999);
      expect(startButton().disabled).toBe(true);
      startButton().click();
      expect(starts).toEqual([]);
      vi.advanceTimersByTime(1);
      expect(startButton().disabled).toBe(false);
      for (const from of [
        "#rebaseEditorProposal",
        ".rebaseEditorRow",
        ".rebaseEditorMessageInput"
      ]) {
        press(find(from), "Enter", { ctrlKey: true });
        press(find(from), "Enter", { metaKey: true });
      }
      expect(starts).toEqual([]);
      startButton().click();
      expect(starts).toHaveLength(1);
    } finally {
      vi.useRealTimers();
    }
  });

  it("lets the letter keys change the plan only in the list", () => {
    const { controller } = open();
    const before = controller.getState().rows;
    for (const key of ["d", "s", "ArrowDown"]) press(find("#rebaseEditorProposal"), key);
    press(find("#rebaseEditorProposal"), "ArrowDown", { shiftKey: true });
    expect(controller.getState().rows).toBe(before);
    press(find(".rebaseEditorRow"), "d");
    expect(controller.getState().rows[0].action).toBe("drop");
  });

  it("puts the focus where no key does anything", () => {
    vi.spyOn(document, "hasFocus").mockReturnValue(true);
    open();
    expect(document.activeElement).toBe(find("#rebaseEditorProposal"));
    expect(find("#rebaseEditorProposal").getAttribute("role")).toBeNull();
    vi.restoreAllMocks();
  });

  it("takes no focus from another part of VS Code, and comes along with it later", () => {
    vi.spyOn(document, "hasFocus").mockReturnValue(false);
    const { controller } = open();
    expect(document.activeElement).toBe(document.body);
    expect(find("#rebaseEditorProposal").getAttribute("role")).toBe("alert");
    window.dispatchEvent(new Event("focus"));
    expect(document.activeElement).toBe(find("#rebaseEditorProposal"));
    // Later, it doesn't take the person out of what they do in the dialog.
    find(".rebaseEditorRow").focus();
    window.dispatchEvent(new Event("focus"));
    expect(document.activeElement).toBe(find(".rebaseEditorRow"));
    controller.destroy();
    find("#commitBox").focus();
    window.dispatchEvent(new Event("focus"));
    expect(document.activeElement).toBe(find("#commitBox"));
    vi.restoreAllMocks();
  });

  it("is a dialog for a screen reader, and leaves nothing of it behind", () => {
    const { controller } = open();
    const dialog = find("#dialog");
    expect(dialog.getAttribute("role")).toBe("dialog");
    expect(dialog.getAttribute("aria-modal")).toBe("true");
    for (const name of ["aria-labelledby", "aria-describedby"]) {
      expect(find(`#${dialog.getAttribute(name)}`).textContent).not.toBe("");
    }
    controller.destroy();
    expect(dialog.getAttributeNames().toSorted((a, b) => a.localeCompare(b))).toEqual([
      "class",
      "id"
    ]);
  });

  it("starts the plan as it came, or says that the person changed it", async () => {
    const { starts } = open();
    await armed();
    startButton().click();
    expect(starts[0]).toMatchObject({ edited: false, payload: { entries: PLAN } });
    const select = find<HTMLSelectElement>(`.rebaseEditorActionSelect[data-index="2"]`);
    select.value = "pick";
    select.dispatchEvent(new Event("change", { bubbles: true }));
    startButton().click();
    expect(starts[1].edited).toBe(true);
    find("#rebaseEditorReset").click();
    startButton().click();
    expect(starts[2]).toEqual(starts[0]);
  });

  it("starts a plan that only changes the base", async () => {
    const entries = [HASH_A, HASH_B, HASH_C].map((hash) => ({ action: "pick" as const, hash }));
    open(proposed({ entries }));
    await armed();
  });

  it("keeps the editor's own protections", async () => {
    const published = commit(HASH_A, "Commit A", { isPublished: true });
    const commits = [published, commit(HASH_B, "Commit B"), commit(HASH_C, "Commit C")];
    const { starts } = open(
      proposed({}, { commits, dirty: true, preflight: { canStart: false, reasons: ["dirty"] } })
    );
    await new Promise((resolve) => setTimeout(resolve, 20));
    for (const id of ["#rebaseEditorPublishedAck", "#rebaseEditorAutostash"]) {
      expect(startButton().disabled).toBe(true);
      find(id).click();
    }
    startButton().click();
    expect(starts[0].payload.autostash).toBe(true);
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
  },
  {
    hash: SIDE_HASH,
    parentHashes: [],
    author: "Bob",
    email: "bob@example.test",
    date: 1_700_000_050,
    message: "Unrelated side commit",
    refs: [{ hash: SIDE_HASH, name: "side", type: "head" }]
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
  answerGraph(vscodeMock.sentMessages, true);
  return vscodeMock;
}

/** What the extension sends for a refresh. A changed head is what a new commit looks like. */
function answerGraph(sentMessages: GGL.RequestMessage[], hard: boolean, commits = graphCommits) {
  receive({
    command: "loadBranches",
    requestId: latestRequest(sentMessages, "loadBranches").requestId,
    branches: ["feature", "main", "side"],
    head: "feature",
    hard,
    isRepo: true,
    error: null,
    worktrees: [],
    upstreams: {}
  });
  receive({
    command: "loadCommits",
    requestId: latestRequest(sentMessages, "loadCommits").requestId,
    commits,
    head: commits[0].hash,
    moreCommitsAvailable: false,
    hard,
    error: null
  });
}

describe("a proposal in the graph", () => {
  let sent: GGL.RequestMessage[] = [];

  beforeEach(async () => {
    sent = (await bootWebview()).sentMessages;
    sent.splice(0);
  });

  const reports = () =>
    sent.flatMap((msg) => (msg.command === "rebaseProposalState" ? [msg.state] : []));
  const show = (fields: Partial<GGL.ProposedRebase> = {}) =>
    receive({ command: "showRebaseProposal", proposal: proposed(fields) });
  const isShown = () => find("#dialog").classList.contains("isProposal");
  const isOpen = () => find("#dialog").classList.contains("active");
  const pressEscape = () =>
    document.dispatchEvent(new KeyboardEvent("keyup", { key: "Escape", bubbles: true }));

  it("says that it is shown, and starts it with its number and its repository", async () => {
    show({ repo: OTHER_REPO });
    expect(isShown()).toBe(true);
    expect(sent).toContainEqual({ command: "rebaseProposalState", id: ID, state: "shown" });
    await vi.waitFor(() => expect(startButton().disabled).toBe(false), 3000);
    startButton().click();
    expect(latestRequest(sent, "interactiveRebase")).toMatchObject({
      repo: OTHER_REPO,
      entries: PLAN,
      proposal: { id: ID, edited: false }
    });
    expect(isShown()).toBe(false);
    // Started, so it was not closed.
    expect(reports()).toEqual(["shown"]);
  });

  it("asks for the prediction in the repository of the plan", async () => {
    show({ repo: OTHER_REPO });
    await vi.waitFor(() => latestRequest(sent, "rebasePrediction"), 3000);
    // With its number, by which the extension knows to start no program for it.
    expect(latestRequest(sent, "rebasePrediction")).toMatchObject({
      repo: OTHER_REPO,
      proposalId: ID
    });
  });

  it("does not touch a dialog or a menu that is open", () => {
    const commitRow = find(`tr.commit[data-hash="${HASH_A}"]`);
    commitRow.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true }));
    const menu = find("#contextMenu").innerHTML;
    show();
    expect(find("#contextMenu").innerHTML).toBe(menu);
    find("#contextMenu .contextMenuItem").click();
    expect(isOpen()).toBe(true);
    const own = find("#dialog").innerHTML;
    show();
    expect(find("#dialog").innerHTML).toBe(own);
    expect(reports()).toEqual(["busy", "busy"]);
  });

  it("is closed by the person, and by nothing that the graph does itself", () => {
    show();
    receive({ command: "refresh" });
    const moved = [{ ...graphCommits[0], hash: "e".repeat(40) }, ...graphCommits.slice(1)];
    answerGraph(sent, false, moved);
    expect(isShown()).toBe(true);
    receive({
      command: "loadRepos",
      repos: { [OTHER_REPO]: { columnWidths: null } },
      lastActiveRepo: OTHER_REPO
    });
    expect(isShown()).toBe(true);
    expect(reports()).toEqual(["shown"]);
    pressEscape();
    expect(isOpen()).toBe(false);
    expect(reports()).toEqual(["shown", "closed"]);
    show();
    find("#dialogDismiss").click();
    expect(isOpen()).toBe(false);
    expect(reports()).toEqual(["shown", "closed", "shown", "closed"]);
  });

  it("still lets a refresh close other dialogs", () => {
    find(`tr.commit[data-hash="${HASH_A}"]`).dispatchEvent(
      new MouseEvent("contextmenu", { bubbles: true })
    );
    find("#contextMenu .contextMenuItem").click();
    expect(isOpen()).toBe(true);
    receive({
      command: "loadRepos",
      repos: { [OTHER_REPO]: { columnWidths: null } },
      lastActiveRepo: OTHER_REPO
    });
    expect(isOpen()).toBe(false);
  });

  it("is taken back by the extension, which says why", () => {
    show();
    receive({ command: "closeRebaseProposal", id: "f".repeat(16), reason: "another one" });
    expect(isShown()).toBe(true);
    receive({ command: "closeRebaseProposal", id: ID, reason: "It was <taken> back." });
    expect(isShown()).toBe(false);
    expect(find("#dialog").textContent).toContain("It was <taken> back.");
    // The extension knows; it needs no report.
    expect(reports()).toEqual(["shown"]);
    pressEscape();
    show();
    receive({ command: "closeRebaseProposal", id: ID, reason: "" });
    expect(isOpen()).toBe(false);
  });

  it("shows why a click started nothing", async () => {
    show();
    await vi.waitFor(() => expect(startButton().disabled).toBe(false), 3000);
    startButton().click();
    receive({ command: "interactiveRebase", status: "HEAD has moved." });
    expect(find("#dialog").textContent).toContain("HEAD has moved.");
  });
});
