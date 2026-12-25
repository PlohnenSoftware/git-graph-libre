// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * What the multi-merge dialogs offer and send, kept apart from the view so
 * it can be tested on its own: the branches the branch menu's checklist
 * lists, the branches a target can be, how a selected commit is named, and
 * which mode and sort date are chosen. See "Multi-merge" in the knowledge base
 * (MM3–MM6).
 */

import type {
  CommitOrdering,
  DateType,
  GitCommitNode,
  GitMultiMergeBranch,
  GitMultiMergeMode,
  GitMultiMergeSource
} from "@/backend/types";

import { parseDialogChecklistValue } from "./dialogChecklist";
import { isCommitRow } from "./worktreeRows";

/** The mode the dialogs' "Merge as" select names (MM5); the chain unless it says lane or octopus. */
export function multiMergeModeOf(value: string | undefined): GitMultiMergeMode {
  if (value === "octopus") return "octopus";
  if (value === "lane") return "lane";
  return "chain";
}

/**
 * The date to suggest for the graph's order (MM6): the one it sorts by, because
 * a chain sorted by the other can cross the graph's lines. Topological order
 * sorts by no date, so there it is the usual one, the commit date.
 */
export function suggestedMergeDate(ordering: CommitOrdering): DateType {
  return ordering === "author-date" ? "Author Date" : "Commit Date";
}

/** The date the dialogs' "Sort by" select names. */
export function multiMergeDateOf(value: string | undefined, suggested: DateType): DateType {
  return value === "Author Date" || value === "Commit Date" ? value : suggested;
}

/** The dialogs' "Sort by" select, opened on the suggested date, which says why it is the one. */
export function multiMergeDateInput(ordering: CommitOrdering): DialogSelectInput {
  const suggested = suggestedMergeDate(ordering);
  const suggestion =
    ordering === "topo"
      ? l10n.dialogMultiMergeDateSuggestedCommon
      : l10n.dialogMultiMergeDateSuggested;
  const labels: Record<DateType, string> = {
    "Commit Date": l10n.dialogMultiMergeDateCommit,
    "Author Date": l10n.dialogMultiMergeDateAuthor
  };
  return {
    type: "select",
    name: l10n.dialogMultiMergeDate,
    options: (["Commit Date", "Author Date"] as const).map((value) => ({
      name: value === suggested ? suggestion.replace("{0}", () => labels[value]) : labels[value],
      value
    })),
    default: suggested
  };
}

/** How `loadBranches` lists a remote-tracking branch: `remotes/<remote>/<branch>`. */
const REMOTE_PREFIX = "remotes/";

/** A remote's symbolic `HEAD` (`origin/HEAD`) names another branch, never one to merge. */
function isRemoteHeadAlias(name: string): boolean {
  return name === "HEAD" || name.endsWith("/HEAD");
}

/**
 * The branch menu's checklist: every local branch but the target, then every
 * remote-tracking branch, in the order the branch list gives them.
 */
export function multiMergeBranchOptions(
  gitBranches: readonly string[],
  target: string
): DialogChecklistInput["options"] {
  const local: DialogChecklistInput["options"] = [];
  const remote: DialogChecklistInput["options"] = [];
  for (const value of gitBranches) {
    if (value.startsWith(REMOTE_PREFIX)) {
      const name = value.slice(REMOTE_PREFIX.length);
      if (!isRemoteHeadAlias(name)) remote.push({ name, value, checked: false });
    } else if (value !== target) {
      local.push({ name: value, value, checked: false });
    }
  }
  return [...local, ...remote];
}

/** The local branches a multi-merge can fast-forward: none another worktree holds. */
export function multiMergeTargetOptions(
  gitBranches: readonly string[],
  heldElsewhere: (branch: string) => boolean
): { name: string; value: string }[] {
  return gitBranches
    .filter((branch) => !branch.startsWith(REMOTE_PREFIX) && !heldElsewhere(branch))
    .map((branch) => ({ name: branch, value: branch }));
}

/** The sources a branch checklist's value names. */
export function branchSourcesOf(checklistValue: string): GitMultiMergeSource[] {
  return parseDialogChecklistValue(checklistValue).map((value) =>
    value.startsWith(REMOTE_PREFIX)
      ? { kind: "branch", name: value.slice(REMOTE_PREFIX.length), remote: true }
      : { kind: "branch", name: value, remote: false }
  );
}

/**
 * The branch a selected commit is named by in its merge message: its first
 * local branch, else its first remote-tracking one, else none (MM4).
 */
export function commitBranchLabel(commit: GitCommitNode): GitMultiMergeBranch | null {
  const local = commit.refs.find((ref) => ref.type === "head");
  if (local !== undefined) return { name: local.name, remote: false };
  const remote = commit.refs.find((ref) => ref.type === "remote" && !isRemoteHeadAlias(ref.name));
  return remote === undefined ? null : { name: remote.name, remote: true };
}

/** A selected commit as a source: merged as itself, named by its branch when it has one. */
export function commitSourceOf(commit: GitCommitNode): GitMultiMergeSource {
  return { kind: "commit", hash: commit.hash, branch: commitBranchLabel(commit) };
}

/** The multi-selection rows a multi-merge can take: real commits only, never an uncommitted-changes row or a stash. */
export function mergeableSelection(
  commits: readonly (GitCommitNode | undefined)[]
): GitCommitNode[] {
  return commits.filter(
    (commit): commit is GitCommitNode => commit !== undefined && isCommitRow(commit)
  );
}
