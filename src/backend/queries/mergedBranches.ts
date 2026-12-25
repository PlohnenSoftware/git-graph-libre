// SPDX-License-Identifier: AGPL-3.0-or-later

import type { SimpleGit } from "simple-git";

import { type WorktreeObstacleInput, worktreeObstacles } from "@/backend/queries/mergedInWorktrees";
import { loadWorktrees } from "@/backend/queries/worktrees";
import type {
  GitWorktree,
  MergedBranchesResult,
  MergedWorktreeBranch,
  QueryResult
} from "@/backend/types";
import { runGitRaw } from "@/backend/utils/gitRunner";
import {
  checkedOutMatcher,
  isSafeBranchName,
  LOCAL_PREFIX,
  localName,
  type MergedRefs,
  onlyLinkedHolder,
  parseListedRefs,
  sortRefs
} from "@/backend/utils/localRefs";
import { toGitQueryError } from "@/backend/utils/queryError";

const COMMON_DEFAULT_BRANCHES = ["main", "master"];
const byName = new Intl.Collator("en", { numeric: true });

export type MergedBranchesInput = WorktreeObstacleInput & {
  targetBranch: string;
  /** The engine's read; without one, or when it answers null, Git is asked. */
  readMergedRefs?: (repo: string, targetBranch: string) => Promise<MergedRefs | null>;
};

/**
 * {@link MergedBranchesResult} as far as the refs and the worktree list tell it,
 * with every local branch that exists. `holders` has the linked worktree of each
 * branch that could go together with it; {@link worktreeObstacles} says whether.
 */
export type MergedBranches = Omit<MergedBranchesResult, "worktreeBranches"> & {
  local: ReadonlySet<string>;
  holders: ReadonlyMap<string, GitWorktree>;
  defaults: ReadonlySet<string>;
};

async function readWorktreeList(git: SimpleGit, input: MergedBranchesInput) {
  const read = input.readWorktrees ?? loadWorktrees;
  const result = await read(git, input.repo, input.recordGitCommand);
  // Without the list nobody knows which branches are in use, so nothing may be offered.
  if (result.error !== null) throw new Error(result.error.message);
  return result.value;
}

/** A bare main repository checks nothing out, but its HEAD still names its default branch. */
async function bareDefault(
  git: SimpleGit,
  input: MergedBranchesInput,
  worktrees: GitWorktree[]
): Promise<string | null> {
  if (!worktrees.some(({ isMain, bare, isCurrent }) => isMain && bare && !isCurrent)) return null;
  try {
    const head = await runGitRaw(git, {
      label: "mergedBranches.bareHead",
      args: ["symbolic-ref", "main-worktree/HEAD"],
      repo: input.repo,
      record: input.recordGitCommand
    });
    return localName(head.trim());
  } catch {
    // A detached HEAD names no branch.
    return null;
  }
}

async function fail(key: string, ...args: string[]): Promise<never> {
  // `@/l10n` needs the `vscode` module, so it loads on the failure path only.
  const { t } = await import("@/l10n");
  throw new Error(t(key, ...args));
}

/** Asks Git, in order: `--merged` fails for a missing target, in words that depend on the language. */
async function readMergedRefsFromGit(
  git: SimpleGit,
  { targetBranch, repo, recordGitCommand: record }: MergedBranchesInput
): Promise<MergedRefs> {
  const format = "--format=%(refname)%00%(HEAD)%00%(symref)";
  const refs = parseListedRefs(
    await runGitRaw(git, {
      label: "mergedBranches.refs",
      args: ["for-each-ref", format, "refs/heads", "refs/remotes/**/HEAD"],
      repo,
      record
    })
  );
  const target = LOCAL_PREFIX + targetBranch;
  if (!refs.some(({ name }) => name === target)) {
    return fail("error.pruneMergedNoTarget", targetBranch);
  }
  const stdout = await runGitRaw(git, {
    label: "mergedBranches.merged",
    args: ["for-each-ref", `--merged=${target}`, "--format=%(refname)", "refs/heads"],
    repo,
    record
  });
  return { refs, merged: stdout.split("\n") };
}

/**
 * Reads which local branches are merged into the target, and rejects when that
 * cannot be told for certain. Left out: the target, every checked-out branch,
 * and symbolic branches with the branches they stand for, because deleting
 * either half of such a pair can break HEAD. Names are read as full refs: the
 * short form of a branch that shares its name with a tag starts with `heads/`.
 */
export async function readMergedBranches(
  git: SimpleGit,
  input: MergedBranchesInput
): Promise<MergedBranches> {
  const { targetBranch, repo } = input;
  if (!isSafeBranchName(targetBranch)) {
    return fail("error.pruneMergedNoTarget", String(targetBranch));
  }
  const fromEngine = (await input.readMergedRefs?.(repo, targetBranch)) ?? null;
  const [listed, worktrees] = await Promise.all([
    fromEngine ?? readMergedRefsFromGit(git, input),
    readWorktreeList(git, input)
  ]);
  const refs = sortRefs(listed.refs);
  const candidates = listed.merged
    .flatMap((ref) => localName(ref) ?? [])
    .filter((name) => name !== targetBranch && !refs.aliased.has(name) && isSafeBranchName(name))
    .toSorted(byName.compare);
  const isCheckedOut = checkedOutMatcher(refs, worktrees);
  const branches = candidates.filter((name) => !isCheckedOut(name));
  const defaults = new Set([...COMMON_DEFAULT_BRANCHES, ...refs.remoteDefaults]);
  const bareHead = await bareDefault(git, input, worktrees);
  if (bareHead !== null) defaults.add(bareHead);
  const skippedCheckedOut = candidates.filter(isCheckedOut);
  const holders = new Map<string, GitWorktree>();
  for (const name of skippedCheckedOut) {
    const holder = onlyLinkedHolder(refs, worktrees, name);
    if (holder !== null) holders.set(name, holder);
  }
  return {
    branches,
    defaultBranches: branches.filter((name) => defaults.has(name)),
    skippedCheckedOut,
    local: refs.local,
    holders,
    defaults
  };
}

/** The branches that other worktrees hold, each with what keeps it there. */
async function readWorktreeBranches(
  git: SimpleGit,
  input: MergedBranchesInput,
  { holders, defaults }: MergedBranches
): Promise<MergedWorktreeBranch[]> {
  if (holders.size === 0) return [];
  const obstacles = await worktreeObstacles(git, input, holders);
  return [...holders].map(([branch, { path, prunable }]) => ({
    branch,
    path,
    stale: prunable !== null,
    isDefault: defaults.has(branch),
    obstacle: obstacles.get(branch) ?? null
  }));
}

/** {@link readMergedBranches} for the confirmation dialog, with a failure as data. */
export async function mergedBranches(
  git: SimpleGit,
  input: MergedBranchesInput
): Promise<QueryResult<"mergedBranches">> {
  try {
    const state = await readMergedBranches(git, input);
    const { branches, defaultBranches, skippedCheckedOut } = state;
    const worktreeBranches = await readWorktreeBranches(git, input, state);
    return { branches, defaultBranches, skippedCheckedOut, worktreeBranches, error: null };
  } catch (error: unknown) {
    return {
      branches: [],
      defaultBranches: [],
      skippedCheckedOut: [],
      worktreeBranches: [],
      error: toGitQueryError(error, "Unable to find merged branches")
    };
  }
}
