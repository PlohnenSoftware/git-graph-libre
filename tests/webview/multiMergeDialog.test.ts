// SPDX-License-Identifier: AGPL-3.0-or-later

import { describe, expect, it } from "vitest";

import type { GitCommitNode } from "@/backend/types";
import {
  branchSourcesOf,
  commitBranchLabel,
  mergeableSelection,
  multiMergeBranchOptions,
  multiMergeDateOf,
  multiMergeModeOf,
  multiMergeTargetOptions,
  suggestedMergeDate
} from "@/webview/multiMergeDialog";

function node(hash: string, refs: GitCommitNode["refs"], extra: Partial<GitCommitNode> = {}) {
  return {
    hash,
    parentHashes: [],
    author: "A",
    email: "a@example.test",
    date: 0,
    message: hash,
    refs,
    ...extra
  } satisfies GitCommitNode;
}

describe("multi-merge dialog helpers", () => {
  const branches = ["main", "feature", "remotes/origin/HEAD", "remotes/origin/x", "remotes/up/y"];

  it("lists local branches but the target, then remote-tracking ones, without HEAD aliases", () => {
    expect(multiMergeBranchOptions(branches, "main").map((option) => option.value)).toEqual([
      "feature",
      "remotes/origin/x",
      "remotes/up/y"
    ]);
    expect(multiMergeBranchOptions(branches, "main")[1]).toEqual({
      name: "origin/x",
      value: "remotes/origin/x",
      checked: false
    });
  });

  it("offers as targets only local branches no other worktree holds", () => {
    expect(multiMergeTargetOptions(branches, (branch) => branch === "feature")).toEqual([
      { name: "main", value: "main" }
    ]);
  });

  it("turns a checklist value into branch sources", () => {
    expect(branchSourcesOf("feature\nremotes/origin/x")).toEqual([
      { kind: "branch", name: "feature", remote: false },
      { kind: "branch", name: "origin/x", remote: true }
    ]);
    expect(branchSourcesOf("")).toEqual([]);
  });

  it("names a commit by its local branch first, then a remote-tracking one, never origin/HEAD", () => {
    expect(
      commitBranchLabel(
        node("c1", [
          { hash: "c1", name: "origin/a", type: "remote" },
          { hash: "c1", name: "a", type: "head" }
        ])
      )
    ).toEqual({ name: "a", remote: false });
    expect(
      commitBranchLabel(
        node("c2", [
          { hash: "c2", name: "origin/HEAD", type: "remote" },
          { hash: "c2", name: "origin/b", type: "remote" }
        ])
      )
    ).toEqual({ name: "origin/b", remote: true });
    expect(commitBranchLabel(node("c3", [{ hash: "c3", name: "v1", type: "tag" }]))).toBeNull();
  });

  it("takes real commits from a selection, not the uncommitted row, stashes or unloaded rows", () => {
    const real = node("c1", []);
    const stash = node("s1", [], { stash: { ref: "stash@{0}" } });
    expect(mergeableSelection([real, node("*", []), stash, undefined])).toEqual([real]);
  });

  it("reads the octopus and lane choices, and anything else as the chain (MM5)", () => {
    expect(multiMergeModeOf("octopus")).toBe("octopus");
    expect(multiMergeModeOf("lane")).toBe("lane");
    expect(multiMergeModeOf("chain")).toBe("chain");
    expect(multiMergeModeOf(undefined)).toBe("chain");
    expect(multiMergeModeOf("fan")).toBe("chain");
  });

  it("suggests the date the graph's order uses, and falls back to it (MM6)", () => {
    expect(suggestedMergeDate("date")).toBe("Commit Date");
    expect(suggestedMergeDate("topo")).toBe("Commit Date");
    expect(suggestedMergeDate("author-date")).toBe("Author Date");
    expect(multiMergeDateOf("Author Date", "Commit Date")).toBe("Author Date");
    expect(multiMergeDateOf("Commit Date", "Author Date")).toBe("Commit Date");
    expect(multiMergeDateOf(undefined, "Author Date")).toBe("Author Date");
    expect(multiMergeDateOf("Stardate", "Commit Date")).toBe("Commit Date");
  });
});
