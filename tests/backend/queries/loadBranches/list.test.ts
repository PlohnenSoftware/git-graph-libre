// SPDX-License-Identifier: AGPL-3.0-or-later

import * as cp from "node:child_process";
import * as fs from "node:fs";
import * as os from "node:os";
import { git, makeRepo, removeDir } from "@tests/backend/helpers";
import { type SimpleGit, simpleGit } from "simple-git";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { loadBranches } from "@/backend/queries/loadBranches";

let simpleRepo: string;
let detachedRepo: string;
let repoWithRemote: string;
let originalLang: string | undefined;

beforeAll(() => {
  originalLang = process.env.LANG;
  process.env.LANG = "en_US.UTF-8";
  simpleRepo = makeRepo();
  git(["branch", "feature/foo"], simpleRepo);

  detachedRepo = makeRepo();
  const hash = cp
    .execFileSync("git", ["rev-parse", "HEAD"], { cwd: detachedRepo })
    .toString()
    .trim();
  git(["checkout", "--detach", hash], detachedRepo);

  const remoteRepo = makeRepo();
  repoWithRemote = makeRepo();
  git(["remote", "add", "origin", remoteRepo], repoWithRemote);
  git(["fetch", "origin"], repoWithRemote);
});

afterAll(() => {
  if (originalLang === undefined) {
    delete process.env.LANG;
  } else {
    process.env.LANG = originalLang;
  }
  fs.rmSync(simpleRepo, { recursive: true, force: true });
  fs.rmSync(detachedRepo, { recursive: true, force: true });
  fs.rmSync(repoWithRemote, { recursive: true, force: true });
});

