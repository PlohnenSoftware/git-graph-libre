// SPDX-License-Identifier: AGPL-3.0-or-later

import { execFileSync } from "node:child_process";
import * as crypto from "node:crypto";
import * as fs from "node:fs";
import * as path from "node:path";

import { describe, expect, it } from "vitest";

import {
  createHandoffCommand,
  HANDOFF_COMMIT_LIMIT,
  HANDOFF_CONFLICT_LIMIT,
  HANDOFF_FILE_LIMIT,
  type HandoffData,
  type HandoffSources,
  PURPOSE_LIMIT
} from "@/agent/commands/handoff";
import { ANSWER_LIMIT_BYTES, answerEnvelope } from "@/agent/envelope";
import { type AgentGit, createAgentGit, resolveGitBinary } from "@/agent/git";

import { git } from "../helpers";
import { commit, ggl, gglJson, isolate, newRepo, tempDir, trust, write } from "./fixture";

isolate();

const read = (repo: string, ...args: string[]) =>
  execFileSync("git", args, { cwd: repo, encoding: "utf8" }).trim();

async function repository(): Promise<string> {
  const repo = newRepo();
  git(["config", "core.autocrlf", "false"], repo);
  // Background maintenance would change files under a test that looks at them.
  git(["config", "maintenance.auto", "false"], repo);
  git(["config", "gc.auto", "0"], repo);
  commit(repo, "one", "one\n");
  await trust(repo);
  return repo;
}

/** What a clone records, without a remote to clone from. */
function remote(repo: string, at = "main"): void {
  git(["update-ref", "refs/remotes/origin/main", at], repo);
  git(["symbolic-ref", "refs/remotes/origin/HEAD", "refs/remotes/origin/main"], repo);
}

/** `side`, checked out, with one commit; `main` has moved on; they change `one` differently. */
async function diverged(): Promise<string> {
  const repo = await repository();
  git(["checkout", "-q", "-b", "side"], repo);
  commit(repo, "one", "side\n", "side changes one");
  git(["checkout", "-q", "main"], repo);
  commit(repo, "one", "main\n", "main changes one");
  remote(repo);
  git(["checkout", "-q", "side"], repo);
  return repo;
}

type Envelope = { data: HandoffData; limits: string[] };

async function handoff(repo: string, ...argv: string[]): Promise<Envelope> {
  const args = argv.some((arg) => arg.startsWith("--purpose")) ? argv : ["--purpose=p", ...argv];
  const { code, envelope } = await gglJson(["handoff", ...args], repo);
  expect(envelope.error).toBeNull();
  expect(code).toBe(0);
  return { data: envelope.data as HandoffData, limits: envelope.limits };
}

/** The command itself, with its Git replaced, answered as the command line would. */
async function composed(repo: string, sources: HandoffSources): Promise<Envelope> {
  const command = createHandoffCommand(sources);
  const context = {
    cwd: repo,
    gitBinary: resolveGitBinary(undefined),
    isTerminal: false,
    ask: () => Promise.resolve("")
  };
  const answer = await command.run(context, { purpose: "p" });
  const { data, limits } = answerEnvelope("handoff", answer);
  return { data: data as HandoffData, limits };
}

/** Fails, or replaces, the Git calls that hold all of `words`. */
const failing =
  (words: string[], instead?: AgentGit) => (real: AgentGit) => (args: readonly string[]) =>
    words.every((word) => args.includes(word))
      ? (instead?.(args) ?? Promise.reject(new Error(`no ${words[0]}`)))
      : real(args);

/** Every file under a folder with a digest of its content. */
function snapshot(folder: string): string[] {
  return fs
    .readdirSync(folder, { recursive: true, encoding: "utf8" })
    .filter((name) => fs.statSync(path.join(folder, name)).isFile())
    .map((name) => {
      const content = fs.readFileSync(path.join(folder, name));
      return `${name} ${crypto.createHash("sha256").update(content).digest("hex")}`;
    })
    .sort();
}

/** The names of the parts that answered with a reason instead. */
function notRead(data: HandoffData): string[] {
  const parts = { ...data, ...data.unfinished };
  return Object.entries(parts)
    .filter(([, value]) => typeof value === "object" && value !== null && "error" in value)
    .map(([name]) => name)
    .sort();
}

