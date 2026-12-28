// SPDX-License-Identifier: AGPL-3.0-or-later

import { execFileSync } from "node:child_process";
import * as crypto from "node:crypto";
import * as fs from "node:fs";
import * as path from "node:path";
import { pathToFileURL } from "node:url";

import { describe, expect, it } from "vitest";

import { type AncestryData, createAncestryCommand, HOLDER_LIMIT } from "@/agent/commands/ancestry";
import {
  CONTRIBUTION_COMMIT_LIMIT,
  CONTRIBUTION_FILE_LIMIT,
  type ContributionData,
  createContributionCommand
} from "@/agent/commands/contribution";
import { resolveGitBinary } from "@/agent/git";
import { ATTRIBUTE_PATH_LIMIT, PATCH_LIMIT } from "@/agent/targetCheck";

import { git } from "../helpers";
import { commit, ggl, gglJson, isolate, newRepo, tempDir, trust, write } from "./fixture";

isolate();

/** A file of twelve lines, with some of them replaced. */
function text(changes: Readonly<Record<number, string>> = {}): string {
  return Array.from({ length: 12 }, (_, i) => `${changes[i] ?? `line ${i}`}\n`).join("");
}

const read = (repo: string, ...args: string[]) =>
  execFileSync("git", args, { cwd: repo, encoding: "utf8" }).trim();
const oid = (repo: string, revision: string) => read(repo, "rev-parse", revision);

async function repository(): Promise<string> {
  const repo = newRepo();
  git(["config", "core.autocrlf", "false"], repo);
  // Background maintenance would change files under a test that looks at them.
  git(["config", "maintenance.auto", "false"], repo);
  git(["config", "gc.auto", "0"], repo);
  commit(repo, "one", text());
  commit(repo, "two", text());
  await trust(repo);
  return repo;
}

/** `side` branches off `main`, gets what `side` adds, and `main` is checked out again. */
function branch(repo: string, side: () => void, name = "side"): void {
  git(["checkout", "-q", "-b", name], repo);
  side();
  git(["checkout", "-q", "main"], repo);
}

/** Two commits on `side`, one commit of its own on `main`. */
async function diverged(): Promise<string> {
  const repo = await repository();
  branch(repo, () => {
    commit(repo, "one", text({ 1: "side" }), "first of side");
    commit(repo, "one", text({ 1: "side", 8: "side too" }), "second of side");
  });
  commit(repo, "three", "main\n", "main moves");
  return repo;
}

const squash = (repo: string, name = "side") => {
  git(["merge", "-q", "--squash", name], repo);
  git(["commit", "-qm", `squash ${name}`], repo);
};

async function answerOf<T>(cwd: string, command: string, argv: string[]) {
  const { code, envelope } = await gglJson([command, ...argv], cwd);
  expect(envelope.error).toBeNull();
  expect(code).toBe(0);
  return { data: envelope.data as T, limits: envelope.limits.join("\n") };
}

const ancestry = (repo: string, ...argv: string[]) =>
  answerOf<AncestryData>(repo, "ancestry", argv.length === 0 ? ["side"] : argv);
const contribution = (repo: string, ...argv: string[]) =>
  answerOf<ContributionData>(repo, "contribution", argv.length === 0 ? ["side"] : argv);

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

/** Adds commits without a work tree, each holding `files` with the same contents. */
function appendCommits(repo: string, name: string, count: number, files: string[]): void {
  const added = files.map((file) => `M 100644 inline ${file}\ndata 2\nx\n\n`).join("");
  const one = (i: number) =>
    `commit refs/heads/${name}\ncommitter T <t@example.com> ${1_700_000_000 + i} +0000\n` +
    `data ${name.length}\n${name}\n${i === 0 ? `from refs/heads/${name}^0\n` : ""}${added}\n`;
  const input = Array.from({ length: count }, (_, i) => one(i)).join("");
  execFileSync("git", ["fast-import", "--quiet"], { cwd: repo, input });
}

