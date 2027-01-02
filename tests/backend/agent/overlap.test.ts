// SPDX-License-Identifier: AGPL-3.0-or-later

import * as cp from "node:child_process";
import * as fs from "node:fs";
import * as path from "node:path";

import { describe, expect, it } from "vitest";

import { addChanges, baseRanges, type ChangeSet, meetingLines } from "@/agent/changeSets";
import { type OverlapData, TARGET_LIMIT } from "@/agent/commands/overlap";

import { git, gitPath } from "../helpers";
import { commit, ggl, gglJson, isolate, newRepo, tempDir, trust, write } from "./fixture";

isolate();

const numbered = (changed: Record<number, string> = {}) =>
  Array.from({ length: 30 }, (_, i) => `${changed[i + 1] ?? `line ${i + 1}`}\n`).join("");

/** A trusted repository on `main` with the given files committed. */
async function repoWith(...names: string[]): Promise<string> {
  const repo = newRepo();
  git(["config", "core.autocrlf", "false"], repo);
  for (const name of names) commit(repo, name, numbered());
  await trust(repo);
  return repo;
}

function addWorktree(repo: string, branch: string): string {
  const dir = gitPath(tempDir(), branch.replaceAll("/", "-"));
  git(["worktree", "add", "-q", "-b", branch, dir], repo);
  return dir;
}

async function ask(cwd: string, argv: string[] = []) {
  const { code, envelope } = await gglJson(["overlap", ...argv], cwd);
  expect(envelope.error).toBeNull();
  expect(code).toBe(0);
  const data = envelope.data as OverlapData;
  const one = (name: string) => {
    const found = data.compared.find((item) => item.branch === name);
    if (found === undefined) throw new Error(`${name} was not compared`);
    return found;
  };
  const files = (name: string) =>
    Object.fromEntries(one(name).files.map((file) => [file.path, file]));
  return { data, limits: envelope.limits.join("\n"), one, files };
}

const indexes = (repo: string) =>
  [
    path.join(repo, ".git", "index"),
    ...fs
      .readdirSync(path.join(repo, ".git", "worktrees"))
      .map((name) => path.join(repo, ".git", "worktrees", name, "index"))
  ].map((file) => fs.readFileSync(file));

describe("line ranges", () => {
  it("reads the base side of -U0 hunk headers", () => {
    expect(baseRanges("@@ -3 +3 @@\n@@ -7,0 +8,2 @@\n@@ -10,3 +11,0 @@ x\n")).toEqual([
      { start: 3, end: 3 },
      { start: 8, end: 7 },
      { start: 10, end: 12 }
    ]);
    expect(baseRanges("Binary files a/x and b/x differ\n")).toBeNull();
  });

  it("joins hunks that touch or cross, and no others", () => {
    const at = (start: number, end = start) => ({ start, end });
    expect(meetingLines([at(3)], [at(4)])).toEqual([{ from: 3, to: 4 }]);
    expect(meetingLines([at(3)], [at(5)])).toEqual([]);
    expect(meetingLines([at(8, 7)], [at(8, 7)])).toEqual([{ from: 7, to: 8 }]);
    expect(meetingLines([at(8, 7)], [at(10)])).toEqual([]);
    expect(meetingLines([at(2, 6), at(20)], [at(4), at(5), at(21)])).toEqual([
      { from: 2, to: 6 },
      { from: 20, to: 21 }
    ]);
  });

  it("follows a file through renames", () => {
    const set: ChangeSet = new Map();
    addChanges(set, "committed", [{ path: "b", from: "a" }]);
    addChanges(set, "staged", [{ path: "c", from: "b" }]);
    addChanges(set, "unstaged", [{ path: "c" }]);
    expect([...set.values()]).toEqual([
      { path: "c", from: "a", kinds: ["committed", "staged", "unstaged"] }
    ]);
  });
});