describe("handoff: the package", () => {
  it("puts the parts together and leaves the repository as it is", async () => {
    const repo = await diverged();
    write(repo, "staged", "s\n");
    git(["add", "staged"], repo);
    git(["stash", "push", "-q", "-m", "later"], repo);
    write(repo, "staged", "s\n");
    git(["add", "staged"], repo);
    write(repo, "one", "side\nmore\n");
    write(repo, "untracked", "secret contents\n");
    const before = snapshot(repo);

    const { data, limits } = await handoff(repo, "--purpose", "finish the side work");

    expect(data.purpose).toEqual({
      suppliedBy: "caller",
      note: "the caller's words, not checked by ggl",
      text: "finish the side work"
    });
    expect(data.base).toMatchObject({
      name: "origin/main",
      ref: "refs/remotes/origin/main",
      oid: read(repo, "rev-parse", "main"),
      chosenBy: expect.stringContaining("refs/remotes/origin/HEAD")
    });
    expect(data.commits).toMatchObject({
      ahead: 1,
      behind: 1,
      list: [{ subject: "side changes one", onlyHere: true, merge: false }]
    });
    expect(data.files).toMatchObject({
      since: read(repo, "merge-base", "main", "side"),
      total: 1,
      list: [{ path: "one", status: "M", additions: 1, deletions: 1 }]
    });
    expect(data.unfinished).toMatchObject({
      note: "uncommitted work and stashes exist only on this machine",
      onlyHere: { commits: 1, remoteTrackingBranches: true },
      operation: null,
      changes: { counts: { staged: 1, unstaged: 1, untracked: 1, conflicted: 0 } },
      stashes: { total: 1 }
    });
    expect(data.conflicts).toMatchObject({
      status: "conflict",
      total: 1,
      files: [{ path: "one", kinds: ["contents"] }]
    });
    expect(JSON.stringify(data)).not.toContain("secret contents");
    expect(limits).toContain("file contents are not part of the package");
    expect(snapshot(repo)).toEqual(before);
  });

  it("shows a stopped merge, and marks only what no remote-tracking branch holds", async () => {
    const repo = await diverged();
    git(["update-ref", "refs/remotes/origin/side", "side"], repo);
    commit(repo, "two", "2\n", "not pushed");
    expect(() => git(["merge", "main"], repo)).toThrow();

    const { data } = await handoff(repo);

    expect(data.commits).toMatchObject({
      list: [
        { subject: "not pushed", onlyHere: true },
        { subject: "side changes one", onlyHere: false }
      ]
    });
    expect(data.unfinished).toMatchObject({
      onlyHere: { commits: 1 },
      operation: { kind: "merge" },
      changes: { counts: { conflicted: 1 }, conflicted: [{ path: "one" }] }
    });
  });

  it("asks Git nothing twice", async () => {
    const repo = await diverged();
    const asked: string[] = [];
    await composed(repo, {
      wrapGit: (real) => (args) => {
        asked.push(args.join(" "));
        return real(args);
      }
    });
    expect(asked.length).toBeGreaterThan(10);
    expect(asked.filter((call, i) => asked.indexOf(call) !== i)).toEqual([]);
  });
});

