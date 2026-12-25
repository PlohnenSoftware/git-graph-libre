// SPDX-License-Identifier: AGPL-3.0-or-later

import type { GitCommitNode, GitWorktree } from "@/backend/types";
import type * as GGL from "@/types";

import { REPO, repoInfo, viewState } from "./pruneMergedState";
import { createVscodeMock, receive, setupHtml } from "./setup";

/** The webview with `main` checked out, `feature` beside it, and `held` in a linked worktree. */

const HELD: GitWorktree = {
  path: "/trees/wt-held",
  head: "head123",
  branch: "held",
  detached: false,
  bare: false,
  isMain: false,
  isCurrent: false,
  locked: null,
  prunable: null
};
const BRANCHES = ["main", "feature", "held"];

const commit: GitCommitNode = {
  hash: "head123",
  parentHashes: [],
  author: "Alice",
  email: "alice@example.com",
  date: 1_700_000_000,
  message: "subject",
  refs: BRANCHES.map((name) => ({ hash: "head123", name, type: "head" }))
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

export async function boot(state = viewState): Promise<Vscode> {
  const vscode = createVscodeMock();
  setupHtml(state);
  await import("@/webview/main");
  receive({
    command: "loadRepoInfo",
    requestId: latestId(vscode, "loadRepoInfo"),
    repoInfo,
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
    worktrees: [HELD],
    upstreams: {}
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

export function answer(
  vscode: Vscode,
  result: Partial<Extract<GGL.ResponseMessage, { command: "mergedBranches" }>>
) {
  receive({
    command: "mergedBranches",
    requestId: sent(vscode, "mergedBranches").at(-1)?.requestId ?? -1,
    repo: REPO,
    branches: [],
    defaultBranches: [],
    skippedCheckedOut: [],
    worktreeBranches: [],
    error: null,
    ...result
  });
}
