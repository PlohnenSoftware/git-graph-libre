// SPDX-License-Identifier: AGPL-3.0-or-later

import { execFileSync } from "node:child_process";
import * as fs from "node:fs";
import * as path from "node:path";
import { pathToFileURL } from "node:url";

import { describe, expect, it, vi } from "vitest";

import { createLostCommand, LOST_PAGE, type LostData } from "@/agent/commands/lost";
import { resolveGitBinary } from "@/agent/git";

import { git, gitPath } from "../helpers";
import { commit, ggl, gglJson, isolate, newRepo, tempDir, trust, write } from "./fixture";

isolate();

async function lost(repo: string, args: string[] = []) {
  const { code, envelope } = await gglJson(["lost", ...args], repo);
  expect(envelope.error).toBeNull();
  expect(code).toBe(0);
  return { data: envelope.data as LostData, limits: envelope.limits.join("\n") };
}

const subjects = (data: LostData) => data.commits.map((entry) => entry.subject).sort();
const oidOf = (repo: string, rev: string) =>
  execFileSync("git", ["rev-parse", rev], { cwd: repo, encoding: "utf8" }).trim();
const head = (repo: string) => oidOf(repo, "HEAD");
const oids = async (repo: string, args: string[] = []) =>
  (await lost(repo, args)).data.commits.map((entry) => entry.oid);

/** A reset-away commit, an amended commit and a dropped stash with an untracked file. */
async function work() {
  const repo = newRepo();
  commit(repo, "base", "base\n", "base");
  commit(repo, "reset-file", "r\n", "reset away");
  const reset = head(repo);
  git(["reset", "-q", "--hard", "HEAD~1"], repo);
  commit(repo, "amend-file", "a\n", "before amend");
  const amended = head(repo);
  git(["commit", "-q", "--amend", "-m", "after amend"], repo);
  write(repo, "base", "stashed edit\n");
  write(repo, "extra", "untracked\n");
  git(["stash", "push", "-q", "-u", "-m", "dropped one"], repo);
  const stash = oidOf(repo, "stash@{0}");
  git(["stash", "drop", "-q"], repo);
  await trust(repo);
  return { repo, reset, amended, stash };
}

