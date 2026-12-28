// SPDX-License-Identifier: AGPL-3.0-or-later
import { beforeEach, describe, expect, it, vi } from "vitest";

import type {
  GitCommitNode,
  GitRebaseRangeCommit,
  GitRebaseRangeResult,
  GitRepoInfo
} from "@/backend/types";
import {
  DEFAULT_CONTEXT_MENU_ACTIONS_VISIBILITY,
  normalizeContextMenuActionsVisibility
} from "@/contextMenuVisibility";
import { getWebviewLocalizedStrings } from "@/extension/webviewL10n";
import type * as GGL from "@/types";
import {
  combinedGroupMessage,
  createRebaseEditorState,
  type InteractiveRebaseStartPayload,
  isRebaseStateModified,
  openRebaseEditorDialog,
  resetRebaseEditorState,
  setAutosquashEnabled,
  toInteractiveRebasePayload
} from "@/webview/rebaseEditor";

import { createVscodeMock, receive, setupHtml } from "../setup";

const strings = getWebviewLocalizedStrings();
const REPO = "/workspace/autosquash";

const ROOT_HASH = "0000000000000000000000000000000000000000";
const HASH_A = "aaaa1111aaaa1111aaaa1111aaaa1111aaaa1111";
const HASH_B = "bbbb2222bbbb2222bbbb2222bbbb2222bbbb2222";
const HASH_FIX = "cccc3333cccc3333cccc3333cccc3333cccc3333";
const HASH_AMEND = "dddd4444dddd4444dddd4444dddd4444dddd4444";
const HASH_SIDE = "eeee5555eeee5555eeee5555eeee5555eeee5555";

function makeCommit(
  hash: string,
  subject: string,
  overrides: Partial<GitRebaseRangeCommit> = {}
): GitRebaseRangeCommit {
  return {
    hash,
    subject,
    body: "",
    author: "Alice",
    email: "alice@example.test",
    parents: [ROOT_HASH],
    tree: "7".repeat(40),
    isMerge: false,
    isPublished: false,
    ...overrides
  };
}

function makeRange(overrides: Partial<GitRebaseRangeResult> = {}): GitRebaseRangeResult {
  const commits = overrides.commits ?? [
    makeCommit(HASH_A, "Alpha feature"),
    makeCommit(HASH_B, "Beta feature", { parents: [HASH_A] }),
    makeCommit(HASH_FIX, "fixup! Alpha feature", { parents: [HASH_B] }),
    makeCommit(HASH_AMEND, "amend! Beta feature", {
      parents: [HASH_FIX],
      body: "Beta feature (renamed)"
    })
  ];
  return {
    commits,
    mergeCount: 0,
    dirty: false,
    hasUntracked: false,
    inProgress: false,
    inProgressKind: null,
    detached: false,
    branch: "feature/autosquash",
    upstream: null,
    alreadyUsedElsewhere: false,
    tooLong: false,
    autoSquash: null,
    preflight: { canStart: true, reasons: [] },
    error: null,
    ...overrides
  };
}

function mountDialogDom(): { dialog: HTMLElement; dialogBacking: HTMLElement } {
  (globalThis as unknown as { l10n: typeof strings }).l10n = strings;
  document.body.innerHTML = '<div id="dialogBacking"></div><div id="dialog"></div>';
  const dialog = document.getElementById("dialog");
  const dialogBacking = document.getElementById("dialogBacking");
  if (dialog === null || dialogBacking === null) {
    throw new Error("Missing dialog DOM elements");
  }
  return { dialog, dialogBacking };
}

