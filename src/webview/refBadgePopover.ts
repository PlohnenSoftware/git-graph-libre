// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * The list "+N" opens: the ref badges that didn't fit in their row.
 *
 * It lives on `body`, because table cells clip their content. The badges need
 * two things from the row they came from: its lane color, through `data-color`,
 * and its commit, through `data-commit-hash`.
 */

const POPOVER_CLASS = "refBadgePopover";
/** Space kept between the list and "+N", and between the list and the window edge. */
const GAP_PX = 4;

export type RefBadgePopoverContent = {
  badges: readonly HTMLElement[];
  commitHash: string;
  color: string;
};

/** The commit a badge in an open or just closed list belongs to; null for any other element. */
export function refBadgePopoverCommit(elem: HTMLElement): string | null {
  return elem.closest<HTMLElement>(`.${POPOVER_CLASS}`)?.dataset.commitHash ?? null;
}

export class RefBadgePopover {
  private popover: HTMLElement | null = null;
  private anchor: HTMLElement | null = null;

  /** `bindBadges` gives the copied badges their context menus and actions. */
  constructor(private readonly bindBadges: (root: HTMLElement) => void) {
    document.addEventListener("mousedown", (event) => this.closeFromOutside(event.target));
    // A chosen menu entry or a checkout is done with the list. The capture
    // phase, because both stop the event before it gets here.
    document.addEventListener("click", (event) => this.closeAfterMenuChoice(event.target), true);
    document.addEventListener("dblclick", (event) => this.closeAfterCheckout(event.target), true);
    // The list doesn't move with its row, so it closes once the graph scrolls.
    window.addEventListener("scroll", (event) => this.closeAfterScroll(event.target), true);
    window.addEventListener("resize", () => this.close());
  }

  public isOpen(): boolean {
    return this.popover !== null;
  }

  public toggle(anchor: HTMLElement, content: RefBadgePopoverContent): void {
    const wasOpenHere = this.anchor === anchor;
    this.close();
    if (!wasOpenHere) this.open(anchor, content);
  }

  public close(returnFocus = false): void {
    if (this.popover === null) return;
    // A menu or dialog opened from a badge still asks it for its commit, so the
    // list leaves the page in one piece and the next one is a new element.
    this.popover.remove();
    this.popover = null;
    this.anchor?.setAttribute("aria-expanded", "false");
    if (returnFocus) this.anchor?.focus();
    this.anchor = null;
  }

  private open(anchor: HTMLElement, content: RefBadgePopoverContent): void {
    const popover = document.createElement("div");
    popover.className = POPOVER_CLASS;
    popover.setAttribute("role", "dialog");
    popover.setAttribute("aria-label", l10n.moreRefsTitle);
    popover.tabIndex = -1;
    popover.dataset.color = content.color;
    popover.dataset.commitHash = content.commitHash;
    popover.append(
      ...content.badges.map((badge) => {
        const copy = badge.cloneNode(true) as HTMLElement;
        copy.classList.remove("refBadgeCollapsed");
        return copy;
      })
    );
    this.bindBadges(popover);
    // They scroll the list; the graph would go to another commit's details.
    popover.addEventListener("keydown", (event) => {
      if (event.key === "ArrowUp" || event.key === "ArrowDown") event.stopPropagation();
    });
    document.body.append(popover);
    this.popover = popover;
    this.anchor = anchor;
    anchor.setAttribute("aria-expanded", "true");
    placeBeside(popover, anchor);
    popover.focus({ preventScroll: true });
  }

  private closeFromOutside(target: EventTarget | null): void {
    if (!(target instanceof Element)) return;
    if (this.popover?.contains(target) || this.anchor?.contains(target)) return;
    if (target.closest("#contextMenu") === null) this.close();
  }

  private closeAfterMenuChoice(target: EventTarget | null): void {
    if (target instanceof Element && target.closest(".contextMenuItem") !== null) this.close();
  }

  private closeAfterCheckout(target: EventTarget | null): void {
    if (!(target instanceof Element) || !this.popover?.contains(target)) return;
    if (target.closest(".gitRef") !== null) this.close();
  }

  private closeAfterScroll(target: EventTarget | null): void {
    if (target instanceof Document) this.close();
  }
}

/** Below "+N", or above it where there is more room, and never past the window edge. */
function placeBeside(popover: HTMLElement, anchor: HTMLElement): void {
  const rect = anchor.getBoundingClientRect();
  const below = window.innerHeight - rect.bottom - 2 * GAP_PX;
  const above = rect.top - 2 * GAP_PX;
  const isBelow = popover.offsetHeight <= below || below >= above;
  popover.style.maxHeight = `${Math.max(0, isBelow ? below : above)}px`;
  const { offsetHeight, offsetWidth } = popover;
  popover.style.top = `${isBelow ? rect.bottom + GAP_PX : rect.top - GAP_PX - offsetHeight}px`;
  const maxLeft = window.innerWidth - offsetWidth - GAP_PX;
  popover.style.left = `${Math.max(GAP_PX, Math.min(rect.left, maxLeft))}px`;
}
