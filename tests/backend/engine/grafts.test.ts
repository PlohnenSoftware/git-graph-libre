// SPDX-License-Identifier: AGPL-3.0-or-later

import * as cp from "node:child_process";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { git } from "@tests/backend/helpers";
import { simpleGit } from "simple-git";
import { afterAll, describe, expect, it } from "vitest";
import { loadEngineAddon } from "@/backend/engine/addon";
import {
  createRepoReader,
  didEngineServeRead,
  type LoadCommitsArgs,
  resetEngineServedRead
} from "@/backend/engine/index";

/**
 * Git still obeys `.git/info/grafts` and gitoxide does not, so the engine
 * steps aside for a repository that has a graft and the Git CLI answers
 * (slice OI1). The rows must be those of `git log`, and the engine must not
 * have served the read.
 */

const dirs: string[] = [];

afterAll(() => {
  for (const dir of dirs) fs.rmSync(dir, { recursive: true, force: true });
});

function args(dir: string): LoadCommitsArgs {
  return {
    branchName: "",
    branches: null,
    authors: null,
    tags: null,
    maxCommits: 100,
    showRemoteBranches: true,
    hiddenRemotes: [],
    showTags: true,
    includeReflog: false,
    includeUnreachableCommits: false,
    onlyFollowFirstParent: false,
    commitOrdering: "date",
    showStashes: true,
    dateType: "Commit Date",
    showUncommittedChanges: false,
    repoPath: dir,
    git: simpleGit(dir),
    hard: false
  };
}

describe("a repository with an info/grafts file", () => {
  it("is answered by the Git CLI, with the rows of git log", async (context) => {
    if (loadEngineAddon() === null) {
      context.skip("Engine addon not built — run pnpm run engine:build for the engine half.");
    }
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "ngg-test-oi1-"));
    dirs.push(dir);
    git(["init", "-b", "main"], dir);
    for (const [key, value] of [
      ["user.email", "ada@x.com"],
      ["user.name", "Ada"],
      ["commit.gpgsign", "false"]
    ] as const) {
      git(["config", key, value], dir);
    }
    const hashes: string[] = [];
    for (let n = 1; n <= 4; n++) {
      fs.writeFileSync(path.join(dir, "a.txt"), `${n}\n`);
      git(["add", "."], dir);
      git(["commit", "-q", "-m", `commit ${n}`], dir);
      hashes.push(
        cp.execFileSync("git", ["rev-parse", "HEAD"], { cwd: dir, encoding: "utf8" }).trim()
      );
    }
    fs.mkdirSync(path.join(dir, ".git", "info"), { recursive: true });
    fs.writeFileSync(path.join(dir, ".git", "info", "grafts"), `${hashes[3]} ${hashes[0]}\n`);

    const reader = createRepoReader({ preference: "auto", gitPath: "git" });
    resetEngineServedRead();
    const result = await reader.loadCommits(args(dir));
    const expected = cp
      .execFileSync("git", ["log", "--format=%H %P"], { cwd: dir, encoding: "utf8" })
      .trim()
      .split("\n")
      .map((line) => line.trim());
    expect(expected).toHaveLength(2);
    expect(result.commits.map((c) => `${c.hash} ${c.parentHashes.join(" ")}`.trim())).toEqual(
      expected
    );
    expect(didEngineServeRead()).toBe(false);
  }, 120000);
});
