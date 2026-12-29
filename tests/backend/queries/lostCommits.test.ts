// SPDX-License-Identifier: AGPL-3.0-or-later

import * as cp from "node:child_process";
import * as fs from "node:fs";
import * as path from "node:path";
import { git, makeRepo } from "@tests/backend/helpers";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  FSCK_LOST_COMMITS_LABEL,
  LOST_COMMITS_DETAILS_LABEL,
  loadLostCommits,
  parseLostCommitRecords,
  runBoundedGitProcess
} from "@/backend/queries/lostCommits";
import { FSCK_UNREACHABLE_ARGS } from "@/backend/queries/unreachableCommits";
import type { DateType } from "@/backend/types";
import type { GitCommandRecord } from "@/backend/utils/gitRunner";

const spawnCalls = vi.hoisted(
  () =>
    [] as Array<{
      binary: string;
      args: readonly string[];
      env: NodeJS.ProcessEnv | undefined;
    }>
);

vi.mock("node:child_process", async (importOriginal) => {
  const actual = await importOriginal<typeof import("node:child_process")>();
  return {
    ...actual,
    spawn: ((
      command: string,
      args?: readonly string[],
      options?: cp.SpawnOptions
    ): cp.ChildProcess => {
      spawnCalls.push({ binary: command, args: args ? [...args] : [], env: options?.env });
      return actual.spawn(command, args ?? [], options ?? {});
    }) as typeof actual.spawn
  };
});

const dirs: string[] = [];

function repo(): string {
  const dir = makeRepo();
  dirs.push(dir);
  return dir;
}

function revParse(ref: string, cwd: string): string {
  return cp.execFileSync("git", ["rev-parse", ref], { cwd, encoding: "utf8" }).trim();
}

beforeEach(() => {
  spawnCalls.length = 0;
});

afterEach(() => {
  while (dirs.length > 0) {
    fs.rmSync(dirs.pop() as string, { recursive: true, force: true });
  }
});

/** One record of the details read, its fields in the order the format asks for them. */
function record(
  hash: string,
  date: string,
  { parents = "", message = "subject", body = "" }: Partial<Record<string, string>> = {}
): string {
  return [hash, parents, "Ann", "ann@example.com", date, message, body].join("\u001f");
}

describe("parseLostCommitRecords", () => {
  const hashA = "a".repeat(40);
  const hashB = "b".repeat(40);
  const hashC = "c".repeat(40);

  it("reads every field, the body whatever it holds", () => {
    const stdout = record(hashA, "1700000100", {
      parents: `${hashB} ${hashC}`,
      message: "merge it",
      body: "first\n\nsecond \u001f half\n"
    });

    expect(parseLostCommitRecords(`${stdout}\0`)).toEqual([
      {
        hash: hashA,
        parentHashes: [hashB, hashC],
        author: "Ann",
        email: "ann@example.com",
        date: 1_700_000_100,
        message: "merge it",
        body: "first\n\nsecond \u001f half"
      }
    ]);
  });

  it("sorts newest first", () => {
    const stdout = [
      record(hashA, "1700000100"),
      record(hashB, "1700000300"),
      record(hashC, "1700000200", { message: "" })
    ].join("\0");

    expect(parseLostCommitRecords(stdout).map((commit) => commit.hash)).toEqual([
      hashB,
      hashC,
      hashA
    ]);
  });

  it("deduplicates hashes and skips malformed records", () => {
    const stdout = [
      record("not-a-hash", "1700000100"),
      record(hashA, "not-a-number"),
      record(hashA, "1700000100", { message: "first" }),
      record(hashA, "1700000999", { message: "duplicate" }),
      ""
    ].join("\0");

    expect(parseLostCommitRecords(stdout)).toEqual([
      expect.objectContaining({ hash: hashA, date: 1_700_000_100, message: "first", body: "" })
    ]);
    expect(parseLostCommitRecords("")).toEqual([]);
  });
});

