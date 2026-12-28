// SPDX-License-Identifier: AGPL-3.0-or-later

/** The Worktree Board's view state and its wording. Nothing here touches the DOM. */

import { abbrevCommit } from "@/backend/utils/string";
import type {
  BoardDataMessage,
  BoardFailure,
  BoardLabels,
  BoardOperation,
  BoardOverlap,
  BoardRow,
  BoardUpstream
} from "@/boardTabTypes";

export type BoardViewState = BoardDataMessage | null;

/** A message of an older round than the one on screen is dropped. */
export function applyData(state: BoardViewState, message: BoardDataMessage): BoardViewState {
  return state !== null && message.requestId < state.requestId ? state : message;
}

export function fill(template: string, ...values: (string | number)[]): string {
  // One pass, so a value that holds `{1}` is not filled in again.
  return template.replace(/\{(\d)\}/g, (hole, index) => String(values[Number(index)] ?? hole));
}

export function branchText(row: BoardRow, labels: BoardLabels, hashLength: number): string {
  if (row.bare) return labels.bareNoBranch;
  if (row.branch !== null) return row.branch;
  return fill(labels.detachedAt, abbrevCommit(row.head ?? "", hashLength));
}

/** The words of the Worktrees popup. */
export function changesText(count: number, labels: BoardLabels): string {
  if (count === 0) return labels.changesClean;
  return count === 1 ? labels.changesOne : fill(labels.changesMany, count);
}

export function shortRef(ref: string): string {
  return ref.replace(/^refs\/(remotes|heads)\//, "");
}

export function upstreamText(upstream: BoardUpstream | null, labels: BoardLabels): string {
  if (upstream === null) return labels.noUpstream;
  if (upstream.oid === null) return fill(labels.upstreamGone, shortRef(upstream.ref));
  return fill(labels.aheadBehind, upstream.ahead ?? 0, upstream.behind ?? 0);
}

export function operationText(operation: BoardOperation, labels: BoardLabels): string {
  const words: Record<BoardOperation["kind"], string> = {
    rebase: labels.rebaseInProgress,
    am: labels.amInProgress,
    bisect: labels.bisectInProgress,
    merge: fill(labels.operationInProgress, labels.merge),
    "cherry-pick": fill(labels.operationInProgress, labels.cherryPick),
    revert: fill(labels.operationInProgress, labels.revert)
  };
  const step = /^(\d+) of (\d+)$/.exec(operation.step ?? "");
  const text = words[operation.kind];
  return step === null ? text : `${text} (${step[1]}/${step[2]})`;
}

export function overlapText(overlap: BoardOverlap, name: string, labels: BoardLabels): string {
  const shared =
    overlap.shared === 1
      ? fill(labels.overlapOne, name)
      : fill(labels.overlapMany, name, overlap.shared);
  return overlap.likely === 0 ? shared : `${shared}, ${fill(labels.likely, overlap.likely)}`;
}

export function failureText(failure: BoardFailure, labels: BoardLabels): string {
  if (failure.kind === "timeout") return labels.timedOut;
  return failure.kind === "missing" ? labels.missing : failure.message;
}
