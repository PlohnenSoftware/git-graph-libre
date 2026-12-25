// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * What the dialogs that prune merged branches say, kept apart from the view so
 * it can be tested on its own: the checklist to confirm, the message when
 * nothing can be pruned, and the report when Git kept some branches.
 */

import type {
  GitPrunedBranches,
  MergedBranchesResult,
  MergedWorktreeBranch,
  MergedWorktreeObstacle
} from "@/backend/types";

import { parseDialogChecklistValue } from "./dialogChecklist";
import { worktreeFolderName } from "./utils/git";
import { escapeHtml } from "./utils/html";

function refHtml(name: string): string {
  return `<b><i>${escapeHtml(name)}</i></b>`;
}

/** A sentence with one name in it, as HTML. */
export function pruneMergedTitle(template: string, targetBranch: string): string {
  return template.replace("{0}", () => refHtml(targetBranch));
}

function namesNote(template: string, names: readonly string[]): DialogInput[] {
  if (names.length === 0) return [];
  return [{ type: "note", text: template.replace("{0}", () => names.join(", ")) }];
}

/** The branches that can be pruned together with the worktree that has each checked out. */
export function removableWorktreeBranches({
  worktreeBranches
}: MergedBranchesResult): MergedWorktreeBranch[] {
  return worktreeBranches.filter(({ obstacle }) => obstacle === null);
}

function obstacleText(obstacle: MergedWorktreeObstacle): string {
  if (obstacle === "locked") return l10n.dialogPruneMergedKeptLocked;
  if (obstacle === "changed") return l10n.dialogPruneMergedKeptChanged;
  if (obstacle === "unreadable") return l10n.dialogPruneMergedKeptUnreadable;
  return l10n.dialogPruneMergedKeptNotDeletable;
}

/**
 * Which merged branches are kept whatever is ticked, the worktree that has
 * each, when it is another one, and what keeps that worktree.
 */
export function keptBranchesNote(
  { skippedCheckedOut, worktreeBranches }: MergedBranchesResult,
  worktreeFolder: (branch: string) => string | null
): DialogInput[] {
  const held = new Map(worktreeBranches.map(({ branch, obstacle }) => [branch, obstacle]));
  const names = skippedCheckedOut
    .filter((branch) => held.get(branch) !== null)
    .map((branch) => {
      const folder = worktreeFolder(branch);
      if (folder === null) return branch;
      const obstacle = held.get(branch) ?? null;
      const reason = obstacle === null ? "" : `: ${obstacleText(obstacle)}`;
      return `${branch} (${folder}${reason})`;
    });
  return namesNote(l10n.dialogPruneMergedCheckedOut, names);
}

/**
 * Where the form's values are. A list without a branch has no row, so the
 * rows after it move up; a row that is not there has the index -1.
 */
function formRows(result: MergedBranchesResult) {
  const free = result.branches.length > 0 ? 0 : -1;
  const withWorktrees = removableWorktreeBranches(result).length > 0 ? free + 1 : -1;
  return { free, withWorktrees, held: withWorktrees === -1 ? -1 : withWorktrees + 1 };
}

/** What the form's values ask to prune. A hidden list counts as nothing, however it is ticked. */
export function pruneMergedSelection(
  result: MergedBranchesResult,
  values: readonly string[]
): { branches: string[]; worktreeBranches: string[] } {
  const rows = formRows(result);
  const ticked = (row: number) => parseDialogChecklistValue(values[row] ?? "");
  return {
    branches: ticked(rows.free),
    worktreeBranches: values[rows.withWorktrees] === "checked" ? ticked(rows.held) : []
  };
}

/**
 * The opt-in for branches that other worktrees have checked out: a checkbox,
 * off at first because it deletes folders, and the list that it shows.
 */
