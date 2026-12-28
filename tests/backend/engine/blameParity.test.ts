// SPDX-License-Identifier: AGPL-3.0-or-later

import * as cp from "node:child_process";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { simpleGit } from "simple-git";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { loadEngineAddon } from "@/backend/engine/addon";
import {
  type BlameAddon,
  type BlameDeps,
  parseEngineBlameResult,
  readBlame
} from "@/backend/engine/blame";
import { loadBlame, MAX_BLAME_FILE_BYTES, MAX_BLAME_LINES } from "@/backend/queries/blame";
import type { GitBlameRequest, GitBlameResult } from "@/backend/types";
import { setOperationLog } from "@/backend/utils/operationLog";

/**
 * `readBlame` (slice F4-09): the engine (`ggl-blame`) serves plain revision
 * blame only on `auto`, for a verified repository, when the addon carries
 * `loadBlame` and returns a valid payload. Everything else — working-tree
 * blame, unsaved buffers, `-w`/`-M`/`-C`/ignore-revs, and every engine
 * decline (shallow clones, replace refs, `blame.ignoreRevsFile`, symlinks,
 * textconv drivers, missing older paths) — falls back cleanly to `loadBlame`
 * on the CLI with identical output.
 */

const T1 = "2001-01-01T00:00:00+0200";
const T2 = "2002-02-02T00:00:00-0530";
const T3 = "2003-03-03T00:00:00+0000";
const T4 = "2004-04-04T00:00:00+0100";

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

function initRepo(extra: string[] = []): string {
  const dir = tempDir("ggl-blame-parity-");
  run(["init", "-q", "-b", "main", ...extra], dir);
  run(["config", "commit.gpgsign", "false"], dir);
  return dir;
}

function writeFile(dir: string, relPath: string, content: string | Buffer): void {
  const absolute = path.join(dir, ...relPath.split("/"));
  fs.mkdirSync(path.dirname(absolute), { recursive: true });
  fs.writeFileSync(absolute, content);
}

function commitAll(dir: string, message: string, env: Record<string, string> = {}): string {
  run(["add", "."], dir);
  run(["commit", "-q", "-m", message], dir, env);
  return run(["rev-parse", "HEAD"], dir).trim();
}

