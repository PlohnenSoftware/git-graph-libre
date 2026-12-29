// SPDX-License-Identifier: AGPL-3.0-or-later

import * as cp from "node:child_process";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { pathToFileURL } from "node:url";

import { type SimpleGit, simpleGit } from "simple-git";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

import { hardenedArgs, hardenedEnvironment } from "@/agent/git";
import {
  DEFAULT_PREDICTION_PROBE_LIMIT,
  type HardenedPredictionGit,
  parseGitVersion,
  parseMergeTreeOutput,
  predictRebaseConflicts,
  supportsMergeTreeMergeBase
} from "@/backend/queries/rebasePrediction";
import { type GitCommandRecord, runGitWithTimeout } from "@/backend/utils/gitRunner";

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
  const dir = tempDir("ggl-rebase-predict-");
  run(["init", "-q", "-b", "main"], dir);
  run(["config", "commit.gpgsign", "false"], dir);
  return dir;
}

function writeFile(dir: string, relPath: string, content: string): void {
  const fullPath = path.join(dir, relPath);
  fs.mkdirSync(path.dirname(fullPath), { recursive: true });
  fs.writeFileSync(fullPath, content);
}

function commitAll(dir: string, subject: string): string {
  run(["add", "-A"], dir);
  run(["commit", "-q", "-m", subject], dir);
  return run(["rev-parse", "HEAD"], dir).trim();
}

function reader(dir: string) {
  return simpleGit(dir);
}

