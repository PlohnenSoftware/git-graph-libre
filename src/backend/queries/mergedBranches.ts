// SPDX-License-Identifier: AGPL-3.0-or-later

import type { SimpleGit } from "simple-git";

import type { WorktreeReader } from "@/backend/queries/loadBranches";
import { loadWorktrees } from "@/backend/queries/worktrees";
import type { GitWorktree, MergedBranchesResult, QueryResult } from "@/backend/types";
import { type GitCommandRecorder, runGitRaw } from "@/backend/utils/gitRunner";
import {
  checkedOutMatcher,
  isSafeBranchName,
  LOCAL_PREFIX,
  localName,
  type MergedRefs,
  parseListedRefs,
  sortRefs
} from "@/backend/utils/localRefs";
import { toGitQueryError } from "@/backend/utils/queryError";

const COMMON_DEFAULT_BRANCHES = ["main", "master"];
const byName = new Intl.Collator("en", { numeric: true });

export type MergedBranchesInput = {
  repo: string;
  targetBranch: string;
  recordGitCommand?: GitCommandRecorder;
  /** The worktree list reader; without one, `git worktree list` answers. */
  readWorktrees?: WorktreeReader;
  /** The engine's read; without one, or when it answers null, Git is asked. */
  readMergedRefs?: (repo: string, targetBranch: string) => Promise<MergedRefs | null>;
};

/** {@link MergedBranchesResult}, with every local branch that exists. */
export type MergedBranches = MergedBranchesResult & { local: ReadonlySet<string> };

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
  const defaults = new Set([
    ...COMMON_DEFAULT_BRANCHES,
    ...refs.remoteDefaults,
    await bareDefault(git, input, worktrees)
  ]);
  return {
    branches,
    defaultBranches: branches.filter((name) => defaults.has(name)),
    skippedCheckedOut: candidates.filter(isCheckedOut),
    local: refs.local
  };
}

/** {@link readMergedBranches} for the confirmation dialog, with a failure as data. */
export async function mergedBranches(
  git: SimpleGit,
  input: MergedBranchesInput
): Promise<QueryResult<"mergedBranches">> {
  try {
    const { branches, defaultBranches, skippedCheckedOut } = await readMergedBranches(git, input);
    return { branches, defaultBranches, skippedCheckedOut, error: null };
  } catch (error: unknown) {
    return {
      branches: [],
      defaultBranches: [],
      skippedCheckedOut: [],
      error: toGitQueryError(error, "Unable to find merged branches")
    };
  }
}
