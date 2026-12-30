// SPDX-License-Identifier: AGPL-3.0-or-later

/** Real repositories with hidden commits: the ones a normal graph does not lead to. */

import * as cp from "node:child_process";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { git, gitPath, removeDir } from "@tests/backend/helpers";

const dirs: string[] = [];
let clock = 1_700_000_000;

export function tick(): NodeJS.ProcessEnv {
  clock += 60;
  const date = `${clock} +0000`;
  return { ...process.env, GIT_AUTHOR_DATE: date, GIT_COMMITTER_DATE: date };
}

/** Runs Git at the next minute of the fixtures' clock, and returns what it says. */
export function at(dir: string, args: string[], extra: NodeJS.ProcessEnv = {}): string {
  return cp
    .execFileSync("git", args, { cwd: dir, encoding: "utf8", env: { ...tick(), ...extra } })
    .trim();
}

export function tempDir(name: string): string {
  const dir = gitPath(fs.mkdtempSync(path.join(os.tmpdir(), `ggl-hidden-${name}-`)));
  dirs.push(dir);
  return dir;
}

export function initRepo(name: string, initArgs: string[] = []): string {
  const dir = tempDir(name);
  git(["init", "-q", "-b", "main", ...initArgs], dir);
  configure(dir);
  return dir;
}

export function configure(dir: string): void {
  git(["config", "user.email", "ada@x.com"], dir);
  git(["config", "user.name", "Ada"], dir);
  git(["config", "commit.gpgsign", "false"], dir);
  git(["config", "tag.gpgsign", "false"], dir);
  git(["config", "gc.auto", "0"], dir);
}

export function commit(dir: string, file: string, message: string, author = "Ada"): string {
  fs.writeFileSync(path.join(dir, file), message);
  at(dir, ["add", file]);
  at(dir, ["commit", "-q", "-m", message], {
    GIT_AUTHOR_NAME: author,
    GIT_AUTHOR_EMAIL: `${author.toLowerCase()}@x.com`
  });
  return at(dir, ["rev-parse", "HEAD"]);
}

/** A commit on `parent` that no ref and no reflog names. */
export function orphan(dir: string, parent: string, message: string): string {
  return at(dir, ["commit-tree", "-p", parent, "-m", message, `${parent}^{tree}`]);
}

/**
 * Like {@link orphan}, with an author or committer line of its own, which may be
 * one that `git commit` would not write.
 */
export function orphanBy(
  dir: string,
  parent: string,
  message: string,
  lines: { author?: string; committer?: string }
): string {
  clock += 60;
  const ada = `Ada <ada@x.com> ${clock} +0000`;
  const tree = at(dir, ["rev-parse", `${parent}^{tree}`]);
  const input = [
    `tree ${tree}`,
    `parent ${parent}`,
    `author ${lines.author ?? ada}`,
    `committer ${lines.committer ?? ada}`,
    "",
    `${message}\n`
  ].join("\n");
  const args = ["hash-object", "-t", "commit", "-w", "--literally", "--stdin"];
  return cp.execFileSync("git", args, { cwd: dir, encoding: "utf8", input }).trim();
}

export function stash(dir: string, message: string, untracked = false): string {
  fs.writeFileSync(path.join(dir, "a.txt"), message);
  if (untracked) fs.writeFileSync(path.join(dir, `${message}.txt`), message);
  at(dir, ["stash", "push", "-q", ...(untracked ? ["-u"] : []), "-m", message]);
  return at(dir, ["rev-parse", "stash@{0}"]);
}

export type Everything = {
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
export function makeEverything(): Everything {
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

/** Removes every repository this file made. */
export function removeRepos(): void {
  while (dirs.length > 0) removeDir(dirs.pop() as string);
}
