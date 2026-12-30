// SPDX-License-Identifier: AGPL-3.0-or-later

import * as cp from "node:child_process";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { git, gitPath, removeDir } from "@tests/backend/helpers";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { loadEngineAddon } from "@/backend/engine/addon";
import {
  createRepoReader,
  didEngineServeRead,
  type LoadCommitsArgs,
  resetEngineServedRead
} from "@/backend/engine/index";
import { createSimpleGit } from "@/backend/gitClient";
import { loadCommits } from "@/backend/queries/loadCommits";
import type { GitCommitNode } from "@/backend/types";

/**
 * Engine/CLI parity for the commits no branch, tag or remote leads to: the ones
 * only a reflog names, the unreachable ones, the ones only another ref holds,
 * and what Git keeps behind a stash. Each case drives both backends over one
 * repository and holds them to the same rows, labels and order.
 */

type Toggles = {
  includeReflog?: boolean;
  includeOtherRefs?: boolean;
  includeUnreachableCommits?: boolean;
};

const REFLOG: Toggles = { includeReflog: true };
const OTHER_REFS: Toggles = { includeOtherRefs: true };
/** Shows every hidden commit. */
const UNREACHABLE: Toggles = { includeUnreachableCommits: true };
const TOGGLES: Toggles[] = [
  REFLOG,
  OTHER_REFS,
  { includeReflog: true, includeOtherRefs: true },
  UNREACHABLE
];

const engineBuilt = loadEngineAddon() !== null;
const dirs: string[] = [];
let clock = 1_700_000_000;

function tick(): NodeJS.ProcessEnv {
  clock += 60;
  const date = `${clock} +0000`;
  return { ...process.env, GIT_AUTHOR_DATE: date, GIT_COMMITTER_DATE: date };
}

/** Runs Git at the next minute of the fixtures' clock, and returns what it says. */
function at(dir: string, args: string[], extra: NodeJS.ProcessEnv = {}): string {
  return cp
    .execFileSync("git", args, { cwd: dir, encoding: "utf8", env: { ...tick(), ...extra } })
    .trim();
}

function tempDir(name: string): string {
  const dir = gitPath(fs.mkdtempSync(path.join(os.tmpdir(), `ggl-hidden-${name}-`)));
  dirs.push(dir);
  return dir;
}

function initRepo(name: string, initArgs: string[] = []): string {
  const dir = tempDir(name);
  git(["init", "-q", "-b", "main", ...initArgs], dir);
  configure(dir);
  return dir;
}

function configure(dir: string): void {
  git(["config", "user.email", "ada@x.com"], dir);
  git(["config", "user.name", "Ada"], dir);
  git(["config", "commit.gpgsign", "false"], dir);
  git(["config", "tag.gpgsign", "false"], dir);
  git(["config", "gc.auto", "0"], dir);
}

function commit(dir: string, file: string, message: string, author = "Ada"): string {
  fs.writeFileSync(path.join(dir, file), message);
  at(dir, ["add", file]);
  at(dir, ["commit", "-q", "-m", message], {
    GIT_AUTHOR_NAME: author,
    GIT_AUTHOR_EMAIL: `${author.toLowerCase()}@x.com`
  });
  return at(dir, ["rev-parse", "HEAD"]);
}

/** A commit on `parent` that no ref and no reflog names. */
function orphan(dir: string, parent: string, message: string): string {
  return at(dir, ["commit-tree", "-p", parent, "-m", message, `${parent}^{tree}`]);
}

function stash(dir: string, message: string, untracked = false): string {
  fs.writeFileSync(path.join(dir, "a.txt"), message);
  if (untracked) fs.writeFileSync(path.join(dir, `${message}.txt`), message);
  at(dir, ["stash", "push", "-q", ...(untracked ? ["-u"] : []), "-m", message]);
  return at(dir, ["rev-parse", "stash@{0}"]);
}

