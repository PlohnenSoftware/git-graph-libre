// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * Keeps the commit message readable when a commit's ref badges don't fit.
 *
 * The browser doesn't cut a badge by itself, so a badge that didn't fit used to disappear
 * together with everything after it, while its invisible box still took the
 * clicks. Badges that don't fit are taken out of the row instead, and a "+N"
 * button or a plain "…" before the message says so.
 *
 * All rows share the width of the Description column, and a badge keeps its
 * own width. So the badges are measured once per render, and a resize reads
 * one width and touches only the rows whose badges change.
 */

import type { RefBadgeOverflowMode } from "@/refBadgeOverflowMode";
import { fitRefBadges, type RefBadgeFit, type RefBadgeKind } from "./refBadgeFit";

const BADGE_SELECTOR = ":scope > :is(.gitRef, .gitRefGroup, .worktreeHeadRef)";
const DESCRIPTION_CELL_SELECTOR = "tr.commit > td:nth-child(2)";
const ELLIPSIS = "…";
const COLLAPSED_CLASS = "refBadgeCollapsed";
const CUT_CLASS = "refBadgeCut";
const MARKER_CLASS = "refBadgeMore";
const ELLIPSIS_CLASS = "refBadgeEllipsis";

type MeasuredRow = {
  message: HTMLElement;
  badges: HTMLElement[];
  kinds: RefBadgeKind[];
  widths: number[];
  /** The width of what stands before the badges: the dot on the checked-out commit. */
  leadWidth: number;
  messageWidth: number;
  marker: HTMLElement | null;
  visible: boolean[];
  cut: RefBadgeFit["cut"];
};

/** The widths of "…" and of "+N" by its number of digits. */
type MarkerWidths = { ellipsis: number; byDigits: number[] };

export type RefBadgeLayoutHost = {
  mode: () => RefBadgeOverflowMode;
  /** The user pressed "+N". */
  onOpen: (marker: HTMLElement, badges: readonly HTMLElement[]) => void;
  /** "+N" may have moved or gone, so whatever hangs on it has to close. */
  onLayoutChange: () => void;
};

export class RefBadgeLayout {
  private readonly rows = new Map<HTMLElement, MeasuredRow>();
  private markerWidths: MarkerWidths = { ellipsis: 0, byDigits: [] };
  private cellPadding = 0;
  private badgeGap = 0;
  private cellWidth = 0;
  private readonly observer: ResizeObserver | null;

  constructor(
    private readonly table: HTMLElement,
    private readonly host: RefBadgeLayoutHost
  ) {
    this.observer =
      typeof ResizeObserver === "function" ? new ResizeObserver(() => this.resize()) : null;
  }

  /** Start over with a table that was just rendered. */
  public refresh(): void {
    this.rows.clear();
    this.cellWidth = 0;
    this.host.onLayoutChange();
    this.observer?.disconnect();
    this.measure(Array.from(this.table.querySelectorAll<HTMLElement>(DESCRIPTION_CELL_SELECTOR)));
    const header = this.table.querySelector("#tableColHeaders > th:nth-child(2)");
    if (header !== null) this.observer?.observe(header);
  }

  /** Take in rows whose badges were drawn again. */
  public refreshCells(cells: readonly HTMLElement[]): void {
    for (const cell of cells) this.rows.delete(cell);
    const hadNoWidth = this.cellWidth === 0;
    // The width may have changed since the last callback; the other rows follow it too.
    this.resize();
    // Without a width until now, that measured every row, these included.
    if (!hadNoWidth) this.measure(cells);
  }

  private resize(): void {
    if (this.cellWidth === 0) {
      // The table was hidden when it was rendered, so nothing has a width yet.
      this.measure(Array.from(this.table.querySelectorAll<HTMLElement>(DESCRIPTION_CELL_SELECTOR)));
      return;
    }
    const cell = this.rows.keys().next().value;
    if (cell === undefined) return;
    const width = cell.getBoundingClientRect().width;
    if (width === 0 || width === this.cellWidth) return;
    this.cellWidth = width;
    this.host.onLayoutChange();
    for (const row of this.rows.values()) this.fit(row);
  }

  /** Reads every width before the first change, so the browser lays the table out once. */
  private measure(cells: readonly HTMLElement[]): void {
    const measured: MeasuredRow[] = [];
    const candidates = cells.flatMap((cell) => {
      const badges = Array.from(cell.querySelectorAll<HTMLElement>(BADGE_SELECTOR));
      const message = cell.querySelector<HTMLElement>(":scope > .commitMessage");
      return badges.length === 0 || message === null ? [] : [{ cell, badges, message }];
    });
    if (candidates.length === 0) return;

    const [{ cell: firstCell, badges: firstBadges }] = candidates;
    const probe = createMarkerProbe();
    firstCell.append(probe);
    const width = firstCell.getBoundingClientRect().width;
    if (width > 0) {
      this.cellWidth = width;
      const cellStyle = getComputedStyle(firstCell);
      this.cellPadding =
        Number.parseFloat(cellStyle.paddingLeft) + Number.parseFloat(cellStyle.paddingRight);
      this.badgeGap = Number.parseFloat(getComputedStyle(firstBadges[0]).marginRight);
      this.markerWidths = readMarkerProbe(probe);
      for (const { cell, badges, message } of candidates) {
        const firstLeft = badges[0].getBoundingClientRect().left;
        const row: MeasuredRow = {
          message,
          badges,
          kinds: badges.map(refBadgeKind),
          widths: badges.map((badge) => badge.getBoundingClientRect().width + this.badgeGap),
          leadWidth:
            cell.firstElementChild === badges[0] || cell.firstElementChild === null
              ? 0
              : firstLeft - cell.firstElementChild.getBoundingClientRect().left,
          messageWidth: message.getBoundingClientRect().width,
          marker: null,
          visible: badges.map(() => true),
          cut: null
        };
        this.rows.set(cell, row);
        measured.push(row);
      }
    }
    probe.remove();
    for (const row of measured) this.fit(row);
  }

