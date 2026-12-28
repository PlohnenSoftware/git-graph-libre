// SPDX-License-Identifier: AGPL-3.0-or-later

import * as cp from "node:child_process";
import * as fs from "node:fs";
import * as path from "node:path";

import { describe, expect, it } from "vitest";

import {
  CONFLICT_LIMIT,
  type ConflictData,
  parseUnmerged,
  SIDE_COMMIT_LIMIT
} from "@/agent/commands/conflictPacket";
import { ANSWER_LIMIT_BYTES } from "@/agent/envelope";

import { git } from "../helpers";
import { commit, ggl, gglJson, isolate, newRepo, trust, write } from "./fixture";

isolate();

const output = (args: string[], cwd: string) =>
  cp.execFileSync("git", args, { cwd, encoding: "utf8" }).trim();

const oid = (repo: string, revision: string) => output(["rev-parse", revision], repo);

/** Runs a Git command that is expected to stop on a conflict. */
function stops(repo: string, ...args: string[]): void {
  const result = cp.spawnSync("git", args, { cwd: repo, stdio: "pipe" });
  expect(result.status).not.toBe(0);
}

async function packet(repo: string, args: string[] = []) {
  const { code, envelope, out } = await gglJson(["conflict-packet", ...args], repo);
  expect(envelope.error).toBeNull();
  expect(code).toBe(0);
  return { data: envelope.data as ConflictData, limits: envelope.limits, out };
}

/** `main` and `side` change `f` from a shared commit; `main` is checked out. */
async function diverged(base = "base\n", ours = "main\n", other = "side\n"): Promise<string> {
  const repo = newRepo();
  commit(repo, "f", base, "base");
  git(["branch", "side"], repo);
  commit(repo, "f", ours, "on main");
  git(["checkout", "side"], repo);
  commit(repo, "f", other, "on side");
  git(["checkout", "main"], repo);
  await trust(repo);
  return repo;
}

const subjects = (side: ConflictData["incoming"]) => side?.commits.map((entry) => entry.subject);

