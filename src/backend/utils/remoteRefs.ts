// SPDX-License-Identifier: AGPL-3.0-or-later

import type { SimpleGit } from "simple-git";

import { GitCommandError, type GitCommandRecorder, runGitRaw } from "@/backend/utils/gitRunner";
import { remoteBranchExcludeArgs } from "@/backend/utils/hiddenBranches";

/**
 * `git push <remote> --delete <ref>` fails when the ref is already absent on the
 * remote. Deleting something that is already gone is the requested end state, so
 * callers treat this specific failure as success.
 */
export function isMissingRemoteRefError(error: unknown): boolean {
  if (!(error instanceof GitCommandError)) return false;
  const text = [error.record.error?.message, error.record.error?.stderr].filter(Boolean).join("\n");
  return /remote ref does not exist/i.test(text);
}

export function normalizeHiddenRemotes(hiddenRemotes: readonly string[] | undefined): string[] {
  const normalized: string[] = [];
  for (const remote of hiddenRemotes ?? []) {
    const value = remote.trim();
    if (value !== "" && !normalized.includes(value)) normalized.push(value);
  }
  return normalized;
}

const remoteRefPattern = /^(?:refs\/)?remotes\//;

/** Whether one of `remotes` owns `refs/remotes/<below>`. A remote's name may hold a slash. */
function isBelowRemote(below: string, remotes: readonly string[]): boolean {
  return remotes.some((remote) => below.startsWith(`${remote}/`));
}

/**
 * Whether `refName`, given in full or as `remotes/<name>`, is a ref of one of
 * `remotes`. One of no configured remote is an "other" ref, not a remote branch.
 */
export function belongsToRemote(refName: string, remotes: readonly string[]): boolean {
  return (
    remoteRefPattern.test(refName) && isBelowRemote(refName.replace(remoteRefPattern, ""), remotes)
  );
}

/** Namespaces that are not "other": drawn anyway, or Git's own bookkeeping. */
const notOtherRefPrefixes = [
  "refs/heads/",
  "refs/tags/",
  "refs/notes/",
  "refs/prefetch/",
  "refs/replace/"
];

/**
 * Whether a ref is outside heads, tags and the configured `remotes`, such as a
 * tool's backup under `refs/original/`, or a `refs/remotes/pr/1` that no remote
 * `pr` owns. The stash has rows of its own. The engine applies the same rule.
 */
export function isOtherRef(refName: string, remotes: readonly string[]): boolean {
  if (refName.startsWith("refs/remotes/")) return !belongsToRemote(refName, remotes);
  return refName !== "refs/stash" && !notOtherRefPrefixes.some((p) => refName.startsWith(p));
}

export function isHiddenRemoteRef(
  refName: string,
  hiddenRemotes: readonly string[] | undefined
): boolean {
  return belongsToRemote(refName, normalizeHiddenRemotes(hiddenRemotes));
}

/** The names of the configured remotes. Rejects when Git does. */
export async function loadRemoteNames(
  git: SimpleGit,
  call: {
    label: string;
    kind?: "query" | "action";
    repo: string | null;
    record?: GitCommandRecorder;
  }
): Promise<string[]> {
  const stdout = await runGitRaw(git, { ...call, args: ["remote"] });
  return stdout
    .split(/\r\n|\r|\n/g)
    .map((line) => line.trim())
    .filter((line) => line !== "");
}

/**
 * The `git log` arguments that start from every shown branch of the configured
 * `remotes`. A plain `--remotes` would also start from the refs of no remote.
 *
 * The remotes come in the order Git lists their refs, which decides the order
 * of commits of one second. Git forgets the `--exclude` patterns after each
 * `--remotes`, and matches them against the name below `refs/remotes/`.
 */
export function remoteTipArgs(
  remotes: readonly string[],
  hiddenRemotes?: readonly string[],
  hiddenBranches?: readonly string[]
): string[] {
  const hidden = normalizeHiddenRemotes(hiddenRemotes);
  const branchExcludes = remoteBranchExcludeArgs(hiddenBranches);
  return (
    remotes
      // No ref name holds a glob character, so such a remote has no refs.
      .filter((remote) => !/[*?[\\]/.test(remote) && !isBelowRemote(`${remote}/`, hidden))
      .toSorted((a, b) => Buffer.compare(Buffer.from(`${a}/`), Buffer.from(`${b}/`)))
      .flatMap((remote) => [
        ...hidden
          .filter((name) => name.startsWith(`${remote}/`))
          .map((name) => `--exclude=${name}/*`),
        ...branchExcludes,
        `--remotes=${remote}`
      ])
  );
}
