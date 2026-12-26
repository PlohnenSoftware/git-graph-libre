// SPDX-License-Identifier: AGPL-3.0-or-later

import * as fs from "node:fs";
import * as path from "node:path";

import { syncBranch } from "@/backend/actions/syncBranch";
import { branchSyncState } from "@/backend/queries/branchSyncState";
import type { BranchSyncStateResult, GitSyncBranchMethod } from "@/backend/types";

import { git, gitPath } from "./helpers";
import { clientFor, gitOutput, tempDir } from "./mergedFixture";

export { clientFor, gitOutput, removeFixtures, tempDir } from "./mergedFixture";

/**
 * A bare repository as the server, with two clones of it: `mine`, the one
 * Sync runs in, and `other`, which moves the remote. Both track
 * `origin/main`, and both keep reflogs for the remote-tracking refs, which
 * the rewritten-branch check reads.
 */
export type SyncWorld = {
  root: string;
  bare: string;
  mine: string;
  other: string;
};

function configure(repo: string) {
  git(["config", "user.email", "t@t.com"], repo);
  git(["config", "user.name", "T"], repo);
  git(["config", "commit.gpgsign", "false"], repo);
  git(["config", "core.logAllRefUpdates", "true"], repo);
}

export function writeFile(repo: string, name: string, content: string) {
  fs.writeFileSync(path.join(repo, name), content);
}

export function readFile(repo: string, name: string): string {
  return fs.readFileSync(path.join(repo, name), "utf8");
}

export function commitFile(repo: string, name: string, content: string, message: string) {
  writeFile(repo, name, content);
  git(["add", "."], repo);
  git(["commit", "-qm", message], repo);
}

export function commitEmpty(repo: string, message: string) {
  git(["commit", "-q", "--allow-empty", "-m", message], repo);
}

export function push(repo: string, refspec = "main") {
  git(["push", "-q", "origin", refspec], repo);
}

export function rev(repo: string, ref: string): string {
  return gitOutput(["rev-parse", ref], repo);
}

export function bareRev(bare: string, branch = "main"): string {
  return gitOutput(["rev-parse", `refs/heads/${branch}`], bare);
}

export function makeSyncWorld(): SyncWorld {
  const root = tempDir();
  const bare = gitPath(root, "bare.git");
  const other = gitPath(root, "other");
  const mine = gitPath(root, "mine");
  git(["init", "--bare", "-b", "main", bare], root);
  git(["clone", "-q", bare, other], root);
  configure(other);
  commitFile(other, "f", "base\n", "base");
  git(["push", "-q", "-u", "origin", "main"], other);
  git(["clone", "-q", bare, mine], root);
  configure(mine);
  return { root, bare, mine, other };
}

export function syncState(repo: string, branch = "main") {
  return branchSyncState(clientFor(repo), { repo, branch, binary: "git" });
}

/** Runs the picked sync step with the tips a state read reported. */
export function syncAction(
  repo: string,
  branch: string,
  method: GitSyncBranchMethod,
  state: BranchSyncStateResult
) {
  return syncBranch(clientFor(repo), {
    repo,
    branchName: branch,
    method,
    localHash: state.localHash ?? "",
    upstreamHash: state.upstreamHash ?? "",
    binary: "git"
  });
}

/** Reads the state, then runs the picked step with its tips, as the page does. */
export async function syncWith(repo: string, branch: string, method: GitSyncBranchMethod) {
  const state = await syncState(repo, branch);
  if (state.error !== null) throw new Error(state.error.message);
  await syncAction(repo, branch, method, state);
  return state;
}
