// SPDX-License-Identifier: AGPL-3.0-or-later

import * as cp from "node:child_process";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import type { GitCommandRecord } from "@/backend/utils/gitRunner";
import {
  MAX_TIMELINE_DEPTH,
  normalizeComparablePath,
  parseTimelineHistoryRecords,
  readTimelineFileHistory,
  resolveTimelineFileTarget
} from "@/extension/timeline/fileHistorySource";

const tempDirs: string[] = [];
const savedEnv: Record<string, string | undefined> = {};
const isolatedEnv: Record<string, string> = {};

function tempDir(prefix: string): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

function run(args: string[], cwd: string, env: Record<string, string> = {}): string {
  return cp.execFileSync("git", args, {
    cwd,
    encoding: "utf8",
    stdio: ["ignore", "pipe", "pipe"],
    env: { ...process.env, ...isolatedEnv, ...env }
  });
}

function initRepo(): string {
  const dir = tempDir("ggl-timeline-src-");
  run(["init", "-q", "-b", "main"], dir);
  run(["config", "commit.gpgsign", "false"], dir);
  return dir;
}

function writeFile(dir: string, relPath: string, content: string): void {
  const full = path.join(dir, ...relPath.split("/"));
  fs.mkdirSync(path.dirname(full), { recursive: true });
  fs.writeFileSync(full, content);
}

function commitAll(dir: string, message: string, isoDate: string): string {
  run(["add", "-A"], dir);
  run(["commit", "-q", "-m", message], dir, {
    GIT_AUTHOR_DATE: isoDate,
    GIT_COMMITTER_DATE: isoDate
  });
  return run(["rev-parse", "HEAD"], dir).trim();
}

beforeAll(() => {
  const home = tempDir("ggl-timeline-src-home-");
  const globalConfig = path.join(home, "gitconfig");
  fs.writeFileSync(globalConfig, "");
  Object.assign(isolatedEnv, {
    GIT_CONFIG_GLOBAL: globalConfig,
    GIT_CONFIG_NOSYSTEM: "1",
    GIT_AUTHOR_NAME: "Author",
    GIT_AUTHOR_EMAIL: "author@example.test",
    GIT_COMMITTER_NAME: "Committer",
    GIT_COMMITTER_EMAIL: "committer@example.test"
  });
  for (const key of ["GIT_CONFIG_GLOBAL", "GIT_CONFIG_NOSYSTEM"]) {
    savedEnv[key] = process.env[key];
    process.env[key] = isolatedEnv[key];
  }
});

