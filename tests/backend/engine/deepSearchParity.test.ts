// SPDX-License-Identifier: AGPL-3.0-or-later

import * as cp from "node:child_process";
import * as fs from "node:fs";
import * as path from "node:path";
import { deepSearchInput } from "@tests/backend/deepSearchInput";
import { git } from "@tests/backend/helpers";
import {
  at,
  commit,
  type Everything,
  initRepo,
  makeEverything,
  orphan,
  orphanBy,
  removeRepos,
  stash,
  tick
} from "@tests/backend/hiddenCommitsRepo";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { loadEngineAddon } from "@/backend/engine/addon";
import {
  createRepoReader,
  didEngineServeRead,
  resetEngineServedRead
} from "@/backend/engine/index";
import { deepSearch } from "@/backend/queries/deepSearch";
import type { DeepSearchCommit, DeepSearchResult } from "@/deepSearchTabTypes";

/**
 * Engine/CLI parity for the Deep Search tab: each case runs one search through
 * both backends and holds them to the same commits, order, kinds and labels.
 */

const engineBuilt = loadEngineAddon() !== null;

type Overrides = NonNullable<Parameters<typeof deepSearchInput>[2]>;

const NORMAL: Overrides = {};
const INCLUDE: Overrides = {
  query: { text: "", includeUnreachable: true, onlyUnreachable: false }
};
const ONLY: Overrides = { query: { text: "", includeUnreachable: true, onlyUnreachable: true } };
const MODES = [NORMAL, INCLUDE, ONLY];

const reader = createRepoReader({ preference: "auto", gitPath: "git" });

/** Searches through both backends and returns the one answer they must agree on. */
async function sameSearch(
  dir: string,
  text: string,
  overrides: Overrides = {},
  served = engineBuilt
): Promise<DeepSearchResult> {
  const input = deepSearchInput(dir, text, {
    pageSize: 1000,
    ...overrides,
    query: { ...(overrides.query ?? deepSearchInput(dir, text).query), text }
  });
  const { git: _git, signal: _signal, ...shown } = input;
  const label = JSON.stringify(shown);
  resetEngineServedRead();
  const viaEngine = await reader.deepSearch(input);
  expect(didEngineServeRead(), `${label} served`).toBe(served);
  const viaCli = await deepSearch(input.git, "git", input);
  expect(viaCli.error, `${label} error`).toBeNull();
  expect(viaEngine, label).toEqual(viaCli);
  return viaCli;
}

function row(found: DeepSearchResult, hash: string): DeepSearchCommit | undefined {
  const rows = found.commits.filter((entry) => entry.hash === hash);
  expect(rows.length).toBeLessThanOrEqual(1);
  return rows[0];
}

/** What a commit is to the search: a kind of hidden commit, normal history, or not found. */
function kind(found: DeepSearchResult, hash: string): string {
  const commit = row(found, hash);
  if (commit === undefined) return "absent";
  if (commit.heldByOtherRefs) {
    expect(commit).toMatchObject({ unreachable: false, inReflog: null });
    return "other ref";
  }
  if (!commit.unreachable) {
    expect(commit.inReflog).toBeNull();
    return "shown";
  }
  return commit.inReflog ? "reflog" : "unreachable";
}

const messages = (found: DeepSearchResult) => found.commits.map((entry) => entry.message);

const refNames = (commit: DeepSearchCommit | undefined) =>
  (commit?.refs ?? []).map((ref) => `${ref.type} ${ref.name}`);

afterAll(removeRepos);

it("has an engine to compare with", (context) => {
  if (!engineBuilt) {
    context.skip("Engine addon not built — run pnpm run engine:build for the engine half.");
  }
  expect(engineBuilt).toBe(true);
});