describe("ancestry and contribution: in the target", () => {
  it("answers yes for a merged branch and lists what holds it", async () => {
    const repo = await diverged();
    git(["merge", "-q", "--no-ff", "-m", "merge side", "side"], repo);
    git(["tag", "-a", "-m", "v1", "v1", "side"], repo);
    git(["update-ref", "refs/remotes/origin/side", "side"], repo);
    git(["symbolic-ref", "refs/remotes/origin/HEAD", "refs/remotes/origin/side"], repo);

    const { data, limits } = await ancestry(repo);

    expect(data).toMatchObject({
      inTarget: "yes",
      how: "ancestor",
      lastCommit: null,
      revision: { name: "side", oid: oid(repo, "side"), ref: "refs/heads/side" },
      target: { name: "HEAD", ref: "refs/heads/main" },
      commits: { ahead: 0, behind: 2, copied: null },
      holds: {
        branches: { names: ["main", "side"], more: 0 },
        remoteBranches: { names: ["origin/side"], more: 0 },
        tags: { names: ["v1"], more: 0 }
      }
    });
    expect(limits).toContain("can have reverted the change");
    expect(limits).toContain("the stash, notes and reflogs were not searched");
    const added = await contribution(repo);
    expect(added.data).toMatchObject({ adds: "nothing", files: [], own: [] });
  });

  it("answers yes for a branch with nothing of its own, and names no commit", async () => {
    const repo = await repository();
    git(["branch", "side"], repo);
    commit(repo, "three", "main\n");

    const { data } = await ancestry(repo);

    expect(data).toMatchObject({ inTarget: "yes", commits: { ahead: 0, behind: 1 } });
  });

  it("answers likely for a rebased branch, never yes", async () => {
    const repo = await diverged();
    git(["checkout", "-q", "-b", "rebased", "side"], repo);
    git(["rebase", "-q", "main"], repo);
    git(["checkout", "-q", "main"], repo);
    git(["merge", "-q", "--ff-only", "rebased"], repo);

    const { data, limits } = await ancestry(repo);

    expect(data).toMatchObject({
      inTarget: "likely",
      how: "same patches",
      commits: { ahead: 2, copied: 2 }
    });
    expect(limits).toContain("go when their branch is deleted");
    const added = await contribution(repo);
    expect(added.data).toMatchObject({ adds: "nothing", files: [] });
    expect(added.data.own?.map((own) => own.copied)).toEqual([true, true]);
    expect(added.limits).toContain("nothing is about files");
  });

  it("answers likely for cherry-picked commits, and no while one is missing", async () => {
    const repo = await diverged();
    git(["cherry-pick", "side~1"], repo);

    const half = await ancestry(repo);
    expect(half.data).toMatchObject({
      inTarget: "no",
      commits: { ahead: 2, copied: 1 },
      lastCommit: { inTarget: "no" }
    });
    const added = await contribution(repo);
    expect(added.data).toMatchObject({
      adds: "yes",
      files: [{ path: "one", status: "M", additions: 1, deletions: 1 }],
      totals: { files: 1, additions: 1, deletions: 1 }
    });
    expect(added.data.own?.map((own) => [own.subject, own.copied])).toEqual([
      ["second of side", false],
      ["first of side", true]
    ]);

    git(["cherry-pick", "side"], repo);
    const whole = await ancestry(repo);
    expect(whole.data).toMatchObject({ inTarget: "likely", how: "same patches" });
  });

  it("tells a picked last commit apart from the history before it", async () => {
    const repo = await repository();
    branch(repo, () => {
      commit(repo, "one", text({ 1: "side" }), "not picked");
      commit(repo, "two", text({ 8: "side" }), "picked");
    });
    git(["cherry-pick", "side"], repo);

    const { data } = await ancestry(repo);

    expect(data.inTarget).toBe("no");
    expect(data.lastCommit?.inTarget).toBe("likely");
  });

  it("answers likely for a squashed branch", async () => {
    const repo = await diverged();
    squash(repo);

    const { data } = await ancestry(repo);

    expect(data).toMatchObject({ inTarget: "likely", how: "same content" });
    expect((await contribution(repo)).data.adds).toBe("nothing");
  });

  it("stays likely when the target changes other lines of the same file afterwards", async () => {
    const repo = await diverged();
    squash(repo);
    commit(repo, "one", text({ 1: "side", 5: "later", 8: "side too" }));

    expect((await ancestry(repo)).data.inTarget).toBe("likely");
  });

  it("answers unknown when the target changes the squashed lines afterwards", async () => {
    const repo = await diverged();
    squash(repo);
    commit(repo, "one", text({ 1: "later", 8: "side too" }));

    const { data } = await ancestry(repo);

    expect(data).toMatchObject({ inTarget: "unknown", how: null });
    expect(data.reason).toContain("conflicts");
    const added = await contribution(repo);
    expect(added.data).toMatchObject({
      adds: "conflict",
      files: [{ path: "one", kinds: ["contents"] }],
      totals: null
    });
  });
});