describe("handoff: the purpose", () => {
  it("refuses none, and one of white space or invisible characters", async () => {
    const repo = await repository();
    for (const argv of [[], ["--purpose="], ["--purpose", " \n\t "], ["--purpose=\u200f\u0007"]]) {
      expect((await ggl(["handoff", ...argv], repo)).code, argv.join()).toBe(2);
    }
  });

  it("marks it as the caller's and lets it imitate no heading", async () => {
    const repo = await diverged();
    const purpose = `work\n== conflicts ==\nrtl\u202e esc\u001b[2J sep\u2028== base ==${" ".repeat(90)}== files ==\n${"x".repeat(250)}`;

    const { out, code } = await ggl(["handoff", `--purpose=${purpose}`], repo);

    expect(code).toBe(0);
    const lines = out.split("\n");
    const from = lines.indexOf("== purpose: the caller's words, not checked by ggl ==");
    const to = lines.indexOf("== base ==");
    const own = lines.slice(from + 1, to);
    expect(own.every((line) => line.startsWith("  | "))).toBe(true);
    expect(own.every((line) => line.length <= 104)).toBe(true);
    expect(own).toContain("  | == conflicts ==");
    expect(own.join("\n")).toContain("rtl\ufffd esc\ufffd[2J sep\ufffd== base ==[90 spaces]");
    expect(lines.filter((line) => line.startsWith("== "))).toHaveLength(6);
    expect(out).not.toMatch(/[\u202e\u2028]/);
    expect(out).not.toContain("\u001b");
  });

  it("keeps a limited length, says so, and hides credentials it would have cut", async () => {
    const repo = await repository();
    const url = "https://user:hunter2@example.com/r.git";
    const purpose = `${"a".repeat(PURPOSE_LIMIT - 20)}${url} ${"b".repeat(100)}`;

    const { data, limits } = await handoff(repo, `--purpose=${purpose}`);

    expect(data.purpose.text).toHaveLength(PURPOSE_LIMIT);
    expect(data.purpose.text).not.toContain("hunter2");
    expect(limits.join("\n")).toMatch(/purpose: cut to 800 of \d+ characters/);
  });

  it("does not split a character in two at the limit", async () => {
    const repo = await repository();
    const { data } = await handoff(repo, `--purpose=${"a".repeat(PURPOSE_LIMIT - 1)}\u{1f600}`);
    expect(data.purpose.text).toBe("a".repeat(PURPOSE_LIMIT - 1));
  });
});

describe("handoff: the base", () => {
  it("says that there is no default instead of guessing, and still shows unfinished work", async () => {
    const repo = await repository();
    git(["checkout", "-q", "-b", "side"], repo);
    write(repo, "new", "n\n");

    const { data } = await handoff(repo);

    expect(data.base).toEqual({ error: expect.stringContaining("no default base") });
    expect(data.base).toEqual({ error: expect.stringContaining("--base") });
    expect(notRead(data)).toEqual(["base", "commits", "conflicts", "files"]);
    expect(data.unfinished.changes).toMatchObject({ counts: { untracked: 1 } });
    expect(data.unfinished.onlyHere).toMatchObject({ commits: 2, remoteTrackingBranches: false });
    const { out } = await ggl(["handoff", "--purpose=p"], repo);
    expect(out).toContain("unknown whether it conflicts");
    expect(out).not.toContain("no conflicts");
  });

  it("takes the only other remote's default, and none of two", async () => {
    const repo = await repository();
    const head = (name: string) => {
      git(["update-ref", `refs/remotes/${name}/main`, "main"], repo);
      git(["symbolic-ref", `refs/remotes/${name}/HEAD`, `refs/remotes/${name}/main`], repo);
    };
    head("up");
    expect((await handoff(repo)).data.base).toMatchObject({ name: "up/main" });
    head("fork");
    expect((await handoff(repo)).data.base).toEqual({
      error: expect.stringContaining("several remotes")
    });
  });

  it("takes --base, and refuses one that is no commit or two things", async () => {
    const repo = await diverged();
    expect((await handoff(repo, "--base", "main")).data.base).toMatchObject({
      name: "main",
      ref: "refs/heads/main",
      chosenBy: "--base"
    });
    git(["tag", "main", "side"], repo);
    for (const base of ["nothing", "-x", "main"]) {
      const { code } = await ggl(["handoff", "--purpose=p", `--base=${base}`], repo);
      expect(code, base).toBe(2);
    }
  });
});

