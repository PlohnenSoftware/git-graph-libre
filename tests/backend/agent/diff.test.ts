// SPDX-License-Identifier: AGPL-3.0-or-later

import * as cp from "node:child_process";
import * as fs from "node:fs";
import * as path from "node:path";

import { describe, expect, it } from "vitest";

import type { ShownCommit } from "@/agent/commands/show";
import {
  collapseReason,
  type DiffData,
  PAGE_LINES,
  UNTRACKED_LIMIT_BYTES
} from "@/agent/diffSummary";
import { ANSWER_LIMIT_BYTES } from "@/agent/envelope";

import { git, gitPath } from "../helpers";
import { commit, ggl, gglJson, isolate, newRepo, tempDir, trust, write } from "./fixture";

isolate();

const output = (args: string[], cwd: string) =>
  cp.execFileSync("git", args, { cwd, encoding: "utf8" }).trim();

const numbered = (count: number, word = "line") =>
  Array.from({ length: count }, (_, i) => `${word} number ${i}\n`).join("");

async function trusted(): Promise<string> {
  const repo = newRepo();
  await trust(repo);
  return repo;
}

async function ask(repo: string, argv: string[]) {
  const { code, envelope, out } = await gglJson(argv, repo);
  expect(envelope.error).toBeNull();
  expect(code).toBe(0);
  return { data: envelope.data as DiffData, limits: envelope.limits, out };
}

/** `git diff --numstat` as path to counts, `-` for a binary file. */
function numstat(repo: string, args: string[]) {
  const fields = output(["diff", "--numstat", "-z", "-M", ...args], repo).split("\0");
  const counts: Record<string, string> = {};
  for (let i = 0; i < fields.length - 1; i++) {
    const [added, removed, name] = fields[i].split("\t");
    if (name === "") i += 2;
    counts[name === "" ? fields[i] : name] = `${added} ${removed}`;
  }
  return counts;
}

function counted(data: DiffData) {
  return Object.fromEntries(
    (data.files ?? [])
      .filter((file) => file.status !== "?")
      .map((file) => [file.path, file.binary ? "- -" : `${file.additions} ${file.deletions}`])
  );
}

const linesOf = (data: DiffData) => (data.hunks ?? []).flatMap((hunk) => hunk.lines);

