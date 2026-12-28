// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * What the rebase editor shows more, and more plainly, when an agent proposed
 * the plan. A person decides by what they see here, so characters that hide or
 * reorder text are written out, and nothing is cut.
 */

import type { TodoEntry } from "@/backend/rebase/todo";
import { octicon } from "@/octicons";
import type { ProposedRebase } from "@/types";
import { escapeHtml } from "@/webview/utils/html";

import { messageEditorsFor } from "./groups";
import { createRebaseEditorState, type RebaseEditorRow, type RebaseEditorState } from "./model";

/** The plan as it came, kept beside what the person makes of it. */
export type RebaseProposalDetails = {
  readonly worktree: string;
  readonly rows: readonly RebaseEditorRow[];
  /** Start stays off for a moment, for a click or key that was meant for something else. */
  readonly armed: boolean;
};

/**
 * Characters that show nothing or change how the text around them reads:
 * control and format characters, line separators, unassigned and private ones,
 * and blanks that are no spaces. Tabs and line breaks are what they look like.
 */
const MISLEADING =
  /(?![\n\t])[\p{Cc}\p{Cf}\p{Cn}\p{Co}\p{Cs}\p{Zl}\p{Zp}\p{Default_Ignorable_Code_Point}\u2800]/u;
/**
 * The joiner and the picture sign inside one emoji. A digit, `#` or `*` is
 * an emoji only as a keycap, which takes U+20E3 after the picture sign; a
 * picture sign after one of them without it is written out like the rest.
 */
