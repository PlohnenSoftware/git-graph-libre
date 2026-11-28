import * as cp from "node:child_process";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { git, makeRepo } from "@tests/backend/helpers";
import type { SimpleGit } from "simple-git";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { createSimpleGit } from "@/backend/gitClient";
import { loadRepoInfo } from "@/backend/queries/loadRepoInfo";
import type { GitCommandRecord } from "@/backend/utils/gitRunner";

let repo: string;
let repoWithRemote: string;
let remoteRepo: string;

beforeAll(() => {
  repo = makeRepo();

  remoteRepo = makeRepo();
  repoWithRemote = makeRepo();
  git(["remote", "add", "origin", remoteRepo], repoWithRemote);
  git(["remote", "set-url", "--push", "origin", "ssh://example.test/repo.git"], repoWithRemote);
});

afterAll(() => {
  fs.rmSync(repo, { recursive: true, force: true });
  fs.rmSync(repoWithRemote, { recursive: true, force: true });
  fs.rmSync(remoteRepo, { recursive: true, force: true });
});

describe("loadRepoInfo", () => {
  it("returns repository validity, HEAD, local config, and empty collections", async () => {
    const result = await loadRepoInfo(createSimpleGit(repo), { repo });

    expect(result.error).toBeNull();
    expect(result.repoInfo).toEqual({
      isRepo: true,
      head: "main",
      headCommit: expect.stringMatching(/^[0-9a-f]{40,64}$/i),
      authors: ["T"],
      tags: [],
      remotes: [],
      stashes: [],
      stashCount: 0,
      config: {
        userName: expect.objectContaining({ local: "T" }),
        userEmail: expect.objectContaining({ local: "t@t.com" })
      }
    });
  });

  it("returns isRepo: false with empty repo info for a non-git directory", async () => {
    const result = await loadRepoInfo(createSimpleGit(os.tmpdir()), { repo: os.tmpdir() });

    expect(result).toEqual({
      repoInfo: {
        isRepo: false,
        head: null,
        headCommit: null,
        authors: [],
        tags: [],
        remotes: [],
        stashes: [],
        stashCount: 0,
        config: {
          userName: { local: null, global: null },
          userEmail: { local: null, global: null }
        }
      },
      error: null
    });
  });

  it("parses fetch and push remote URLs without losing URL credentials in data", async () => {
    git(
      ["remote", "set-url", "origin", "https://user:secret@example.test/repo.git"],
      repoWithRemote
    );

    const result = await loadRepoInfo(createSimpleGit(repoWithRemote), { repo: repoWithRemote });

    expect(result.error).toBeNull();
    expect(result.repoInfo.remotes).toEqual([
      {
        name: "origin",
        fetchUrls: ["https://user:secret@example.test/repo.git"],
        pushUrls: ["ssh://example.test/repo.git"]
      }
    ]);
  });

  it("parses NUL-separated stash records", async () => {
    const stashRepo = makeRepo();
    try {
      fs.writeFileSync(path.join(stashRepo, "f"), "changed");
      git(["stash", "push", "-m", "work in progress"], stashRepo);

      const result = await loadRepoInfo(createSimpleGit(stashRepo), { repo: stashRepo });

      expect(result.error).toBeNull();
      expect(result.repoInfo.stashCount).toBe(1);
      expect(result.repoInfo.stashes).toEqual([
        {
          index: 0,
          ref: "stash@{0}",
          hash: expect.stringMatching(/^[0-9a-f]{40,64}$/i),
          message: expect.stringContaining("work in progress"),
          date: expect.any(Number),
          sourceHash: cp
            .execFileSync("git", ["rev-parse", "HEAD"], { cwd: stashRepo })
            .toString()
            .trim()
        }
      ]);
    } finally {
      fs.rmSync(stashRepo, { recursive: true, force: true });
    }
  });

  it("skips the stash query when stashes are hidden", async () => {
    const stashRepo = makeRepo();
    try {
      fs.writeFileSync(path.join(stashRepo, "f"), "changed");
      git(["stash", "push", "-m", "work in progress"], stashRepo);

      const records: GitCommandRecord[] = [];
      const result = await loadRepoInfo(createSimpleGit(stashRepo), {
        repo: stashRepo,
        showStashes: false,
        recordGitCommand: (record) => {
          records.push(record);
        }
      });

      expect(result.error).toBeNull();
      expect(result.repoInfo.stashes).toEqual([]);
      expect(result.repoInfo.stashCount).toBe(0);
      expect(records.some((record) => record.args.includes("stash"))).toBe(false);
    } finally {
      fs.rmSync(stashRepo, { recursive: true, force: true });
    }
  });

  it("records sanitized Git command metadata", async () => {
    git(
      ["remote", "set-url", "origin", "https://user:secret@example.test/repo.git"],
      repoWithRemote
    );
    const records: GitCommandRecord[] = [];

    const result = await loadRepoInfo(createSimpleGit(repoWithRemote), {
      repo: repoWithRemote,
      recordGitCommand: (record) => records.push(record)
    });

    expect(result.error).toBeNull();
    expect(records.map((record) => record.label)).toEqual(
      expect.arrayContaining([
        "loadRepoInfo.isRepo",
        "loadRepoInfo.headBranch",
        "loadRepoInfo.headCommit",
        "loadRepoInfo.remotes",
        "loadRepoInfo.stashes",
        "loadRepoInfo.config.local",
        "loadRepoInfo.config.global",
        "loadRepoInfo.authors",
        "loadRepoInfo.tags"
      ])
    );
    const remoteRecord = records.find((record) => record.label === "loadRepoInfo.remotes");
    expect(remoteRecord).toMatchObject({
      repo: repoWithRemote,
      args: ["remote", "-v"],
      success: true,
      error: null
    });
    expect(remoteRecord?.args.join(" ")).not.toContain("secret");
  });

  it("returns a typed error when a repo-info subquery fails", async () => {
    const failure = Object.assign(new Error("fatal: remote failed"), {
      result: { exitCode: 128, stdErr: "fatal: remote failed" }
    });
    const failingGit = {
      raw: async (args: string[]) => {
        if (args[0] === "rev-parse" && args[1] === "--is-inside-work-tree") return "true\n";
        if (args[0] === "branch") return "main\n";
        if (args[0] === "rev-parse" && args[1] === "--verify") return "abc123\n";
        if (args[0] === "remote") throw failure;
        if (args[0] === "stash") return "";
        if (args[0] === "config") return "user.name\nT\0user.email\nt@t.com\0";
        if (args[0] === "log") return "T\n";
        if (args[0] === "tag") return "";
        throw new Error(`unexpected git command: ${args.join(" ")}`);
      }
    } as unknown as SimpleGit;

    const result = await loadRepoInfo(failingGit, { repo: "/repo" });

    expect(result).toEqual({
      repoInfo: {
        isRepo: true,
        head: "main",
        headCommit: "abc123",
        authors: ["T"],
        tags: [],
        remotes: [],
        stashes: [],
        stashCount: 0,
        config: {
          userName: { local: "T", global: "T" },
          userEmail: { local: "t@t.com", global: "t@t.com" }
        }
      },
      error: {
        message: "fatal: remote failed",
        stderr: "fatal: remote failed",
        exitCode: 128,
        task: null
      }
    });
  });

  describe("global Git config file", () => {
    const savedGlobal = process.env.GIT_CONFIG_GLOBAL;
    let configDir: string;

    beforeAll(() => {
      configDir = fs.mkdtempSync(path.join(os.tmpdir(), "ggl-d60-config-"));
    });

    afterAll(() => {
      fs.rmSync(configDir, { recursive: true, force: true });
    });

    afterEach(() => {
      if (savedGlobal === undefined) delete process.env.GIT_CONFIG_GLOBAL;
      else process.env.GIT_CONFIG_GLOBAL = savedGlobal;
    });

    it("keeps the remotes and reads empty global identity when the file is absent", async () => {
      process.env.GIT_CONFIG_GLOBAL = path.join(configDir, "does-not-exist");

      const result = await loadRepoInfo(createSimpleGit(repoWithRemote), { repo: repoWithRemote });

      expect(result.error).toBeNull();
      expect(result.repoInfo.remotes.map((remote) => remote.name)).toEqual(["origin"]);
      expect(result.repoInfo.config.userName.global).toBeNull();
      expect(result.repoInfo.config.userName.local).toBe("T");
    });

    it("still errors when the global file exists but cannot be parsed", async () => {
      const corrupt = path.join(configDir, "corrupt");
      fs.writeFileSync(corrupt, "[user\n\tname = broken\n");
      process.env.GIT_CONFIG_GLOBAL = corrupt;

      const result = await loadRepoInfo(createSimpleGit(repoWithRemote), { repo: repoWithRemote });

      expect(result.error).not.toBeNull();
    });

    it("still errors when the global path is a directory", async () => {
      process.env.GIT_CONFIG_GLOBAL = configDir;

      const result = await loadRepoInfo(createSimpleGit(repoWithRemote), { repo: repoWithRemote });

      expect(result.error).not.toBeNull();
    });
  });
});
