// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * What the dialogs that prune merged branches say, kept apart from the view so
 * it can be tested on its own: the checklist to confirm, the message when
 * nothing can be pruned, and the report when Git kept some branches.
 */

import type { GitPrunedBranches, MergedBranchesResult } from "@/backend/types";

import { parseDialogChecklistValue } from "./dialogChecklist";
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

/** Which merged branches are kept, and the worktree that has each, when it is another one. */
export function keptBranchesNote(
  skipped: readonly string[],
  worktreeFolder: (branch: string) => string | null
): DialogInput[] {
  const names = skipped.map((branch) => {
    const folder = worktreeFolder(branch);
    return folder === null ? branch : `${branch} (${folder})`;
  });
  return namesNote(l10n.dialogPruneMergedCheckedOut, names);
}

/**
 * The confirmation's rows. Every branch starts ticked except the default
 * branches: a target such as `feature` can contain all of `main`, which is
 * hardly ever meant to go, though it can still be ticked. The checklist is the
 * first row, so its value is the first one the confirm callback gets.
 */
export function pruneMergedInputs(
  result: MergedBranchesResult,
  notes: { targetIsCheckedOut: boolean; kept: DialogInput[] }
): DialogInput[] {
  const { branches, defaultBranches } = result;
  const inputs: DialogInput[] = [
    {
      type: "checklist",
      name: l10n.dialogMultiMergeBranches,
      options: branches.map((name) => ({
        name,
        value: name,
        checked: !defaultBranches.includes(name)
      })),
      filterPlaceholder: l10n.dialogMultiMergeFilter
    },
    {
      type: "note",
      live: (values) => {
        const count = parseDialogChecklistValue(values[0] ?? "").length;
        if (count === 0) return { text: l10n.dialogPruneMergedPickOne, blocking: true };
        return {
          text: l10n.dialogPruneMergedSelected
            .replace("{0}", String(count))
            .replace("{1}", String(branches.length))
        };
      }
    },
    ...namesNote(l10n.dialogPruneMergedDefaultBranches, defaultBranches),
    ...notes.kept
  ];
  // Git checks a branch against its upstream or HEAD, not against the target,
  // so with another branch checked out it can refuse one that is listed here.
  if (!notes.targetIsCheckedOut) inputs.push({ type: "note", text: l10n.dialogPruneMergedGitRule });
  return inputs;
}

/** The report's rows: what was kept and why, then what is gone. */
export function pruneMergedReport({ deleted, failed }: GitPrunedBranches): DialogInput[] {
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
  return inputs;
}