beforeAll(() => {
  const home = tempDir("ggl-rebase-predict-home-");
  const globalConfig = path.join(home, "gitconfig");
  fs.writeFileSync(globalConfig, "");
  Object.assign(isolatedEnv, {
    GIT_CONFIG_GLOBAL: globalConfig,
    GIT_CONFIG_NOSYSTEM: "1",
    GIT_AUTHOR_NAME: "Author",
    GIT_AUTHOR_EMAIL: "author@example.test",
    GIT_COMMITTER_NAME: "Committer",
    GIT_COMMITTER_EMAIL: "committer@example.test",
    GIT_EDITOR: "true"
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

describe("parseGitVersion and supportsMergeTreeMergeBase", () => {
  it.each([
    ["git version 2.45.0\n", { major: 2, minor: 45 }, true],
    ["git version 2.44.2\n", { major: 2, minor: 44 }, false],
    ["git version 2.40.0\n", { major: 2, minor: 40 }, false],
    ["git version 2.56.1\n", { major: 2, minor: 56 }, true],
    ["git version 2.47.1.windows.1\n", { major: 2, minor: 47 }, true],
    ["git version 2.39.3 (Apple Git-146)\n", { major: 2, minor: 39 }, false],
    ["git version 1.9.5\n", { major: 1, minor: 9 }, false],
    ["git version 3.0.0\n", { major: 3, minor: 0 }, true],
    ["not a version", null, false]
  ])("%j -> version=%j supported=%s", (stdout, version, supported) => {
    const parsed = parseGitVersion(stdout);
    expect(parsed).toEqual(version);
    expect(supportsMergeTreeMergeBase(parsed)).toBe(supported);
  });
});

describe("parseMergeTreeOutput", () => {
  const TREE_OID = "45467068ddd9d483529461ab92256bb10f180d3b";

  it("parses a clean exit-0 tree OID", () => {
    expect(parseMergeTreeOutput(`${TREE_OID}\0`, 0)).toEqual({
      treeOid: TREE_OID,
      conflictFiles: []
    });
  });

  it("parses NUL-delimited conflicted files without reading message sections", () => {
    const stdout = [
      TREE_OID,
      "a.txt",
      "dir with space/日本語 café.txt",
      "a.txt",
      "",
      "1",
      "a.txt",
      "CONFLICT (contents)",
      "CONFLICT (content): Merge conflict in a.txt\n"
    ].join("\0");
    expect(parseMergeTreeOutput(stdout, 1)).toEqual({
      treeOid: TREE_OID,
      conflictFiles: ["a.txt", "dir with space/日本語 café.txt"]
    });
  });

  it("returns null on malformed output without a tree OID", () => {
    expect(parseMergeTreeOutput("not-an-oid\0", 0)).toBeNull();
  });
});

describe("predictRebaseConflicts (real Git)", () => {
  it("reports clean for a reorder with no conflict", async () => {
    const repo = initRepo();
    writeFile(repo, "a.txt", "a0\n");
    writeFile(repo, "b.txt", "b0\n");
    const base = commitAll(repo, "base");

    writeFile(repo, "a.txt", "a1\n");
    const c1 = commitAll(repo, "edit a");

    writeFile(repo, "b.txt", "b1\n");
    const c2 = commitAll(repo, "edit b");

    const records: GitCommandRecord[] = [];
    const result = await predictRebaseConflicts(reader(repo), {
      repo,
      base,
      entries: [
        { action: "pick", hash: c2 },
        { action: "pick", hash: c1 }
      ],
      binary: "git",
      recordGitCommand: (record) => records.push(record)
    });

    expect(result).toEqual({
      status: "clean",
      conflictHash: null,
      conflictFiles: [],
      probedCount: 2,
      totalSteps: 2,
      probeLimit: DEFAULT_PREDICTION_PROBE_LIMIT,
      error: null
    });
    expect(records.filter((r) => r.label === "rebasePrediction.mergeTree")).toHaveLength(2);
  });

  it("reports the first conflicting commit and file for a conflicting reorder", async () => {
    const repo = initRepo();
    writeFile(repo, "shared.txt", "line0\n");
    const base = commitAll(repo, "base");

    writeFile(repo, "shared.txt", "line1\n");
    const c1 = commitAll(repo, "c1");

    writeFile(repo, "shared.txt", "line2\n");
    const c2 = commitAll(repo, "c2");

    const result = await predictRebaseConflicts(reader(repo), {
      repo,
      base,
      entries: [
        { action: "pick", hash: c2 },
        { action: "pick", hash: c1 }
      ],
      binary: "git"
    });

    expect(result).toEqual({
      status: "conflict",
      conflictHash: c2,
      conflictFiles: ["shared.txt"],
      probedCount: 1,
      totalSteps: 2,
      probeLimit: DEFAULT_PREDICTION_PROBE_LIMIT,
      error: null
    });
  });

  it("detects a drop that causes a later commit to conflict", async () => {
    const repo = initRepo();
    writeFile(repo, "shared.txt", "v0\n");
    const base = commitAll(repo, "base");

    writeFile(repo, "shared.txt", "v1\n");
    const c1 = commitAll(repo, "c1");

    writeFile(repo, "shared.txt", "v2\n");
    const c2 = commitAll(repo, "c2");

    const result = await predictRebaseConflicts(reader(repo), {
      repo,
      base,
      entries: [
        { action: "drop", hash: c1 },
        { action: "pick", hash: c2 }
      ],
      binary: "git"
    });

    expect(result).toEqual({
      status: "conflict",
      conflictHash: c2,
      conflictFiles: ["shared.txt"],
      probedCount: 1,
      totalSteps: 1,
      probeLimit: DEFAULT_PREDICTION_PROBE_LIMIT,
      error: null
    });
  });

  it("detects a squash that conflicts against the accumulated tree", async () => {
    const repo = initRepo();
    writeFile(repo, "shared.txt", "v0\n");
    writeFile(repo, "other.txt", "o0\n");
    const base = commitAll(repo, "base");

    writeFile(repo, "shared.txt", "v1\n");
    const c1 = commitAll(repo, "c1");

    writeFile(repo, "other.txt", "o1\n");
    const c2 = commitAll(repo, "c2");

    writeFile(repo, "shared.txt", "v2\n");
    const c3 = commitAll(repo, "c3");

    const result = await predictRebaseConflicts(reader(repo), {
      repo,
      base,
      entries: [
        { action: "drop", hash: c1 },
        { action: "pick", hash: c2 },
        { action: "squash", hash: c3 }
      ],
      binary: "git"
    });

    expect(result).toEqual({
      status: "conflict",
      conflictHash: c3,
      conflictFiles: ["shared.txt"],
      probedCount: 2,
      totalSteps: 2,
      probeLimit: DEFAULT_PREDICTION_PROBE_LIMIT,
      error: null
    });
  });

  it("reports non-ASCII conflicted paths verbatim without quoting", async () => {
    const repo = initRepo();
    const nonAsciiPath = "dir with space/日本語 café.txt";
    writeFile(repo, nonAsciiPath, "base\n");
    const base = commitAll(repo, "base");

    writeFile(repo, nonAsciiPath, "step1\n");
    const c1 = commitAll(repo, "c1");

    writeFile(repo, nonAsciiPath, "step2\n");
    const c2 = commitAll(repo, "c2");

    const result = await predictRebaseConflicts(reader(repo), {
      repo,
      base,
      entries: [
        { action: "drop", hash: c1 },
        { action: "pick", hash: c2 }
      ],
      binary: "git"
    });

    expect(result.status).toBe("conflict");
    expect(result.conflictHash).toBe(c2);
    expect(result.conflictFiles).toEqual([nonAsciiPath]);
  });

  it("chains tree OIDs cleanly through a fixup chain and catches breaks in it", async () => {
    const repo = initRepo();
    writeFile(repo, "init.txt", "init\n");
    const base = commitAll(repo, "base");

    writeFile(repo, "chain.txt", "one\n");
    const c1 = commitAll(repo, "add chain");

    writeFile(repo, "chain.txt", "one\ntwo\n");
    const c2 = commitAll(repo, "fixup 1");

    writeFile(repo, "chain.txt", "one\ntwo\nthree\n");
    const c3 = commitAll(repo, "fixup 2");

    const cleanResult = await predictRebaseConflicts(reader(repo), {
      repo,
      base,
      entries: [
        { action: "pick", hash: c1 },
        { action: "fixup", hash: c2 },
        { action: "fixup", hash: c3 }
      ],
      binary: "git"
    });

    expect(cleanResult.status).toBe("clean");
    expect(cleanResult.probedCount).toBe(3);
    expect(cleanResult.totalSteps).toBe(3);

    const brokenResult = await predictRebaseConflicts(reader(repo), {
      repo,
      base,
      entries: [
        { action: "pick", hash: c1 },
        { action: "drop", hash: c2 },
        { action: "fixup", hash: c3 }
      ],
      binary: "git"
    });

    expect(brokenResult.status).toBe("conflict");
    expect(brokenResult.conflictHash).toBe(c3);
    expect(brokenResult.conflictFiles).toEqual(["chain.txt"]);
  });

  it("caps probes at probeLimit and reports capped when no conflict occurs before the limit", async () => {
    const repo = initRepo();
    writeFile(repo, "base.txt", "base\n");
    const base = commitAll(repo, "base");

    const commits: string[] = [];
    for (let i = 1; i <= 5; i++) {
      writeFile(repo, `file-${i}.txt`, `content ${i}\n`);
      commits.push(commitAll(repo, `commit ${i}`));
    }

    const records: GitCommandRecord[] = [];
    const result = await predictRebaseConflicts(reader(repo), {
      repo,
      base,
      entries: commits.map((hash) => ({ action: "pick" as const, hash })),
      binary: "git",
      probeLimit: 3,
      recordGitCommand: (record) => records.push(record)
    });

    expect(result).toEqual({
      status: "capped",
      conflictHash: null,
      conflictFiles: [],
      probedCount: 3,
      totalSteps: 5,
      probeLimit: 3,
      error: null
    });
    expect(records.filter((r) => r.label === "rebasePrediction.mergeTree")).toHaveLength(3);
  });

  it("returns unavailable when the injected capability check reports Git older than 2.45", async () => {
    const repo = initRepo();
    writeFile(repo, "a.txt", "a0\n");
    const base = commitAll(repo, "base");
    writeFile(repo, "a.txt", "a1\n");
    const c1 = commitAll(repo, "c1");

    const records: GitCommandRecord[] = [];
    const result = await predictRebaseConflicts(reader(repo), {
      repo,
      base,
      entries: [{ action: "pick", hash: c1 }],
      binary: "git",
      checkMergeTreeSupport: () => Promise.resolve(false),
      recordGitCommand: (record) => records.push(record)
    });

    expect(result).toEqual({
      status: "unavailable",
      conflictHash: null,
      conflictFiles: [],
      probedCount: 0,
      totalSteps: 1,
      probeLimit: DEFAULT_PREDICTION_PROBE_LIMIT,
      error: null
    });
    expect(records).toHaveLength(0);
  });

  it.each([
    ["2.44.0", "unavailable"],
    ["2.45.0", "clean"]
  ])("with Git %s the default check answers %s", async (version, status) => {
    const hash = "a".repeat(40);
    const calls: string[] = [];
    const git = {
      raw: (args: string[]) => {
        calls.push(args[0]);
        return Promise.resolve(`git version ${version}\n`);
      }
    } as unknown as SimpleGit;

    const result = await predictRebaseConflicts(git, {
      repo: os.tmpdir(),
      base: null,
      entries: [{ action: "drop", hash }],
      binary: "git"
    });

    expect(result.status).toBe(status);
    expect(calls).toEqual(["--version"]);
  });

  it("handles --root rebases (base === null) and all-dropped todos", async () => {
    const repo = initRepo();
    writeFile(repo, "root.txt", "root\n");
    const c1 = commitAll(repo, "root");
    writeFile(repo, "next.txt", "next\n");
    const c2 = commitAll(repo, "next");

    const rootResult = await predictRebaseConflicts(reader(repo), {
      repo,
      base: null,
      entries: [
        { action: "pick", hash: c1 },
        { action: "reword", hash: c2 }
      ],
      binary: "git"
    });
    expect(rootResult.status).toBe("clean");
    expect(rootResult.probedCount).toBe(2);

    const allDropped = await predictRebaseConflicts(reader(repo), {
      repo,
      base: null,
      entries: [
        { action: "drop", hash: c1 },
        { action: "drop", hash: c2 }
      ],
      binary: "git"
    });
    expect(allDropped.status).toBe("clean");
    expect(allDropped.probedCount).toBe(0);
    expect(allDropped.totalSteps).toBe(0);
  });

  /** The Git that a proposed plan is predicted with. */
  function hardened(repo: string, timeoutMs = 60_000): HardenedPredictionGit {
    return (args, label, extraEnv = {}) =>
      runGitWithTimeout({
        label,
        args: hardenedArgs(args),
        repo,
        binary: "git",
        timeoutMs,
        extraEnv: { ...hardenedEnvironment(), ...extraEnv }
      });
  }

  const objectsOf = (repo: string) =>
    fs
      .readdirSync(path.join(repo, ".git", "objects"), { recursive: true })
      .map(String)
      .filter((name) => !name.startsWith("info"))
      .sort();

  /** Two commits that change one file far apart, in reverse order: a real content merge. */
  function reorder(repo: string) {
    const lines = Array.from({ length: 12 }, (_value, index) => `l${index}`);
    const put = (index: number, text: string) => {
      lines[index] = text;
      writeFile(repo, "x.txt", `${lines.join("\n")}\n`);
      return commitAll(repo, text);
    };
    const base = put(0, "zero");
    const [first, second] = [put(5, "five"), put(10, "ten")];
    const entries = [second, first].map((hash) => ({ action: "pick" as const, hash }));
    return { base, entries };
  }

  /** A clone without file contents, whose remote notes in `flag` that it was asked for some. */
  function partialClone(remote: (flag: string) => [string, string][]) {
    const from = initRepo();
    const plan = reorder(from);
    run(["config", "uploadpack.allowFilter", "true"], from);
    run(["config", "uploadpack.allowAnySHA1InWant", "true"], from);
    const repo = path.join(tempDir("ggl-rebase-predict-clone-"), "clone");
    run(["clone", "-q", "--filter=blob:none", pathToFileURL(from).href, repo], from);
    const flag = path.join(repo, ".git", "fetched").replaceAll("\\", "/");
    for (const [name, value] of remote(flag)) run(["config", name, value], repo);
    const fetches = () =>
      fs.existsSync(flag) ? fs.readFileSync(flag, "utf8").split("\n").length : 0;
    return { repo, fetches, ...plan };
  }

  it("runs no configured merge driver and writes no object for a proposed plan", async () => {
    const repo = initRepo();
    const input = { repo, binary: "git", hardenedGit: hardened(repo), ...reorder(repo) };
    const before = objectsOf(repo);
    expect((await predictRebaseConflicts(reader(repo), input)).status).toBe("clean");
    expect(objectsOf(repo)).toEqual(before);

    const flag = path.join(repo, ".git", "driver-ran").replaceAll("\\", "/");
    fs.writeFileSync(path.join(repo, ".git", "info", "attributes"), "x.txt merge=mine\n");
    run(["config", "merge.mine.driver", `echo ran >> '${flag}'; git merge-file %A %O %B`], repo);
    const result = await predictRebaseConflicts(reader(repo), input);
    expect(result).toMatchObject({ status: "unavailable", reason: "mergeDriver" });
    expect(fs.existsSync(flag)).toBe(false);
    expect(objectsOf(repo)).toEqual(before);
  });

  it("predicts the person's own plan where a merge driver is configured", async () => {
    const repo = initRepo();
    const input = { repo, binary: "git", ...reorder(repo) };
    run(["config", "merge.unused.driver", "false"], repo);
    expect((await predictRebaseConflicts(reader(repo), input)).status).toBe("clean");
  });

  it("runs a used merge driver for the person's own plan, as the rebase would", async () => {
    const repo = initRepo();
    const input = { repo, binary: "git", ...reorder(repo) };
    const flag = path.join(repo, ".git", "driver-ran").replaceAll("\\", "/");
    fs.writeFileSync(path.join(repo, ".git", "info", "attributes"), "x.txt merge=mine\n");
    // The driver refuses, as one that cannot merge these files: a conflict.
    run(["config", "merge.mine.driver", `echo ran >> '${flag}'; false`], repo);
    const result = await predictRebaseConflicts(reader(repo), input);
    expect(result.status).toBe("conflict");
    expect(result.conflictFiles).toEqual(["x.txt"]);
    expect(fs.existsSync(flag)).toBe(true);
  });

  it("starts no fetch in a partial clone for a proposed plan", async () => {
    const { repo, fetches, base, entries } = partialClone((flag) => [
      ["core.sshCommand", `echo ran >> '${flag}'; false`],
      ["remote.origin.url", "ssh://example.invalid/x.git"]
    ]);
    const input = { repo, base, entries, binary: "git" };
    const result = await predictRebaseConflicts(reader(repo), {
      ...input,
      hardenedGit: hardened(repo)
    });
    expect(result.status).toBe("error");
    expect(fetches()).toBe(0);
    // The person's own plan does ask the remote, so the test would notice.
    await predictRebaseConflicts(reader(repo), input);
    expect(fetches()).toBeGreaterThan(0);
  });

  it("fetches what a partial clone lacks only once for the person's own plans", async () => {
    const { repo, fetches, base, entries } = partialClone((flag) => [
      ["remote.origin.uploadpack", `echo ran >> '${flag}'; git-upload-pack`]
    ]);
    const input = { repo, base, entries, binary: "git" };
    expect((await predictRebaseConflicts(reader(repo), input)).status).toBe("clean");
    const after = fetches();
    expect(after).toBeGreaterThan(0);
    expect((await predictRebaseConflicts(reader(repo), input)).status).toBe("clean");
    expect(fetches()).toBe(after);
  });

  it("gives up on a trial merge of a proposed plan at its time limit, and leaves nothing", async () => {
    const repo = initRepo();
    const input = { repo, binary: "git", ...reorder(repo) };
    const temporary = tempDir("ggl-rebase-predict-tmp-");
    vi.stubEnv("TMPDIR", temporary);
    vi.stubEnv("TEMP", temporary);
    const hardenedGit: HardenedPredictionGit = (args, ...rest) =>
      hardened(repo, args.includes("merge-tree") ? 1 : undefined)(args, ...rest);
    const result = await predictRebaseConflicts(reader(repo), { ...input, hardenedGit });
    vi.unstubAllEnvs();
    expect(result.status).toBe("error");
    expect(result.error?.message).toContain("timed out after 1 ms");
    expect(fs.readdirSync(temporary)).toEqual([]);
  });

  it("rejects unsafe base revisions and invalid hashes without invoking merge-tree", async () => {
    const repo = initRepo();
    writeFile(repo, "a.txt", "a\n");
    const c1 = commitAll(repo, "c1");

    const badBase = await predictRebaseConflicts(reader(repo), {
      repo,
      base: "--exec=bad",
      entries: [{ action: "pick", hash: c1 }],
      binary: "git"
    });
    expect(badBase.status).toBe("error");
    expect(badBase.error?.message).toContain("dash");

    const badHash = await predictRebaseConflicts(reader(repo), {
      repo,
      base: c1,
      entries: [{ action: "pick", hash: "--bad" }],
      binary: "git"
    });
    expect(badHash.status).toBe("error");
    expect(badHash.error?.message).toContain("Invalid commit hash");
  });
});