describe("engine/CLI parity: Deep Search", () => {
  let all: Everything;

  beforeAll(() => {
    all = makeEverything();
  }, 180_000);

  it("finds each kind of hidden commit when asked, and says which it is", async () => {
    const { dir } = all;
    const [normal, include, only] = [
      await sameSearch(dir, "", NORMAL),
      await sameSearch(dir, "", INCLUDE),
      await sameSearch(dir, "", ONLY)
    ];
    const kinds = (hash: string) => [normal, include, only].map((found) => kind(found, hash));

    expect(kinds(all.reset)).toEqual(["absent", "reflog", "reflog"]);
    expect(kinds(all.elsewhere)).toEqual(["absent", "reflog", "reflog"]);
    expect(kinds(all.neverCheckedOut)).toEqual(["absent", "unreachable", "unreachable"]);
    expect(kinds(all.droppedStash)).toEqual(["absent", "unreachable", "unreachable"]);
    expect(kinds(all.backup)).toEqual(["absent", "other ref", "other ref"]);
    expect(kinds(all.archived)).toEqual(["absent", "other ref", "other ref"]);
    // Git's own bookkeeping is no result at all.
    expect(kinds(all.prefetched)).toEqual(["absent", "absent", "absent"]);
    // A stash has its own list: it is found, and is not hidden.
    for (const hash of all.stashes) expect(kinds(hash)).toEqual(["shown", "shown", "absent"]);
    // What Git keeps behind a stash shows for the dropped one alone.
    expect(messages(normal).filter((message) => /^(index|untracked) /.test(message))).toEqual([]);
    expect(messages(only).filter((message) => /^(index|untracked) /.test(message))).toHaveLength(2);

    expect(refNames(row(include, all.backup))).toEqual(["other original/refs/heads/old"]);
    expect(refNames(row(include, all.archived))).toEqual(["other archive/one"]);
    // The normal results are the graph's, plus nothing.
    expect(include.commits.filter((entry) => kind(include, entry.hash) === "shown")).toHaveLength(
      normal.commits.length
    );
    expect(only.commits).toHaveLength(include.commits.length - normal.commits.length);
  }, 180_000);

  it.each(MODES)(
    "agrees with every filter of the graph, with %o",
    async (mode) => {
      const { dir } = all;
      const views: Overrides[] = [
        { dateType: "Author Date" },
        { useMailmap: true },
        { filters: { authors: ["ada"] } },
        { filters: { authors: ["Ada", "Nobody"] } },
        { filters: { showTags: false } },
        { filters: { showRemoteBranches: false } },
        { filters: { hiddenRemotes: ["origin"] } },
        { filters: { branches: ["side"] } },
        { filters: { tags: ["v1"] } },
        { filters: { branches: ["no-such-branch"] } },
        { filters: { branches: ["remotes/origin/kept"], authors: ["Ada"] } }
      ];
      for (const view of views) await sameSearch(dir, "", { ...mode, ...view });
    },
    300_000
  );

  it("searches a chosen branch alone, and the hidden commits as before", async () => {
    const { dir } = all;
    const filters = { branches: ["side"] };
    const found = await sameSearch(dir, "", { filters });
    expect(messages(found)).toEqual(["side work", "second", "first"]);
    const include = await sameSearch(dir, "", { ...INCLUDE, filters });
    expect(kind(include, all.reset)).toBe("reflog");
    expect(kind(include, all.backup)).toBe("other ref");
    // No branch holds a stash.
    expect(kind(include, all.stashes[0] ?? "")).toBe("absent");
  }, 180_000);

  it("cuts pages that add up to the whole", async () => {
    for (const mode of MODES) {
      const whole = await sameSearch(all.dir, "", mode);
      expect(whole.hasMore).toBe(false);
      const paged: DeepSearchCommit[] = [];
      for (let offset = 0; offset < whole.commits.length; offset += 5) {
        const page = await sameSearch(all.dir, "", { ...mode, offset, pageSize: 5 });
        expect(page.hasMore).toBe(offset + 5 < whole.commits.length);
        paged.push(...page.commits);
      }
      expect(paged).toEqual(whole.commits);
    }
  }, 300_000);

  it("agrees from inside a linked worktree", async () => {
    for (const mode of MODES) await sameSearch(all.worktree, "", mode);
    const include = await sameSearch(all.worktree, "", INCLUDE);
    // A ref private to this worktree is another ref here, and unknown to the main one.
    const mine = include.commits.find((entry) => entry.message === "private to it");
    expect(refNames(mine)).toEqual(["other worktree/mine"]);
    expect(mine?.heldByOtherRefs).toBe(true);
  }, 180_000);
});

