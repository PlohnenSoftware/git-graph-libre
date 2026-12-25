// SPDX-License-Identifier: AGPL-3.0-or-later

import * as fs from "node:fs";
import * as path from "node:path";

import { afterEach, describe, expect, it, vi } from "vitest";

import { pruneMergedBranches } from "@/backend/actions/pruneMergedBranches";
import { mergedBranches } from "@/backend/queries/mergedBranches";
import type { GitCommandRecord } from "@/backend/utils/gitRunner";

import { git, gitPath } from "../helpers";
import {
  clientFor,
  gitOutput,
  localBranches,
  makeMergedRepo,
  removeFixtures,
  tempDir
} from "../mergedFixture";

vi.mock("@/l10n", () => ({ t: (key: string, ...args: string[]) => [key, ...args].join(" ") }));

afterEach(removeFixtures);

/** `feat/one`, merged into `main`, in a linked worktree with one tracked file. */
function makeHeldRepo() {
  const repo = makeMergedRepo();
  const folder = gitPath(tempDir(), "wt é");
  git(["worktree", "add", "-q", folder, "feat/one"], repo);
  return { repo, folder };
}

async function prune(repo: string, worktreeBranches: string[], branches: string[] = []) {
  const records: GitCommandRecord[] = [];
  const recordGitCommand = (record: GitCommandRecord) => records.push(record);
  const input = { repo, targetBranch: "main", branches, worktreeBranches, recordGitCommand };
  const result = await pruneMergedBranches(clientFor(repo), input);
  const actions = records.filter(({ kind }) => kind === "action").map(({ args }) => args);
  return { result, actions };
}

const rowsOf = async (repo: string, targetBranch = "main") =>
  (await mergedBranches(clientFor(repo), { repo, targetBranch })).worktreeBranches;

function expectKept(repo: string, folder: string, branch = "feat/one") {
  expect(fs.existsSync(folder)).toBe(true);
  expect(gitOutput(["worktree", "list", "--porcelain"], repo)).toContain(folder);
  expect(localBranches(repo)).toContain(branch);
}

describe("pruning a branch with its worktree", () => {
  it("removes the worktree, then the branch, both without force", async () => {
    const { repo, folder } = makeHeldRepo();

    expect(await rowsOf(repo)).toEqual([
      { branch: "feat/one", path: folder, stale: false, isDefault: false, obstacle: null }
    ]);
    const { result, actions } = await prune(repo, ["feat/one"], ["feat/two"]);

    expect(result).toEqual({
      deleted: ["feat/two", "feat/one"],
      failed: [],
      removedWorktrees: [folder]
    });
    expect(actions).toEqual([
      ["branch", "-d", "--", "feat/two"],
      ["worktree", "remove", "--", folder],
      ["branch", "-d", "--", "feat/one"]
    ]);
    expect(fs.existsSync(folder)).toBe(false);
    expect(localBranches(repo)).toEqual(["main", "open"]);
  });

  it("clears the record of a worktree whose folder is gone", async () => {
    const { repo, folder } = makeHeldRepo();
    fs.rmSync(folder, { recursive: true, force: true });

    expect(await rowsOf(repo)).toMatchObject([{ stale: true, obstacle: null }]);
    const { result } = await prune(repo, ["feat/one"]);

    expect(result).toEqual({ deleted: ["feat/one"], failed: [], removedWorktrees: [folder] });
    expect(gitOutput(["worktree", "list", "--porcelain"], repo)).not.toContain(folder);
  });

  it("deletes a branch that its worktree has left by now, and keeps that worktree", async () => {
    const { repo, folder } = makeHeldRepo();
    git(["checkout", "-q", "--detach"], folder);

    const { result, actions } = await prune(repo, ["feat/one"]);

    expect(result).toEqual({ deleted: ["feat/one"], failed: [], removedWorktrees: [] });
    expect(actions).toEqual([["branch", "-d", "--", "feat/one"]]);
    expect(fs.existsSync(folder)).toBe(true);
  });
});

