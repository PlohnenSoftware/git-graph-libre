// SPDX-License-Identifier: AGPL-3.0-or-later AND MIT

import type { SimpleGit } from "simple-git";
import { loadWorktrees, type WorktreeListResult } from "@/backend/queries/worktrees";
import type { GitQueryError, GitWorktree, QueryResult } from "@/backend/types";
import { isGitRepository } from "@/backend/utils/git";
import { type GitCommandRecorder, runGitCommand, runGitRaw } from "@/backend/utils/gitRunner";
import { hiddenBranchMatcher } from "@/backend/utils/hiddenBranches";
import { logBackendRoute } from "@/backend/utils/operationLog";
import { toGitQueryError } from "@/backend/utils/queryError";
import { belongsToRemote, isHiddenRemoteRef, loadRemoteNames } from "@/backend/utils/remoteRefs";

/** Lists a repository's worktrees; the caller decides whether the engine may answer. */
export type WorktreeReader = (
  git: SimpleGit,
  repo: string,
  record?: GitCommandRecorder
) => Promise<WorktreeListResult>;

type LoadBranchesInput = {
  showRemoteBranches: boolean;
  hiddenRemotes?: string[];
  /** Branch names/globs the graph hides (`repository.hideBranches`); the checked-out one stays. */
  hiddenBranches?: string[];
  hard: boolean;
  currentRepo: string;
  gitPath: string;
  recordGitCommand?: GitCommandRecorder;
  /** The worktree list reader; without one, `git worktree list` answers. */
  readWorktrees?: WorktreeReader;
};

type Upstreams = Record<string, string | null>;

const NUL = "\0";
const LOCAL_PREFIX = "refs/heads/";
const REMOTE_PREFIX = "refs/remotes/";

/**
 * The one place the branch read lists worktrees: the injected reader (the
 * engine-backed one in the message handler), or the CLI's `loadWorktrees`.
 * A failure is logged and yields an empty list, so the branch read still succeeds.
 */
async function loadBranchWorktrees(
  git: SimpleGit,
  input: LoadBranchesInput
): Promise<GitWorktree[]> {
  const read = input.readWorktrees ?? loadWorktrees;
  const result = await read(git, input.currentRepo, input.recordGitCommand);
  if (result.error === null) return result.value;
  logBackendRoute("loadBranches", "worktrees=unavailable");
  return [];
}

/** Full ref names shortened to the upstream's name; an empty upstream is null. */
function shortenUpstream(ref: string): string | null {
  if (ref.startsWith(REMOTE_PREFIX)) return ref.slice(REMOTE_PREFIX.length);
  if (ref.startsWith(LOCAL_PREFIX)) return ref.slice(LOCAL_PREFIX.length);
  return null;
}

/** Parses `for-each-ref --format=%(refname)%00%(upstream)` lines, one per local branch. */
function parseUpstreams(stdout: string): Upstreams {
  // Object.fromEntries makes own properties, so a branch named __proto__ stays a key.
  const entries: [string, string | null][] = [];
  for (const line of stdout.split("\n")) {
    if (line === "") continue;
    const [ref, upstream = ""] = line.split(NUL);
    if (!ref.startsWith(LOCAL_PREFIX)) continue;
    entries.push([ref.slice(LOCAL_PREFIX.length), shortenUpstream(upstream)]);
  }
  return Object.fromEntries(entries);
}

/** A failure is logged and yields no upstreams, so the branch read still succeeds. */
async function readUpstreams(git: SimpleGit, input: LoadBranchesInput): Promise<Upstreams> {
  try {
    const stdout = await runGitRaw(git, {
      label: "loadBranches.upstreams",
      args: ["for-each-ref", "--format=%(refname)%00%(upstream)", "refs/heads"],
      repo: input.currentRepo,
      record: input.recordGitCommand
    });
    return parseUpstreams(stdout);
  } catch {
    logBackendRoute("loadBranches", "upstreams=unavailable");
    return {};
  }
}

/** The configured remotes, or null when Git cannot name them; that is logged. */
async function readRemotes(git: SimpleGit, input: LoadBranchesInput): Promise<string[] | null> {
  try {
    return await loadRemoteNames(git, {
      label: "loadBranches.remotes",
      repo: input.currentRepo,
      record: input.recordGitCommand
    });
  } catch {
    logBackendRoute("loadBranches", "remotes=unavailable");
    return null;
  }
}

/**
 * The listed branches without the refs of no configured remote, such as a
 * fetched `refs/remotes/pr/172`: those are other refs and no branches, though
 * `git branch --all` lists them. `upstreams` has every local branch, which may
 * be named `remotes/…` too.
 */
function withoutOtherRefs(
  branches: string[],
  remotes: readonly string[],
  upstreams: Upstreams
): string[] {
  return branches.filter(
    (branch) =>
      !branch.startsWith("remotes/") ||
      belongsToRemote(branch, remotes) ||
      Object.hasOwn(upstreams, branch)
  );
}

export async function loadBranches(
  git: SimpleGit,
  input: LoadBranchesInput
): Promise<QueryResult<"loadBranches">> {
  const { showRemoteBranches, hiddenRemotes, hiddenBranches, hard, currentRepo, gitPath } = input;

  let branches: string[];
  let head: string | null;
  let failure: GitQueryError | null;

  try {
    const summary = await runGitCommand(
      () => (showRemoteBranches ? git.branch() : git.branchLocal()),
      {
        label: showRemoteBranches ? "loadBranches.all" : "loadBranches.local",
        args: showRemoteBranches ? ["branch", "--list", "--all"] : ["branch", "--list"],
        repo: currentRepo,
        record: input.recordGitCommand
      }
    );
    head = summary.detached ? null : summary.current || null;
    const matcher = hiddenBranchMatcher(hiddenBranches);
    const isHiddenBranch = (branch: string): boolean =>
      branch.startsWith("remotes/")
        ? matcher.remote(branch.slice("remotes/".length))
        : matcher.local(branch);
    const visibleBranches = summary.all.filter(
      (branch) =>
        !isHiddenRemoteRef(branch, hiddenRemotes) && (branch === head || !isHiddenBranch(branch))
    );
    branches = head
      ? [head, ...visibleBranches.filter((branch) => branch !== head)]
      : visibleBranches;
    failure = null;
  } catch (error: unknown) {
    branches = [];
    head = null;
    failure = toGitQueryError(error, "Unable to load branches");
  }

  let worktrees: GitWorktree[] = [];
  let upstreams: Upstreams = {};
  if (failure === null) {
    let remotes: string[] | null;
    [worktrees, upstreams, remotes] = await Promise.all([
      loadBranchWorktrees(git, input),
      readUpstreams(git, input),
      showRemoteBranches ? readRemotes(git, input) : null
    ]);
    if (remotes !== null) branches = withoutOtherRefs(branches, remotes, upstreams);
  }

  const isRepo = failure === null ? true : await isGitRepository(currentRepo, gitPath);

  return { branches, head, hard, isRepo, error: failure, worktrees, upstreams };
}