describe("ggl diff", () => {
  it("lists files with the counts of git diff --numstat, and marks each kind", async () => {
    const repo = await trusted();
    commit(repo, "edit", numbered(20));
    commit(repo, "old name", numbered(20, "moved"));
    commit(repo, "kind", "plain\n");
    commit(repo, "gone", "bye\n");
    fs.writeFileSync(path.join(repo, "bin"), Buffer.from([0, 1, 2]));
    git(["add", "bin"], repo);
    commit(repo, "big", "small\n");
    const before = output(["rev-parse", "HEAD"], repo);

    write(repo, "edit", numbered(19));
    git(["mv", "old name", "new name"], repo);
    git(["rm", "-q", "gone"], repo);
    fs.writeFileSync(path.join(repo, "bin"), Buffer.from([0, 9]));
    write(repo, "big", numbered(PAGE_LINES + 1));
    // A type change, staged without a real link so that Windows can do it too.
    write(repo, "target", "elsewhere");
    const blob = output(["hash-object", "-w", "target"], repo);
    fs.rmSync(path.join(repo, "target"));
    git(["add", "-A"], repo);
    git(["update-index", "--cacheinfo", `120000,${blob},kind`], repo);

    const staged = await ask(repo, ["diff", "--staged"]);

    expect(counted(staged.data)).toEqual(numstat(repo, ["--cached"]));
    const byPath = Object.fromEntries((staged.data.files ?? []).map((file) => [file.path, file]));
    expect(byPath["new name"]).toMatchObject({ status: "R", from: "old name" });
    expect(byPath.kind.status).toBe("T");
    expect(byPath.gone.status).toBe("D");
    expect(byPath.bin).toMatchObject({ binary: true, additions: null });
    expect(byPath.big.large).toBe(true);
    expect(staged.data.totals?.files).toBe(6);

    git(["commit", "-qm", "all of it"], repo);
    const both = await ask(repo, ["diff", "--from", before, "--to", "HEAD"]);
    expect(counted(both.data)).toEqual(numstat(repo, [before, "HEAD"]));
    expect(both.data.comparison).toEqual({
      kind: "revisions",
      from: before,
      to: output(["rev-parse", "HEAD"], repo)
    });
  });

  it("counts the work tree as git diff does, without the files that only look touched", async () => {
    const repo = await trusted();
    commit(repo, "edit", numbered(30));
    commit(repo, "touched", "same\n");
    fs.writeFileSync(path.join(repo, "bin"), Buffer.from([0, 1]));
    git(["add", "bin"], repo);
    commit(repo, "gone", "bye\n");
    write(repo, "edit", `new\n${numbered(25)}`);
    fs.rmSync(path.join(repo, "gone"));
    fs.utimesSync(path.join(repo, "touched"), new Date(1000), new Date(1000));
    fs.utimesSync(path.join(repo, "bin"), new Date(1000), new Date(1000));

    const list = await ask(repo, ["diff"]);

    expect(list.data.files?.map((file) => file.path)).toEqual(["edit", "gone"]);
    expect(counted(list.data)).toEqual(numstat(repo, []));
  });

  it("shows what is staged before the first commit", async () => {
    const repo = gitPath(tempDir());
    git(["init", "-q"], repo);
    await trust(repo);
    write(repo, "a", "1\n");
    git(["add", "a"], repo);

    const staged = await ask(repo, ["diff", "--staged"]);

    expect(staged.data.files).toMatchObject([{ path: "a", status: "A", additions: 1 }]);
  });

  it("lists untracked files without their text, and gives it on request", async () => {
    const repo = await trusted();
    commit(repo, ".gitignore", "secret\n");
    write(repo, "secret", "not for reading\n");
    write(repo, "new file", "first\nsecond\n");

    const list = await ask(repo, ["diff"]);
    expect(list.data.files).toEqual([
      { path: "new file", status: "?", additions: null, deletions: null }
    ]);
    expect(list.out).not.toContain("second");

    const one = await ask(repo, ["diff", "--path", "new file"]);
    expect(linesOf(one.data)).toEqual(["+first", "+second"]);

    const ignored = await gglJson(["diff", "--path", "secret"], repo);
    expect(ignored.code).toBe(2);
    expect(ignored.out).not.toContain("not for reading");
    expect((await gglJson(["diff", "--path", "../outside"], repo)).code).toBe(2);
  });

  it("marks a binary and a too large untracked file instead of showing it", async () => {
    const repo = await trusted();
    fs.writeFileSync(path.join(repo, "bin"), Buffer.from([0, 1]));
    write(repo, "huge", "x".repeat(UNTRACKED_LIMIT_BYTES + 1));

    const binary = await ask(repo, ["diff", "--path", "bin"]);
    expect(binary.data).toMatchObject({ file: { binary: true }, hunks: [] });
    const huge = await ask(repo, ["diff", "--path", "huge"]);
    expect(huge.data).toMatchObject({ file: { large: true }, hunks: [] });
    expect(huge.limits).toContain("untracked file over 1 MiB: not read");
  });

  it("pages a long diff without losing a line, within the answer limit", async () => {
    const repo = await trusted();
    commit(repo, "long", "start\n");
    const wide = Array.from({ length: 900 }, (_, i) => `${i} ${"é".repeat(300)}`);
    write(repo, "long", `start\n${wide.join("\n")}\n`);

    const seen: string[] = [];
    let cursor: string | null = null;
    let pages = 0;
    do {
      const argv: string[] = cursor === null ? [] : ["--cursor", cursor];
      const page = await ask(repo, ["diff", "--path", "long", ...argv]);
      expect(Buffer.byteLength(page.out)).toBeLessThan(ANSWER_LIMIT_BYTES);
      expect(page.limits.join()).not.toContain("cut to");
      expect(linesOf(page.data).length).toBeLessThanOrEqual(PAGE_LINES);
      seen.push(...linesOf(page.data));
      cursor = page.data.nextCursor;
      pages++;
    } while (cursor !== null);

    expect(pages).toBeGreaterThan(2);
    expect(seen).toEqual([" start", ...wide.map((line) => `+${line}`)]);
  });

  it("refuses a cursor once the diff has changed", async () => {
    const repo = await trusted();
    commit(repo, "long", "start\n");
    write(repo, "long", numbered(PAGE_LINES * 2));
    const first = await ask(repo, ["diff", "--path", "long"]);
    write(repo, "long", numbered(PAGE_LINES * 3));

    const stale = await gglJson(
      ["diff", "--path", "long", "--cursor", first.data.nextCursor ?? ""],
      repo
    );

    expect(stale.code).toBe(2);
    expect(stale.envelope.error?.message).toContain("changed since this cursor");
    expect((await gglJson(["diff", "--cursor", "junk"], repo)).code).toBe(2);
  });

  it("pages the file list", async () => {
    const repo = await trusted();
    for (let i = 0; i < 205; i++) write(repo, `f${String(i).padStart(3, "0")}`, "x");

    const first = await ask(repo, ["diff"]);
    const rest = await ask(repo, ["diff", "--cursor", first.data.nextCursor ?? ""]);

    expect(first.data.files).toHaveLength(200);
    expect(rest.data.files).toHaveLength(5);
    expect(rest.data.nextCursor).toBeNull();
    expect(rest.data.totals?.files).toBe(205);
  });

  it("leaves out the hunks of lock and generated files unless asked", async () => {
    const repo = await trusted();
    commit(repo, "package-lock.json", "{}\n");
    write(repo, "package-lock.json", '{"a":1}\n');

    const list = await ask(repo, ["diff"]);
    expect(list.data.files?.[0].collapsed).toBe("lock file");
    const short = await ask(repo, ["diff", "--path", "package-lock.json"]);
    expect(short.data.hunks).toEqual([]);
    const full = await ask(repo, ["diff", "--path", "package-lock.json", "--full"]);
    expect(linesOf(full.data)).toEqual(["-{}", '+{"a":1}']);
    expect(collapseReason("web/app.min.js")).toBe("likely generated");
    expect(collapseReason("src/app.js")).toBeUndefined();
  });

  it("marks a block moved between two files", async () => {
    const repo = await trusted();
    const block = "function moved() {\n  return computeTheAnswer();\n}\n";
    commit(repo, "from", `keep me here\n${block}`);
    commit(repo, "to", "other content\n");
    write(repo, "from", "keep me here\n");
    write(repo, "to", `other content\nnew words\n${block}`);

    const removed = await ask(repo, ["diff", "--path", "from"]);
    expect(removed.data.hunks?.[0].likelyMoved).toEqual([{ from: 2, to: 4 }]);
    const added = await ask(repo, ["diff", "--path", "to"]);
    // " other content", "+new words", then the block.
    expect(added.data.hunks?.[0].likelyMoved).toEqual([{ from: 3, to: 5 }]);
  });

  it("starts no textconv or external diff program and leaves the index alone", async () => {
    const repo = await trusted();
    commit(repo, ".gitattributes", "*.x diff=evil\n");
    commit(repo, "a.x", "one\n");
    const marker = gitPath(tempDir(), "ran");
    const program = `sh -c 'echo ran >> "${marker}"'`;
    git(["config", "diff.external", program], repo);
    git(["config", "diff.evil.textconv", program], repo);
    git(["config", "diff.noprefix", "true"], repo);
    git(["config", "color.diff", "always"], repo);
    write(repo, "a.x", "two\n");
    // Stat-dirty, so that a plain `git diff` would refresh the index.
    fs.utimesSync(path.join(repo, ".gitattributes"), new Date(1000), new Date(1000));
    const index = fs.readFileSync(path.join(repo, ".git", "index"));

    const list = await ask(repo, ["diff"]);
    expect(list.data.files?.map((file) => file.path)).toEqual(["a.x"]);
    const one = await ask(repo, ["diff", "--path", "a.x"]);
    await ask(repo, ["show", "--path", "a.x"]);

    expect(linesOf(one.data)).toEqual(["-one", "+two"]);
    expect(fs.existsSync(marker)).toBe(false);
    expect(fs.readFileSync(path.join(repo, ".git", "index"))).toEqual(index);
  });

  it("lists a conflicted file once and shows its combined hunks", async () => {
    const repo = await trusted();
    commit(repo, "f", "base\n");
    git(["checkout", "-qb", "side"], repo);
    commit(repo, "f", "theirs\n");
    git(["checkout", "-q", "main"], repo);
    commit(repo, "f", "ours\n");
    expect(() => git(["merge", "side"], repo)).toThrow();

    const list = await ask(repo, ["diff"]);
    expect(list.data.files?.map((file) => `${file.status} ${file.path}`)).toEqual(["U f"]);
    const one = await ask(repo, ["diff", "--path", "f"]);
    expect(one.data.hunks?.[0].header).toMatch(/^@@@ /);
  });

  it("refuses what does not fit together, and untrusted repositories", async () => {
    const repo = await trusted();
    commit(repo, "a", "1");
    for (const argv of [
      ["diff", "--from", "HEAD"],
      ["diff", "--staged", "--from", "HEAD", "--to", "HEAD"],
      ["diff", "--full"],
      ["diff", "--from", "--output=x", "--to", "HEAD"],
      ["diff", "--from=--output=x", "--to", "HEAD"],
      ["show", "nothing"]
    ]) {
      expect((await gglJson(argv, repo)).code, argv.join(" ")).toBe(2);
    }
    expect(fs.existsSync(path.join(repo, "x"))).toBe(false);
    expect((await gglJson(["diff"], newRepo())).code).toBe(3);
    expect((await gglJson(["show"], newRepo())).code).toBe(3);
  });
});