describe("handoff: a part that fails", () => {
  const cases: [string, string[], string[]][] = [
    ["commits", ["rev-list", "--left-right"], ["commits"]],
    ["files", ["diff-tree", "--numstat"], ["files"]],
    ["commits only here", ["rev-list", "--count", "--remotes"], ["onlyHere"]],
    ["changes", ["status"], ["changes"]],
    ["stashes", ["rev-parse", "refs/stash"], ["stashes"]],
    ["conflicts", ["config", "^merge\\..*\\.driver$"], ["conflicts"]],
    [
      "the base",
      ["for-each-ref", "refs/remotes"],
      ["base", "commits", "conflicts", "files", "onlyHere"]
    ],
    ["HEAD", ["symbolic-ref"], ["commits", "conflicts", "files", "head", "onlyHere"]]
  ];

  it.each(cases)("leaves the others answered: %s", async (_name, words, parts) => {
    const repo = await diverged();
    const { data, limits } = await composed(repo, { wrapGit: failing(words) });
    expect(notRead(data)).toEqual(parts);
    expect(limits.filter((limit) => limit.endsWith(": not read"))).toHaveLength(parts.length);
  });

  it("names the part and the time limit of a Git that does not answer", async () => {
    const repo = await diverged();
    const slow = createAgentGit(resolveGitBinary(undefined), repo, 1);

    const { data, limits } = await composed(repo, { wrapGit: failing(["status"], slow) });

    expect(data.unfinished.changes).toEqual({ error: "Git did not answer within 1 ms" });
    expect(limits).toContain("unfinished work (changes): not read");
    expect(data.files).toMatchObject({ total: 1 });
  });

  it("keeps the commits when only their marks can't be read", async () => {
    const repo = await diverged();
    const { data, limits } = await composed(repo, {
      wrapGit: failing(["rev-list", "--max-count=50", "--remotes"])
    });
    expect(data.commits).toMatchObject({ list: [{ onlyHere: null }] });
    expect(limits.join("\n")).toContain("commits: which of them are only here: not read");
  });

  it("never shows a conflict check that did not run as free of conflicts", async () => {
    const repo = await diverged();
    const old = await composed(repo, {
      readVersion: () => Promise.resolve({ major: 2, minor: 37 })
    });
    expect(old.data.conflicts).toMatchObject({ status: "unavailable" });

    git(["config", "merge.ours.driver", "true"], repo);
    const { out } = await ggl(["handoff", "--purpose=p"], repo);
    expect(out).toContain("unknown whether it conflicts: a merge driver is configured");

    git(["config", "--unset", "merge.ours.driver"], repo);
    git(["checkout", "-q", "--orphan", "alone"], repo);
    git(["commit", "-qm", "alone"], repo);
    const unrelated = await ggl(["handoff", "--purpose=p"], repo);
    expect(unrelated.out).toContain("unknown whether it conflicts: ");
    expect(unrelated.out).not.toContain("no conflicts");
  });
});

/** Adds commits on a branch that write `files`, without a work tree. */
function fastImport(
  repo: string,
  ref: string,
  from: string,
  count: number,
  files: string[],
  data: string
): void {
  const one = (i: number) => {
    const subject = `${ref} ${i} ${"s".repeat(300)}`;
    const writes =
      i === 0
        ? files.map((file) => `M 100644 inline ${file}\ndata ${data.length}\n${data}\n`).join("")
        : "";
    const parent = i === 0 ? `from ${from}^0\n` : "";
    return `commit refs/heads/${ref}\ncommitter T <t@example.com> ${1_700_000_000 + i} +0000\ndata ${subject.length}\n${subject}\n${parent}${writes}\n`;
  };
  const input = Array.from({ length: count }, (_, i) => one(i)).join("");
  execFileSync("git", ["fast-import", "--quiet"], { cwd: repo, input });
}

/** Writes a stash list of `count` entries without running `git stash` for each. */
function fakeStashes(repo: string, count: number): void {
  const oid = read(repo, "rev-parse", "HEAD");
  const entries = Array.from(
    { length: count },
    (_, i) =>
      `${oid} ${oid} T <t@example.com> ${1_700_000_000 + i} +0000\tOn x: ${"m".repeat(300)}\n`
  );
  fs.mkdirSync(path.join(repo, ".git", "logs", "refs"), { recursive: true });
  fs.writeFileSync(path.join(repo, ".git", "logs", "refs", "stash"), entries.join(""));
  fs.writeFileSync(path.join(repo, ".git", "refs", "stash"), `${oid}\n`);
}

