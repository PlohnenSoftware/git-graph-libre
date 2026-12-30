// SPDX-License-Identifier: AGPL-3.0-or-later

import { abbrevCommit } from "@/backend/utils/string";
import type {
  DeepSearchCommit,
  DeepSearchLabels,
  DeepSearchStateMessage
} from "@/deepSearchTabTypes";
import type { GraphRevealSetting } from "@/types";
import type { CommitMenuTarget } from "@/webview/commitMenu";
import { entryDate } from "@/webview/reflogTab/rowModel";
import { svgIcons } from "@/webview/utils/icons";

export type ResultsCallbacks = {
  onLoadMore: () => void;
  onCancel: () => void;
  /** Opens the commit menu for a row. */
  onContextMenu: (event: MouseEvent, target: CommitMenuTarget, row: HTMLElement) => void;
};

export function el<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  className: string,
  text?: string
): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

export function button(
  id: string,
  className: string,
  text: string,
  onClick: () => void
): HTMLButtonElement {
  const node = el("button", className, text);
  node.id = id;
  node.type = "button";
  node.addEventListener("click", onClick);
  return node;
}

/** One line between the bar and the list; a role announces it. */
function note(text: string, role: "status" | "alert" | null, className = ""): HTMLElement {
  const line = el("p", `deep-search-note ${className}`.trimEnd(), text);
  if (role !== null) line.setAttribute("role", role);
  return line;
}

/** The graph's own icon for each kind of ref. */
const REF_ICONS = {
  head: svgIcons.branch,
  remote: svgIcons.branch,
  tag: svgIcons.tag,
  other: svgIcons.bookmark
};

function refBadge({ name, type }: DeepSearchCommit["refs"][number]): HTMLElement {
  const badge = el("span", `gitRef ${type}`);
  badge.innerHTML = REF_ICONS[type];
  // As in the graph: such a ref drops its `refs/`, and the tooltip keeps it.
  badge.title = type === "other" ? `refs/${name}` : name;
  badge.append(name);
  return badge;
}

type HiddenKind = "reflog" | "otherRefs" | "unreachable";

/** Why a normal graph hides the commit, or null when it shows it. */
function hiddenKind(commit: DeepSearchCommit): HiddenKind | null {
  if (commit.unreachable) return commit.inReflog === true ? "reflog" : "unreachable";
  return commit.heldByOtherRefs === true ? "otherRefs" : null;
}

function stateCell(commit: DeepSearchCommit, labels: DeepSearchLabels): HTMLElement {
  const cell = el("td", "reflog-cell deep-search-state");
  const kind = hiddenKind(commit);
  if (kind === "reflog") cell.append(el("span", "reflog-badge", labels.onlyInReflog));
  if (kind === "otherRefs") cell.append(el("span", "reflog-badge", labels.otherRefs));
  if (kind === "unreachable") {
    cell.append(el("span", "reflog-badge deep-search-badge-lost", labels.unreachable));
  }
  return cell;
}

/** The narrowest setting that draws a hidden commit, or null when the graph already draws it. */
function neededSetting(
  commit: DeepSearchCommit,
  display: DeepSearchStateMessage["display"]
): GraphRevealSetting | null {
  const kind = hiddenKind(commit);
  if (kind === null || display.includeUnreachableCommits) return null;
  if (kind === "reflog") return display.includeReflog ? null : "includeReflog";
  if (kind === "otherRefs") return display.includeOtherRefs ? null : "includeOtherRefs";
  return "includeUnreachableCommits";
}

/** What the commit menu acts on, and the setting the graph needs before it draws the commit. */
function menuTarget(
  commit: DeepSearchCommit,
  { display }: DeepSearchStateMessage,
  labels: DeepSearchLabels
): CommitMenuTarget {
  const setting = neededSetting(commit, display);
  const settingNames: Record<GraphRevealSetting, string> = {
    includeReflog: labels.settingReflog,
    includeOtherRefs: labels.settingOtherRefs,
    includeUnreachableCommits: labels.settingAllHidden
  };
  return {
    hash: commit.hash,
    shortHashLength: display.shortHashLength,
    worktreePath: null,
    missing: false,
    hidden:
      setting === null
        ? null
        : {
            setting,
            confirm: labels.showInGraphConfirm,
            note: labels.showInGraphNote.replace("{0}", () => settingNames[setting]),
            submit: labels.showInGraphSubmit
          }
  };
}