describe("ggl show", () => {
  it("shows a commit, its files against the first parent, and one file's hunks", async () => {
    const repo = await trusted();
    commit(repo, "root", "1\n");
    git(["checkout", "-qb", "side"], repo);
    commit(repo, "side", "side\n");
    git(["checkout", "-q", "main"], repo);
    commit(repo, "main", "main\n");
    git(["merge", "-q", "--no-ff", "-m", "join them", "-m", "a body", "side"], repo);

    const merge = await ask(repo, ["show"]);
    const shown = (merge.data as DiffData & { commit: ShownCommit }).commit;
    expect(shown).toMatchObject({ subject: "join them", body: "a body" });
    expect(shown.parents).toHaveLength(2);
    expect(merge.data.files?.map((file) => file.path)).toEqual(["side"]);
    expect(merge.limits).toContain("merge commit: compared with its first parent only");

    const root = await ask(repo, ["show", "HEAD~2", "--path", "root"]);
    expect(linesOf(root.data)).toEqual(["+1"]);

    const text = (await ggl(["show", "HEAD~1"], repo)).out;
    expect(text).toContain("subject: main");
    expect(text).toContain("A +1 -0 main");
  });

  it("says that the parent of a shallow clone's oldest commit is missing", async () => {
    const origin = newRepo();
    commit(origin, "a", "1");
    commit(origin, "b", "2");
    const clone = gitPath(tempDir(), "shallow");
    git(["clone", "-q", "--depth=1", `file://${origin}`, clone], tempDir());
    await trust(clone);

    const { code, envelope } = await gglJson(["show"], clone);

    expect(code).toBe(1);
    expect(envelope.error?.message).toContain("is not in this clone");
  });

  it("answers inside a batch", async () => {
    const repo = await trusted();
    commit(repo, "a", "1\n");
    const questions = JSON.stringify([{ command: "show", path: "a" }, { command: "diff" }]);

    const { envelope } = await gglJson(["batch", "--questions", questions], repo);

    const { answers } = envelope.data as { answers: { ok: boolean }[] };
    expect(answers.map((answer) => answer.ok)).toEqual([true, true]);
  });
});
