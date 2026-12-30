// SPDX-License-Identifier: AGPL-3.0-or-later

import { deepSearchInput } from "@tests/backend/deepSearchInput";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { EngineAddon } from "@/backend/engine/addon";
import {
  buildDeepSearchOptions,
  parseEngineDeepSearchPage,
  shouldServeDeepSearchFromEngine
} from "@/backend/engine/deepSearch";
import {
  type AddonProvider,
  createRepoReader,
  didEngineServeRead,
  type RepoReaderDeps,
  resetEngineServedRead
} from "@/backend/engine/index";
import { emptyDeepSearchResult } from "@/deepSearchTabTypes";

/** What the CLI answers here, told apart from the engine's answers by its error. */
const CLI = emptyDeepSearchResult("answered by the CLI");
const cli = vi.hoisted(() => ({ read: vi.fn() }));
vi.mock("@/backend/queries/deepSearch", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/backend/queries/deepSearch")>()),
  deepSearch: cli.read
}));

/** Nothing reads it here, but simple-git wants a directory that exists. */
const REPO = process.cwd();
const HASH = "a".repeat(40);
const PARENT = "b".repeat(40);

const ENGINE_COMMIT = {
  hash: HASH,
  parents: [PARENT],
  author: "Ada",
  email: "ada@x.com",
  date: 1_700_000_000,
  message: "found",
  heads: [],
  tags: [],
  remotes: [],
  stash: null
};

const page = (...hidden: Array<string | undefined>) =>
  JSON.stringify({
    commits: hidden.map((kind) => ({ ...ENGINE_COMMIT, hidden: kind })),
    hasMore: false
  });

type Search = EngineAddon["deepSearchPage"];

function setup(search: Search, deps: Partial<RepoReaderDeps> = {}) {
  const cancelDeepSearch = vi.fn();
  const deepSearchPage = vi.fn(search);
  const provider = vi.fn<AddonProvider>(
    () => ({ deepSearchPage, cancelDeepSearch }) as unknown as EngineAddon
  );
  const reader = createRepoReader({
    preference: "auto",
    gitPath: "git",
    addonProvider: provider,
    ...deps
  });
  return { reader, provider, deepSearchPage, cancelDeepSearch };
}

beforeEach(() => {
  resetEngineServedRead();
  cli.read.mockReset().mockResolvedValue(CLI);
});

describe("buildDeepSearchOptions", () => {
  it("gives the engine every option, by its own names", () => {
    const input = deepSearchInput(REPO, " text ", {
      query: { text: " text ", includeUnreachable: false, onlyUnreachable: true },
      filters: {
        branches: ["main"],
        tags: ["v1"],
        authors: ["Ada", "Ada", " "],
        hiddenRemotes: [" origin ", "origin"],
        showTags: false
      },
      offset: 200,
      dateType: "Author Date",
      useMailmap: true
    });
    expect(JSON.parse(buildDeepSearchOptions(input))).toEqual({
      query: " text ",
      includeHidden: true,
      onlyHidden: true,
      offset: 200,
      pageSize: 50,
      branches: ["main", "refs/tags/v1"],
      authors: ["Ada"],
      showTags: false,
      showRemoteBranches: true,
      hideRemotes: ["origin"],
      useAuthorDate: true,
      useMailmap: true
    });
    expect(JSON.parse(buildDeepSearchOptions(deepSearchInput(REPO, "")))).toMatchObject({
      includeHidden: false,
      onlyHidden: false,
      branches: null,
      authors: null,
      useAuthorDate: false,
      useMailmap: false
    });
  });

  it("is only for searches without a pattern of branches", () => {
    const served = (branches: string[] | null) =>
      shouldServeDeepSearchFromEngine(deepSearchInput(REPO, "", { filters: { branches } }));
    expect(served(null)).toBe(true);
    expect(served(["main"])).toBe(true);
    expect(served(["main", "--glob=refs/heads/x*"])).toBe(false);
  });
});

