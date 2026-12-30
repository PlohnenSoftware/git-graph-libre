// SPDX-License-Identifier: AGPL-3.0-or-later

import * as path from "node:path";

import { describe, expect, it, vi } from "vitest";

import { loadEngineAddon } from "@/backend/engine/addon";
import { buildLoadCommitsOptions } from "@/backend/engine/commits";
import { buildDeepSearchOptions } from "@/backend/engine/deepSearch";
import { createSimpleGit } from "@/backend/gitClient";
import { deepSearch } from "@/backend/queries/deepSearch";
import { loadFileHistory } from "@/backend/queries/fileHistory";
import { loadCommits } from "@/backend/queries/loadCommits";
import { loadRepoInfo } from "@/backend/queries/loadRepoInfo";

import { git } from "../helpers";
import { checkpointRefs, put, read, restore, save } from "./checkpointFixture";
import { commit, gglJson, isolate, newRepo, tempDir, trust } from "./fixture";

/**
 * The ref of a checkpoint in every view that shows "all refs". No view filters
 * it: it leads to a tree, and what these walk are commits. These tests notice
 * when that stops being true for one of them.
 */

vi.mock("@/l10n", () => ({ t: (key: string) => key }));

isolate();

const LOAD = {
  branchName: "",
  maxCommits: 100,
  showRemoteBranches: true,
  showStashes: true,
  hard: false,
  dateType: "Author Date" as const,
  showUncommittedChanges: false
};
/** A Deep Search of everything, hidden commits included. */
function search(repo: string, text: string) {
  return {
    repo,
    query: { text, includeUnreachable: true, onlyUnreachable: false },
    filters: {
      showRemoteBranches: true,
      hiddenRemotes: [],
      showTags: true,
      branches: null,
      authors: null,
      tags: null
    },
    offset: 0,
    pageSize: 50,
    dateType: "Author Date" as const,
    signal: new AbortController().signal
  };
}

/** Commits on two branches, a tag, a stash, a commit only a reflog knows, and present work. */
function repoWithEverything(): string {
  const repo = newRepo();
  // Git writes a history for our ref too with this, unless it is told not to.
  git(["config", "core.logAllRefUpdates", "always"], repo);
  commit(repo, "one.txt", "1", "first text");
  git(["tag", "v1"], repo);
  git(["checkout", "-q", "-b", "side"], repo);
  commit(repo, "side.txt", "2", "side text");
  commit(repo, "lost.txt", "3", "lost text");
  git(["reset", "-q", "--hard", "HEAD~1"], repo);
  put(repo, "one.txt", "stashed");
  git(["stash", "-q"], repo);
  put(repo, "one.txt", "text that only the checkpoint has");
  put(repo, "untracked.txt", "text");
  git(["add", "one.txt"], repo);
  return repo;
}

/** What Git itself calls "all". */
function gitViews(repo: string) {
  return {
    log: read(repo, "log", "--all", "--format=%H %D"),
    reflog: read(repo, "log", "--reflog", "--format=%H"),
    objects: read(repo, "log", "--all", "--format=%H", "-S", "only the checkpoint has"),
    shortlog: read(repo, "shortlog", "-sne", "--all"),
    branches: read(repo, "branch", "--all"),
    tags: read(repo, "tag")
  };
}

async function views(repo: string) {
  const client = createSimpleGit(repo);
  const context = { repo, gitPath: "git" };
  const history = { filePath: "one.txt", limit: 50, includeLoadCount: true };
  const [graph, everything, info, byText, byHash, file] = [
    await loadCommits(client, { ...LOAD, ...context }),
    await loadCommits(client, {
      ...LOAD,
      ...context,
      includeReflog: true,
      includeUnreachableCommits: true
    }),
    await loadRepoInfo(client, context),
    await deepSearch(client, "git", search(repo, "text")),
    await deepSearch(
      client,
      "git",
      search(
        repo,
        read(repo, "for-each-ref", "--format=%(objectname)", "refs/ggl/").trim() || "0000000"
      )
    ),
    await loadFileHistory(client, repo, history)
  ];
  for (const { error } of [graph, everything, info, byText, file]) expect(error).toBeNull();
  expect(byHash.commits).toEqual([]);
  return { ...gitViews(repo), graph, everything, info, byText, file };
}

/** The same through the command of the agents. */
async function answers(repo: string) {
  const asked = [
    ["search", "text"],
    ["lost"],
    ["brief"],
    ["check", "reset", "--target", "HEAD~1", "--mode", "hard"]
  ];
  const found: unknown[] = [];
  for (const argv of asked) {
    const { envelope } = await gglJson(argv, repo);
    expect(envelope.error, argv.join(" ")).toBeNull();
    found.push([envelope.data, envelope.limits]);
  }
  return found;
}

describe("the ref of a checkpoint", () => {
  it("is in no view of the graph and in no answer", async () => {
    const repo = repoWithEverything();
    await trust(repo);
    const before = [await views(repo), await answers(repo)];
    const id = await save(repo, "text of a label");
    await restore(repo, id);
    expect(checkpointRefs(repo)).toHaveLength(2);
    expect([await views(repo), await answers(repo)]).toEqual(before);
  });

  const addon = loadEngineAddon();

  it.skipIf(addon === null)("is in nothing that the engine shows", async () => {
    if (addon === null) return;
    const repo = repoWithEverything();
    const shown = () =>
      Promise.all([
        addon.loadCommits(repo, buildLoadCommitsOptions(LOAD)),
        addon.loadRepoInfo(repo, JSON.stringify({ showStashes: true })),
        addon.deepSearchPage(repo, buildDeepSearchOptions(search(repo, "text")), 1),
        addon.authorStats?.(repo),
        addon.activityHeatmap?.(repo)
      ]);
    // The rows of a map have no order.
    const sorted = async () =>
      (await shown()).map((text) => [...(text ?? "").split(/(?<=\}),/)].sort().join("\n"));
    const before = await sorted();
    await save(repo, "text of a label");
    expect(checkpointRefs(repo)).toHaveLength(1);
    expect(await sorted()).toEqual(before);
  });

  it("is published by a mirror push, and by no other", async () => {
    const repo = repoWithEverything();
    const [mirror, plain] = [tempDir(), tempDir()];
    for (const dir of [mirror, plain]) git(["init", "-q", "--bare", dir], repo);
    await save(repo);
    git(["push", "-q", "--mirror", mirror], repo);
    git(["push", "-q", "--all", plain], repo);
    git(["push", "-q", "--tags", plain], repo);
    // This is what the README and the dialog warn about.
    expect(checkpointRefs(mirror)).toHaveLength(1);
    expect(checkpointRefs(plain)).toEqual([]);
    const clone = path.join(tempDir(), "clone");
    git(["clone", "-q", repo, clone], repo);
    expect(checkpointRefs(clone)).toEqual([]);
  });
});
