// SPDX-License-Identifier: AGPL-3.0-or-later

import { afterEach, describe, expect, it, vi } from "vitest";
import type { GitCommitNode, GitRemote, GitRepoInfo } from "@/backend/types";
import { DEFAULT_CONTEXT_MENU_ACTIONS_VISIBILITY } from "@/contextMenuVisibility";
import type * as GGL from "@/types";
import {
  buildRemoteDropdownOptions,
  decodeRemoteOptionValue,
  encodeRemoteOptionValue,
  parseRemotesControlMode,
  REMOTE_FILTER_ALL_VALUE,
  REMOTE_FILTER_NONE_VALUE,
  resolveRemoteSelectionChange,
  selectedRemoteDropdownValues
} from "@/webview/remoteFilter";

import { createVscodeMock, receive, setupHtml } from "./setup";

const REPO = "/workspace/remotes-dropdown-repo";

type LoadBranchesRequest = Extract<GGL.RequestMessage, { command: "loadBranches" }>;
type LoadCommitsRequest = Extract<GGL.RequestMessage, { command: "loadCommits" }>;
type LoadRepoInfoRequest = Extract<GGL.RequestMessage, { command: "loadRepoInfo" }>;
type SaveRepoStateRequest = Extract<GGL.RequestMessage, { command: "saveRepoState" }>;

function makeRemote(name: string): GitRemote {
  return {
    name,
    fetchUrls: [`https://example.test/${name}.git`],
    pushUrls: [`https://example.test/${name}.git`]
  };
}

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
  repoState: GGL.GitRepoState = { columnWidths: null },
  showRemoteBranches = true,
  remotesControl: GGL.RemotesControlMode = "dropdown"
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
    repos: { [REPO]: repoState },
    showCurrentBranchByDefault: false,
    showRemoteBranches,
    remotesControl,
    showStashes: true,
    showTags: true,
    showPullButton: false,
    shortHashLength: 8,
    language: "en",
    languages: [{ id: "en", label: "English" }]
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