describe("ancestry: what must not be taken for in", () => {
  it("answers no for a squash that was reverted", async () => {
    const repo = await diverged();
    squash(repo);
    git(["revert", "--no-edit", "HEAD"], repo);

    expect((await ancestry(repo)).data.inTarget).toBe("no");
    expect((await contribution(repo)).data.adds).toBe("yes");
  });

  it("says that a merged and then reverted branch is in the history only", async () => {
    const repo = await diverged();
    git(["merge", "-q", "--no-ff", "-m", "merge side", "side"], repo);
    git(["revert", "--no-edit", "-m", "1", "HEAD"], repo);

    const { data, limits } = await ancestry(repo);

    expect(data).toMatchObject({ inTarget: "yes", how: "ancestor" });
    expect(limits).toContain("a later commit of the target can have reverted the change");
  });

  it("does not trust equal patches once one of them is reverted", async () => {
    const repo = await diverged();
    git(["cherry-pick", "side~1", "side"], repo);
    git(["revert", "--no-edit", "HEAD"], repo);

    const { data } = await ancestry(repo);

    expect(data).toMatchObject({ inTarget: "unknown", commits: { ahead: 2, copied: 2 } });
    expect(data.reason).toContain("revert");
    expect(data.lastCommit?.inTarget).toBe("unknown");
  });

  it("does not trust an equal patch in another place", async () => {
    const repo = await repository();
    // Git's patch ID ignores line numbers and white space.
    branch(repo, () => commit(repo, "one", text({ 3: "  added" })));
    commit(repo, "one", text({ 3: "added" }));

    const marked = read(repo, "cherry", "main", "side");
    const { data } = await ancestry(repo);

    expect(marked.startsWith("- ")).toBe(true);
    expect(data.inTarget).not.toBe("likely");
    expect(data.inTarget).not.toBe("yes");
  });

  it("does not count empty commits, which Git calls equal to any other empty one", async () => {
    const repo = await repository();
    branch(repo, () => git(["commit", "-q", "--allow-empty", "-m", "empty"], repo));
    git(["commit", "-q", "--allow-empty", "-m", "another empty"], repo);

    const { data } = await ancestry(repo);

    expect(data).toMatchObject({ inTarget: "unknown", commits: { ahead: 1, copied: 0 } });
    const added = await contribution(repo);
    expect(added.data).toMatchObject({ adds: "nothing" });
    expect(added.data.own).toMatchObject([{ empty: true, copied: false }]);
  });

  it("answers unknown for commits that undo each other", async () => {
    const repo = await repository();
    branch(repo, () => {
      commit(repo, "one", text({ 1: "side" }));
      git(["revert", "--no-edit", "HEAD"], repo);
    });
    commit(repo, "three", "main\n");

    const { data } = await ancestry(repo);

    expect(data.inTarget).toBe("unknown");
    expect(data.reason).toContain("no change to look for");
  });

  it("answers unknown for a squashed branch that merged the target afterwards", async () => {
    const repo = await diverged();
    squash(repo);
    git(["checkout", "-q", "side"], repo);
    git(["merge", "-q", "--no-edit", "-X", "theirs", "main"], repo);
    git(["checkout", "-q", "main"], repo);

    expect((await ancestry(repo)).data.inTarget).toBe("unknown");
    expect((await contribution(repo)).data.adds).toBe("nothing");
  });

  it("sees the change of a merge commit, which git cherry leaves out", async () => {
    const repo = await repository();
    branch(repo, () => commit(repo, "one", text({ 1: "side" })));
    branch(repo, () => commit(repo, "two", text({ 1: "topic" })), "topic");
    git(["checkout", "-q", "side"], repo);
    git(["merge", "-q", "--no-ff", "--no-commit", "topic"], repo);
    write(repo, "two", text({ 1: "topic", 8: "only in the merge" }));
    git(["commit", "-qam", "merge topic"], repo);
    git(["checkout", "-q", "main"], repo);
    git(["cherry-pick", "side~1", "topic"], repo);

    const marked = read(repo, "cherry", "main", "side");
    const { data } = await ancestry(repo);

    expect(marked.split("\n").every((line) => line.startsWith("- "))).toBe(true);
    expect(data.inTarget).not.toBe("likely");
    const added = await contribution(repo);
    expect(added.data.files).toMatchObject([{ path: "two" }]);
    expect(added.data.own?.filter((own) => own.merge)).toHaveLength(1);
  });

  it("proves nothing with a union merge, which can drop a deletion", async () => {
    const repo = await repository();
    commit(repo, ".gitattributes", "one merge=union\n");
    branch(repo, () => commit(repo, "one", text().replace("line 4\n", "")));
    commit(repo, "one", text({ 4: "changed" }));

    const { data } = await ancestry(repo);

    expect(data.inTarget).toBe("unknown");
    expect(data.reason).toContain("union");
    expect((await contribution(repo)).data.adds).toBe("unknown");
  });

  it("says that a target is behind its upstream", async () => {
    const repo = await diverged();
    git(["checkout", "-q", "-b", "ahead", "main"], repo);
    squash(repo);
    git(["checkout", "-q", "main"], repo);
    git(["update-ref", "refs/remotes/origin/main", "ahead"], repo);
    git(["config", "remote.origin.url", "."], repo);
    git(["config", "remote.origin.fetch", "+refs/heads/*:refs/remotes/origin/*"], repo);
    git(["config", "branch.main.remote", "origin"], repo);
    git(["config", "branch.main.merge", "refs/heads/main"], repo);

    const { data, limits } = await ancestry(repo, "side", "--target", "main");

    expect(data.inTarget).toBe("no");
    expect(limits).toContain("1 commits behind refs/remotes/origin/main");
    const upstream = await ancestry(repo, "side", "--target", "origin/main");
    expect(upstream.data.inTarget).toBe("likely");
  });
});

