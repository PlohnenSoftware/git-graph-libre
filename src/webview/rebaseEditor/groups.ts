// SPDX-License-Identifier: AGPL-3.0-or-later

import { findSquashGroups, isSquashGroupTarget, type TodoAction } from "@/backend/rebase/todo";

import type { RebaseEditorRow } from "./model";

/**
 * Squash-group and message logic for the editor rows (F2-05), over the
 * backend's one group definition (`findSquashGroups`). A manually edited
 * message lives on its target row, so it is keyed by the target's hash:
 * reordering rows, or members joining and leaving the group, never moves
 * the edit to another commit.
 */

/** What starts a comment line in Git, unless `core.commentChar` says otherwise. */
export const DEFAULT_COMMENT_PREFIX = "#";

/** The commit's full original message, as it is stored. */
export function originalMessageOf(row: RebaseEditorRow): string {
  if (row.fullMessage !== undefined) return row.fullMessage;
  return row.body === "" ? row.subject : `${row.subject}\n\n${row.body}`;
}

/** The end of a line's text: Git takes these four for space, and no others. */
function withoutTrailingSpace(line: string): string {
  let end = line.length;
  while (end > 0 && " \t\r".includes(line.charAt(end - 1))) end--;
  return line.slice(0, end);
}

/**
 * What Git makes of the text it opens an editor with: no comment lines, no
 * space at the end of a line, and one empty line where there were several.
 */
function tidied(text: string, commentPrefix: string): string {
  const kept: string[] = [];
  for (const line of text.split("\n")) {
    if (line.startsWith(commentPrefix)) continue;
    const content = withoutTrailingSpace(line);
    if (content !== "" || (kept.at(-1) ?? "") !== "") kept.push(content);
  }
  if (kept.at(-1) === "") kept.pop();
  return kept.join("\n");
}

/** A message whose first paragraph only names the commit it is for. */
function withoutMarker(message: string, markers: readonly string[]): string {
  if (!markers.some((marker) => message.startsWith(marker))) return message;
  const isBlank = (line: string) => withoutTrailingSpace(line) === "";
  const lines = message.split("\n");
  const end = lines.findIndex(isBlank);
  const next = lines.findIndex((line, index) => index > end && !isBlank(line));
  return end === -1 || next === -1 ? "" : lines.slice(next).join("\n");
}

/** What a member adds to the text once there is a `squash` in the group. */
function appendedMessage(member: RebaseEditorRow): string {
  return withoutMarker(originalMessageOf(member), ["squash!", "fixup!", "amend!"]);
}

/**
 * The default final message of a squash group, as Git combines it: a
 * `squash` member appends its message, a plain `fixup` contributes nothing,
 * and a `fixup -C` replaces what is there until a `squash` has appended,
 * after which it appends too. Git opens an editor for a group with a `squash`
 * and tidies what that leaves; without one it stores the message as it is.
 */
export function combinedGroupMessage(
  rows: readonly RebaseEditorRow[],
  targetIndex: number,
  memberIndices: readonly number[],
  commentPrefix: string = DEFAULT_COMMENT_PREFIX
): string {
  let text = originalMessageOf(rows[targetIndex]);
  let appended = false;
  for (const index of memberIndices) {
    const member = rows[index];
    const replaces = member.action === "fixup" && member.fixupFlag === "-C";
    if (member.action === "squash" || (replaces && appended)) {
      text += `\n\n${appendedMessage(member)}`;
      appended = true;
    } else if (replaces) {
      text = withoutMarker(originalMessageOf(member), ["amend!"]);
    }
  }
  return appended ? tidied(text, commentPrefix) : text;
}

/** One message the editor shows in a textarea, and where it belongs. */
export type RebaseMessageEditor = {
  /** The row the textarea renders after (a group's last member). */
  readonly afterIndex: number;
  /** The hash the edited text is stored under (the target's). */
  readonly targetHash: string;
  readonly kind: "reword" | "group";
  /** The text to show: the manual edit, or the default it starts from. */
  readonly text: string;
  readonly isEdited: boolean;
};

function carriesGroupMessage(action: TodoAction): boolean {
  return action === "pick" || action === "reword";
}

