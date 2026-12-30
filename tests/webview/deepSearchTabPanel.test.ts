// SPDX-License-Identifier: AGPL-3.0-or-later

import { readFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";

import {
  DEEP_SEARCH_PAGE_SIZE,
  type DeepSearchHostMessage,
  type DeepSearchOpening,
  type DeepSearchRequest,
  type DeepSearchResult,
  type DeepSearchSource,
  type DeepSearchStateMessage,
  normalizeDeepSearchFilters
} from "@/deepSearchTabTypes";
import {
  type DeepSearchTabDeps,
  openDeepSearchTab
} from "@/extension/deepSearchTab/deepSearchTabPanel";
import type { ReflogRecoveryAction } from "@/reflogTabTypes";
import { TAB_FEATURE_DEEP_SEARCH } from "@/telemetry/tabOpen";

import { resetVscodeMock, setConfigurationValue } from "./__mocks__/vscode";
import { commit, query, result } from "./deepSearchTab/fixtures";
import { createFakePanel } from "./fakePanel";

type FakePanel = ReturnType<typeof createFakePanel<DeepSearchHostMessage>>;

const mocks = vi.hoisted(() => ({
  panels: [] as Array<{ dispose(): void }>,
  create: (..._args: unknown[]): unknown => undefined,
  onConfig: undefined as
    | ((event: { affectsConfiguration: (key: string) => boolean }) => void)
    | undefined
}));

vi.mock("vscode", async (importOriginal) => {
  const actual = await importOriginal<typeof import("./__mocks__/vscode")>();
  return {
    ...actual,
    ViewColumn: { Active: -1 },
    env: { ...actual.env, language: "en" },
    workspace: {
      ...actual.workspace,
      onDidChangeConfiguration: (handler: NonNullable<typeof mocks.onConfig>) => {
        mocks.onConfig = handler;
        return { dispose: () => {} };
      }
    },
    window: { ...actual.window, createWebviewPanel: (...args: unknown[]) => mocks.create(...args) }
  };
});

mocks.create = (viewType, title, column, options) => {
  const panel = createFakePanel<DeepSearchHostMessage>(
    viewType as string,
    title as string,
    column as number,
    options
  );
  mocks.panels.push(panel);
  return panel;
};

const EXTENSION = "/extension";
const flush = () => new Promise<void>((resolve) => setTimeout(resolve, 0));
const onlyPanel = (): FakePanel => {
  expect(mocks.panels).toHaveLength(1);
  return mocks.panels[0] as FakePanel;
};

function opening(overrides: Partial<DeepSearchOpening> = {}): DeepSearchOpening {
  return {
    repo: "/repos/one",
    query: query(),
    filters: normalizeDeepSearchFilters({}),
    ...overrides
  };
}

type Answer = DeepSearchResult | Error | Promise<DeepSearchResult>;

/** A source that answers in order, the last answer for good, and records what it was asked. */
function fakeSource(...answers: Answer[]) {
  const searches: Array<{ request: DeepSearchRequest; signal: AbortSignal }> = [];
  const actions: Array<{ repo: string; action: ReflogRecoveryAction }> = [];
  const source: DeepSearchSource = {
    search: async (request, signal) => {
      const answer = answers[Math.min(searches.length, answers.length - 1)] ?? result();
      searches.push({ request, signal });
      if (answer instanceof Error) throw answer;
      return answer;
    },
    runAction: async (repo, action) => {
      actions.push({ repo, action });
      return { error: null };
    }
  };
  return { source, searches, actions };
}

function open(
  source: DeepSearchSource = fakeSource().source,
  deps: Partial<DeepSearchTabDeps> = {},
  what = opening()
) {
  openDeepSearchTab(what, source, { extensionPath: EXTENSION, locale: "en", ...deps });
  return onlyPanel();
}

const states = (panel: FakePanel) =>
  panel.posted.filter((m): m is DeepSearchStateMessage => m.command === "deepSearchState");
const lastState = (panel: FakePanel) => states(panel).at(-1) as DeepSearchStateMessage;

function telemetrySpy() {
  const sent: Array<[string, boolean]> = [];
  return { sent, telemetry: { logFeature: (id: string, ok: boolean) => sent.push([id, ok]) } };
}

const never = () => new Promise<DeepSearchResult>(() => {});

afterEach(() => {
  for (const panel of mocks.panels) panel.dispose();
  mocks.panels.length = 0;
  mocks.onConfig = undefined;
  resetVscodeMock();
});

describe("openDeepSearchTab", () => {
  it("creates one retained panel with the shared document and the graph's ref badges", () => {
    const panel = open();
    expect(panel.viewType).toBe("git-graph-libre.deepSearchTab");
    expect(panel.title).toBe("Deep Search: one");
    expect(panel.options).toMatchObject({ enableScripts: true, retainContextWhenHidden: true });
    const { html } = panel.webview;
    const nonce = /script-src vscode-webview: 'nonce-([^']+)'/.exec(html)?.[1];
    expect(nonce).toMatch(/^[\w-]{16,}$/);
    expect(html).toContain("default-src 'none'");
    expect(html).not.toContain("unsafe-eval");
    expect(html).toContain('<div id="deepSearchTab">');
    expect(html).toContain(
      `<script nonce="${nonce}" src="webview:${join(EXTENSION, "out", "deepSearchTab.min.js")}"></script>`
    );
    // Its own rules refine the Reflog tab's, so they come after them.
    const order = ["refs.css", "reflog-tab.css", "deep-search-tab.css"].map((file) =>
      html.indexOf(file)
    );
    expect(order[0]).toBeGreaterThan(0);
    expect(order).toEqual([...order].sort((left, right) => left - right));
  });

  it("searches at once and posts progress, then the answer with its words", async () => {
    const { source, searches } = fakeSource(result({ hasMore: true }));
    const panel = open(source);
    panel.send({ command: "ready" });
    await flush();

    expect(searches[0].request).toEqual({
      ...opening(),
      offset: 0,
      pageSize: DEEP_SEARCH_PAGE_SIZE
    });
    expect(states(panel).map((state) => state.status)).toEqual(["searching", "done"]);
    const state = lastState(panel);
    expect(state).toMatchObject({ openId: 1, repo: "/repos/one", query: query(), locale: "en" });
    expect(state.result).toEqual(result({ hasMore: true }));
    expect(state.labels.includeHidden).toBe("Include hidden commits");
    expect(state.labels.onlyInReflog).toBe("Only in the reflog");
    expect(state.labels.menuCreateBranch).toBe("Create Branch Here…");
    expect(state.display).toMatchObject({
      shortHashLength: 8,
      includeReflog: false,
      includeOtherRefs: false,
      includeUnreachableCommits: false
    });
    // A rebuilt document asks again and gets the same.
    panel.send({ command: "ready" });
    expect(lastState(panel)).toEqual(state);
  });

  it("opens ready to type in when nothing is asked for, and runs an empty query only for the unreachable", async () => {
    const { source, searches } = fakeSource();
    const panel = open(source, {}, opening({ query: query({ text: "" }) }));
    panel.send({ command: "ready" });
    expect(lastState(panel).status).toBe("idle");
    expect(searches).toHaveLength(0);

    const all = { text: "", includeUnreachable: true, onlyUnreachable: true };
    panel.send({ command: "search", query: { text: "", onlyUnreachable: true } });
    await flush();
    expect(searches.map(({ request }) => request.query)).toEqual([all]);
    expect(lastState(panel)).toMatchObject({ status: "done", query: all });
  });

  it("reuses the panel for the next search from the graph, dropping the one before", async () => {
    let answerFirst: (value: DeepSearchResult) => void = () => {};
    const first = new Promise<DeepSearchResult>((resolve) => {
      answerFirst = resolve;
    });
    const { source, searches } = fakeSource(first, result());
    const panel = open(source);
    panel.send({ command: "ready" });
    open(source, {}, opening({ repo: "/repos/two" }));
    expect(searches[0].signal.aborted).toBe(true);
    answerFirst(result({ commits: [commit({ message: "stale" })] }));
    await flush();

    expect(panel.title).toBe("Deep Search: two");
    expect(panel.htmlWrites).toBe(1);
    expect(panel.reveal).toHaveBeenCalledTimes(2);
    expect(lastState(panel)).toMatchObject({ openId: 2, repo: "/repos/two", status: "done" });
    expect(lastState(panel).result.commits[0].message).toBe("fix typo");
  });

  it("adds pages, one request at a time, and keeps the rows when a page fails", async () => {
    const page = (message: string, hasMore: boolean) =>
      result({ commits: [commit({ message })], hasMore });
    const { source, searches } = fakeSource(
      page("one", true),
      new Error("lost the repository"),
      page("two", false)
    );
    const panel = open(source);
    panel.send({ command: "ready" });
    panel.send({ command: "loadMore" });
    await flush();
    // Asked for while the first page was still running: nothing to add to yet.
    expect(searches).toHaveLength(1);

    panel.send({ command: "loadMore" });
    await flush();
    const shown = () => lastState(panel).result.commits.map(({ message }) => message);
    expect(shown()).toEqual(["one"]);
    expect(lastState(panel).result).toMatchObject({
      hasMore: true,
      error: "lost the repository"
    });

    panel.send({ command: "loadMore" });
    expect(lastState(panel).status).toBe("loadingMore");
    await flush();
    expect(searches.map(({ request }) => request.offset)).toEqual([0, 1, 1]);
    expect(shown()).toEqual(["one", "two"]);
    expect(lastState(panel).result).toMatchObject({ hasMore: false, error: null });

    panel.send({ command: "loadMore" });
    expect(searches).toHaveLength(3);
  });

  it("cancels a search, and a further page without losing the rows", async () => {
    const { source, searches } = fakeSource(never(), result({ hasMore: true }), never());
    const panel = open(source);
    panel.send({ command: "ready" });
    panel.send({ command: "cancel" });
    expect(searches[0].signal.aborted).toBe(true);
    expect(lastState(panel)).toMatchObject({ status: "canceled", result: { commits: [] } });

    panel.send({ command: "search", query: query() });
    await flush();
    panel.send({ command: "loadMore" });
    panel.send({ command: "cancel" });
    expect(searches[2].signal.aborted).toBe(true);
    expect(lastState(panel).status).toBe("done");
    expect(lastState(panel).result.commits).toHaveLength(1);

    // Nothing runs any more, so there is nothing to cancel.
    const posts = panel.posted.length;
    panel.send({ command: "cancel" });
    expect(panel.posted).toHaveLength(posts);
  });

  it("runs a commit action here, then the same search with the rows kept", async () => {
    const { source, searches, actions } = fakeSource(result(), never());
    const panel = open(source);
    panel.send({ command: "ready" });
    await flush();
    const action = { kind: "createBranch", commitHash: "a".repeat(40), branchName: "back" };
    panel.send({ command: "action", action: { ...action, worktreePath: "/repos/linked" } });
    await flush();

    expect(actions).toEqual([{ repo: "/repos/one", action: { ...action, worktreePath: null } }]);
    expect(panel.posted).toContainEqual({
      command: "reflogActionResult",
      action: "createBranch",
      error: null
    });
    expect(searches).toHaveLength(2);
    expect(searches[1].request.query).toEqual(query());
    expect(lastState(panel)).toMatchObject({ status: "searching", openId: 1 });
    expect(lastState(panel).result.commits).toHaveLength(1);

    // A dash-led name would reach Git as an option.
    panel.send({ command: "action", action: { ...action, branchName: "-D" } });
    await flush();
    expect(actions).toHaveLength(1);
  });

  it("copies hashes and shows commits in the graph, turning on the setting agreed to", async () => {
    const copied: string[] = [];
    const shown: unknown[][] = [];
    const repos: Record<string, Record<string, unknown>> = { "/repos/one": { columnWidths: null } };
    const panel = open(fakeSource().source, {
      copyText: async (text) => {
        copied.push(text);
        return true;
      },
      showInGraph: (...args) => shown.push(args),
      repoManager: {
        registerRepoRemovedCallback: () => {},
        deregisterRepoRemovedCallback: () => {},
        getRepos: () => repos as never,
        setRepoState: (repo, state) => {
          repos[repo] = state as never;
        }
      }
    });
    panel.send({ command: "ready" });
    const hash = "b".repeat(40);
    panel.send({ command: "copyHash", hash });
    panel.send({ command: "copyHash", hash: "--all" });
    panel.send({ command: "showInGraph", hash, enable: "includeUnreachableCommits" });
    await flush();

    expect(copied).toEqual([hash]);
    expect(shown).toEqual([["/repos/one", hash, "includeUnreachableCommits"]]);
    expect(repos["/repos/one"].includeUnreachableCommits).toBe("enabled");
    expect(lastState(panel).display.includeUnreachableCommits).toBe(true);
  });

  it("follows the display settings without searching again", async () => {
    const { source, searches } = fakeSource();
    const panel = open(source);
    panel.send({ command: "ready" });
    await flush();
    setConfigurationValue("git-graph-libre", "shortHashLength", 12);
    mocks.onConfig?.({
      affectsConfiguration: (key) => key === "git-graph-libre.shortHashLength"
    });
    expect(lastState(panel).display.shortHashLength).toBe(12);
    const posts = panel.posted.length;
    mocks.onConfig?.({ affectsConfiguration: () => false });
    expect(panel.posted).toHaveLength(posts);
    expect(searches).toHaveLength(1);
  });

  it("follows a setting of its repository changed in the graph, without searching again", async () => {
    const changed = new Set<(repo: string) => void>();
    const change = (repo: string) => {
      for (const callback of changed) callback(repo);
    };
    const repos: Record<string, Record<string, unknown>> = { "/repos/one": { columnWidths: null } };
    const { source, searches } = fakeSource();
    const panel = open(source, {
      repoManager: {
        registerRepoRemovedCallback: () => {},
        deregisterRepoRemovedCallback: () => {},
        registerRepoStateCallback: (callback) => changed.add(callback),
        deregisterRepoStateCallback: (callback) => changed.delete(callback),
        getRepos: () => repos as never
      }
    });
    panel.send({ command: "ready" });
    await flush();
    expect(lastState(panel).display.includeOtherRefs).toBe(false);
    const posts = panel.posted.length;

    repos["/repos/one"] = { columnWidths: [1, 2, 3, 4] };
    change("/repos/one");
    change("/repos/other");
    expect(panel.posted).toHaveLength(posts);

    repos["/repos/one"] = { ...repos["/repos/one"], includeOtherRefs: "enabled" };
    change("/repos/one");
    expect(panel.posted).toHaveLength(posts + 1);
    expect(lastState(panel).display.includeOtherRefs).toBe(true);
    expect(searches).toHaveLength(1);

    panel.dispose();
    expect(changed.size).toBe(0);
  });

  it("closes with its repository, stopping the search", () => {
    const removed = new Set<(repo: string) => void>();
    const { source, searches } = fakeSource(never());
    const panel = open(source, {
      repoManager: {
        registerRepoRemovedCallback: (callback) => removed.add(callback),
        deregisterRepoRemovedCallback: (callback) => removed.delete(callback)
      }
    });
    const dispose = vi.spyOn(panel, "dispose");
    for (const callback of removed) callback("/repos/other");
    expect(dispose).not.toHaveBeenCalled();
    for (const callback of removed) callback("/repos/one");
    expect(dispose).toHaveBeenCalledOnce();
    expect(searches[0].signal.aborted).toBe(true);
    expect(removed.size).toBe(0);
  });

  it("uses only l10n keys that exist in the base bundle", () => {
    const read = (file: string) => readFileSync(join(process.cwd(), file), "utf8");
    const bundle = JSON.parse(read("l10n/bundle.l10n.json")) as Record<string, string>;
    const keys = ["deepSearchTab/deepSearchTabPanel.ts", "commitMenu.ts"].flatMap((file) =>
      [...read(`src/extension/${file}`).matchAll(/l10n\.t\("([^"]+)"/g)].map((match) => match[1])
    );
    expect(keys.length).toBeGreaterThan(60);
    expect(keys.filter((key) => !Object.hasOwn(bundle, key))).toEqual([]);
  });
});

