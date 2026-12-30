// SPDX-License-Identifier: AGPL-3.0-or-later

import type { GitRef } from "@/backend/types";

export type ParsedRemoteBranch = {
  remote: string;
  branchName: string;
};

export type CommitRefDisplayItem =
  | { kind: "ref"; ref: GitRef }
  | {
      kind: "branch-group";
      local: GitRef;
      remotes: Array<{ ref: GitRef; remote: string }>;
    };

/**
 * Splits a remote-tracking ref name at a configured remote, the longest first,
 * since a remote's name may contain slashes. Null when no configured remote
 * matches: a ref such as a fetched `refs/remotes/pr/172` has no remote, and
 * guessing one would send a command to a server that does not exist.
 */
export function parseRemoteBranchName(
  refName: string,
  remoteNames: readonly string[]
): ParsedRemoteBranch | null {
  const orderedRemoteNames = [...remoteNames]
    .map((remote) => remote.trim())
    .filter((remote) => remote !== "")
    .sort((a, b) => b.length - a.length);
  for (const remote of orderedRemoteNames) {
    const prefix = `${remote}/`;
    if (refName.startsWith(prefix) && refName.length > prefix.length) {
      return { remote, branchName: refName.slice(prefix.length) };
    }
  }
  return null;
}

export function groupCommitRefs(
  refs: readonly GitRef[],
  remoteNames: readonly string[] = []
): CommitRefDisplayItem[] {
  const localNames = new Set(refs.filter((ref) => ref.type === "head").map((ref) => ref.name));
  const matchingRemotes = new Map<string, Array<{ ref: GitRef; remote: string }>>();
  const groupedRemoteNames = new Set<string>();

  for (const ref of refs) {
    if (ref.type !== "remote") continue;
    const parsed = parseRemoteBranchName(ref.name, remoteNames);
    if (parsed === null || !localNames.has(parsed.branchName)) continue;
    const { branchName, remote } = parsed;
    const remotes = matchingRemotes.get(branchName) ?? [];
    remotes.push({ ref, remote });
    matchingRemotes.set(branchName, remotes);
    groupedRemoteNames.add(ref.name);
  }

  const items: CommitRefDisplayItem[] = [];
  for (const ref of refs) {
    if (ref.type === "remote" && groupedRemoteNames.has(ref.name)) continue;
    if (ref.type === "head") {
      const remotes = matchingRemotes.get(ref.name) ?? [];
      if (remotes.length > 0) {
        items.push({ kind: "branch-group", local: ref, remotes });
        continue;
      }
    }
    items.push({ kind: "ref", ref });
  }
  return items;
}