beforeAll(() => {
  const home = tempDir("ggl-blame-parity-home-");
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

const engineDeps = (provider: () => BlameAddon | null): BlameDeps => ({
  backend: () => "auto",
  addonProvider: provider,
  isVerified: () => true
});

function engineOnly(): BlameDeps {
  const addon = loadEngineAddon();
  if (addon === null) {
    throw new Error("Engine addon not built: run pnpm run engine:build:release.");
  }
  expect(addon.loadBlame, "loadBlame export").toBeTypeOf("function");
  return engineDeps(() => addon);
}

type ServedBy =
  | "engine"
  | "declined"
  | "workingTree"
  | "contents"
  | "ignoreWhitespace"
  | "detectMoves"
  | "detectCopies"
  | "ignoreRevs"
  | "ignoreRevsFile"
  | "rootIgnoreRevsFile"
  | "setting"
  | "unverified"
  | "invalidRequest";

async function expectParity(
  dir: string,
  request: GitBlameRequest,
  served: ServedBy,
  depsOverride?: BlameDeps
): Promise<GitBlameResult> {
  const lines: string[] = [];
  const log = setOperationLog((line) => lines.push(line));
  let result: GitBlameResult;
  try {
    result = await readBlame(simpleGit(dir), dir, request, depsOverride ?? engineOnly());
  } finally {
    log.dispose();
  }
  const viaCli = await loadBlame(simpleGit(dir), dir, request);
  expect(result).toEqual(viaCli);
  const route =
    served === "engine"
      ? "operation=loadBlame backend=engine"
      : `operation=loadBlame backend=cli reason=${served}`;
  expect(lines).toContainEqual(expect.stringContaining(route));
  return result;
}

const HASH_A = "a".repeat(40);
const HASH_B = "b".repeat(40);

function validEnginePayload(overrides: Record<string, unknown> = {}): string {
  return JSON.stringify({
    state: "lines",
    commits: {
      [HASH_A]: {
        hash: HASH_A,
        author: "Ann",
        authorMail: "ann@example.test",
        authorTime: 978307200,
        authorTz: "+0200",
        committer: "Cal",
        committerMail: "cal@example.test",
        committerTime: 978307200,
        committerTz: "+0200",
        summary: "init",
        boundary: true,
        uncommitted: false,
        previous: null,
        filename: "file.txt"
      }
    },
    hunks: [
      {
        commitHash: HASH_A,
        startLine: 1,
        lineCount: 2,
        origStartLine: 1,
        filename: "file.txt",
        previous: null,
        lines: [
          { finalLine: 1, origLine: 1, content: "one" },
          { finalLine: 2, origLine: 2, content: "two" }
        ]
      }
    ],
    resolvedRev: HASH_A,
    totalLines: 2,
    ...overrides
  });
}

describe("a repository with its own ignore list", () => {
  it("stays on the CLI unless the request leaves the list out", async () => {
    const dir = initRepo();
    writeFile(dir, "f.txt", "one\n");
    commitAll(dir, "first");
    writeFile(dir, "f.txt", "one!\n");
    const second = commitAll(dir, "second");
    writeFile(dir, ".git-blame-ignore-revs", `${second}\n`);
    const request = { filePath: "f.txt", rev: "HEAD" };

    await expectParity(dir, request, "rootIgnoreRevsFile");
    const skipped = await expectParity(dir, { ...request, skipRootIgnoreRevsFile: true }, "engine");
    expect(skipped.hunks[0]?.commitHash).toBe(second);
  });
});

describe("parseEngineBlameResult", () => {
  it("maps valid lines and non-line states into GitBlameResult", () => {
    const parsed = parseEngineBlameResult(validEnginePayload());
    expect(parsed).not.toBeNull();
    expect(parsed?.state).toBe("lines");
    expect(parsed?.totalLines).toBe(2);
    expect(parsed?.ignoreRevsFileUsed).toBeNull();
    expect(parsed?.error).toBeNull();

    const empty = parseEngineBlameResult(
      JSON.stringify({
        state: "empty",
        commits: {},
        hunks: [],
        resolvedRev: HASH_A,
        totalLines: 0
      })
    );
    expect(empty).toMatchObject({ state: "empty", totalLines: 0, resolvedRev: HASH_A });

    const unborn = parseEngineBlameResult(
      JSON.stringify({
        state: "unborn",
        commits: {},
        hunks: [],
        resolvedRev: null,
        totalLines: 0
      })
    );
    expect(unborn).toMatchObject({ state: "unborn", resolvedRev: null, totalLines: 0 });
  });

  it("rejects malformed payloads so readBlame falls back to the CLI", () => {
    expect(parseEngineBlameResult("not json")).toBeNull();
    expect(parseEngineBlameResult(validEnginePayload({ state: "unknown" }))).toBeNull();
    expect(parseEngineBlameResult(validEnginePayload({ resolvedRev: "bad-oid" }))).toBeNull();
    expect(parseEngineBlameResult(validEnginePayload({ totalLines: 5 }))).toBeNull();
    expect(parseEngineBlameResult(validEnginePayload({ commits: {} }))).toBeNull();
    expect(
      parseEngineBlameResult(
        JSON.stringify({
          state: "empty",
          commits: {},
          hunks: [
            {
              commitHash: HASH_A,
              startLine: 1,
              lineCount: 1,
              origStartLine: 1,
              filename: "f.txt",
              previous: null,
              lines: [{ finalLine: 1, origLine: 1, content: "x" }]
            }
          ],
          resolvedRev: HASH_A,
          totalLines: 0
        })
      )
    ).toBeNull();
    expect(
      parseEngineBlameResult(
        validEnginePayload({
          hunks: [
            {
              commitHash: HASH_A,
              startLine: 1,
              lineCount: 2,
              origStartLine: 1,
              filename: "file.txt",
              previous: null,
              lines: [
                { finalLine: 1, origLine: 1, content: "one" },
                { finalLine: 2, origLine: 9, content: "two" }
              ]
            }
          ]
        })
      )
    ).toBeNull();
  });
});

describe("readBlame routing with stubbed addon", () => {
  let dir: string;

  beforeAll(() => {
    dir = initRepo();
    writeFile(dir, "a.txt", "alpha\n");
    commitAll(dir, "init", { GIT_AUTHOR_DATE: T1, GIT_COMMITTER_DATE: T1 });
  });

  it("falls back to CLI when addon is missing, lacks loadBlame, throws, or returns malformed JSON", async () => {
    const cases: Array<[BlameAddon | null, string]> = [
      [null, "engineUnavailable"],
      [{}, "noLoadBlame"],
      [{ loadBlame: vi.fn().mockRejectedValue(new Error("Unsupported: shallow")) }, "declined"],
      [{ loadBlame: vi.fn().mockRejectedValue(new Error("Git: unexpected boom")) }, "engineThrew"],
      [{ loadBlame: vi.fn().mockResolvedValue("{bad") }, "malformedPayload"]
    ];
    for (const [addon, reason] of cases) {
      const lines: string[] = [];
      const log = setOperationLog((line) => lines.push(line));
      try {
        const res = await readBlame(
          simpleGit(dir),
          dir,
          { filePath: "a.txt", rev: "HEAD" },
          engineDeps(() => addon)
        );
        expect(res.state, reason).toBe("lines");
      } finally {
        log.dispose();
      }
      expect(lines).toContainEqual(
        expect.stringContaining(`operation=loadBlame backend=cli reason=${reason}`)
      );
    }
  });
});

describe("readBlame parity against real Git CLI", () => {
  let dir: string;
  let c1: string;
  let c2: string;

  beforeAll(() => {
    dir = initRepo();
    writeFile(dir, "basic.txt", "line one\r\nline two\r\nline three\r\n");
    c1 = commitAll(dir, "\n\nfirst line\nsecond paragraph line\n\nbody", {
      GIT_AUTHOR_DATE: T1,
      GIT_COMMITTER_DATE: T1,
      GIT_AUTHOR_NAME: "First Author",
      GIT_AUTHOR_EMAIL: "first@example.test"
    });
    writeFile(dir, "basic.txt", "line one\r\nline two edited\r\nline three\r\nno trailing nl");
    writeFile(dir, "added.txt", "only in second\n");
    c2 = commitAll(dir, "  padded summary  ", {
      GIT_AUTHOR_DATE: T2,
      GIT_COMMITTER_DATE: T2,
      GIT_AUTHOR_NAME: "Second Author",
      GIT_AUTHOR_EMAIL: "second@example.test"
    });
  });

  it("matches CLI on HEAD, branch, rev expression, hash, folded path, and newly created file", async () => {
    await expectParity(dir, { filePath: "basic.txt", rev: "HEAD" }, "engine");
    await expectParity(dir, { filePath: "basic.txt", rev: "main" }, "engine");
    await expectParity(dir, { filePath: "basic.txt", rev: "HEAD~1" }, "engine");
    await expectParity(dir, { filePath: "basic.txt", rev: c1 }, "engine");
    await expectParity(dir, { filePath: "sub/../basic.txt", rev: "HEAD" }, "engine");
    await expectParity(dir, { filePath: "added.txt", rev: "HEAD" }, "engine");
    await expectParity(dir, { filePath: "never-existed.txt", rev: "HEAD" }, "engine");
    await expectParity(dir, { filePath: "added.txt", rev: c1 }, "declined");
    await expectParity(dir, { filePath: "basic.txt", rev: "no-such-ref" }, "declined");
    expect(c2).toMatch(/^[0-9a-f]{40}$/);
  });

  it("matches CLI across merges (clean and conflict resolution)", async () => {
    const repo = initRepo();
    writeFile(repo, "m.txt", "top\nmid\nbottom\n");
    commitAll(repo, "base", { GIT_AUTHOR_DATE: T1, GIT_COMMITTER_DATE: T1 });

    run(["checkout", "-q", "-b", "side"], repo);
    writeFile(repo, "m.txt", "top\nmid\nbottom side\n");
    commitAll(repo, "side change", { GIT_AUTHOR_DATE: T2, GIT_COMMITTER_DATE: T2 });

    run(["checkout", "-q", "main"], repo);
    writeFile(repo, "m.txt", "top main\nmid\nbottom\n");
    commitAll(repo, "main change", { GIT_AUTHOR_DATE: T3, GIT_COMMITTER_DATE: T3 });

    run(["merge", "-q", "--no-ff", "side", "-m", "merge side"], repo, {
      GIT_AUTHOR_DATE: T4,
      GIT_COMMITTER_DATE: T4
    });

    await expectParity(repo, { filePath: "m.txt", rev: "HEAD" }, "engine");

    // Conflict resolution merge where the merge commit itself introduces a line.
    run(["checkout", "-q", "-b", "conflict-branch"], repo);
    writeFile(repo, "m.txt", "top main\nmid conflict-branch\nbottom side\n");
    commitAll(repo, "branch edit", { GIT_AUTHOR_DATE: T3, GIT_COMMITTER_DATE: T3 });

    run(["checkout", "-q", "main"], repo);
    writeFile(repo, "m.txt", "top main\nmid main-branch\nbottom side\n");
    commitAll(repo, "main edit", { GIT_AUTHOR_DATE: T3, GIT_COMMITTER_DATE: T3 });

    try {
      run(["merge", "conflict-branch"], repo);
    } catch {
      // Expected merge conflict.
    }
    writeFile(repo, "m.txt", "top main\nmid resolved-together\nbottom side\n");
    run(["add", "m.txt"], repo);
    run(["commit", "-q", "-m", "resolve conflict"], repo, {
      GIT_AUTHOR_DATE: T4,
      GIT_COMMITTER_DATE: T4
    });

    await expectParity(repo, { filePath: "m.txt", rev: "HEAD" }, "engine");
  });

  it("matches CLI across renames and parent rewind", async () => {
    const repo = initRepo();
    writeFile(repo, "orig.txt", "alpha one\nalpha two\nalpha three\n");
    commitAll(repo, "create orig", { GIT_AUTHOR_DATE: T1, GIT_COMMITTER_DATE: T1 });
    run(["mv", "orig.txt", "renamed.txt"], repo);
    writeFile(repo, "renamed.txt", "alpha one edited\nalpha two\nalpha three\n");
    commitAll(repo, "rename and edit", { GIT_AUTHOR_DATE: T2, GIT_COMMITTER_DATE: T2 });

    const res = await expectParity(repo, { filePath: "renamed.txt", rev: "HEAD" }, "engine");
    const prev = res.hunks[0]?.previous;
    expect(prev).not.toBeNull();
    if (prev !== null && prev !== undefined) {
      await expectParity(repo, { filePath: prev.path, rev: prev.hash }, "engine");
    }
  });

  it("matches CLI with single and split commit-graph changed-path Bloom filters", async () => {
    const repo = initRepo();
    writeFile(repo, "dir/target.txt", "l1\nl2\nl3\n");
    commitAll(repo, "create target", { GIT_AUTHOR_DATE: T1, GIT_COMMITTER_DATE: T1 });
    for (let i = 0; i < 6; i++) {
      writeFile(repo, `other/file-${i}.txt`, `noise ${i}\n`);
      commitAll(repo, `unrelated ${i}`, { GIT_AUTHOR_DATE: T2, GIT_COMMITTER_DATE: T2 });
    }
    writeFile(repo, "dir/target.txt", "l1\nl2 updated\nl3\n");
    commitAll(repo, "update target", { GIT_AUTHOR_DATE: T3, GIT_COMMITTER_DATE: T3 });
    for (let i = 6; i < 12; i++) {
      writeFile(repo, `other/file-${i}.txt`, `noise ${i}\n`);
      commitAll(repo, `unrelated ${i}`, { GIT_AUTHOR_DATE: T4, GIT_COMMITTER_DATE: T4 });
    }

    run(["commit-graph", "write", "--reachable", "--changed-paths"], repo);
    await expectParity(repo, { filePath: "dir/target.txt", rev: "HEAD" }, "engine");

    writeFile(repo, "other/extra.txt", "extra\n");
    commitAll(repo, "split layer commit", { GIT_AUTHOR_DATE: T4, GIT_COMMITTER_DATE: T4 });
    run(["commit-graph", "write", "--reachable", "--changed-paths", "--split=no-merge"], repo);
    await expectParity(repo, { filePath: "dir/target.txt", rev: "HEAD" }, "engine");
  });

  it("matches CLI on non-ASCII paths, Unicode messages, mailmap, and empty commit messages", async () => {
    const repo = initRepo();
    const relPath = "dïr/fïle name.txt";
    writeFile(repo, relPath, "ünïcode one\n");
    run(["add", "."], repo);
    run(["commit", "-q", "--allow-empty-message", "-m", ""], repo, {
      GIT_AUTHOR_NAME: "Old Author",
      GIT_AUTHOR_EMAIL: "old@example.test",
      GIT_COMMITTER_NAME: "Old Committer",
      GIT_COMMITTER_EMAIL: "oldc@example.test",
      GIT_AUTHOR_DATE: T1,
      GIT_COMMITTER_DATE: T1
    });
    writeFile(repo, relPath, "ünïcode one\nünïcode two\n");
    writeFile(
      repo,
      ".mailmap",
      "Mapped Author <mapped@example.test> <old@example.test>\nMapped Committer <mappedc@example.test> <oldc@example.test>\n"
    );
    commitAll(repo, "ünïcode summary", { GIT_AUTHOR_DATE: T2, GIT_COMMITTER_DATE: T2 });

    await expectParity(repo, { filePath: relPath, rev: "HEAD" }, "engine");
  });

  it("matches CLI on empty, binary, tooLarge, unborn, bare, and linked worktree repositories", async () => {
    // Unborn repository
    const unborn = initRepo();
    writeFile(unborn, "u.txt", "unborn\n");
    await expectParity(unborn, { filePath: "u.txt", rev: "HEAD" }, "engine");

    // Empty, binary, tooLarge
    const statesRepo = initRepo();
    writeFile(statesRepo, "empty.txt", "");
    writeFile(statesRepo, "bin.dat", Buffer.from([0x41, 0x00, 0x42, 0x0a]));
    writeFile(statesRepo, "many.txt", "x\n".repeat(MAX_BLAME_LINES + 1));
    writeFile(statesRepo, "huge.txt", "a".repeat(MAX_BLAME_FILE_BYTES + 1));
    writeFile(statesRepo, "ok.txt", "ok\n");
    commitAll(statesRepo, "states", { GIT_AUTHOR_DATE: T1, GIT_COMMITTER_DATE: T1 });

    await expectParity(statesRepo, { filePath: "empty.txt", rev: "HEAD" }, "engine");
    await expectParity(statesRepo, { filePath: "bin.dat", rev: "HEAD" }, "engine");
    await expectParity(statesRepo, { filePath: "many.txt", rev: "HEAD" }, "engine");
    await expectParity(statesRepo, { filePath: "huge.txt", rev: "HEAD" }, "engine");

    // Bare repository
    const bare = tempDir("ggl-blame-parity-bare-");
    run(["clone", "-q", "--bare", statesRepo, bare], os.tmpdir());
    await expectParity(bare, { filePath: "ok.txt", rev: "HEAD" }, "engine");

    // Linked worktree
    const linked = path.join(os.tmpdir(), `${path.basename(statesRepo)}-linked`);
    tempDirs.push(linked);
    run(["worktree", "add", "-q", linked], statesRepo);
    await expectParity(linked, { filePath: "ok.txt", rev: "HEAD" }, "engine");
  });

  it("matches CLI on files that count as binary for diffs or were a symlink before", async () => {
    const repo = initRepo();
    writeFile(repo, ".gitattributes", "a.lock -diff\n");
    writeFile(repo, "a.lock", "one\n");
    writeFile(repo, "zero.txt", Buffer.from("one\0\ntwo\n"));
    writeFile(repo, "target", "one\n");
    run(["add", "."], repo);
    // Written to the index, so that no file system has to support symlinks.
    const target = run(["hash-object", "target"], repo).trim();
    run(["update-index", "--add", "--cacheinfo", `120000,${target},was-link.txt`], repo);
    const env = { GIT_AUTHOR_DATE: T1, GIT_COMMITTER_DATE: T1 };
    run(["commit", "-q", "-m", "first"], repo, env);
    writeFile(repo, "a.lock", "one\ntwo\n");
    writeFile(repo, "zero.txt", "one\ntwo\nthree\n");
    // Where symlinks are off, Git would keep the index's symlink mode for the new file.
    run(["rm", "-q", "--cached", "was-link.txt"], repo);
    writeFile(repo, "was-link.txt", "one\ntwo\n");
    commitAll(repo, "second", { GIT_AUTHOR_DATE: T2, GIT_COMMITTER_DATE: T2 });

    for (const filePath of ["a.lock", "zero.txt", "was-link.txt"]) {
      await expectParity(repo, { filePath, rev: "HEAD" }, "engine");
    }
    await expectParity(repo, { filePath: "was-link.txt", rev: "HEAD~1" }, "declined");
  });

  it("declines cleanly to CLI for every unsupported flag, setting, and repository shape", async () => {
    const repo = initRepo();
    writeFile(repo, "f.txt", "  line one\nline two\n");
    const first = commitAll(repo, "first", { GIT_AUTHOR_DATE: T1, GIT_COMMITTER_DATE: T1 });
    writeFile(repo, "f.txt", "    line one\nline two\n");
    const second = commitAll(repo, "reindent", { GIT_AUTHOR_DATE: T2, GIT_COMMITTER_DATE: T2 });
    writeFile(repo, "ignore.txt", `${second}\n`);

    await expectParity(repo, { filePath: "f.txt", rev: null }, "workingTree");
    await expectParity(
      repo,
      { filePath: "f.txt", rev: "HEAD", contents: "buffer\n", binary: "git" },
      "contents"
    );
    await expectParity(
      repo,
      { filePath: "f.txt", rev: "HEAD", ignoreWhitespace: true },
      "ignoreWhitespace"
    );
    await expectParity(repo, { filePath: "f.txt", rev: "HEAD", detectMoves: true }, "detectMoves");
    await expectParity(
      repo,
      { filePath: "f.txt", rev: "HEAD", detectCopies: true },
      "detectCopies"
    );
    await expectParity(
      repo,
      { filePath: "f.txt", rev: "HEAD", ignoreRevs: [second] },
      "ignoreRevs"
    );
    await expectParity(
      repo,
      { filePath: "f.txt", rev: "HEAD", ignoreRevsFile: "ignore.txt" },
      "ignoreRevsFile"
    );
    await expectParity(repo, { filePath: "f.txt", rev: "HEAD" }, "setting", {
      backend: () => "git-cli",
      isVerified: () => true
    });
    await expectParity(repo, { filePath: "f.txt", rev: "HEAD" }, "unverified", {
      backend: () => "auto",
      isVerified: () => false
    });
    await expectParity(repo, { filePath: "../outside.txt", rev: "HEAD" }, "invalidRequest");

    // Configured blame.ignoreRevsFile (broken config must surface Git's error)
    run(["config", "blame.ignoreRevsFile", "missing-ignore.txt"], repo);
    await expectParity(repo, { filePath: "f.txt", rev: "HEAD" }, "declined");
    run(["config", "--unset", "blame.ignoreRevsFile"], repo);

    // blame.showRoot = true
    run(["config", "blame.showRoot", "true"], repo);
    await expectParity(repo, { filePath: "f.txt", rev: "HEAD" }, "declined");
    run(["config", "--unset", "blame.showRoot"], repo);

    // Settings that change which lines Git compares
    run(["config", "diff.indentHeuristic", "false"], repo);
    await expectParity(repo, { filePath: "f.txt", rev: "HEAD" }, "declined");
    run(["config", "--unset", "diff.indentHeuristic"], repo);
    run(["config", "diff.up.textconv", "tr a-z A-Z <"], repo);
    writeFile(repo, ".git/info/attributes", "f.txt diff=up\n");
    await expectParity(repo, { filePath: "f.txt", rev: "HEAD" }, "declined");
    writeFile(repo, ".git/info/attributes", "");
    await expectParity(repo, { filePath: "f.txt", rev: "HEAD" }, "engine");

    // Replace ref
    run(["replace", second, first], repo);
    await expectParity(repo, { filePath: "f.txt", rev: "HEAD" }, "declined");
    run(["replace", "-d", second], repo);

    // Shallow clone
    const shallow = tempDir("ggl-blame-parity-shallow-");
    run(["clone", "-q", "--depth", "1", `file://${repo}`, shallow], os.tmpdir());
    await expectParity(shallow, { filePath: "f.txt", rev: "HEAD" }, "declined");
    expect(HASH_B).toMatch(/^[0-9a-f]{40}$/);
  });
});
