// SPDX-License-Identifier: AGPL-3.0-or-later

import { describe, expect, it, vi } from "vitest";

import type { GitCommitNode, GitRepoInfo } from "@/backend/types";
import { DEFAULT_CONTEXT_MENU_ACTIONS_VISIBILITY } from "@/contextMenuVisibility";
import type * as GGL from "@/types";

import { createVscodeMock, receive, setupHtml } from "./setup";

const REPO = "/workspace/add-tag-auto-name";
const SETTING_CONFIG_KEY = "dialog.addTag.autoIncrementName";

type BootOptions = {
  addTagAutoIncrementName?: boolean;
  tags?: string[];
};

function makeViewState(addTagAutoIncrementName?: boolean): GGL.GitGraphViewState {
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
    showTagRemotes: "off",
    ...(addTagAutoIncrementName === undefined ? {} : { addTagAutoIncrementName }),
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
}

function makeRepoInfo(tags: string[]): GitRepoInfo {
  return {
    isRepo: true,
    head: "main",
    headCommit: "aaa1111",
    authors: ["Alice"],
    tags,
    remotes: [],
    stashes: [],
    stashCount: 0,
    config: {
      userName: { local: null, global: null },
      userEmail: { local: null, global: null }
    }
  };
}

const commits: GitCommitNode[] = [
  {
    hash: "aaa1111",
    parentHashes: ["bbb2222"],
    author: "Alice",
    email: "alice@example.com",
    date: 1_700_000_000,
    message: "Head commit",
    refs: [{ hash: "aaa1111", name: "main", type: "head" }]
  },
  {
    hash: "bbb2222",
    parentHashes: [],
    author: "Bob",
    email: "bob@example.com",
    date: 1_699_000_000,
    message: "Initial commit",
    refs: [{ hash: "bbb2222", name: "v1.12.2", type: "tag" }]
  }
];

function latest<T extends GGL.RequestMessage["command"]>(
  messages: GGL.RequestMessage[],
  command: T
): Extract<GGL.RequestMessage, { command: T }> {
  for (let i = messages.length - 1; i >= 0; i -= 1) {
    const msg = messages[i];
    if (msg.command === command) return msg as Extract<GGL.RequestMessage, { command: T }>;
  }
  throw new Error(`Missing ${command} request`);
}

function nearestTagRequests(messages: GGL.RequestMessage[]) {
  return messages.filter(
    (msg): msg is Extract<GGL.RequestMessage, { command: "nearestTag" }> =>
      msg.command === "nearestTag"
  );
}

function receiveAutoIncrementSetting(value: boolean) {
  const key = `git-graph-libre.${SETTING_CONFIG_KEY}`;
  receive({
    command: "updateExtensionSetting",
    key,
    status: null,
    settings: [
      {
        key,
        configKey: SETTING_CONFIG_KEY,
        title: "Add Tag Dialog: Auto-Increment Name",
        description: "",
        type: "boolean",
        value,
        defaultValue: false,
        scope: "global"
      }
    ]
  });
}

async function bootWebview(opts: BootOptions = {}) {
  vi.resetModules();
  vi.spyOn(window, "scrollTo").mockImplementation(() => {});
  const vscodeMock = createVscodeMock();
  setupHtml(makeViewState(opts.addTagAutoIncrementName));
  await import("@/webview/main");

  receive({
    command: "loadRepoInfo",
    requestId: latest(vscodeMock.sentMessages, "loadRepoInfo").requestId,
    repoInfo: makeRepoInfo(opts.tags ?? ["v1.12.2"]),
    error: null
  });
  receive({
    command: "loadBranches",
    requestId: latest(vscodeMock.sentMessages, "loadBranches").requestId,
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
    requestId: latest(vscodeMock.sentMessages, "loadCommits").requestId,
    commits,
    head: "aaa1111",
    moreCommitsAvailable: false,
    hard: true,
    error: null
  });
  return vscodeMock;
}

function openAddTagFromCommit(hash: string) {
  const row = document.querySelector<HTMLElement>(`tr.commit[data-hash="${hash}"]`);
  expect(row).not.toBeNull();
  row?.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true }));
  const item = Array.from(document.querySelectorAll<HTMLElement>("#contextMenu .contextMenuItem"))
    .filter((elem) => elem.textContent?.includes("Add Tag"))
    .at(0);
  expect(item).not.toBeUndefined();
  item?.dispatchEvent(new MouseEvent("click", { bubbles: true }));
}

function tagNameInput(): HTMLInputElement | null {
  return document.getElementById("dialogInput0") as HTMLInputElement | null;
}

function dialogElement(): HTMLElement | null {
  return document.getElementById("dialog");
}

function submitDialog() {
  document.getElementById("dialogAction")?.dispatchEvent(new MouseEvent("click"));
}

