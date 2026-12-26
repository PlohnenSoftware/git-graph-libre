// SPDX-License-Identifier: AGPL-3.0-or-later

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { syncBranchPlan, syncMethodOf } from "@/webview/syncBranch";

import {
  answer,
  boot,
  clickDialogButton,
  clickMenu,
  dialogText,
  dialogTitle,
  openMenu,
  sent,
  stateResult
} from "./syncBranchFixture";

beforeEach(() => {
  localStorage.clear();
  vi.resetModules();
  document.body.innerHTML = "";
});

afterEach(() => {
  document.body.innerHTML = "";
});

describe("syncBranchPlan", () => {
  it("fast-forwards a behind branch at once, even when pushes go elsewhere", () => {
    expect(
      syncBranchPlan(stateResult({ state: "behind", behind: 2, pushElsewhere: true }))
    ).toEqual({ kind: "fastForward" });
  });

  it("never pushes to another remote than the upstream's", () => {
    expect(syncBranchPlan(stateResult({ state: "ahead", ahead: 1, pushElsewhere: true }))).toEqual({
      kind: "info",
      reason: "pushElsewhere"
    });
    expect(
      syncBranchPlan(
        stateResult({
          state: "diverged",
          ahead: 1,
          behind: 1,
          pushElsewhere: true,
          worktreePath: "/repo",
          worktreeClean: true
        })
      )
    ).toEqual({ kind: "info", reason: "pushElsewhere" });
  });

  it("asks before a push, and only offers a method to a clean checked-out branch", () => {
    expect(syncBranchPlan(stateResult({ state: "ahead", ahead: 3 }))).toEqual({ kind: "askPush" });
    const diverged = { state: "diverged" as const, ahead: 1, behind: 1 };
    expect(syncBranchPlan(stateResult(diverged))).toEqual({
      kind: "info",
      reason: "notCheckedOut"
    });
    expect(syncBranchPlan(stateResult({ ...diverged, worktreePath: "/repo" }))).toEqual({
      kind: "info",
      reason: "dirty"
    });
    expect(
      syncBranchPlan(
        stateResult({ ...diverged, worktreePath: "/repo", worktreeClean: true, operation: "merge" })
      )
    ).toEqual({ kind: "info", reason: "operation" });
    expect(
      syncBranchPlan(stateResult({ ...diverged, worktreePath: "/repo", worktreeClean: true }))
    ).toEqual({ kind: "askMethod" });
  });

  it("reads the picked method, merging on anything unexpected", () => {
    expect(syncMethodOf(["rebase"])).toBe("rebase");
    expect(syncMethodOf(["merge"])).toBe("merge");
    expect(syncMethodOf([])).toBe("merge");
  });
});

describe("Sync in the branch menu", () => {
  it("offers Sync with the upstream below Pull, only with the setting on", async () => {
    await boot(true);

    const items = openMenu("feature");
    const pull = items.findIndex((item) => item?.startsWith("Pull"));
    const sync = items.indexOf("Sync with origin/feature…");

    expect(sync).toBeGreaterThan(-1);
    expect(sync).toBeGreaterThan(pull);
    expect(openMenu("local")).not.toContain("Sync with origin/main…");
  });

  it("keeps the menu as it was with the setting off", async () => {
    await boot(false);

    expect(openMenu("feature").join(" ")).not.toContain("Sync with");
  });

  it("asks for the state and says which branch is being fetched", async () => {
    const vscode = await boot();
    openMenu("feature");
    clickMenu("Sync with origin/feature…");

    expect(sent(vscode, "branchSyncState").at(-1)).toMatchObject({ branch: "feature" });
    expect(dialogText()).toContain("Fetching origin/feature ...");
  });
});