describe("loadLostCommits (real Git)", () => {
  it("finds a dropped stash and an abandoned commit without writing lost-found", async () => {
    const dir = repo();

    // Abandoned commit after hard reset + reflog expiry.
    fs.writeFileSync(path.join(dir, "work.txt"), "abandoned work");
    git(["add", "."], dir);
    git(["commit", "-m", "abandoned work"], dir);
    const abandonedHash = revParse("HEAD", dir);
    git(["reset", "--hard", "HEAD~1"], dir);

    // Dropped stash + reflog expiry.
    fs.writeFileSync(path.join(dir, "f"), "stashed edits");
    git(["stash", "push", "-m", "dropped stash work"], dir);
    const stashHash = revParse("refs/stash", dir);
    git(["stash", "drop"], dir);

    // Expire reflogs so both commits are unreachable from refs and reflogs alike.
    git(["reflog", "expire", "--expire=now", "--all"], dir);

    const records: GitCommandRecord[] = [];
    const result = await loadLostCommits({
      repo: dir,
      gitPath: "git",
      dateType: "Commit Date",
      record: (entry) => records.push(entry)
    });

    expect(result.error).toBeNull();
    expect(result.canceled).toBe(false);
    expect(result.timedOut).toBe(false);

    const byHash = new Map(result.commits.map((commit) => [commit.hash, commit]));
    expect(byHash.get(abandonedHash)).toMatchObject({
      hash: abandonedHash,
      message: "abandoned work"
    });
    expect(byHash.get(abandonedHash)?.date).toBeGreaterThan(0);

    expect(byHash.get(stashHash)).toMatchObject({
      hash: stashHash,
      message: expect.stringContaining("dropped stash work")
    });
    expect(byHash.get(stashHash)?.date).toBeGreaterThan(0);

    // Strictly read-only: never creates .git/lost-found, never runs --lost-found or gc/prune.
    expect(fs.existsSync(path.join(dir, ".git", "lost-found"))).toBe(false);
    const fsckRecord = records.find((entry) => entry.label === FSCK_LOST_COMMITS_LABEL);
    expect(fsckRecord?.args).toEqual(FSCK_UNREACHABLE_ARGS);
    expect(fsckRecord?.args).not.toContain("--lost-found");
    expect(records.some((entry) => entry.label === LOST_COMMITS_DETAILS_LABEL)).toBe(true);
  });

  it("reads the date the setting names", async () => {
    const dir = repo();
    const lost = cp
      .execFileSync("git", ["commit-tree", "HEAD^{tree}", "-m", "lost"], {
        cwd: dir,
        encoding: "utf8",
        env: {
          ...process.env,
          GIT_AUTHOR_DATE: "1700000000 +0000",
          GIT_COMMITTER_DATE: "1700009999 +0000"
        }
      })
      .trim();
    const read = async (dateType: DateType) =>
      (await loadLostCommits({ repo: dir, gitPath: "git", dateType })).commits;

    expect(await read("Author Date")).toEqual([
      expect.objectContaining({ hash: lost, parentHashes: [], author: "T", date: 1_700_000_000 })
    ]);
    expect((await read("Commit Date"))[0].date).toBe(1_700_009_999);
  });

  it("returns an empty list on a repository with no unreachable commits", async () => {
    const dir = repo();
    const records: GitCommandRecord[] = [];
    const result = await loadLostCommits({
      repo: dir,
      gitPath: "git",
      dateType: "Commit Date",
      record: (entry) => records.push(entry)
    });

    expect(result).toEqual({
      commits: [],
      canceled: false,
      timedOut: false,
      error: null
    });
    expect(records.map((entry) => entry.label)).toEqual([FSCK_LOST_COMMITS_LABEL]);
  });

  it("keeps hashes reported behind a non-zero fsck exit (reusing U1 tolerance)", async () => {
    const dir = repo();
    const headHash = revParse("HEAD", dir);
    const result = await loadLostCommits({
      repo: dir,
      gitPath: "git",
      dateType: "Commit Date",
      fsckRunner: async () => ({
        stdout: `unreachable commit ${headHash}\nunreachable tree ${"b".repeat(40)}\n`,
        stderr: "error: Could not read stale object\n",
        exitCode: 16
      })
    });

    expect(result.error).toBeNull();
    expect(result.canceled).toBe(false);
    expect(result.timedOut).toBe(false);
    expect(result.commits).toHaveLength(1);
    expect(result.commits[0]).toMatchObject({ hash: headHash, message: "init" });
  });

  it("surfaces only stderr when fsck fails with no usable commit hashes", async () => {
    const result = await loadLostCommits({
      repo: "/repo",
      gitPath: "git",
      dateType: "Commit Date",
      fsckRunner: async () => ({
        stdout: `unreachable blob ${"a".repeat(40)}\n`,
        stderr: "fatal: not a git repository\n",
        exitCode: 128
      })
    });

    expect(result.commits).toEqual([]);
    expect(result.canceled).toBe(false);
    expect(result.timedOut).toBe(false);
    expect(result.error?.message).toBe("fatal: not a git repository");
    expect(result.error?.message).not.toContain("unreachable blob");
  });

  it("reports a missing Git binary path without spawning", async () => {
    const result = await loadLostCommits({ repo: "/repo", gitPath: "", dateType: "Commit Date" });
    expect(result.commits).toEqual([]);
    expect(result.canceled).toBe(false);
    expect(result.timedOut).toBe(false);
    expect(result.error?.message).toContain("Git binary path");
  });

  it("cancels immediately when the AbortSignal is already aborted", async () => {
    const controller = new AbortController();
    controller.abort();
    let ran = false;
    const result = await loadLostCommits({
      repo: "/repo",
      gitPath: "git",
      dateType: "Commit Date",
      signal: controller.signal,
      fsckRunner: async () => {
        ran = true;
        return { stdout: "", stderr: "", exitCode: 0 };
      }
    });

    expect(ran).toBe(false);
    expect(result).toEqual({
      commits: [],
      canceled: true,
      timedOut: false,
      error: null
    });
  });

  it("cancels an in-flight scan when the AbortSignal fires", async () => {
    const controller = new AbortController();
    const pending = loadLostCommits({
      repo: "/repo",
      gitPath: "git",
      dateType: "Commit Date",
      signal: controller.signal,
      timeoutMs: 5_000,
      fsckRunner: () => new Promise(() => {})
    });
    controller.abort();
    const result = await pending;

    expect(result).toEqual({
      commits: [],
      canceled: true,
      timedOut: false,
      error: null
    });
  });

  it("times out a slow scan and reports timedOut", async () => {
    const result = await loadLostCommits({
      repo: "/repo",
      gitPath: "git",
      dateType: "Commit Date",
      timeoutMs: 30,
      fsckRunner: () => new Promise(() => {})
    });

    expect(result.commits).toEqual([]);
    expect(result.canceled).toBe(false);
    expect(result.timedOut).toBe(true);
    expect(result.error?.message).toContain("timed out");
  });

  it("cancels and times out a real child process via runBoundedGitProcess", async () => {
    const controller = new AbortController();
    const cancelRun = runBoundedGitProcess({
      binary: process.execPath,
      args: ["-e", "setTimeout(() => {}, 30000)"],
      timeoutMs: 10_000,
      signal: controller.signal
    });
    setTimeout(() => controller.abort(), 30);
    const canceled = await cancelRun;
    expect(canceled.stopReason).toBe("canceled");

    const timedOut = await runBoundedGitProcess({
      binary: process.execPath,
      args: ["-e", "setTimeout(() => {}, 30000)"],
      timeoutMs: 40
    });
    expect(timedOut.stopReason).toBe("timedOut");
  });

  it("layers env overrides over process.env in runBoundedGitProcess without altering callers without env", async () => {
    const savedLcAll = process.env.LC_ALL;
    const savedMarker = process.env.GGL_LOST_ENV_MARKER;
    process.env.LC_ALL = "de_DE.UTF-8";
    process.env.GGL_LOST_ENV_MARKER = "kept";
    const script =
      "process.stdout.write(JSON.stringify({ lcAll: process.env.LC_ALL ?? null, marker: process.env.GGL_LOST_ENV_MARKER ?? null }))";
    try {
      const overridden = await runBoundedGitProcess({
        binary: process.execPath,
        args: ["-e", script],
        env: { LC_ALL: "C" },
        timeoutMs: 10_000
      });
      expect(overridden.exitCode).toBe(0);
      expect(JSON.parse(overridden.stdout)).toEqual({ lcAll: "C", marker: "kept" });

      const inherited = await runBoundedGitProcess({
        binary: process.execPath,
        args: ["-e", script],
        timeoutMs: 10_000
      });
      expect(inherited.exitCode).toBe(0);
      expect(JSON.parse(inherited.stdout)).toEqual({ lcAll: "de_DE.UTF-8", marker: "kept" });
    } finally {
      if (savedLcAll === undefined) delete process.env.LC_ALL;
      else process.env.LC_ALL = savedLcAll;
      if (savedMarker === undefined) delete process.env.GGL_LOST_ENV_MARKER;
      else process.env.GGL_LOST_ENV_MARKER = savedMarker;
    }
  });

  it("runs fsck with LC_ALL=C and keeps the details log call on the inherited environment", async () => {
    const dir = repo();
    fs.writeFileSync(path.join(dir, "lost.txt"), "lost");
    git(["add", "."], dir);
    git(["commit", "-m", "lost work"], dir);
    const lostHash = revParse("HEAD", dir);
    git(["reset", "--hard", "HEAD~1"], dir);
    git(["reflog", "expire", "--expire=now", "--all"], dir);

    const savedLcAll = process.env.LC_ALL;
    const savedLanguage = process.env.LANGUAGE;
    process.env.LC_ALL = "de_DE.UTF-8";
    process.env.LANGUAGE = "de";
    try {
      const result = await loadLostCommits({ repo: dir, gitPath: "git", dateType: "Commit Date" });
      expect(result.error).toBeNull();
      expect(result.commits.map((commit) => commit.hash)).toContain(lostHash);

      const fsckCall = spawnCalls.find((call) => call.args.includes("fsck"));
      expect(fsckCall?.env?.LC_ALL).toBe("C");

      const detailsCall = spawnCalls.find((call) => call.args.includes("log"));
      expect(detailsCall).toBeDefined();
      expect(detailsCall?.env).toBeUndefined();
    } finally {
      if (savedLcAll === undefined) delete process.env.LC_ALL;
      else process.env.LC_ALL = savedLcAll;
      if (savedLanguage === undefined) delete process.env.LANGUAGE;
      else process.env.LANGUAGE = savedLanguage;
    }
  });
});