async function bootWithRemotes(opts: {
  remotes: string[];
  repoState?: GGL.GitRepoState;
  defaultShowRemoteBranches?: boolean;
  remotesControl?: GGL.RemotesControlMode;
}) {
  vi.resetModules();
  vi.spyOn(window, "scrollTo").mockImplementation(() => {});
  const vscodeMock = createVscodeMock();
  setupHtml(
    makeViewState(
      opts.repoState ?? { columnWidths: null },
      opts.defaultShowRemoteBranches ?? true,
      opts.remotesControl ?? "dropdown"
    )
  );
  await import("@/webview/main");

  const repoInfo: GitRepoInfo = {
    isRepo: true,
    head: "main",
    headCommit: "abc123",
    authors: ["Alice"],
    tags: [],
    remotes: opts.remotes.map(makeRemote),
    stashes: [],
    stashCount: 0,
    config: {
      userName: { local: null, global: null },
      userEmail: { local: null, global: null }
    }
  };

  const loadRepoInfoRequest: LoadRepoInfoRequest = latest(vscodeMock.sentMessages, "loadRepoInfo");
  receive({
    command: "loadRepoInfo",
    requestId: loadRepoInfoRequest.requestId,
    repoInfo,
    error: null
  });
  const loadBranchesRequest: LoadBranchesRequest = latest(vscodeMock.sentMessages, "loadBranches");
  receive({
    command: "loadBranches",
    requestId: loadBranchesRequest.requestId,
    branches: ["main", ...opts.remotes.map((remote) => `remotes/${remote}/main`)],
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

function remoteCurrentValueText(): string {
  return document.querySelector("#remoteSelect .dropdownCurrentValue")?.textContent ?? "";
}

function controlHidden(id: string): boolean {
  return (document.getElementById(id) as HTMLElement | null)?.hidden !== false;
}

function remotesControlSetting(value: GGL.JsonValue): GGL.ExtensionSetting {
  return {
    key: "git-graph-libre.remotesControl",
    configKey: "remotesControl",
    title: "Toolbar Remotes Control",
    description: "",
    type: "string",
    value,
    defaultValue: "checkbox",
    scope: "global",
    enum: ["checkbox", "dropdown"]
  };
}

function clickRemoteOptionByIndex(index: number) {
  const root = document.getElementById("remoteSelect");
  if (!root?.classList.contains("dropdownOpen")) {
    root
      ?.querySelector<HTMLElement>(".dropdownCurrentValue")
      ?.dispatchEvent(new MouseEvent("click", { bubbles: true }));
  }
  const options = root?.querySelectorAll<HTMLElement>(".dropdownOption");
  const target = options?.[index];
  if (target === undefined) throw new Error(`Missing remote option at index ${index}`);
  target.dispatchEvent(new MouseEvent("click", { bubbles: true }));
}

describe("remoteFilter helpers", () => {
  it("parses the remotesControl mode with the checkbox as the fallback default", () => {
    expect(parseRemotesControlMode("dropdown")).toBe("dropdown");
    expect(parseRemotesControlMode("checkbox")).toBe("checkbox");
    expect(parseRemotesControlMode(undefined)).toBe("checkbox");
    expect(parseRemotesControlMode("bogus")).toBe("checkbox");
    expect(parseRemotesControlMode(null)).toBe("checkbox");
  });

  it("encodes and decodes remote values without colliding with the none sentinel", () => {
    expect(encodeRemoteOptionValue("none")).toBe("remote:none");
    expect(decodeRemoteOptionValue("remote:none")).toBe("none");
    expect(decodeRemoteOptionValue(REMOTE_FILTER_NONE_VALUE)).toBeNull();
    expect(decodeRemoteOptionValue(REMOTE_FILTER_ALL_VALUE)).toBeNull();
    expect(decodeRemoteOptionValue("remote:")).toBeNull();
  });

  it("builds options with exclusive Show All and None (local only) entries", () => {
    expect(
      buildRemoteDropdownOptions(["origin", "upstream"], {
        showAll: "Show All",
        none: "None (local only)"
      })
    ).toEqual([
      { name: "Show All", value: "", exclusive: true },
      { name: "None (local only)", value: "none", exclusive: true },
      { name: "origin", value: "remote:origin" },
      { name: "upstream", value: "remote:upstream" }
    ]);
  });

  it("derives dropdown selection from showRemoteBranches and hiddenRemotes", () => {
    expect(
      selectedRemoteDropdownValues({
        showRemoteBranches: false,
        hiddenRemotes: [],
        remoteNames: ["origin", "upstream"]
      })
    ).toEqual(["none"]);

    expect(
      selectedRemoteDropdownValues({
        showRemoteBranches: true,
        hiddenRemotes: [],
        remoteNames: []
      })
    ).toEqual([""]);

    expect(
      selectedRemoteDropdownValues({
        showRemoteBranches: true,
        hiddenRemotes: ["origin", "upstream"],
        remoteNames: ["origin", "upstream"]
      })
    ).toEqual(["none"]);

    expect(
      selectedRemoteDropdownValues({
        showRemoteBranches: true,
        hiddenRemotes: [],
        remoteNames: ["origin", "upstream"]
      })
    ).toEqual([""]);

    expect(
      selectedRemoteDropdownValues({
        showRemoteBranches: true,
        hiddenRemotes: ["upstream"],
        remoteNames: ["origin", "upstream", "fork"]
      })
    ).toEqual(["remote:origin", "remote:fork"]);
  });

  it("maps dropdown selections onto showRemoteBranches and hiddenRemotes", () => {
    expect(
      resolveRemoteSelectionChange({
        selectedValues: ["none"],
        remoteNames: ["origin", "upstream"],
        currentHiddenRemotes: ["upstream"]
      })
    ).toEqual({ showRemoteBranches: "disabled", hiddenRemotes: ["upstream"] });

    expect(
      resolveRemoteSelectionChange({
        selectedValues: [""],
        remoteNames: ["origin", "upstream"],
        currentHiddenRemotes: ["upstream"]
      })
    ).toEqual({ showRemoteBranches: "enabled", hiddenRemotes: [] });

    expect(
      resolveRemoteSelectionChange({
        selectedValues: ["remote:origin", "remote:fork"],
        remoteNames: ["origin", "upstream", "fork"],
        currentHiddenRemotes: []
      })
    ).toEqual({ showRemoteBranches: "enabled", hiddenRemotes: ["upstream"] });

    expect(
      resolveRemoteSelectionChange({
        selectedValues: ["remote:missing"],
        remoteNames: ["origin"],
        currentHiddenRemotes: []
      })
    ).toEqual({ showRemoteBranches: "enabled", hiddenRemotes: [] });
  });
});

describe("toolbar Remotes dropdown", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("shows only the quick checkbox on the navbar in checkbox mode", async () => {
    await bootWithRemotes({ remotes: ["origin"], remotesControl: "checkbox" });

    expect(controlHidden("showRemoteBranchesControl")).toBe(false);
    expect(controlHidden("remoteControl")).toBe(true);
    expect(
      (document.getElementById("showRemoteBranchesCheckbox") as HTMLInputElement).checked
    ).toBe(true);
  });

  it("shows only the Remotes dropdown on the navbar in dropdown mode", async () => {
    await bootWithRemotes({ remotes: ["origin"], remotesControl: "dropdown" });

    expect(controlHidden("remoteControl")).toBe(false);
    expect(controlHidden("showRemoteBranchesControl")).toBe(true);
  });

  it("swaps the navbar control live when remotesControl changes in the Settings hub", async () => {
    await bootWithRemotes({ remotes: ["origin"], remotesControl: "checkbox" });
    expect(controlHidden("showRemoteBranchesControl")).toBe(false);
    expect(controlHidden("remoteControl")).toBe(true);

    // A hub write echoes the whole settings list back as raw values.
    receive({
      command: "updateExtensionSetting",
      key: "git-graph-libre.remotesControl",
      status: null,
      settings: [remotesControlSetting("dropdown")]
    });

    expect(controlHidden("remoteControl")).toBe(false);
    expect(controlHidden("showRemoteBranchesControl")).toBe(true);

    receive({
      command: "updateExtensionSetting",
      key: "git-graph-libre.remotesControl",
      status: null,
      settings: [remotesControlSetting("checkbox")]
    });

    expect(controlHidden("showRemoteBranchesControl")).toBe(false);
    expect(controlHidden("remoteControl")).toBe(true);
  });

  it("falls back to the quick checkbox when the hub echoes an unknown mode", async () => {
    await bootWithRemotes({ remotes: ["origin"], remotesControl: "dropdown" });
    expect(controlHidden("remoteControl")).toBe(false);

    receive({
      command: "updateExtensionSetting",
      key: "git-graph-libre.remotesControl",
      status: null,
      settings: [remotesControlSetting("bogus")]
    });

    expect(controlHidden("showRemoteBranchesControl")).toBe(false);
    expect(controlHidden("remoteControl")).toBe(true);
  });

  it("filters any combination of remotes, normalizes full selection to Show All, and supports None (local only)", async () => {
    const { vscodeMock } = await bootWithRemotes({ remotes: ["origin", "upstream", "fork"] });

    expect(remoteCurrentValueText()).toBe("Show All");

    // Pick only "origin" (index 2).
    vscodeMock.clearMessages();
    clickRemoteOptionByIndex(2);

    expect(remoteCurrentValueText()).toBe("origin");
    expect(latest(vscodeMock.sentMessages, "saveRepoState") as SaveRepoStateRequest).toMatchObject({
      repo: REPO,
      state: { showRemoteBranches: "enabled", hiddenRemotes: ["upstream", "fork"] }
    });
    expect(latest(vscodeMock.sentMessages, "loadBranches")).toMatchObject({
      showRemoteBranches: true,
      hiddenRemotes: ["upstream", "fork"]
    });

    // Add "fork" (index 4) to create a multi-remote combination.
    vscodeMock.clearMessages();
    clickRemoteOptionByIndex(4);

    expect(remoteCurrentValueText()).toBe("origin, fork");
    expect(latest(vscodeMock.sentMessages, "loadBranches")).toMatchObject({
      showRemoteBranches: true,
      hiddenRemotes: ["upstream"]
    });

    // Adding the last remaining remote ("upstream", index 3) collapses cleanly back to Show All.
    vscodeMock.clearMessages();
    clickRemoteOptionByIndex(3);

    expect(remoteCurrentValueText()).toBe("Show All");
    const savedAll = latest(vscodeMock.sentMessages, "saveRepoState") as SaveRepoStateRequest;
    expect(savedAll.state.showRemoteBranches).toBe("enabled");
    expect(savedAll.state.hiddenRemotes).toBeUndefined();
    expect(latest(vscodeMock.sentMessages, "loadBranches")).toMatchObject({
      showRemoteBranches: true,
      hiddenRemotes: []
    });

    // Pick "None (local only)" (index 1).
    vscodeMock.clearMessages();
    clickRemoteOptionByIndex(1);

    expect(remoteCurrentValueText()).toBe("None (local only)");
    expect(latest(vscodeMock.sentMessages, "saveRepoState") as SaveRepoStateRequest).toMatchObject({
      repo: REPO,
      state: { showRemoteBranches: "disabled" }
    });
    expect(latest(vscodeMock.sentMessages, "loadBranches")).toMatchObject({
      showRemoteBranches: false
    });

    // Picking a single remote from None re-enables remote branches for just that remote.
    vscodeMock.clearMessages();
    clickRemoteOptionByIndex(3);

    expect(remoteCurrentValueText()).toBe("upstream");
    expect(latest(vscodeMock.sentMessages, "loadBranches")).toMatchObject({
      showRemoteBranches: true,
      hiddenRemotes: ["origin", "fork"]
    });

    // Picking Show All (index 0) restores every remote.
    vscodeMock.clearMessages();
    clickRemoteOptionByIndex(0);

    expect(remoteCurrentValueText()).toBe("Show All");
    expect(latest(vscodeMock.sentMessages, "loadBranches")).toMatchObject({
      showRemoteBranches: true,
      hiddenRemotes: []
    });
  });

  it("stays in sync when remotes are hidden from the Repository Settings popup", async () => {
    await bootWithRemotes({ remotes: ["origin", "upstream"] });
    expect(remoteCurrentValueText()).toBe("Show All");

    document
      .getElementById("settingsBtn")
      ?.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    const hideUpstreamBtn = document.querySelector<HTMLButtonElement>(
      '#settingsWidget .settingsToggleRemoteVisibility[data-remote="upstream"]'
    );
    expect(hideUpstreamBtn).not.toBeNull();
    hideUpstreamBtn?.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    expect(remoteCurrentValueText()).toBe("origin");

    const hideOriginBtn = document.querySelector<HTMLButtonElement>(
      '#settingsWidget .settingsToggleRemoteVisibility[data-remote="origin"]'
    );
    hideOriginBtn?.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    expect(remoteCurrentValueText()).toBe("None (local only)");
  });

  it("handles a remote literally named 'none' without colliding with None (local only)", async () => {
    const { vscodeMock } = await bootWithRemotes({ remotes: ["origin", "none"] });

    vscodeMock.clearMessages();
    clickRemoteOptionByIndex(3); // remote literally named "none"

    expect(remoteCurrentValueText()).toBe("none");
    expect(latest(vscodeMock.sentMessages, "loadBranches")).toMatchObject({
      showRemoteBranches: true,
      hiddenRemotes: ["origin"]
    });
  });
});
