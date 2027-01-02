// SPDX-License-Identifier: AGPL-3.0-or-later

import * as cp from "node:child_process";
import * as fs from "node:fs";
import * as path from "node:path";
import { pathToFileURL } from "node:url";

import { beforeEach, describe, expect, it, vi } from "vitest";

import {
  type ChangesData,
  HUNKS_PER_FILE_LIMIT,
  UNCOMMITTED_FILE_LIMIT
} from "@/agent/commands/changes";
import {
  cacheDir,
  compareFiles,
  compareHunks,
  SNAPSHOT_DAYS,
  SNAPSHOTS_PER_REPOSITORY,
  type StoredHunk
} from "@/agent/snapshots";

import { git, gitPath } from "../helpers";
import { commit, ggl, gglJson, isolate, newRepo, tempDir, trust, write } from "./fixture";

isolate();

beforeEach(() => {
  vi.stubEnv("GGL_CACHE_DIR", path.join(tempDir(), "cache"));
});

const numbered = (changed: Record<number, string> = {}) =>
  Array.from({ length: 30 }, (_, i) => `${changed[i + 1] ?? `line ${i + 1}`}\n`).join("");

async function repoWith(...names: string[]): Promise<string> {
  const repo = newRepo();
  git(["config", "core.autocrlf", "false"], repo);
  for (const name of names) commit(repo, name, numbered());
  await trust(repo);
  return repo;
}

const head = (repo: string) =>
  cp.execFileSync("git", ["rev-parse", "HEAD"], { cwd: repo, encoding: "utf8" }).trim();

async function ask(cwd: string, token?: string) {
  const argv = token === undefined ? ["changes"] : ["changes", "--since", token];
  const { code, envelope } = await gglJson(argv, cwd);
  expect(envelope.error).toBeNull();
  expect(code).toBe(0);
  const data = envelope.data as ChangesData;
  const file = (name: string, area = "unstaged") =>
    data.uncommitted.find((one) => one.path === name && one.area === area);
  return { data, file, limits: envelope.limits.join("\n") };
}

const hunk = (hash: string, start: number, end = start): StoredHunk => ({ hash, start, end });