describe("rebaseEditor autosquash model and view (F2-06)", () => {
  beforeEach(() => {
    document.body.innerHTML = "";
  });

  it("hides the autosquash switch when no markers exist in the range", () => {
    const { dialog, dialogBacking } = mountDialogDom();
    const state = createRebaseEditorState(
      makeRange({
        commits: [makeCommit(HASH_A, "Alpha"), makeCommit(HASH_B, "Beta", { parents: [HASH_A] })]
      }),
      { base: ROOT_HASH, baseLabel: "00000000" }
    );
    expect(state.hasAutosquashMarkers).toBe(false);
    expect(state.autosquashEnabled).toBe(false);

    const controller = openRebaseEditorDialog(
      dialog,
      dialogBacking,
      state,
      { shortHashLength: 8 },
      { onStart: () => undefined, onCancel: () => undefined }
    );
    expect(dialog.querySelector("#rebaseEditorAutosquashBar")).toBeNull();
    controller.destroy();
  });

  it("defaults autosquash ON when markers exist and rebase.autoSquash is unset or true, and OFF when false", () => {
    const onDefault = createRebaseEditorState(makeRange({ autoSquash: null }), {
      base: ROOT_HASH,
      baseLabel: "00000000"
    });
    expect(onDefault.hasAutosquashMarkers).toBe(true);
    expect(onDefault.autosquashEnabled).toBe(true);
    expect(onDefault.rows.map((r) => [r.hash, r.action, r.fixupFlag])).toEqual([
      [HASH_A, "pick", undefined],
      [HASH_FIX, "fixup", undefined],
      [HASH_B, "pick", undefined],
      [HASH_AMEND, "fixup", "-C"]
    ]);
    expect(isRebaseStateModified(onDefault)).toBe(true);

    const onTrue = createRebaseEditorState(makeRange({ autoSquash: true }), {
      base: ROOT_HASH,
      baseLabel: "00000000"
    });
    expect(onTrue.autosquashEnabled).toBe(true);

    const offConfig = createRebaseEditorState(makeRange({ autoSquash: false }), {
      base: ROOT_HASH,
      baseLabel: "00000000"
    });
    expect(offConfig.hasAutosquashMarkers).toBe(true);
    expect(offConfig.autosquashEnabled).toBe(false);
    expect(offConfig.rows.map((r) => [r.hash, r.action])).toEqual([
      [HASH_A, "pick"],
      [HASH_B, "pick"],
      [HASH_FIX, "pick"],
      [HASH_AMEND, "pick"]
    ]);
    expect(isRebaseStateModified(offConfig)).toBe(false);
  });

  it("toggles autosquash off to restore source order and carries fixupFlag -C in the payload", () => {
    const initial = createRebaseEditorState(makeRange(), {
      base: ROOT_HASH,
      baseLabel: "00000000"
    });
    expect(combinedGroupMessage(initial.rows, 2, [3])).toBe("Beta feature (renamed)");

    const payload = toInteractiveRebasePayload(initial);
    expect(payload.entries).toEqual([
      { action: "pick", hash: HASH_A },
      { action: "fixup", hash: HASH_FIX },
      { action: "pick", hash: HASH_B },
      { action: "fixup", hash: HASH_AMEND, fixupFlag: "-C" }
    ]);
    expect(payload.rangeHashes).toEqual([HASH_A, HASH_B, HASH_FIX, HASH_AMEND]);

    const restored = setAutosquashEnabled(initial, false);
    expect(restored.autosquashEnabled).toBe(false);
    expect(restored.rows.map((r) => [r.hash, r.action])).toEqual([
      [HASH_A, "pick"],
      [HASH_B, "pick"],
      [HASH_FIX, "pick"],
      [HASH_AMEND, "pick"]
    ]);
    expect(isRebaseStateModified(restored)).toBe(false);

    const reset = resetRebaseEditorState(initial);
    expect(reset.autosquashEnabled).toBe(false);
    expect(isRebaseStateModified(reset)).toBe(false);
  });

  it("renders the autosquash switch, shows the fixup -C badge, toggles rows, and syncs on Reset", () => {
    const { dialog, dialogBacking } = mountDialogDom();
    const starts: InteractiveRebaseStartPayload[] = [];
    const controller = openRebaseEditorDialog(
      dialog,
      dialogBacking,
      createRebaseEditorState(makeRange(), { base: ROOT_HASH, baseLabel: "00000000" }),
      { shortHashLength: 8 },
      { onStart: (payload) => starts.push(payload), onCancel: () => undefined }
    );

    const toggle = dialog.querySelector<HTMLInputElement>("#rebaseEditorAutosquash");
    expect(toggle?.checked).toBe(true);
    expect(dialog.querySelector(".rebaseEditorBadge-amend")?.textContent).toBe(
      strings.rebaseBadgeAmend
    );
    expect(
      Array.from(dialog.querySelectorAll<HTMLElement>(".rebaseEditorRow")).map(
        (r) => r.dataset.hash
      )
    ).toEqual([HASH_A, HASH_FIX, HASH_B, HASH_AMEND]);

    // Turn autosquash off -> restores source order, hides fixup -C badge, disables Start.
    if (toggle === null) throw new Error("Missing autosquash toggle");
    toggle.checked = false;
    toggle.dispatchEvent(new Event("change", { bubbles: true }));
    expect(
      Array.from(dialog.querySelectorAll<HTMLElement>(".rebaseEditorRow")).map(
        (r) => r.dataset.hash
      )
    ).toEqual([HASH_A, HASH_B, HASH_FIX, HASH_AMEND]);
    expect(dialog.querySelector(".rebaseEditorBadge-amend")).toBeNull();
    expect(dialog.querySelector<HTMLButtonElement>("#dialogAction")?.disabled).toBe(true);

    // Turn autosquash back on and Start -> sends arranged todo with fixupFlag -C.
    toggle.checked = true;
    toggle.dispatchEvent(new Event("change", { bubbles: true }));
    dialog.querySelector<HTMLButtonElement>("#dialogAction")?.click();
    expect(starts).toHaveLength(1);
    expect(starts[0].entries[3]).toEqual({
      action: "fixup",
      hash: HASH_AMEND,
      fixupFlag: "-C"
    });

    // Reset unchecks the toggle.
    dialog.querySelector<HTMLButtonElement>("#rebaseEditorReset")?.click();
    expect(dialog.querySelector<HTMLInputElement>("#rebaseEditorAutosquash")?.checked).toBe(false);
    controller.destroy();
  });
});