describe("handoff: limits", () => {
  it("gives every part its share and names each cut with the real total", async () => {
    const repo = await repository();
    const names = Array.from({ length: 300 }, (_, i) => `${"d".repeat(100)}/file-${i}`);
    fastImport(repo, "side", "refs/heads/main", 70, names, "side\n");
    fastImport(repo, "other", "refs/heads/main", 1, names.slice(0, 150), "other\n");
    remote(repo, "other");
    git(["checkout", "-q", "side"], repo);
    for (let i = 0; i < 250; i++) write(repo, `untracked-${"u".repeat(80)}-${i}`, "u");
    write(repo, "one", "changed\n");
    fakeStashes(repo, 60);

    const { code, out } = await ggl(
      ["handoff", "--purpose", "\u0001p".repeat(900), "--json"],
      repo
    );
    expect(code).toBe(0);
    const { data, limits } = JSON.parse(out) as Envelope;
    const all = limits.join("\n");

    expect(Buffer.byteLength(out, "utf8")).toBeLessThanOrEqual(ANSWER_LIMIT_BYTES);
    // The envelope's own cut, which halves whatever is biggest, was never needed.
    expect(all).not.toContain("to keep the answer under");
    const parts = data as unknown as {
      commits: { ahead: number; list: unknown[] };
      files: { total: number; list: unknown[] };
      conflicts: { total: number; files: unknown[] };
      unfinished: {
        changes: { counts: { untracked: number }; unstaged: unknown[]; untracked: unknown[] };
        stashes: { total: number; list: unknown[] };
      };
    };
    const { changes, stashes } = parts.unfinished;
    const cuts: [string, number, number, number][] = [
      ["commits: list", parts.commits.list.length, 70, HANDOFF_COMMIT_LIMIT],
      ["files: list", parts.files.list.length, 300, HANDOFF_FILE_LIMIT],
      ["conflicts: files", parts.conflicts.files.length, 150, HANDOFF_CONFLICT_LIMIT],
      [
        "unfinished work (changes): files",
        changes.untracked.length + changes.unstaged.length,
        251,
        HANDOFF_FILE_LIMIT
      ],
      ["unfinished work (stashes): stashes", stashes.list.length, 60, 50]
    ];
    for (const [name, shown, total, limit] of cuts) {
      expect(shown, name).toBeGreaterThan(5);
      expect(shown, name).toBeLessThanOrEqual(limit);
      expect(all).toContain(`${name}: ${shown} of ${total} shown`);
    }
    expect([parts.commits.ahead, parts.files.total, parts.conflicts.total]).toEqual([70, 300, 150]);
    expect([changes.counts.untracked, stashes.total]).toEqual([250, 60]);
    // A long list of one kind does not hide the one file of another.
    expect(changes.unstaged).toHaveLength(1);
  });

  it("limits each list by number too", async () => {
    const repo = await repository();
    const names = Array.from({ length: 220 }, (_, i) => `f${i}`);
    fastImport(repo, "side", "refs/heads/main", 1, names, "side\n");
    remote(repo);
    git(["checkout", "-q", "side"], repo);

    const { data, limits } = await handoff(repo);

    expect(data.files).toMatchObject({ total: 220, list: { length: HANDOFF_FILE_LIMIT } });
    expect(limits.join("\n")).toContain("files: list: 200 of 220 shown; ggl diff --from");
  });
});

describe("handoff: elsewhere", () => {
  it("answers in a bare repository without a work tree, and without commits", async () => {
    const bare = tempDir();
    git(["init", "-q", "--bare", "-b", "main"], bare);
    await trust(bare);

    const { data } = await handoff(bare);

    expect(data.unfinished.changes).toEqual({ error: "A bare repository has no work tree" });
    expect(data.commits).toEqual({ error: "HEAD has no commits yet" });
  });

  it("refuses a repository that is not trusted", async () => {
    const repo = newRepo();
    expect((await ggl(["handoff", "--purpose=p"], repo)).code).toBe(3);
  });
});

