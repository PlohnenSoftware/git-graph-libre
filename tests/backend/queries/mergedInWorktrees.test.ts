// SPDX-License-Identifier: AGPL-3.0-or-later

import { afterEach, describe, expect, it, vi } from "vitest";

import { mergedBranches } from "@/backend/queries/mergedBranches";

import { git, gitPath } from "../helpers";
import {
  clientFor,
  commitOn,
  gitOutput,
  makeMergedRepo,
  removeFixtures,
  tempDir
} from "../mergedFixture";

vi.mock("@/l10n", () => ({ t: (key: string, ...args: string[]) => [key, ...args].join(" ") }));

afterEach(removeFixtures);

const rowsOf = async (repo: string, targetBranch = "main") =>
  (await mergedBranches(clientFor(repo), { repo, targetBranch })).worktreeBranches;

/**
 * The rule that decides whether a folder is deleted, checked against Git
 * itself: with the worktree out of the way, `git branch -d` must delete exactly
 * the branches that were offered.
 */
describe("the forecast of what Git deletes without force", () => {
  type Case = [name: string, deletable: boolean, arrange: (repo: string) => void];
  const track = (repo: string, tip: string, upstream = "refs/remotes/origin/feat/one") => {
    git(["remote", "add", "origin", repo], repo);
    git(["update-ref", upstream, tip], repo);
    git(["config", "branch.feat/one.remote", "origin"], repo);
    git(["config", "branch.feat/one.merge", "refs/heads/feat/one"], repo);
  };
  const cases: Case[] = [
    ["no upstream, merged into HEAD", true, () => {}],
    ["no upstream, not merged into HEAD", false, (repo) => git(["checkout", "-q", "open"], repo)],
    ["an upstream that has it", true, (repo) => track(repo, "main")],
    ["an upstream that is behind it", false, (repo) => track(repo, "main^1")],
    [
      "an upstream that has it although HEAD does not",
      true,
      (repo) => {
        track(repo, "main");
        git(["checkout", "-q", "open"], repo);
      }
    ],
    [
      "an upstream that is gone, merged into HEAD",
      true,
      (repo) => {
        track(repo, "open");
        git(["update-ref", "-d", "refs/remotes/origin/feat/one"], repo);
      }
    ],
    [
      "an upstream that is gone, not merged into HEAD",
      false,
      (repo) => {
        track(repo, "main");
        git(["update-ref", "-d", "refs/remotes/origin/feat/one"], repo);
        git(["checkout", "-q", "open"], repo);
      }
    ],
    [
      "a local branch as its upstream",
      false,
      (repo) => git(["branch", "-q", "--set-upstream-to=open", "feat/one"], repo)
    ],
    [
      "a HEAD without a commit",
      false,
      (repo) => git(["checkout", "-q", "--orphan", "unborn"], repo)
    ]
  ];

  it.each(cases)("agrees with Git for %s", async (_name, deletable, arrange) => {
    const repo = makeMergedRepo();
    const folder = gitPath(tempDir(), "wt");
    git(["worktree", "add", "-q", folder, "feat/one"], repo);
    arrange(repo);

    const [row] = await rowsOf(repo);
    expect(row).toMatchObject({ branch: "feat/one" });
    expect(row.obstacle).toBe(deletable ? null : "notDeletable");

    git(["worktree", "remove", folder], repo);
    let deleted = true;
    try {
      gitOutput(["branch", "-d", "--", "feat/one"], repo);
    } catch {
      deleted = false;
    }
    expect(deleted).toBe(deletable);
  });
});

describe("default branches in a worktree", () => {
  it("are marked, so that the dialog leaves them unticked", async () => {
    const repo = makeMergedRepo();
    commitOn(repo, "all", "main");
    git(["worktree", "add", "-q", gitPath(tempDir(), "wt"), "main"], repo);

    expect(await rowsOf(repo, "all")).toMatchObject([{ branch: "main", isDefault: true }]);
  });
});