describe("parseEngineDeepSearchPage", () => {
  it("says of each commit what kind of hidden commit it is, if any", () => {
    const found = parseEngineDeepSearchPage(page(undefined, "reflog", "unreachable", "otherRef"));
    expect(found).toMatchObject({ hasMore: false, error: null });
    expect(found?.commits[0]).toEqual({
      hash: HASH,
      parentHashes: [PARENT],
      author: "Ada",
      email: "ada@x.com",
      date: 1_700_000_000,
      message: "found",
      unreachable: false,
      inReflog: null,
      refs: []
    });
    expect(
      found?.commits.map(({ unreachable, inReflog, heldByOtherRefs }) => [
        unreachable,
        inReflog,
        heldByOtherRefs
      ])
    ).toEqual([
      [false, null, undefined],
      [true, true, undefined],
      [true, false, undefined],
      [false, null, true]
    ]);
  });

  it.each([
    "not JSON",
    "null",
    "[]",
    JSON.stringify({ commits: [] }),
    JSON.stringify({ commits: [{ hash: HASH }], hasMore: false }),
    page("toString"),
    page("something new")
  ])("rejects %s", (payload) => {
    expect(parseEngineDeepSearchPage(payload)).toBeNull();
  });
});

describe("createRepoReader deepSearch", () => {
  const input = deepSearchInput(REPO, "text");

  it("serves the engine's page", async () => {
    const { reader, deepSearchPage } = setup(async () => page("reflog"));
    expect((await reader.deepSearch(input)).commits).toHaveLength(1);
    expect(deepSearchPage).toHaveBeenCalledWith(
      REPO,
      buildDeepSearchOptions(input),
      expect.any(Number)
    );
    expect(didEngineServeRead()).toBe(true);
    expect(cli.read).not.toHaveBeenCalled();
  });

  it.each<[string, Partial<RepoReaderDeps>]>([
    ["the setting asks for Git", { preference: "git-cli" }],
    ["Git has not accepted the repository yet", { unverified: true }]
  ])("does not load the engine when %s", async (_reason, deps) => {
    const { reader, provider } = setup(async () => page(), deps);
    expect(await reader.deepSearch(input)).toBe(CLI);
    expect(provider).not.toHaveBeenCalled();
  });

  it.each<[string, Search]>([
    ["declines", async () => Promise.reject(new Error("Unsupported: a new object format"))],
    ["answers in an unknown shape", async () => "{}"]
  ])("asks Git when the engine %s", async (_what, search) => {
    const { reader } = setup(search);
    expect(await reader.deepSearch(input)).toBe(CLI);
    expect(didEngineServeRead()).toBe(false);
  });

  it("asks Git when there is no engine", async () => {
    const { reader } = setup(async () => page(), { addonProvider: () => null });
    expect(await reader.deepSearch(input)).toBe(CLI);
  });

  it("reports a failure of the engine instead of hiding it", async () => {
    const { reader } = setup(async () => Promise.reject(new Error("Internal: broken")));
    const found = await reader.deepSearch(input);
    expect(found.commits).toEqual([]);
    expect(found.error).toContain("broken");
    expect(cli.read).not.toHaveBeenCalled();
  });

  it("cancels its own search alone, and only while it runs", async () => {
    const stops: Array<(error: Error) => void> = [];
    const { reader, deepSearchPage, cancelDeepSearch } = setup(
      () => new Promise((_resolve, reject) => stops.push(reject))
    );
    const first = new AbortController();
    const second = new AbortController();
    const searches = [first, second].map(({ signal }) => reader.deepSearch({ ...input, signal }));
    const ids = deepSearchPage.mock.calls.map((call) => call[2]);
    expect(new Set(ids).size).toBe(2);

    second.abort();
    expect(cancelDeepSearch.mock.calls).toEqual([[ids[1]]]);
    stops[1]?.(new Error("Cancelled: the search was canceled"));
    expect(await searches[1]).toEqual(emptyDeepSearchResult());

    stops[0]?.(new Error("Unsupported: nothing to do with it"));
    expect(await searches[0]).toBe(CLI);
    first.abort();
    expect(cancelDeepSearch).toHaveBeenCalledTimes(1);
  });

  it("does not start a search that is canceled already", async () => {
    const { reader, deepSearchPage } = setup(async () => page());
    const canceled = new AbortController();
    canceled.abort();
    expect(await reader.deepSearch({ ...input, signal: canceled.signal })).toEqual(
      emptyDeepSearchResult()
    );
    expect(deepSearchPage).not.toHaveBeenCalled();
  });
});
