// SPDX-License-Identifier: AGPL-3.0-or-later
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { BoardDataMessage, BoardSnapshot } from "@/boardTabTypes";
import type { BoardRead } from "@/extension/boardTab/boardData";
import { type BoardWatcher, openBoardTab } from "@/extension/boardTab/boardTabPanel";

import {
  fireConfigurationChange,
  resetVscodeMock,
  setConfigurationValue
} from "./__mocks__/vscode";
import { boardRow } from "./boardTab/fixtures";

type FakePanel = ReturnType<typeof createFakePanel>;

const mocks = vi.hoisted(() => ({
  panels: [] as Array<{ dispose(): void }>,
  create: (..._args: unknown[]): unknown => undefined
}));

vi.mock("vscode", async (importOriginal) => {
  const actual = await importOriginal<typeof import("./__mocks__/vscode")>();
  return {
    ...actual,
    ViewColumn: { Active: -1 },
    env: { ...actual.env, language: "en" },
    window: { ...actual.window, createWebviewPanel: (...args: unknown[]) => mocks.create(...args) }
  };
});

function createFakePanel(viewType: string, title: string, column: number, options: unknown) {
  let html = "";
  let receive: ((message: unknown) => void) | undefined;
  let disposed: (() => void) | undefined;
  let shown: (() => void) | undefined;
  const panel = {
    viewType,
    title,
    column,
    options: options as { localResourceRoots: Array<{ fsPath: string }> },
    posted: [] as BoardDataMessage[],
    reveal: vi.fn(),
    visible: true,
    onDidChangeViewState: (handler: () => void) => {
      shown = handler;
      return { dispose: () => {} };
    },
    show(visible: boolean) {
      panel.visible = visible;
      shown?.();
    },
    webview: {
      cspSource: "vscode-webview:",
      asWebviewUri: (uri: { fsPath: string }) => `webview:${uri.fsPath}`,
      get html() {
        return html;
      },
      set html(value: string) {
        html = value;
      },
      postMessage: async (message: BoardDataMessage) => {
        panel.posted.push(message);
        return true;
      },
      onDidReceiveMessage: (handler: (message: unknown) => void) => {
        receive = handler;
        return { dispose: () => {} };
      }
    },
    onDidDispose: (handler: () => void) => {
      disposed = handler;
      return { dispose: () => {} };
    },
    send: (message: unknown) => receive?.(message),
    dispose: () => disposed?.()
  };
  return panel;
}

mocks.create = (viewType, title, column, options) => {
  const panel = createFakePanel(viewType as string, title as string, column as number, options);
  mocks.panels.push(panel);
  return panel;
};

// Not a timer: the tests hold the clock still, so a round takes no time of its own.
const flush = () => new Promise<void>((resolve) => setImmediate(resolve));
const onlyPanel = (): FakePanel => {
  expect(mocks.panels).toHaveLength(1);
  return mocks.panels[0] as FakePanel;
};

const snapshot: BoardSnapshot = { rows: [boardRow()], total: 1, failure: null };

/** A board tab whose rounds end only when the test says so. */
function harness() {
  const rounds: Array<{ input: BoardRead; end: () => Promise<void> }> = [];
  const watcher = { started: [] as string[], stops: 0, fire: () => {} };
  const deps = {
    extensionPath: "/extension",
    outputChannel: { appendLine: vi.fn() },
    read: (input: BoardRead) =>
      new Promise<BoardSnapshot>((resolve) => {
        const end = async () => {
          resolve(snapshot);
          await flush();
        };
        rounds.push({ input, end });
      }),
    createWatcher: (onRefresh: () => void): BoardWatcher => {
      watcher.fire = onRefresh;
      return {
        start: (repo: string) => watcher.started.push(repo),
        stop: () => watcher.stops++
      };
    }
  };
  const open = (repo = "/repos/one") => openBoardTab(repo, deps);
  const round = (index: number) => rounds[index] as (typeof rounds)[number];
  return { rounds, round, watcher, open };
}