describe("fixup/squash/reword context menu visibility and dialogs (F2-06)", () => {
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
    graphColors: ["oklch(59% 0.21 255)"],
    graphFontSize: 13,
    graphRowHeight: 24,
    graphStyle: "rounded",
    revealHighlightColor: "oklch(68% 0.16 245)",
    customBranchGlobPatterns: [],
    includeReflog: false,
    includeOtherRefs: false,
    includeUnreachableCommits: false,
    initialLoadCommits: 100,
    loadMoreCommits: 100,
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

  const repoInfo: GitRepoInfo = {
    isRepo: true,
    head: "main",
    headCommit: HASH_B,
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

  const commits: GitCommitNode[] = [
    {
      hash: HASH_B,
      parentHashes: [HASH_A],
      author: "Alice",
      email: "alice@example.test",
      date: 200,
      message: "Beta feature",
      refs: [{ hash: HASH_B, name: "main", type: "head" }]
    },
    {
      hash: HASH_SIDE,
      parentHashes: [ROOT_HASH],
      author: "Alice",
      email: "alice@example.test",
      date: 150,
      message: "Side branch commit",
      refs: [{ hash: HASH_SIDE, name: "side", type: "head" }]
    },
    {
      hash: HASH_A,
      parentHashes: [ROOT_HASH],
      author: "Alice",
      email: "alice@example.test",
      date: 100,
      message: "Alpha feature",
      refs: []
    },
    {
      hash: ROOT_HASH,
      parentHashes: [],
      author: "Alice",
      email: "alice@example.test",
      date: 50,
      message: "Initial commit",
      refs: []
    }
  ];

  async function bootGraph(
    visibility: GGL.ContextMenuActionsVisibility = DEFAULT_CONTEXT_MENU_ACTIONS_VISIBILITY
  ) {
    vi.resetModules();
    const viewState: GGL.GitGraphViewState = {
      ...defaultViewState,
      contextMenuActionsVisibility: visibility
    };
    setupHtml(viewState);
    const vscodeMock = createVscodeMock();
    (globalThis as unknown as { viewState: GGL.GitGraphViewState }).viewState = viewState;
    (globalThis as unknown as { l10n: typeof strings }).l10n = strings;
    await import("@/webview/main");

    const latest = <K extends GGL.RequestMessage["command"]>(command: K) => {
      const msg = [...vscodeMock.sentMessages].reverse().find((m) => m.command === command);
      if (msg === undefined) throw new Error(`Missing request ${command}`);
      return msg as Extract<GGL.RequestMessage, { command: K }>;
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
      branches: ["main", "side"],
      head: "main",
      hard: true,
      isRepo: true,
      error: null,
      worktrees: [],
      upstreams: {}
    });
    receive({
      command: "loadCommits",
      requestId: latest("loadCommits").requestId,
      commits,
      head: HASH_B,
      moreCommitsAvailable: false,
      hard: true,
      error: null
    });
    return { vscodeMock, latest };
  }

  function openMenuOn(hash: string): string[] {
    document
      .querySelector<HTMLElement>(`tr.commit[data-hash="${hash}"]`)
      ?.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true }));
    return Array.from(document.querySelectorAll<HTMLElement>("#contextMenu .contextMenuItem")).map(
      (item) => item.textContent ?? ""
    );
  }

  // The dialog's inputs, by index: the two selects, then two live notes, then
  // the squash and reword message boxes, each shown only for its own type.
  const TYPE = 0;
  const REFERENCE = 1;
  const SQUASH_MESSAGE = 4;
  const REWORD_MESSAGE = 5;

  type Latest = Awaited<ReturnType<typeof bootGraph>>["latest"];
  type DialogInfo = Partial<
    Omit<
      Extract<GGL.ResponseMessage, { command: "fixupDialogInfo" }>,
      "command" | "requestId" | "repo"
    >
  >;
  const itemTitle = `${strings.rebaseCreateAutosquash}…`;

  function clickAutosquashItem(hash: string) {
    openMenuOn(hash);
    const item = Array.from(
      document.querySelectorAll<HTMLElement>("#contextMenu .contextMenuItem")
    ).find((element) => element.textContent === itemTitle);
    if (item === undefined) throw new Error("Missing the Create Autosquash Commit item");
    item.click();
  }

  /** Opens the dialog on `hash` and answers its info request. */
  function openDialog(latest: Latest, hash: string, info: DialogInfo = {}) {
    clickAutosquashItem(hash);
    const request = latest("fixupDialogInfo");
    expect(request.target).toBe(hash);
    receive({
      command: "fixupDialogInfo",
      requestId: request.requestId,
      repo: REPO,
      stagedCount: 2,
      targetShortHash: hash.slice(0, 8),
      targetSubject: "Alpha feature",
      targetMessage: "Alpha feature",
      error: null,
      ...info
    } as GGL.ResponseMessage);
  }

  const dialogText = () => document.getElementById("dialog")?.textContent ?? "";
  const dialogClass = () => document.getElementById("dialog")?.className;
  const control = <T extends HTMLElement>(index: number) =>
    document.getElementById(`dialogInput${index}`) as T;
  const rowHidden = (index: number) => document.getElementById(`dialogInputRow${index}`)?.hidden;
  const sentCommits = (mock: { sentMessages: Array<{ command: string }> }) =>
    mock.sentMessages.filter((message) => message.command === "commitFixup");

  function choose(index: number, value: string) {
    const select = control<HTMLSelectElement>(index);
    select.value = value;
    select.dispatchEvent(new Event("change", { bubbles: true }));
  }

  function type(index: number, text: string) {
    const box = control<HTMLTextAreaElement>(index);
    box.value = text;
    box.dispatchEvent(new Event("input", { bubbles: true }));
  }

  it("defaults createAutosquash to visible and honors an override", () => {
    expect(normalizeContextMenuActionsVisibility({}).commit.createAutosquash).toBe(true);
    expect(
      normalizeContextMenuActionsVisibility({ commit: { createAutosquash: false } }).commit
        .createAutosquash
    ).toBe(false);
  });

  it("offers one Create Autosquash Commit item, only on HEAD and its ancestors, and respects its visibility setting", async () => {
    await bootGraph();

    const onAncestor = openMenuOn(HASH_A);
    expect(onAncestor).toContain(itemTitle);
    // The three separate items it replaces are gone.
    for (const retired of ["Create Fixup", "Create Squash", "Create Reword"]) {
      expect(onAncestor.some((title) => title.startsWith(retired))).toBe(false);
    }
    expect(openMenuOn(HASH_B)).toContain(itemTitle);
    expect(openMenuOn(HASH_SIDE)).not.toContain(itemTitle);

    await bootGraph({
      ...DEFAULT_CONTEXT_MENU_ACTIONS_VISIBILITY,
      commit: { ...DEFAULT_CONTEXT_MENU_ACTIONS_VISIBILITY.commit, createAutosquash: false }
    });
    expect(openMenuOn(HASH_A)).not.toContain(itemTitle);
  });

  it("opens on a fixup that names the commit by its hash, and sends exactly that", async () => {
    const { vscodeMock, latest } = await bootGraph();
    openDialog(latest, HASH_A);

    expect(dialogText()).toContain("Create Autosquash Commit for");
    const typeSelect = control<HTMLSelectElement>(TYPE);
    const referenceSelect = control<HTMLSelectElement>(REFERENCE);
    expect(Array.from(typeSelect.options).map((option) => option.value)).toEqual([
      "fixup",
      "squash",
      "reword"
    ]);
    expect(Array.from(typeSelect.options).map((option) => option.textContent)).toEqual([
      strings.rebaseActionFixup,
      strings.rebaseActionSquash,
      strings.rebaseActionReword
    ]);
    expect(typeSelect.value).toBe("fixup");
    // The hash is the default way to name the commit, and the subject the alternative.
    expect(Array.from(referenceSelect.options).map((option) => option.value)).toEqual([
      "hash",
      "subject"
    ]);
    expect(referenceSelect.value).toBe("hash");
    expect(dialogText()).toContain("fixup! aaaa1111");
    expect(dialogText()).not.toContain("fixup! Alpha feature");
    expect(dialogClass()).toBe("active");

    document.getElementById("dialogAction")?.click();
    expect(sentCommits(vscodeMock)).toHaveLength(1);
    expect(latest("commitFixup")).toEqual({
      command: "commitFixup",
      repo: REPO,
      target: HASH_A,
      kind: "fixup",
      reference: "hash"
    });
  });

  it("previews the message as the type and the reference change", async () => {
    const { latest } = await bootGraph();
    openDialog(latest, HASH_A);

    choose(TYPE, "squash");
    expect(dialogText()).toContain("squash! aaaa1111");
    expect(dialogText()).not.toContain("fixup! aaaa1111");

    choose(REFERENCE, "subject");
    expect(dialogText()).toContain("squash! Alpha feature");
    expect(dialogText()).not.toContain("squash! aaaa1111");

    choose(TYPE, "reword");
    expect(dialogText()).toContain("amend! Alpha feature");

    choose(REFERENCE, "hash");
    expect(dialogText()).toContain("amend! aaaa1111");
    expect(dialogText()).not.toContain("amend! Alpha feature");
  });

  it("shows the message box of the chosen type only", async () => {
    const { latest } = await bootGraph();
    openDialog(latest, HASH_A, { targetMessage: "Alpha feature\n\nBody text" });

    expect(rowHidden(SQUASH_MESSAGE)).toBe(true);
    expect(rowHidden(REWORD_MESSAGE)).toBe(true);

    choose(TYPE, "squash");
    expect(rowHidden(SQUASH_MESSAGE)).toBe(false);
    expect(rowHidden(REWORD_MESSAGE)).toBe(true);
    expect(control<HTMLTextAreaElement>(SQUASH_MESSAGE).value).toBe("");

    choose(TYPE, "reword");
    expect(rowHidden(SQUASH_MESSAGE)).toBe(true);
    expect(rowHidden(REWORD_MESSAGE)).toBe(false);
    // A reword starts from the commit's own message.
    expect(control<HTMLTextAreaElement>(REWORD_MESSAGE).value).toBe("Alpha feature\n\nBody text");
  });

  it("blocks fixup and squash when nothing is staged, but not reword", async () => {
    const { vscodeMock, latest } = await bootGraph();
    openDialog(latest, HASH_A, { stagedCount: 0, targetMessage: "Alpha feature\n\nBody text" });

    // Fixup: held back, and says why.
    expect(dialogClass()).toBe("active noInput");
    expect(dialogText()).toContain(strings.rebaseFixupNoStagedChanges);
    document.getElementById("dialogAction")?.click();
    expect(sentCommits(vscodeMock)).toHaveLength(0);

    // Squash needs staged changes too.
    choose(TYPE, "squash");
    expect(dialogClass()).toBe("active noInput");

    // Reword needs none: it makes an empty commit.
    choose(TYPE, "reword");
    expect(dialogClass()).toBe("active");
    expect(dialogText()).toContain(strings.rebaseRewordEmptyNote);
    expect(dialogText()).not.toContain(strings.rebaseFixupNoStagedChanges);
    document.getElementById("dialogAction")?.click();
    expect(latest("commitFixup")).toEqual({
      command: "commitFixup",
      repo: REPO,
      target: HASH_A,
      kind: "reword",
      reference: "hash",
      message: "Alpha feature\n\nBody text"
    });
  });

  it("sends the squash note, and the subject reference when it is chosen", async () => {
    const { latest } = await bootGraph();
    openDialog(latest, HASH_A);
    expect(dialogText()).toContain("2 files");

    choose(TYPE, "squash");
    choose(REFERENCE, "subject");
    type(SQUASH_MESSAGE, "Extra squash note");
    document.getElementById("dialogAction")?.click();

    expect(latest("commitFixup")).toEqual({
      command: "commitFixup",
      repo: REPO,
      target: HASH_A,
      kind: "squash",
      reference: "subject",
      message: "Extra squash note"
    });
  });

  it("holds a reword back until it has a message", async () => {
    const { vscodeMock, latest } = await bootGraph();
    openDialog(latest, HASH_A, { stagedCount: 0 });

    choose(TYPE, "reword");
    type(REWORD_MESSAGE, "");
    expect(dialogClass()).toBe("active noInput");
    document.getElementById("dialogAction")?.click();
    expect(sentCommits(vscodeMock)).toHaveLength(0);

    type(REWORD_MESSAGE, "Alpha feature (reworded)");
    expect(dialogClass()).toBe("active");
    document.getElementById("dialogAction")?.click();
    expect(latest("commitFixup")).toMatchObject({
      kind: "reword",
      reference: "hash",
      message: "Alpha feature (reworded)"
    });
  });
});