function editorForGroup(
  rows: readonly RebaseEditorRow[],
  targetIndex: number,
  memberIndices: readonly number[],
  commentPrefix: string
): RebaseMessageEditor | null {
  const target = rows[targetIndex];
  const lastMember = memberIndices.at(-1);
  if (lastMember !== undefined && carriesGroupMessage(target.action)) {
    const fallback = combinedGroupMessage(rows, targetIndex, memberIndices, commentPrefix);
    return {
      afterIndex: lastMember,
      targetHash: target.hash,
      kind: "group",
      text: target.message ?? fallback,
      isEdited: target.message !== undefined && target.message !== fallback
    };
  }
  if (memberIndices.length === 0 && target.action === "reword") {
    const fallback = originalMessageOf(target);
    return {
      afterIndex: targetIndex,
      targetHash: target.hash,
      kind: "reword",
      text: target.message ?? fallback,
      isEdited: target.message !== undefined && target.message !== fallback
    };
  }
  // An `edit` target's group message is amended by hand at the stop, so
  // it gets no textarea the run would silently ignore.
  return null;
}

/** Every textarea the rows need, in todo order. */
export function messageEditorsFor(
  rows: readonly RebaseEditorRow[],
  commentPrefix: string = DEFAULT_COMMENT_PREFIX
): RebaseMessageEditor[] {
  const editors: RebaseMessageEditor[] = [];
  for (const group of findSquashGroups(rows)) {
    const editor = editorForGroup(rows, group.targetIndex, group.memberIndices, commentPrefix);
    if (editor !== null) editors.push(editor);
  }
  return editors;
}

/** The indices of rows that meld into an earlier target. */
export function groupMemberIndices(rows: readonly RebaseEditorRow[]): ReadonlySet<number> {
  const members = new Set<number>();
  for (const group of findSquashGroups(rows)) {
    for (const index of group.memberIndices) members.add(index);
  }
  return members;
}

/** Whether any row carries a typed message with no text in it. */
export function hasEmptyRebaseMessage(rows: readonly RebaseEditorRow[]): boolean {
  return rows.some((row) => row.message?.trim() === "");
}

/**
 * The messages the start payload carries, by target hash: only one that
 * differs from what Git would produce on its own, and one that came with an
 * agent's plan (`proposedRows`), even if it happens to equal that. An unchanged
 * reword and an unedited group run as plain `pick` and Git's own combining,
 * with no second amend, and so no hook that could stop the rebase over a text
 * that nobody wrote.
 */
export function payloadMessagesByHash(
  rows: readonly RebaseEditorRow[],
  commentPrefix: string = DEFAULT_COMMENT_PREFIX,
  proposedRows: readonly RebaseEditorRow[] = []
): ReadonlyMap<string, string> {
  const proposed = new Map(proposedRows.map((row) => [row.hash, row.message]));
  const messages = new Map<string, string>();
  for (const { targetHash, text, isEdited } of messageEditorsFor(rows, commentPrefix)) {
    if (isEdited || proposed.get(targetHash) === text) messages.set(targetHash, text);
  }
  return messages;
}

function hasMembers(rows: readonly RebaseEditorRow[], index: number): boolean {
  return findSquashGroups(rows).some(
    (group) => group.targetIndex === index && group.memberIndices.length > 0
  );
}

/**
 * The message a row keeps when its action changes. Only a `reword`, and
 * a `pick` that heads a squash group, can carry one; every other action
 * drops it, so switching a reword back to `pick` restores the original
 * message instead of amending the commit anyway.
 */
export function messageAfterActionChange(
  rows: readonly RebaseEditorRow[],
  index: number,
  nextAction: TodoAction
): string | undefined {
  const row = rows[index];
  if (nextAction === "reword") return row.message;
  if (nextAction === "pick" && hasMembers(rows, index)) return row.message;
  return undefined;
}

/** A row with a new action, and its message only when it keeps one. */
export function withActionAndMessage(
  row: RebaseEditorRow,
  action: TodoAction,
  message: string | undefined
): RebaseEditorRow {
  const { message: _dropped, fixupFlag: _droppedFlag, ...rest } = row;
  if (message === undefined) {
    return { ...rest, action };
  }
  return { ...rest, action, message };
}

/**
 * Turns every `squash`/`fixup` with no commit to meld into back to
 * `pick`, wherever a reorder left it. A `drop` creates no commit, so it
 * does not count as a target; the first-row case is the common one.
 */
export function guardSquashRows(rows: readonly RebaseEditorRow[]): readonly RebaseEditorRow[] {
  let hasTarget = false;
  let changed = false;
  const guarded = rows.map((row) => {
    if (isSquashGroupTarget(row.action)) {
      hasTarget = true;
      return row;
    }
    if ((row.action === "squash" || row.action === "fixup") && !hasTarget) {
      changed = true;
      hasTarget = true;
      return withActionAndMessage(row, "pick", undefined);
    }
    return row;
  });
  return changed ? guarded : rows;
}
