// SPDX-License-Identifier: AGPL-3.0-or-later

import { beforeEach, describe, expect, it, vi } from "vitest";

import type { MergedWorktreeBranch } from "@/backend/types";

import { answer, boot, menuItems, openMenu, sent } from "./pruneMergedFixture";
import { REPO, viewState } from "./pruneMergedState";
import { receive } from "./setup";

const ITEM = "Prune Merged Branches\u2026";
const dialog = () => document.getElementById("dialog") as HTMLElement;
const notes = () => [...dialog().querySelectorAll(".dialogFormNote")].map((n) => n.textContent);
const boxes = () => [
  ...dialog().querySelectorAll<HTMLInputElement>(".dialogChecklistRow input[type=checkbox]")
];

async function ask(branch: string) {
  const vscode = await boot();
  openMenu(branch);
  menuItems()
    .find((item) => item.textContent === ITEM)
    ?.click();
  return vscode;
}

beforeEach(() => vi.resetModules());

describe("the menu item", () => {
  it("follows Multi-Merge, and is there for a branch in another worktree too", async () => {
    await boot();
    const items = openMenu("feature");
    expect(items[items.indexOf(ITEM) - 1]).toBe("Multi-Merge into This Branch\u2026");
    expect(openMenu("main")).toContain(ITEM);
    expect(openMenu("held")).toContain(ITEM);
  });

  it("can be hidden", async () => {
    const visibility = viewState.contextMenuActionsVisibility;
    const branch = { ...visibility.branch, pruneMerged: false };
    await boot({ ...viewState, contextMenuActionsVisibility: { ...visibility, branch } });
    expect(openMenu("feature")).not.toContain(ITEM);
  });
});

describe("the confirmation", () => {
  it("ticks all but the default branches and sends what is ticked", async () => {
    const vscode = await ask("feature");
    expect(sent(vscode, "mergedBranches")).toMatchObject([{ repo: REPO, targetBranch: "feature" }]);
    answer(vscode, { branches: ["a", "b", "master"], defaultBranches: ["master"] });

    expect(dialog().textContent).toContain("Prune local branches merged into feature");
    expect(boxes().map((box) => [box.value, box.checked])).toEqual([
      ["a", true],
      ["b", true],
      ["master", false]
    ]);
    expect(notes()[0]).toContain("Selected: 2 of 3");
    expect(notes()[1]).toBe("Left unticked as default branches: master");
    expect(notes()[2]).toContain("Git deletes a branch only if");

    boxes()[0].click();
    document.getElementById("dialogAction")?.click();
    expect(sent(vscode, "pruneMergedBranches")).toEqual([
      { command: "pruneMergedBranches", repo: REPO, targetBranch: "feature", branches: ["b"] }
    ]);
  });

  it("cannot be confirmed with nothing ticked", async () => {
    const vscode = await ask("main");
    answer(vscode, { branches: ["a"] });
    expect(notes()).toHaveLength(1);
    boxes()[0].click();
    expect(notes()).toEqual(["Tick at least one branch to delete."]);
    document.getElementById("dialogAction")?.click();
    expect(sent(vscode, "pruneMergedBranches")).toEqual([]);
  });

  it.each([
    ["Cancel", () => document.getElementById("dialogDismiss")?.click()],
    ["Escape", () => document.dispatchEvent(new KeyboardEvent("keyup", { key: "Escape" }))]
  ])("deletes nothing on %s", async (_name, leave) => {
    const vscode = await ask("main");
    answer(vscode, { branches: ["a"] });
    leave();
    expect(dialog().className).toBe("");
    expect(sent(vscode, "pruneMergedBranches")).toEqual([]);
  });
});