type Everything = {
  dir: string;
  worktree: string;
  /** Commits by the way they went out of sight. */
  reset: string;
  neverCheckedOut: string;
  droppedStash: string;
  elsewhere: string;
  backup: string;
  archived: string;
  prefetched: string;
  stashes: string[];
};

/** One repository with a commit for each way to go out of sight. */
function makeEverything(): Everything {
  const dir = initRepo("everything");
  git(["remote", "add", "origin", "https://example.invalid/repo.git"], dir);
  const base = commit(dir, "a.txt", "first");
  commit(dir, "b.txt", "second", "Bob");
  git(["checkout", "-q", "-b", "side"], dir);
  commit(dir, "s.txt", "side work");
  git(["checkout", "-q", "main"], dir);
  commit(dir, "c.txt", "third");
  at(dir, ["merge", "-q", "--no-ff", "-m", "merge side", "side"]);
  git(["tag", "v1"], dir);
  at(dir, ["tag", "-a", "-m", "annotated", "v2", base]);

  commit(dir, "r.txt", "reset away, below", "Bob");
  const reset = commit(dir, "r.txt", "reset away");
  git(["reset", "-q", "--hard", "HEAD~2"], dir);
  commit(dir, "d.txt", "before the amend");
  at(dir, ["commit", "-q", "--amend", "-m", "after the amend"]);
  git(["checkout", "-q", "--detach"], dir);
  commit(dir, "e.txt", "left on a detached HEAD");
  git(["checkout", "-q", "main"], dir);

  const below = orphan(dir, base, "never checked out, below");
  const neverCheckedOut = orphan(dir, below, "never checked out");
  git(["branch", "gone", neverCheckedOut], dir);
  git(["branch", "-q", "-D", "gone"], dir);
  const remoteOnly = orphan(dir, base, "a remote branch that is gone");
  git(["update-ref", "refs/remotes/origin/gone", remoteOnly], dir);
  git(["update-ref", "-d", "refs/remotes/origin/gone"], dir);
  git(["update-ref", "refs/remotes/origin/kept", orphan(dir, base, "a remote branch")], dir);
  // A root of its own.
  at(dir, ["commit-tree", "-m", "another root", `${base}^{tree}`]);

  // What other refs hold: a tool's backup, a commit the graph has anyway, a tag
  // object, and things that are no commit at all.
  const backup = orphan(dir, base, "backup");
  git(["update-ref", "refs/original/refs/heads/old", backup], dir);
  git(["update-ref", "refs/some-tool/snapshot/1", base], dir);
  const archived = orphan(dir, base, "archived");
  at(dir, ["tag", "-a", "-m", "archive", "archive", archived]);
  git(["update-ref", "refs/archive/one", "refs/tags/archive"], dir);
  git(["tag", "-d", "archive"], dir);
  git(["update-ref", "refs/some-tool/tree", `${base}^{tree}`], dir);
  git(["update-ref", "refs/some-tool/blob", `${base}:a.txt`], dir);
  // Git's own bookkeeping, which neither backend draws.
  const prefetched = orphan(dir, base, "prefetched");
  git(["update-ref", "refs/prefetch/remotes/origin/main", prefetched], dir);
  at(dir, ["notes", "add", "-m", "a note", base]);

  const droppedStash = stash(dir, "dropped", true);
  git(["stash", "drop", "-q"], dir);
  const stashes = [stash(dir, "older"), stash(dir, "newer", true)];

  const worktree = `${dir}-worktree`;
  dirs.push(worktree);
  git(["worktree", "add", "-q", "--detach", worktree, base], dir);
  const elsewhere = commit(worktree, "w.txt", "reset away in the worktree");
  git(["reset", "-q", "--hard", "HEAD~1"], worktree);
  git(["update-ref", "refs/worktree/mine", orphan(dir, base, "private to it")], worktree);
  commit(worktree, "w.txt", "the worktree's detached HEAD");

  return {
    dir,
    worktree,
    reset,
    neverCheckedOut,
    droppedStash,
    elsewhere,
    backup,
    archived,
    prefetched,
    stashes
  };
}

