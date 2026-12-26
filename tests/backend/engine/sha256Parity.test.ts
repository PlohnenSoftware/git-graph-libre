// SPDX-License-Identifier: AGPL-3.0-or-later

import * as cp from "node:child_process";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { git, gitPath, removeDir } from "@tests/backend/helpers";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { loadEngineAddon } from "@/backend/engine/addon";
import {
  createRepoReader,
  didEngineServeRead,
  type LoadCommitsArgs,
  resetEngineServedRead
} from "@/backend/engine/index";
import { readAuthorStats, type StatsDeps } from "@/backend/engine/stats";
import { createSimpleGit } from "@/backend/gitClient";
import { commitDetails } from "@/backend/queries/commitDetails";
import { loadCommits } from "@/backend/queries/loadCommits";
import { searchCommits as searchCommitsQuery } from "@/backend/queries/searchCommits";

/**
 * Engine/CLI parity on a repository whose object names are SHA-256
 * (`git init --object-format=sha256`, RM1). Before RM1 the engine could not
 * open such a repository at all, so every read silently fell back to the CLI
 * and engine-only Statistics failed. Each case drives both backends over the
 * same fixture and holds them to the same answer, with the engine actually
 * serving. The fixture has ticking author/committer dates, so every commit
 * ordering has one exact answer.
 */

const dirs: string[] = [];
let dir: string;
let hashes: { first: string; side: string; main: string; merge: string; tip: string };
let clock = 1600000000;

function commitAt(message: string, author?: { name: string; email: string }): string {
  clock += 61;
  const date = `${clock} +0000`;
  cp.execFileSync("git", ["commit", "--quiet", "--allow-empty", "-m", message], {
    cwd: dir,
    env: {
      ...process.env,
      GIT_AUTHOR_DATE: date,
      GIT_COMMITTER_DATE: date,
      ...(author === undefined
        ? {}
        : { GIT_AUTHOR_NAME: author.name, GIT_AUTHOR_EMAIL: author.email })
    },
    stdio: "pipe"
  });
  return cp.execFileSync("git", ["rev-parse", "HEAD"], { cwd: dir, encoding: "utf8" }).trim();
}

function commitFile(
  file: string,
  contents: string,
  message: string,
  author?: { name: string; email: string }
): string {
  fs.writeFileSync(path.join(dir, file), contents);
  git(["add", "-A"], dir);
  return commitAt(message, author);
}

function sha256GitAvailable(): boolean {
  const probe = fs.mkdtempSync(path.join(os.tmpdir(), "ggl-sha256-probe-"));
  try {
    cp.execFileSync("git", ["init", "--quiet", "--object-format=sha256"], {
      cwd: probe,
      stdio: "pipe"
    });
    return true;
  } catch {
    return false;
  } finally {
    removeDir(probe);
  }
}

beforeAll(() => {
  if (loadEngineAddon() === null || !sha256GitAvailable()) return;
  dir = gitPath(fs.mkdtempSync(path.join(os.tmpdir(), "ngg-test-sha256-")));
  dirs.push(dir);
  git(["init", "--quiet", "-b", "main", "--object-format=sha256"], dir);
  git(["config", "user.email", "test@example.com"], dir);
  git(["config", "user.name", "Test User"], dir);
  git(["config", "commit.gpgsign", "false"], dir);
  git(["config", "tag.gpgsign", "false"], dir);

  const first = commitFile("a.txt", "l1\nl2\nl3\nl4\nl5\n", "first alpha");
  git(["checkout", "--quiet", "-b", "side"], dir);
  const side = commitFile("a.txt", "l1\nl2\nside\nl4\nl5\n", "side beta");
  git(["checkout", "--quiet", "main"], dir);
  const main = commitFile("b.txt", "bee\n", "main gamma", {
    name: "Other Author",
    email: "other@example.com"
  });
  git(["merge", "--quiet", "--no-ff", "-m", "merge delta", "side"], dir);
  const merge = cp
    .execFileSync("git", ["rev-parse", "HEAD"], { cwd: dir, encoding: "utf8" })
    .trim();
  git(["tag", "v1"], dir);
  const tip = commitFile("a.txt", "l1\nl2\nside\nl4\nl5\nl6\n", "tip epsilon");
  hashes = { first, side, main, merge, tip };
});

afterAll(() => {
  for (const tracked of dirs) removeDir(tracked);
});

function requireFixture(context: { skip: (message?: string) => never }): void {
  if (loadEngineAddon() === null) {
    context.skip("Engine addon not built — run pnpm run engine:build for the engine half.");
  }
  if (dir === undefined) {
    context.skip("This git does not support --object-format=sha256.");
  }
}

