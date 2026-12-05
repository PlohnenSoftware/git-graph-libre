// SPDX-License-Identifier: AGPL-3.0-or-later

import * as cp from "node:child_process";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";

import { simpleGit } from "simple-git";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import {
  abortMultiMerge,
  continueMultiMerge,
  type MultiMergeInput,
  startMultiMerge
} from "@/backend/actions/multiMerge";
import { loadOperationState } from "@/backend/queries/operationState";
import type { GitMultiMergeMode, GitMultiMergeSource } from "@/backend/types";

/**
 * Real-Git tests for multi-merge: temporary repositories with an isolated
 * global config, outcomes asserted by the refs, the merge parents and
 * subjects, the working tree and the state record (see "Multi-merge" in the
 * knowledge base, decisions MM1–MM5).
 */

const tempDirs: string[] = [];
const savedEnv: Record<string, string | undefined> = {};
const isolatedEnv: Record<string, string> = {};

function tempDir(prefix: string): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

function git(args: string[], cwd: string, env: Record<string, string> = {}): string {
  return cp.execFileSync("git", args, {
    cwd,
    encoding: "utf8",
    stdio: ["ignore", "pipe", "pipe"],
    env: { ...process.env, ...isolatedEnv, ...env }
  });
}

function dateEnv(day: number): Record<string, string> {
  const date = `2026-01-${String(day).padStart(2, "0")}T10:00:00Z`;
  return { GIT_AUTHOR_DATE: date, GIT_COMMITTER_DATE: date };
}

function commitFile(dir: string, file: string, content: string, day: number): string {
  fs.writeFileSync(path.join(dir, file), content);
  git(["add", file], dir);
  git(["commit", "-q", "-m", `${file}: ${content.trim()}`], dir, dateEnv(day));
  return rev(dir, "HEAD");
}

/** `main` with one commit holding `a.txt`, checked out. */
function makeRepo(): string {
  const dir = tempDir("ggl-multi-merge-");
  git(["init", "-q", "-b", "main"], dir);
  git(["config", "user.name", "Fixture"], dir);
  git(["config", "user.email", "fixture@example.test"], dir);
  git(["config", "commit.gpgsign", "false"], dir);
  commitFile(dir, "a.txt", "base\n", 1);
  return dir;
}

/** A branch cut from `from` with one commit, leaving `main` checked out. */
function branchWithCommit(
  dir: string,
  branch: string,
  file: string,
  content: string,
  day: number,
  from = "main"
): string {
  git(["checkout", "-q", "-b", branch, from], dir);
  const hash = commitFile(dir, file, content, day);
  git(["checkout", "-q", "main"], dir);
  return hash;
}

function rev(dir: string, ref: string): string {
  return git(["rev-parse", ref], dir).trim();
}

function parents(dir: string, ref: string): string[] {
  return git(["rev-list", "--parents", "-n", "1", ref], dir).trim().split(" ").slice(1);
}

function subject(dir: string, ref: string): string {
  return git(["log", "-1", "--format=%s", ref], dir).trim();
}

function headBranch(dir: string): string | null {
  try {
    return git(["symbolic-ref", "--short", "-q", "HEAD"], dir).trim();
  } catch {
    return null;
  }
}

function gitDirOf(dir: string): string {
  const out = git(["rev-parse", "--git-dir"], dir).trim();
  return path.isAbsolute(out) ? out : path.join(dir, out);
}

function hasState(dir: string): boolean {
  return fs.existsSync(path.join(gitDirOf(dir), "ggl-multi-merge", "state.json"));
}

function branch(name: string, remote = false): GitMultiMergeSource {
  return { kind: "branch", name, remote };
}

function input(
  dir: string,
  target: string,
  sources: GitMultiMergeSource[],
  extra: Partial<MultiMergeInput> = {}
): MultiMergeInput {
  return {
    repo: dir,
    binary: "git",
    dateType: "Author Date",
    target,
    sources,
    mode: "chain",
    ...extra
  };
}

function start(
  dir: string,
  target: string,
  sources: GitMultiMergeSource[],
  mode: GitMultiMergeMode = "chain"
) {
  return startMultiMerge(simpleGit(dir), input(dir, target, sources, { mode }));
}

