// SPDX-License-Identifier: AGPL-3.0-or-later

import * as cp from "node:child_process";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { git, makeRepo, removeDir } from "@tests/backend/helpers";
import type { SimpleGit } from "simple-git";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { createSimpleGit } from "@/backend/gitClient";
import { loadRepoInfo } from "@/backend/queries/loadRepoInfo";
import type { GitCommandRecord, GitEnvOptions } from "@/backend/utils/gitRunner";

const envCalls = vi.hoisted(() => [] as GitEnvOptions[]);

vi.mock("@/backend/utils/gitRunner", async (importOriginal) => {
  const original = await importOriginal<typeof import("@/backend/utils/gitRunner")>();
  return {
    ...original,
    runGitWithEnv: (gitClient: SimpleGit, options: GitEnvOptions) => {
      envCalls.push(options);
      return original.runGitWithEnv(gitClient, options);
    }
  };
});

beforeEach(() => {
  envCalls.length = 0;
});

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

  it("runs rev-parse with LC_ALL=C via runGitWithEnv when gitPath is provided", async () => {
    const result = await loadRepoInfo(createSimpleGit(repo), { repo, gitPath: "git" });

    expect(result.error).toBeNull();
    expect(result.repoInfo.isRepo).toBe(true);
    expect(envCalls).toContainEqual(
      expect.objectContaining({
        label: "loadRepoInfo.isRepo",
        args: ["rev-parse", "--is-inside-work-tree"],
        repo,
        binary: "git",
        env: { LC_ALL: "C" }
      })
    );
  });

  it("classifies non-git directories and broken gitfiles as isRepo: false while preserving other access errors", async () => {
    const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), "ggl-repo-info-probe-"));
    try {
      const plainDir = path.join(tempRoot, "plain");
      fs.mkdirSync(plainDir);
      const brokenGitfileDir = path.join(tempRoot, "broken-gitfile");
      fs.mkdirSync(brokenGitfileDir);
      fs.writeFileSync(path.join(brokenGitfileDir, ".git"), "gitdir: /nonexistent\n");

      const plainResult = await loadRepoInfo(createSimpleGit(plainDir), {
        repo: plainDir,
        gitPath: "git"
      });
      expect(plainResult).toEqual({
        repoInfo: expect.objectContaining({ isRepo: false }),
        error: null
      });
      expect(envCalls).toContainEqual(
        expect.objectContaining({
          label: "loadRepoInfo.isRepo",
          repo: plainDir,
          binary: "git",
          env: { LC_ALL: "C" }
        })
      );

      const brokenResult = await loadRepoInfo(createSimpleGit(brokenGitfileDir), {
        repo: brokenGitfileDir,
        gitPath: "git"
      });
      expect(brokenResult).toEqual({
        repoInfo: expect.objectContaining({ isRepo: false }),
        error: null
      });
    } finally {
      removeDir(tempRoot);
    }

    const invalidGitfileGit = {
      raw: async () => {
        throw new Error("fatal: invalid gitfile format: /repo/.git");
      }
    } as unknown as SimpleGit;
    expect(await loadRepoInfo(invalidGitfileGit, { repo: "/repo" })).toEqual({
      repoInfo: expect.objectContaining({ isRepo: false }),
      error: null
    });

    const ownershipGit = {
      raw: async () => {
        throw new Error("fatal: detected dubious ownership in repository at '/repo'");
      }
    } as unknown as SimpleGit;
    const ownershipResult = await loadRepoInfo(ownershipGit, { repo: "/repo" });
    expect(ownershipResult.repoInfo.isRepo).toBe(true);
    expect(ownershipResult.error?.message).toContain("detected dubious ownership");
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

  describe("included Git config files", () => {
    const savedGlobal = process.env.GIT_CONFIG_GLOBAL;
    let configDir: string;
    let emptyGlobal: string;

    beforeAll(() => {
      configDir = fs.mkdtempSync(path.join(os.tmpdir(), "ggl-cfg-include-"));
      emptyGlobal = path.join(configDir, "empty-global");
      fs.writeFileSync(emptyGlobal, "");
    });

    afterAll(() => {
      fs.rmSync(configDir, { recursive: true, force: true });
    });

    afterEach(() => {
      if (savedGlobal === undefined) delete process.env.GIT_CONFIG_GLOBAL;
      else process.env.GIT_CONFIG_GLOBAL = savedGlobal;
    });

    function includePath(file: string) {
      // Git reads a backslash in an include path as an escape on Windows.
      return file.replaceAll("\\", "/");
    }

    it("reads a name from a file that the local config includes", async () => {
      const includeRepo = makeRepo();
      try {
        git(["config", "--unset", "user.name"], includeRepo);
        const included = path.join(configDir, "local-included");
        fs.writeFileSync(included, "[user]\n\tname = Included Local\n");
        fs.appendFileSync(
          path.join(includeRepo, ".git", "config"),
          `[include]\n\tpath = ${includePath(included)}\n`
        );
        process.env.GIT_CONFIG_GLOBAL = emptyGlobal;

        const records: GitCommandRecord[] = [];
        const result = await loadRepoInfo(createSimpleGit(includeRepo), {
          repo: includeRepo,
          recordGitCommand: (record) => records.push(record)
        });

        expect(result.error).toBeNull();
        expect(result.repoInfo.config.userName.local).toBe("Included Local");
        expect(result.repoInfo.config.userEmail.local).toBe("t@t.com");
        expect(
          records.find((record) => record.label === "loadRepoInfo.config.local")?.args
        ).toEqual(["config", "--list", "--local", "--includes", "-z"]);
      } finally {
        fs.rmSync(includeRepo, { recursive: true, force: true });
      }
    });

    it("reads an email from a file that the global config includes", async () => {
      const included = path.join(configDir, "global-included");
      fs.writeFileSync(included, "[user]\n\temail = included-global@example.test\n");
      const globalFile = path.join(configDir, "global-with-include");
      fs.writeFileSync(globalFile, `[include]\n\tpath = ${includePath(included)}\n`);
      process.env.GIT_CONFIG_GLOBAL = globalFile;

      const result = await loadRepoInfo(createSimpleGit(repo), { repo });

      expect(result.error).toBeNull();
      expect(result.repoInfo.config.userEmail.global).toBe("included-global@example.test");
      expect(result.repoInfo.config.userName.global).toBeNull();
    });

    it("lets a value in the file itself after the include win", async () => {
      const includeRepo = makeRepo();
      try {
        git(["config", "--unset", "user.name"], includeRepo);
        const included = path.join(configDir, "overridden-included");
        fs.writeFileSync(included, "[user]\n\tname = Included\n");
        fs.appendFileSync(
          path.join(includeRepo, ".git", "config"),
          `[include]\n\tpath = ${includePath(included)}\n[user]\n\tname = Local Wins\n`
        );
        process.env.GIT_CONFIG_GLOBAL = emptyGlobal;

        const result = await loadRepoInfo(createSimpleGit(includeRepo), { repo: includeRepo });

        expect(result.error).toBeNull();
        expect(result.repoInfo.config.userName.local).toBe("Local Wins");
      } finally {
        fs.rmSync(includeRepo, { recursive: true, force: true });
      }
    });

    it("reads a repository without includes as before", async () => {
      process.env.GIT_CONFIG_GLOBAL = emptyGlobal;

      const result = await loadRepoInfo(createSimpleGit(repo), { repo });

      expect(result.error).toBeNull();
      expect(result.repoInfo.config).toEqual({
        userName: { local: "T", global: null },
        userEmail: { local: "t@t.com", global: null }
      });
    });
  });
});
