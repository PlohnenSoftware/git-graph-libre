// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * How the listed repositories group into Git repositories (release 1.10.0,
 * W32). The dropdown groups worktrees by their common git directory, never by
 * path prefix, so a sibling worktree, a nested one and one beside a bare
 * repository all land with the repository they belong to.
 *
 * The grouping is read from the file system (`resolveGitDirs`), so it is
 * synchronous and costs no Git process. Only the branch labels and the
 * outside-workspace entries need `git worktree list`; they arrive through
 * `WorktreeDetails` and `OutsideWorktree`, filled in after each scan.
 */

import * as fs from "node:fs";

import { resolveGitDirs } from "@/backend/utils/gitDirs";
import type { GitRepoSet, OutsideWorktree, RepoLayout, RepoOrder, RepoWorktreeInfo } from "@/types";
import { getRepoBasename, getRepoDisplayName } from "@/webview/utils/repoName";

/** What `git worktree list` says about one worktree, keyed by its normalized path. */
export type WorktreeDetails = { branch: string | null; detached: boolean };

/** Forward slashes, like every repository path the extension keeps. */
function normalize(file: string): string {
  return file.replaceAll("\\", "/");
}

/** A path with symlinks resolved, so two spellings of one directory compare equal. */
function realPath(file: string): string {
  try {
    return normalize(fs.realpathSync(file));
  } catch {
    return normalize(file);
  }
}

/** The shared git directory of `repo`, and whether `repo` is a linked worktree of it. */
export function worktreeGroupOf(repo: string): { commonDir: string; linked: boolean } {
  const dirs = resolveGitDirs(repo);
  return {
    commonDir: realPath(dirs.commonDir),
    linked: realPath(dirs.gitDir) !== realPath(dirs.commonDir)
  };
}

/**
 * The main worktree that owns a linked worktree's common dir, or null when
 * there is none to name: a bare repository, or a git dir that is not `.git`.
 */
export function mainWorktreeOf(commonDir: string): string | null {
  const normalized = normalize(commonDir);
  const slash = normalized.lastIndexOf("/");
  if (slash <= 0 || normalized.slice(slash + 1) !== ".git") return null;
  return normalized.slice(0, slash);
}

/**
 * Whether a common dir is a bare repository's. Its own `.git` is absent, so
 * `resolveGitDirs` answers the directory for both git dirs, which a normal
 * repository's `.git` does too; the name tells those apart.
 */
export function isBareCommonDir(commonDir: string): boolean {
  const normalized = normalize(commonDir);
  if (normalized.endsWith("/.git")) return false;
  const dirs = resolveGitDirs(commonDir);
  return normalize(dirs.gitDir) === normalized && normalize(dirs.commonDir) === normalized;
}

/** A repository with what the grouping needs. */
type Member = { path: string; commonDir: string; linked: boolean };

/**
 * One block of the list: a repository with the worktrees and nested
 * repositories below it. `name` and `key` are those of its top row, which is the
 * header of a bare repository when no main worktree is listed. `key` is what
 * places the block in the order by path.
 */
type RepoGroup = { name: string; key: string; members: string[] };

/** The deepest listed repository whose folder contains `member`'s. */
function enclosingMember(member: Member, members: readonly Member[]): Member | undefined {
  const own = normalize(member.path);
  let best: Member | undefined;
  for (const candidate of members) {
    const prefix = normalize(candidate.path);
    if (candidate === member || !own.startsWith(`${prefix}/`)) continue;
    if (best === undefined || prefix.length > best.path.length) best = candidate;
  }
  return best;
}

/**
 * The top row above `member`, found the way the dropdown builds its tree: a
 * linked worktree goes below its main worktree, or below the header of a bare
 * repository, and anything else below the repository that contains it.
 */