describe("comparing hunks", () => {
  it("does not call unread hunks new or gone", () => {
    const file = { area: "unstaged" as const, path: "f", base: "b" };
    const read = { ...file, id: "1", hunks: [hunk("a", 1)] };
    const unread = { ...file, id: "2", hunks: null };
    expect(compareFiles([read], [unread])).toMatchObject([{ state: "changed", hunks: [] }]);
    expect(compareFiles([unread], [read])).toMatchObject([{ state: "changed", hunks: [] }]);
  });

  it("tells the same from new, changed and gone", () => {
    const before = [hunk("a", 1), hunk("b", 10), hunk("c", 20)];
    const now = [hunk("a", 1), hunk("B", 10), hunk("d", 25)];
    expect(compareHunks(before, now, true)).toEqual([
      { state: "changed", index: 1, start: 10 },
      { state: "new", index: 2, start: 25 },
      { state: "gone", index: null, start: 20 }
    ]);
  });

  it("needs the same place only in an unchanged base", () => {
    const before = [hunk("a", 5)];
    const now = [hunk("a", 9)];
    expect(compareHunks(before, now, false)).toEqual([]);
    expect(compareHunks(before, now, true).map((one) => one.state)).toEqual(["new", "gone"]);
  });

  it("matches equal hunks by the nearest place, and reports what is left", () => {
    const before = [hunk("a", 1), hunk("a", 10), hunk("a", 20)];
    // Moved by a changed base: each takes the nearest old one that is still free.
    expect(compareHunks(before, [hunk("a", 12), hunk("a", 13)], false)).toEqual([
      { state: "gone", index: null, start: 1 }
    ]);
    expect(compareHunks(before, [hunk("a", 2), hunk("a", 11), hunk("a", 40)], false)).toEqual([]);
    expect(compareHunks([hunk("a", 5)], [hunk("a", 1), hunk("a", 9)], false)).toEqual([
      { state: "new", index: 1, start: 9 }
    ]);
    // In an unchanged base one that moved is another one.
    expect(compareHunks(before, [hunk("a", 10), hunk("a", 30)], true)).toEqual([
      { state: "new", index: 1, start: 30 },
      { state: "gone", index: null, start: 1 },
      { state: "gone", index: null, start: 20 }
    ]);
  });

  it("takes the nearest of the touching hunks for the changed one", () => {
    const before = [hunk("a", 1, 3), hunk("b", 5, 6), hunk("c", 9)];
    expect(compareHunks(before, [hunk("x", 4, 5)], true)).toEqual([
      { state: "changed", index: 0, start: 4 },
      { state: "gone", index: null, start: 1 },
      { state: "gone", index: null, start: 9 }
    ]);
  });

  it.each([
    ["the same hunks", (i: number) => `h${i}`],
    ["all hunks rewritten", (i: number) => `new${i}`],
    ["equal hunks", () => "equal"]
  ])("does not look at every old hunk for every new one: %s", (_, hashNow) => {
    // Counting reads, not time: a slow machine gives the same number.
    const count = 2000;
    let reads = 0;
    const counted = (hash: string, start: number): StoredHunk => ({
      hash,
      end: start,
      get start() {
        reads++;
        return start;
      }
    });
    const before = Array.from({ length: count }, (_, i) =>
      counted(hashNow(0) === "equal" ? "equal" : `h${i}`, 3 * i + 1)
    );
    const now = Array.from({ length: count }, (_, i) => counted(hashNow(i), 3 * i + 1));

    compareHunks(before, now, false);

    expect(reads).toBeLessThan(100 * count);
  });

  it("matches equal hunks one to one", () => {
    const twice = [hunk("a", 1), hunk("a", 8)];
    expect(compareHunks(twice, [hunk("a", 8)], true)).toEqual([
      { state: "gone", index: null, start: 1 }
    ]);
  });
});