function baseArgs(ordering: LoadCommitsArgs["commitOrdering"]): LoadCommitsArgs {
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
    commitOrdering: ordering,
    showStashes: false,
    dateType: "Commit Date",
    showUncommittedChanges: true,
    repoPath: dir,
    git: createSimpleGit(dir),
    hard: false
  };
}

describe("engine/CLI parity on a SHA-256 repository (RM1)", () => {
  it("really is a SHA-256 fixture", (context) => {
    requireFixture(context);
    expect(hashes.tip).toHaveLength(64);
  });

  it("serves the graph in every order, like the CLI", async (context) => {
    requireFixture(context);
    for (const ordering of ["date", "topo", "author-date"] as const) {
      const args = baseArgs(ordering);
      const { repoPath, git: _git, ...input } = args;
      resetEngineServedRead();
      const [viaAuto, direct] = await Promise.all([
        createRepoReader({ preference: "auto", gitPath: "git" }).loadCommits({
          ...args,
          git: createSimpleGit(dir)
        }),
        loadCommits(createSimpleGit(dir), { ...input, repo: repoPath })
      ]);
      expect(didEngineServeRead(), `${ordering} served`).toBe(true);
      expect(direct.error, `${ordering} CLI error`).toBeNull();
      expect(viaAuto.error, `${ordering} engine error`).toBeNull();
      expect(
        viaAuto.commits.map((commit) => commit.hash),
        `${ordering} hashes`
      ).toEqual(direct.commits.map((commit) => commit.hash));
      expect(viaAuto.head, `${ordering} head`).toBe(direct.head);
    }
  }, 120000);

  it("serves commit details like the CLI", async (context) => {
    requireFixture(context);
    resetEngineServedRead();
    const [viaAuto, direct] = await Promise.all([
      createRepoReader({ preference: "auto", gitPath: "git" }).loadCommitDetails({
        repoPath: dir,
        git: createSimpleGit(dir),
        commitHash: hashes.tip,
        dateType: "Commit Date"
      }),
      commitDetails(createSimpleGit(dir), {
        commitHash: hashes.tip,
        dateType: "Commit Date",
        repo: dir
      })
    ]);
    expect(didEngineServeRead(), "details served").toBe(true);
    expect(viaAuto, "details result").toEqual(direct);
  }, 120000);

  it("finds commits by text and by hash, through both backends", async (context) => {
    requireFixture(context);
    const cases: ReadonlyArray<readonly [string, string]> = [
      ["gamma", "message text"],
      [hashes.main, "the full 64-char hash"],
      [hashes.main.slice(0, 50), "a 50-char hash prefix, past the old 40-char limit"]
    ];
    for (const [query, label] of cases) {
      const args = {
        repoPath: dir,
        git: createSimpleGit(dir),
        query,
        maxResults: 50,
        showRemoteBranches: true,
        showTags: true,
        branches: null,
        authors: null,
        tags: null,
        dateType: "Commit Date" as const
      };
      resetEngineServedRead();
      const viaAuto = await createRepoReader({ preference: "auto", gitPath: "git" }).searchCommits(
        args
      );
      const served = didEngineServeRead();
      const viaCli = await createRepoReader({
        preference: "git-cli",
        gitPath: "git"
      }).searchCommits(args);
      const direct = await searchCommitsQuery(createSimpleGit(dir), {
        query,
        maxResults: 50,
        showRemoteBranches: true,
        showTags: true,
        branches: null,
        authors: null,
        tags: null,
        dateType: "Commit Date",
        repo: dir
      });
      expect(served, `${label} served`).toBe(true);
      expect(viaAuto, `${label} auto`).toEqual(direct);
      expect(viaCli, `${label} git-cli`).toEqual(direct);
      expect(
        direct.results.map((result) => result.hash),
        `${label} hit`
      ).toEqual([hashes.main]);
    }
  }, 120000);

  it("serves Statistics, which has no CLI fallback", async (context) => {
    requireFixture(context);
    const addon = loadEngineAddon();
    const deps: StatsDeps = {
      backend: () => "auto",
      isVerified: () => true,
      addonProvider: () => addon
    };
    const result = await readAuthorStats(dir, deps);
    expect(result.state, "statistics state").toBe("ok");
    if (result.state !== "ok") return;
    const byEmail = result.value
      .map((stat) => [stat.email, stat.commits] as const)
      .sort(([a], [b]) => a.localeCompare(b));
    expect(byEmail).toEqual([
      ["other@example.com", 1],
      ["test@example.com", 3]
    ]);
  }, 120000);
});