  private fit(row: MeasuredRow): void {
    const mode = this.host.mode();
    const digits = String(row.badges.length).length;
    const { visible, cut } = fitRefBadges(
      row.kinds,
      row.widths,
      {
        available: this.cellWidth - this.cellPadding - row.leadWidth,
        message: row.messageWidth,
        marker: this.markerWidths.byDigits[digits - 1] ?? 0,
        ellipsis: this.markerWidths.ellipsis
      },
      mode
    );
    this.cutBadge(row, cut);
    if (visible.every((shown, index) => shown === row.visible[index])) return;

    row.visible = visible;
    for (const [index, badge] of row.badges.entries()) {
      badge.classList.toggle(COLLAPSED_CLASS, !visible[index]);
    }
    row.marker?.remove();
    const hidden = row.badges.filter((_, index) => !visible[index]);
    row.marker = hidden.length === 0 ? null : this.createMarker(hidden, mode);
    if (row.marker !== null) row.message.before(row.marker);
  }

  /** Cuts a badge that is too wide on its own, and gives the one cut before its width back. */
  private cutBadge(row: MeasuredRow, cut: RefBadgeFit["cut"]): void {
    if (row.cut?.index === cut?.index && row.cut?.width === cut?.width) return;
    if (row.cut !== null) {
      const before = row.badges[row.cut.index];
      before.classList.remove(CUT_CLASS);
      before.style.removeProperty("max-width");
    }
    if (cut !== null) {
      const badge = row.badges[cut.index];
      badge.classList.add(CUT_CLASS);
      badge.style.maxWidth = `${cut.width - this.badgeGap}px`;
    }
    row.cut = cut;
  }

  private createMarker(hidden: readonly HTMLElement[], mode: RefBadgeOverflowMode): HTMLElement {
    const names = hidden.map(refBadgeName).join("\n");
    if (mode === "off") {
      // Clicks on it belong to the row, so it has no listener of its own.
      const ellipsis = document.createElement("span");
      ellipsis.className = ELLIPSIS_CLASS;
      ellipsis.textContent = ELLIPSIS;
      ellipsis.title = names;
      return ellipsis;
    }

    const marker = document.createElement("button");
    marker.type = "button";
    marker.className = MARKER_CLASS;
    marker.textContent = `+${hidden.length}`;
    marker.title = names;
    marker.setAttribute(
      "aria-label",
      hidden.length === 1 ? l10n.moreRefsOne : l10n.moreRefs.replace("{0}", String(hidden.length))
    );
    marker.setAttribute("aria-haspopup", "dialog");
    marker.setAttribute("aria-expanded", "false");
    marker.addEventListener("click", (event) => {
      event.stopPropagation();
      this.host.onOpen(marker, hidden);
    });
    // Enter and Space press the button; the row would open the commit details.
    marker.addEventListener("keydown", (event) => {
      if (event.key === "Enter" || event.key === " ") event.stopPropagation();
    });
    return marker;
  }
}

function refBadgeKind(badge: HTMLElement): RefBadgeKind {
  if (badge.classList.contains("worktreeHeadRef")) return "worktreeHead";
  if (badge.classList.contains("active")) return "checkedOut";
  // A group is what its first badge is: a local branch with its remotes, or a tag.
  const ref = badge.classList.contains("gitRef") ? badge : badge.querySelector(".gitRef");
  if (ref?.classList.contains("head")) return "local";
  if (ref?.classList.contains("other")) return "other";
  return ref?.classList.contains("tag") ? "tag" : "remote";
}

/** The refs of a badge in plain text; a group names each of its refs once. */
function refBadgeName(badge: HTMLElement): string {
  if (badge.classList.contains("worktreeHeadRef")) return badge.textContent ?? "";
  const refs = badge.classList.contains("gitRef")
    ? [badge]
    : Array.from(badge.querySelectorAll<HTMLElement>(".gitRef"));
  return Array.from(new Set(refs.map((ref) => ref.dataset.name ?? ""))).join(", ");
}

const PROBED_DIGITS = [1, 2, 3];

function createMarkerProbe(): HTMLElement {
  const probe = document.createElement("span");
  const ellipsis = document.createElement("span");
  ellipsis.className = ELLIPSIS_CLASS;
  ellipsis.textContent = ELLIPSIS;
  probe.append(ellipsis);
  for (const digits of PROBED_DIGITS) {
    const marker = document.createElement("button");
    marker.className = MARKER_CLASS;
    marker.textContent = `+${"0".repeat(digits)}`;
    probe.append(marker);
  }
  return probe;
}

function readMarkerProbe(probe: HTMLElement): MarkerWidths {
  const [ellipsis, ...byDigits] = Array.from(
    probe.children,
    (elem) =>
      elem.getBoundingClientRect().width + Number.parseFloat(getComputedStyle(elem).marginRight)
  );
  return { ellipsis, byDigits };
}