describe("ancestry: when it can't know", () => {
  it("answers unknown, never no, in a shallow clone", async () => {
    const source = await diverged();
    git(["branch", "old", "main~1"], source);
    const clone = path.join(tempDir(), "clone");
    const url = pathToFileURL(source).href;
    git(["clone", "-q", "--depth", "2", "--no-single-branch", url, clone], source);
    await trust(clone);

    const { data, limits } = await ancestry(clone, "origin/side");

    expect(data).toMatchObject({ inTarget: "unknown", lastCommit: null });
    expect(limits).toContain("shallow clone: older history is missing");
    const added = await contribution(clone, "origin/side");
    expect(added.data).toMatchObject({ adds: "unknown", files: null, totals: null });
    expect((await ancestry(clone, "origin/old")).data.inTarget).toBe("yes");
  });

  it("answers unknown for unrelated histories", async () => {
    const repo = await repository();
    git(["checkout", "-q", "--orphan", "side"], repo);
    git(["rm", "-qrf", "."], repo);
    commit(repo, "other", "x\n");
    git(["checkout", "-q", "main"], repo);

    const { data } = await ancestry(repo);

    expect(data).toMatchObject({ inTarget: "unknown", lastCommit: null });
    expect(data.reason).toContain("unrelated");
    expect((await contribution(repo)).data).toMatchObject({ adds: "unknown", files: null });
  });

  it("answers unknown when replace refs change the history", async () => {
    const repo = await diverged();
    git(["replace", "--graft", "main", "side"], repo);

    const { data, limits } = await ancestry(repo);

    expect(data.inTarget).toBe("unknown");
    expect(limits).toContain("replace refs");
  });

  it("fetches nothing in a partial clone and still answers", async () => {
    const source = await diverged();
    // Both sides change `one`, so comparing them needs contents the clone lacks.
    commit(source, "one", text({ 5: "main" }), "main changes one");
    git(["config", "uploadpack.allowFilter", "true"], source);
    const clone = path.join(tempDir(), "clone");
    const url = pathToFileURL(source).href;
    git(["clone", "-q", "--filter=blob:none", "--no-checkout", url, clone], source);
    git(["config", "maintenance.auto", "false"], clone);
    await trust(clone);
    const before = snapshot(path.join(clone, ".git", "objects"));

    const { data, limits } = await ancestry(clone, "origin/side", "--target", "origin/main");

    expect(data.inTarget).toBe("unknown");
    expect(data.commits).toMatchObject({ ahead: 2, behind: 2 });
    expect(data.holds?.remoteBranches.names).toEqual(["origin/side"]);
    expect(limits).toContain("partial clone: missing objects were not fetched");
    const added = await contribution(clone, "origin/side", "--target", "origin/main");
    expect(added.data.adds).toBe("unknown");
    expect(added.data.own).toHaveLength(2);
    expect(snapshot(path.join(clone, ".git", "objects"))).toEqual(before);
  });

  it("answers unavailable with an old Git or a merge driver", async () => {
    const repo = await diverged();
    const context = {
      cwd: repo,
      gitBinary: resolveGitBinary(undefined),
      isTerminal: false,
      ask: () => Promise.resolve("")
    };
    const old = () => Promise.resolve({ major: 2, minor: 37 });

    const added = await createContributionCommand(old).run(context, { revision: "side" });
    const asked = await createAncestryCommand(old).run(context, { revision: "side" });

    expect(added.data).toMatchObject({
      adds: "unavailable",
      reason: "a trial merge needs Git 2.38 or newer"
    });
    expect(asked.data).toMatchObject({ inTarget: "unknown" });

    git(["config", "merge.ours.driver", "true"], repo);
    expect((await contribution(repo)).data.adds).toBe("unavailable");
    expect((await ancestry(repo)).data.inTarget).toBe("unknown");
  });
});