describe("ggl changes", () => {
  it("answers everything first, then nothing when nothing changed, without writing", async () => {
    const repo = await repoWith("f");
    write(repo, "f", numbered({ 3: "mine" }));
    const index = fs.readFileSync(path.join(repo, ".git", "index"));

    const first = await ask(repo);

    expect(first.data.full).toBe("no token given");
    expect(first.data.token).toMatch(/^[0-9a-f]{32}$/);
    expect(first.data.commits).toHaveLength(2);
    expect(first.data.refs).toMatchObject([{ name: "refs/heads/main", change: "current" }]);
    expect(first.file("f")).toMatchObject({
      state: "new",
      hunks: [{ state: "new", at: 3, lines: ["-line 3", "+mine"] }]
    });

    const second = await ask(repo, first.data.token);

    expect(second.data).toMatchObject({ full: null, refs: [], commits: [], committed: [] });
    expect(second.data.uncommitted).toEqual([]);
    expect(second.data.token).not.toBe(first.data.token);
    expect(fs.readFileSync(path.join(repo, ".git", "index"))).toEqual(index);
  });

  it("lists only new, changed and gone hunks, and keeps no file text", async () => {
    const repo = await repoWith("f", "g");
    write(repo, "f", numbered({ 2: "kept", 10: "old secret", 20: "going" }));
    write(repo, "g", numbered({ 1: "staged" }));
    git(["add", "g"], repo);
    write(repo, "note", "first\n");
    const { data } = await ask(repo);

    const folder = path.join(cacheDir(), "snapshots");
    const [name] = fs.readdirSync(folder);
    const stored = fs.readFileSync(path.join(folder, name, `${data.token}.json`), "utf8");
    expect(stored).not.toContain("secret");
    expect(stored).not.toContain("first");

    write(repo, "f", numbered({ 2: "kept", 10: "new secret", 28: "added" }));
    write(repo, "note", "second\n");
    git(["restore", "--staged", "g"], repo);
    const next = await ask(repo, data.token);

    expect(next.file("f")).toMatchObject({ state: "changed" });
    expect(next.file("f")?.hunks).toEqual([
      { state: "changed", at: 10, lines: ["-line 10", "+new secret"] },
      { state: "new", at: 28, lines: ["-line 28", "+added"] },
      { state: "gone", at: 20 }
    ]);
    expect(next.file("note", "untracked")).toMatchObject({ state: "changed", hunks: [] });
    expect(next.file("g", "staged")).toMatchObject({ state: "gone" });
    expect(next.file("g")).toMatchObject({ state: "new" });
    expect(next.limits).toContain("without hunks");

    const printed = (await ggl(["changes", data.token], repo)).out;
    expect(printed).toContain("changed hunk at base line 10");
    expect(printed).toContain("+new secret");
  });

  it("sees a new binary content and a change that was undone", async () => {
    const repo = await repoWith("f");
    fs.writeFileSync(path.join(repo, "bin"), Buffer.from([0, 1]));
    git(["add", "bin"], repo);
    git(["commit", "-qm", "bin"], repo);
    fs.writeFileSync(path.join(repo, "bin"), Buffer.from([0, 2]));
    write(repo, "f", numbered({ 1: "soon undone" }));
    const { data } = await ask(repo);

    fs.writeFileSync(path.join(repo, "bin"), Buffer.from([0, 3]));
    write(repo, "f", numbered());
    const next = await ask(repo, data.token);

    expect(next.file("bin")).toMatchObject({ state: "changed", hunks: [] });
    expect(next.file("f")).toMatchObject({ state: "gone", hunks: [{ state: "gone", at: 1 }] });
  });

  it("lists every file when one of them has very many hunks", async () => {
    const lines = (word: string) =>
      Array.from({ length: 4000 }, (_, i) => `${i % 2 === 0 ? word : "same"} ${i}\n`).join("");
    const repo = await repoWith("b", "c");
    commit(repo, "a.txt", lines("old"));
    write(repo, "a.txt", lines("new"));
    write(repo, "b", numbered({ 1: "small" }));
    write(repo, "c", numbered({ 2: "small" }));

    const first = await ask(repo);

    expect(first.data.uncommitted.map((one) => one.path)).toEqual(["a.txt", "b", "c"]);
    const big = first.file("a.txt");
    expect(big?.hunks).toHaveLength(HUNKS_PER_FILE_LIMIT);
    expect(big?.more).toBe(2000 - HUNKS_PER_FILE_LIMIT);
    expect(first.limits).not.toContain("cut to");
    expect((await ggl(["changes"], repo)).out).toContain(
      `${2000 - HUNKS_PER_FILE_LIMIT} more hunks`
    );
    expect((await ask(repo, first.data.token)).data.uncommitted).toEqual([]);
  });

  /** Asks with each new token until nothing is left, and answers the paths of each call. */
  async function drain(repo: string, token?: string): Promise<string[][]> {
    const batches: string[][] = [];
    let next = token;
    for (let call = 0; call < 10; call++) {
      const { data, limits } = await ask(repo, next);
      expect(limits).not.toContain("cut to");
      next = data.token;
      if (data.uncommitted.length === 0) return batches;
      batches.push(data.uncommitted.map((one) => `${one.state} ${one.path}`));
    }
    throw new Error("did not end");
  }

  const names = (count: number) =>
    Array.from({ length: count }, (_, i) => `n${String(i).padStart(3, "0")}`);

  it("does not count a file that it did not list as seen", async () => {
    const repo = await repoWith("f");
    const files = names(UNCOMMITTED_FILE_LIMIT + 30);
    for (const name of files) write(repo, name, "one\n");

    const batches = await drain(repo);
    expect(batches.map((batch) => batch.length)).toEqual([UNCOMMITTED_FILE_LIMIT, 30]);
    expect(batches.flat()).toEqual(files.map((name) => `new ${name}`));

    // The same for files that changed and for files that are gone.
    const { data } = await ask(repo);
    const seen = (await ask(repo, data.token)).data.token;
    for (const name of files) write(repo, name, "two\n");
    const changed = await drain(repo, seen);
    expect(changed.flat()).toEqual(files.map((name) => `changed ${name}`));

    let token = (await ask(repo)).data.token;
    token = (await ask(repo, token)).data.token;
    for (const name of files) fs.rmSync(path.join(repo, name));
    const gone = await drain(repo, token);
    expect(gone.flat()).toEqual(files.map((name) => `gone ${name}`));
  });

  it("pages the files instead of losing them to the size of the answer", async () => {
    const repo = newRepo();
    git(["config", "core.autocrlf", "false"], repo);
    const files = names(90);
    for (const name of files) write(repo, name, numbered());
    git(["add", "."], repo);
    git(["commit", "-qm", "files"], repo);
    await trust(repo);
    const edited = Object.fromEntries(Array.from({ length: 15 }, (_, i) => [2 * i + 1, "x"]));
    for (const name of files) write(repo, name, numbered(edited));

    const batches = await drain(repo);

    expect(batches.length).toBeGreaterThan(1);
    expect(batches.flat()).toEqual(files.map((name) => `new ${name}`));
  });

  it("says that a large file is judged by size and time", async () => {
    const repo = await repoWith("f");
    write(repo, "large.txt", "x".repeat(1024 * 1024 + 1));
    const first = await ask(repo);
    expect(first.limits).toContain("likely");
    const later = new Date(Date.now() + 60_000);
    fs.utimesSync(path.join(repo, "large.txt"), later, later);

    const next = await ask(repo, first.data.token);

    expect(next.file("large.txt", "untracked")).toMatchObject({ state: "changed" });
    expect(next.limits).toContain("over 1 MiB");
    expect(next.limits).toContain("likely");
  });

  it.skipIf(process.platform !== "linux")("names the files whose names are not UTF-8", async () => {
    const repo = await repoWith("f");
    const name = Buffer.concat([Buffer.from(`${repo}/bad-`), Buffer.from([0xff])]);
    fs.writeFileSync(name, "one\n");
    const first = await ask(repo);
    fs.writeFileSync(name, "two\n");

    const next = await ask(repo, first.data.token);

    expect(first.limits).toContain("not UTF-8");
    expect(next.limits).toContain("not UTF-8");
  });

  it("does not call a fetched branch rewritten in a shallow clone", async () => {
    const source = await repoWith("f", "g");
    const clone = gitPath(tempDir(), "shallow");
    git(["clone", "-q", "--depth=1", pathToFileURL(source).href, clone], tempDir());
    await trust(clone);
    const { data } = await ask(clone);
    commit(source, "h", "h\n", "upstream");
    git(["fetch", "-q", "--depth=1"], clone);

    const next = await ask(clone, data.token);

    expect(next.data.refs).toContainEqual(
      expect.objectContaining({ name: "refs/remotes/origin/main", change: "moved" })
    );
    expect(next.data.refs.filter((ref) => ref.change === "rewritten")).toEqual([]);
    expect(next.limits).toContain("shallow clone: older history is missing");
  });

  it("still marks a branch that went back in a shallow clone", async () => {
    const source = await repoWith("f", "g");
    const clone = gitPath(tempDir(), "shallow");
    git(["clone", "-q", "--depth=2", pathToFileURL(source).href, clone], tempDir());
    await trust(clone);
    const { data } = await ask(clone);
    git(["reset", "-q", "--hard", "HEAD~1"], clone);

    const next = await ask(clone, data.token);

    expect(next.data.refs).toMatchObject([
      { name: "refs/heads/main", change: "rewritten", dropped: 1 }
    ]);
  });

  it("removes the expired snapshots of every repository, and nothing else", async () => {
    const repo = await repoWith("f");
    const other = await repoWith("f");
    const { data } = await ask(repo);
    const folder = path.join(cacheDir(), "snapshots");
    const own = path.join(folder, fs.readdirSync(folder)[0]);
    const snapshot = path.join(own, `${data.token}.json`);
    const note = path.join(own, "note.json");
    write(own, "note.json", "{}");
    // A link with the name of a repository folder, to a folder that is not ours.
    const outside = tempDir();
    const theirs = path.join(outside, `${"b".repeat(32)}.json`);
    write(outside, `${"b".repeat(32)}.json`, "{}");
    fs.symlinkSync(outside, path.join(folder, "c".repeat(32)), "junction");
    const old = new Date(Date.now() - (SNAPSHOT_DAYS * 24 + 1) * 3_600_000);
    for (const file of [snapshot, note, theirs]) fs.utimesSync(file, old, old);

    await ask(other);

    expect(fs.existsSync(snapshot)).toBe(false);
    expect(fs.existsSync(note)).toBe(true);
    expect(fs.existsSync(theirs)).toBe(true);
  });

  it("reports moved, new and gone refs, new commits and their files", async () => {
    const repo = await repoWith("f");
    git(["branch", "doomed"], repo);
    git(["update-ref", "refs/remotes/origin/main", "HEAD"], repo);
    const { data } = await ask(repo);
    const before = head(repo);

    commit(repo, "added", "x\n", "second");
    git(["branch", "-D", "doomed"], repo);
    git(["tag", "-a", "-m", "tag", "v1"], repo);
    git(["branch", "at-old", before], repo);
    const next = await ask(repo, data.token);

    expect(next.data.refs.map((ref) => `${ref.change} ${ref.name}`)).toEqual([
      "new refs/heads/at-old",
      "gone refs/heads/doomed",
      "moved refs/heads/main",
      "new refs/tags/v1"
    ]);
    expect(next.data.commits.map((one) => one.subject)).toEqual(["second"]);
    expect(next.data.committed).toEqual([{ path: "added", status: "A" }]);
    expect(next.data.head.from?.oid).toBe(before);
  });

  it("finds commits on a branch that is not checked out", async () => {
    const repo = await repoWith("f");
    const { data } = await ask(repo);
    git(["checkout", "-qb", "topic"], repo);
    commit(repo, "g", "g\n", "on topic");
    git(["checkout", "-q", "main"], repo);

    const next = await ask(repo, data.token);

    expect(next.data.commits.map((one) => one.subject)).toEqual(["on topic"]);
    expect(next.data.committed).toEqual([]);
  });

  it("marks a rewritten branch and counts what it left behind", async () => {
    const repo = await repoWith("f", "g");
    const { data } = await ask(repo);
    git(["reset", "-q", "--hard", "HEAD~1"], repo);
    commit(repo, "h", "h\n", "instead");

    const next = await ask(repo, data.token);

    expect(next.data.refs).toMatchObject([
      { name: "refs/heads/main", change: "rewritten", dropped: 1 }
    ]);
    expect(next.data.commits.map((one) => one.subject)).toEqual(["instead"]);
    expect(next.data.committed).toEqual([
      { path: "g", status: "D" },
      { path: "h", status: "A" }
    ]);
  });

  it(`answers in full after ${SNAPSHOT_DAYS} days and says so`, async () => {
    const repo = await repoWith("f");
    const { data } = await ask(repo);
    vi.useFakeTimers({ toFake: ["Date"] });
    try {
      vi.setSystemTime(Date.now() + (SNAPSHOT_DAYS * 24 + 1) * 60 * 60 * 1000);
      const late = await ask(repo, data.token);
      expect(late.data.full).toBe("the token is expired");
      expect(late.data.commits).toHaveLength(2);
      // The expired snapshot was removed when the new one was written.
      expect((await ask(repo, data.token)).data.full).toContain("unknown here");
    } finally {
      vi.useRealTimers();
    }
  });

  it("does not take another repository's or worktree's token", async () => {
    const repo = await repoWith("f");
    const other = await repoWith("f");
    const { data } = await ask(repo);

    const foreign = await ask(other, data.token);
    expect(foreign.data.full).toContain("unknown here");
    expect(foreign.data.head.from).toBeNull();

    const linked = gitPath(tempDir(), "linked");
    git(["worktree", "add", "-q", "-b", "linked", linked], repo);
    expect((await ask(linked, data.token)).data.full).toBe("the token is of another worktree");
  });

  it("gives two agents their own tokens", async () => {
    const repo = await repoWith("f");
    const one = (await ask(repo)).data.token;
    write(repo, "f", numbered({ 1: "between" }));
    const two = (await ask(repo)).data.token;

    expect((await ask(repo, two)).data.uncommitted).toEqual([]);
    expect((await ask(repo, one)).file("f")).toMatchObject({ state: "new" });
    expect((await ask(repo, one)).file("f")).toMatchObject({ state: "new" });
  });

  it(`keeps ${SNAPSHOTS_PER_REPOSITORY} snapshots of a repository`, async () => {
    const repo = await repoWith("f");
    const { data } = await ask(repo);
    const folder = path.join(cacheDir(), "snapshots");
    const own = path.join(folder, fs.readdirSync(folder)[0]);
    const hourAgo = new Date(Date.now() - 3_600_000);
    fs.utimesSync(path.join(own, `${data.token}.json`), hourAgo, hourAgo);
    for (let i = 0; i < SNAPSHOTS_PER_REPOSITORY; i++) {
      write(own, `${i.toString(16).padStart(32, "0")}.json`, "{}");
    }

    await ask(repo);

    expect(fs.readdirSync(own)).toHaveLength(SNAPSHOTS_PER_REPOSITORY);
    expect(fs.existsSync(path.join(own, `${data.token}.json`))).toBe(false);
  });

  it.skipIf(process.platform === "win32")("writes for its owner only", async () => {
    const repo = await repoWith("f");
    const { data } = await ask(repo);
    const folder = path.join(cacheDir(), "snapshots");
    const own = path.join(folder, fs.readdirSync(folder)[0]);
    expect(fs.statSync(own).mode & 0o777).toBe(0o700);
    expect(fs.statSync(path.join(own, `${data.token}.json`)).mode & 0o777).toBe(0o600);
  });

  it("refuses a token that is not one, and an untrusted repository", async () => {
    const repo = await repoWith("f");
    for (const token of ["../../trusted", "abc", "A".repeat(32)]) {
      expect((await gglJson(["changes", "--since", token], repo)).code, token).toBe(2);
    }
    expect((await gglJson(["changes"], newRepo())).code).toBe(3);
  });

  it("answers in a repository with no commit, then lists its first", async () => {
    const repo = gitPath(tempDir());
    git(["init", "-q"], repo);
    for (const [key, value] of [
      ["core.autocrlf", "false"],
      ["commit.gpgsign", "false"],
      ["user.name", "Test"],
      ["user.email", "test@example.com"]
    ]) {
      git(["config", key, value], repo);
    }
    await trust(repo);
    write(repo, "f", "one\n");
    git(["add", "f"], repo);
    const first = await ask(repo);
    expect(first.data.commits).toEqual([]);
    expect(first.file("f", "staged")).toMatchObject({ state: "new" });

    git(["commit", "-qm", "first"], repo);
    const next = await ask(repo, first.data.token);

    expect(next.data.commits.map((one) => one.subject)).toEqual(["first"]);
    expect(next.data.committed).toEqual([{ path: "f", status: "A" }]);
    expect(next.file("f", "staged")).toMatchObject({ state: "gone" });
  });
});