afterAll(() => {
  for (const [key, value] of Object.entries(savedEnv)) {
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
  for (const dir of tempDirs) fs.rmSync(dir, { recursive: true, force: true });
});

describe("timeline path helpers", () => {
  it("normalizes slashes, trailing separators, and Windows drive-letter case", () => {
    expect(normalizeComparablePath("C:\\Users\\Dev\\Repo\\")).toBe("c:/Users/Dev/Repo");
    expect(normalizeComparablePath("c:/Users/Dev/Repo///")).toBe("c:/Users/Dev/Repo");
    expect(normalizeComparablePath("/workspace/repo/")).toBe("/workspace/repo");
    expect(normalizeComparablePath("/")).toBe("/");
  });
});

describe("resolveTimelineFileTarget", () => {
  it("resolves files at repo root and in subdirectories, preserving known repo spelling", async () => {
    const repo = initRepo();
    writeFile(repo, "root.txt", "root\n");
    writeFile(repo, "sub/Nested/App.ts", "nested\n");

    const realRoot = fs.realpathSync(repo).replaceAll("\\", "/");
    // Simulate a known repo stored with an alternate drive-letter case.
    const alternateSpelling = /^[A-Za-z]:/.test(realRoot)
      ? (realRoot[0] === realRoot[0]?.toUpperCase()
          ? realRoot[0].toLowerCase()
          : realRoot[0]?.toUpperCase()) + realRoot.slice(1)
      : realRoot;

    const rootTarget = await resolveTimelineFileTarget(path.join(repo, "root.txt"), {
      gitPath: "git",
      knownRepos: { [alternateSpelling]: {} }
    });
    expect(rootTarget).toEqual({ repo: alternateSpelling, filePath: "root.txt" });

    const nestedTarget = await resolveTimelineFileTarget(
      path.join(repo, "sub", "Nested", "App.ts"),
      {
        gitPath: "git",
        knownRepos: { [alternateSpelling]: {} }
      }
    );
    expect(nestedTarget).toEqual({ repo: alternateSpelling, filePath: "sub/Nested/App.ts" });
  });

  it("resolves a nested unknown repository, a linked worktree, and returns null outside Git", async () => {
    const outer = initRepo();
    writeFile(outer, "outer.txt", "outer\n");
    commitAll(outer, "outer", "2020-01-01T00:00:00Z");

    // Nested repository inside outer that is NOT in knownRepos.
    const inner = path.join(outer, "sub-repo");
    fs.mkdirSync(inner, { recursive: true });
    run(["init", "-q", "-b", "main"], inner);
    run(["config", "commit.gpgsign", "false"], inner);
    writeFile(inner, "pkg/file.ts", "inner\n");

    const outerKey = fs.realpathSync(outer).replaceAll("\\", "/");
    const nestedResult = await resolveTimelineFileTarget(path.join(inner, "pkg", "file.ts"), {
      gitPath: "git",
      knownRepos: { [outerKey]: {} }
    });
    expect(nestedResult).not.toBeNull();
    expect(normalizeComparablePath(nestedResult?.repo ?? "")).toBe(
      normalizeComparablePath(fs.realpathSync(inner))
    );
    expect(nestedResult?.filePath).toBe("pkg/file.ts");

    // Linked worktree (nested inside outer worktree, unknown to extension).
    const linked = path.join(outer, ".worktrees", "wt-branch");
    run(["worktree", "add", "-q", linked, "-b", "wt-branch"], outer);
    writeFile(linked, "dir/wt.txt", "wt\n");
    const wtResult = await resolveTimelineFileTarget(path.join(linked, "dir", "wt.txt"), {
      gitPath: "git",
      knownRepos: { [outerKey]: {} }
    });
    expect(wtResult).not.toBeNull();
    expect(normalizeComparablePath(wtResult?.repo ?? "")).toBe(
      normalizeComparablePath(fs.realpathSync(linked))
    );
    expect(wtResult?.filePath).toBe("dir/wt.txt");

    // Outside any repository and missing directory.
    const plain = tempDir("ggl-timeline-nonrepo-");
    writeFile(plain, "orphan.txt", "none\n");
    expect(
      await resolveTimelineFileTarget(path.join(plain, "orphan.txt"), {
        gitPath: "git",
        knownRepos: { [outerKey]: {} }
      })
    ).toBeNull();
    expect(
      await resolveTimelineFileTarget(path.join(plain, "missing-dir", "a.txt"), {
        gitPath: "git",
        knownRepos: { [outerKey]: {} }
      })
    ).toBeNull();
  });

  it("returns null without running Git when the abort signal is already aborted", async () => {
    const repo = initRepo();
    const controller = new AbortController();
    controller.abort();
    const records: GitCommandRecord[] = [];

    const result = await resolveTimelineFileTarget(path.join(repo, "a.txt"), {
      gitPath: "git",
      knownRepos: {},
      record: (r) => records.push(r),
      signal: controller.signal
    });

    expect(result).toBeNull();
    expect(records).toEqual([]);
  });
});

describe("parseTimelineHistoryRecords", () => {
  const US = "\u001f";
  const NUL = "\0";
  const header = (n: number, message: string) =>
    [
      n.toString(16).padStart(40, "0"),
      "",
      "Ann",
      "ann@example.test",
      String(1_700_000_000 + n),
      message
    ].join(US);

  it("gives a nameless merge the next newer commit's older side and a deletion no path", () => {
    const stdout =
      [
        header(5, "post edit"),
        "\nM",
        "final #name.txt",
        header(4, "rename"),
        "\nR090",
        "mid.txt",
        "final #name.txt",
        header(3, "merge without a name"),
        header(2, "edit mid"),
        "\nM",
        "mid.txt",
        header(1, "create mid"),
        "\nA",
        "mid.txt"
      ].join(NUL) + NUL;

    const parsed = parseTimelineHistoryRecords(stdout, "final #name.txt");
    expect(parsed.map((entry) => entry.historicalPath)).toEqual([
      "final #name.txt",
      "final #name.txt",
      "mid.txt",
      "mid.txt",
      "mid.txt"
    ]);

    const deleted =
      [
        header(3, "recreate"),
        "\nA",
        "gone.txt",
        header(2, "delete"),
        "\nD",
        "gone.txt",
        header(1, "create"),
        "\nA",
        "gone.txt"
      ].join(NUL) + NUL;
    expect(
      parseTimelineHistoryRecords(deleted, "gone.txt").map((entry) => entry.historicalPath)
    ).toEqual(["gone.txt", null, "gone.txt"]);
  });
});

describe("readTimelineFileHistory", () => {
  it("pages through renamed file history across skip=0, middle page, and end of history", async () => {
    const repo = initRepo();
    const baseBody = "line 1\nline 2\nline 3\nline 4\nline 5\n";

    writeFile(repo, "docs/old.txt", baseBody);
    const c1 = commitAll(repo, "c1 add old", "2020-01-01T00:00:00Z");

    writeFile(repo, "docs/old.txt", `${baseBody}line 6\n`);
    const c2 = commitAll(repo, "c2 edit old", "2020-01-02T00:00:00Z");

    run(["mv", "docs/old.txt", "docs/new.txt"], repo);
    const c3 = commitAll(repo, "c3 rename", "2020-01-03T00:00:00Z");

    writeFile(repo, "docs/new.txt", `${baseBody}line 6\nline 7\n`);
    const c4 = commitAll(repo, "c4 edit new", "2020-01-04T00:00:00Z");

    writeFile(repo, "docs/new.txt", `${baseBody}line 6\nline 7\nline 8\n`);
    const c5 = commitAll(repo, "c5 latest", "2020-01-05T00:00:00Z");

    const records: GitCommandRecord[] = [];
    const deps = { gitPath: () => "git", record: (r: GitCommandRecord) => records.push(r) };

    const page1 = await readTimelineFileHistory(
      { repo, filePath: "docs/new.txt", skip: 0, limit: 2, dateType: "Author Date" },
      deps
    );
    expect(page1.error).toBeNull();
    expect(page1.hasMore).toBe(true);
    expect(page1.commits.map((c) => c.hash)).toEqual([c5, c4]);
    expect(page1.commits.map((c) => c.historicalPath)).toEqual(["docs/new.txt", "docs/new.txt"]);
    // Every page uses the Timeline's own reader, never F3-07's loadFileHistory.
    expect(records.at(-1)?.label).toBe("timeline.fileHistory.log");
    expect(records.at(-1)?.args).toContain("--name-status");

    const page2 = await readTimelineFileHistory(
      { repo, filePath: "docs/new.txt", skip: 2, limit: 2, dateType: "Author Date" },
      deps
    );
    expect(page2.error).toBeNull();
    expect(page2.hasMore).toBe(true);
    expect(page2.commits.map((c) => c.hash)).toEqual([c3, c2]);
    expect(page2.commits.map((c) => c.historicalPath)).toEqual(["docs/new.txt", "docs/old.txt"]);
    expect(records.at(-1)?.label).toBe("timeline.fileHistory.log");
    expect(records.at(-1)?.args).toContain("--follow");
    expect(records.at(-1)?.args).toContain("--name-status");
    expect(records.at(-1)?.args).toContain("--max-count=5");

    const page3 = await readTimelineFileHistory(
      { repo, filePath: "docs/new.txt", skip: 4, limit: 2, dateType: "Author Date" },
      deps
    );
    expect(page3.error).toBeNull();
    expect(page3.hasMore).toBe(false);
    expect(page3.commits.map((c) => c.hash)).toEqual([c1]);
    expect(page3.commits.map((c) => c.historicalPath)).toEqual(["docs/old.txt"]);

    // Reading past the end returns an empty page with hasMore=false and no error.
    const pastEnd = await readTimelineFileHistory(
      { repo, filePath: "docs/new.txt", skip: 5, limit: 2, dateType: "Author Date" },
      deps
    );
    expect(pastEnd).toEqual({
      commits: [],
      hasMore: false,
      filePath: "docs/new.txt",
      error: null
    });
  });

  it("rejects invalid paths, skip offsets, and limits without spawning Git", async () => {
    const repo = initRepo();
    const records: GitCommandRecord[] = [];
    const deps = { gitPath: () => "git", record: (r: GitCommandRecord) => records.push(r) };

    const badPath = await readTimelineFileHistory(
      { repo, filePath: "-flag.txt", skip: 0, limit: 10, dateType: "Author Date" },
      deps
    );
    expect(badPath.error).not.toBeNull();

    const badSkip = await readTimelineFileHistory(
      { repo, filePath: "a.txt", skip: -1, limit: 10, dateType: "Author Date" },
      deps
    );
    expect(badSkip.error).not.toBeNull();

    const badLimit = await readTimelineFileHistory(
      { repo, filePath: "a.txt", skip: 0, limit: 0, dateType: "Author Date" },
      deps
    );
    expect(badLimit.error).not.toBeNull();

    expect(records).toEqual([]);
  });

  it("returns a typed error instead of throwing when the repository folder is missing", async () => {
    const missingRepo = path.join(tempDir("ggl-timeline-missing-"), "gone");
    const result = await readTimelineFileHistory(
      { repo: missingRepo, filePath: "a.txt", skip: 0, limit: 10, dateType: "Author Date" },
      { gitPath: () => "git" }
    );
    expect(result.error).not.toBeNull();
    expect(result.commits).toEqual([]);
  });

  it("pages beyond MAX_FILE_HISTORY_LIMIT and stops at MAX_TIMELINE_DEPTH", async () => {
    const US = "\u001f";
    const NUL = "\0";
    const rawLines = Array.from({ length: 203 }, (_, index) => {
      const hash = index.toString(16).padStart(40, "0");
      return [hash, "", "Ann", "ann@example.test", String(1_700_000_000 - index), `c${index}`].join(
        US
      );
    });
    const stdout = `${rawLines.join(NUL)}${NUL}`;
    let seenArgs: string[] = [];
    const fakeGit = {
      raw: async (args: string[]) => {
        seenArgs = args;
        return stdout;
      }
    } as unknown as import("simple-git").SimpleGit;

    const deepPage = await readTimelineFileHistory(
      { repo: "/fake/repo", filePath: "src/app.ts", skip: 200, limit: 2, dateType: "Commit Date" },
      { gitPath: () => "git", createGit: () => fakeGit }
    );
    expect(deepPage.error).toBeNull();
    expect(deepPage.hasMore).toBe(true);
    expect(deepPage.commits.map((c) => c.message)).toEqual(["c200", "c201"]);
    expect(seenArgs).toContain("--max-count=203");
    expect(seenArgs.some((arg) => arg.includes("%ct"))).toBe(true);

    const capped = await readTimelineFileHistory(
      {
        repo: "/fake/repo",
        filePath: "src/app.ts",
        skip: MAX_TIMELINE_DEPTH,
        limit: 10,
        dateType: "Author Date"
      },
      { gitPath: () => "git", createGit: () => fakeGit }
    );
    expect(capped).toEqual({
      commits: [],
      hasMore: false,
      filePath: "src/app.ts",
      error: null
    });
  });
});