/** A `gpg.program` that signs anything with a fixed fake signature and logs each call. */
function useFakeGpg(dir: string): string {
  const gpgDir = tempDir("ggl-multi-merge-gpg-");
  const log = path.join(gpgDir, "calls.log");
  const fakeGpg = path.join(gpgDir, "gpg.sh");
  fs.writeFileSync(
    fakeGpg,
    [
      "#!/bin/sh",
      `echo call >> '${log}'`,
      "cat > /dev/null",
      'echo "[GNUPG:] SIG_CREATED D 1 8 00 1700000000 FAKE" >&2',
      "printf '%s\\n' '-----BEGIN PGP SIGNATURE-----' '' 'ZmFrZQ==' '-----END PGP SIGNATURE-----'"
    ].join("\n"),
    { mode: 0o755 }
  );
  git(["config", "commit.gpgsign", "true"], dir);
  git(["config", "gpg.program", fakeGpg], dir);
  git(["config", "user.signingkey", "FAKE"], dir);
  return log;
}

function signCalls(log: string): number {
  return fs.existsSync(log) ? fs.readFileSync(log, "utf8").split("\n").filter(Boolean).length : 0;
}

function control(dir: string) {
  return { repo: dir, binary: "git" };
}

/** Three branches whose two oldest conflict on `a.txt`, plus a clean newer one. */
function makeConflictRepo(): string {
  const dir = makeRepo();
  branchWithCommit(dir, "c1", "a.txt", "one\n", 2);
  branchWithCommit(dir, "c2", "a.txt", "two\n", 3);
  branchWithCommit(dir, "s3", "f3.txt", "three\n", 4);
  return dir;
}

beforeAll(() => {
  const home = tempDir("ggl-multi-merge-home-");
  const globalConfig = path.join(home, "gitconfig");
  fs.writeFileSync(globalConfig, "");
  Object.assign(isolatedEnv, {
    GIT_CONFIG_GLOBAL: globalConfig,
    GIT_CONFIG_NOSYSTEM: "1"
  });
  for (const key of ["GIT_CONFIG_GLOBAL", "GIT_CONFIG_NOSYSTEM"]) {
    savedEnv[key] = process.env[key];
    process.env[key] = isolatedEnv[key];
  }
});