describe("handoff: what the repository holds is not trusted", () => {
  it("answers in text for a commit dated past every date", async () => {
    const repo = await repository();
    remote(repo);
    const tree = read(repo, "rev-parse", "HEAD^{tree}");
    const parent = read(repo, "rev-parse", "HEAD");
    const who = "T <t@example.com> 99999999999999 +0000";
    const raw = `tree ${tree}\nparent ${parent}\nauthor ${who}\ncommitter ${who}\n\nlate\n`;
    const oid = execFileSync(
      "git",
      ["hash-object", "-t", "commit", "-w", "--stdin", "--literally"],
      {
        cwd: repo,
        encoding: "utf8",
        input: raw
      }
    ).trim();
    git(["update-ref", "refs/heads/main", oid], repo);

    const { out, code } = await ggl(["handoff", "--purpose=p"], repo);

    expect(code).toBe(0);
    expect(out).toContain(`${oid} unknown time T: late (likely only here)`);
  });

  it("keeps escapes of a rebase's state files out of the text", async () => {
    const repo = await repository();
    fs.mkdirSync(path.join(repo, ".git", "rebase-merge"));
    write(repo, ".git/rebase-merge/msgnum", "1\u001b[2J");
    write(repo, ".git/rebase-merge/end", "2");

    const { out, code } = await ggl(["handoff", "--purpose=p"], repo);

    expect(code).toBe(0);
    expect(out).toContain("operation in progress: rebase, step 1\ufffd[2J of 2");
    expect(out).not.toContain("\u001b");
  });
});

/** Stops a rebase of `side` onto `main` in the middle: the second commit conflicts. */
async function stoppedRebase(...options: string[]): Promise<string> {
  const repo = await diverged();
  git(["reset", "-q", "--hard", "main~1"], repo);
  commit(repo, "one-more", "tracked\n");
  commit(repo, "first", "1\n", "first of side");
  commit(repo, "one", "side\n", "second of side");
  commit(repo, "third", "3\n", "third of side");
  for (const file of options) write(repo, file, "uncommitted\n");
  expect(() => git(["rebase", "--autostash", "main"], repo)).toThrow();
  return repo;
}

describe("handoff: work that HEAD does not show", () => {
  it("says that no ref keeps a detached HEAD only when none does", async () => {
    const repo = await repository();
    git(["checkout", "-q", "--detach"], repo);
    expect((await handoff(repo)).limits).toContain("head: detached");

    commit(repo, "two", "2\n");
    expect((await handoff(repo)).limits).toContain(
      "head: detached, and no branch, tag or remote-tracking branch holds its commit"
    );
  });

  it("names the branch and what is left of a stopped rebase", async () => {
    const repo = await stoppedRebase();
    const tip = read(repo, "rev-parse", "side");

    const { data, limits } = await handoff(repo);

    expect(data.unfinished.replay).toMatchObject({
      operation: "rebase",
      branch: "side",
      tip,
      notInHead: 4,
      onlyHere: 4,
      left: 1,
      todo: [expect.stringContaining("third of side")]
    });
    expect(limits.join("\n")).toContain(`it started from branch side at ${tip}`);
    const { out } = await ggl(["handoff", "--purpose=p"], repo);
    expect(out).toContain(`rebase started from branch side at ${tip}: 4 commits not in HEAD`);
  });

  it("names the branch a bisect left", async () => {
    const repo = await repository();
    for (const name of ["two", "three", "four"]) commit(repo, name, "x\n");
    const tip = read(repo, "rev-parse", "main");
    git(["bisect", "start", "HEAD", "HEAD~3"], repo);

    const { data, limits } = await handoff(repo);

    expect(data.unfinished.replay).toMatchObject({ operation: "bisect", branch: "main", tip });
    expect(limits.join("\n")).toContain(`it started from branch main at ${tip}`);
  });

  it("shows what a rebase put aside", async () => {
    const repo = await stoppedRebase("one-more");
    const oid = fs
      .readFileSync(path.join(repo, ".git", "rebase-merge", "autostash"), "utf8")
      .trim();
    expect(oid).not.toBe("");

    const { data, limits } = await handoff(repo);

    expect(data.unfinished.autostash).toEqual([
      { from: "rebase-merge/autostash", oid, total: 1, list: ["one-more"] }
    ]);
    expect(limits.join("\n")).toContain("uncommitted work was put aside");
  });

  it("shows what a merge put aside", async () => {
    const repo = await diverged();
    commit(repo, "kept", "k\n");
    write(repo, "kept", "changed\n");
    expect(() => git(["merge", "--autostash", "main"], repo)).toThrow();

    const { data } = await handoff(repo);

    expect(data.unfinished.autostash).toMatchObject([{ from: "MERGE_AUTOSTASH", list: ["kept"] }]);
    const { out } = await ggl(["handoff", "--purpose=p"], repo);
    expect(out).toContain("autostash kept");
  });

  it("names files whose changes status is told to leave out", async () => {
    const repo = await repository();
    commit(repo, "two", "2\n");
    git(["update-index", "--assume-unchanged", "one"], repo);
    git(["update-index", "--skip-worktree", "two"], repo);
    write(repo, "one", "hidden\n");

    const { limits } = await handoff(repo);

    expect(limits.join("\n")).toContain("2 files are marked assume-unchanged or skip-worktree");
  });
});

