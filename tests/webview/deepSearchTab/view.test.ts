// SPDX-License-Identifier: AGPL-3.0-or-later

import { afterEach, describe, expect, it, vi } from "vitest";

import { emptyDeepSearchResult, normalizeDeepSearchFilters } from "@/deepSearchTabTypes";
import { createDeepSearchView } from "@/webview/deepSearchTab/view";

import { commit, lostCommit, query, result, stateMessage } from "./fixtures";

function start() {
  document.body.innerHTML = '<div id="deepSearchTab"></div>';
  const root = document.getElementById("deepSearchTab") as HTMLElement;
  const callbacks = {
    onSearch: vi.fn(),
    onCancel: vi.fn(),
    onLoadMore: vi.fn(),
    onAction: vi.fn(),
    onCopyHash: vi.fn(),
    onShowInGraph: vi.fn()
  };
  const view = createDeepSearchView(root, callbacks);
  const get = <T extends HTMLElement>(id: string) => {
    const found = root.querySelector<T>(`#${id}`);
    if (found === null) throw new Error(`#${id} is not drawn`);
    return found;
  };
  return {
    root,
    view,
    callbacks,
    get,
    text: () => get<HTMLInputElement>("deepSearchText"),
    include: () => get<HTMLInputElement>("deepSearchInclude"),
    only: () => get<HTMLInputElement>("deepSearchOnly"),
    rows: () => [...root.querySelectorAll<HTMLElement>("tbody tr")],
    notes: () => [...root.querySelectorAll(".deep-search-note")].map((line) => line.textContent),
    message: () => root.querySelector(".reflog-message")?.textContent ?? null
  };
}

const idle = (overrides = {}) =>
  stateMessage({
    status: "idle",
    query: query({ text: "" }),
    result: emptyDeepSearchResult(),
    ...overrides
  });

function openMenu(row: HTMLElement) {
  row.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, clientX: 40, clientY: 60 }));
}

function chooseMenuItem(root: HTMLElement, action: string) {
  root.querySelector<HTMLElement>(`#contextMenu [data-action="${action}"]`)?.click();
}

afterEach(() => {
  document.body.replaceChildren();
});

describe("the Deep Search top bar", () => {
  it("starts from the search the graph opened it with, the caret in the text", () => {
    const { view, text, include, only } = start();
    view.render(stateMessage({ query: query({ text: "typo", includeUnreachable: true }) }));

    expect(text().value).toBe("typo");
    expect(document.activeElement).toBe(text());
    expect([include().checked, include().disabled]).toEqual([true, false]);
    expect(only().checked).toBe(false);
  });

  it("searches on Enter, on the button and on a checkbox, never on a keystroke", () => {
    const { view, callbacks, text, include, get } = start();
    view.render(idle());
    text().value = " typo ";
    text().dispatchEvent(new Event("input", { bubbles: true }));
    text().dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", isComposing: true }));
    expect(callbacks.onSearch).not.toHaveBeenCalled();

    const asked = { text: "typo", includeUnreachable: true, onlyUnreachable: false };
    text().dispatchEvent(new KeyboardEvent("keydown", { key: "Enter" }));
    get("deepSearchRun").click();
    expect(callbacks.onSearch.mock.calls).toEqual([[asked], [asked]]);

    include().click();
    expect(callbacks.onSearch).toHaveBeenLastCalledWith({ ...asked, includeUnreachable: false });
  });

  it("holds the include box ticked while only unreachable commits are asked for", () => {
    const { view, callbacks, include, only } = start();
    view.render(idle({ query: query({ text: "", includeUnreachable: false }) }));

    only().click();
    expect([include().checked, include().disabled]).toEqual([true, true]);
    expect(callbacks.onSearch).toHaveBeenLastCalledWith({
      text: "",
      includeUnreachable: true,
      onlyUnreachable: true
    });
    // Letting go gives back what was picked before.
    only().click();
    expect([include().checked, include().disabled]).toEqual([false, false]);
  });

  it("keeps what is being typed when an answer lands, until the graph opens a new search", () => {
    const { view, text } = start();
    view.render(stateMessage({ status: "searching", result: emptyDeepSearchResult() }));
    text().value = "half typ";
    view.render(stateMessage());
    expect(text().value).toBe("half typ");

    view.render(stateMessage({ openId: 2, query: query({ text: "new" }) }));
    expect(text().value).toBe("new");
  });

  it("counts the commits shown, and says when there are more", () => {
    const { root, view } = start();
    const count = () => root.querySelector<HTMLElement>(".deep-search-count");
    view.render(idle());
    expect(count()?.hidden).toBe(true);
    view.render(stateMessage({ result: result({ commits: [commit(), lostCommit()] }) }));
    expect([count()?.hidden, count()?.textContent]).toEqual([false, "2"]);
    view.render(stateMessage({ result: result({ hasMore: true }) }));
    expect(count()?.textContent).toBe("1+");
  });
});