describe("keeping a worktree", () => {
  it.each([
    [
      "locked",
      "error.pruneMergedWorktreeLocked",
      (repo: string, folder: string) => git(["worktree", "lock", folder], repo)
    ],
    [
      "changed",
      "error.pruneMergedWorktreeChanged",
      (_repo: string, folder: string) => fs.writeFileSync(path.join(folder, "new.txt"), "x")
    ],
    [
      // `git worktree remove` itself would delete the file here without a word.
      "changed",
      "error.pruneMergedWorktreeChanged",
      (repo: string, folder: string) => {
        git(["config", "status.showUntrackedFiles", "no"], repo);
        fs.writeFileSync(path.join(folder, "new.txt"), "x");
      }
    ],
    [
      "unreadable",
      "error.pruneMergedWorktreeUnreadable",
      (repo: string, folder: string) => {
        const admin = gitOutput(["rev-parse", "--absolute-git-dir"], folder);
        expect(admin.startsWith(repo)).toBe(true);
        fs.writeFileSync(path.join(admin, "index"), "broken");
      }
    ],
    [
      "notDeletable",
      "error.pruneMergedWorktreeNotDeletable",
      (repo: string) => {
        git(["remote", "add", "origin", repo], repo);
        git(["update-ref", "refs/remotes/origin/feat/one", "open"], repo);
        git(["branch", "--set-upstream-to=origin/feat/one", "feat/one"], repo);
      }
    ]
  ])("that is %s, with its branch (%s)", async (obstacle, reason, arrange) => {
    const { repo, folder } = makeHeldRepo();
    arrange(repo, folder);

    expect(await rowsOf(repo)).toMatchObject([{ branch: "feat/one", obstacle }]);
    const { result, actions } = await prune(repo, ["feat/one"]);

    expect(result).toEqual({
      deleted: [],
      failed: [{ branch: "feat/one", reason: `${reason} ${folder}` }],
      removedWorktrees: []
    });
    expect(actions).toEqual([]);
    expectKept(repo, folder);
  });

  it("whose branch got a commit after the dialog opened", async () => {
    const { repo, folder } = makeHeldRepo();
    git(["commit", "-q", "--allow-empty", "-m", "late"], folder);

    const { result, actions } = await prune(repo, ["feat/one"]);

    expect(result.failed).toEqual([
      { branch: "feat/one", reason: "error.pruneMergedNotMerged main" }
    ]);
    expect(actions).toEqual([]);
    expectKept(repo, folder);
  });

  it("that shows the graph, the main one, and any branch that two of them hold", async () => {
    const { repo, folder } = makeHeldRepo();
    const second = gitPath(tempDir(), "second");
    git(["worktree", "add", "-q", second, "feat/two"], repo);
    git(["worktree", "add", "-q", "--force", gitPath(tempDir(), "twin"), "feat/two"], repo);

    expect((await rowsOf(repo)).map(({ branch }) => branch)).toEqual(["feat/one"]);
    // Seen from `feat/one`'s own worktree, `main` is held by the main worktree.
    git(["branch", "all", "main"], repo);
    expect(await rowsOf(folder, "all")).toEqual([]);

    const { result, actions } = await prune(repo, ["main", "feat/two"]);
    expect(result.failed.map(({ branch }) => branch)).toEqual(["main", "feat/two"]);
    expect(actions).toEqual([]);
  });

  it("does not stop the other branches from being pruned", async () => {
    const { repo, folder } = makeHeldRepo();
    fs.writeFileSync(path.join(folder, "new.txt"), "x");
    const second = gitPath(tempDir(), "second");
    git(["worktree", "add", "-q", second, "feat/two"], repo);

    const { result } = await prune(repo, ["feat/one", "feat/two"]);

    expect(result.deleted).toEqual(["feat/two"]);
    expect(result.failed.map(({ branch }) => branch)).toEqual(["feat/one"]);
    expect(result.removedWorktrees).toEqual([second]);
    expectKept(repo, folder);
  });
});