describe("loadBranches", () => {
  it("head branch is first in the returned array", async () => {
    const result = await loadBranches(simpleGit(simpleRepo), {
      showRemoteBranches: false,
      hard: false,
      currentRepo: simpleRepo,
      gitPath: "git"
    });
    expect(result).toEqual({
      branches: expect.any(Array),
      head: "main",
      hard: false,
      isRepo: true,
      error: null,
      worktrees: expect.any(Array),
      upstreams: expect.any(Object)
    });
    expect(result.branches[0]).toBe("main");
  });

  it("non-head branches are present", async () => {
    const result = await loadBranches(simpleGit(simpleRepo), {
      showRemoteBranches: false,
      hard: false,
      currentRepo: simpleRepo,
      gitPath: "git"
    });
    expect(result.branches).toContain("feature/foo");
  });

  it("detached HEAD yields head: null with branches still listed", async () => {
    const result = await loadBranches(simpleGit(detachedRepo), {
      showRemoteBranches: false,
      hard: false,
      currentRepo: detachedRepo,
      gitPath: "git"
    });
    expect(result).toEqual({
      branches: expect.any(Array),
      head: null,
      hard: false,
      isRepo: true,
      error: null,
      worktrees: expect.any(Array),
      upstreams: expect.any(Object)
    });
    expect(result.branches.length).toBeGreaterThan(0);
  });

  it("excludes remote-tracking branches when showRemoteBranches is false", async () => {
    const result = await loadBranches(simpleGit(repoWithRemote), {
      showRemoteBranches: false,
      hard: false,
      currentRepo: repoWithRemote,
      gitPath: "git"
    });
    expect(result).toEqual({
      branches: expect.any(Array),
      head: expect.any(String),
      hard: false,
      isRepo: true,
      error: null,
      worktrees: expect.any(Array),
      upstreams: expect.any(Object)
    });
    expect(result.branches.some((b) => b.startsWith("remotes/"))).toBe(false);
  });

  it("includes remote-tracking branches when showRemoteBranches is true", async () => {
    const result = await loadBranches(simpleGit(repoWithRemote), {
      showRemoteBranches: true,
      hard: false,
      currentRepo: repoWithRemote,
      gitPath: "git"
    });
    expect(result).toEqual({
      branches: expect.any(Array),
      head: expect.any(String),
      hard: false,
      isRepo: true,
      error: null,
      worktrees: expect.any(Array),
      upstreams: expect.any(Object)
    });
    expect(result.branches.some((b) => b.startsWith("remotes/origin/"))).toBe(true);
  });

  it("hides selected remote-tracking branches when remote branches are shown", async () => {
    const result = await loadBranches(simpleGit(repoWithRemote), {
      showRemoteBranches: true,
      hiddenRemotes: ["origin"],
      hard: false,
      currentRepo: repoWithRemote,
      gitPath: "git"
    });

    expect(result.error).toBeNull();
    expect(result.branches.some((b) => b.startsWith("remotes/origin/"))).toBe(false);
    expect(result.branches).toContain("main");
  });

  // Issue #175: `git branch --all` lists them, but they are other refs.
  it("lists no ref of a remote that is not configured", async () => {
    const repo = makeRepo();
    try {
      git(["remote", "add", "team/fork", "https://example.invalid/repo.git"], repo);
      for (const below of ["team/fork/main", "team/main", "pr/172", "git-svn"]) {
        git(["update-ref", `refs/remotes/${below}`, "HEAD"], repo);
      }
      // A local branch may have such a name.
      git(["branch", "remotes/pr/local"], repo);

      const input = { showRemoteBranches: true, hard: false, currentRepo: repo, gitPath: "git" };
      const listed = await loadBranches(simpleGit(repo), input);
      expect(listed.branches).toEqual(["main", "remotes/pr/local", "remotes/team/fork/main"]);

      // Without the names of the remotes nothing is left out.
      const real = simpleGit(repo);
      const noRemotes = {
        branch: () => real.branch(),
        raw: (args: string[]) =>
          args[0] === "remote" ? Promise.reject(new Error("fatal: no remotes")) : real.raw(args)
      } as unknown as SimpleGit;
      const unknown = await loadBranches(noRemotes, input);
      expect(unknown.error).toBeNull();
      expect(unknown.branches).toHaveLength(6);
    } finally {
      removeDir(repo);
    }
  }, 60_000);

  it("hides branches by name and glob, but never the checked-out one", async () => {
    git(["branch", "gh-pages"], simpleRepo);
    git(["branch", "dependabot/npm/foo"], simpleRepo);
    try {
      const result = await loadBranches(simpleGit(simpleRepo), {
        showRemoteBranches: false,
        hiddenBranches: ["gh-pages", "dependabot/*", "main"],
        hard: false,
        currentRepo: simpleRepo,
        gitPath: "git"
      });

      expect(result.error).toBeNull();
      expect(result.branches).not.toContain("gh-pages");
      expect(result.branches.some((b) => b.startsWith("dependabot/"))).toBe(false);
      // `main` matches a pattern too, but it is checked out: it stays, first as ever.
      expect(result.branches[0]).toBe("main");
      expect(result.branches).toContain("feature/foo");
    } finally {
      git(["branch", "-D", "gh-pages", "dependabot/npm/foo"], simpleRepo);
    }
  });

  it("returns isRepo: false with the Git error for a non-git directory", async () => {
    // Errors are no longer suppressed just because the directory is not a
    // repository: the webview needs the reason to tell "not a repository"
    // apart from a repository Git cannot read.
    const result = await loadBranches(simpleGit(os.tmpdir()), {
      showRemoteBranches: false,
      hard: false,
      currentRepo: os.tmpdir(),
      gitPath: "git"
    });
    expect(result.branches).toEqual([]);
    expect(result.head).toBeNull();
    expect(result.isRepo).toBe(false);
    expect(result.error?.message).toContain("not a git repository");
  });

  it("passes hard flag through to the result", async () => {
    const result = await loadBranches(simpleGit(simpleRepo), {
      showRemoteBranches: false,
      hard: true,
      currentRepo: simpleRepo,
      gitPath: "git"
    });
    expect(result).toEqual({
      branches: expect.any(Array),
      head: expect.any(String),
      hard: true,
      isRepo: true,
      error: null,
      worktrees: expect.any(Array),
      upstreams: expect.any(Object)
    });
  });

  it("returns a typed error for branch command failures in a repository", async () => {
    const failure = Object.assign(new Error("fatal: branch failed"), {
      result: { exitCode: 128, stdErr: "fatal: branch failed" }
    });
    const failingGit = {
      branchLocal: async () => {
        throw failure;
      }
    } as unknown as SimpleGit;

    const result = await loadBranches(failingGit, {
      showRemoteBranches: false,
      hard: false,
      currentRepo: simpleRepo,
      gitPath: "git"
    });

    expect(result).toEqual({
      branches: [],
      head: null,
      hard: false,
      isRepo: true,
      error: {
        message: "fatal: branch failed",
        stderr: "fatal: branch failed",
        exitCode: 128,
        task: null
      },
      worktrees: [],
      upstreams: {}
    });
  });
});
