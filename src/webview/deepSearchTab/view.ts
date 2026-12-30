// SPDX-License-Identifier: AGPL-3.0-or-later

import type {
  DeepSearchLabels,
  DeepSearchQuery,
  DeepSearchStateMessage
} from "@/deepSearchTabTypes";
import type { ReflogActionResultMessage } from "@/reflogTabTypes";
import { type CommitMenuCallbacks, createCommitMenu } from "@/webview/commitMenu";

import { button, el, resultsBlocks } from "./resultsView";

export type DeepSearchViewCallbacks = CommitMenuCallbacks & {
  onSearch: (query: DeepSearchQuery) => void;
  onCancel: () => void;
  onLoadMore: () => void;
};

/** A checkbox of the bar, drawn as the Reflog tab's "Only in the reflog". */
function toggle(id: string, text: string, onChange: () => void) {
  const label = el("label", "reflog-only-toggle");
  const box = el("input", "reflog-only-checkbox");
  box.id = id;
  box.type = "checkbox";
  box.addEventListener("change", onChange);
  label.append(box, text);
  return { label, box };
}

/**
 * The top bar. It is built once and outlives every message, so an answer that
 * lands never touches what is being typed.
 */
function createBar(labels: DeepSearchLabels, onSearch: (query: DeepSearchQuery) => void) {
  const bar = el("div", "reflog-controls");
  const text = el("input", "reflog-control reflog-search");
  text.id = "deepSearchText";
  text.type = "search";
  text.placeholder = labels.searchPlaceholder;
  text.setAttribute("aria-label", labels.searchPlaceholder);

  // What the include box goes back to when "only unreachable" lets go of it.
  let includeWanted = false;
  const drawInclude = () => {
    include.box.checked = includeWanted || only.box.checked;
    include.box.disabled = only.box.checked;
  };
  const search = () =>
    onSearch({
      text: text.value.trim(),
      includeUnreachable: include.box.checked,
      onlyUnreachable: only.box.checked
    });
  const include = toggle("deepSearchInclude", labels.includeUnreachable, () => {
    includeWanted = include.box.checked;
    search();
  });
  const only = toggle("deepSearchOnly", labels.onlyUnreachable, () => {
    drawInclude();
    search();
  });
  // A search reads the whole history, so it runs on demand, not per keystroke.
  text.addEventListener("keydown", (event) => {
    if (event.key === "Enter" && !event.isComposing) search();
  });
  const count = el("span", "reflog-badge deep-search-count");
  bar.append(
    text,
    button("deepSearchRun", "deep-search-button", labels.search, search),
    include.label,
    only.label,
    count
  );

  return {
    bar,
    focus: () => text.focus(),
    /** Takes over a search opened from the graph. */
    setQuery(query: DeepSearchQuery): void {
      text.value = query.text;
      only.box.checked = query.onlyUnreachable;
      includeWanted = query.includeUnreachable;
      drawInclude();
    },
    setCount({ result, locale }: DeepSearchStateMessage): void {
      const shown = result.commits.length;
      count.hidden = shown === 0;
      count.textContent = `${shown.toLocaleString(locale)}${result.hasMore ? "+" : ""}`;
    }
  };
}

/**
 * Draws the tab: the bar, and under it a results region that every state
 * replaces whole. The state is the host's; the view keeps none of it.
 */
export function createDeepSearchView(root: HTMLElement, callbacks: DeepSearchViewCallbacks) {
  root.classList.add("ggl-reflog", "ggl-deep-search");
  const menu = createCommitMenu(root, callbacks);
  const results = el("div", "deep-search-results");
  let bar: ReturnType<typeof createBar> | null = null;
  let shown: DeepSearchStateMessage | null = null;

  return {
    showActionResult(result: ReflogActionResultMessage): void {
      menu.showActionResult(result, shown?.labels ?? null);
    },
    render(state: DeepSearchStateMessage, now: Date = new Date()): void {
      if (bar === null) {
        bar = createBar(state.labels, callbacks.onSearch);
        root.replaceChildren(bar.bar, results, ...menu.overlays);
      }
      if (state.openId !== shown?.openId) {
        // An open menu or dialog is about a commit of the search before, and
        // maybe of another repository.
        menu.hideContextMenu();
        menu.hideDialog();
        bar.setQuery(state.query);
        bar.focus();
      }
      shown = state;
      bar.setCount(state);

      const scrollTop = results.querySelector(".reflog-scroll")?.scrollTop ?? 0;
      const focused = results.contains(document.activeElement);
      results.replaceChildren(
        ...resultsBlocks(state, now, {
          onLoadMore: callbacks.onLoadMore,
          onCancel: callbacks.onCancel,
          onContextMenu: (event, target, row) => menu.openMenu(event, target, state.labels, row)
        })
      );
      const scroll = results.querySelector(".reflog-scroll");
      if (scroll !== null) scroll.scrollTop = scrollTop;
      // The button that had the focus is gone; keep the keyboard in the tab.
      if (focused) {
        const next =
          results.querySelector<HTMLElement>("#deepSearchCancel") ??
          results.querySelector<HTMLElement>("#deepSearchLoadMore");
        if (next === null) bar.focus();
        else next.focus();
      }
    }
  };
}