describe("the Deep Search results", () => {
  it("draws a commit's hash, date, message, author and refs", () => {
    const { view, rows } = start();
    const refs = [
      { hash: "a".repeat(40), name: "main", type: "head" as const },
      { hash: "a".repeat(40), name: "v1<b>", type: "tag" as const },
      { hash: "a".repeat(40), name: "original/refs/heads/x", type: "other" as const }
    ];
    view.render(stateMessage({ result: result({ commits: [commit({ refs })] }) }));

    const cells = [...rows()[0].querySelectorAll<HTMLElement>("td")];
    expect(cells[0].textContent).toBe("aaaaaaaa");
    expect(cells[0].querySelector("code")?.title).toBe("a".repeat(40));
    expect(cells[1].textContent).toMatch(/^1[45] Nov 2023 \d\d:\d\d$/);
    expect(cells[2].textContent).toBe("mainv1<b>original/refs/heads/xfix typo");
    expect(cells[3].textContent).toBe("Tess");
    expect(cells[3].title).toBe("Tess <tess@example.com>");
    expect(cells[4].textContent).toBe("");

    const badges = [...cells[2].querySelectorAll<HTMLElement>(".gitRef")];
    expect(badges.map((badge) => badge.className)).toEqual([
      "gitRef head",
      "gitRef tag",
      "gitRef other"
    ]);
    expect(badges.map((badge) => badge.title)).toEqual([
      "main",
      "v1<b>",
      "refs/original/refs/heads/x"
    ]);
    expect(badges.every((badge) => badge.querySelector("svg") !== null)).toBe(true);
  });

  it("highlights unreachable commits, says what holds them, and explains the highlight", () => {
    const { view, rows, notes } = start();
    view.render(
      stateMessage({
        result: result({
          commits: [
            commit(),
            lostCommit({ inReflog: true }),
            lostCommit({ inReflog: false, message: "" }),
            lostCommit({ inReflog: null })
          ]
        })
      })
    );
    expect(rows().map((row) => row.classList.contains("deep-search-unreachable"))).toEqual([
      false,
      true,
      true,
      true
    ]);
    expect(rows().map((row) => row.querySelector(".reflog-badge")?.textContent)).toEqual([
      undefined,
      "Only in the reflog",
      "Unreachable",
      "Unreachable"
    ]);
    expect(rows()[2].querySelector(".deep-search-subject")?.textContent).toBe("—");
    expect(notes()).toEqual(["A normal graph does not show the highlighted commits."]);

    view.render(stateMessage());
    expect(notes()).toEqual([]);
  });

  it("asks for a text first, and names what was not found after a search", () => {
    const { view, message } = start();
    view.render(idle());
    expect(message()).toBe('Enter a text. To list every hidden commit, select "Only hidden".');
    const empty = emptyDeepSearchResult();
    view.render(stateMessage({ result: empty, query: query({ text: "a $& b" }) }));
    expect(message()).toBe("No commits found for a $& b.");
    view.render(stateMessage({ result: empty, query: query({ text: "", onlyUnreachable: true }) }));
    expect(message()).toBe("No hidden commits found.");
  });

  it("shows progress with a way to cancel, then that it was canceled", () => {
    const { root, view, callbacks, get, message, notes } = start();
    view.render(stateMessage({ status: "searching", result: emptyDeepSearchResult() }));
    expect(root.querySelector(".deep-search-progress [role=status]")?.textContent).toBe(
      "Searching history"
    );
    expect(message()).toBeNull();
    get("deepSearchCancel").focus();
    get("deepSearchCancel").click();
    expect(callbacks.onCancel).toHaveBeenCalledOnce();

    view.render(stateMessage({ status: "canceled", result: emptyDeepSearchResult() }));
    expect(root.querySelector(".deep-search-progress")).toBeNull();
    expect(notes()).toEqual(["Search canceled."]);
    expect(message()).toBeNull();
    // The focused button went away with the search.
    expect(document.activeElement).toBe(get("deepSearchText"));
  });

  it("says what a search missed, with the commits it did find", () => {
    const { root, view, notes, rows, message } = start();
    view.render(
      stateMessage({ result: result({ cappedAt: 1200, timedOut: true, error: "fsck $& failed" }) })
    );
    expect(notes()).toEqual([
      "Unable to search the history: fsck $& failed",
      "The scan took too long.",
      "The search stopped after 1,200 matches."
    ]);
    expect(root.querySelectorAll("[role=alert]")).toHaveLength(2);
    expect(rows()).toHaveLength(1);

    // An empty list after a failure is not "nothing found".
    view.render(stateMessage({ result: emptyDeepSearchResult("no repository") }));
    expect(message()).toBeNull();
  });

  it("names the graph's filters that narrow the search", () => {
    const { view, notes } = start();
    view.render(
      stateMessage({
        filters: normalizeDeepSearchFilters({ branches: ["main", "dev"], authors: ["Tess"] })
      })
    );
    expect(notes()).toEqual(["Filters taken from the graph: Branches: main, dev; Authors: Tess"]);
  });

  it("asks for the next page and keeps the place in the list", () => {
    const { root, view, callbacks, get } = start();
    view.render(stateMessage({ result: result({ hasMore: true }) }));
    const scroll = () => root.querySelector<HTMLElement>(".reflog-scroll") as HTMLElement;
    scroll().scrollTop = 120;
    const more = get<HTMLButtonElement>("deepSearchLoadMore");
    more.focus();
    more.click();
    expect(callbacks.onLoadMore).toHaveBeenCalledOnce();

    view.render(stateMessage({ status: "loadingMore", result: result({ hasMore: true }) }));
    expect(get<HTMLButtonElement>("deepSearchLoadMore").disabled).toBe(true);
    expect(document.activeElement).toBe(get("deepSearchCancel"));
    expect(scroll().scrollTop).toBe(120);

    view.render(stateMessage({ result: result({ commits: [commit(), lostCommit()] }) }));
    expect(root.querySelector("#deepSearchLoadMore")).toBeNull();
    expect(scroll().scrollTop).toBe(120);
  });
});

