// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * What the graph does with ref badges that don't fit in the Description column.
 *
 * - `prioritized`: collapse them into "+N", the least important ones first.
 * - `inOrder`: collapse them into "+N", the last ones first.
 * - `off`: leave them out behind a plain "…".
 */
export const REF_BADGE_OVERFLOW_MODES = ["prioritized", "inOrder", "off"] as const;

export type RefBadgeOverflowMode = (typeof REF_BADGE_OVERFLOW_MODES)[number];

export const DEFAULT_REF_BADGE_OVERFLOW_MODE: RefBadgeOverflowMode = "prioritized";

/** Settings reach the webview unvalidated too, so anything unknown is the default. */
export function parseRefBadgeOverflowMode(value: unknown): RefBadgeOverflowMode {
  return REF_BADGE_OVERFLOW_MODES.find((mode) => mode === value) ?? DEFAULT_REF_BADGE_OVERFLOW_MODE;
}