describe("Add Tag dialog auto-increment name", () => {
  it("opens synchronously with an empty input and sends zero queries when disabled by default", async () => {
    const vscodeMock = await bootWebview();

    openAddTagFromCommit("aaa1111");

    expect(nearestTagRequests(vscodeMock.sentMessages)).toHaveLength(0);
    expect(dialogElement()?.className).toBe("active noInput");
    expect(tagNameInput()?.value).toBe("");
  });

  it("queries nearestTag when enabled, pre-fills incremented name, selects input text, and submits it", async () => {
    const vscodeMock = await bootWebview({ addTagAutoIncrementName: true, tags: ["v1.12.2"] });
    const selectSpy = vi.spyOn(HTMLInputElement.prototype, "select");

    openAddTagFromCommit("aaa1111");

    expect(dialogElement()?.className).toBe("");
    const requests = nearestTagRequests(vscodeMock.sentMessages);
    expect(requests).toHaveLength(1);
    expect(requests[0]).toMatchObject({
      command: "nearestTag",
      repo: REPO,
      commitHash: "aaa1111"
    });

    receive({
      command: "nearestTag",
      requestId: requests[0].requestId,
      repo: REPO,
      tagName: "v1.12.2"
    });

    const input = tagNameInput();
    expect(dialogElement()?.className).toBe("active");
    expect(input?.value).toBe("v1.12.3");
    expect(document.activeElement).toBe(input);
    expect(selectSpy).toHaveBeenCalledTimes(1);
    expect(input?.selectionStart).toBe(0);
    expect(input?.selectionEnd).toBe("v1.12.3".length);

    submitDialog();
    expect(latest(vscodeMock.sentMessages, "addTag")).toEqual({
      command: "addTag",
      repo: REPO,
      tagName: "v1.12.3",
      commitHash: "aaa1111",
      lightweight: false,
      message: ""
    });
    selectSpy.mockRestore();
  });

  it("skips existing gitTags collisions when suggesting the incremented name", async () => {
    const vscodeMock = await bootWebview({
      addTagAutoIncrementName: true,
      tags: ["v1.12.2", "v1.12.3", "v1.12.4"]
    });

    openAddTagFromCommit("aaa1111");
    const request = latest(vscodeMock.sentMessages, "nearestTag");
    receive({
      command: "nearestTag",
      requestId: request.requestId,
      repo: REPO,
      tagName: "v1.12.2"
    });

    expect(tagNameInput()?.value).toBe("v1.12.5");
  });

  it.each([
    ["null ancestor tag", null],
    ["non-numeric ancestor tag", "latest"]
  ])("opens cleanly with an empty input for %s", async (_label, tagName) => {
    const vscodeMock = await bootWebview({ addTagAutoIncrementName: true, tags: [] });
    const selectSpy = vi.spyOn(HTMLInputElement.prototype, "select");

    openAddTagFromCommit("aaa1111");
    const request = latest(vscodeMock.sentMessages, "nearestTag");
    receive({
      command: "nearestTag",
      requestId: request.requestId,
      repo: REPO,
      tagName
    });

    expect(dialogElement()?.className).toBe("active noInput");
    expect(tagNameInput()?.value).toBe("");
    expect(selectSpy).not.toHaveBeenCalled();
    selectSpy.mockRestore();
  });

  it("ignores stale requestId and mismatched repo replies", async () => {
    const vscodeMock = await bootWebview({ addTagAutoIncrementName: true, tags: ["v1.0.0"] });

    openAddTagFromCommit("aaa1111");
    const firstRequest = latest(vscodeMock.sentMessages, "nearestTag");

    openAddTagFromCommit("bbb2222");
    const secondRequest = latest(vscodeMock.sentMessages, "nearestTag");
    expect(secondRequest.requestId).not.toBe(firstRequest.requestId);

    // Late reply for the superseded first request must not open the dialog.
    receive({
      command: "nearestTag",
      requestId: firstRequest.requestId,
      repo: REPO,
      tagName: "v1.0.0"
    });
    expect(dialogElement()?.className).toBe("");

    // Mismatched repo reply must also be ignored.
    receive({
      command: "nearestTag",
      requestId: secondRequest.requestId,
      repo: "/workspace/other-repo",
      tagName: "v9.0.0"
    });
    expect(dialogElement()?.className).toBe("");

    // Matching reply for the second request opens the dialog for bbb2222.
    receive({
      command: "nearestTag",
      requestId: secondRequest.requestId,
      repo: REPO,
      tagName: "1.2.3.rc-1"
    });
    expect(dialogElement()?.className).toBe("active");
    expect(tagNameInput()?.value).toBe("1.2.3.rc-2");

    submitDialog();
    expect(latest(vscodeMock.sentMessages, "addTag")).toMatchObject({
      commitHash: "bbb2222",
      tagName: "1.2.3.rc-2"
    });
  });

  it("responds to live Settings Hub toggles without reloading the graph", async () => {
    const vscodeMock = await bootWebview({ addTagAutoIncrementName: false, tags: ["3.0.3"] });

    // Enable live from the Settings Hub.
    receiveAutoIncrementSetting(true);

    openAddTagFromCommit("aaa1111");
    const request = latest(vscodeMock.sentMessages, "nearestTag");
    receive({
      command: "nearestTag",
      requestId: request.requestId,
      repo: REPO,
      tagName: "3.0.3"
    });
    expect(tagNameInput()?.value).toBe("3.0.4");
    document.getElementById("dialogDismiss")?.dispatchEvent(new MouseEvent("click"));

    // Disable live again: next Add Tag opens immediately with empty input and no new query.
    receiveAutoIncrementSetting(false);
    const countBefore = nearestTagRequests(vscodeMock.sentMessages).length;

    openAddTagFromCommit("aaa1111");
    expect(nearestTagRequests(vscodeMock.sentMessages)).toHaveLength(countBefore);
    expect(dialogElement()?.className).toBe("active noInput");
    expect(tagNameInput()?.value).toBe("");
  });
});
