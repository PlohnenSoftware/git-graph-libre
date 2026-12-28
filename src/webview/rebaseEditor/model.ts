// SPDX-License-Identifier: AGPL-3.0-or-later

import { arrangeAutosquash, hasAutosquashMarkers } from "@/backend/rebase/autosquash";
import { effectiveRebasePreflight } from "@/backend/rebase/preflight";
import type { TodoAction, TodoEntry, TodoFixupFlag } from "@/backend/rebase/todo";
import type {
  GitRebaseOperation,
  GitRebasePreflight,
  GitRebaseRangeCommit,
  GitRebaseRangeResult
} from "@/backend/types";
import {
  DEFAULT_COMMENT_PREFIX,
  guardSquashRows,
  hasEmptyRebaseMessage,
  messageAfterActionChange,
  payloadMessagesByHash,
  withActionAndMessage
} from "./groups";
import type { RebaseProposalDetails } from "./proposal";

/** Every action the editor offers, in todo order (all six since F2-05). */
export const REBASE_EDITOR_ACTIONS: readonly TodoAction[] = [
  "pick",
  "reword",
  "edit",
  "squash",
  "fixup",
  "drop"
];

/** The F2-04 name for {@link REBASE_EDITOR_ACTIONS}; kept for its callers. */
export const F2_04_REBASE_ACTIONS: readonly TodoAction[] = REBASE_EDITOR_ACTIONS;

const FIRST_ENTRY_FORBIDDEN_ACTIONS: ReadonlySet<TodoAction> = new Set<TodoAction>([
  "squash",
  "fixup"
]);

export type RebaseEditorRow = {
  readonly hash: string;
  readonly subject: string;
  readonly body: string;
  /** The stored message, when subject and body don't rebuild it. */
  readonly fullMessage?: string;
  readonly author: string;
  readonly email: string;
  readonly parents: readonly string[];
  readonly isMerge: boolean;
  readonly isPublished: boolean;
  readonly action: TodoAction;
  readonly fixupFlag?: TodoFixupFlag;
  readonly message?: string;
};

export type RebaseEditorState = {
  readonly base: string | null;
  readonly baseLabel: string;
  readonly branch: string | null;
  readonly detached: boolean;
  readonly upstream: string | null;
  readonly dirty: boolean;
  readonly inProgressKind: GitRebaseOperation | null;
  readonly tooLong: boolean;
  readonly preflight: GitRebasePreflight;
  readonly initialCommits: readonly GitRebaseRangeCommit[];
  readonly initialHashes: readonly string[];
  readonly rows: readonly RebaseEditorRow[];
  readonly selectedIndex: number;
  /** Published-commit acknowledgement checkbox gate (decision IQ5, F2-07). */
  readonly requirePublishedAck: boolean;
  readonly publishedAcked: boolean;
  /** Opt-in `--autostash` for a dirty working tree (F2-07). */
  readonly autostash: boolean;
  /** Path of another worktree holding the current branch, when known (F2-07). */
  readonly otherWorktreePath: string | null;
  /** Waiting for user confirmation before starting a very long range (F2-07). */
  readonly longRangeConfirmPending: boolean;
  /** True when `fixup!`, `squash!`, or `amend!` markers exist in the range (F2-06). */
  readonly hasAutosquashMarkers: boolean;
  /** Whether Git's autosquash arrangement is currently applied (F2-06). */
  readonly autosquashEnabled: boolean;
  /** What starts a comment line, which Git leaves out of what a `squash` combines. */
  readonly commentPrefix: string;
  /** Set when an agent proposed the plan and the person has yet to decide (AT18). */
  readonly proposal: RebaseProposalDetails | null;
};

export type CreateRebaseEditorStateOptions = {
  readonly base: string | null;
  readonly baseLabel: string;
  readonly requirePublishedAck?: boolean;
  readonly otherWorktreePath?: string | null;
};

export type InteractiveRebaseStartPayload = {
  readonly base: string | null;
  readonly entries: TodoEntry[];
  readonly rangeHashes: string[];
  readonly autostash?: boolean;
};

export function canActionBeFirstEntry(action: TodoAction): boolean {
  return !FIRST_ENTRY_FORBIDDEN_ACTIONS.has(action);
}

export function allowedActionsForRow(
  rowIndex: number,
  availableActions: readonly TodoAction[] = F2_04_REBASE_ACTIONS
): TodoAction[] {
  if (rowIndex === 0) {
    return availableActions.filter(canActionBeFirstEntry);
  }
  return [...availableActions];
}

export function guardFirstEntryRows(rows: readonly RebaseEditorRow[]): readonly RebaseEditorRow[] {
  if (rows.length === 0 || canActionBeFirstEntry(rows[0].action)) {
    return rows;
  }
  const first: RebaseEditorRow = {
    ...rows[0],
    action: "pick"
  };
  return [first, ...rows.slice(1)];
}

