// SPDX-License-Identifier: AGPL-3.0-or-later

import * as cp from "node:child_process";

import { describe, expect, it } from "vitest";

import { LINE_PAGE, type WhyData } from "@/agent/commands/why";

import { git } from "../helpers";
import { commit, ggl, gglJson, isolate, newRepo, trust, write } from "./fixture";

isolate();

async function why(repo: string, args: string[]) {
  const { code, envelope } = await gglJson(["why", ...args], repo);
  expect(envelope.error).toBeNull();
  expect(code).toBe(0);
  return { data: envelope.data as WhyData, limits: envelope.limits };
}

const oid = (repo: string, revision: string) =>
  cp.execFileSync("git", ["rev-parse", revision], { cwd: repo, encoding: "utf8" }).trim();

/** Long enough for blame to recognize it when it moves. */
const block = Array.from({ length: 4 }, (_, i) => `const movedValue${i} = computeSomething(${i});`);

describe("ggl why", () => {
  it("gives the commit and whole message behind a line, and the version before", async () => {
    const repo = newRepo();
    commit(repo, "f", "one\ntwo\n", "first");
    commit(repo, "f", "one\nTWO\n", "shout\n\nBecause the caller reads capitals.");
    await trust(repo);

    const { data } = await why(repo, ["f", "--line=2"]);
    expect(data.rev).toBeNull();
    expect(data.lines).toEqual([
      { line: 2, text: "TWO", commit: oid(repo, "HEAD"), originalPath: "f", originalLine: 2 }
    ]);
    expect(data.commits).toMatchObject([
      {
        oid: oid(repo, "HEAD"),
        subject: "shout",
        body: "Because the caller reads capitals.",
        previous: { commit: oid(repo, "HEAD~1"), path: "f" }
      }
    ]);
    expect(data.nextLine).toBeNull();
  });

  it("reads a revision, and says which lines are not committed", async () => {
    const repo = newRepo();
    commit(repo, "f", "one\n", "first");
    await trust(repo);
    write(repo, "f", "one\nnew\n");

    const now = await why(repo, ["f", "--line=1-9"]);
    expect(now.data.lines.map((line) => line.commit)).toEqual([oid(repo, "HEAD"), null]);
    expect(now.limits.join("\n")).toContain("not committed yet");

    const then = await why(repo, ["f", "--line=1", "--rev=HEAD"]);
    expect(then.data.rev).toBe(oid(repo, "HEAD"));
    expect(then.data.lines).toHaveLength(1);
  });

  it("calls a line moved from another file likely, with the commit that moved it", async () => {
    const repo = newRepo();
    commit(repo, "a", `keep\n${block.join("\n")}\n`, "written");
    commit(repo, "b", "other\n", "other file");
    write(repo, "a", "keep\n");
    write(repo, "b", `other\n${block.join("\n")}\n`);
    git(["commit", "-qam", "moved"], repo);
    await trust(repo);

    const { data, limits } = await why(repo, ["b", "--line=2"]);
    expect(data.lines[0]).toMatchObject({
      commit: oid(repo, "HEAD~2"),
      originalPath: "a",
      originalLine: 2,
      likelyMovedBy: oid(repo, "HEAD")
    });
    expect(data.commits[0].subject).toBe("written");
    expect(limits.join("\n")).toContain("likeness");
  });

  it("goes on from nextLine when a range is longer than a page", async () => {
    const repo = newRepo();
    const count = LINE_PAGE + 3;
    commit(repo, "f", "x\n".repeat(count));
    await trust(repo);

    const first = await why(repo, ["f", `--line=1-${count}`]);
    expect(first.data.lines).toHaveLength(LINE_PAGE);
    expect(first.data.nextLine).toBe(LINE_PAGE + 1);
    const rest = await why(repo, ["f", `--line=${first.data.nextLine}-${count}`]);
    expect(rest.data.lines).toHaveLength(3);
    expect(rest.data.nextLine).toBeNull();
  });

  it("refuses bad lines, missing files and binary files", async () => {
    const repo = newRepo();
    commit(repo, "f", "one\n");
    commit(repo, "bin", "a\0b\n");
    await trust(repo);

    for (const args of [
      ["f"],
      ["--line=1"],
      ["f", "--line=0"],
      ["f", "--line=3-2"],
      ["f", "--line=9"],
      ["nothing", "--line=1"],
      ["nothing", "--line=1", "--rev=HEAD"],
      ["--line=1", "--path=../outside"]
    ]) {
      const { code } = await gglJson(["why", ...args], repo);
      expect(code, args.join(" ")).not.toBe(0);
    }
    const { envelope } = await gglJson(["why", "bin", "--line=1"], repo);
    expect(envelope.error?.message).toContain("binary");
    expect((await gglJson(["why", "f", "--line=1"], newRepo())).code).toBe(3);
  });

  it("answers as text", async () => {
    const repo = newRepo();
    commit(repo, "f", "one\n", "first");
    await trust(repo);

    const { out } = await ggl(["why", "f", "--line=1"], repo);
    expect(out).toContain("f at the work tree");
    expect(out).toContain(`  1 ${oid(repo, "HEAD").slice(0, 10)}| one`);
    expect(out).toContain("  first");
  });
});
