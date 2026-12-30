// SPDX-License-Identifier: AGPL-3.0-or-later

import * as cp from "node:child_process";
import * as fs from "node:fs";
import * as path from "node:path";
import { git, makeRepo, removeDir } from "@tests/backend/helpers";
import { afterEach, describe, expect, it, vi } from "vitest";

import { createSimpleGit } from "@/backend/gitClient";
import type { GitCommandRecord } from "@/backend/utils/gitRunner";
import {
  type DeepSearchQuery,
  type DeepSearchRequest,
  normalizeDeepSearchFilters
} from "@/deepSearchTabTypes";
import {
  createInterimDeepSearchProvider,
  type InterimProviderDeps
} from "@/extension/deepSearchTab/interimProvider";

vi.mock("vscode", () => ({}));

const dirs: string[] = [];
/** Moves forward by a minute per commit, so that every date differs. */
let clock = 1_700_000_000;

function run(dir: string, args: string[], env: NodeJS.ProcessEnv = {}): string {
  return cp
    .execFileSync("git", args, { cwd: dir, encoding: "utf8", env: { ...process.env, ...env } })
    .trim();
}

function repo(): string {
  const dir = makeRepo();
  dirs.push(dir);
  return dir;
}

function commit(dir: string, message: string, author = "Tess <tess@example.com>"): string {
  clock += 60;
  const date = `${clock} +0000`;
  run(dir, ["commit", "--allow-empty", `--author=${author}`, "-m", message], {
    GIT_AUTHOR_DATE: date,
    GIT_COMMITTER_DATE: date
  });
  return run(dir, ["rev-parse", "HEAD"]);
}

/** Commits `message` on top of the branch and takes it off again: only the reflog keeps it. */
function abandon(dir: string, message: string, author?: string): string {
  const hash = commit(dir, message, author);
  git(["reset", "--hard", "HEAD~1"], dir);
  return hash;
}

const forgetReflogs = (dir: string) =>
  git(["reflog", "expire", "--expire=now", "--expire-unreachable=now", "--all"], dir);

function provider(overrides: Partial<InterimProviderDeps> = {}) {
  return createInterimDeepSearchProvider({
    createGit: (root) =>
      createSimpleGit({
        baseDir: root,
        binary: "git",
        maxConcurrentProcesses: 6,
        trimmed: false
      }),
    gitPath: () => "git",
    backend: () => "git-cli",
    isVerified: () => true,
    useMailmap: () => false,
    dateType: () => "Commit Date",
    ...overrides
  });
}

function request(
  dir: string,
  query: Partial<DeepSearchQuery>,
  overrides: Partial<DeepSearchRequest> = {}
): DeepSearchRequest {
  return {
    repo: dir,
    query: { text: "", includeUnreachable: false, onlyUnreachable: false, ...query },
    filters: normalizeDeepSearchFilters({}),
    offset: 0,
    pageSize: 200,
    ...overrides
  };
}

const live = () => new AbortController().signal;

const messages = (found: { commits: Array<{ message: string }> }) =>
  found.commits.map((entry) => entry.message);

afterEach(() => {
  while (dirs.length > 0) removeDir(dirs.pop() as string);
});