function toInitialRow(commit: GitRebaseRangeCommit): RebaseEditorRow {
  return {
    hash: commit.hash,
    subject: commit.subject,
    body: commit.body,
    ...(commit.fullMessage === undefined ? {} : { fullMessage: commit.fullMessage }),
    author: commit.author,
    email: commit.email,
    parents: [...commit.parents],
    isMerge: commit.isMerge,
    isPublished: commit.isPublished,
    action: "pick"
  };
}

function buildAutosquashRows(commits: readonly GitRebaseRangeCommit[]): readonly RebaseEditorRow[] {
  const byHash = new Map(commits.map((commit) => [commit.hash.toLowerCase(), commit]));
  const arranged = arrangeAutosquash(commits);
  const rows: RebaseEditorRow[] = [];
  for (const entry of arranged) {
    const commit = byHash.get(entry.hash.toLowerCase());
    if (commit === undefined) continue;
    rows.push({
      ...toInitialRow(commit),
      action: entry.action,
      ...(entry.fixupFlag === "-C" ? { fixupFlag: "-C" as const } : {})
    });
  }
  return guardSquashRows(rows);
}

export function createRebaseEditorState(
  range: GitRebaseRangeResult,
  options: CreateRebaseEditorStateOptions
): RebaseEditorState {
  const markersPresent = hasAutosquashMarkers(range.commits);
  const autosquashEnabled = markersPresent && range.autoSquash !== false;
  const rows = autosquashEnabled
    ? buildAutosquashRows(range.commits)
    : range.commits.map(toInitialRow);
  return {
    base: options.base,
    baseLabel: options.baseLabel,
    branch: range.branch,
    detached: range.detached,
    upstream: range.upstream,
    dirty: range.dirty,
    inProgressKind: range.inProgressKind,
    tooLong: range.tooLong,
    preflight: range.preflight,
    initialCommits: [...range.commits],
    initialHashes: range.commits.map((commit) => commit.hash),
    rows,
    selectedIndex: rows.length > 0 ? 0 : -1,
    requirePublishedAck: options.requirePublishedAck ?? true,
    publishedAcked: false,
    autostash: false,
    otherWorktreePath: options.otherWorktreePath ?? null,
    longRangeConfirmPending: false,
    hasAutosquashMarkers: markersPresent,
    autosquashEnabled,
    commentPrefix: range.commentPrefix ?? DEFAULT_COMMENT_PREFIX,
    proposal: null
  };
}

export function selectRebaseRow(state: RebaseEditorState, index: number): RebaseEditorState {
  if (state.rows.length === 0) return state;
  const clamped = Math.max(0, Math.min(state.rows.length - 1, index));
  if (clamped === state.selectedIndex) return state;
  return {
    ...state,
    selectedIndex: clamped
  };
}

export function setRebaseRowAction(
  state: RebaseEditorState,
  index: number,
  action: TodoAction
): RebaseEditorState {
  if (index < 0 || index >= state.rows.length) return state;
  if (index === 0 && !canActionBeFirstEntry(action)) return state;
  const current = state.rows[index];
  if (current.action === action && state.selectedIndex === index) return state;

  const message = messageAfterActionChange(state.rows, index, action);
  const nextRows = state.rows.map((row, rowIndex) =>
    rowIndex === index ? withActionAndMessage(row, action, message) : row
  );
  return {
    ...state,
    rows: guardSquashRows(nextRows),
    selectedIndex: index,
    longRangeConfirmPending: false
  };
}

/**
 * Stores an edited message under its commit's hash, so reordering rows
 * afterwards keeps the edit on that commit. Selection does not move:
 * the message of a squash group belongs to its target, which may not be
 * the selected row.
 */
export function setRebaseRowMessage(
  state: RebaseEditorState,
  hash: string,
  message: string
): RebaseEditorState {
  const index = state.rows.findIndex((row) => row.hash === hash);
  if (index < 0) return state;
  if (state.rows[index]?.message === message) return state;
  return {
    ...state,
    rows: state.rows.map((row, rowIndex) => (rowIndex === index ? { ...row, message } : row)),
    longRangeConfirmPending: false
  };
}

export function moveRebaseRow(
  state: RebaseEditorState,
  fromIndex: number,
  toIndex: number
): RebaseEditorState {
  const count = state.rows.length;
  if (fromIndex < 0 || fromIndex >= count || toIndex < 0 || toIndex >= count) {
    return state;
  }
  if (fromIndex === toIndex) return state;

  const nextRows = [...state.rows];
  const [moved] = nextRows.splice(fromIndex, 1);
  nextRows.splice(toIndex, 0, moved);

  return {
    ...state,
    rows: guardSquashRows(nextRows),
    selectedIndex: toIndex,
    longRangeConfirmPending: false
  };
}

