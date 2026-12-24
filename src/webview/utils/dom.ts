// SPDX-License-Identifier: AGPL-3.0-or-later AND MIT
export function addListenerToClass(
  className: string,
  event: string,
  eventListener: EventListener,
  root: Document | Element = document
) {
  const elems = root.getElementsByClassName(className);
  for (const elem of Array.from(elems)) {
    elem.addEventListener(event, eventListener);
  }
}
export function insertAfter(newNode: HTMLElement, referenceNode: HTMLElement) {
  referenceNode.parentNode?.insertBefore(newNode, referenceNode.nextSibling);
}

let revealHighlightCleanup: (() => void) | null = null;

export function clearRevealHighlight() {
  const cleanup = revealHighlightCleanup;
  if (cleanup !== null) cleanup();
}

/** Two pulses of the 900ms `headPulse` animation, ending as it fades out. */
export const SHORT_REVEAL_HIGHLIGHT_MS = 1800;

/**
 * Table refreshes rebuild rows with innerHTML, which naturally drops this
 * transient class. Pending-focus reveals reapply it after history reloads.
 * Without `durationMs` the highlight lasts until the row is dismissed.
 */
export function startRevealHighlight(row: HTMLElement, durationMs?: number) {
  clearRevealHighlight();
  row.classList.add("blinking");

  const dismiss = () => clearRevealHighlight();
  const timer = durationMs === undefined ? undefined : setTimeout(dismiss, durationMs);
  const cleanup = () => {
    clearTimeout(timer);
    row.classList.remove("blinking");
    row.removeEventListener("mouseenter", dismiss);
    row.removeEventListener("click", dismiss);
    row.removeEventListener("contextmenu", dismiss);
    if (revealHighlightCleanup === cleanup) revealHighlightCleanup = null;
  };

  revealHighlightCleanup = cleanup;
  row.addEventListener("mouseenter", dismiss);
  row.addEventListener("click", dismiss);
  row.addEventListener("contextmenu", dismiss);
}
