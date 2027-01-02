// SPDX-License-Identifier: AGPL-3.0-or-later

import { describe, expect, it } from "vitest";

import {
  COMMIT_PAGE,
  createSearchCommand,
  MATCH_PAGE,
  type SearchData
} from "@/agent/commands/search";
import { resolveGitBinary } from "@/agent/git";

import { git } from "../helpers";
import { commit, ggl, gglJson, isolate, newRepo, trust, write } from "./fixture";

isolate();

async function search(repo: string, args: string[]) {
  const { code, envelope, out } = await gglJson(["search", ...args], repo);
  expect(envelope.error).toBeNull();
  expect(code).toBe(0);
  return { data: envelope.data as SearchData, limits: envelope.limits, out };
}

const subjects = (data: SearchData) => data.commits?.map((entry) => entry.subject);

/** Adds `needle`, moves it, edits its line and removes it. */
async function history(): Promise<string> {
  const repo = newRepo();
  commit(repo, "f", "one\nneedle()\ntwo\n", "add");
  commit(repo, "f", "needle()\none\ntwo\n", "move");
  commit(repo, "f", "needle(); // why\none\ntwo\n", "comment");
  commit(repo, "f", "one\ntwo\n", "remove");
  await trust(repo);
  return repo;
}

describe("ggl search", () => {
  it("finds the commits that added or removed a text, with the files that did", async () => {
    const repo = await history();
    const { data, limits } = await search(repo, ["needle"]);

    expect(data.mode).toBe("changes");
    expect(data.rev).toBeNull();
    expect(subjects(data)).toEqual(["remove", "add"]);
    expect(data.commits?.[0].files).toEqual([{ status: "M", path: "f" }]);
    expect(limits.join("\n")).toContain("merge commits are not looked into");
  });

  it("finds every commit that changed a line with the text, as a fixed string", async () => {
    const repo = await history();
    const { data } = await search(repo, ["needle()", "--in", "lines"]);
    expect(subjects(data)).toEqual(["remove", "comment", "add"]);

    expect(subjects((await search(repo, ["n..dle", "--in=lines"])).data)).toEqual([]);
    expect(subjects((await search(repo, ["n..dle", "--in=lines", "--regex"])).data)).toHaveLength(
      3
    );
    expect(subjects((await search(repo, ["n..dle"])).data)).toEqual([]);
    expect(subjects((await search(repo, ["n..dle", "--regex"])).data)).toEqual(["remove", "add"]);
  });

  it("takes text that starts with - or holds regex characters as text", async () => {
    const repo = newRepo();
    commit(repo, "f", "--all -x (a+b){2}|^$?*.[c]\\\n", "odd");
    await trust(repo);

    for (const text of ["--all", "-x", "(a+b){2}|^$?*.[c]\\"]) {
      for (const mode of ["changes", "lines"]) {
        const { data } = await search(repo, [`--text=${text}`, `--in=${mode}`]);
        expect(subjects(data), `${mode} ${text}`).toEqual(["odd"]);
      }
      const { data } = await search(repo, [`--text=${text}`, "--in=code"]);
      expect(data.matches, `code ${text}`).toHaveLength(1);
    }
  });

  it("does not search refs under refs/ggl/", async () => {
    const repo = await history();
    git(["checkout", "-q", "-b", "temp"], repo);
    commit(repo, "g", "hidden-text\n", "hidden");
    git(["update-ref", "refs/ggl/kept", "HEAD"], repo);
    git(["checkout", "-q", "main"], repo);
    git(["branch", "-q", "-D", "temp"], repo);

    expect((await search(repo, ["hidden-text"])).data.commits).toEqual([]);
    for (const rev of ["refs/ggl/kept", "ggl/kept~0"]) {
      const { code, envelope } = await gglJson(["search", "needle", "--rev", rev], repo);
      expect(code).toBe(2);
      expect(envelope.error?.message).toBe("refs/ggl/ is not searched.");
    }
  });

  it("searches the code of one revision", async () => {
    const repo = await history();
    write(repo, "f", "needle only on disk\n");

    const old = await search(repo, ["needle", "--in=code", "--rev=HEAD~1"]);
    expect(old.data.matches).toEqual([{ path: "f", line: 1, text: "needle(); // why" }]);
    expect((await search(repo, ["needle", "--in=code"])).data.matches).toEqual([]);
  });

  it("follows one file through a rename", async () => {
    const repo = newRepo();
    commit(repo, "old", "a\nb\nc\nd\n", "born");
    git(["mv", "old", "new"], repo);
    git(["commit", "-qm", "renamed"], repo);
    commit(repo, "new", "a\nb\nc\nd\ne\n", "grown");
    await trust(repo);

    const { data, limits } = await search(repo, ["--path=new"]);
    expect(data.mode).toBe("file");
    expect(subjects(data)).toEqual(["grown", "renamed", "born"]);
    expect(data.commits?.[1].files).toEqual([{ status: "R", path: "new", from: "old" }]);
    expect(limits.join("\n")).toContain("renames are followed");
  });

  it("limits a history search to a path", async () => {
    const repo = newRepo();
    commit(repo, "a", "word\n", "in a");
    commit(repo, "b", "word\n", "in b");
    await trust(repo);

    expect(subjects((await search(repo, ["word", "--path=a"])).data)).toEqual(["in a"]);
    expect((await search(repo, ["word", "--in=code", "--path=b"])).data.matches).toEqual([
      { path: "b", line: 1, text: "word" }
    ]);
  });

  it("pages commits with a cursor, and refuses it once the results moved", async () => {
    const repo = newRepo();
    const total = COMMIT_PAGE + 3;
    for (let i = 1; i <= total; i++) commit(repo, `f${i}`, "word\n", `c${i}`);
    await trust(repo);

    const first = await search(repo, ["word"]);
    expect(first.data.commits).toHaveLength(COMMIT_PAGE);
    const cursor = first.data.nextCursor ?? "";
    const second = await search(repo, ["word", `--cursor=${cursor}`]);
    expect(subjects(second.data)).toEqual(["c3", "c2", "c1"]);
    expect(second.data.nextCursor).toBeNull();

    commit(repo, "later", "word\n");
    const { code, envelope } = await gglJson(["search", "word", `--cursor=${cursor}`], repo);
    expect(code).toBe(2);
    expect(envelope.error?.message).toContain("changed since this cursor");
  });

  it("pages code matches with a cursor", async () => {
    const repo = newRepo();
    const lines = Array.from({ length: MATCH_PAGE + 5 }, (_, i) => `word ${i + 1}`);
    commit(repo, "f", `${lines.join("\n")}\n`);
    await trust(repo);

    const first = await search(repo, ["word", "--in=code"]);
    expect(first.data.matches).toHaveLength(MATCH_PAGE);
    const second = await search(repo, ["word", "--in=code", `--cursor=${first.data.nextCursor}`]);
    expect(second.data.matches?.map((match) => match.line)).toEqual([101, 102, 103, 104, 105]);
  });

  it("ends a search that runs past its time limit", async () => {
    const repo = await history();
    const run = createSearchCommand(1).run(
      {
        cwd: repo,
        gitBinary: resolveGitBinary(undefined),
        isTerminal: false,
        ask: () => Promise.resolve("")
      },
      { text: "(a*)*b", in: "lines", regex: true }
    );
    await expect(run).rejects.toThrow("Git did not answer within 1 ms");
  });

  it("refuses inputs that don't fit together, and repositories nobody trusted", async () => {
    const repo = await history();
    for (const args of [[], ["--regex", "--path=f"], ["x", "--in=all"], ["a\nb", "--in=code"]]) {
      const { code } = await gglJson(["search", ...args], repo);
      expect(code, args.join(" ")).toBe(2);
    }
    expect((await ggl(["search", "x", "--cursor=1"], repo)).code).toBe(2);

    const other = newRepo();
    expect((await gglJson(["search", "x"], other)).code).toBe(3);
  });

  it("answers as text", async () => {
    const repo = await history();
    const { out } = await ggl(["search", "needle"], repo);
    expect(out).toContain("searched: changes from every ref");
    expect(out).toContain(": remove\n  M f");
  });
});
