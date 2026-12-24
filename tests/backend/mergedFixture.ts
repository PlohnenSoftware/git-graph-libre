// SPDX-License-Identifier: AGPL-3.0-or-later

import * as cp from "node:child_process";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";

import { createSimpleGit } from "@/backend/gitClient";

import { git, gitPath, makeRepo, removeDir } from "./helpers";

// No real global or system Git configuration reaches these fixtures.
const configHome = fs.mkdtempSync(path.join(os.tmpdir(), "ngg-gitconfig-"));
fs.writeFileSync(path.join(configHome, "gitconfig"), "");
process.env.GIT_CONFIG_GLOBAL = path.join(configHome, "gitconfig");
process.env.GIT_CONFIG_NOSYSTEM = "1";

const temporaryDirs: string[] = [];

/** Deletes every directory the fixtures made; the empty config stays for the next test. */
export function removeFixtures() {
  for (const dir of temporaryDirs.splice(0)) removeDir(dir);
}

export function tempDir(): string {
  const dir = gitPath(fs.mkdtempSync(path.join(os.tmpdir(), "ngg-merged-")));
  temporaryDirs.push(dir);
  return dir;
}

export function clientFor(repo: string) {
  return createSimpleGit({ baseDir: repo, allowWorktreeDirFlag: true });
}

export function gitOutput(args: string[], cwd: string): string {
  return cp.execFileSync("git", args, { cwd, encoding: "utf8", stdio: "pipe" }).trim();
}

export function commitOn(repo: string, branch: string, startPoint: string) {
  git(["checkout", "-q", "-b", branch, startPoint], repo);
  git(["commit", "-q", "--allow-empty", "-m", branch], repo);
}

export function localBranches(repo: string): string[] {
  return gitOutput(["for-each-ref", "--format=%(refname)", "refs/heads"], repo)
    .split("\n")
    .map((ref) => ref.slice("refs/heads/".length));
}

/**
 * `main`, checked out, with `feat/one` and `feat/two` merged into it by
 * different ways, and `open`, which has a commit of its own.
 */
export function makeMergedRepo(): string {
  const repo = makeRepo();
  temporaryDirs.push(repo);
  commitOn(repo, "open", "main");
  commitOn(repo, "feat/one", "main");
  git(["checkout", "-q", "main"], repo);
  git(["merge", "-q", "--no-ff", "-m", "merge", "feat/one"], repo);
  git(["branch", "feat/two"], repo);
  return repo;
}