function resultRow(
  commit: DeepSearchCommit,
  state: DeepSearchStateMessage,
  now: Date,
  callbacks: ResultsCallbacks
): HTMLTableRowElement {
  const { labels, display } = state;
  const highlight = hiddenKind(commit) === null ? "" : " deep-search-unreachable";
  const tr = el("tr", `reflog-row${highlight}`);
  tr.dataset.hash = commit.hash;

  const hashCell = el("td", "reflog-cell");
  const code = el("code", "reflog-hash", abbrevCommit(commit.hash, display.shortHashLength));
  code.title = commit.hash;
  hashCell.append(code);

  const date = entryDate({ time: commit.date }, display, now, state.locale);
  const dateCell = el("td", "reflog-cell reflog-time", date.value);
  dateCell.title = date.title;

  const subjectCell = el("td", "reflog-cell deep-search-subject");
  subjectCell.append(...commit.refs.map(refBadge), commit.message === "" ? "—" : commit.message);
  subjectCell.title = commit.message;

  const authorCell = el("td", "reflog-cell deep-search-author", commit.author);
  authorCell.title = `${commit.author} <${commit.email}>`;

  tr.append(hashCell, dateCell, subjectCell, authorCell, stateCell(commit, labels));
  tr.addEventListener("contextmenu", (event) =>
    callbacks.onContextMenu(event, menuTarget(commit, state, labels), tr)
  );
  return tr;
}

function resultsTable(
  state: DeepSearchStateMessage,
  now: Date,
  callbacks: ResultsCallbacks
): HTMLElement {
  const { labels } = state;
  const scroll = el("div", "reflog-scroll");
  const table = el("table", "reflog-table");
  const head = document.createElement("thead");
  const headRow = document.createElement("tr");
  headRow.append(
    el("th", "reflog-head-cell", labels.columnCommit),
    el("th", "reflog-head-cell", labels.columnDate),
    el("th", "reflog-head-cell", labels.columnMessage),
    el("th", "reflog-head-cell deep-search-author", labels.columnAuthor),
    el("th", "reflog-head-cell", labels.columnState)
  );
  head.append(headRow);
  const body = document.createElement("tbody");
  body.append(...state.result.commits.map((commit) => resultRow(commit, state, now, callbacks)));
  table.append(head, body);
  scroll.append(table);
  return scroll;
}

/** The graph's filters that narrow this search, which the tab itself has no control for. */
function filtersNote({ filters, labels }: DeepSearchStateMessage): HTMLElement[] {
  const active = [
    [labels.branches, filters.branches],
    [labels.authors, filters.authors],
    [labels.tags, filters.tags]
  ].flatMap(([label, names]) => (Array.isArray(names) ? [`${label}: ${names.join(", ")}`] : []));
  if (active.length === 0) return [];
  return [
    note(
      labels.graphFilters.replace("{0}", () => active.join("; ")),
      null
    )
  ];
}

function progress(labels: DeepSearchLabels, callbacks: ResultsCallbacks): HTMLElement {
  const line = el("div", "deep-search-progress");
  const spinner = el("span", "deep-search-spinner");
  spinner.setAttribute("aria-hidden", "true");
  const text = el("span", "", labels.searching);
  text.setAttribute("role", "status");
  line.append(
    spinner,
    text,
    button("deepSearchCancel", "deep-search-button", labels.cancel, callbacks.onCancel)
  );
  return line;
}

/** What the search did not see, so that a short list never passes for a full one. */
function gapNotes({ result, status, labels, locale }: DeepSearchStateMessage): HTMLElement[] {
  const notes: HTMLElement[] = [];
  if (status === "canceled") notes.push(note(labels.canceled, "status"));
  if (result.error !== null) {
    const text = labels.error.replace("{0}", () => result.error ?? "");
    notes.push(note(text, "alert", "deep-search-note-error"));
  }
  if (result.timedOut) notes.push(note(labels.timedOut, "alert", "deep-search-note-error"));
  if (result.cappedAt !== null) {
    const count = result.cappedAt.toLocaleString(locale);
    notes.push(
      note(
        labels.cappedAt.replace("{0}", () => count),
        "status"
      )
    );
  }
  return notes;
}

/** Why the list is empty, or nothing when a note above already says it. */
function emptyMessage({ status, result, query, labels }: DeepSearchStateMessage): HTMLElement[] {
  const say = (text: string) => {
    const message = el("p", "reflog-message reflog-empty", text);
    message.setAttribute("role", "status");
    return [message];
  };
  if (status === "idle") return say(labels.prompt.replace("{0}", () => labels.onlyHidden));
  if (status !== "done" || result.error !== null || result.timedOut) return [];
  return say(
    query.text === "" ? labels.noHidden : labels.noResults.replace("{0}", () => query.text)
  );
}

/** Everything under the bar, for one state. */
export function resultsBlocks(
  state: DeepSearchStateMessage,
  now: Date,
  callbacks: ResultsCallbacks
): HTMLElement[] {
  const { labels, result, status } = state;
  const blocks = filtersNote(state);
  if (status === "searching" || status === "loadingMore") {
    blocks.push(progress(labels, callbacks));
  }
  blocks.push(...gapNotes(state));
  if (result.commits.length === 0) return [...blocks, ...emptyMessage(state)];
  if (result.commits.some((commit) => hiddenKind(commit) !== null)) {
    blocks.push(note(labels.hiddenNote, null, "deep-search-note-unreachable"));
  }
  blocks.push(resultsTable(state, now, callbacks));
  if (result.hasMore) {
    const more = button(
      "deepSearchLoadMore",
      "reflog-load-more",
      labels.loadMore,
      callbacks.onLoadMore
    );
    more.disabled = status !== "done";
    blocks.push(more);
  }
  return blocks;
}