function baseArgs(dir: string): LoadCommitsArgs {
  return {
    branchName: "",
    branches: null,
    authors: null,
    tags: null,
    maxCommits: 100,
    showRemoteBranches: true,
    hiddenRemotes: [],
    showTags: true,
    includeReflog: false,
    includeUnreachableCommits: false,
    onlyFollowFirstParent: false,
    commitOrdering: "date",
    showStashes: true,
    dateType: "Commit Date",
    showUncommittedChanges: true,
    repoPath: dir,
    git: createSimpleGit(dir),
    hard: false
  };
}

/**
 * Loads the graph through both backends, holds them to one answer and returns it. Without a built
 * addon both reads are the command line's, so what a test expects of the graph is still checked.
 */
async function sameGraph(
  dir: string,
  overrides: Partial<LoadCommitsArgs>,
  served = engineBuilt
): Promise<GitCommitNode[]> {
  const label = JSON.stringify(overrides);
  const args = { ...baseArgs(dir), ...overrides };
  const { repoPath, git: _git, ...input } = args;
  resetEngineServedRead();
  const [engine, cli] = await Promise.all([
    createRepoReader({ preference: "auto", gitPath: "git" }).loadCommits({
      ...args,
      git: createSimpleGit(dir)
    }),
    loadCommits(createSimpleGit(dir), { ...input, repo: repoPath, gitPath: "git" })
  ]);
  expect(didEngineServeRead(), `${label} served`).toBe(served);
  expect(cli.error, `${label} error`).toBeNull();
  expect(engine, label).toEqual(cli);
  return cli.commits;
}

function rows(commits: GitCommitNode[], hash: string): GitCommitNode[] {
  return commits.filter((node) => node.hash === hash);
}

function messages(commits: GitCommitNode[]): string[] {
  return commits.map((node) => node.message);
}

function others(commits: GitCommitNode[]): string[] {
  return commits
    .flatMap((node) => node.refs)
    .filter((ref) => ref.type === "other")
    .map((ref) => ref.name)
    .sort(byName);
}

function byName(a: string, b: string): number {
  return a.localeCompare(b);
}

function showsReflog({ includeReflog, includeUnreachableCommits }: Toggles): boolean {
  return includeReflog === true || includeUnreachableCommits === true;
}

function showsOtherRefs({ includeOtherRefs, includeUnreachableCommits }: Toggles): boolean {
  return includeOtherRefs === true || includeUnreachableCommits === true;
}

it("has an engine to compare with", (context) => {
  if (!engineBuilt) {
    context.skip("Engine addon not built — run pnpm run engine:build for the engine half.");
  }
  expect(engineBuilt).toBe(true);
});