describe("ggl overlap", () => {
  it("finds committed, staged, unstaged and untracked overlap without writing an index", async () => {
    const repo = await repoWith(
      "committed",
      "staged",
      "unstaged",
      "apart",
      "mine only",
      "old name"
    );
    const other = addWorktree(repo, "other");

    commit(other, "committed", numbered({ 5: "theirs" }));
    write(other, "staged", numbered({ 10: "theirs" }));
    git(["add", "staged"], other);
    write(other, "unstaged", numbered({ 15: "theirs" }));
    write(other, "apart", numbered({ 25: "theirs" }));
    git(["mv", "old name", "new name"], other);
    fs.mkdirSync(path.join(other, "new folder"));
    write(other, "new folder/untracked", "theirs\n");

    write(repo, "committed", numbered({ 5: "mine" }));
    commit(repo, "staged", numbered({ 11: "mine" }));
    write(repo, "unstaged", numbered({ 15: "mine" }));
    git(["add", "unstaged"], repo);
    write(repo, "apart", numbered({ 2: "mine" }));
    write(repo, "old name", numbered({ 3: "mine" }));
    fs.mkdirSync(path.join(repo, "new folder"));
    write(repo, "new folder/untracked", "mine\n");
    write(repo, "unshared", "mine\n");
    // Stat-dirty, so that a plain `git status` would refresh the indexes.
    for (const root of [repo, other]) {
      fs.utimesSync(path.join(root, "mine only"), new Date(1000), new Date(1000));
    }
    const before = indexes(repo);

    const { one, files } = await ask(repo);

    expect(one("other")).toMatchObject({ kind: "worktree", shared: 6 });
    const found = files("other");
    expect(found.committed).toMatchObject({
      match: "same path",
      mine: ["unstaged"],
      theirs: ["committed"],
      lines: "likely overlap",
      at: [{ from: 5, to: 5 }]
    });
    expect(found.staged).toMatchObject({
      mine: ["committed"],
      theirs: ["staged"],
      lines: "likely overlap",
      at: [{ from: 10, to: 11 }]
    });
    expect(found.unstaged).toMatchObject({
      mine: ["staged"],
      theirs: ["unstaged"],
      lines: "likely overlap"
    });
    expect(found.apart).toMatchObject({ lines: "apart" });
    expect(found["new folder/untracked"]).toMatchObject({
      mine: ["untracked"],
      theirs: ["untracked"],
      lines: "unknown"
    });
    expect(found["old name"]).toMatchObject({
      theirPath: "new name",
      match: "likely renamed"
    });
    expect(indexes(repo)).toEqual(before);

    const printed = (await ggl(["overlap"], repo)).out;
    expect(printed).toContain("6 shared of 6 changed");
    expect(printed).toContain("lines likely overlap at base 10-11");
  });

  it("compares named branches, and a checked-out one through its worktree", async () => {
    const repo = await repoWith("f", "g");
    git(["checkout", "-q", "-b", "topic"], repo);
    commit(repo, "f", numbered({ 7: "topic" }));
    git(["checkout", "-q", "main"], repo);
    git(["update-ref", "refs/remotes/origin/far", "topic"], repo);
    const held = addWorktree(repo, "held");
    write(held, "g", numbered({ 1: "held" }));
    write(repo, "f", numbered({ 7: "mine" }));
    write(repo, "g", numbered({ 1: "mine" }));

    const { data, one, files, limits } = await ask(repo, [
      "--branches",
      "topic origin/far held main"
    ]);

    expect(data.compared).toHaveLength(3);
    expect(one("topic")).toMatchObject({ kind: "branch", shared: 1, changed: 1 });
    expect(files("topic").f).toMatchObject({ theirs: ["committed"], lines: "likely overlap" });
    expect(one("origin/far").shared).toBe(1);
    expect(one("held")).toMatchObject({ kind: "worktree" });
    expect(files("held").g.theirs).toEqual(["unstaged"]);
    expect(limits).toContain("branch main: it is this worktree's own");

    for (const name of ["nothing", "topic~1", "--all", "HEAD"]) {
      expect((await gglJson(["overlap", "--branches", name], repo)).code, name).toBe(2);
    }
  });

  it("works from a linked worktree and counts its own commits from the merge base", async () => {
    const repo = await repoWith("f", "g");
    const other = addWorktree(repo, "other");
    commit(repo, "g", numbered({ 1: "main moved on" }));
    commit(other, "f", numbered({ 1: "other" }));

    const { one } = await ask(other);

    // Main changed only g since the two parted, and this worktree only f.
    expect(one("main")).toMatchObject({ changed: 1, shared: 0 });
  });

  it("compares only uncommitted work of a branch with no common commit", async () => {
    const repo = await repoWith("f");
    const orphan = gitPath(tempDir(), "orphan");
    git(["worktree", "add", "-q", "--detach", orphan], repo);
    git(["checkout", "-q", "--orphan", "orphan"], orphan);
    git(["commit", "-qm", "unrelated"], orphan);
    write(orphan, "f", numbered({ 1: "theirs" }));
    write(repo, "f", numbered({ 1: "mine" }));

    const { files, limits, one } = await ask(repo);

    expect(one("orphan").base).toBeNull();
    expect(files("orphan").f).toMatchObject({ theirs: ["unstaged"], lines: "unknown" });
    expect(limits).toContain("no common commit");
  });

  it("gives no lines for a binary file or one that both add", async () => {
    const repo = await repoWith("f");
    fs.writeFileSync(path.join(repo, "bin"), Buffer.from([0, 1]));
    git(["add", "bin"], repo);
    git(["commit", "-qm", "bin"], repo);
    const other = addWorktree(repo, "other");
    for (const [root, byte] of [
      [repo, 2],
      [other, 3]
    ] as const) {
      fs.writeFileSync(path.join(root, "bin"), Buffer.from([0, byte]));
      write(root, "added", `${byte}\n`);
      git(["add", "added", "bin"], root);
    }

    const { files } = await ask(repo);

    expect(files("other").bin.lines).toBe("unknown");
    expect(files("other").added.lines).toBe("unknown");
  });

  it("names missing, locked and replaced worktrees in limits", async () => {
    const repo = await repoWith("f");
    const locked = addWorktree(repo, "locked");
    git(["worktree", "lock", "--reason", "in use", locked], repo);
    const gone = addWorktree(repo, "gone");
    fs.rmSync(gone, { recursive: true, force: true });
    const away = addWorktree(repo, "away");
    git(["worktree", "lock", away], repo);
    fs.rmSync(away, { recursive: true, force: true });
    // Inside the main work tree, without its `.git` file: Git would answer for main.
    const replaced = path.join(repo, "replaced");
    git(["worktree", "add", "-q", "-b", "replaced", replaced], repo);
    fs.rmSync(path.join(replaced, ".git"));

    const { data, limits } = await ask(repo, ["--branches", "gone"]);

    expect(data.compared.map((one) => `${one.kind} ${one.branch}`).sort()).toEqual([
      "branch gone",
      "worktree locked"
    ]);
    expect(limits).toContain("locked: in use; compared all the same");
    expect(limits).toMatch(/gone: not compared: its folder is missing/);
    expect(limits).toMatch(/away \(locked\): not compared/);
    expect(limits).toMatch(/replaced: not compared/);
  });

  it(`compares at most ${TARGET_LIMIT} and names the rest`, async () => {
    const repo = await repoWith("f");
    const names = Array.from({ length: TARGET_LIMIT }, (_, i) => `b${i}`);
    for (const name of names) git(["branch", name], repo);
    addWorktree(repo, "extra");

    const { data, limits } = await ask(repo, ["--branches", names.join(" ")]);

    expect(data.compared).toHaveLength(TARGET_LIMIT);
    expect(limits).toContain(`compared ${TARGET_LIMIT} of ${TARGET_LIMIT + 1}; left out:`);
    const many = [...names, "one-more"].join(" ");
    expect((await gglJson(["overlap", "--branches", many], repo)).code).toBe(2);
  });

  it("answers in a repository with no commit, and refuses an untrusted or bare one", async () => {
    const unborn = gitPath(tempDir());
    git(["init", "-q"], unborn);
    await trust(unborn);
    expect((await ask(unborn)).data.compared).toEqual([]);

    expect((await gglJson(["overlap"], newRepo())).code).toBe(3);
    const bare = gitPath(tempDir(), "bare.git");
    cp.execFileSync("git", ["init", "-q", "--bare", bare]);
    await trust(bare);
    expect((await gglJson(["overlap"], bare)).code).toBe(2);
  });
});