describe("engine/CLI parity: Deep Search, one at a time", () => {
  it("looks for literal text in messages, authors and hashes, in any case", async () => {
    const dir = initRepo("text");
    commit(dir, "a.txt", "release a.c shipped");
    commit(dir, "a.txt", "release abc shipped");
    commit(dir, "a.txt", "Fix The Thing\n\nA body that mentions Windmills (unbalanced");
    const byBob = commit(dir, "a.txt", "ÉTÉ, by another author", "Bob");
    const lost = commit(dir, "a.txt", "reset away with windmills");
    git(["reset", "-q", "--hard", "HEAD~1"], dir);
    const find = async (text: string, mode = NORMAL) =>
      messages(await sameSearch(dir, text, mode)).map((message) => message.split(" ")[1]);

    expect(await find("a.c")).toEqual(["a.c"]);
    expect(await find("RELEASE")).toEqual(["abc", "a.c"]);
    expect(await find("(")).toEqual(["The"]);
    expect(await find("  windmills ")).toEqual(["The"]);
    expect(await find("windmills", INCLUDE)).toEqual(["away", "The"]);
    expect(await find("windmills", ONLY)).toEqual(["away"]);
    expect(await find("été")).toEqual(["by"]);
    expect(await find("bob <BOB@")).toEqual(["by"]);
    expect(await find(byBob.slice(0, 8).toUpperCase())).toEqual(["by"]);
    expect(await find(lost)).toEqual([]);
    expect(await find(lost, INCLUDE)).toEqual(["away"]);
    // Three digits are text, not the start of a hash.
    expect(await find("--all")).toEqual([]);
    expect(await find("zzz-no-such-term")).toEqual([]);
  }, 180_000);

  it("takes a tracking ref of no configured remote for a hidden one", async () => {
    const dir = initRepo("orphan-remote");
    git(["config", "core.logAllRefUpdates", "false"], dir);
    git(["remote", "add", "team/a", "https://example.invalid/a.git"], dir);
    const base = commit(dir, "a.txt", "first");
    const own = orphan(dir, base, "a remote branch");
    git(["update-ref", "refs/remotes/team/a/main", own], dir);
    const left = orphan(dir, base, "left by a removed remote");
    git(["update-ref", "refs/remotes/team/b/main", left], dir);

    const normal = await sameSearch(dir, "", NORMAL);
    expect(kind(normal, own)).toBe("shown");
    expect(kind(normal, left)).toBe("absent");
    const include = await sameSearch(dir, "", INCLUDE);
    expect(kind(include, left)).toBe("other ref");
    expect(refNames(row(include, left))).toEqual(["other remotes/team/b/main"]);
    // A hidden remote is still a remote: neither found nor called hidden.
    const filters = { hiddenRemotes: ["team/a"] };
    expect(kind(await sameSearch(dir, "", { ...INCLUDE, filters }), own)).toBe("absent");
  }, 120_000);

  it("orders commits of one second alike", async () => {
    const dir = initRepo("one-second");
    const env = tick();
    const run = (...args: string[]) =>
      cp.execFileSync("git", args, { cwd: dir, encoding: "utf8", env }).trim();
    run("commit", "-q", "--allow-empty", "-m", "base");
    const base = run("rev-parse", "HEAD");
    const make = (message: string, ...parents: string[]) =>
      run(
        "commit-tree",
        ...parents.flatMap((parent) => ["-p", parent]),
        "-m",
        message,
        `${base}^{tree}`
      );
    for (const name of ["d", "a", "c", "b"]) {
      run("branch", name, make(`tip ${name}`, make(`below ${name}`, base)));
      run("update-ref", `refs/tool/${name}`, make(`tool ${name}`, base));
      make(`lost ${name}`, make(`below lost ${name}`, base));
    }
    run("branch", "joined", make("joined", run("rev-parse", "a"), run("rev-parse", "b")));
    for (const name of ["one", "two"]) {
      fs.writeFileSync(path.join(dir, "f.txt"), name);
      run("add", "f.txt");
      run("stash", "push", "-q", "-m", name);
    }
    for (const mode of MODES) {
      await sameSearch(dir, "", mode);
      for (const offset of [0, 4, 8]) await sameSearch(dir, "", { ...mode, offset, pageSize: 4 });
    }
  }, 180_000);

  it("finds a stash's base that no branch holds any more", async () => {
    const dir = initRepo("lost-base");
    commit(dir, "a.txt", "first");
    const base = commit(dir, "a.txt", "taken from here");
    const held = stash(dir, "held");
    git(["reset", "-q", "--hard", "HEAD~1"], dir);
    for (const mode of [NORMAL, INCLUDE]) {
      const found = await sameSearch(dir, "", mode);
      expect([kind(found, base), kind(found, held)]).toEqual(["shown", "shown"]);
    }
    expect((await sameSearch(dir, "", ONLY)).commits).toEqual([]);
  }, 120_000);

  it("answers for a repository without a commit, and one with nothing hidden", async () => {
    const empty = initRepo("empty");
    for (const mode of MODES) expect((await sameSearch(empty, "", mode)).commits).toEqual([]);
    const plain = initRepo("plain");
    commit(plain, "a.txt", "only");
    expect((await sameSearch(plain, "", ONLY)).commits).toEqual([]);
    expect(messages(await sameSearch(plain, "", INCLUDE))).toEqual(["only"]);
  }, 120_000);

  it("notices what changed between two searches", async () => {
    const dir = initRepo("changes");
    commit(dir, "a.txt", "first");
    const lost = commit(dir, "a.txt", "reset away");
    git(["reset", "-q", "--hard", "HEAD~1"], dir);
    expect(kind(await sameSearch(dir, "", INCLUDE), lost)).toBe("reflog");
    at(dir, ["reflog", "expire", "--expire=now", "--expire-unreachable=now", "--all"]);
    expect(kind(await sameSearch(dir, "", INCLUDE), lost)).toBe("unreachable");
    git(["update-ref", "refs/tool/kept", lost], dir);
    expect(kind(await sameSearch(dir, "", INCLUDE), lost)).toBe("other ref");
    git(["branch", "recovered", lost], dir);
    expect(kind(await sameSearch(dir, "", INCLUDE), lost)).toBe("shown");
    git(["branch", "-q", "-D", "recovered"], dir);
    git(["update-ref", "-d", "refs/tool/kept"], dir);
    git(["gc", "-q", "--prune=now"], dir);
    expect(kind(await sameSearch(dir, "", INCLUDE), lost)).toBe("absent");
  }, 180_000);

  it("leaves a pattern of branches to Git", async () => {
    const dir = initRepo("glob");
    commit(dir, "a.txt", "first");
    git(["checkout", "-q", "-b", "topic/one"], dir);
    commit(dir, "a.txt", "on the topic");
    const filters = { branches: ["--glob=refs/heads/topic/*"] };
    expect(messages(await sameSearch(dir, "", { filters }, false))).toEqual([
      "on the topic",
      "first"
    ]);
  }, 120_000);

  const lose = (dir: string, hash: string) =>
    fs.rmSync(path.join(dir, ".git/objects", hash.slice(0, 2), hash.slice(2)), { force: true });

  it("finds what is left of hidden commits that were pruned in part", async () => {
    const dir = initRepo("pruned");
    const base = commit(dir, "a.txt", "first");
    const gone = orphan(dir, base, "gone");
    const left = orphan(dir, gone, "left");
    lose(dir, gone);
    const found = await sameSearch(dir, "", INCLUDE);
    expect(kind(found, base)).toBe("shown");
    expect(kind(found, left)).toBe("unreachable");
  }, 120_000);

  it("leaves a damaged history to Git, which shows what it can and says why", async () => {
    const dir = initRepo("damaged");
    const gone = commit(dir, "a.txt", "gone");
    commit(dir, "a.txt", "after it");
    const newest = commit(dir, "a.txt", "newest");
    lose(dir, gone);
    const input = deepSearchInput(dir, "newest");
    resetEngineServedRead();
    const found = await reader.deepSearch(input);
    expect(didEngineServeRead()).toBe(false);
    expect(found.commits.map((entry) => entry.hash)).toEqual([newest]);
    expect(found.error).toContain(gone);
  }, 120_000);

  it("leaves a commit with a malformed author line to Git, which lists it", async () => {
    const dir = initRepo("malformed");
    const base = commit(dir, "a.txt", "first");
    // Git splits no name, address or date from a line without an address.
    const malformed = orphanBy(dir, base, "no address", { author: "Nobody 1700000000 +0000" });
    for (const [text, mode, expected] of [
      ["", INCLUDE, "unreachable"],
      ["", ONLY, "unreachable"],
      ["address", INCLUDE, "unreachable"],
      [malformed, INCLUDE, "unreachable"],
      ["nobody", INCLUDE, "absent"],
      ["", { ...INCLUDE, filters: { authors: ["Ada"] } }, "absent"]
    ] as [string, Overrides, string][]) {
      expect(kind(await sameSearch(dir, text, mode, false), malformed), text).toBe(expected);
    }
  }, 120_000);

  it("answers a canceled search with nothing", async () => {
    const dir = initRepo("canceled");
    commit(dir, "a.txt", "first");
    for (const search of [
      reader.deepSearch,
      (input: ReturnType<typeof deepSearchInput>) => deepSearch(input.git, "git", input)
    ]) {
      const before = new AbortController();
      before.abort();
      const during = new AbortController();
      const running = search(deepSearchInput(dir, "", { ...INCLUDE, signal: during.signal }));
      during.abort();
      for (const result of [
        await search(deepSearchInput(dir, "", { ...INCLUDE, signal: before.signal })),
        await running
      ]) {
        expect(result).toMatchObject({ commits: [], error: null });
      }
    }
  }, 120_000);
});
