// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * Draws the board: one table row per worktree. Repository text (paths, branch
 * names, reasons) reaches the page as `textContent` and `title` only.
 */

import {
  BOARD_FILES_SHOWN,
  type BoardDataMessage,
  type BoardLabels,
  type BoardOverlap,
  type BoardRow
} from "@/boardTabTypes";
import { type OcticonName, octicon } from "@/octicons";

import { entryDate } from "../reflogTab/rowModel";
import { worktreeFolderName } from "../utils/git";
import {
  type BoardViewState,
  branchText,
  changesText,
  failureText,
  fill,
  operationText,
  overlapText,
  shortRef,
  upstreamText
} from "./model";

export const FILES_SHOWN = BOARD_FILES_SHOWN;

export type BoardViewCallbacks = { onRefresh: () => void };

function element<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  className: string,
  text?: string
): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

/** The only markup set as HTML: our own icons. */
function icon(name: OcticonName): HTMLElement {
  const node = element("span", "board-icon");
  node.innerHTML = octicon(name);
  node.setAttribute("aria-hidden", "true");
  return node;
}

function muted(text: string): HTMLElement {
  return element("span", "board-muted", text);
}

function badge(kind: string, text: string): HTMLElement {
  return element("span", `board-badge ${kind}`, text);
}

function nameCell(row: BoardRow, labels: BoardLabels): Node[] {
  const title = element("div", "board-name");
  // The icon stays beside the first line of a long folder name.
  const name = element("span", "board-folder");
  name.append(icon("file-directory"), element("span", "", worktreeFolderName(row.path)));
  title.append(name);
  if (row.isMain) title.append(badge("main", labels.badgeMain));
  if (row.isCurrent) title.append(badge("current", labels.badgeCurrent));
  if (row.bare) title.append(badge("bare", labels.badgeBare));
  if (row.locked !== null) {
    const text = row.locked === "" ? labels.lockedNoReason : fill(labels.locked, row.locked);
    title.append(badge("locked", text));
  }
  const path = element("div", "board-path board-muted", row.path);
  path.title = row.path;
  return [title, path];
}

function branchCell(row: BoardRow, state: BoardDataMessage): Node[] {
  const branch = element("div", "board-branch");
  branch.append(
    icon(row.branch === null ? "git-commit" : "git-branch"),
    element("span", "", branchText(row, state.labels, state.display.shortHashLength))
  );
  return [branch];
}

function changesCell(row: BoardRow, labels: BoardLabels): Node[] {
  const count = row.details?.changes ?? 0;
  return [element("span", count === 0 ? "board-muted" : "board-dirty", changesText(count, labels))];
}

function upstreamCell(row: BoardRow, labels: BoardLabels): Node[] {
  const upstream = row.details?.upstream ?? null;
  const text = element("div", upstream === null ? "board-muted" : "");
  text.textContent = upstreamText(upstream, labels);
  if (upstream === null || upstream.oid === null) return [text];
  return [text, muted(shortRef(upstream.ref))];
}

function activityCell(row: BoardRow, state: BoardDataMessage, now: Date): Node[] {
  const time = row.details?.lastActivity;
  if (time === undefined || time === null) return [muted("—")];
  const date = entryDate({ time }, state.display, now, state.locale);
  const node = element("span", "", date.value);
  node.title = date.title;
  return [node];
}

function operationCell(row: BoardRow, labels: BoardLabels): Node[] {
  const operation = row.details?.operation ?? null;
  if (operation === null) return [muted("—")];
  const node = element("span", "board-operation", operationText(operation, labels));
  if (operation.branch !== undefined) node.title = operation.branch;
  return [node];
}

function overlapEntry(
  row: BoardRow,
  overlap: BoardOverlap,
  labels: BoardLabels,
  open: Set<string>
): HTMLElement {
  const key = `${row.path}\n${overlap.path}`;
  const details = element("details", "board-overlap");
  details.open = open.has(key);
  details.addEventListener("toggle", () => {
    if (details.open) open.add(key);
    else open.delete(key);
  });
  const summary = element("summary", overlap.likely === 0 ? "" : "board-likely");
  summary.textContent = overlapText(overlap, worktreeFolderName(overlap.path), labels);
  summary.title = overlap.path;
  summary.dataset.key = key;
  const files = element("ul", "board-files");
  for (const file of overlap.files.slice(0, FILES_SHOWN)) {
    const item = element("li", "", file.path);
    if (file.lines === "likely overlap") item.append(" ", badge("likely", labels.likelyFile));
    files.append(item);
  }
  const left = overlap.shared - Math.min(overlap.files.length, FILES_SHOWN);
  if (left > 0) files.append(element("li", "board-muted", fill(labels.moreFiles, left)));
  details.append(summary, files);
  return details;
}

function overlapsCell(row: BoardRow, state: BoardDataMessage, open: Set<string>): Node[] {
  const { labels } = state;
  if (row.overlapFailure !== undefined) {
    return [element("span", "board-failure", failureText(row.overlapFailure, labels))];
  }
  if (row.overlaps === undefined) return [muted(state.loading ? labels.checking : "—")];
  const nodes: Node[] = row.overlaps.with.map((one) => overlapEntry(row, one, labels, open));
  if (nodes.length === 0) nodes.push(muted(labels.noOverlap));
  if (row.overlaps.notCompared > 0) {
    const text = fill(labels.notCompared, row.overlaps.notCompared);
    nodes.push(element("div", "board-muted", text));
  }
  return nodes;
}