describe("ancestry and contribution: input, limits and safety", () => {
  it("refuses dashes, unknown names, the target itself and a name of two things", async () => {
    const repo = await diverged();
    const refused = async (argv: string[]) => {
      const { code, envelope } = await gglJson(["ancestry", ...argv], repo);
      expect(code).toBe(2);
      return envelope.error?.message ?? "";
    };

    expect(await refused(["-x"])).toContain("dash");
    expect(await refused(["side", "--target=-x"])).toContain("dash");
    expect(await refused(["nothing-here"])).toContain("Not a commit");
    expect(await refused(["main"])).toContain("the target itself");
    expect(await refused([])).toContain("needs a revision");
    git(["tag", "-a", "-m", "old", "side", "main"], repo);
    expect(await refused(["side"])).toContain("Ambiguous name");
    expect((await ancestry(repo, "refs/heads/side")).data.inTarget).toBe("no");
  });

  it("changes nothing in the repository", async () => {
    const repo = await diverged();
    squash(repo);
    write(repo, "one", "not committed\n");
    write(repo, "new", "untracked\n");
    const before = snapshot(repo);

    await ancestry(repo);
    await contribution(repo);
    await contribution(repo, "side", "--target", "main~1");

    expect(snapshot(repo)).toEqual(before);
  });

  it("names what it cuts from the lists of refs, commits and files", async () => {
    const repo = await repository();
    branch(repo, () => {
      for (let i = 0; i <= CONTRIBUTION_FILE_LIMIT; i++) write(repo, `file-${i}`, `${i}\n`);
      git(["add", "-A"], repo);
      git(["commit", "-qm", "many files"], repo);
      for (let i = 0; i < CONTRIBUTION_COMMIT_LIMIT; i++) {
        git(["commit", "-q", "--allow-empty", "-m", `empty ${i}`], repo);
      }
    });
    const tip = oid(repo, "side");
    const refs = Array.from(
      { length: HOLDER_LIMIT + 3 },
      (_, i) => `create refs/tags/t${i} ${tip}\n`
    ).join("");
    execFileSync("git", ["update-ref", "--stdin"], { cwd: repo, input: refs });

    const { data, limits } = await ancestry(repo);
    expect(data.holds?.tags).toMatchObject({ more: 3 });
    expect(data.holds?.tags.names).toHaveLength(HOLDER_LIMIT);
    expect(limits).toContain(`holds tags: ${HOLDER_LIMIT} of ${HOLDER_LIMIT + 3} shown`);
    const added = await contribution(repo);
    expect(added.data.own).toHaveLength(CONTRIBUTION_COMMIT_LIMIT);
    expect(added.data.files).toHaveLength(CONTRIBUTION_FILE_LIMIT);
    expect(added.data.totals?.files).toBe(CONTRIBUTION_FILE_LIMIT + 1);
    expect(added.limits).toContain(`commits: 50 of 51 shown`);
    expect(added.limits).toContain(`files: 200 of 201 shown`);
  });

  it("says that patches were not compared when a side has too many commits", async () => {
    const repo = await diverged();
    squash(repo);
    appendCommits(repo, "main", PATCH_LIMIT, []);

    const { data, limits } = await ancestry(repo);

    expect(data).toMatchObject({ inTarget: "likely", commits: { ahead: 2, copied: null } });
    expect(limits).toContain(`equal patches: not compared, more than ${PATCH_LIMIT} commits`);
    expect((await contribution(repo)).data.own?.[0]).toMatchObject({ copied: null, empty: null });
  });

  it("proves nothing when too many files changed to read their merge attributes", async () => {
    const repo = await repository();
    git(["branch", "side"], repo);
    const names = Array.from({ length: ATTRIBUTE_PATH_LIMIT + 1 }, (_, i) => `many/${i}`);
    appendCommits(repo, "side", 1, names);
    appendCommits(repo, "main", 1, names);

    const { data } = await ancestry(repo);

    expect(data.inTarget).toBe("unknown");
    expect(data.reason).toContain("merge attributes were not read");
  });

  it("proves nothing when merge.default makes every file a union", async () => {
    const repo = await diverged();
    squash(repo);
    git(["config", "merge.default", "union"], repo);

    expect((await ancestry(repo)).data.inTarget).toBe("unknown");
  });

  it("prints the same facts as text", async () => {
    const repo = await diverged();

    const asked = await ggl(["ancestry", "side"], repo);
    const added = await ggl(["contribution", "side"], repo);

    expect(asked.out).toContain("no: the target's history lacks commits of it");
    expect(asked.out).toContain("branches: side");
    expect(asked.out).toContain("remoteBranches: none");
    expect(added.out).toContain("yes: merging it would change these files");
    expect(added.out).toContain("M one +2 -2");
    expect(added.out).toContain("first of side");
  });
});

