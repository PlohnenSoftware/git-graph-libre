// SPDX-License-Identifier: AGPL-3.0-or-later

import * as fs from "node:fs";
import * as path from "node:path";
import { deepSearchInput } from "@tests/backend/deepSearchInput";
import { git } from "@tests/backend/helpers";
import { commit, initRepo, orphan, orphanBy, removeRepos } from "@tests/backend/hiddenCommitsRepo";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { deepSearch } from "@/backend/queries/deepSearch";
import type { GitCommandRecord } from "@/backend/utils/gitRunner";

/**
 * How the Git CLI side of the Deep Search goes about it. What it finds is held
 * against the engine in `tests/backend/engine/deepSearchParity.test.ts`.
 */

const INCLUDE = { text: "", includeUnreachable: true, onlyUnreachable: false };
const ONLY = { ...INCLUDE, onlyUnreachable: true };

type Overrides = NonNullable<Parameters<typeof deepSearchInput>[2]>;

/** Runs a search and lists the Git commands it took. */
async function traced(dir: string, overrides: Overrides, gitPath = "git") {
  const records: GitCommandRecord[] = [];
  const input = deepSearchInput(dir, "", {
    record: (entry) => records.push(entry),
    ...overrides
  });
  const found = await deepSearch(input.git, gitPath, input);
  return { found, records, labels: records.map((entry) => entry.label) };
}

/** Takes a commit out of the object database. */
function lose(dir: string, hash: string): void {
  fs.rmSync(path.join(dir, ".git/objects", hash.slice(0, 2), hash.slice(2)), { force: true });
}

afterAll(removeRepos);

describe("deepSearch through the Git CLI", () => {
  let dir: string;

  beforeAll(() => {
    dir = initRepo("cli-search");
    const base = commit(dir, "a.txt", "first");
    orphan(dir, base, "lost");
    git(["update-ref", "refs/tool/one", orphan(dir, base, "held by a tool")], dir);
  }, 60_000);

  it("looks for hidden commits only when they are asked for", async () => {
    const plain = await traced(dir, {});
    expect(plain.found.commits.map((entry) => entry.message)).toEqual(["first"]);
    for (const label of ["fsck", "reflog", "otherRefs", "objects"]) {
      expect(plain.labels).not.toContain(`deepSearch.${label}`);
    }
    // And does not walk the history when nothing else is.
    const only = await traced(dir, { query: ONLY });
    expect(only.labels).toContain("deepSearch.fsck");
    expect(only.labels).not.toContain("deepSearch.log");
    expect(only.found.commits.map((entry) => entry.message).sort()).toEqual([
      "held by a tool",
      "lost"
    ]);
  }, 60_000);

  it("lists the object database again only when something changed", async () => {
    const own = initRepo("cli-cache");
    const first = commit(own, "a.txt", "first");
    const scans = async () => {
      const { labels, found } = await traced(own, { query: ONLY });
      return [labels.includes("deepSearch.fsck"), found.commits.length];
    };
    expect(await scans()).toEqual([true, 0]);
    expect(await scans()).toEqual([false, 0]);
    const added = orphan(own, first, "lost");
    expect(await scans()).toEqual([true, 1]);
    expect(await scans()).toEqual([false, 1]);
    git(["branch", "found", added], own);
    expect(await scans()).toEqual([true, 0]);
  }, 60_000);

  it("stops reading the history once a page is full", async () => {
    const own = initRepo("cli-page");
    for (const name of ["one", "two", "three"]) commit(own, "a.txt", name);
    const { found } = await traced(own, { pageSize: 1, offset: 1 });
    expect(found.commits.map((entry) => entry.message)).toEqual(["two"]);
    expect(found.hasMore).toBe(true);
  }, 60_000);

  it("keeps the history's matches when the hidden commits cannot be read", async () => {
    const own = initRepo("cli-broken");
    const first = commit(own, "a.txt", "first");
    const gone = orphan(own, first, "gone");
    git(["update-ref", "refs/tool/one", orphan(own, gone, "held by a tool")], own);
    lose(own, gone);
    const { found } = await traced(own, { query: INCLUDE });
    expect(found.commits.map((entry) => entry.hash)).toEqual([first]);
    expect(found.error).toContain(gone);
  }, 60_000);

  it("says why when Git cannot be started", async () => {
    const { found } = await traced(dir, {}, "no-such-git");
    expect(found.commits).toEqual([]);
    expect(found.error).toContain("ENOENT");
  }, 60_000);

  it("says nothing about the reflog when Git cannot read it", async () => {
    const own = initRepo("cli-reflog");
    commit(own, "a.txt", "first");
    const gone = commit(own, "a.txt", "below");
    const above = commit(own, "a.txt", "above");
    git(["reset", "-q", "--hard", "HEAD~2"], own);
    lose(own, gone);
    const { found } = await traced(own, { query: INCLUDE });
    expect(found.commits.find((entry) => entry.hash === above)).toMatchObject({
      unreachable: true,
      inReflog: null
    });
  }, 60_000);

  it("takes a commit without a readable date for the oldest, as Git does", async () => {
    const own = initRepo("undated");
    const first = commit(own, "a.txt", "first");
    const older = orphan(own, first, "older");
    const undated = orphanBy(own, first, "undated", { committer: "Nobody 1700000000 +0000" });
    const newer = orphan(own, first, "newer");
    const { found } = await traced(own, { query: INCLUDE });
    expect(found.commits.map((entry) => entry.hash)).toEqual([newer, older, first, undated]);
    expect(found.commits.at(-1)?.date).toBe(0);
  }, 60_000);

  it("cancels the scan of the object database", async () => {
    const canceled = new AbortController();
    const records: GitCommandRecord[] = [];
    const input = deepSearchInput(dir, "", {
      query: ONLY,
      signal: canceled.signal,
      record: (entry) => {
        records.push(entry);
        // The last read before the scan.
        if (entry.label === "deepSearch.objects") canceled.abort();
      }
    });
    commit(dir, "a.txt", "a change, so that no earlier scan is good enough");
    const found = await deepSearch(input.git, "git", input);
    expect(found).toMatchObject({ commits: [], error: null });
    expect(records.find((entry) => entry.label === "deepSearch.fsck")?.success).not.toBe(true);
  }, 60_000);
});