describe("the Deep Search commit menu", () => {
  it("offers what a Reflog tab entry offers", () => {
    const { root, view, rows, callbacks } = start();
    view.render(stateMessage());
    openMenu(rows()[0]);
    const actions = [...root.querySelectorAll<HTMLElement>("#contextMenu [data-action]")].map(
      (item) => item.dataset.action
    );
    expect(actions).toEqual([
      "createBranch",
      "createTag",
      "checkoutDetached",
      "copyHash",
      "showInGraph",
      "resetBranch"
    ]);
    chooseMenuItem(root, "copyHash");
    expect(callbacks.onCopyHash).toHaveBeenCalledWith("a".repeat(40));
  });

  it("asks before turning on the setting an unreachable commit needs in the graph", () => {
    const { root, view, rows, callbacks } = start();
    view.render(stateMessage({ result: result({ commits: [lostCommit()] }) }));
    openMenu(rows()[0]);
    chooseMenuItem(root, "showInGraph");
    expect(callbacks.onShowInGraph).not.toHaveBeenCalled();
    expect(root.querySelector("#dialog")?.textContent).toContain(
      "Commit bbbbbbbb is hidden, so it is not shown in the graph."
    );
    root.querySelector<HTMLElement>("#dialogAction")?.click();
    expect(callbacks.onShowInGraph).toHaveBeenCalledWith(
      "b".repeat(40),
      "includeUnreachableCommits"
    );
  });

  it("marks a commit only other refs hold as hidden, and says which kind it is", () => {
    const { view, rows } = start();
    const held = commit({ hash: "c".repeat(40), heldByOtherRefs: true });
    view.render(stateMessage({ result: result({ commits: [commit(), held] }) }));
    expect(rows().map((row) => row.classList.contains("deep-search-unreachable"))).toEqual([
      false,
      true
    ]);
    expect(rows()[1].querySelector(".reflog-badge")?.textContent).toBe("Other refs");
  });

  it.each([
    ["a reflog commit", lostCommit({ inReflog: true }), "includeReflog", "Show reflog commits"],
    [
      "a commit only other refs hold",
      commit({ heldByOtherRefs: true }),
      "includeOtherRefs",
      "Show commits held only by other refs"
    ],
    [
      "an unreachable commit",
      lostCommit({ inReflog: false }),
      "includeUnreachableCommits",
      "Show all hidden commits"
    ]
  ] as const)("turns on the narrowest setting that shows %s", (_kind, shown, setting, name) => {
    const { root, view, rows, callbacks } = start();
    view.render(stateMessage({ result: result({ commits: [shown] }) }));
    openMenu(rows()[0]);
    chooseMenuItem(root, "showInGraph");
    expect(root.querySelector("#dialog")?.textContent).toContain(`Turn on "${name}".`);
    root.querySelector<HTMLElement>("#dialogAction")?.click();
    expect(callbacks.onShowInGraph).toHaveBeenCalledWith(shown.hash, setting);
  });

  it("goes straight to a commit the graph already draws", () => {
    const { root, view, rows, callbacks } = start();
    const { display } = stateMessage();
    const shows = (settings: Partial<typeof display>, inReflog: boolean) => {
      callbacks.onShowInGraph.mockClear();
      view.render(
        stateMessage({
          display: { ...display, ...settings },
          result: result({ commits: [lostCommit({ inReflog })] })
        })
      );
      openMenu(rows()[0]);
      chooseMenuItem(root, "showInGraph");
      return callbacks.onShowInGraph.mock.calls;
    };
    const straight = [["b".repeat(40), null]];
    expect(shows({ includeUnreachableCommits: true }, false)).toEqual(straight);
    expect(shows({ includeReflog: true }, true)).toEqual(straight);
    // "Include reflog" does not bring a commit no reflog holds.
    expect(shows({ includeReflog: true }, false)).toEqual([]);
  });

  it("drops a menu or dialog about the search before", () => {
    const { root, view, rows } = start();
    view.render(stateMessage());
    openMenu(rows()[0]);
    chooseMenuItem(root, "createBranch");
    expect(root.querySelector("#dialog")?.classList.contains("active")).toBe(true);
    // The same search answering again leaves it alone.
    view.render(stateMessage());
    expect(root.querySelector("#dialog")?.classList.contains("active")).toBe(true);
    view.render(stateMessage({ openId: 2, repo: "/repos/two" }));
    expect(root.querySelector("#dialog")?.classList.contains("active")).toBe(false);
  });
});
