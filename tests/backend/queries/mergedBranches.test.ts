// SPDX-License-Identifier: AGPL-3.0-or-later

import * as fs from "node:fs";
import * as path from "node:path";

import { afterEach, describe, expect, it, vi } from "vitest";

import { mergedBranches } from "@/backend/queries/mergedBranches";

import { git, gitPath, makeRepo } from "../helpers";
import { clientFor, commitOn, makeMergedRepo, removeFixtures, tempDir } from "../mergedFixture";

vi.mock("@/l10n", () => ({ t: (key: string, ...args: string[]) => [key, ...args].join(" ") }));

afterEach(removeFixtures);

const find = (repo: string, targetBranch: string) =>
  mergedBranches(clientFor(repo), { repo, targetBranch });

describe("mergedBranches", () => {
  it("lists merged branches only, without the target", async () => {
    const repo = makeMergedRepo();
    git(["tag", "feat/one"], repo);
    git(["update-ref", "refs/remotes/origin/feat/one", "main"], repo);

    expect(await find(repo, "main")).toEqual({
      branches: ["feat/one", "feat/two"],
      defaultBranches: [],
      skippedCheckedOut: [],
      worktreeBranches: [],
      error: null
    });
  });

  it("keeps the checked-out branch and says so", async () => {
    const repo = makeMergedRepo();

    expect(await find(repo, "feat/two")).toMatchObject({
      branches: ["feat/one"],
      skippedCheckedOut: ["main"]
    });
  });

  it("keeps a branch that a linked worktree has checked out", async () => {
    const repo = makeMergedRepo();
    git(["worktree", "add", gitPath(tempDir(), "wt é"), "feat/one"], repo);

    expect(await find(repo, "main")).toMatchObject({
      branches: ["feat/two"],
      skippedCheckedOut: ["feat/one"]
    });
  });

  it("offers nothing when the worktrees cannot be listed", async () => {
    const repo = makeMergedRepo();
    const error = { message: "no list", stderr: null, exitCode: 1, task: null };
    const readWorktrees = () => Promise.resolve({ value: [], error });
    const input = { repo, targetBranch: "main", readWorktrees };

    const result = await mergedBranches(clientFor(repo), input);

    expect(result.branches).toEqual([]);
    expect(result.error?.message).toBe("no list");
  });

  it("marks default branches when a detached HEAD holds none", async () => {
    const repo = makeMergedRepo();
    git(["branch", "trunk"], repo);
    git(["update-ref", "refs/remotes/up/stream/trunk", "main"], repo);
    git(["symbolic-ref", "refs/remotes/up/stream/HEAD", "refs/remotes/up/stream/trunk"], repo);
    git(["checkout", "-q", "--detach"], repo);

    const result = await find(repo, "feat/two");

    expect(result.branches).toEqual(["feat/one", "main", "trunk"]);
    expect(result.defaultBranches).toEqual(["main", "trunk"]);
    expect(result.skippedCheckedOut).toEqual([]);
  });

  it("leaves out symbolic branches and the ones they stand for", async () => {
    const repo = makeMergedRepo();
    git(["symbolic-ref", "refs/heads/alias", "refs/heads/feat/one"], repo);

    expect((await find(repo, "main")).branches).toEqual(["feat/two"]);
  });
});

describe("mergedBranches at the edges", () => {
  it.each(["", "-D", "a\nb", "missing"])("refuses the target %j", async (target) => {
    const result = await find(makeMergedRepo(), target);

    expect(result.branches).toEqual([]);
    expect(result.error?.message).toBe(`error.pruneMergedNoTarget ${target}`);
  });

  it("refuses an unborn target", async () => {
    const repo = makeMergedRepo();
    git(["checkout", "-q", "--orphan", "unborn"], repo);

    expect((await find(repo, "unborn")).error).not.toBeNull();
    expect((await find(repo, "main")).branches).toEqual(["feat/one", "feat/two"]);
  });

  it("keeps a branch that HEAD names in another letter case", async () => {
    const repo = makeMergedRepo();
    // What `git checkout Feat/One` leaves behind where file names ignore case.
    fs.writeFileSync(path.join(repo, ".git", "HEAD"), "ref: refs/heads/Feat/One\n");

    expect(await find(repo, "main")).toMatchObject({
      branches: ["feat/two"],
      skippedCheckedOut: ["feat/one"]
    });
  });

  it("marks the branch a bare main repository's HEAD names as a default branch", async () => {
    const source = makeRepo();
    git(["branch", "trunk"], source);
    commitOn(source, "topic", "main");
    const root = tempDir();
    const bare = gitPath(root, "bare.git");
    const linked = gitPath(root, "linked");
    git(["clone", "-q", "--bare", source, bare], root);
    git(["symbolic-ref", "HEAD", "refs/heads/trunk"], bare);
    git(["worktree", "add", linked, "topic"], bare);

    expect(await find(linked, "topic")).toMatchObject({
      branches: ["main", "trunk"],
      defaultBranches: ["main", "trunk"]
    });
    fs.rmSync(source, { recursive: true, force: true });
  });
});
