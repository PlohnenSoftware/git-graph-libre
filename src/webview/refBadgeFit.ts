// SPDX-License-Identifier: AGPL-3.0-or-later

import type { RefBadgeOverflowMode } from "@/refBadgeOverflowMode";

/** What a badge stands for, from the most to the least important to keep visible. */
export const REF_BADGE_KINDS = ["checkedOut", "local", "remote", "worktreeHead", "tag"] as const;

export type RefBadgeKind = (typeof REF_BADGE_KINDS)[number];

export type RefBadgeSpace = {
  /** The room for the badges, the marker and the message together. */
  available: number;
  /** The full width of the commit message. */
  message: number;
  /** The width of the "+N" button. */
  marker: number;
  /** The width of "…", which the browser draws where the message is cut. */
  ellipsis: number;
};

const MIN_MESSAGE_WIDTH = 72;
const MAX_MESSAGE_WIDTH = 140;
const MESSAGE_SHARE = 0.3;
/** Widths are fractional, and adding them up must not hide a badge that just fits. */
const ROUNDING_TOLERANCE = 0.01;

/** The width kept free for the commit message before any badge collapses. */
export function reservedMessageWidth(available: number): number {
  return Math.min(MAX_MESSAGE_WIDTH, Math.max(MIN_MESSAGE_WIDTH, available * MESSAGE_SHARE));
}

/** The positions of the badges in the order in which they get a place. */
function placementOrder(kinds: readonly RefBadgeKind[], mode: RefBadgeOverflowMode): number[] {
  const order = kinds.map((_, index) => index);
  if (mode !== "prioritized") return order;
  return order.sort(
    (a, b) => REF_BADGE_KINDS.indexOf(kinds[a]) - REF_BADGE_KINDS.indexOf(kinds[b]) || a - b
  );
}

/**
 * Which badges stay visible, by position.
 *
 * A badge is never cut. The first one that doesn't fit ends the search, so a
 * short tag never stays while a longer branch before it is hidden.
 */
export function fitRefBadges(
  kinds: readonly RefBadgeKind[],
  widths: readonly number[],
  space: RefBadgeSpace,
  mode: RefBadgeOverflowMode
): boolean[] {
  const fits = (width: number) => width <= space.available + ROUNDING_TOLERANCE;
  const total = widths.reduce((sum, width) => sum + width, 0);
  const cutMessage = Math.min(space.message, space.ellipsis);
  const message =
    mode === "off" ? cutMessage : Math.min(space.message, reservedMessageWidth(space.available));
  if (fits(total + message)) return widths.map(() => true);

  const visible = widths.map(() => false);
  let used = 0;
  for (const [place, index] of placementOrder(kinds, mode).entries()) {
    used += widths[index];
    if (!fits(used + reservedBeside(place, widths.length, message, cutMessage, space, mode))) break;
    visible[index] = true;
  }
  return visible;
}

/** The width that has to stay free beside the badges placed so far. */
function reservedBeside(
  place: number,
  count: number,
  message: number,
  cutMessage: number,
  space: RefBadgeSpace,
  mode: RefBadgeOverflowMode
): number {
  if (mode === "off") return space.ellipsis;
  if (place > 0) return space.marker + message;
  // The most important badge may take the message's room. Alone, it needs no "+N".
  return (count > 1 ? space.marker : 0) + cutMessage;
}