const EMOJI_JOINT =
  /(?<=[\p{Extended_Pictographic}\p{Emoji_Modifier}]\uFE0F?)\u200D(?=\p{Extended_Pictographic})|(?<=\p{Emoji})\uFE0F(?=\u20E3)|(?<=\p{Emoji})(?<![0-9#*])\uFE0F/u;
const MARKED = new RegExp(`(${EMOJI_JOINT.source})|(${MISLEADING.source})`, "gu");

function marker(character: string): string {
  const code = (character.codePointAt(0) ?? 0).toString(16).toUpperCase().padStart(4, "0");
  return `<span class="rebaseEditorMarker">U+${code}</span>`;
}

export function hasMisleadingCharacters(text: string): boolean {
  return [...text.matchAll(MARKED)].some(([, joint]) => joint === undefined);
}

/** The text with such characters written out, and kept from reordering its surroundings. */
export function plainTextHtml(text: string): string {
  let html = "";
  let from = 0;
  for (const match of text.matchAll(MARKED)) {
    const [character, joint] = match;
    if (joint !== undefined) continue;
    html += escapeHtml(text.slice(from, match.index)) + marker(character);
    from = match.index + character.length;
  }
  return `<bdi>${html}${escapeHtml(text.slice(from))}</bdi>`;
}

/** A length at which no two commits of the plan look the same. */
export function distinctHashLength(hashes: readonly string[], shortest: number): number {
  const longest = Math.max(shortest, ...hashes.map((hash) => hash.length));
  for (let length = shortest; length < longest; length++) {
    if (new Set(hashes.map((hash) => hash.slice(0, length))).size === hashes.length) return length;
  }
  return longest;
}

function toRow(row: RebaseEditorRow, { action, message, fixupFlag }: TodoEntry): RebaseEditorRow {
  return {
    ...row,
    action,
    ...(message === undefined ? {} : { message }),
    ...(fixupFlag === undefined ? {} : { fixupFlag })
  };
}

export function createProposalState(
  { base, entries, range, worktree }: ProposedRebase,
  baseLabel: string
): RebaseEditorState {
  const state = createRebaseEditorState({ ...range, autoSquash: false }, { base, baseLabel });
  const byHash = new Map(state.rows.map((row) => [row.hash, row]));
  const rows = entries.flatMap((entry) => {
    const row = byHash.get(entry.hash);
    return row === undefined ? [] : [toRow(row, entry)];
  });
  return {
    ...state,
    rows,
    // The agent's plan is the plan: nothing is arranged again.
    hasAutosquashMarkers: false,
    proposal: { worktree, rows, armed: false }
  };
}

export function armProposal(state: RebaseEditorState): RebaseEditorState {
  if (state.proposal === null) return state;
  return { ...state, proposal: { ...state.proposal, armed: true } };
}

/** The base in full: a short ID could be made to look like another commit's. */
export function proposalBaseLabel({ base, baseRef }: ProposedRebase): string {
  if (base === null || baseRef === null) return base ?? "";
  return `${baseRef.replace(/^refs\/(?:heads|remotes)\//, "")} (${base})`;
}

/**
 * The commits that change places: all but the longest run that keeps its order,
 * so that one commit moved to the end is one, not all of them.
 */
export function movedHashes(state: RebaseEditorState): ReadonlySet<string> {
  const before = new Map(state.initialHashes.map((hash, index) => [hash, index]));
  const places = state.rows.map((row) => before.get(row.hash) ?? 0);
  // For each length, the row that ends such a run with the lowest place.
  const ends: number[] = [];
  const previous: number[] = [];
  for (const [index, place] of places.entries()) {
    let length = ends.findIndex((end) => places[end] >= place);
    if (length === -1) length = ends.length;
    previous[index] = length === 0 ? -1 : ends[length - 1];
    ends[length] = index;
  }
  const staying = new Set<number>();
  for (let index = ends.at(-1) ?? -1; index !== -1; index = previous[index]) staying.add(index);
  return new Set(state.rows.filter((_row, index) => !staying.has(index)).map((row) => row.hash));
}

function counted(count: number, one: string, many: string): string[] {
  if (count === 0) return [];
  return [count === 1 ? one : many.replace("{0}", String(count))];
}

/** Whether a message is still the one that came with the plan. */
function isProposedMessage(state: RebaseEditorState, hash: string, text: string): boolean {
  return state.proposal?.rows.find((row) => row.hash === hash)?.message === text;
}

/** What a list of commits doesn't show at a glance. Drops and squashes have notices of their own. */
export function proposalSummaryHtml(state: RebaseEditorState): string {
  // Counted over the message boxes there are, so a message whose group was
  // dissolved and which no box shows any more is not counted as the agent's.
  const messages = messageEditorsFor(state.rows, state.commentPrefix).filter((editor) =>
    isProposedMessage(state, editor.targetHash, editor.text)
  ).length;
  const lines = [
    ...counted(movedHashes(state).size, l10n.rebaseProposalMovedOne, l10n.rebaseProposalMovedMany),
    ...counted(messages, l10n.rebaseProposalMessageOne, l10n.rebaseProposalMessageMany)
  ];
  return lines
    .map((line) => `<div class="rebaseEditorNoticeText">${escapeHtml(line)}</div>`)
    .join("");
}

/** Says who made the plan and for where. It takes the focus, so that no key does anything yet. */
export function proposalNoticeHtml(state: RebaseEditorState): string {
  if (state.proposal === null) return "";
  const start = `<b>${escapeHtml(l10n.rebaseStart)}</b>`;
  const worktree = `<span class="rebaseEditorProposalPath">${plainTextHtml(state.proposal.worktree)}</span>`;
  return (
    '<div class="rebaseEditorNotice rebaseEditorNotice-warning" id="rebaseEditorProposal" tabindex="-1">' +
    `<span class="rebaseEditorNoticeIcon">${octicon("alert")}</span>` +
    '<div class="rebaseEditorNoticeBody">' +
    `<div class="rebaseEditorNoticeText"><b>${escapeHtml(l10n.rebaseProposalBy)}</b> ${l10n.rebaseProposalNothingRuns.replace("{0}", () => start)}</div>` +
    `<div class="rebaseEditorNoticeText">${l10n.rebaseProposalWorktree.replace("{0}", () => worktree)}</div>` +
    `<div id="rebaseEditorProposalSummary">${proposalSummaryHtml(state)}</div>` +
    "</div></div>"
  );
}

/** Under a message: whose text it is and how long, and the text again if it hides something. */
export function messageFactsHtml(state: RebaseEditorState, hash: string, text: string): string {
  const size = l10n.rebaseMessageSize
    .replace("{0}", String(text.split("\n").length))
    .replace("{1}", String([...text].length));
  const facts = isProposedMessage(state, hash, text)
    ? `${l10n.rebaseMessageProposed} ${size}`
    : size;
  const revealed = hasMisleadingCharacters(text)
    ? `<div class="rebaseEditorHiddenText" role="note"><div>${escapeHtml(l10n.rebaseHiddenCharacters)}</div>` +
      `<div class="rebaseEditorRevealed">${plainTextHtml(text)}</div></div>`
    : "";
  return `<div class="rebaseEditorMessageHint">${escapeHtml(facts)}</div>${revealed}`;
}