function worktreeInputs(result: MergedBranchesResult): DialogInput[] {
  const removable = removableWorktreeBranches(result);
  if (removable.length === 0) return [];
  const dependsOn = { input: formRows(result).withWorktrees, value: "checked" };
  const folderOf = ({ path, stale }: MergedWorktreeBranch) => {
    const folder = worktreeFolderName(path);
    return stale ? l10n.dialogPruneMergedFolderGone.replace("{0}", () => folder) : folder;
  };
  const defaults = removable.filter(({ isDefault }) => isDefault).map(({ branch }) => branch);
  return [
    {
      type: "checkbox",
      name: l10n.dialogPruneMergedWorktrees.replace("{0}", String(removable.length)),
      value: false
    },
    {
      type: "checklist",
      name: l10n.dialogPruneMergedWorktreeBranches,
      options: removable.map((row) => ({
        name: `${row.branch} (${folderOf(row)})`,
        value: row.branch,
        checked: !row.isDefault
      })),
      filterPlaceholder: l10n.dialogMultiMergeFilter,
      dependsOn
    },
    { type: "note", text: l10n.dialogPruneMergedWorktreesNote, dependsOn },
    ...namesNote(l10n.dialogPruneMergedDefaultBranches, defaults).map((note) => ({
      ...note,
      dependsOn
    }))
  ];
}

/**
 * The confirmation's rows. Every branch starts ticked except the default
 * branches: a target such as `feature` can contain all of `main`, which is
 * hardly ever meant to go, though it can still be ticked. Read the values with
 * {@link pruneMergedSelection}, which knows the rows.
 */
export function pruneMergedInputs(
  result: MergedBranchesResult,
  notes: { targetIsCheckedOut: boolean; kept: DialogInput[] }
): DialogInput[] {
  const { branches, defaultBranches } = result;
  const total = branches.length + removableWorktreeBranches(result).length;
  const inputs: DialogInput[] = [];
  if (branches.length > 0) {
    inputs.push({
      type: "checklist",
      name: l10n.dialogMultiMergeBranches,
      options: branches.map((name) => ({
        name,
        value: name,
        checked: !defaultBranches.includes(name)
      })),
      filterPlaceholder: l10n.dialogMultiMergeFilter
    });
  }
  inputs.push(
    ...worktreeInputs(result),
    {
      type: "note",
      live: (values) => {
        const selection = pruneMergedSelection(result, values);
        const count = selection.branches.length + selection.worktreeBranches.length;
        if (count === 0) return { text: l10n.dialogPruneMergedPickOne, blocking: true };
        return {
          text: l10n.dialogPruneMergedSelected
            .replace("{0}", String(count))
            .replace("{1}", String(total))
        };
      }
    },
    ...namesNote(l10n.dialogPruneMergedDefaultBranches, defaultBranches),
    ...notes.kept
  );
  // Git checks a branch against its upstream or HEAD, not against the target,
  // so with another branch checked out it can refuse one that is listed here.
  if (!notes.targetIsCheckedOut) inputs.push({ type: "note", text: l10n.dialogPruneMergedGitRule });
  return inputs;
}

/** The report's rows: what was kept and why, then what is gone. */
export function pruneMergedReport({
  deleted,
  failed,
  removedWorktrees
}: GitPrunedBranches): DialogInput[] {
  const kept = failed.map(({ branch, reason }) => `${branch}: ${reason}`);
  const inputs: DialogInput[] = [
    { type: "group", name: l10n.dialogPruneMergedNotDeleted },
    { type: "list", items: kept, note: l10n.dialogPruneMergedGitRule }
  ];
  if (deleted.length > 0) {
    inputs.push(
      { type: "group", name: l10n.dialogPruneMergedDeleted },
      { type: "list", items: deleted }
    );
  }
  if (removedWorktrees.length > 0) {
    inputs.push(
      { type: "group", name: l10n.dialogPruneMergedRemovedWorktrees },
      { type: "list", items: removedWorktrees }
    );
  }
  return inputs;
}
