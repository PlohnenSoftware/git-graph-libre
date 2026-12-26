// SPDX-License-Identifier: AGPL-3.0-or-later

import { describe, expect, it } from "vitest";

import type { BranchesOnLoad } from "@/types";
import { branchesShownOnLoad, parseBranchNames } from "@/webview/branchesOnLoad";

const BRANCHES = ["main", "dev", "origin/topic", "remotes/origin/main", "remotes/origin/topic"];

function selected(names: string[], includeCheckedOut = false): BranchesOnLoad {
  return { mode: "selected", names, includeCheckedOut };
}

describe("parseBranchNames", () => {
  it("splits at commas, trims, and drops empty and repeated names", () => {
    expect(parseBranchNames(" main, origin/main ,, main,")).toEqual(["main", "origin/main"]);
    expect(parseBranchNames("  ")).toEqual([]);
  });
});

describe("branchesShownOnLoad", () => {
  it("shows all branches for the all choice, whatever names are kept", () => {
    const setting: BranchesOnLoad = { mode: "all", names: ["dev"], includeCheckedOut: true };

    expect(branchesShownOnLoad(setting, BRANCHES, "main")).toBeNull();
  });

  it("finds local branches and remote branches written as Git writes them", () => {
    expect(branchesShownOnLoad(selected(["dev", "origin/main"]), BRANCHES, "main")).toEqual([
      "dev",
      "remotes/origin/main"
    ]);
  });

  it("prefers a local branch over a remote one of the same name, as Git does", () => {
    expect(branchesShownOnLoad(selected(["origin/topic"]), BRANCHES, null)).toEqual([
      "origin/topic"
    ]);
  });

  it("adds the checked-out branch once", () => {
    expect(branchesShownOnLoad(selected(["main"], true), BRANCHES, "main")).toEqual(["main"]);
    expect(branchesShownOnLoad(selected(["dev"], true), BRANCHES, "main")).toEqual(["dev", "main"]);
  });

  it("has no checked-out branch to add when HEAD is detached", () => {
    expect(branchesShownOnLoad(selected(["dev"], true), BRANCHES, null)).toEqual(["dev"]);
    expect(branchesShownOnLoad(selected([], true), BRANCHES, null)).toBeNull();
  });

  it("skips a name that does not exist, and shows all when none does", () => {
    expect(branchesShownOnLoad(selected(["gone", "dev"]), BRANCHES, "main")).toEqual(["dev"]);
    expect(branchesShownOnLoad(selected(["gone"]), BRANCHES, "main")).toBeNull();
    expect(branchesShownOnLoad(selected([]), BRANCHES, "main")).toBeNull();
  });
});