function cell(label: string, className: string, content: readonly Node[]): HTMLElement {
  const node = element("td", className);
  // Shown beside the value when the tab is narrow and the header row is gone.
  node.dataset.label = label;
  const value = element("div", "board-value");
  value.append(...content);
  node.append(value);
  return node;
}

/** A row that was not read says why, across the columns it has nothing for. */
function reasonCell(row: BoardRow, state: BoardDataMessage): HTMLElement {
  const { labels } = state;
  // A bare entry is never read, and its branch cell already says what it is.
  let text = state.loading && !row.bare ? labels.checking : "";
  let className = "board-muted";
  if (row.failure !== undefined) {
    text = failureText(row.failure, labels);
    className = "board-failure";
  } else if (row.missing) {
    text = labels.missing;
    className = "board-failure";
  }
  const node = element("td", `board-reason ${className}`, text);
  node.colSpan = 5;
  return node;
}

function tableRow(
  row: BoardRow,
  state: BoardDataMessage,
  now: Date,
  open: Set<string>
): HTMLElement {
  const { labels } = state;
  const tr = element("tr", "board-row");
  tr.append(
    cell(labels.columnWorktree, "board-worktree", nameCell(row, labels)),
    cell(labels.columnBranch, "", branchCell(row, state))
  );
  if (row.details === undefined) {
    tr.append(reasonCell(row, state));
    return tr;
  }
  tr.append(
    cell(labels.columnChanges, "", changesCell(row, labels)),
    cell(labels.columnUpstream, "", upstreamCell(row, labels)),
    cell(labels.columnActivity, "", activityCell(row, state, now)),
    cell(labels.columnOperation, "", operationCell(row, labels)),
    cell(labels.columnOverlaps, "board-overlaps", overlapsCell(row, state, open))
  );
  return tr;
}

function table(state: BoardDataMessage, now: Date, open: Set<string>): HTMLElement {
  const { labels } = state;
  const node = element("table", "board-table");
  const head = document.createElement("thead");
  const headRow = document.createElement("tr");
  for (const name of [
    labels.columnWorktree,
    labels.columnBranch,
    labels.columnChanges,
    labels.columnUpstream,
    labels.columnActivity,
    labels.columnOperation,
    labels.columnOverlaps
  ]) {
    const th = element("th", "", name);
    th.scope = "col";
    headRow.append(th);
  }
  head.append(headRow);
  const body = document.createElement("tbody");
  body.append(...state.rows.map((row) => tableRow(row, state, now, open)));
  node.append(head, body);
  return node;
}

function content(state: BoardDataMessage, open: Set<string>): Node[] {
  const { labels, rows } = state;
  const nodes: Node[] = [];
  if (state.failure !== null) {
    const text = `${labels.failed} ${failureText(state.failure, labels)}`;
    const block = element("p", "board-message board-failure", text);
    block.setAttribute("role", "alert");
    nodes.push(block);
  }
  if (rows.length > 0) nodes.push(table(state, new Date(), open));
  else if (state.loading) nodes.push(element("p", "board-message board-muted", labels.loading));
  else if (state.failure === null) nodes.push(element("p", "board-message", labels.empty));
  if (rows.length > 0 && state.total > rows.length) {
    const text = fill(labels.rowsShown, rows.length, state.total);
    nodes.push(element("p", "board-message board-muted", text));
  }
  return nodes;
}

export function createBoardView(root: HTMLElement, callbacks: BoardViewCallbacks) {
  root.classList.add("ggl-board");
  const bar = element("header", "board-header");
  const title = element("span", "board-title");
  const status = element("span", "board-status board-muted");
  status.setAttribute("role", "status");
  const refresh = element("button", "board-refresh");
  refresh.type = "button";
  // Not `disabled`, which would take the focus away from a keyboard user.
  refresh.addEventListener("click", () => {
    if (refresh.getAttribute("aria-disabled") !== "true") callbacks.onRefresh();
  });
  bar.append(title, status, refresh);
  // Kept between drawings, so the scroll position is too.
  const main = element("main", "board-main");
  const open = new Set<string>();
  return {
    render(state: BoardViewState): void {
      if (state === null) {
        root.replaceChildren();
        return;
      }
      const { labels } = state;
      title.textContent = fill(labels.title, worktreeFolderName(state.repo));
      title.title = state.repo;
      // Only a change is written, so a screen reader hears it once.
      const progress = state.loading ? labels.loading : "";
      if (status.textContent !== progress) status.textContent = progress;
      refresh.textContent = labels.refresh;
      refresh.setAttribute("aria-disabled", String(state.loading));
      refresh.setAttribute("aria-busy", String(state.loading));
      const focused = document.activeElement;
      const key = focused instanceof HTMLElement ? focused.dataset.key : undefined;
      main.replaceChildren(...content(state, open));
      if (bar.parentElement !== root) root.replaceChildren(bar, main);
      if (key !== undefined) {
        const summaries = [...main.querySelectorAll<HTMLElement>("summary")];
        const again = summaries.find((summary) => summary.dataset.key === key);
        // Without this, each update scrolls back to the opened overlap.
        again?.focus({ preventScroll: true });
      }
    }
  };
}
