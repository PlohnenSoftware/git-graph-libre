// SPDX-License-Identifier: AGPL-3.0-or-later

import { describe, expect, it } from "vitest";

import { belongsToRemote, isHiddenRemoteRef, remoteTipArgs } from "@/backend/utils/remoteRefs";

describe("belongsToRemote", () => {
  it("matches the whole name of a remote, slashes included", () => {
    expect(belongsToRemote("refs/remotes/origin/main", ["origin"])).toBe(true);
    expect(belongsToRemote("remotes/team/fork/main", ["team/fork"])).toBe(true);
    expect(belongsToRemote("refs/remotes/team/main", ["team/fork"])).toBe(false);
    expect(belongsToRemote("refs/remotes/originals/main", ["origin"])).toBe(false);
    // `git svn` writes such a ref; a remote's own name is no branch of it.
    expect(belongsToRemote("refs/remotes/git-svn", ["git-svn"])).toBe(false);
  });

  it("knows only refs under refs/remotes/", () => {
    expect(belongsToRemote("refs/heads/origin/main", ["origin"])).toBe(false);
    // A local branch of that name.
    expect(isHiddenRemoteRef("origin/main", ["origin"])).toBe(false);
  });
});

describe("remoteTipArgs", () => {
  it("starts from each shown remote, in the order Git lists their refs", () => {
    expect(remoteTipArgs(["up", "a-b", "a"])).toEqual([
      "--remotes=a-b",
      "--remotes=a",
      "--remotes=up"
    ]);
    expect(remoteTipArgs([])).toEqual([]);
  });

  it("leaves hidden remotes out, also one below another remote's name", () => {
    expect(remoteTipArgs(["a", "a/b", "c", "c/d"], ["a", "c/d"])).toEqual([
      "--exclude=c/d/*",
      "--remotes=c"
    ]);
  });

  it("repeats the hidden branches, which Git forgets after each --remotes", () => {
    expect(remoteTipArgs(["a", "b"], [], ["wip/*"])).toEqual([
      "--exclude=*/wip/*",
      "--remotes=a",
      "--exclude=*/wip/*",
      "--remotes=b"
    ]);
  });

  it("passes no remote whose name Git would take for a pattern", () => {
    expect(remoteTipArgs(["*", "a[b]"])).toEqual([]);
  });
});