describe("the Deep Search tab's open telemetry", () => {
  it("reports one open, and nothing for what is searched afterwards", async () => {
    const { sent, telemetry } = telemetrySpy();
    const panel = open(fakeSource().source, { telemetry });
    expect(sent).toEqual([]);
    await flush();
    panel.send({ command: "search", query: query({ text: "again" }) });
    await flush();
    expect(sent).toEqual([[TAB_FEATURE_DEEP_SEARCH, true]]);
  });

  it.each<[string, Answer]>([
    ["a failed search", result({ error: "not a repository" })],
    ["a search that throws", new Error("gone")]
  ])("reports %s as a failed open", async (_name, answer) => {
    const { sent, telemetry } = telemetrySpy();
    open(fakeSource(answer).source, { telemetry });
    await flush();
    expect(sent).toEqual([[TAB_FEATURE_DEEP_SEARCH, false]]);
  });

  it("counts a tab opened without a search, or canceled, as opened", async () => {
    const { sent, telemetry } = telemetrySpy();
    const panel = open(
      fakeSource(never()).source,
      { telemetry },
      opening({
        query: query({ text: "" })
      })
    );
    expect(sent).toHaveLength(1);
    open(fakeSource(never()).source, { telemetry });
    panel.send({ command: "cancel" });
    expect(sent).toEqual([
      [TAB_FEATURE_DEEP_SEARCH, true],
      [TAB_FEATURE_DEEP_SEARCH, true]
    ]);
  });
});
