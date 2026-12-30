// SPDX-License-Identifier: AGPL-3.0-or-later

import * as cp from "node:child_process";
import * as fs from "node:fs";
import * as path from "node:path";
import { git, makeRepo } from "@tests/backend/helpers";
import { type SimpleGit, simpleGit } from "simple-git";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { loadCommits, parseUnreachableCommitHashes } from "@/backend/queries/loadCommits";
import type { GitCommandRecord } from "@/backend/utils/gitRunner";

let repo: string;
let repoWithRemote: string;
let remoteRepo: string;

beforeAll(() => {
  repo = makeRepo();
  fs.writeFileSync(path.join(repo, "f2"), "y");
  git(["add", "."], repo);
  git(["commit", "-m", "second"], repo);

  remoteRepo = makeRepo();
  repoWithRemote = makeRepo();
  git(["remote", "add", "origin", remoteRepo], repoWithRemote);
  git(["fetch", "origin"], repoWithRemote);
});

afterAll(() => {
  fs.rmSync(repo, { recursive: true, force: true });
  fs.rmSync(repoWithRemote, { recursive: true, force: true });
  fs.rmSync(remoteRepo, { recursive: true, force: true });
});

describe("loadCommits", () => {
  it("parses unreachable and dangling commit diagnostics only", () => {
    expect(
      parseUnreachableCommitHashes(
        [
          "unreachable commit abc123",
          "unreachable tree tree123",
          "dangling commit def456",
          "unreachable commit abc123",
          "missing commit missing123"
        ].join("\n")
      )
    ).toEqual(["abc123", "def456"]);
  });

  // Verification runs GPG per signed commit, so the graph load never asks for
  // it: the page renders at once and `commitSignatures` reads the column.
  it("never asks Git to verify signatures", async () => {
    const records: GitCommandRecord[] = [];
    const result = await loadCommits(simpleGit(repo), {
      branchName: "",
      maxCommits: 300,
      showRemoteBranches: false,
      hard: false,
      dateType: "Author Date",
      showUncommittedChanges: false,
      recordGitCommand: (record) => records.push(record)
    });
    const format = records
      .find((record) => record.label === "loadCommits.log")
      ?.args.find((arg) => arg.startsWith("--format="));
    expect(format).toBeDefined();
    expect(format).not.toContain("%G");
    expect(records.some((record) => record.args[0] === "cat-file")).toBe(false);
    expect(result.commits.every((commit) => commit.signature === undefined)).toBe(true);
  });

  it("returns commits with expected fields", async () => {
    const result = await loadCommits(simpleGit(repo), {
      branchName: "",
      maxCommits: 300,
      showRemoteBranches: false,
      hard: false,
      dateType: "Author Date",
      showUncommittedChanges: false
    });
    expect(result).toEqual({
      commits: expect.any(Array),
      head: expect.any(String),
      moreCommitsAvailable: false,
      hard: false,
      error: null
    });
    expect(result.commits.length).toBeGreaterThan(0);
    expect(result.commits[0]).toEqual({
      hash: expect.any(String),
      parentHashes: expect.any(Array),
      author: expect.any(String),
      email: expect.any(String),
      date: expect.any(Number),
      message: expect.any(String),
      refs: expect.any(Array)
    });
  });

  it("attaches HEAD ref to the current commit and sets head correctly", async () => {
    const result = await loadCommits(simpleGit(repo), {
      branchName: "",
      maxCommits: 300,
      showRemoteBranches: false,
      hard: false,
      dateType: "Author Date",
      showUncommittedChanges: false
    });
    expect(result.head).not.toBeNull();
    const headCommit = result.commits.find((c) => c.hash === result.head);
    expect(headCommit).toBeDefined();
    expect(headCommit?.refs.some((r) => r.type === "head")).toBe(true);
  });

  it("includes a detached HEAD commit in the default all-branches view", async () => {
    const detachedRepo = makeRepo();
    try {
      git(["checkout", "--detach"], detachedRepo);
      fs.writeFileSync(path.join(detachedRepo, "detached"), "detached");
      git(["add", "."], detachedRepo);
      git(["commit", "-m", "detached tip"], detachedRepo);
      const detachedHead = cp
        .execFileSync("git", ["rev-parse", "HEAD"], { cwd: detachedRepo, encoding: "utf8" })
        .trim();
      const records: GitCommandRecord[] = [];

      const result = await loadCommits(simpleGit(detachedRepo), {
        branchName: "",
        maxCommits: 300,
        showRemoteBranches: false,
        includeReflog: false,
        hard: false,
        dateType: "Author Date",
        showUncommittedChanges: false,
        recordGitCommand: (record) => records.push(record)
      });

      expect(result.error).toBeNull();
      expect(result.head).toBe(detachedHead);
      expect(result.commits.some((commit) => commit.hash === detachedHead)).toBe(true);
      expect(records.find((record) => record.label === "loadCommits.log")?.args).toEqual(
        expect.arrayContaining(["--ignore-missing", "HEAD", "--branches"])
      );
    } finally {
      fs.rmSync(detachedRepo, { recursive: true, force: true });
    }
  });

  it("keeps detached HEAD visible when the all-branches page limit would exclude it", async () => {
    const mainLog = [
      "main123",
      "",
      "Main Author",
      "main@example.test",
      "1700000000",
      "newer branch commit"
    ].join("\0");
    const headLog = [
      "head123",
      "",
      "Detached Author",
      "detached@example.test",
      "1600000000",
      "older detached commit"
    ].join("\0");
    const limitedGit = {
      raw: async (args: string[]) => {
        if (args[0] === "rev-parse") return "head123\n";
        if (args[0] === "for-each-ref") return "";
        if (args[0] === "log") {
          return args.includes("--max-count=1") ? `${headLog}\0` : `${mainLog}\0`;
        }
        throw new Error(`unexpected git command: ${args[0]}`);
      }
    } as unknown as SimpleGit;
    const records: GitCommandRecord[] = [];

    const result = await loadCommits(limitedGit, {
      branchName: "",
      maxCommits: 1,
      showRemoteBranches: false,
      hard: false,
      dateType: "Author Date",
      showUncommittedChanges: false,
      recordGitCommand: (record) => records.push(record)
    });

    expect(result.error).toBeNull();
    expect(result.head).toBe("head123");
    expect(result.commits.map((commit) => commit.hash)).toEqual(["head123"]);
    expect(result.moreCommitsAvailable).toBe(true);
    expect(records.find((record) => record.label === "loadCommits.detachedHead")?.args).toEqual(
      expect.arrayContaining(["--max-count=1", "HEAD"])
    );
  });

  it("keeps HEAD when it is the extra paging sentinel", async () => {
    const mainLog = [
      "main123",
      "",
      "Main Author",
      "main@example.test",
      "1700000000",
      "newer branch commit"
    ].join("\0");
    const headLog = [
      "head123",
      "",
      "Detached Author",
      "detached@example.test",
      "1600000000",
      "older detached commit"
    ].join("\0");
    const limitedGit = {
      raw: async (args: string[]) => {
        if (args[0] === "rev-parse") return "head123\n";
        if (args[0] === "for-each-ref") return "";
        if (args[0] === "log") return `${mainLog}\0${headLog}\0`;
        throw new Error(`unexpected git command: ${args[0]}`);
      }
    } as unknown as SimpleGit;
    const records: GitCommandRecord[] = [];

    const result = await loadCommits(limitedGit, {
      branchName: "",
      maxCommits: 1,
      showRemoteBranches: false,
      hard: false,
      dateType: "Author Date",
      showUncommittedChanges: false,
      recordGitCommand: (record) => records.push(record)
    });

    expect(result.error).toBeNull();
    expect(result.commits.map((commit) => commit.hash)).toEqual(["head123"]);
    expect(result.moreCommitsAvailable).toBe(true);
    expect(records.some((record) => record.label === "loadCommits.detachedHead")).toBe(false);
  });

  it("discovers unreachable commit objects only when explicitly enabled", async () => {
    const discoveryRepo = makeRepo();
    try {
      git(["checkout", "--detach"], discoveryRepo);
      fs.writeFileSync(path.join(discoveryRepo, "unreachable"), "unreachable");
      git(["add", "."], discoveryRepo);
      git(["commit", "-m", "unreachable tip"], discoveryRepo);
      const unreachableHash = cp
        .execFileSync("git", ["rev-parse", "HEAD"], { cwd: discoveryRepo, encoding: "utf8" })
        .trim();
      git(["checkout", "main"], discoveryRepo);
      git(["reflog", "expire", "--expire=now", "--all"], discoveryRepo);

      const defaultResult = await loadCommits(simpleGit(discoveryRepo), {
        branchName: "",
        maxCommits: 300,
        showRemoteBranches: false,
        includeUnreachableCommits: false,
        hard: false,
        dateType: "Author Date",
        showUncommittedChanges: false
      });
      const discoveryRecords: GitCommandRecord[] = [];
      const discoveryResult = await loadCommits(simpleGit(discoveryRepo), {
        branchName: "",
        maxCommits: 300,
        showRemoteBranches: false,
        includeUnreachableCommits: true,
        hard: false,
        dateType: "Author Date",
        showUncommittedChanges: false,
        repo: discoveryRepo,
        gitPath: "git",
        recordGitCommand: (record) => discoveryRecords.push(record)
      });

      expect(defaultResult.commits.some((commit) => commit.hash === unreachableHash)).toBe(false);
      expect(discoveryResult.error).toBeNull();
      expect(discoveryResult.commits.some((commit) => commit.hash === unreachableHash)).toBe(true);
      expect(
        discoveryRecords.find((record) => record.label === "loadCommits.unreachable")?.args
      ).toEqual([
        "-c",
        "core.commitGraph=false",
        "fsck",
        "--unreachable",
        "--no-reflogs",
        "--no-progress",
        "--connectivity-only"
      ]);
    } finally {
      fs.rmSync(discoveryRepo, { recursive: true, force: true });
    }
  });

  it.each(["includeOtherRefs", "includeUnreachableCommits"])(
    "draws and labels refs outside branches, tags and remotes with %s",
    async (option) => {
      const backupRepo = makeRepo();
      try {
        const options = {
          branchName: "",
          maxCommits: 300,
          showRemoteBranches: false,
          hard: false,
          dateType: "Author Date",
          showUncommittedChanges: false
        } as const;
        fs.writeFileSync(path.join(backupRepo, "backup"), "backup");
        git(["add", "."], backupRepo);
        git(["commit", "-m", "kept by a backup ref"], backupRepo);
        const backupHash = cp
          .execFileSync("git", ["rev-parse", "HEAD"], { cwd: backupRepo, encoding: "utf8" })
          .trim();
        git(["update-ref", "refs/backup/main", backupHash], backupRepo);
        git(["reset", "--hard", "HEAD~1"], backupRepo);

        const plain = await loadCommits(simpleGit(backupRepo), options);
        expect(plain.commits.some((commit) => commit.hash === backupHash)).toBe(false);

        const searched = await loadCommits(simpleGit(backupRepo), { ...options, [option]: true });
        expect(searched.commits.find((commit) => commit.hash === backupHash)?.refs).toEqual([
          { hash: backupHash, name: "backup/main", type: "other" }
        ]);
      } finally {
        fs.rmSync(backupRepo, { recursive: true, force: true });
      }
    }
  );

  it("does not scan for unreachable objects when refs are explicitly filtered", async () => {
    const records: GitCommandRecord[] = [];

    const result = await loadCommits(simpleGit(repo), {
      branchName: "main",
      maxCommits: 300,
      showRemoteBranches: false,
      includeUnreachableCommits: true,
      hard: false,
      dateType: "Author Date",
      showUncommittedChanges: false,
      recordGitCommand: (record) => records.push(record)
    });

    expect(result.error).toBeNull();
    expect(records.some((record) => record.label === "loadCommits.unreachable")).toBe(false);
  });

  // The 2026-11-23 report: a commit-graph written over a commit that is
  // pruned afterwards makes plain `git fsck` exit 16, which used to replace
  // the whole graph with the fsck stdout dump.
  it("loads unreachable commits despite a stale commit-graph", async () => {
    const staleRepo = makeRepo();
    try {
      const baseHead = cp
        .execFileSync("git", ["rev-parse", "HEAD"], { cwd: staleRepo, encoding: "utf8" })
        .trim();
      fs.writeFileSync(path.join(staleRepo, "doomed"), "doomed");
      git(["add", "."], staleRepo);
      git(["commit", "-m", "doomed"], staleRepo);
      git(["commit-graph", "write", "--reachable"], staleRepo);
      git(["reset", "--hard", baseHead], staleRepo);
      git(["reflog", "expire", "--expire=now", "--all"], staleRepo);
      git(["prune", "--expire=now"], staleRepo);
      const tree = cp
        .execFileSync("git", ["write-tree"], { cwd: staleRepo, encoding: "utf8" })
        .trim();
      const danglingHash = cp
        .execFileSync("git", ["commit-tree", tree, "-m", "dangling tip"], {
          cwd: staleRepo,
          encoding: "utf8"
        })
        .trim();

      // The fixture's precondition, checked against Git itself: an fsck that
      // reads the stale commit-graph fails. Git 2.98 no longer reads it with
      // `--connectivity-only`, so this runs a full fsck.
      const plainFsck = cp.spawnSync(
        "git",
        ["fsck", "--unreachable", "--no-reflogs", "--no-progress"],
        { cwd: staleRepo, encoding: "utf8" }
      );
      expect(plainFsck.status).not.toBe(0);
      expect(plainFsck.stderr).toContain("commit-graph");
      expect(plainFsck.stdout).toContain(danglingHash);

      const records: GitCommandRecord[] = [];
      const result = await loadCommits(simpleGit(staleRepo), {
        branchName: "",
        maxCommits: 300,
        showRemoteBranches: false,
        includeUnreachableCommits: true,
        hard: false,
        dateType: "Author Date",
        showUncommittedChanges: false,
        repo: staleRepo,
        gitPath: "git",
        recordGitCommand: (record) => records.push(record)
      });

      expect(records.find((record) => record.label === "loadCommits.unreachable")?.args).toEqual(
        expect.arrayContaining(["-c", "core.commitGraph=false"])
      );
      expect(result.error).toBeNull();
      expect(result.commits.some((commit) => commit.hash === danglingHash)).toBe(true);
    } finally {
      fs.rmSync(staleRepo, { recursive: true, force: true });
    }
  }, 60000);

  it("keeps the loaded page when the unreachable scan fails outright", async () => {
    const records: GitCommandRecord[] = [];
    const result = await loadCommits(simpleGit(repo), {
      branchName: "",
      maxCommits: 300,
      showRemoteBranches: false,
      includeUnreachableCommits: true,
      hard: false,
      dateType: "Author Date",
      showUncommittedChanges: false,
      repo,
      gitPath: "/nonexistent/git-graph-libre-test-binary",
      recordGitCommand: (record) => records.push(record)
    });

    expect(result.error).toBeNull();
    expect(result.commits.length).toBeGreaterThan(0);
    const scan = records.find((record) => record.label === "loadCommits.unreachable");
    expect(scan?.success).toBe(false);
  });

  it("feeds many unreachable hashes to git log through stdin, not argv", async () => {
    const manyRepo = makeRepo();
    try {
      const tree = cp
        .execFileSync("git", ["write-tree"], { cwd: manyRepo, encoding: "utf8" })
        .trim();
      const danglingHashes: string[] = [];
      for (let i = 0; i < 110; i++) {
        danglingHashes.push(
          cp
            .execFileSync("git", ["commit-tree", tree, "-m", `dangling ${i}`], {
              cwd: manyRepo,
              encoding: "utf8"
            })
            .trim()
        );
      }
      const records: GitCommandRecord[] = [];
      const result = await loadCommits(simpleGit(manyRepo), {
        branchName: "",
        maxCommits: 500,
        showRemoteBranches: false,
        includeUnreachableCommits: true,
        hard: false,
        dateType: "Author Date",
        showUncommittedChanges: false,
        repo: manyRepo,
        gitPath: "git",
        recordGitCommand: (record) => records.push(record)
      });

      expect(result.error).toBeNull();
      const loaded = new Set(result.commits.map((commit) => commit.hash));
      expect(danglingHashes.every((hash) => loaded.has(hash))).toBe(true);
      const logRecord = records.find((record) => record.label === "loadCommits.log");
      expect(logRecord?.args).toContain("--stdin");
      expect(logRecord?.args).not.toContain(danglingHashes[0]);
    } finally {
      fs.rmSync(manyRepo, { recursive: true, force: true });
    }
  }, 60000);

  it("limits to maxCommits and sets moreCommitsAvailable: true", async () => {
    const result = await loadCommits(simpleGit(repo), {
      branchName: "",
      maxCommits: 1,
      showRemoteBranches: false,
      hard: false,
      dateType: "Author Date",
      showUncommittedChanges: false
    });
    expect(result).toEqual({
      commits: expect.any(Array),
      head: expect.any(String),
      moreCommitsAvailable: true,
      hard: false,
      error: null
    });
    expect(result.commits).toHaveLength(1);
  });

  it("moreCommitsAvailable is false when all commits fit", async () => {
    const result = await loadCommits(simpleGit(repo), {
      branchName: "",
      maxCommits: 300,
      showRemoteBranches: false,
      hard: false,
      dateType: "Author Date",
      showUncommittedChanges: false
    });
    expect(result).toEqual({
      commits: expect.any(Array),
      head: expect.any(String),
      moreCommitsAvailable: false,
      hard: false,
      error: null
    });
  });

  it("filters commits to the given branch", async () => {
    const result = await loadCommits(simpleGit(repo), {
      branchName: "main",
      maxCommits: 300,
      showRemoteBranches: false,
      hard: false,
      dateType: "Author Date",
      showUncommittedChanges: false
    });
    expect(result.commits.length).toBeGreaterThan(0);
  });

  it("keeps commits whose subject contains separator-like text", async () => {
    const separatorRepo = makeRepo();
    const subject = "subject includes XX7Nal-YARtTpjCikii9nJxER19D6diSyk-AWkPb text";
    try {
      fs.writeFileSync(path.join(separatorRepo, "separator"), "value");
      git(["add", "."], separatorRepo);
      git(["commit", "-m", subject], separatorRepo);

      const result = await loadCommits(simpleGit(separatorRepo), {
        branchName: "",
        maxCommits: 300,
        showRemoteBranches: false,
        hard: false,
        dateType: "Author Date",
        showUncommittedChanges: false
      });

      expect(result.error).toBeNull();
      expect(result.commits.some((commit) => commit.message === subject)).toBe(true);
    } finally {
      fs.rmSync(separatorRepo, { recursive: true, force: true });
    }
  });

  it("prepends uncommitted-changes commit when working tree is dirty", async () => {
    const dirtyRepo = makeRepo();
    try {
      fs.writeFileSync(path.join(dirtyRepo, "untracked"), "z");
      const result = await loadCommits(simpleGit(dirtyRepo), {
        branchName: "",
        maxCommits: 300,
        showRemoteBranches: false,
        hard: false,
        dateType: "Author Date",
        showUncommittedChanges: true
      });
      expect(result.commits[0]).toEqual({
        hash: "*",
        parentHashes: [result.head],
        author: "*",
        email: "",
        date: expect.any(Number),
        message: expect.stringMatching(/^Uncommitted Changes \(\d+\)$/),
        refs: []
      });
    } finally {
      fs.rmSync(dirtyRepo, { recursive: true, force: true });
    }
  });

  it("does not prepend uncommitted-changes commit when showUncommittedChanges is false", async () => {
    const dirtyRepo = makeRepo();
    try {
      fs.writeFileSync(path.join(dirtyRepo, "untracked"), "z");
      const result = await loadCommits(simpleGit(dirtyRepo), {
        branchName: "",
        maxCommits: 300,
        showRemoteBranches: false,
        hard: false,
        dateType: "Author Date",
        showUncommittedChanges: false
      });
      expect(result.commits[0].hash).not.toBe("*");
    } finally {
      fs.rmSync(dirtyRepo, { recursive: true, force: true });
    }
  });

  it("does not include remote refs when showRemoteBranches is false", async () => {
    const result = await loadCommits(simpleGit(repoWithRemote), {
      branchName: "",
      maxCommits: 300,
      showRemoteBranches: false,
      hard: false,
      dateType: "Author Date",
      showUncommittedChanges: false
    });
    const allRefs = result.commits.flatMap((c) => c.refs);
    expect(allRefs.every((r) => r.type !== "remote")).toBe(true);
  });

  it("includes remote refs when showRemoteBranches is true", async () => {
    const result = await loadCommits(simpleGit(repoWithRemote), {
      branchName: "",
      maxCommits: 300,
      showRemoteBranches: true,
      hard: false,
      dateType: "Author Date",
      showUncommittedChanges: false
    });

    const allRefs = result.commits.flatMap((c) => c.refs);
    expect(allRefs.some((r) => r.type === "remote" && r.name === "origin/main")).toBe(true);
  });

  it("excludes selected remote refs and remote log ranges", async () => {
    const records: GitCommandRecord[] = [];

    const result = await loadCommits(simpleGit(repoWithRemote), {
      branchName: "",
      maxCommits: 300,
      showRemoteBranches: true,
      hiddenRemotes: ["origin"],
      hard: false,
      dateType: "Author Date",
      showUncommittedChanges: false,
      repo: repoWithRemote,
      recordGitCommand: (record) => records.push(record)
    });

    expect(result.error).toBeNull();
    const allRefs = result.commits.flatMap((c) => c.refs);
    expect(allRefs.some((r) => r.type === "remote" && r.name.startsWith("origin/"))).toBe(false);
    const logRecord = records.find((record) => record.label === "loadCommits.log");
    expect(logRecord?.args.some((arg) => arg.startsWith("--remotes"))).toBe(false);
  });

  it("hides branches by name and glob, but never the checked-out one", async () => {
    const hiddenRepo = makeRepo();
    try {
      git(["checkout", "-b", "gh-pages"], hiddenRepo);
      fs.writeFileSync(path.join(hiddenRepo, "pages"), "p");
      git(["add", "."], hiddenRepo);
      git(["commit", "-m", "pages only"], hiddenRepo);
      const pagesHash = cp
        .execFileSync("git", ["rev-parse", "HEAD"], { cwd: hiddenRepo })
        .toString()
        .trim();
      git(["checkout", "main"], hiddenRepo);
      git(["remote", "add", "origin", "https://example.invalid/repo.git"], hiddenRepo);
      git(["update-ref", "refs/remotes/origin/gh-pages", pagesHash], hiddenRepo);
      git(["branch", "dependabot/npm/foo"], hiddenRepo);

      const records: GitCommandRecord[] = [];
      const result = await loadCommits(simpleGit(hiddenRepo), {
        branchName: "",
        maxCommits: 300,
        showRemoteBranches: true,
        hiddenBranches: ["gh-pages", "dependabot/*"],
        hard: false,
        dateType: "Author Date",
        showUncommittedChanges: false,
        repo: hiddenRepo,
        recordGitCommand: (record) => records.push(record)
      });

      expect(result.error).toBeNull();
      // The hidden branch's own commit is not walked, and no label names it.
      expect(result.commits.some((commit) => commit.hash === pagesHash)).toBe(false);
      const allRefs = result.commits.flatMap((commit) => commit.refs);
      expect(allRefs.some((ref) => ref.name.includes("gh-pages"))).toBe(false);
      expect(allRefs.some((ref) => ref.name.startsWith("dependabot/"))).toBe(false);
      const logRecord = records.find((record) => record.label === "loadCommits.log");
      expect(logRecord?.args).toEqual(
        expect.arrayContaining([
          "--exclude=gh-pages",
          "--exclude=dependabot/*",
          "--branches",
          "--exclude=*/gh-pages",
          "--exclude=*/dependabot/*",
          "--remotes=origin"
        ])
      );

      // Sitting on the hidden branch keeps its label and its tip (through HEAD).
      git(["checkout", "gh-pages"], hiddenRepo);
      const checkedOut = await loadCommits(simpleGit(hiddenRepo), {
        branchName: "",
        maxCommits: 300,
        showRemoteBranches: true,
        hiddenBranches: ["gh-pages"],
        hard: false,
        dateType: "Author Date",
        showUncommittedChanges: false,
        repo: hiddenRepo
      });
      const tip = checkedOut.commits.find((commit) => commit.hash === pagesHash);
      expect(tip).toBeDefined();
      expect(tip?.refs.some((ref) => ref.type === "head" && ref.name === "gh-pages")).toBe(true);
    } finally {
      fs.rmSync(hiddenRepo, { recursive: true, force: true });
    }
  });

  it("attaches annotated tags to their peeled commit", async () => {
    const taggedRepo = makeRepo();
    try {
      git(["tag", "-a", "v1", "-m", "release"], taggedRepo);
      const result = await loadCommits(simpleGit(taggedRepo), {
        branchName: "",
        maxCommits: 300,
        showRemoteBranches: false,
        hard: false,
        dateType: "Author Date",
        showUncommittedChanges: false
      });

      const headCommit = result.commits.find((commit) => commit.hash === result.head);
      expect(headCommit).toBeDefined();
      expect(headCommit?.refs.some((ref) => ref.type === "tag" && ref.name === "v1")).toBe(true);
    } finally {
      fs.rmSync(taggedRepo, { recursive: true, force: true });
    }
  });

  it("uses commit date when dateType is Commit Date", async () => {
    const result = await loadCommits(simpleGit(repo), {
      branchName: "",
      maxCommits: 300,
      showRemoteBranches: false,
      hard: false,
      dateType: "Commit Date",
      showUncommittedChanges: false
    });
    expect(result.commits.length).toBeGreaterThan(0);
    expect(result.commits[0].date).toBeGreaterThan(0);
  });

  it("passes the selected commit ordering to git log", async () => {
    const records: GitCommandRecord[] = [];

    const result = await loadCommits(simpleGit(repo), {
      branchName: "",
      maxCommits: 300,
      showRemoteBranches: false,
      commitOrdering: "topo",
      hard: false,
      dateType: "Author Date",
      showUncommittedChanges: false,
      repo: "/repo",
      recordGitCommand: (record) => records.push(record)
    });

    expect(result.error).toBeNull();
    const logRecord = records.find((record) => record.label === "loadCommits.log");
    expect(logRecord?.args).toContain("--topo-order");
    expect(logRecord?.args).not.toContain("--date-order");
    expect(logRecord?.args).not.toContain("--author-date-order");
  });

  it("passes selected branch, glob, tag, and author filters to git log", async () => {
    const records: GitCommandRecord[] = [];
    git(["tag", "v-filter"], repo);

    const result = await loadCommits(simpleGit(repo), {
      branchName: "",
      branches: ["main", "--glob=heads/feature/*"],
      authors: ["T"],
      tags: ["v-filter"],
      maxCommits: 300,
      showRemoteBranches: false,
      showTags: false,
      hard: false,
      dateType: "Author Date",
      showUncommittedChanges: false,
      repo,
      recordGitCommand: (record) => records.push(record)
    });

    expect(result.error).toBeNull();
    const logRecord = records.find((record) => record.label === "loadCommits.log");
    expect(logRecord?.args).toEqual(
      expect.arrayContaining([
        "--author=T",
        "main",
        "--glob=heads/feature/*",
        "refs/tags/v-filter",
        "--"
      ])
    );
    expect(logRecord?.args).not.toContain("--branches");

    const refsRecord = records.find((record) => record.label === "loadCommits.refs");
    expect(refsRecord?.args).toEqual(expect.arrayContaining(["refs/tags"]));
  });

  it("passes hard flag through to the result", async () => {
    const result = await loadCommits(simpleGit(repo), {
      branchName: "",
      maxCommits: 300,
      showRemoteBranches: false,
      hard: true,
      dateType: "Author Date",
      showUncommittedChanges: false
    });
    expect(result).toEqual({
      commits: expect.any(Array),
      head: expect.any(String),
      moreCommitsAvailable: false,
      hard: true,
      error: null
    });
  });

  it("exposes typed Git command failures while preserving the current empty fallback", async () => {
    const failure = Object.assign(new Error("fatal: bad revision"), {
      result: { exitCode: 128, stdErr: "fatal: bad revision" }
    });
    const git = {
      raw: async (args: string[]) => {
        if (args[0] === "log") throw failure;
        if (args[0] === "rev-parse") return "abc123\n";
        if (args[0] === "for-each-ref") return "";
        throw new Error(`unexpected git command: ${args[0]}`);
      }
    } as unknown as SimpleGit;
    const records: GitCommandRecord[] = [];

    const result = await loadCommits(git, {
      branchName: "missing",
      maxCommits: 300,
      showRemoteBranches: false,
      hard: false,
      dateType: "Author Date",
      showUncommittedChanges: false,
      repo: "/repo",
      recordGitCommand: (record) => records.push(record)
    });

    expect(result).toEqual({
      commits: [],
      head: "abc123",
      moreCommitsAvailable: false,
      hard: false,
      error: {
        message: "fatal: bad revision",
        stderr: "fatal: bad revision",
        exitCode: 128,
        task: null
      }
    });

    const logRecord = records.find((record) => record.label === "loadCommits.log");
    const refsRecord = records.find((record) => record.label === "loadCommits.refs");
    const headRecord = records.find((record) => record.label === "loadCommits.head");
    expect(logRecord).toMatchObject({
      repo: "/repo",
      success: false,
      error: {
        message: "fatal: bad revision",
        exitCode: 128,
        stderr: "fatal: bad revision"
      }
    });
    expect(refsRecord).toMatchObject({
      repo: "/repo",
      args: expect.arrayContaining(["for-each-ref"]),
      success: true,
      error: null
    });
    expect(refsRecord?.args.some((arg) => arg.startsWith("--format="))).toBe(true);
    expect(headRecord).toMatchObject({
      repo: "/repo",
      args: ["rev-parse", "--verify", "HEAD"],
      success: true,
      error: null
    });
  });
});
