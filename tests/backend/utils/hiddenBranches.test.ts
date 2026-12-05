// SPDX-License-Identifier: AGPL-3.0-or-later

import { describe, expect, it } from "vitest";

import {
  branchExcludeArgs,
  hiddenBranchMatcher,
  normalizeHiddenBranches,
  remoteBranchExcludeArgs
} from "@/backend/utils/hiddenBranches";

describe("normalizeHiddenBranches", () => {
  it("trims, drops empties and deduplicates", () => {
    expect(normalizeHiddenBranches([" gh-pages ", "", "gh-pages", "dependabot/*"])).toEqual([
      "gh-pages",
      "dependabot/*"
    ]);
    expect(normalizeHiddenBranches(undefined)).toEqual([]);
    expect(normalizeHiddenBranches([])).toEqual([]);
  });
});

describe("hiddenBranchMatcher", () => {
  it("matches a local branch by exact name and by glob", () => {
    const matcher = hiddenBranchMatcher(["gh-pages", "dependabot/*"]);
    expect(matcher.local("gh-pages")).toBe(true);
    expect(matcher.local("dependabot/npm/foo")).toBe(true);
    expect(matcher.local("main")).toBe(false);
    // Not a substring match: the pattern must cover the whole name.
    expect(matcher.local("my-gh-pages")).toBe(false);
  });

  it("lets `*` cross slashes, as git's wildmatch without pathname semantics does", () => {
    const matcher = hiddenBranchMatcher(["release-*", "feat?re", "hot/fix"]);
    expect(matcher.local("release-1/2")).toBe(true);
    expect(matcher.local("feature")).toBe(true);
    expect(matcher.local("feat/re")).toBe(true);
    expect(matcher.local("hot/fix")).toBe(true);
    expect(matcher.local("hotfix")).toBe(false);
  });

  it("supports character classes and escapes", () => {
    const matcher = hiddenBranchMatcher(["v[0-9]", "[!a-c]x", String.raw`lit\*eral`]);
    expect(matcher.local("v2")).toBe(true);
    expect(matcher.local("v10")).toBe(false);
    expect(matcher.local("dx")).toBe(true);
    expect(matcher.local("bx")).toBe(false);
    expect(matcher.local("lit*eral")).toBe(true);
    expect(matcher.local("literal")).toBe(false);
  });

  it("matches a remote branch through the remote's name, like `--exclude=*/<pattern>`", () => {
    const matcher = hiddenBranchMatcher(["gh-pages", "dependabot/*"]);
    expect(matcher.remote("origin/gh-pages")).toBe(true);
    expect(matcher.remote("upstream/dependabot/cargo/x")).toBe(true);
    expect(matcher.remote("origin/main")).toBe(false);
    // A pattern naming the remote itself is not special: it is matched through the remote's
    // name like any other, so `origin/gh-pages` as a pattern hides `x/origin/gh-pages`, not
    // `origin/gh-pages` — the same answer `git log --exclude` gives for it.
    expect(hiddenBranchMatcher(["origin/gh-pages"]).remote("origin/gh-pages")).toBe(false);
    expect(hiddenBranchMatcher(["origin/gh-pages"]).remote("mirror/origin/gh-pages")).toBe(true);
  });

  it("is empty (and matches nothing) without patterns", () => {
    const matcher = hiddenBranchMatcher([]);
    expect(matcher.isEmpty).toBe(true);
    expect(matcher.local("gh-pages")).toBe(false);
    expect(matcher.remote("origin/gh-pages")).toBe(false);
    expect(hiddenBranchMatcher([" gh-pages "]).isEmpty).toBe(false);
  });
});

describe("exclude args", () => {
  it("spells the local and remote forms git log understands", () => {
    expect(branchExcludeArgs(["gh-pages"])).toEqual(["--exclude=gh-pages"]);
    expect(remoteBranchExcludeArgs(["gh-pages"])).toEqual(["--exclude=*/gh-pages"]);
    expect(branchExcludeArgs(undefined)).toEqual([]);
  });
});