describe("engine/CLI parity: hidden commits", () => {
  let all: Everything;

  beforeAll(() => {
    all = makeEverything();
  }, 180_000);

  afterAll(() => {
    for (const dir of dirs) removeDir(dir);
  });

  it("finds the same commits, each only under its own toggle", async () => {
    const { dir } = all;
    const none = await sameGraph(dir, {});
    const reflog = await sameGraph(dir, REFLOG);
    const otherRefs = await sameGraph(dir, OTHER_REFS);
    const every = await sameGraph(dir, UNREACHABLE);
    const shown = (hash: string) =>
      [none, reflog, otherRefs, every].map((commits) => rows(commits, hash).length === 1);

    expect(shown(all.reset)).toEqual([false, true, false, true]);
    expect(shown(all.elsewhere)).toEqual([false, true, false, true]);
    expect(shown(all.neverCheckedOut)).toEqual([false, false, false, true]);
    expect(shown(all.droppedStash)).toEqual([false, false, false, true]);
    expect(shown(all.backup)).toEqual([false, false, true, true]);
    expect(shown(all.archived)).toEqual([false, false, true, true]);
    expect(shown(all.prefetched)).toEqual([false, false, false, false]);

    const names = ["archive/one", "original/refs/heads/old", "some-tool/snapshot/1"];
    expect([none, reflog, otherRefs, every].map(others)).toEqual([[], [], names, names]);
    // The setting for unreachable commits implies the other two.
    expect(await sameGraph(dir, { ...REFLOG, ...OTHER_REFS, ...UNREACHABLE })).toEqual(every);
  }, 180_000);

  it.each(TOGGLES)(
    "draws each live stash once, with %o",
    async (toggles) => {
      const { dir, stashes } = all;
      const commits = await sameGraph(dir, toggles);
      for (const hash of stashes) {
        const drawn = rows(commits, hash);
        expect(drawn).toHaveLength(1);
        expect(drawn[0]?.stash).toBeDefined();
      }
      const behind = messages(commits).filter((message) =>
        /^(index|untracked files) on/.test(message)
      );
      // Only the dropped stash still shows what Git kept behind it.
      expect(behind).toHaveLength(toggles.includeUnreachableCommits ? 2 : 0);

      // With stash rows off they are commits like any other, and a reflog names them.
      const plain = await sameGraph(dir, { ...toggles, showStashes: false });
      expect(plain.every((node) => node.stash === undefined)).toBe(true);
      expect(rows(plain, stashes[0] ?? "")).toHaveLength(showsReflog(toggles) ? 1 : 0);
    },
    180_000
  );

  it.each(TOGGLES)(
    "agrees across orders, filters and pages, with %o",
    async (toggles) => {
      const { dir } = all;
      const views: Partial<LoadCommitsArgs>[] = [
        { commitOrdering: "topo" },
        { commitOrdering: "author-date" },
        { dateType: "Author Date" },
        { onlyFollowFirstParent: true },
        { authors: ["Ada"] },
        { showTags: false },
        { showRemoteBranches: false },
        { hiddenBranches: ["side"] },
        // Smaller than the graph, and still far enough to reach HEAD: the engine hands any other
        // page to the command line.
        { maxCommits: 18 },
        { maxCommits: 18, commitOrdering: "topo" },
        // Chosen branches and tags are walked alone.
        { branches: ["side"] },
        { tags: ["v1"] }
      ];
      for (const view of views) await sameGraph(dir, { ...toggles, ...view });
      // The other refs still get their labels there, like branches and tags do.
      const filtered = await sameGraph(dir, { ...toggles, branches: ["side"] });
      expect(rows(filtered, all.backup)).toEqual([]);
      expect(others(filtered)).toEqual(showsOtherRefs(toggles) ? ["some-tool/snapshot/1"] : []);
    },
    300_000
  );

  it.each(TOGGLES)(
    "agrees from inside a linked worktree, with %o",
    async (toggles) => {
      const commits = await sameGraph(all.worktree, toggles);
      // A ref private to this worktree is another ref here, and unknown to the main one.
      expect(others(commits).includes("worktree/mine")).toBe(showsOtherRefs(toggles));
    },
    180_000
  );
});

