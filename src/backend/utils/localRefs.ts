// SPDX-License-Identifier: AGPL-3.0-or-later

import type { GitWorktree } from "@/backend/types";
import { hasControlCharacter } from "@/backend/utils/string";

export const LOCAL_PREFIX = "refs/heads/";
const NUL = "\0";
const REMOTE_PREFIX = "refs/remotes/";
const REMOTE_HEAD_SUFFIX = "/HEAD";

/** One ref: its full name, whether it is checked out here, and the ref a symbolic one names. */
export type ListedRef = { name: string; isHead: boolean; symref: string | null };

/** Every local branch and remote `HEAD`, and the full names of the branches merged into a target. */
export type MergedRefs = { refs: ListedRef[]; merged: string[] };

export type LocalRefs = {
  local: Set<string>;
  /** The branch Git marks as checked out here, if any. */
  heads: string[];
  /** Branches that are only another name for a branch, and the branches they stand for. */
  aliased: Set<string>;
  /** What each remote calls its default branch. */
  remoteDefaults: string[];
};

/** A name Git can be given safely: it reads as no option and holds no control character. */
export function isSafeBranchName(name: unknown): name is string {
  return (
    typeof name === "string" && name !== "" && !name.startsWith("-") && !hasControlCharacter(name)
  );
}

export function localName(ref: string): string | null {
  return ref.startsWith(LOCAL_PREFIX) ? ref.slice(LOCAL_PREFIX.length) : null;
}

/** `origin/HEAD` pointing to `origin/trunk` says `trunk`; a remote's name may hold slashes. */
function remoteDefault(ref: string, symref: string): string | null {
  if (!ref.startsWith(REMOTE_PREFIX) || !ref.endsWith(REMOTE_HEAD_SUFFIX)) return null;
  const remotePrefix = ref.slice(0, -"HEAD".length);
  return symref.startsWith(remotePrefix) ? symref.slice(remotePrefix.length) : null;
}

/** Parses `for-each-ref --format=%(refname)%00%(HEAD)%00%(symref)` lines. */
export function parseListedRefs(stdout: string): ListedRef[] {
  return stdout
    .split("\n")
    .filter((line) => line !== "")
    .map((line) => {
      const [name, head = "", symref = ""] = line.split(NUL);
      return { name, isHead: head === "*", symref: symref === "" ? null : symref };
    });
}

export function sortRefs(listed: readonly ListedRef[]): LocalRefs {
  const refs: LocalRefs = { local: new Set(), heads: [], aliased: new Set(), remoteDefaults: [] };
  for (const { name: ref, isHead, symref } of listed) {
    const name = localName(ref);
    if (name === null) {
      const branch = remoteDefault(ref, symref ?? "");
      if (branch !== null) refs.remoteDefaults.push(branch);
      continue;
    }
    refs.local.add(name);
    if (isHead) refs.heads.push(name);
    if (symref === null) continue;
    refs.aliased.add(name).add(localName(symref) ?? name);
  }
  return refs;
}

/**
 * The linked worktree that has `name` checked out, when nothing else has: not
 * the main worktree, not this one, and no second worktree, which would keep the
 * branch in use after the first is gone. The letter case is read as in
 * {@link checkedOutMatcher}.
 */
export function onlyLinkedHolder(
  { local, heads }: LocalRefs,
  worktrees: GitWorktree[],
  name: string
): GitWorktree | null {
  const holds = (head: string) =>
    head === name || (!local.has(head) && head.toLowerCase() === name.toLowerCase());
  if (heads.some(holds)) return null;
  const holders = worktrees.filter(({ branch }) => branch !== null && holds(branch));
  const [holder] = holders;
  if (holders.length !== 1 || holder.isMain || holder.isCurrent || holder.bare) return null;
  return holder;
}

/**
 * Whether a branch is checked out. HEAD keeps the letter case it was checked
 * out with, so where file names ignore case it can say `Feature` for `feature`:
 * a checked-out name that no branch has exactly holds every spelling of it.
 */
export function checkedOutMatcher({ local, heads }: LocalRefs, worktrees: GitWorktree[]) {
  const names = [...heads, ...worktrees.flatMap(({ branch }) => branch ?? [])];
  const exact = new Set(names);
  const folded = new Set(names.filter((name) => !local.has(name)).map((n) => n.toLowerCase()));
  return (name: string) => exact.has(name) || folded.has(name.toLowerCase());
}
