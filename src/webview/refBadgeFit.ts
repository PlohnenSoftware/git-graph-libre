// SPDX-License-Identifier: AGPL-3.0-or-later

import type { RefBadgeOverflowMode } from "@/refBadgeOverflowMode";

/** What a badge stands for, from the most to the least important to keep visible. */
export const REF_BADGE_KINDS = [
  "checkedOut",
  "local",
  "remote",
  "worktreeHead",
  "tag",
  "other"
] as const;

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

export type RefBadgeFit = {
  /** Whether each badge stays visible, by position. */
  visible: boolean[];
  /** The badge that is too wide even on its own, and the width it gets. */
  cut: { index: number; width: number } | null;
};

/** The icon with its border and margin. */
const MIN_CUT_BADGE_WIDTH = 25;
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
 * Which badges stay visible.
 *
 * The first badge that doesn't fit ends the search, so a short tag never stays
 * while a longer branch before it is hidden. The very first one always stays,
 * because it says the most about the commit; it alone may be cut.
 */
export function fitRefBadges(
  kinds: readonly RefBadgeKind[],
  widths: readonly number[],
  space: RefBadgeSpace,
  mode: RefBadgeOverflowMode
): RefBadgeFit {
  const fits = (width: number) => width <= space.available + ROUNDING_TOLERANCE;
  const total = widths.reduce((sum, width) => sum + width, 0);
  const cutMessage = Math.min(space.message, space.ellipsis);
  const message =
    mode === "off" ? cutMessage : Math.min(space.message, reservedMessageWidth(space.available));
  if (fits(total + message)) return { visible: widths.map(() => true), cut: null };

  const [first, ...others] = placementOrder(kinds, mode);
  const visible = widths.map((_, index) => index === first);
  const marker = mode === "off" ? space.ellipsis : space.marker;
  // The first badge may take the message's room. Alone, it needs no marker.
  const besideFirst = (others.length > 0 ? marker : 0) + cutMessage;
  if (!fits(widths[first] + besideFirst)) {
    const width = Math.max(MIN_CUT_BADGE_WIDTH, space.available - besideFirst);
    return { visible, cut: width < widths[first] ? { index: first, width } : null };
  }

  const reserved = mode === "off" ? marker : marker + message;
  let used = widths[first];
  for (const index of others) {
    used += widths[index];
    if (!fits(used + reserved)) break;
    visible[index] = true;
  }
  return { visible, cut: null };
}