afterAll(() => {
  for (const [key, value] of Object.entries(savedEnv)) {
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
  for (const dir of tempDirs) fs.rmSync(dir, { recursive: true, force: true });
});

describe("multi-merge without conflicts (real Git)", () => {
  it("merges the two oldest tips, then each newer one, and fast-forwards the checked-out target", async () => {
    const dir = makeRepo();
    const s1 = branchWithCommit(dir, "s1", "f1.txt", "one\n", 5);
    const s2 = branchWithCommit(dir, "s2", "f2.txt", "two\n", 3);
    const s3 = branchWithCommit(dir, "s3", "f3.txt", "three\n", 4);

    await start(dir, "main", [branch("s1"), branch("s2"), branch("s3")]);

    const final = rev(dir, "main");
    const [m1, last] = parents(dir, final);
    expect(last).toBe(s1);
    expect(parents(dir, m1 as string)).toEqual([s2, s3]);
    expect(subject(dir, m1 as string)).toBe("Merge branches 's2' and 's3'");
    expect(subject(dir, final)).toBe("Merge branch 's1'");
    expect(headBranch(dir)).toBe("main");
    expect(git(["status", "--porcelain"], dir)).toBe("");
    for (const file of ["f1.txt", "f2.txt", "f3.txt"]) {
      expect(fs.existsSync(path.join(dir, file))).toBe(true);
    }
    expect(hasState(dir)).toBe(false);
  });

  it("moves a target checked out nowhere with update-ref and leaves HEAD alone", async () => {
    const dir = makeRepo();
    branchWithCommit(dir, "s1", "f1.txt", "one\n", 2);
    branchWithCommit(dir, "s2", "f2.txt", "two\n", 3);
    git(["checkout", "-q", "-b", "work"], dir);
    const oldMain = rev(dir, "main");

    await start(dir, "main", [branch("s1"), branch("s2")]);

    expect(rev(dir, "main")).not.toBe(oldMain);
    expect(parents(dir, "main")).toEqual([rev(dir, "s1"), rev(dir, "s2")]);
    expect(headBranch(dir)).toBe("work");
    expect(rev(dir, "work")).toBe(oldMain);
    expect(git(["reflog", "-1", "--format=%gs", "main"], dir).trim()).toBe(
      "multi-merge: fast-forward main"
    );
  });

  it("names remote-tracking branches as git merge does", async () => {
    const dir = makeRepo();
    branchWithCommit(dir, "s1", "f1.txt", "one\n", 2);
    const remoteTip = branchWithCommit(dir, "tmp", "f2.txt", "two\n", 3);
    git(["update-ref", "refs/remotes/origin/x", remoteTip], dir);
    git(["branch", "-q", "-D", "tmp"], dir);

    await start(dir, "main", [branch("origin/x", true), branch("s1")]);

    expect(subject(dir, "main")).toBe("Merge branch 's1', remote-tracking branch 'origin/x'");
  });

  it("sorts the target's tip in with the sources when none of them contains it (MM1)", async () => {
    const dir = makeRepo();
    const s1 = branchWithCommit(dir, "s1", "f1.txt", "one\n", 5);
    const s2 = branchWithCommit(dir, "s2", "f2.txt", "two\n", 3);
    const oldMain = commitFile(dir, "main.txt", "moved\n", 6);

    await start(dir, "main", [branch("s1"), branch("s2")]);

    const [m1, last] = parents(dir, "main");
    expect(last).toBe(oldMain);
    expect(parents(dir, m1 as string)).toEqual([s2, s1]);
    expect(subject(dir, "main")).toBe("Merge branch 'main'");
    expect(headBranch(dir)).toBe("main");
    expect(fs.existsSync(path.join(dir, "main.txt"))).toBe(true);
  });

  it("merges selected commits, leaving out any another selected commit contains (MM4)", async () => {
    const dir = makeRepo();
    const a = branchWithCommit(dir, "s1", "f1.txt", "one\n", 2);
    git(["checkout", "-q", "s1"], dir);
    const b = commitFile(dir, "f1b.txt", "one b\n", 3);
    git(["checkout", "-q", "main"], dir);
    const c = branchWithCommit(dir, "s2", "f2.txt", "two\n", 4);
    git(["checkout", "-q", "--detach", "main"], dir);
    const d = commitFile(dir, "f4.txt", "four\n", 5);
    git(["checkout", "-q", "main"], dir);

    await start(dir, "main", [
      { kind: "commit", hash: d, branch: null },
      { kind: "commit", hash: a, branch: null },
      { kind: "commit", hash: b, branch: { name: "s1", remote: false } },
      { kind: "commit", hash: c, branch: { name: "s2", remote: false } }
    ]);

    const [m1, last] = parents(dir, "main");
    expect(last).toBe(d);
    expect(parents(dir, m1 as string)).toEqual([b, c]);
    expect(subject(dir, m1 as string)).toBe("Merge branches 's1' and 's2'");
    expect(subject(dir, "main")).toBe(`Merge commit '${d}'`);
  });

  it("names a commit by hash when the branch it was labeled with has moved on", async () => {
    const dir = makeRepo();
    const a = branchWithCommit(dir, "s1", "f1.txt", "one\n", 2);
    git(["checkout", "-q", "s1"], dir);
    commitFile(dir, "f1b.txt", "moved\n", 3);
    git(["checkout", "-q", "main"], dir);
    const c = branchWithCommit(dir, "s2", "f2.txt", "two\n", 4);

    await start(dir, "main", [
      { kind: "commit", hash: a, branch: { name: "s1", remote: false } },
      { kind: "commit", hash: c, branch: null }
    ]);

    expect(subject(dir, "main")).toBe(`Merge commit '${a}'; commit '${c}'`);
  });

  it("refuses when everything selected is already in the target, changing nothing", async () => {
    const dir = makeRepo();
    branchWithCommit(dir, "s1", "f1.txt", "one\n", 2);
    git(["merge", "-q", "--ff-only", "s1"], dir);
    const before = rev(dir, "main");

    await expect(start(dir, "main", [branch("s1")])).rejects.toThrow(/already merged/);
    expect(rev(dir, "main")).toBe(before);
  });

  it("refuses a target that another worktree has checked out", async () => {
    const dir = makeRepo();
    branchWithCommit(dir, "s1", "f1.txt", "one\n", 2);
    branchWithCommit(dir, "s2", "f2.txt", "two\n", 3);
    git(["checkout", "-q", "-b", "work"], dir);
    git(["worktree", "add", "-q", path.join(tempDir("ggl-multi-merge-wt-"), "wt"), "main"], dir);

    await expect(start(dir, "main", [branch("s1"), branch("s2")])).rejects.toThrow(
      /another worktree/
    );
  });

  it("refuses on a Git too old to build the chain", async () => {
    const dir = makeRepo();
    branchWithCommit(dir, "s1", "f1.txt", "one\n", 2);
    await expect(
      startMultiMerge(
        simpleGit(dir),
        input(dir, "main", [branch("s1")], { checkSupport: () => Promise.resolve(false) })
      )
    ).rejects.toThrow(/2\.38/);
  });

  it.skipIf(process.platform === "win32")(
    "signs the merges it writes when commit.gpgSign is set",
    async () => {
      const dir = makeRepo();
      branchWithCommit(dir, "s1", "f1.txt", "one\n", 2);
      branchWithCommit(dir, "s2", "f2.txt", "two\n", 3);
      useFakeGpg(dir);

      await start(dir, "main", [branch("s1"), branch("s2")]);

      expect(git(["cat-file", "commit", "main"], dir)).toContain("gpgsig -----BEGIN PGP SIGNATURE");
    }
  );
});

describe("multi-merge with conflicts (real Git)", () => {
  it("stops on the conflicting merge in the working tree and changes no branch", async () => {
    const dir = makeConflictRepo();
    const before = rev(dir, "main");

    await start(dir, "main", [branch("c1"), branch("c2"), branch("s3")]);

    expect(rev(dir, "main")).toBe(before);
    expect(headBranch(dir)).toBeNull();
    expect(rev(dir, "HEAD")).toBe(rev(dir, "c1"));
    expect(rev(dir, "MERGE_HEAD")).toBe(rev(dir, "c2"));
    expect(hasState(dir)).toBe(true);
    const state = await loadOperationState(simpleGit(dir), { repo: dir });
    expect(state.multiMerge).toEqual({
      target: "main",
      phase: "conflict",
      step: 1,
      total: 2,
      merging: { kind: "branch", name: "c2" },
      octopus: false,
      mergeInProgress: true
    });
    expect(state.conflictFiles).toEqual(["a.txt"]);
  });

  it("continues after the user resolves, builds the rest and fast-forwards", async () => {
    const dir = makeConflictRepo();
    const c1 = rev(dir, "c1");
    const c2 = rev(dir, "c2");
    const s3 = rev(dir, "s3");
    await start(dir, "main", [branch("c1"), branch("c2"), branch("s3")]);
    fs.writeFileSync(path.join(dir, "a.txt"), "resolved\n");
    git(["add", "a.txt"], dir);

    await continueMultiMerge(simpleGit(dir), control(dir));

    const [m1, last] = parents(dir, "main");
    expect(last).toBe(s3);
    expect(parents(dir, m1 as string)).toEqual([c1, c2]);
    expect(subject(dir, m1 as string)).toBe("Merge branches 'c1' and 'c2'");
    expect(subject(dir, "main")).toBe("Merge branch 's3'");
    expect(headBranch(dir)).toBe("main");
    expect(fs.readFileSync(path.join(dir, "a.txt"), "utf8")).toBe("resolved\n");
    expect(git(["status", "--porcelain"], dir)).toBe("");
    expect(hasState(dir)).toBe(false);
  });

  it("accepts a resolution the user committed themselves", async () => {
    const dir = makeConflictRepo();
    await start(dir, "main", [branch("c1"), branch("c2"), branch("s3")]);
    fs.writeFileSync(path.join(dir, "a.txt"), "resolved\n");
    git(["add", "a.txt"], dir);
    git(["commit", "-q", "--no-edit"], dir);

    await continueMultiMerge(simpleGit(dir), control(dir));

    expect(parents(dir, "main")[1]).toBe(rev(dir, "s3"));
    expect(headBranch(dir)).toBe("main");
    expect(hasState(dir)).toBe(false);
  });

  it("stops again on a later merge of the chain", async () => {
    const dir = makeRepo();
    const s1 = branchWithCommit(dir, "s1", "f1.txt", "one\n", 2);
    branchWithCommit(dir, "c1", "a.txt", "one\n", 3);
    const c2 = branchWithCommit(dir, "c2", "a.txt", "two\n", 4);

    await start(dir, "main", [branch("c2"), branch("c1"), branch("s1")]);

    const stopped = await loadOperationState(simpleGit(dir), { repo: dir });
    expect(stopped.multiMerge?.step).toBe(2);
    expect(parents(dir, "HEAD")).toEqual([s1, rev(dir, "c1")]);
    fs.writeFileSync(path.join(dir, "a.txt"), "both\n");
    git(["add", "a.txt"], dir);
    await continueMultiMerge(simpleGit(dir), control(dir));
    expect(parents(dir, "main")[1]).toBe(c2);
    expect(headBranch(dir)).toBe("main");
  });

  it("refuses to continue over unmerged paths and keeps the record", async () => {
    const dir = makeConflictRepo();
    await start(dir, "main", [branch("c1"), branch("c2")]);

    await expect(continueMultiMerge(simpleGit(dir), control(dir))).rejects.toThrow(
      /Unmerged paths/
    );
    expect(hasState(dir)).toBe(true);
  });

  it("aborts back to the original checkout, as if nothing had happened", async () => {
    const dir = makeConflictRepo();
    const before = rev(dir, "main");
    await start(dir, "main", [branch("c1"), branch("c2"), branch("s3")]);

    await abortMultiMerge(simpleGit(dir), control(dir));

    expect(rev(dir, "main")).toBe(before);
    expect(headBranch(dir)).toBe("main");
    expect(fs.existsSync(path.join(gitDirOf(dir), "MERGE_HEAD"))).toBe(false);
    expect(git(["status", "--porcelain"], dir)).toBe("");
    expect(hasState(dir)).toBe(false);
    const state = await loadOperationState(simpleGit(dir), { repo: dir });
    expect(state.multiMerge).toBeUndefined();
  });

  it("refuses a conflict over local changes before touching anything", async () => {
    const dir = makeConflictRepo();
    fs.writeFileSync(path.join(dir, "a.txt"), "local edit\n");

    await expect(start(dir, "main", [branch("c1"), branch("c2")])).rejects.toThrow(
      /Nothing was changed/
    );
    expect(headBranch(dir)).toBe("main");
    expect(hasState(dir)).toBe(false);
    expect(fs.readFileSync(path.join(dir, "a.txt"), "utf8")).toBe("local edit\n");
  });

  it("refuses to start while a multi-merge is stopped", async () => {
    const dir = makeConflictRepo();
    await start(dir, "main", [branch("c1"), branch("c2")]);

    await expect(start(dir, "main", [branch("s3")])).rejects.toThrow(/already in progress/);
  });
});

describe("multi-merge in octopus mode (real Git, MM5)", () => {
  it("writes one merge whose parents are the sorted commits, oldest first, with Git's octopus tree", async () => {
    const dir = makeRepo();
    const s1 = branchWithCommit(dir, "s1", "f1.txt", "one\n", 5);
    const s2 = branchWithCommit(dir, "s2", "f2.txt", "two\n", 3);
    const s3 = branchWithCommit(dir, "s3", "f3.txt", "three\n", 4);

    await start(dir, "main", [branch("s1"), branch("s2"), branch("s3")], "octopus");

    expect(parents(dir, "main")).toEqual([s2, s3, s1]);
    expect(subject(dir, "main")).toBe("Merge branches 's2', 's3' and 's1'");
    expect(headBranch(dir)).toBe("main");
    expect(git(["status", "--porcelain"], dir)).toBe("");
    expect(hasState(dir)).toBe(false);
    git(["checkout", "-q", "-b", "check", s2], dir);
    git(["merge", "-q", "--no-edit", "s3", "s1"], dir);
    expect(rev(dir, "check^{tree}")).toBe(rev(dir, "main^{tree}"));
  });

  it("makes the target's own tip a parent, by date, when no commit contains it (MM1)", async () => {
    const dir = makeRepo();
    const s1 = branchWithCommit(dir, "s1", "f1.txt", "one\n", 5);
    const s2 = branchWithCommit(dir, "s2", "f2.txt", "two\n", 3);
    const s3 = branchWithCommit(dir, "s3", "f3.txt", "three\n", 7);
    const oldMain = commitFile(dir, "main.txt", "moved\n", 6);

    await start(dir, "main", [branch("s1"), branch("s2"), branch("s3")], "octopus");

    expect(parents(dir, "main")).toEqual([s2, s1, oldMain, s3]);
    expect(subject(dir, "main")).toBe("Merge branches 's2', 's1' and 's3'");
    expect(fs.existsSync(path.join(dir, "main.txt"))).toBe(true);
  });

  it("writes an ordinary merge when only two commits are left to merge", async () => {
    const dir = makeRepo();
    const s1 = branchWithCommit(dir, "s1", "f1.txt", "one\n", 2);
    const s2 = branchWithCommit(dir, "s2", "f2.txt", "two\n", 3);

    await start(dir, "main", [branch("s1"), branch("s2")], "octopus");

    expect(parents(dir, "main")).toEqual([s1, s2]);
    expect(subject(dir, "main")).toBe("Merge branches 's1' and 's2'");
  });

  it("refuses a mode it does not know, changing nothing", async () => {
    const dir = makeRepo();
    branchWithCommit(dir, "s1", "f1.txt", "one\n", 2);
    const before = rev(dir, "main");

    await expect(
      startMultiMerge(
        simpleGit(dir),
        input(dir, "main", [branch("s1")], { mode: "fan" as GitMultiMergeMode })
      )
    ).rejects.toThrow(/not a multi-merge mode/);
    expect(rev(dir, "main")).toBe(before);
  });

  it.skipIf(process.platform === "win32")(
    "signs the octopus merge and none of the scaffolding behind it",
    async () => {
      const dir = makeRepo();
      branchWithCommit(dir, "s1", "f1.txt", "one\n", 2);
      branchWithCommit(dir, "s2", "f2.txt", "two\n", 3);
      branchWithCommit(dir, "s3", "f3.txt", "three\n", 4);
      const log = useFakeGpg(dir);

      await start(dir, "main", [branch("s1"), branch("s2"), branch("s3")], "octopus");

      expect(parents(dir, "main")).toHaveLength(3);
      expect(git(["cat-file", "commit", "main"], dir)).toContain("gpgsig -----BEGIN PGP SIGNATURE");
      expect(signCalls(log)).toBe(1);
    }
  );

  it("stops on a conflict as a chain does, and Continue writes the octopus with the resolution", async () => {
    const dir = makeConflictRepo();
    const c1 = rev(dir, "c1");
    const c2 = rev(dir, "c2");
    const s3 = rev(dir, "s3");
    const before = rev(dir, "main");

    await start(dir, "main", [branch("c1"), branch("c2"), branch("s3")], "octopus");

    expect(rev(dir, "main")).toBe(before);
    const stopped = await loadOperationState(simpleGit(dir), { repo: dir });
    expect(stopped.multiMerge).toMatchObject({ octopus: true, step: 1, total: 2 });
    fs.writeFileSync(path.join(dir, "a.txt"), "resolved\n");
    git(["add", "a.txt"], dir);

    await continueMultiMerge(simpleGit(dir), control(dir));

    expect(parents(dir, "main")).toEqual([c1, c2, s3]);
    expect(subject(dir, "main")).toBe("Merge branches 'c1', 'c2' and 's3'");
    expect(fs.readFileSync(path.join(dir, "a.txt"), "utf8")).toBe("resolved\n");
    expect(fs.existsSync(path.join(dir, "f3.txt"))).toBe(true);
    expect(headBranch(dir)).toBe("main");
    expect(hasState(dir)).toBe(false);
  });

  it("keeps the finished octopus for Continue when the target moved before the fast-forward", async () => {
    const dir = makeConflictRepo();
    const oldMain = rev(dir, "main");
    await start(dir, "main", [branch("c1"), branch("c2"), branch("s3")], "octopus");
    fs.writeFileSync(path.join(dir, "a.txt"), "resolved\n");
    git(["add", "a.txt"], dir);
    // Same tree, so checking out the moved and the restored main changes no file.
    const moved = git(["commit-tree", "main^{tree}", "-p", "main", "-m", "moved"], dir).trim();
    git(["update-ref", "refs/heads/main", moved], dir);

    await expect(continueMultiMerge(simpleGit(dir), control(dir))).rejects.toThrow(/moved/);

    const finishing = await loadOperationState(simpleGit(dir), { repo: dir });
    expect(finishing.multiMerge).toMatchObject({ phase: "finishing", octopus: true });
    git(["update-ref", "refs/heads/main", oldMain], dir);
    await continueMultiMerge(simpleGit(dir), control(dir));
    expect(parents(dir, "main")).toEqual([rev(dir, "c1"), rev(dir, "c2"), rev(dir, "s3")]);
    expect(hasState(dir)).toBe(false);
  });
});