describe("ggl lost", () => {
  it("finds a reset-away commit, an amended commit and a dropped stash", async () => {
    const { repo, reset, amended, stash } = await work();
    const { data, limits } = await lost(repo);

    const by = new Map(data.commits.map((entry) => [entry.oid, entry]));
    expect(data.commits).toHaveLength(3);
    expect(by.get(reset)).toMatchObject({
      kind: "commit",
      keptBy: "reflog",
      subject: "reset away",
      author: expect.any(String),
      files: [{ status: "A", path: "reset-file" }],
      recover: `git branch lost-${reset.slice(0, 8)} ${reset}`
    });
    expect(by.get(amended)).toMatchObject({ keptBy: "reflog", subject: "before amend" });
    expect(by.get(amended)?.reflog?.message).toContain("commit: before amend");
    expect(by.get(stash)).toMatchObject({
      kind: "stash",
      keptBy: "nothing",
      recover: `git stash apply ${stash}`
    });
    expect(by.get(stash)?.files).toEqual([
      { status: "M", path: "base" },
      { status: "A", path: "extra" }
    ]);
    expect(limits).toContain("only what Git still has");
  });

  it("filters by path, by message and by time", async () => {
    const { repo, reset, amended, stash } = await work();
    const only = async (args: string[]) => (await lost(repo, args)).data.commits.map((c) => c.oid);

    expect(await only(["--path=reset-file"])).toEqual([reset]);
    expect(await only(["--path=amend-file"])).toEqual([amended]);
    expect(await only(["--path=extra"])).toEqual([stash]);
    expect(await only(["--message=RESET AW"])).toEqual([reset]);
    expect(await only(["--message=before amend"])).toEqual([amended]);
    expect(await only(["--message=dropped one"])).toEqual([stash]);
    expect(await only(["--since=2000-01-01", "--until=2999-01-01"])).toHaveLength(3);
    expect(await only(["--since=2999-01-01"])).toEqual([]);
    expect(await only(["--until=2000-01-01T00:00Z"])).toEqual([]);
  });

  it("lists the stashes that are still kept, and never a branch's commits", async () => {
    const repo = newRepo();
    commit(repo, "f", "one\n", "base");
    write(repo, "f", "two\n");
    git(["stash", "push", "-q", "-m", "older"], repo);
    write(repo, "f", "three\n");
    git(["stash", "push", "-q", "-m", "newer"], repo);
    await trust(repo);

    const { data } = await lost(repo);
    expect(subjects(data)).toEqual(["On main: newer", "On main: older"]);
    expect(data.commits.map((entry) => entry.keptBy)).toEqual(["stash list", "stash list"]);
  });

  it("does not call another worktree's detached HEAD lost", async () => {
    const repo = newRepo();
    commit(repo, "f", "one\n", "base");
    const other = `${repo}-other`;
    git(["worktree", "add", "-q", "--detach", other], repo);
    commit(other, "g", "g\n", "detached work");
    await trust(repo);

    expect((await lost(repo)).data.commits).toEqual([]);
    git(["worktree", "remove", "--force", other], repo);
  });

  it("answers for a repository with no commit", async () => {
    const repo = newRepo();
    await trust(repo);
    expect((await lost(repo)).data).toEqual({ commits: [], nextCursor: null });
  });

  it("says when the scan was cut, and still gives what the reflog holds", async () => {
    const { repo, reset } = await work();
    const answer = await createLostCommand(1).run(
      {
        cwd: repo,
        gitBinary: resolveGitBinary(undefined),
        isTerminal: false,
        ask: () => Promise.resolve("")
      },
      {}
    );

    expect(answer.limits.join("\n")).toContain("the scan was cut");
    expect((answer.data as LostData).commits.map((entry) => entry.oid)).toContain(reset);
  });

  it("pages with a cursor, and refuses it once the results moved", async () => {
    const repo = newRepo();
    commit(repo, "f", "base\n", "base");
    const total = LOST_PAGE + 2;
    for (let i = 0; i < total; i++) commit(repo, `f${i}`, "x\n", `lost ${i}`);
    git(["reset", "-q", "--hard", `HEAD~${total}`], repo);
    await trust(repo);

    const first = await lost(repo);
    expect(first.data.commits).toHaveLength(LOST_PAGE);
    const cursor = first.data.nextCursor ?? "";
    const second = await lost(repo, [`--cursor=${cursor}`]);
    expect(second.data.commits).toHaveLength(2);
    expect(second.data.nextCursor).toBeNull();

    const { code, envelope } = await gglJson(["lost", "--message=1", `--cursor=${cursor}`], repo);
    expect(code).toBe(2);
    expect(envelope.error?.message).toContain("changed since this cursor");
  });

  it("does not call a commit lost that any ref still holds", async () => {
    const repo = newRepo();
    commit(repo, "f", "one\n", "base");
    commit(repo, "kept-file", "k\n", "held by another ref");
    git(["update-ref", "refs/keep/one", "HEAD"], repo);
    git(["reset", "-q", "--hard", "HEAD~1"], repo);
    commit(repo, "gone-file", "g\n", "really lost");
    const gone = head(repo);
    git(["reset", "-q", "--hard", "HEAD~1"], repo);
    git(["notes", "add", "-m", "a note"], repo);
    await trust(repo);

    expect(await oids(repo)).toEqual([gone]);
  });

  it("finds a stash that only refs/stash holds, its reflog being gone", async () => {
    const repo = newRepo();
    commit(repo, "f", "one\n", "base");
    write(repo, "f", "two\n");
    git(["stash", "push", "-q", "-m", "no reflog"], repo);
    const stash = oidOf(repo, "refs/stash");
    git(["reflog", "expire", "--expire=now", "--all"], repo);
    await trust(repo);

    const { data } = await lost(repo);
    expect(data.commits).toMatchObject([
      { oid: stash, kind: "stash", keptBy: "stash ref", recover: `git stash apply ${stash}` }
    ]);
  });

  it("finds a path however it is spelled", async () => {
    const repo = newRepo();
    commit(repo, "f", "one\n", "base");
    fs.mkdirSync(path.join(repo, "src"));
    commit(repo, "src/x", "x\n", "lost in a folder");
    const gone = head(repo);
    git(["reset", "-q", "--hard", "HEAD~1"], repo);
    await trust(repo);

    const spellings = ["src/x", "./src/x", "src//x", "src/./x", "src/", "./src", "."];
    if (process.platform === "win32") spellings.push("src\\x", ".\\src\\x", "src\\");
    for (const spelling of spellings) {
      expect(await oids(repo, [`--path=${spelling}`]), spelling).toEqual([gone]);
    }
    for (const outside of ["", "../src/x", "src/../../x", `${repo}/src/x`]) {
      const { code } = await gglJson(["lost", `--path=${outside}`], repo);
      expect(code, outside).toBe(2);
    }
  });

  // Windows takes a backslash as a separator, so no file name can hold one there.
  it.skipIf(process.platform === "win32")("keeps a backslash in a file name", async () => {
    const repo = newRepo();
    commit(repo, "f", "one\n", "base");
    commit(repo, "a\\b", "x\n", "lost backslash");
    const gone = head(repo);
    git(["reset", "-q", "--hard", "HEAD~1"], repo);
    await trust(repo);

    expect(await oids(repo, ["--path=a\\b"])).toEqual([gone]);
    expect(await oids(repo, ["--path=a/b"])).toEqual([]);
  });

  it("answers in a partial clone without fetching, and without renames", async () => {
    const source = newRepo();
    git(["config", "uploadpack.allowFilter", "true"], source);
    const text = "line\n".repeat(50);
    commit(source, "old", text);
    git(["mv", "old", "new"], source);
    commit(source, "new", `${text}more\n`, "renamed");
    const partial = gitPath(tempDir(), "partial");
    git(["clone", "-q", "--filter=blob:none", pathToFileURL(source).href, partial], tempDir());
    const renamed = head(partial);
    // The branch is force-pushed, so only the clone's reflog holds the rename.
    git(["reset", "-q", "--hard", "HEAD~1"], source);
    commit(source, "other", "o\n");
    git(["fetch", "-q"], partial);
    git(["reset", "-q", "--soft", "origin/main"], partial);
    const missing = () =>
      execFileSync("git", ["rev-list", "--objects", "--all", "--reflog", "--missing=print"], {
        cwd: partial,
        encoding: "utf8"
      })
        .split("\n")
        .filter((line) => line.startsWith("?"));
    const before = missing();
    expect(before).not.toEqual([]);
    await trust(partial);

    const { data, limits } = await lost(partial);
    expect(data.commits.find((entry) => entry.oid === renamed)?.files).toEqual([
      { status: "A", path: "new" },
      { status: "D", path: "old" }
    ]);
    expect(limits).toContain("renames are not detected");
    expect(await oids(partial, ["--path=old"])).toContain(renamed);
    expect(missing()).toEqual(before);
  });

  it("names what git fsck found wrong", async () => {
    const repo = newRepo();
    commit(repo, "gone", "content of the missing blob\n", "base");
    const blob = oidOf(repo, "HEAD:gone");
    const object = path.join(repo, ".git", "objects", blob.slice(0, 2), blob.slice(2));
    fs.chmodSync(object, 0o600);
    fs.rmSync(object);
    await trust(repo);

    const { limits } = await lost(repo);
    expect(limits).toMatch(new RegExp(`git fsck .*: missing blob ${blob}`));
  });

  it("leaves out what was committed before or after the time asked for", async () => {
    const repo = newRepo();
    commit(repo, "f", "one\n", "base");
    const at = (date: string, name: string) => {
      vi.stubEnv("GIT_COMMITTER_DATE", date);
      commit(repo, name, "x\n", name);
      vi.stubEnv("GIT_COMMITTER_DATE", undefined);
      const oid = head(repo);
      git(["reset", "-q", "--hard", "HEAD~1"], repo);
      return oid;
    };
    const early = at("2020-03-01T12:00:00Z", "early");
    const late = at("2021-03-01T12:00:00Z", "late");
    await trust(repo);

    expect(await oids(repo, ["--since=2021-01-01"])).toEqual([late]);
    expect(await oids(repo, ["--until=2020-12-31"])).toEqual([early]);
    // A day counts whole, and a time counts to the second.
    expect(await oids(repo, ["--since=2020-03-01", "--until=2020-03-01"])).toEqual([early]);
    expect(await oids(repo, ["--until=2020-03-01T11:59:59Z"])).toEqual([]);
    expect(await oids(repo, ["--since=2021-03-01T12:00:01Z"])).toEqual([]);
  });

  it("refuses a date that no calendar has", async () => {
    const repo = newRepo();
    await trust(repo);
    for (const date of ["2026-02-31", "2025-02-29T10:00Z", "2026-04-31T00:00:00+02:00"]) {
      for (const name of ["since", "until"]) {
        const { code } = await gglJson(["lost", `--${name}=${date}`], repo);
        expect(code, `${name} ${date}`).toBe(2);
      }
    }
    expect((await gglJson(["lost", "--since=2024-02-29"], repo)).code).toBe(0);
  });

  it("refuses a time it cannot read, and prints text", async () => {
    const { repo, reset } = await work();
    const bad = await gglJson(["lost", "--since=yesterday"], repo);
    expect(bad.code).toBe(2);

    const { out, code } = await ggl(["lost", "--path=reset-file"], repo);
    expect(code).toBe(0);
    expect(out).toContain(`recover: git branch lost-${reset.slice(0, 8)} ${reset}`);
  });
});