describe("engine/CLI parity: hidden commits, one at a time", () => {
  afterAll(() => {
    for (const dir of dirs) removeDir(dir);
  });

  it("still finds them when gc has packed them", async () => {
    const dir = initRepo("packed");
    const base = commit(dir, "a.txt", "first");
    const reset = commit(dir, "a.txt", "reset away");
    git(["reset", "-q", "--hard", "HEAD~1"], dir);
    const lost = orphan(dir, base, "lost");
    const before = await sameGraph(dir, UNREACHABLE);
    git(["gc", "-q"], dir);
    expect(fs.existsSync(path.join(dir, ".git/objects", lost.slice(0, 2), lost.slice(2)))).toBe(
      false
    );
    const after = await sameGraph(dir, UNREACHABLE);
    expect(after).toEqual(before);
    expect(rows(after, lost)).toHaveLength(1);
    expect(rows(after, reset)).toHaveLength(1);
  }, 120_000);

  it.each(TOGGLES)(
    "keeps a stash commit that a branch holds, with %o",
    async (toggles) => {
      const dir = initRepo("branch-on-stash");
      commit(dir, "a.txt", "first");
      const held = stash(dir, "held", true);
      git(["branch", "kept", held], dir);
      const builtOn = stash(dir, "built on");
      git(["branch", "work", orphan(dir, builtOn, "work on a stash")], dir);
      const plain = await sameGraph(dir, {});
      const commits = await sameGraph(dir, toggles);
      expect(commits).toEqual(plain);
      expect(rows(commits, held).flatMap((node) => node.refs.map((ref) => ref.name))).toEqual([
        "kept"
      ]);
      expect(rows(commits, builtOn)).toHaveLength(1);
    },
    120_000
  );

  it("draws a stash whose base no branch holds any more", async () => {
    const dir = initRepo("lost-base");
    commit(dir, "a.txt", "first");
    const lostBase = commit(dir, "b.txt", "the stash's base");
    const only = stash(dir, "only");
    git(["reset", "-q", "--hard", "HEAD~1"], dir);
    for (const toggles of [{}, ...TOGGLES]) {
      const commits = await sameGraph(dir, toggles);
      expect(rows(commits, lostBase)).toHaveLength(1);
      expect(rows(commits, only)[0]?.stash).toEqual({ ref: "stash@{0}" });
    }
  }, 120_000);

  it("draws the graph when the base of a stash is missing", async () => {
    const dir = initRepo("missing-base");
    const kept = commit(dir, "a.txt", "first");
    const missing = commit(dir, "b.txt", "the stash's base");
    stash(dir, "only");
    git(["reset", "-q", "--hard", "HEAD~1"], dir);
    fs.rmSync(path.join(dir, ".git/objects", missing.slice(0, 2), missing.slice(2)), {
      force: true
    });
    const commits = await sameGraph(dir, {});
    expect(commits.map((node) => node.hash)).toEqual([kept]);
  }, 120_000);

  it("draws a stash once when another ref holds it too", async () => {
    const dir = initRepo("stash-backup");
    commit(dir, "a.txt", "first");
    const only = stash(dir, "only");
    git(["update-ref", "refs/backup/stash", only], dir);
    const commits = await sameGraph(dir, UNREACHABLE);
    expect(rows(commits, only)).toHaveLength(1);
    expect(rows(commits, only)[0]?.stash).toEqual({ ref: "stash@{0}" });
  }, 120_000);

  it("takes a tracking ref of no configured remote for another ref", async () => {
    const dir = initRepo("orphan-remotes");
    // No reflog, which would name every one of these commits.
    git(["config", "core.logAllRefUpdates", "false"], dir);
    const base = commit(dir, "a.txt", "first");
    const track = (name: string) => {
      const hash = orphan(dir, base, name);
      git(["update-ref", `refs/remotes/${name}`, hash], dir);
      return hash;
    };
    // `team` is no remote, `team/fork` is one, and its name also starts with another's.
    for (const remote of ["origin", "team/fork", "hidden", "hidden/nested", "shown", "shown/off"]) {
      git(["config", `remote.${remote}.url`, "https://example.invalid/repo.git"], dir);
    }
    fs.appendFileSync(path.join(dir, ".git/config"), '[remote "empty"]\n');
    const tracked = ["origin/main", "team/fork/main", "shown/main"].map(track);
    const hidden = ["hidden/main", "hidden/nested/main", "shown/off/main"].map(track);
    const names = ["empty/main", "git-svn", "pr/1", "pr/tags/v1", "team/main"];
    const orphans = names.map(track);
    git(["symbolic-ref", "refs/remotes/origin/HEAD", "refs/remotes/origin/main"], dir);
    git(["symbolic-ref", "refs/remotes/pr/HEAD", "refs/remotes/pr/1"], dir);
    git(["symbolic-ref", "refs/remotes/gone/HEAD", "refs/remotes/gone/main"], dir);

    const view = { hiddenRemotes: ["hidden", "shown/off"], hiddenBranches: ["1"] };
    const drawn = (commits: GitCommitNode[], hashes: string[]) =>
      hashes.map((hash) => rows(commits, hash).length);
    // They keep the type of a tracking ref, which the page can delete.
    const remotes = (commits: GitCommitNode[]) =>
      commits
        .flatMap(({ refs }) => refs)
        .flatMap(({ type, name }) => (type === "remote" ? name : []))
        .sort(byName);
    const owned = ["origin/HEAD", "origin/main", "shown/main", "team/fork/main"];
    for (const toggles of [{}, REFLOG, OTHER_REFS, UNREACHABLE]) {
      const commits = await sameGraph(dir, { ...toggles, ...view });
      const withOthers = showsOtherRefs(toggles);
      expect(drawn(commits, tracked)).toEqual([1, 1, 1]);
      // A remote the view hides is a remote all the same, and never another ref.
      expect(drawn(commits, hidden)).toEqual([0, 0, 0]);
      expect(drawn(commits, orphans)).toEqual(names.map(() => (withOthers ? 1 : 0)));
      expect(others(commits)).toEqual([]);
      expect(remotes(commits)).toEqual(
        [...owned, ...(withOthers ? ["pr/HEAD", ...names] : [])].sort(byName)
      );
    }

    // Other refs are no remote branches: hiding those leaves them, and a chosen one is walked.
    const local = await sameGraph(dir, { ...OTHER_REFS, showRemoteBranches: false });
    expect(drawn(local, [...tracked, ...orphans])).toEqual([0, 0, 0, 1, 1, 1, 1, 1]);
    const chosen = await sameGraph(dir, { ...OTHER_REFS, branches: ["remotes/git-svn"] });
    expect(messages(chosen)).toEqual(["git-svn", "first"]);
    expect(remotes(chosen)).toEqual(["git-svn"]);
  }, 180_000);

  it("leaves a lost commit whose parent is gone to Git", async () => {
    const dir = initRepo("missing-parent");
    const base = commit(dir, "a.txt", "first");
    const gone = orphan(dir, base, "gone");
    orphan(dir, gone, "left behind");
    fs.rmSync(path.join(dir, ".git/objects", gone.slice(0, 2), gone.slice(2)), { force: true });
    // Git walks nothing that ends in a gap, so the graph comes without what was searched for.
    const commits = await sameGraph(dir, UNREACHABLE, false);
    expect(commits.map((node) => node.hash)).toEqual([base]);
    expect(await sameGraph(dir, {})).toEqual(commits);
  }, 120_000);

  it("reads history as it was written, not as git replace shows it", async () => {
    const dir = initRepo("replaced");
    commit(dir, "a.txt", "first");
    const middle = commit(dir, "a.txt", "middle");
    commit(dir, "a.txt", "last");
    git(["reflog", "expire", "--expire=all", "--all"], dir);
    at(dir, ["replace", "--graft", "HEAD"]);
    for (const toggles of TOGGLES) {
      expect(rows(await sameGraph(dir, toggles), middle)).toHaveLength(0);
    }
  }, 120_000);

  it("stops at the edge of a shallow clone", async () => {
    const origin = initRepo("deep");
    commit(origin, "a.txt", "first");
    const tip = commit(origin, "a.txt", "second");
    const parent = tempDir("shallow");
    git(["clone", "-q", "--depth", "1", `file://${origin}`, "clone"], parent);
    for (const toggles of TOGGLES) {
      const commits = await sameGraph(`${parent}/clone`, toggles);
      expect(commits.map((node) => node.hash)).toEqual([tip]);
    }
  }, 120_000);

  it("finds them in a SHA-256 repository", async () => {
    const dir = initRepo("sha256", ["--object-format=sha256"]);
    const base = commit(dir, "a.txt", "first");
    const reset = commit(dir, "a.txt", "reset away");
    git(["reset", "-q", "--hard", "HEAD~1"], dir);
    const lost = orphan(dir, base, "lost");
    git(["update-ref", "refs/backup/one", orphan(dir, base, "backup")], dir);
    const live = stash(dir, "live", true);
    expect(lost).toHaveLength(64);
    for (const toggles of TOGGLES) {
      const commits = await sameGraph(dir, toggles);
      expect(rows(commits, reset)).toHaveLength(showsReflog(toggles) ? 1 : 0);
      expect(rows(commits, live)).toHaveLength(1);
      expect(rows(commits, lost)).toHaveLength(toggles.includeUnreachableCommits ? 1 : 0);
      expect(others(commits)).toEqual(showsOtherRefs(toggles) ? ["backup/one"] : []);
    }
  }, 120_000);

  it.each(["blob:none", "tree:0"])(
    "finds them in a partial clone (%s)",
    async (filter) => {
      const origin = initRepo("full");
      commit(origin, "a.txt", "first");
      const base = commit(origin, "a.txt", "second");
      git(["config", "uploadpack.allowFilter", "true"], origin);
      const dir = `${tempDir("partial")}/clone`;
      git(["clone", "-q", `--filter=${filter}`, `file://${origin}`, dir], origin);
      configure(dir);
      const reset = commit(dir, "b.txt", "reset away");
      git(["reset", "-q", "--hard", "HEAD~1"], dir);
      const lost = orphan(dir, base, "lost");
      for (const toggles of TOGGLES) {
        const commits = await sameGraph(dir, toggles);
        expect(rows(commits, reset)).toHaveLength(showsReflog(toggles) ? 1 : 0);
        expect(rows(commits, lost)).toHaveLength(toggles.includeUnreachableCommits ? 1 : 0);
      }
    },
    120_000
  );

  // A rebase writes its commits within one second, and all of them are tips once they are lost. Git
  // lists such commits in the order it is given them; more than a hundred go in by another way.
  it.each([3, 110])(
    "keeps the order of %i lost commits of one second",
    async (count) => {
      const dir = initRepo("one-second");
      const base = commit(dir, "a.txt", "first");
      const env = tick();
      const inThatSecond = (args: string[]) =>
        cp.execFileSync("git", args, { cwd: dir, encoding: "utf8", env }).trim();
      const chain = (length: number, message: string) => {
        let tip = base;
        for (let i = 0; i < length; i++) {
          tip = inThatSecond(["commit-tree", "-p", tip, "-m", `${message} ${i}`, `${base}^{tree}`]);
        }
        return tip;
      };
      inThatSecond(["reset", "-q", "--hard", chain(2, "reset away")]);
      inThatSecond(["reset", "-q", "--hard", chain(2, "kept")]);
      const worktree = `${tempDir("one-second-wt")}/wt`;
      inThatSecond(["worktree", "add", "-q", "--detach", worktree, chain(2, "detached")]);

      inThatSecond(["update-ref", "refs/backup/one", chain(2, "backup")]);
      fs.writeFileSync(path.join(dir, "a.txt"), "changed");
      // Of the same second as its base in one case, and of a later one in the other.
      const push = ["stash", "push", "-q", "-m", "live"];
      if (count > 100) at(dir, push);
      else inThatSecond(push);
      const lost = chain(count, "lost");

      for (const toggles of TOGGLES) {
        for (const view of [
          {},
          { commitOrdering: "topo" as const },
          { commitOrdering: "author-date" as const },
          { onlyFollowFirstParent: true },
          { authors: ["Ada"] },
          { showStashes: false }
        ]) {
          const commits = await sameGraph(dir, { ...toggles, ...view });
          const drawn = commits.map((node) => node.hash);
          expect(drawn.includes(lost)).toBe(toggles.includeUnreachableCommits === true);
          for (const { hash, parentHashes } of commits) {
            for (const parent of parentHashes.filter((name) => drawn.includes(name))) {
              expect(drawn.indexOf(parent)).toBeGreaterThan(drawn.indexOf(hash));
            }
          }
        }
      }
    },
    300_000
  );

  it("finds nothing more in a repository that hides nothing", async () => {
    const dir = initRepo("plain");
    commit(dir, "a.txt", "first");
    commit(dir, "a.txt", "second");
    const plain = await sameGraph(dir, {});
    for (const toggles of TOGGLES) expect(await sameGraph(dir, toggles)).toEqual(plain);
  }, 120_000);
});