describe("ggl conflict-packet", () => {
  it("names both sides of a merge and lists the commits behind each", async () => {
    const repo = await diverged();
    stops(repo, "merge", "side");
    const { data } = await packet(repo);

    expect(data.operation).toEqual({ kind: "merge" });
    expect(data.base).toBe(oid(repo, "main~1"));
    expect(data.current).toMatchObject({
      commit: oid(repo, "main"),
      branches: ["main"],
      description: "branch main"
    });
    expect(data.incoming).toMatchObject({
      commit: oid(repo, "side"),
      branches: ["side"],
      description: "branch side"
    });
    expect(subjects(data.current)).toEqual(["on main"]);
    expect(subjects(data.incoming)).toEqual(["on side"]);
    expect(data.conflicted).toBe(1);
    expect(data.files).toEqual([
      {
        path: "f",
        kind: "modify/modify",
        deletedBy: null,
        binary: false,
        base: { oid: oid(repo, "main~1:f"), mode: "100644", size: 5 },
        current: { oid: oid(repo, "main:f"), mode: "100644", size: 5 },
        incoming: { oid: oid(repo, "side:f"), mode: "100644", size: 5 }
      }
    ]);
    expect(data.steps).toEqual([
      "edit each file, then git add <file>, or git rm <file> to delete it",
      "continue: git merge --continue",
      "abort: git merge --abort"
    ]);
  });

  it.each(["--merge", "--apply"])(
    "names a rebase's sides by branch, not by who is rebasing (%s)",
    async (backend) => {
      const repo = await diverged();
      git(["checkout", "side"], repo);
      stops(repo, "rebase", backend, "main");
      const { data, out } = await packet(repo);

      expect(data.operation).toMatchObject({ kind: "rebase", branch: "side" });
      expect(data.base).toBe(oid(repo, "side~1"));
      expect(data.current).toMatchObject({
        commit: oid(repo, "main"),
        description: "the new base, branch main, with the commits already replayed onto it"
      });
      expect(data.incoming).toMatchObject({
        commit: oid(repo, "side"),
        branches: ["side"],
        description: `commit ${oid(repo, "side").slice(0, 10)} of branch side, being replayed`
      });
      expect(subjects(data.current)).toEqual(["on main"]);
      expect(subjects(data.incoming)).toEqual(["on side"]);
      expect(data.files[0].current?.oid).toBe(oid(repo, "main:f"));
      expect(data.files[0].incoming?.oid).toBe(oid(repo, "side:f"));
      expect(data.steps).toContain("skip this one: git rebase --skip");
      expect(out).not.toMatch(/\b(ours|theirs)\b/);
    }
  );

  it("describes a cherry-pick", async () => {
    const repo = await diverged();
    stops(repo, "cherry-pick", "side");
    const { data } = await packet(repo);

    expect(data.operation).toEqual({ kind: "cherry-pick" });
    expect(data.base).toBe(oid(repo, "side~1"));
    expect(data.incoming).toMatchObject({
      commit: oid(repo, "side"),
      description: `commit ${oid(repo, "side").slice(0, 10)}, being cherry-picked`
    });
    expect(subjects(data.incoming)).toEqual(["on side"]);
    expect(data.steps).toContain("continue: git cherry-pick --continue");
  });

  it("describes a revert as going back to the parent", async () => {
    const repo = await diverged();
    commit(repo, "f", "later\n", "later");
    stops(repo, "revert", "--no-edit", "HEAD~1");
    const { data } = await packet(repo);
    const reverted = oid(repo, "HEAD~1");

    expect(data.operation).toEqual({ kind: "revert" });
    expect(data.base).toBe(reverted);
    expect(data.incoming).toMatchObject({
      commit: oid(repo, "HEAD~2"),
      description: `the state before commit ${reverted.slice(0, 10)}, which is being reverted`
    });
    expect(subjects(data.current)).toEqual(["later"]);
    expect(subjects(data.incoming)).toEqual(["on main"]);
    expect(data.files[0].incoming?.oid).toBe(oid(repo, "HEAD~2:f"));
    expect(data.steps).toContain("abort: git revert --abort");
  });

  it("says which side deleted a file the other changed", async () => {
    const repo = await diverged();
    git(["rm", "-q", "f"], repo);
    git(["commit", "-qm", "drop f"], repo);
    stops(repo, "merge", "side");
    const { data } = await packet(repo);

    expect(data.files).toMatchObject([
      { path: "f", kind: "delete/modify", deletedBy: "current", current: null }
    ]);
  });

  it("marks a binary conflict and gives no contents for it", async () => {
    const repo = await diverged("a\0base", "a\0main", "a\0side");
    stops(repo, "merge", "side");
    const { data } = await packet(repo, ["--contents"]);

    expect(data.files).toMatchObject([{ path: "f", kind: "modify/modify", binary: true }]);
    for (const stage of [data.files[0].base, data.files[0].current, data.files[0].incoming]) {
      expect(stage).not.toHaveProperty("content");
    }
  });

  it("gives contents on request, in pieces that fit", async () => {
    const body = (mark: string) =>
      Array.from({ length: 600 }, (_, i) => `${mark}\tline ${i} ${"x".repeat(20)}`).join("\n");
    const repo = await diverged(body("base"), body("main"), body("side"));
    stops(repo, "merge", "side");

    const plain = await packet(repo);
    expect(plain.data.files[0].current).not.toHaveProperty("content");

    const first = await packet(repo, ["--contents"]);
    const content = first.data.files[0].current?.content;
    expect(content).toMatchObject({ fromLine: 1, totalLines: 600, crlf: false });
    expect(content?.lines[0]).toBe(`main\tline 0 ${"x".repeat(20)}`);
    expect(content?.nextLine).toBe((content?.lines.length ?? 0) + 1);
    expect(first.limits).toContain("contents: cut; ask again with path and from-line = nextLine");
    expect(Buffer.byteLength(first.out)).toBeLessThanOrEqual(ANSWER_LIMIT_BYTES);

    const next = await packet(repo, [
      "--contents",
      "--path",
      "f",
      `--from-line=${content?.nextLine}`
    ]);
    expect(next.data.files[0].current?.content?.lines[0]).toContain(
      `line ${content?.lines.length} `
    );
    const { out } = await ggl(["conflict-packet", "--contents"], repo);
    expect(out).toContain("    1| base    line 0 ");
  });

  it("describes an added-by-both file and a patch that did not apply", async () => {
    const repo = await diverged();
    git(["checkout", "-q", "side"], repo);
    commit(repo, "new", "side\n", "add on side");
    const patch = `${output(["format-patch", "--stdout", "-1"], repo)}\n`;
    git(["checkout", "-q", "main"], repo);
    commit(repo, "new", "main\n", "add on main");
    write(path.join(repo, ".git"), "add.patch", patch);
    stops(repo, "am", "-3", ".git/add.patch");
    const { data, limits } = await packet(repo);

    expect(data.operation).toMatchObject({ kind: "am" });
    expect(data.files).toMatchObject([{ path: "new", kind: "add/add", base: null }]);
    expect(data.incoming).toMatchObject({ commit: null, description: "the patch being applied" });
    expect(data.steps).toContain("continue: git am --continue");
    expect(limits).toContain("base and incoming commits: not known from the repository's state");
  });

  it("reports conflicts that no operation owns", async () => {
    const repo = await diverged();
    write(repo, "f", "stashed\n");
    git(["stash", "-q"], repo);
    commit(repo, "f", "moved on\n", "move on");
    stops(repo, "stash", "pop");
    const { data } = await packet(repo);

    expect(data.operation).toBeNull();
    expect(data.incoming).toBeNull();
    // Without a base, plain history is not offered as what is behind a side.
    expect(data.current.commits).toEqual([]);
    expect(data.files).toMatchObject([{ path: "f" }]);
    expect(data.steps).toContain("there is no operation to continue or abort");
  });

  it("says when there is nothing to resolve", async () => {
    const repo = await diverged();
    const { data, limits } = await packet(repo);
    expect(data).toMatchObject({ operation: null, conflicted: 0, files: [], steps: [] });
    expect(limits).toEqual([]);
    expect((await ggl(["conflict-packet"], repo)).out).toContain(
      "operation: none\nconflicted files: 0"
    );
  });

  it("keeps the next step when every conflict is resolved", async () => {
    const repo = await diverged();
    stops(repo, "merge", "side");
    write(repo, "f", "both\n");
    git(["add", "f"], repo);
    const { data } = await packet(repo);
    expect(data).toMatchObject({ conflicted: 0, files: [] });
    expect(data.steps).toEqual(["continue: git merge --continue", "abort: git merge --abort"]);
  });

  it("cuts long lists and says so", async () => {
    const repo = newRepo();
    const names = Array.from({ length: CONFLICT_LIMIT + 2 }, (_, i) => `f${i}`);
    const change = (content: string, message: string) => {
      for (const name of names) write(repo, name, content);
      git(["add", "."], repo);
      git(["commit", "-qm", message], repo);
    };
    change("base\n", "base");
    git(["branch", "side"], repo);
    change("main\n", "main");
    git(["checkout", "-q", "side"], repo);
    change("side\n", "side");
    for (let i = 0; i < SIDE_COMMIT_LIMIT; i++) {
      git(["commit", "-q", "--allow-empty", "-m", `more ${i}`], repo);
    }
    git(["checkout", "-q", "main"], repo);
    await trust(repo);
    stops(repo, "merge", "side");
    const { data, limits } = await packet(repo, ["--contents"]);

    expect(data.conflicted).toBe(CONFLICT_LIMIT + 2);
    expect(data.files).toHaveLength(CONFLICT_LIMIT);
    expect(data.incoming?.commits).toHaveLength(SIDE_COMMIT_LIMIT);
    expect(limits).toContain(
      `files: ${CONFLICT_LIMIT} of ${CONFLICT_LIMIT + 2} shown; name one with path`
    );
    expect(limits).toContainEqual(expect.stringContaining("incoming commits: "));
  });

  it("takes a path as a name, never as a pattern or an option", async () => {
    const repo = await diverged();
    stops(repo, "merge", "side");
    for (const wanted of ["*", "--stage", "../f"]) {
      const { code, envelope } = await gglJson(["conflict-packet", `--path=${wanted}`], repo);
      expect(code).toBe(2);
      expect(envelope.error?.message).toContain("Not a conflicted file");
    }
  });

  it.each([
    [["--from-line", "2"]],
    [["--contents", "--from-line", "0"]],
    [["--contents", "--from-line", "1x"]]
  ])("refuses %j", async (args) => {
    const { code } = await gglJson(["conflict-packet", ...args], await diverged());
    expect(code).toBe(2);
  });

  it("refuses an untrusted repository", async () => {
    const { code } = await gglJson(["conflict-packet"], newRepo());
    expect(code).toBe(3);
  });

  it("changes nothing", async () => {
    const repo = await diverged();
    stops(repo, "merge", "side");
    const state = () => [
      fs.readFileSync(path.join(repo, ".git", "index")),
      fs.readFileSync(path.join(repo, "f"), "utf8"),
      fs.readdirSync(path.join(repo, ".git")).sort()
    ];
    const before = state();
    await packet(repo, ["--contents"]);
    expect(state()).toEqual(before);
  });

  it("answers inside a batch", async () => {
    const repo = await diverged();
    stops(repo, "merge", "side");
    const questions = JSON.stringify([{ command: "conflict-packet", contents: true }]);
    const { envelope } = await gglJson(["batch", "--questions", questions], repo);
    expect(envelope.data).toMatchObject({
      answers: [{ ok: true, data: { conflicted: 1 } }]
    });
  });
});

describe("parseUnmerged", () => {
  it("groups the stages of a path, tabs and line breaks included", () => {
    const record = (stage: number) => `100644 ${"a".repeat(40)} ${stage}\ta\tb\nc`;
    expect(parseUnmerged(`${record(1)}\0${record(3)}\0`)).toEqual([
      {
        path: "a\tb\nc",
        stages: {
          base: { mode: "100644", oid: "a".repeat(40) },
          incoming: { mode: "100644", oid: "a".repeat(40) }
        }
      }
    ]);
  });
});
