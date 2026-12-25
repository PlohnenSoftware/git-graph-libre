// SPDX-License-Identifier: AGPL-3.0-or-later

import { afterEach, describe, expect, it, vi } from "vitest";

import { pruneMergedBranches } from "@/backend/actions/pruneMergedBranches";
import type { GitCommandRecord } from "@/backend/utils/gitRunner";

import { git, gitPath } from "../helpers";
import {
  clientFor,
  commitOn,
  localBranches,
  makeMergedRepo,
  removeFixtures,
  tempDir
} from "../mergedFixture";

vi.mock("@/l10n", () => ({ t: (key: string, ...args: string[]) => [key, ...args].join(" ") }));

afterEach(removeFixtures);

async function prune(repo: string, targetBranch: string, branches: string[]) {
  const records: GitCommandRecord[] = [];
  const recordGitCommand = (record: GitCommandRecord) => records.push(record);
  const input = { repo, targetBranch, branches, recordGitCommand };
  const result = await pruneMergedBranches(clientFor(repo), input);
  const deletions = records.filter(({ kind }) => kind === "action").map(({ args }) => args);
  return { result, deletions };
}

describe("pruneMergedBranches", () => {
  it("deletes each selected branch once, with -d and never by force", async () => {
    const repo = makeMergedRepo();

    const { result, deletions } = await prune(repo, "main", ["feat/one", "feat/two", "feat/one"]);

    expect(result).toEqual({
      deleted: ["feat/one", "feat/two"],
      failed: [],
      removedWorktrees: []
    });
    expect(deletions).toEqual([
      ["branch", "-d", "--", "feat/one"],
      ["branch", "-d", "--", "feat/two"]
    ]);
    expect(localBranches(repo)).toEqual(["main", "open"]);
  });

  it("refuses what is no longer safe, and never asks Git to delete it", async () => {
    const repo = makeMergedRepo();
    git(["worktree", "add", gitPath(tempDir(), "wt"), "feat/one"], repo);
    git(["checkout", "-q", "feat/two"], repo);

    const wanted = ["main", "feat/one", "feat/two", "open", "gone", "--force"];
    const { result, deletions } = await prune(repo, "main", wanted);

    expect(result.deleted).toEqual([]);
    expect(result.failed).toEqual([
      { branch: "main", reason: "error.pruneMergedNotMerged main" },
      { branch: "feat/one", reason: "error.pruneMergedCheckedOut main" },
      { branch: "feat/two", reason: "error.pruneMergedCheckedOut main" },
      { branch: "open", reason: "error.pruneMergedNotMerged main" },
      { branch: "gone", reason: "error.pruneMergedMissing main" },
      { branch: "--force", reason: "error.pruneMergedMissing main" }
    ]);
    expect(deletions).toEqual([]);
  });

  it("deletes the others when Git keeps one that is ahead of its upstream", async () => {
    const repo = makeMergedRepo();
    git(["remote", "add", "origin", repo], repo);
    git(["update-ref", "refs/remotes/origin/feat/one", "open"], repo);
    git(["branch", "--set-upstream-to=origin/feat/one", "feat/one"], repo);

    const { result } = await prune(repo, "main", ["feat/one", "feat/two"]);

    expect(result.deleted).toEqual(["feat/two"]);
    expect(result.failed).toHaveLength(1);
    expect(result.failed[0].branch).toBe("feat/one");
    expect(result.failed[0].reason).toContain("feat/one");
    expect(localBranches(repo)).toEqual(["feat/one", "main", "open"]);
  });

  it("keeps a branch that is merged into the target but not into HEAD", async () => {
    const repo = makeMergedRepo();
    commitOn(repo, "ahead", "main");
    git(["branch", "in-ahead"], repo);
    git(["checkout", "-q", "main"], repo);

    const { result } = await prune(repo, "ahead", ["feat/one", "in-ahead"]);

    expect(result.deleted).toEqual(["feat/one"]);
    expect(result.failed.map(({ branch }) => branch)).toEqual(["in-ahead"]);
  });

  it("rejects when the target is gone, and deletes nothing", async () => {
    const repo = makeMergedRepo();

    await expect(prune(repo, "gone", ["feat/one"])).rejects.toThrow("error.pruneMergedNoTarget");
    expect(localBranches(repo)).toContain("feat/one");
  });
});
