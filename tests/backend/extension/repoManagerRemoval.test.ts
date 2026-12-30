// SPDX-License-Identifier: AGPL-3.0-or-later

import { describe, expect, it, vi } from "vitest";

vi.mock("vscode", () => ({
  workspace: { workspaceFolders: undefined }
}));

import { createRepoManager } from "@/extension/repoManager";
import type { GitRepoSet } from "@/types";

// Slice F1-08: a tab bound to a repository closes when it leaves the list,
// through the removal hook every removal path funnels into.

function makeManager(initialRepos: GitRepoSet = {}) {
  const store = { repos: { ...initialRepos } as GitRepoSet };
  const extensionState = {
    getRepos: () => store.repos,
    getRepoLastOpened: () => ({}),
    saveRepoLastOpened: () => {},
    saveRepos: (repos: GitRepoSet) => {
      store.repos = repos;
    }
  };
  const statusBar = { setNumRepos: () => {} };
  const config = { gitPath: () => "git", backend: () => "cli", repositoryOrder: () => "path" };
  const manager = createRepoManager(extensionState as never, statusBar as never, config as never);
  return { manager, store };
}

describe("repoManager removal hook (F1-08)", () => {
  it("names the removed repository, and nothing else triggers it", () => {
    const { manager } = makeManager({
      "/ws/a": { columnWidths: null },
      "/ws/b": { columnWidths: null }
    });
    const removed: string[] = [];
    manager.registerRepoRemovedCallback((repo) => removed.push(repo));
    manager.addRepo("/ws/c");
    manager.sendRepos();
    expect(removed).toEqual([]);
    manager.removeRepo("/ws/a");
    expect(removed).toEqual(["/ws/a"]);
    manager.removeRepo("/ws/b");
    expect(removed).toEqual(["/ws/a", "/ws/b"]);
  });

  it("fires for every repository a folder removal drops", () => {
    const { manager } = makeManager({
      "/ws/a": { columnWidths: null },
      "/ws/a/nested": { columnWidths: null },
      "/ws/b": { columnWidths: null }
    });
    const removed: string[] = [];
    manager.registerRepoRemovedCallback((repo) => removed.push(repo));
    manager.removeReposWithinFolder("/ws/a");
    expect(removed.toSorted()).toEqual(["/ws/a", "/ws/a/nested"]);
  });

  it("tells every open tab, and stays silent for one that deregistered", () => {
    const { manager } = makeManager({
      "/ws/a": { columnWidths: null },
      "/ws/b": { columnWidths: null }
    });
    const first: string[] = [];
    const second: string[] = [];
    // A tab deregisters itself while it closes, in the middle of the round.
    const closing = (repo: string) => {
      first.push(repo);
      manager.deregisterRepoRemovedCallback(closing);
    };
    manager.registerRepoRemovedCallback(closing);
    manager.registerRepoRemovedCallback((repo) => second.push(repo));
    manager.removeRepo("/ws/a");
    expect(first).toEqual(["/ws/a"]);
    expect(second).toEqual(["/ws/a"]);
    manager.removeRepo("/ws/b");
    expect(first).toEqual(["/ws/a"]);
    expect(second).toEqual(["/ws/a", "/ws/b"]);
  });
});

describe("repoManager state hook", () => {
  it("names the repository whose settings were saved, once they can be read", () => {
    const { manager } = makeManager({ "/ws/a": { columnWidths: null } });
    const seen: unknown[] = [];
    const follow = (repo: string) =>
      seen.push([repo, manager.getKnownRepos()[repo].includeOtherRefs]);
    manager.registerRepoStateCallback(follow);
    manager.setRepoState("/ws/a", { columnWidths: null, includeOtherRefs: "enabled" });
    expect(seen).toEqual([["/ws/a", "enabled"]]);
    manager.deregisterRepoStateCallback(follow);
    manager.setRepoState("/ws/a", { columnWidths: null });
    expect(seen).toHaveLength(1);
  });
});