describe("what a sync does with its answer", () => {
  async function startSync() {
    const vscode = await boot();
    openMenu("feature");
    clickMenu("Sync with origin/feature…");
    return vscode;
  }

  it("fast-forwards a behind branch without another question", async () => {
    const vscode = await startSync();
    answer(vscode, { state: "behind", behind: 2, upstreamHash: "b".repeat(40) });

    expect(sent(vscode, "syncBranch").at(-1)).toMatchObject({
      branchName: "feature",
      method: "fastForward",
      upstreamHash: "b".repeat(40)
    });
    expect(dialogText()).toContain("Syncing Branch ...");
  });

  it("only notes an up-to-date branch", async () => {
    const vscode = await startSync();
    answer(vscode, { state: "upToDate" });

    expect(dialogTitle()).toContain("is up to date with");
    expect(sent(vscode, "syncBranch")).toHaveLength(0);
  });

  it("asks before pushing, naming the branch and the count, and pushes on yes", async () => {
    const vscode = await startSync();
    answer(vscode, { state: "ahead", ahead: 2 });

    expect(dialogTitle()).toContain("Push 2 commits to");
    expect(dialogTitle()).toContain("origin/feature");
    clickDialogButton("Push");

    expect(sent(vscode, "syncBranch").at(-1)).toMatchObject({ method: "push" });
  });

  it("pushes nothing when the question is cancelled", async () => {
    const vscode = await startSync();
    answer(vscode, { state: "ahead", ahead: 1 });
    clickDialogButton("Cancel");

    expect(sent(vscode, "syncBranch")).toHaveLength(0);
  });

  it("offers the pull method first, warns about conflicts and merge commits, and sends the pick", async () => {
    const vscode = await startSync();
    answer(vscode, {
      state: "diverged",
      ahead: 2,
      behind: 5,
      preferredMethod: "rebase",
      mergeConflictFiles: ["f"],
      mergeCommits: 1,
      worktreePath: "/repo",
      worktreeClean: true
    });

    expect(dialogTitle()).toContain("is 2 ahead and 5 behind");
    const select = document.querySelector<HTMLSelectElement>("#dialog select");
    expect(select?.value).toBe("rebase");
    expect(dialogText()).toContain("Merging would conflict in: f");
    expect(dialogText()).toContain("merge commits (1)");

    if (select !== null) select.value = "merge";
    clickDialogButton("Sync and push");

    expect(sent(vscode, "syncBranch").at(-1)).toMatchObject({ method: "merge" });
  });

  it("does nothing for a rewritten remote branch but say so and name the ways on", async () => {
    const vscode = await startSync();
    answer(vscode, { state: "rewritten", ahead: 2 });

    expect(dialogTitle()).toContain("was rewritten");
    expect(dialogText()).toContain("rebase interactively");
    expect(sent(vscode, "syncBranch")).toHaveLength(0);
  });

  it("does nothing when pushes go elsewhere but say so", async () => {
    const vscode = await startSync();
    answer(vscode, { state: "ahead", ahead: 1, pushElsewhere: true, pushRemote: "fork" });

    expect(dialogTitle()).toContain("pushes go to");
    expect(sent(vscode, "syncBranch")).toHaveLength(0);
  });

  it("opens nothing when the fetching dialog was dismissed meanwhile", async () => {
    const vscode = await startSync();
    document.getElementById("actionRunning")?.remove();
    answer(vscode, { state: "behind", behind: 1 });

    expect(sent(vscode, "syncBranch")).toHaveLength(0);
    expect(dialogTitle()).toBe("");
  });

  it("shows the read's error", async () => {
    const vscode = await startSync();
    answer(vscode, {
      state: null,
      error: { message: "boom", stderr: null, exitCode: 128, task: null }
    });

    expect(dialogText()).toContain("Unable to Sync Branch");
    expect(sent(vscode, "syncBranch")).toHaveLength(0);
  });
});

describe("the Sync toolbar button", () => {
  function syncButton(): HTMLButtonElement {
    const button = document.getElementById("syncBtn") as HTMLButtonElement | null;
    if (button === null) throw new Error("Missing syncBtn");
    return button;
  }

  it("sits beside Pull, names branch and upstream, and syncs the checked-out branch", async () => {
    const vscode = await boot(true);
    const button = syncButton();

    expect(button.hidden).toBe(false);
    expect(button.disabled).toBe(false);
    expect(button.title).toBe("Sync main with origin/main");
    expect(button.getAttribute("aria-label")).toBe("Sync main with origin/main");

    button.dispatchEvent(new MouseEvent("click", { bubbles: true }));

    expect(sent(vscode, "branchSyncState").at(-1)).toMatchObject({ branch: "main" });
    expect(dialogText()).toContain("Fetching origin/main ...");
  });

  it("stays hidden with the setting off, and shows disabled without an upstream", async () => {
    await boot(false);
    expect(syncButton().hidden).toBe(true);

    vi.resetModules();
    document.body.innerHTML = "";
    await boot(true, {});

    expect(syncButton().hidden).toBe(false);
    expect(syncButton().disabled).toBe(true);
    expect(syncButton().title).toBe("Sync (current branch has no upstream)");
  });
});
