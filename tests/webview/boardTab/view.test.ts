// SPDX-License-Identifier: AGPL-3.0-or-later

import { beforeEach, describe, expect, it, vi } from "vitest";

import { applyData, changesText, operationText, upstreamText } from "@/webview/boardTab/model";
import { createBoardView, FILES_SHOWN } from "@/webview/boardTab/view";

import { boardMessage, boardRow, labels } from "./fixtures";

const onRefresh = vi.fn();
let root: HTMLElement;
let view: ReturnType<typeof createBoardView>;

beforeEach(() => {
  document.body.replaceChildren();
  root = document.createElement("div");
  document.body.append(root);
  view = createBoardView(root, { onRefresh });
  onRefresh.mockClear();
});

const cells = () =>
  [...root.querySelectorAll("tbody tr")].map((row) =>
    [...row.querySelectorAll("td")].map((cell) => cell.textContent)
  );
const button = () => root.querySelector<HTMLButtonElement>(".board-refresh") as HTMLButtonElement;

describe("board wording", () => {
  it("uses the words of the Worktrees popup for changes", () => {
    expect(changesText(0, labels)).toBe("clean");
    expect(changesText(1, labels)).toBe("1 local change");
    expect(changesText(7, labels)).toBe("7 local changes");
  });

  it("names the upstream state", () => {
    const upstream = { ref: "refs/remotes/origin/{1}", oid: "a", ahead: 2, behind: 3 };
    expect(upstreamText(null, labels)).toBe("no upstream");
    expect(upstreamText(upstream, labels)).toBe("2 ahead, 3 behind");
    // A branch name that looks like a placeholder is not filled in.
    expect(upstreamText({ ...upstream, oid: null }, labels)).toBe("origin/{1} is gone");
  });

  it("names the operation, with its step", () => {
    expect(operationText({ kind: "rebase", step: "2 of 5" }, labels)).toBe(
      "Rebase in progress (2/5)"
    );
    expect(operationText({ kind: "cherry-pick" }, labels)).toBe("Cherry-pick in progress");
    expect(operationText({ kind: "bisect" }, labels)).toBe("Bisect in progress");
  });

  it("drops the answer of an older round", () => {
    const newer = boardMessage({ requestId: 3 });
    expect(applyData(newer, boardMessage({ requestId: 2 }))).toBe(newer);
    expect(applyData(null, newer)).toBe(newer);
  });
});

