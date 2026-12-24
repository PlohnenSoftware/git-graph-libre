// SPDX-License-Identifier: AGPL-3.0-or-later

import { afterEach, describe, expect, it, vi } from "vitest";

import { mergedBranches } from "@/backend/queries/mergedBranches";

import { git, gitPath } from "../helpers";
import { clientFor, makeMergedRepo, removeFixtures, tempDir } from "../mergedFixture";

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