/** A small repeatable random number generator. */
function random(seed: number): (below: number) => number {
  let state = seed;
  return (below) => {
    state = (state * 1_103_515_245 + 12_345) % 2_147_483_648;
    return Math.floor(state / 65_536) % below;
  };
}

/** Git without a throw: whether the command succeeded. */
function attempt(repo: string, args: string[]): boolean {
  try {
    execFileSync("git", args, { cwd: repo, stdio: "ignore" });
    return true;
  } catch {
    return false;
  }
}

/** A branch of a few commits, and a target that takes over some of it in some way. */
async function generated(seed: number): Promise<string> {
  const next = random(seed);
  const repo = await repository();
  const edit = (label: string) => {
    const file = next(2) === 0 ? "one" : "two";
    // A revert of the last commit can have removed a file.
    const at = path.join(repo, file);
    const lines = (fs.existsSync(at) ? fs.readFileSync(at, "utf8") : text()).split("\n");
    lines[next(12)] = label;
    commit(repo, file, lines.join("\n"), label);
  };
  branch(repo, () => {
    const count = 1 + next(3);
    for (let i = 0; i < count; i++) edit(`side ${i}`);
  });
  const own = read(repo, "rev-list", "--reverse", "main..side").split("\n");
  for (let step = next(4); step >= 0; step--) {
    const action = next(6);
    if (action === 0) edit(`main ${step}`);
    if (action === 1 && !attempt(repo, ["cherry-pick", own[next(own.length)]])) {
      git(["cherry-pick", "--abort"], repo);
    }
    if (action === 2) {
      for (const one of own) {
        if (!attempt(repo, ["cherry-pick", one])) git(["cherry-pick", "--abort"], repo);
      }
    }
    if (action === 3) {
      if (attempt(repo, ["merge", "--squash", "side"])) attempt(repo, ["commit", "-qm", "squash"]);
      else git(["reset", "-q", "--hard"], repo);
    }
    if (action === 4 && !attempt(repo, ["merge", "-q", "--no-edit", "side"])) {
      git(["merge", "--abort"], repo);
    }
    if (action === 5 && !attempt(repo, ["revert", "--no-edit", "-m", "1", "HEAD"])) {
      attempt(repo, ["revert", "--abort"]);
      attempt(repo, ["revert", "--no-edit", "HEAD"]);
      attempt(repo, ["revert", "--abort"]);
    }
  }
  return repo;
}

