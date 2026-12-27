// SPDX-License-Identifier: AGPL-3.0-or-later

import * as cp from "node:child_process";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { git, makeRepo, removeDir } from "@tests/backend/helpers";
import { simpleGit } from "simple-git";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { loadEngineAddon } from "@/backend/engine/addon";
import {
  createRepoReader,
  didEngineDeclineRead,
  didEngineServeRead,
  type LoadCommitsArgs,
  resetEngineServedRead
} from "@/backend/engine/index";
import type { GitCommandRecord } from "@/backend/utils/gitRunner";

/**
 * `repository.useMailmap` (slice RM8). On, the engine and the Git CLI show the
 * same mapped names in the graph, the details, the comparison, the author list
 * and Find. Off, no Git command changes by one argument.
 */

const tempDirs: string[] = [];
const savedGlobalConfig = process.env.GIT_CONFIG_GLOBAL;
let repo = "";
let head = "";

function commitAs(dir: string, name: string, email: string, message: string): string {
  cp.execFileSync("git", ["commit", "-q", "--allow-empty", "-m", message], {
    cwd: dir,
    stdio: "pipe",
    env: {
      ...process.env,
      GIT_AUTHOR_NAME: name,
      GIT_AUTHOR_EMAIL: email,
      GIT_COMMITTER_NAME: name,
      GIT_COMMITTER_EMAIL: email
    }
  });
  return cp.execFileSync("git", ["rev-parse", "HEAD"], { cwd: dir, encoding: "utf8" }).trim();
}

beforeAll(() => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), "ggl-mailmap-home-"));
  tempDirs.push(home);
  fs.writeFileSync(path.join(home, "gitconfig"), "");
  process.env.GIT_CONFIG_GLOBAL = path.join(home, "gitconfig");

  repo = makeRepo();
  tempDirs.push(repo);
  commitAs(repo, "Bob", "bob@example.com", "first by bob");
  commitAs(repo, "Robbie", "rob@old.example.com", "second by robbie");
  head = commitAs(repo, "Robbie", "ROB@older.example.com", "third by robbie");
  fs.writeFileSync(
    path.join(repo, ".mailmap"),
    "Robert <bob@example.com>\n" +
      "Robbie Smith <rob@example.com> <rob@old.example.com>\n" +
      "Robbie Smith <rob@example.com> <rob@older.example.com>\n"
  );
});

afterAll(() => {
  if (savedGlobalConfig === undefined) delete process.env.GIT_CONFIG_GLOBAL;
  else process.env.GIT_CONFIG_GLOBAL = savedGlobalConfig;
  for (const dir of tempDirs) removeDir(dir);
});

function requireAddon(context: { skip: (message?: string) => never }): void {
  if (loadEngineAddon() === null) context.skip("Engine addon not built.");
}

function graphArgs(dir: string, extra: Partial<LoadCommitsArgs> = {}): LoadCommitsArgs {
  return {
    repoPath: dir,
    git: simpleGit(dir),
    branchName: "",
    maxCommits: 100,
    showRemoteBranches: true,
    hard: false,
    dateType: "Commit Date",
    showUncommittedChanges: false,
    ...extra
  };
}

/** Every read that names people, as one value, so two backends compare in one assertion. */
async function readEverything(preference: "auto" | "git-cli", useMailmap: boolean, dir: string) {
  const reader = createRepoReader({ preference, gitPath: "git", useMailmap });
  const read = { repoPath: dir, git: simpleGit(dir) };
  const hash = cp.execFileSync("git", ["rev-parse", "HEAD"], { cwd: dir, encoding: "utf8" }).trim();
  const [graph, info, details, comparison, found] = await Promise.all([
    reader.loadCommits(graphArgs(dir)),
    reader.loadRepoInfo({ ...read, showStashes: true }),
    reader.loadCommitDetails({ ...read, commitHash: hash, dateType: "Commit Date" }),
    reader.loadCommitComparison({
      ...read,
      commitHash: hash,
      baseRef: `${hash}~1`,
      compareRef: hash,
      dateType: "Commit Date"
    }),
    reader.searchCommits({
      ...read,
      query: useMailmap ? "Robbie Smith" : "Robbie",
      maxResults: 50,
      showRemoteBranches: true,
      dateType: "Commit Date"
    })
  ]);
  const author = useMailmap ? "Robbie Smith" : "Robbie";
  const filtered = await reader.loadCommits(graphArgs(dir, { authors: [author] }));
  return {
    graph: graph.commits.map((commit) => [commit.message, commit.author, commit.email]),
    authors: info.repoInfo.authors,
    details: [
      details.commitDetails?.author,
      details.commitDetails?.email,
      details.commitDetails?.committer,
      details.commitDetails?.committerEmail
    ],
    comparison: [comparison.commitDetails?.author, comparison.commitDetails?.email],
    found: found.results.map((result) => [result.message, result.author, result.email]),
    filtered: filtered.commits.map((commit) => commit.message)
  };
}