describe("the interim Deep Search provider (real Git)", () => {
  it("finds reachable commits alone, or merged by date with the unreachable ones", async () => {
    const dir = repo();
    const oldest = commit(dir, "needle one");
    const lost = abandon(dir, "needle two");
    forgetReflogs(dir);
    const held = abandon(dir, "needle three");
    const newest = commit(dir, "needle four");
    const search = provider();

    const reachable = await search.search(request(dir, { text: "NEEDLE" }), live());
    expect(reachable).toMatchObject({
      hasMore: false,
      cappedAt: null,
      timedOut: false,
      error: null
    });
    expect(reachable.commits.map((entry) => entry.hash)).toEqual([newest, oldest]);
    expect(reachable.commits[0]).toEqual({
      hash: newest,
      parentHashes: [oldest],
      author: "Tess",
      email: "tess@example.com",
      date: clock,
      message: "needle four",
      unreachable: false,
      inReflog: null,
      refs: []
    });

    const all = await search.search(
      request(dir, { text: "needle", includeUnreachable: true }),
      live()
    );
    expect(
      all.commits.map(({ hash, unreachable, inReflog }) => [hash, unreachable, inReflog])
    ).toEqual([
      [newest, false, null],
      [held, true, true],
      [lost, true, false],
      [oldest, false, null]
    ]);
    expect(all.commits[1]).not.toHaveProperty("body");
  });

  it("lists every unreachable commit, and nothing else, for an empty query", async () => {
    const dir = repo();
    commit(dir, "kept");
    abandon(dir, "first lost");
    abandon(dir, "second lost");

    const found = await provider().search(
      request(dir, { includeUnreachable: true, onlyUnreachable: true }),
      live()
    );
    expect(messages(found)).toEqual(["second lost", "first lost"]);
    expect(found.commits.every((entry) => entry.unreachable)).toBe(true);
  });

  it("matches unreachable commits by message body, author, email and hash prefix", async () => {
    const dir = repo();
    abandon(dir, "subject\n\nThe Needle is in the body (a.b)");
    const second = abandon(dir, "other", "Nora <nora@example.org>");
    const find = async (text: string) =>
      messages(
        await provider().search(
          request(dir, { text, includeUnreachable: true, onlyUnreachable: true }),
          live()
        )
      );

    expect(await find("needle")).toEqual(["subject"]);
    expect(await find("(A.B)")).toEqual(["subject"]);
    expect(await find("aXb")).toEqual([]);
    expect(await find("nora")).toEqual(["other"]);
    expect(await find("example.org")).toEqual(["other"]);
    expect(await find(second.slice(0, 10).toUpperCase())).toEqual(["other"]);
  });

  it("applies the author filter to every commit, the branch filter to reachable ones", async () => {
    const dir = repo();
    commit(dir, "needle by Tess");
    abandon(dir, "needle lost by Tess");
    abandon(dir, "needle lost by Nora", "Nora <nora@example.org>");
    git(["checkout", "-b", "topic"], dir);
    commit(dir, "needle on topic", "Nora <nora@example.org>");
    const find = async (filters: Record<string, unknown>) =>
      messages(
        await provider().search(
          request(
            dir,
            { text: "needle", includeUnreachable: true },
            { filters: normalizeDeepSearchFilters(filters) }
          ),
          live()
        )
      );

    expect(await find({ authors: ["Nora"] })).toEqual(["needle on topic", "needle lost by Nora"]);
    expect(await find({ branches: ["main"] })).toEqual([
      "needle lost by Nora",
      "needle lost by Tess",
      "needle by Tess"
    ]);
  });

  it("does not report a stash as lost, whether a ref or only the reflog holds it", async () => {
    const dir = repo();
    for (const name of ["older", "newer"]) {
      fs.writeFileSync(path.join(dir, "f"), name);
      git(["stash", "push", "-m", name], dir);
    }
    const lost = abandon(dir, "really lost");
    const find = async () =>
      (
        await provider().search(
          request(dir, { includeUnreachable: true, onlyUnreachable: true }),
          live()
        )
      ).commits.map((entry) => entry.hash);
    expect(await find()).toEqual([lost]);

    // Dropped, it is one.
    const dropped = run(dir, ["rev-parse", "stash@{0}"]);
    git(["stash", "drop"], dir);
    expect(await find()).toContain(dropped);
  });

  it("cuts further pages from the first answer, and reads again for a new search", async () => {
    const dir = repo();
    for (const name of ["one", "two", "three"]) abandon(dir, name);
    const records: GitCommandRecord[] = [];
    const search = provider({ record: (entry) => records.push(entry) });
    const only = { includeUnreachable: true, onlyUnreachable: true };

    const first = await search.search(request(dir, only, { pageSize: 2 }), live());
    expect(messages(first)).toEqual(["three", "two"]);
    expect(first.hasMore).toBe(true);
    const reads = records.length;
    const second = await search.search(request(dir, only, { pageSize: 2, offset: 2 }), live());
    expect(messages(second)).toEqual(["one"]);
    expect(second.hasMore).toBe(false);
    expect(records).toHaveLength(reads);

    abandon(dir, "four");
    expect(messages(await search.search(request(dir, only), live()))).toEqual([
      "four",
      "three",
      "two",
      "one"
    ]);
    expect(records.length).toBeGreaterThan(reads);
  });

  it("says that the history search stopped at its limit", async () => {
    const dir = repo();
    // One fast-import stream: 201 commits one by one take half a minute on Windows.
    const stream = Array.from(
      { length: 201 },
      (_, index) =>
        `commit refs/heads/many\ncommitter Tess <tess@example.com> ${clock + index} +0000\ndata 9\nneedle ok\n`
    ).join("\n");
    cp.execFileSync("git", ["fast-import", "--quiet"], { cwd: dir, input: stream });

    const found = await provider().search(
      request(dir, { text: "needle" }, { pageSize: 150 }),
      live()
    );
    expect(found.commits).toHaveLength(150);
    expect(found).toMatchObject({ hasMore: true, cappedAt: 200 });
  });

  it("keeps the reachable matches when the scan runs out of time or fails", async () => {
    const dir = repo();
    commit(dir, "needle");
    const asked = request(dir, { text: "needle", includeUnreachable: true });

    const late = await provider({ scanTimeoutMs: 1 }).search(asked, live());
    expect(messages(late)).toEqual(["needle"]);
    expect(late).toMatchObject({ timedOut: true, error: null });

    const broken = await provider({ gitPath: () => "" }).search(asked, live());
    expect(messages(broken)).toEqual(["needle"]);
    expect(broken.timedOut).toBe(false);
    expect(broken.error).toContain("Git binary path");
  });

  it("stops the scan when the search is canceled, and does not page through what was left", async () => {
    const dir = repo();
    for (const name of ["one", "two"]) abandon(dir, name);
    const records: GitCommandRecord[] = [];
    const search = provider({ record: (entry) => records.push(entry) });
    const asked = request(dir, { includeUnreachable: true, onlyUnreachable: true });
    const canceled = new AbortController();
    canceled.abort();

    await search.search(asked, canceled.signal);
    expect(records.map((entry) => entry.label)).not.toContain("lostCommits.fsck");
    expect(messages(await search.search({ ...asked, offset: 1 }, live()))).toEqual(["one"]);
  });
});