type RealMerge = { tree: string; paths: string[] };

/** What a real merge of `side` into `main` gives in a copy, or null with conflicts. */
function realMerge(repo: string): RealMerge | null {
  const copy = path.join(tempDir(), "copy");
  git(["clone", "-q", "--no-local", repo, copy], repo);
  git(["config", "core.autocrlf", "false"], copy);
  git(["config", "user.name", "Test"], copy);
  git(["config", "user.email", "test@example.com"], copy);
  if (!attempt(copy, ["merge", "-q", "--no-ff", "--no-commit", "origin/side"])) {
    expect(read(copy, "ls-files", "--unmerged")).not.toBe("");
    return null;
  }
  const changed = read(copy, "diff", "--cached", "--name-only", "--no-renames", "HEAD");
  return { tree: read(copy, "write-tree"), paths: changed.split("\n").filter(Boolean) };
}

describe("ancestry: generated histories", () => {
  it("agrees with what Git's own commands say", { timeout: 360_000 }, async () => {
    const seen = new Set<string>();
    for (let seed = 1; seed <= 30; seed++) {
      const repo = await generated(seed);
      const { data } = await ancestry(repo);
      seen.add(data.inTarget);
      const at = `seed ${seed}: ${data.inTarget}, ${data.reason}`;

      const ancestor = attempt(repo, ["merge-base", "--is-ancestor", "side", "main"]);
      expect(data.inTarget === "yes", at).toBe(ancestor);
      expect(data.commits?.ahead, at).toBe(Number(read(repo, "rev-list", "--count", "main..side")));
      expect(data.commits?.behind, at).toBe(
        Number(read(repo, "rev-list", "--count", "side..main"))
      );
      const listed = read(repo, "branch", "--contains", "side", "--format=%(refname:short)");
      expect(data.holds?.branches.names, at).toEqual(listed.split("\n"));
      if (ancestor) continue;
      const equal = read(repo, "cherry", "main", "side")
        .split("\n")
        .filter((line) => line.startsWith("- "));
      expect(data.commits?.copied, at).toBe(equal.length);
      const merged = realMerge(repo);
      const same = merged?.tree === oid(repo, "main^{tree}");
      // "likely" only where a real merge changes nothing, "no" never where it conflicts.
      if (data.inTarget === "likely") expect(same, at).toBe(true);
      if (data.inTarget === "no") expect(merged !== null && !same, at).toBe(true);
      const added = await contribution(repo);
      const expected = merged === null ? "conflict" : same ? "nothing" : "yes";
      expect(added.data.adds, at).toBe(expected);
      if (expected === "yes") {
        const names = added.data.files?.map((file) => file.path);
        expect(names, at).toEqual(merged?.paths);
      }
    }
    expect([...seen].sort()).toEqual(["likely", "no", "unknown", "yes"]);
  });
});