describe("Worktree Board panel", () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date"] });
  });

  afterEach(() => {
    for (const panel of mocks.panels.splice(0)) panel.dispose();
    vi.useRealTimers();
    resetVscodeMock();
  });

  it("opens one tab with the logo, a nonce and a policy that allows nothing else", async () => {
    const { open, round } = harness();
    open();
    open();
    const panel = onlyPanel();

    expect(panel.viewType).toBe("git-graph-libre.boardTab");
    expect(panel.title).toBe("Worktree Board: one");
    expect((panel as unknown as { iconPath: unknown }).iconPath).toBeDefined();
    expect(panel.webview.html).toContain("default-src 'none'");
    expect(panel.webview.html).toMatch(/script-src vscode-webview: 'nonce-[^']+';/);
    await round(0).end();
  });

  it("posts the rows when the page is ready, and again after each round", async () => {
    const { open, round } = harness();
    open();
    const panel = onlyPanel();
    expect(panel.posted).toEqual([]);

    panel.send({ command: "ready" });
    expect(panel.posted.at(-1)).toMatchObject({ loading: true, rows: [] });
    await round(0).end();

    expect(panel.posted.at(-1)).toMatchObject({ loading: false, requestId: 1, ...snapshot });
  });

  it("keeps what the last round read until a row is read again", async () => {
    const { open, round } = harness();
    open();
    const panel = onlyPanel();
    panel.send({ command: "ready" });
    await round(0).end();

    panel.send({ command: "refresh" });
    const unread = boardRow({ details: undefined, overlaps: undefined });
    round(1).input.onUpdate({ rows: [unread], total: 1, failure: null });

    expect(panel.posted.at(-1)).toMatchObject({ loading: true, rows: snapshot.rows });
    await round(1).end();
  });

  it("never runs a second round beside one that runs", async () => {
    const { open, rounds, round, watcher } = harness();
    open();
    const panel = onlyPanel();
    panel.send({ command: "refresh" });
    watcher.fire();
    watcher.fire();
    open();
    expect(rounds).toHaveLength(1);

    // The changes noted meanwhile are read by one round that follows.
    await round(0).end();
    expect(rounds).toHaveLength(2);
    await round(1).end();
    expect(rounds).toHaveLength(2);

    panel.send({ command: "refresh" });
    expect(rounds).toHaveLength(3);
    await round(2).end();
  });

  it("cancels the round of another repository before reading the new one", async () => {
    const { open, rounds, round } = harness();
    open("/repos/one");
    const panel = onlyPanel();
    panel.send({ command: "ready" });
    open("/repos/two");
    expect(round(0).input.cancelled()).toBe(true);
    expect(rounds).toHaveLength(1);

    await round(0).end();
    expect(round(1).input.repo).toBe("/repos/two");
    await round(1).end();
    expect(panel.posted.at(-1)).toMatchObject({ repo: "/repos/two", loading: false });
  });

  it("waits with a change while the tab is hidden", async () => {
    const { open, rounds, round, watcher } = harness();
    open();
    const panel = onlyPanel();
    await round(0).end();

    panel.show(false);
    watcher.fire();
    expect(rounds).toHaveLength(1);
    panel.show(true);
    expect(rounds).toHaveLength(2);
    await round(1).end();
  });

  it("redraws with the new date and hash settings, without reading again", async () => {
    const { open, rounds, round } = harness();
    open();
    const panel = onlyPanel();
    panel.send({ command: "ready" });
    await round(0).end();

    setConfigurationValue("git-graph-libre", "shortHashLength", 12);
    fireConfigurationChange("git-graph-libre.shortHashLength");

    expect(panel.posted.at(-1)?.display.shortHashLength).toBe(12);
    expect(rounds).toHaveLength(1);
  });

  it("waits as long as a round took before the next one for a change", async () => {
    const { open, rounds, round, watcher } = harness();
    open();
    await vi.advanceTimersByTimeAsync(10_000);
    await round(0).end();

    watcher.fire();
    watcher.fire();
    await vi.advanceTimersByTimeAsync(9_999);
    expect(rounds).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(1);
    expect(rounds).toHaveLength(2);
    await round(1).end();
  });

  it("waits for a change that arrived during a round, too", async () => {
    const { open, rounds, round, watcher } = harness();
    open();
    watcher.fire();
    await vi.advanceTimersByTimeAsync(3_000);
    await round(0).end();

    expect(rounds).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(3_000);
    expect(rounds).toHaveLength(2);
    await round(1).end();
  });

  it("does not wait for Refresh, or to open the tab", async () => {
    const { open, rounds, round, watcher } = harness();
    open();
    const panel = onlyPanel();
    await vi.advanceTimersByTimeAsync(10_000);
    await round(0).end();
    watcher.fire();

    panel.send({ command: "refresh" });
    expect(rounds).toHaveLength(2);
    await vi.advanceTimersByTimeAsync(10_000);
    // Opened again while a round runs: the next one follows at once.
    open();
    await round(1).end();
    expect(rounds).toHaveLength(3);
    await round(2).end();

    open("/repos/two");
    expect(rounds).toHaveLength(4);
    await round(3).end();
  });

  it("stops the watcher and the round when closed", async () => {
    const { open, round, watcher } = harness();
    open();
    onlyPanel().dispose();
    mocks.panels.length = 0;

    expect(watcher.stops).toBe(1);
    expect(round(0).input.cancelled()).toBe(true);
    await round(0).end();
  });
});
