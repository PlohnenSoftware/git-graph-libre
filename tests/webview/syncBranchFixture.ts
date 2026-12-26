// SPDX-License-Identifier: AGPL-3.0-or-later

import type { BranchSyncStateResult, GitCommitNode } from "@/backend/types";
import type * as GGL from "@/types";

import { REPO, repoInfo, viewState } from "./pruneMergedState";
import { createVscodeMock, receive, setupHtml } from "./setup";

/**
 * The webview with `main` checked out, `feature` beside it (both tracking
 * `origin`), and `local` without an upstream.
 */

const BRANCHES = ["main", "feature", "local"];

const commit: GitCommitNode = {
  hash: "head123",
  parentHashes: [],
  author: "Alice",
  email: "alice@example.com",
  date: 1_700_000_000,
  message: "subject",
  refs: BRANCHES.map((name) => ({ hash: "head123", name, type: "head" as const }))
};

type Vscode = ReturnType<typeof createVscodeMock>;

export function sent<T extends GGL.RequestMessage["command"]>(vscode: Vscode, command: T) {
  return vscode.sentMessages.filter(
    (message): message is Extract<GGL.RequestMessage, { command: T }> => message.command === command
  );
}

function latestId(
  vscode: Vscode,
  command: "loadBranches" | "loadCommits" | "loadRepoInfo"
): number {
  return sent(vscode, command).at(-1)?.requestId ?? -1;
}

export async function boot(
  syncOn = true,
  upstreams: Record<string, string | null> = { main: "origin/main", feature: "origin/feature" }
): Promise<Vscode> {
  const vscode = createVscodeMock();
  setupHtml({ ...viewState, showSyncBranch: syncOn });
  await import("@/webview/main");
  receive({
    command: "loadRepoInfo",
    requestId: latestId(vscode, "loadRepoInfo"),
    repoInfo: {
      ...repoInfo,
      remotes: [{ name: "origin", fetchUrls: ["origin-url"], pushUrls: ["origin-url"] }]
    },
    error: null
  });
  receive({
    command: "loadBranches",
    requestId: latestId(vscode, "loadBranches"),
    branches: BRANCHES,
    head: "main",
    hard: true,
    isRepo: true,
    error: null,
    worktrees: [],
    upstreams
  });
  receive({
    command: "loadCommits",
    requestId: latestId(vscode, "loadCommits"),
    commits: [commit],
    head: "head123",
    moreCommitsAvailable: false,
    hard: true,
    error: null
  });
  return vscode;
}

export function openMenu(branch: string): (string | null)[] {
  const refs = [...document.querySelectorAll<HTMLElement>(".gitRef.head")];
  const ref = refs.find((elem) => elem.textContent?.trim() === branch);
  if (ref === undefined) throw new Error(`Missing branch label ${branch}`);
  ref.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true }));
  return menuItems().map((item) => item.textContent);
}

export function menuItems(): HTMLElement[] {
  return [...document.querySelectorAll<HTMLElement>("#contextMenu .contextMenuItem")];
}

export function clickMenu(title: string) {
  const item = menuItems().find((elem) => elem.textContent === title);
  if (item === undefined) throw new Error(`Missing menu item ${title}`);
  item.dispatchEvent(new MouseEvent("click", { bubbles: true }));
}

export function stateResult(overrides: Partial<BranchSyncStateResult> = {}): BranchSyncStateResult {
  return {
    state: "upToDate",
    ahead: 0,
    behind: 0,
    upstream: "refs/remotes/origin/feature",
    upstreamRemote: "origin",
    upstreamRemoteRef: "refs/heads/feature",
    pushRemote: "origin",
    pushElsewhere: false,
    worktreePath: null,
    localHash: "a".repeat(40),
    upstreamHash: "a".repeat(40),
    preferredMethod: "merge",
    mergeConflictFiles: null,
    worktreeClean: null,
    operation: null,
    mergeCommits: 0,
    error: null,
    ...overrides
  };
}

export function answer(vscode: Vscode, result: Partial<BranchSyncStateResult>) {
  receive({
    command: "branchSyncState",
    requestId: sent(vscode, "branchSyncState").at(-1)?.requestId ?? -1,
    repo: REPO,
    ...stateResult(result)
  });
}

export function dialogTitle(): string {
  return document.querySelector("#dialog .dialogTitle")?.textContent ?? "";
}

export function dialogText(): string {
  return document.querySelector("#dialog")?.textContent ?? "";
}

export function clickDialogButton(text: string) {
  const button = [
    ...document.querySelectorAll<HTMLElement>("#dialog .dialogBtn, #dialog button")
  ].find((elem) => elem.textContent?.trim() === text);
  if (button === undefined) throw new Error(`Missing dialog button ${text}`);
  button.dispatchEvent(new MouseEvent("click", { bubbles: true }));
}