describe("branches in other worktrees", () => {
  const row = (branch: string, over: Partial<MergedWorktreeBranch> = {}): MergedWorktreeBranch => ({
    branch,
    path: `/trees/wt-${branch}`,
    stale: false,
    isDefault: false,
    obstacle: null,
    ...over
  });
  const toggle = () =>
    dialog().querySelector<HTMLInputElement>("input[type=checkbox][id^=dialogInput]");
  const shownNotes = () =>
    [...dialog().querySelectorAll<HTMLElement>("tr:not([hidden]) .dialogFormNote")].map(
      (note) => note.textContent
    );
  const names = () =>
    [...dialog().querySelectorAll("tr:not([hidden]) .dialogChecklistName")].map(
      (name) => name.textContent
    );
  const submit = () => document.getElementById("dialogAction")?.click();

  it("are pruned with their worktrees only after the checkbox is ticked", async () => {
    const vscode = await ask("feature");
    answer(vscode, {
      branches: ["a"],
      skippedCheckedOut: ["held", "old", "main"],
      worktreeBranches: [row("held"), row("old", { stale: true })]
    });

    expect(toggle()?.checked).toBe(false);
    expect(dialog().textContent).toContain(
      "Also prune branches checked out in other worktrees (2), and remove those worktrees"
    );
    expect(names()).toEqual(["a"]);
    expect(shownNotes()[0]).toContain("Selected: 1 of 3");
    expect(shownNotes()[1]).toBe("Merged, but kept because they are checked out: main");

    toggle()?.click();
    expect(names()).toEqual(["a", "held (wt-held)", "old (wt-old, folder already gone)"]);
    expect(shownNotes()[0]).toContain("deleted from disk, with the ignored files in them");
    expect(shownNotes()[1]).toContain("Selected: 3 of 3");

    boxes()[2].click();
    submit();
    expect(sent(vscode, "pruneMergedBranches")).toEqual([
      {
        command: "pruneMergedBranches",
        repo: REPO,
        targetBranch: "feature",
        branches: ["a"],
        worktreeBranches: ["held"]
      }
    ]);
  });

  it("stay when the checkbox is unticked again, however the hidden list is ticked", async () => {
    const vscode = await ask("feature");
    answer(vscode, { branches: ["a"], worktreeBranches: [row("held")] });
    toggle()?.click();
    toggle()?.click();
    submit();

    expect(sent(vscode, "pruneMergedBranches")).toEqual([
      { command: "pruneMergedBranches", repo: REPO, targetBranch: "feature", branches: ["a"] }
    ]);
  });

  it("can be the only ones to prune, with a default branch left unticked", async () => {
    const vscode = await ask("feature");
    answer(vscode, {
      skippedCheckedOut: ["held", "main"],
      worktreeBranches: [row("held"), row("main", { isDefault: true })]
    });

    expect(shownNotes()[0]).toBe("Tick at least one branch to delete.");
    submit();
    expect(sent(vscode, "pruneMergedBranches")).toEqual([]);

    toggle()?.click();
    expect(boxes().map((box) => [box.value, box.checked])).toEqual([
      ["held", true],
      ["main", false]
    ]);
    expect(shownNotes()).toContain("Left unticked as default branches: main");
    submit();
    expect(sent(vscode, "pruneMergedBranches")).toMatchObject([
      { branches: [], worktreeBranches: ["held"] }
    ]);
  });

  it.each([
    ["locked", "locked"],
    ["changed", "uncommitted changes"],
    ["unreadable", "changes could not be read"],
    ["notDeletable", "Git would not delete the branch without force"]
  ] as const)("are not offered when %s, and the dialog says why", async (obstacle, reason) => {
    const vscode = await ask("feature");
    answer(vscode, {
      branches: ["a"],
      skippedCheckedOut: ["held"],
      worktreeBranches: [row("held", { obstacle })]
    });

    expect(toggle()).toBeNull();
    expect(notes()).toContain(
      `Merged, but kept because they are checked out: held (wt-held: ${reason})`
    );
  });
});

describe("without a confirmation", () => {
  it("says that nothing can be pruned, and which branches are checked out where", async () => {
    const vscode = await ask("feature");
    answer(vscode, { skippedCheckedOut: ["held", "main"] });
    expect(dialog().textContent).toContain("No local branches merged into feature can be pruned.");
    expect(notes()).toEqual([
      "Merged, but kept because they are checked out: held (wt-held), main"
    ]);
    expect(document.getElementById("dialogAction")).toBeNull();
    expect(dialog().querySelector(".dialogErrorIcon")).toBeNull();
  });

  it("shows a failed search as an error", async () => {
    const vscode = await ask("main");
    answer(vscode, { error: { message: "boom", stderr: null, exitCode: 1, task: null } });
    expect(dialog().textContent).toContain("Unable to Prune Merged Branches");
    expect(dialog().textContent).toContain("boom");
  });

  it("ignores an answer that is stale, for another repository, or dismissed", async () => {
    const vscode = await ask("main");
    answer(vscode, { requestId: -5, branches: ["a"] });
    answer(vscode, { repo: "/other", branches: ["a"] });
    expect(boxes()).toHaveLength(0);
    document.getElementById("dialogDismiss")?.click();
    answer(vscode, { branches: ["a"] });
    expect(dialog().className).toBe("");
  });
});

describe("the outcome", () => {
  it("reports what Git kept and what is gone, and refreshes", async () => {
    const vscode = await ask("main");
    const loads = sent(vscode, "loadBranches").length;
    const failed = [{ branch: "b", reason: "error: <no>\nhint: x" }];
    receive({ command: "pruneMergedBranches", status: "b: no", deleted: ["a"], failed });

    expect(dialog().textContent).toContain("Some Branches Were Not Deleted");
    const lists = [...dialog().querySelectorAll(".dialogList")].map((list) => list.textContent);
    expect(lists).toEqual(["b: error: <no>\nhint: x", "a"]);
    expect(sent(vscode, "loadBranches")).toHaveLength(loads + 1);
  });

  it("lists removed worktrees, and refreshes for them alone too", async () => {
    const vscode = await ask("main");
    const loads = sent(vscode, "loadBranches").length;
    const failed = [{ branch: "b", reason: "no" }];
    const removedWorktrees = ["/trees/b"];
    receive({
      command: "pruneMergedBranches",
      status: "b: no",
      deleted: [],
      failed,
      removedWorktrees
    });

    expect(dialog().textContent).toContain("Removed worktrees");
    const lists = [...dialog().querySelectorAll(".dialogList")].map((list) => list.textContent);
    expect(lists).toEqual(["b: no", "/trees/b"]);
    expect(sent(vscode, "loadBranches")).toHaveLength(loads + 1);
  });

  it("does not refresh when nothing was deleted", async () => {
    const vscode = await ask("main");
    const loads = sent(vscode, "loadBranches").length;
    const failed = [{ branch: "b", reason: "no" }];
    receive({ command: "pruneMergedBranches", status: "b: no", deleted: [], failed });

    expect(dialog().querySelectorAll(".dialogList")).toHaveLength(1);
    expect(sent(vscode, "loadBranches")).toHaveLength(loads);
  });

  it("closes the dialog and refreshes after a full success", async () => {
    const vscode = await ask("main");
    const loads = sent(vscode, "loadBranches").length;
    receive({ command: "pruneMergedBranches", status: null });

    expect(dialog().className).toBe("");
    expect(sent(vscode, "loadBranches")).toHaveLength(loads + 1);
  });
});