describe("board view", () => {
  it("draws one row per worktree, with a label on every cell", () => {
    view.render(boardMessage());

    expect(cells()).toHaveLength(1);
    expect(cells()[0]?.slice(1, 4)).toEqual(["main", "clean", "no upstream"]);
    const named = [...root.querySelectorAll("tbody td")].map((cell) =>
      cell.getAttribute("data-label")
    );
    expect(named).toEqual([...root.querySelectorAll("th")].map((th) => th.textContent));
  });

  it("puts repository text on the page as text only", () => {
    const hostile = '<img src=x onerror="alert(1)">';
    view.render(
      boardMessage({
        rows: [
          boardRow({
            path: `/repos/${hostile}`,
            branch: hostile,
            locked: hostile,
            overlaps: {
              with: [
                {
                  path: `/repos/${hostile}`,
                  shared: 1,
                  likely: 0,
                  files: [{ path: hostile, lines: "unknown" }]
                }
              ],
              notCompared: 0
            }
          }),
          boardRow({ details: undefined, failure: { kind: "error", message: hostile } })
        ]
      })
    );

    expect(root.querySelector("img")).toBeNull();
    expect(root.textContent).toContain(hostile);
  });

  it("gives a row that was not read one reason across its columns", () => {
    const unread = { details: undefined, overlaps: undefined };
    view.render(
      boardMessage({
        rows: [
          boardRow({ ...unread, branch: "gone", missing: true }),
          boardRow({ ...unread, branch: "slow", failure: { kind: "timeout" } })
        ]
      })
    );

    expect(cells().map((row) => row.at(-1))).toEqual([
      "missing (moved or deleted)",
      "It did not answer in time."
    ]);
    expect(root.querySelector<HTMLTableCellElement>(".board-reason")?.colSpan).toBe(5);
  });

  it("names shared files, counts the rest, and keeps an opened list open", () => {
    const files = Array.from({ length: FILES_SHOWN + 3 }, (_, i) => ({
      path: `file${i}`,
      lines: "apart" as const
    }));
    const message = boardMessage({
      rows: [
        boardRow({
          overlaps: {
            with: [{ path: "/repos/two", shared: files.length, likely: 0, files }],
            notCompared: 2
          }
        })
      ]
    });
    view.render(message);

    const details = () => root.querySelector("details") as HTMLDetailsElement;
    expect(details().querySelector("summary")?.textContent).toBe("two: 23 shared files");
    expect(details().querySelectorAll("li")).toHaveLength(FILES_SHOWN + 1);
    expect(details().querySelector("li:last-child")?.textContent).toBe("3 more");
    expect(root.textContent).toContain("worktrees not compared: 2");

    details().open = true;
    details().dispatchEvent(new Event("toggle"));
    view.render(message);
    expect(details().open).toBe(true);
  });

  it("offers Refresh, and nothing else to press, only between rounds", () => {
    view.render(boardMessage({ loading: true }));
    expect(button().getAttribute("aria-disabled")).toBe("true");
    button().click();
    expect(onRefresh).not.toHaveBeenCalled();
    view.render(boardMessage());
    button().click();

    expect(onRefresh).toHaveBeenCalledTimes(1);
    expect(root.querySelectorAll("button, a, input")).toHaveLength(1);
  });

  it("keeps the focus on Refresh while a round runs", () => {
    view.render(boardMessage());
    button().focus();
    view.render(boardMessage({ loading: true }));

    expect(button().disabled).toBe(false);
    expect(document.activeElement).toBe(button());
  });

  it("writes the status only when it changes", async () => {
    view.render(boardMessage({ loading: true }));
    const changes: MutationRecord[] = [];
    const observer = new MutationObserver((records) => changes.push(...records));
    const status = root.querySelector(".board-status") as HTMLElement;
    observer.observe(status, { childList: true, characterData: true, subtree: true });

    view.render(boardMessage({ loading: true }));
    await Promise.resolve();
    expect(changes).toEqual([]);
    view.render(boardMessage());
    await Promise.resolve();
    expect(changes).not.toEqual([]);
    observer.disconnect();
  });

  it("gives the focus back to an opened overlap without scrolling to it", () => {
    const overlaps = {
      with: [{ path: "/repos/two", shared: 1, likely: 0, files: [] }],
      notCompared: 0
    };
    const message = boardMessage({ rows: [boardRow({ overlaps })] });
    view.render(message);
    root.querySelector("summary")?.focus();
    const focus = vi.spyOn(HTMLElement.prototype, "focus");

    view.render(message);

    expect(focus).toHaveBeenCalledExactlyOnceWith({ preventScroll: true });
    focus.mockRestore();
  });

  it("names a missing folder in the reader's language", () => {
    const missing = { details: undefined, failure: { kind: "missing" as const } };
    view.render(boardMessage({ rows: [boardRow(missing)] }));

    expect(cells()[0]?.at(-1)).toBe(labels.missing);
  });

  it("says loading, empty and failed in their own words", () => {
    view.render(boardMessage({ rows: [], loading: true }));
    expect(root.querySelector("main")?.textContent).toBe("Reading worktrees…");
    view.render(boardMessage({ rows: [], total: 0 }));
    expect(root.querySelector("main")?.textContent).toBe(labels.empty);
    view.render(boardMessage({ rows: [], failure: { kind: "error", message: "boom" } }));
    expect(root.querySelector("[role=alert]")?.textContent).toBe(
      "The worktrees could not be read. boom"
    );
  });
});