describe("useMailmap", () => {
  it("shows the mapped names in every read on the Git CLI", async () => {
    const shown = await readEverything("git-cli", true, repo);

    expect(shown.authors).toEqual(["Robbie Smith", "Robert", "T"]);
    expect(shown.graph).toContainEqual(["first by bob", "Robert", "bob@example.com"]);
    expect(shown.details).toEqual([
      "Robbie Smith",
      "rob@example.com",
      "Robbie Smith",
      "rob@example.com"
    ]);
    expect(shown.comparison).toEqual(["Robbie Smith", "rob@example.com"]);
    expect(shown.filtered).toEqual(["third by robbie", "second by robbie"]);
    expect(shown.found.map((entry) => entry[0])).toEqual(["third by robbie", "second by robbie"]);
  });

  it("maps --author even where log.mailmap is turned off", async () => {
    git(["config", "log.mailmap", "false"], repo);
    try {
      const shown = await readEverything("git-cli", true, repo);
      expect(shown.filtered).toEqual(["third by robbie", "second by robbie"]);
    } finally {
      git(["config", "--unset", "log.mailmap"], repo);
    }
  });

  it.for([true, false])(
    "shows the same through the engine and the Git CLI with the setting %s",
    async (useMailmap, context) => {
      requireAddon(context);
      resetEngineServedRead();
      const viaEngine = await readEverything("auto", useMailmap, repo);
      expect(didEngineServeRead()).toBe(true);
      expect(didEngineDeclineRead()).toBe(false);
      expect(viaEngine).toEqual(await readEverything("git-cli", useMailmap, repo));
      expect(viaEngine.authors).toContain(useMailmap ? "Robert" : "Bob");
    }
  );

  it("leaves a name the engine cannot show to the Git CLI", async (context) => {
    requireAddon(context);
    const other = makeRepo();
    tempDirs.push(other);
    commitAs(other, "Bob", "bob@example.com", "by bob");
    fs.writeFileSync(
      path.join(other, ".mailmap"),
      Buffer.from("Ren\xe9 <bob@example.com>\n", "latin1")
    );
    resetEngineServedRead();
    const reader = createRepoReader({ preference: "auto", gitPath: "git", useMailmap: true });
    const graph = await reader.loadCommits(graphArgs(other));

    expect(didEngineDeclineRead()).toBe(true);
    expect(graph.error).toBeNull();
    expect(graph.commits.map((commit) => commit.email)).toContain("bob@example.com");
  });

  it.each([false, undefined])(
    "changes no argument of a Git command when it is %s",
    async (useMailmap) => {
      const records: GitCommandRecord[] = [];
      const recordGitCommand = vi.fn((record: GitCommandRecord) => records.push(record));
      const reader = createRepoReader({ preference: "git-cli", gitPath: "git", useMailmap });
      const read = { repoPath: repo, git: simpleGit(repo), recordGitCommand };
      await reader.loadCommits(graphArgs(repo, { authors: ["Bob"], recordGitCommand }));
      await reader.loadRepoInfo({ ...read, showStashes: true });
      await reader.loadCommitDetails({ ...read, commitHash: head, dateType: "Commit Date" });
      await reader.searchCommits({
        ...read,
        query: "bob",
        maxResults: 5,
        showRemoteBranches: true,
        authors: ["Bob"],
        dateType: "Commit Date"
      });

      const args = records.flatMap((record) => record.args);
      expect(args).toContain("--format=%an");
      expect(args).not.toContain("--use-mailmap");
      expect(args.filter((arg) => /%[ac][NE]/.test(arg))).toEqual([]);
    }
  );
});