export function moveRebaseRowBy(
  state: RebaseEditorState,
  index: number,
  delta: -1 | 1
): RebaseEditorState {
  return moveRebaseRow(state, index, index + delta);
}

export function resetRebaseEditorState(state: RebaseEditorState): RebaseEditorState {
  const rows = state.proposal?.rows ?? state.initialCommits.map(toInitialRow);
  return {
    ...state,
    rows,
    selectedIndex: rows.length > 0 ? 0 : -1,
    publishedAcked: false,
    autostash: false,
    longRangeConfirmPending: false,
    autosquashEnabled: false
  };
}

export function setAutosquashEnabled(
  state: RebaseEditorState,
  enabled: boolean
): RebaseEditorState {
  if (!state.hasAutosquashMarkers || state.autosquashEnabled === enabled) return state;
  const rows = enabled
    ? buildAutosquashRows(state.initialCommits)
    : state.initialCommits.map(toInitialRow);
  return {
    ...state,
    rows,
    selectedIndex: rows.length > 0 ? 0 : -1,
    longRangeConfirmPending: false,
    autosquashEnabled: enabled
  };
}

export function setPublishedAcked(state: RebaseEditorState, acked: boolean): RebaseEditorState {
  if (state.publishedAcked === acked) return state;
  return {
    ...state,
    publishedAcked: acked,
    longRangeConfirmPending: false
  };
}

export function setAutostash(state: RebaseEditorState, autostash: boolean): RebaseEditorState {
  if (state.autostash === autostash) return state;
  return {
    ...state,
    autostash,
    longRangeConfirmPending: false
  };
}

export function setLongRangeConfirmPending(
  state: RebaseEditorState,
  pending: boolean
): RebaseEditorState {
  if (state.longRangeConfirmPending === pending) return state;
  return {
    ...state,
    longRangeConfirmPending: pending
  };
}

function isSameRow(row: RebaseEditorRow, other: RebaseEditorRow | undefined): boolean {
  return (
    row.hash === other?.hash &&
    row.action === other.action &&
    row.message === other.message &&
    row.fixupFlag === other.fixupFlag
  );
}

/** Whether the rows differ from the plan the editor opened with. */
export function isRebaseStateModified(state: RebaseEditorState): boolean {
  if (state.proposal !== null) {
    const proposed = state.proposal.rows;
    return !state.rows.every((row, index) => isSameRow(row, proposed[index]));
  }
  if (state.rows.length !== state.initialHashes.length) return true;
  for (let i = 0; i < state.rows.length; i++) {
    const row = state.rows[i];
    if (row.hash !== state.initialHashes[i]) return true;
    if (row.action !== "pick") return true;
    if (row.message !== undefined) return true;
  }
  return false;
}

export function countDroppedCommits(state: RebaseEditorState): number {
  let dropped = 0;
  for (const row of state.rows) {
    if (row.action === "drop") dropped++;
  }
  return dropped;
}

export function getMergeCommits(state: RebaseEditorState): readonly RebaseEditorRow[] {
  return state.rows.filter((row) => row.isMerge);
}

export function getPublishedCommits(state: RebaseEditorState): readonly RebaseEditorRow[] {
  return state.rows.filter((row) => row.isPublished);
}

export function canStartInteractiveRebase(state: RebaseEditorState): boolean {
  const preflight = effectiveRebasePreflight(state.preflight, { autostash: state.autostash });
  if (!preflight.canStart) return false;
  if (state.rows.length === 0) return false;
  if (!canActionBeFirstEntry(state.rows[0].action)) return false;
  if (hasEmptyRebaseMessage(state.rows)) return false;
  // A proposed rebase can only drop a merge commit; keeping one in any
  // other way leaves Git stopped in the middle of the rebase.
  if (state.proposal !== null && state.rows.some((row) => row.isMerge && row.action !== "drop")) {
    return false;
  }
  // The person's own plan has to do something; a proposed one is a change as it stands.
  if (state.proposal === null ? !isRebaseStateModified(state) : !state.proposal.armed) return false;
  if (state.requirePublishedAck && getPublishedCommits(state).length > 0 && !state.publishedAcked) {
    return false;
  }
  return true;
}

export function toInteractiveRebasePayload(
  state: RebaseEditorState
): InteractiveRebaseStartPayload {
  const messages = payloadMessagesByHash(state.rows, state.commentPrefix, state.proposal?.rows);
  return {
    base: state.base,
    entries: state.rows.map((row) => ({
      action: row.action,
      hash: row.hash,
      ...(row.action === "fixup" && row.fixupFlag === "-C" ? { fixupFlag: "-C" as const } : {}),
      ...(messages.has(row.hash) ? { message: messages.get(row.hash) } : {})
    })),
    rangeHashes: [...state.initialHashes],
    ...(state.autostash ? { autostash: true } : {})
  };
}
