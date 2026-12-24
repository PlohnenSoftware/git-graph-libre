// SPDX-License-Identifier: AGPL-3.0-or-later

import { beforeEach, describe, expect, it, vi } from "vitest";

import { answer, boot, menuItems, openMenu, sent } from "./pruneMergedFixture";
import { REPO, viewState } from "./pruneMergedState";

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