function topOf(
  member: Member,
  members: readonly Member[],
  mains: ReadonlyMap<string, Member>
): Member | { header: string } {
  const seen: Member[] = [];
  let current = member;
  while (!seen.includes(current)) {
    seen.push(current);
    const main = current.linked ? mains.get(current.commonDir) : undefined;
    if (current.linked && main === undefined && isBareCommonDir(current.commonDir)) {
      return { header: current.commonDir };
    }
    const parent = main ?? enclosingMember(current, members);
    if (parent === undefined) return current;
    current = parent;
  }
  // Worktree folders nested inside each other's group: the loop needs one name.
  const loop = seen.slice(seen.indexOf(current));
  return loop.toSorted((a, b) => a.path.localeCompare(b.path))[0];
}

/** The groups of the list, their members in the order given. */
function groupRepos(repoPaths: readonly string[], repos: GitRepoSet): RepoGroup[] {
  const members: Member[] = repoPaths.map((path) => ({ path, ...worktreeGroupOf(path) }));
  const mains = new Map<string, Member>();
  for (const member of members) {
    if (!member.linked && !mains.has(member.commonDir)) mains.set(member.commonDir, member);
  }
  const groups = new Map<string, RepoGroup>();
  for (const member of members) {
    const top = topOf(member, members, mains);
    const id = "header" in top ? top.header : top.path;
    const group = groups.get(id) ?? {
      name: "header" in top ? getRepoBasename(id) : getRepoDisplayName(id, repos[id]),
      key: "header" in top ? member.path : id,
      members: []
    };
    group.members.push(member.path);
    groups.set(id, group);
  }
  return [...groups.values()];
}

/** Without case, and with numbers as numbers: `app2` before `app10`. */
const nameCollator = new Intl.Collator(undefined, { numeric: true, sensitivity: "accent" });

function openedAt(group: RepoGroup, lastOpened: Readonly<Record<string, number>>): number {
  return Math.max(0, ...group.members.map((repo) => lastOpened[repo] ?? 0));
}

/**
 * The repositories in the order the setting asks for. `path` sorts by full
 * path. The other two order whole groups, whose members stay sorted by path:
 * `name` by the name of the top row, and `lastUsed` moves the group opened last
 * to the front and leaves the rest by path.
 */
export function orderRepos(
  repos: GitRepoSet,
  order: RepoOrder,
  lastOpened: Readonly<Record<string, number>>
): GitRepoSet {
  let repoPaths = Object.keys(repos).toSorted((a, b) => a.localeCompare(b));
  if (order !== "path") {
    const groups = groupRepos(repoPaths, repos).toSorted((a, b) => a.key.localeCompare(b.key));
    if (order === "name") {
      // A stable sort, so equal names stay in path order.
      groups.sort((a, b) => nameCollator.compare(a.name, b.name));
    } else {
      const latest = Math.max(0, ...groups.map((group) => openedAt(group, lastOpened)));
      const first = groups.findIndex((group) => openedAt(group, lastOpened) === latest);
      if (latest > 0) groups.unshift(...groups.splice(first, 1));
    }
    repoPaths = groups.flatMap((group) => group.members);
  }
  return Object.fromEntries(repoPaths.map((repo) => [repo, repos[repo]]));
}

export function buildRepoLayout(
  repoPaths: readonly string[],
  details: ReadonlyMap<string, WorktreeDetails>,
  outside: readonly OutsideWorktree[]
): RepoLayout {
  const worktrees: { [repo: string]: RepoWorktreeInfo } = {};
  for (const repo of repoPaths) {
    const listed = details.get(normalize(repo));
    worktrees[repo] = {
      ...worktreeGroupOf(repo),
      branch: listed?.branch ?? null,
      detached: listed?.detached ?? false
    };
  }
  const known = new Set(repoPaths.map(normalize));
  const shown = outside.filter((entry) => !known.has(normalize(entry.path)));
  const commonDirs = [
    ...Object.values(worktrees).map((info) => info.commonDir),
    ...shown.map((entry) => realPath(entry.commonDir))
  ];
  const bareGroups = [...new Set(commonDirs)].filter(isBareCommonDir);
  return { worktrees, outside: shown, bareGroups };
}