describe("handoff: what the history can't tell", () => {
  const squashNote = "by history only: copied or squashed commits are not detected";

  it("says that a squashed or copied commit is not detected", async () => {
    const repo = await diverged();
    git(["checkout", "-q", "main"], repo);
    git(["merge", "-q", "--squash", "-X", "theirs", "side"], repo);
    git(["commit", "-qm", "squashed"], repo);
    remote(repo);
    git(["checkout", "-q", "side"], repo);

    const { data, limits } = await handoff(repo);

    expect(data.commits).toMatchObject({ ahead: 1 });
    expect(limits.join("\n")).toContain(squashNote);
  });

  it("notes replace refs and grafts", async () => {
    const repo = await diverged();
    const note = "replace refs or grafts change the history that Git shows";
    expect((await handoff(repo)).limits).not.toContain(note);
    git(["replace", "--graft", "HEAD"], repo);
    expect((await handoff(repo)).limits).toContain(note);
  });

  it("notes several merge bases", async () => {
    const repo = await repository();
    git(["checkout", "-q", "-b", "side"], repo);
    commit(repo, "a", "a\n");
    git(["checkout", "-q", "main"], repo);
    commit(repo, "b", "b\n");
    git(["merge", "-q", "--no-ff", "-m", "m1", "side"], repo);
    git(["checkout", "-q", "side"], repo);
    git(["merge", "-q", "--no-ff", "-m", "m2", "main~1"], repo);
    remote(repo);

    const { limits } = await handoff(repo);

    expect(limits).toContain("files: several merge bases; the files are compared from one of them");
  });

  it("says where a dangling origin/HEAD points", async () => {
    const repo = await repository();
    git(["symbolic-ref", "refs/remotes/origin/HEAD", "refs/remotes/origin/gone"], repo);

    const { data } = await handoff(repo);

    expect(data.base).toEqual({
      error: expect.stringContaining("points at refs/remotes/origin/gone, which does not exist")
    });
  });

  it("keeps the count of commits only here when the last fetch's date can't be read", async () => {
    const repo = await diverged();
    const { data, limits } = await composed(repo, {
      readLastFetch: () => new Date(Number.NaN).toISOString()
    });
    expect(data.unfinished.onlyHere).toMatchObject({ commits: 1, lastFetch: null });
    expect(limits.join("\n")).toContain("last fetch: not read");
  });

  it("calls a date that Git can't read unknown, not 1970", async () => {
    const repo = await repository();
    remote(repo);
    const tree = read(repo, "rev-parse", "HEAD^{tree}");
    const parent = read(repo, "rev-parse", "HEAD");
    const raw = `tree ${tree}\nparent ${parent}\nauthor T <t@example.com>\ncommitter T <t@example.com>\n\nundated\n`;
    const oid = execFileSync(
      "git",
      ["hash-object", "-t", "commit", "-w", "--stdin", "--literally"],
      {
        cwd: repo,
        encoding: "utf8",
        input: raw
      }
    ).trim();
    git(["update-ref", "refs/heads/main", oid], repo);

    const { data } = await handoff(repo);

    expect(data.commits).toMatchObject({ list: [{ subject: "undated", time: null }] });
  });
});
