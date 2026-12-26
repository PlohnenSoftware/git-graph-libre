// SPDX-License-Identifier: AGPL-3.0-or-later

import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { git, gitPath, makeRepo, removeDir } from "@tests/backend/helpers";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

vi.mock("vscode", () => ({
  workspace: { workspaceFolders: undefined }
}));

import type { Config } from "@/config";
import { registerMessageHandlers } from "@/extension/messageHandler";
import { buildRepoLayout, orderRepos } from "@/extension/repoLayout";
import { createRepoManager, type RepoManager } from "@/extension/repoManager";
import type { WebviewBridge } from "@/extension/webviewBridge";
import type { GitRepoSet, RepoOrder, RequestMessage } from "@/types";
import { buildRepoOptions } from "@/webview/repoOptions";

// RM6: the order of the repository list. Plain paths need no folder on disk;
// worktrees do, and live under a temporary directory of this file.

function repoSet(...paths: string[]): GitRepoSet {
  return Object.fromEntries(paths.map((repo) => [repo, { columnWidths: null }]));
}

function ordered(repos: GitRepoSet, order: RepoOrder, lastOpened: Record<string, number> = {}) {
  return Object.keys(orderRepos(repos, order, lastOpened));
}

/** The rows of the dropdown, as the page builds them from what the host sends. */
function rows(repos: GitRepoSet, order: RepoOrder, lastOpened: Record<string, number> = {}) {
  const sorted = orderRepos(repos, order, lastOpened);
  const labels = { detached: "detached", outsideWorkspace: "outside", bareRepository: "bare" };
  const layout = buildRepoLayout(Object.keys(sorted), new Map(), []);
  return buildRepoOptions(sorted, layout, labels).map(
    (row) => `${"  ".repeat(row.indentLevel ?? 0)}${row.value}`
  );
}

describe("orderRepos", () => {
  it("sorts by the full path by default, whatever the names are", () => {
    const repos = repoSet("/w/b/alpha", "/w/a/zulu");
    repos["/w/b/alpha"].displayName = "first";

    expect(ordered(repos, "path", { "/w/b/alpha": 5 })).toEqual(["/w/a/zulu", "/w/b/alpha"]);
  });

  it("sorts names without case and with numbers as numbers", () => {
    const repos = repoSet("/w/1/app10", "/w/2/Beta", "/w/3/app2", "/w/4/alpha");

    expect(ordered(repos, "name")).toEqual(["/w/4/alpha", "/w/3/app2", "/w/1/app10", "/w/2/Beta"]);
  });

  it("sorts by the name the list shows, then by path", () => {
    const repos = repoSet("/w/b/tool", "/w/a/Tool", "/w/c/zzz", "/w/d/blank");
    repos["/w/c/zzz"].displayName = "Aardvark";
    repos["/w/d/blank"].displayName = "   ";

    expect(ordered(repos, "name")).toEqual(["/w/c/zzz", "/w/d/blank", "/w/a/Tool", "/w/b/tool"]);
  });

  it("puts the repository opened last first and keeps the others by path", () => {
    const repos = repoSet("/w/a", "/w/b", "/w/c", "/w/d");

    expect(ordered(repos, "lastUsed", { "/w/b": 10, "/w/c": 20 })).toEqual([
      "/w/c",
      "/w/a",
      "/w/b",
      "/w/d"
    ]);
  });

  it("keeps the order by path when nothing was opened yet", () => {
    expect(ordered(repoSet("/w/b", "/w/a"), "lastUsed")).toEqual(["/w/a", "/w/b"]);
  });

  it("keeps nested repositories below their repository, in path order", () => {
    const repos = repoSet("/w/zeta", "/w/zeta/b", "/w/zeta/a", "/w/zeta/a/deep", "/w/alpha");
    const block = ["/w/zeta", "  /w/zeta/a", "    /w/zeta/a/deep", "  /w/zeta/b"];

    expect(rows(repos, "path")).toEqual(["/w/alpha", ...block]);
    expect(rows(repos, "name")).toEqual(["/w/alpha", ...block]);
    // Opening a nested repository moves its whole group, not the member.
    expect(rows(repos, "lastUsed", { "/w/zeta/b": 1 })).toEqual([...block, "/w/alpha"]);
  });

  it("does not let a nested repository's name split its group", () => {
    const repos = repoSet("/w/b", "/w/b/aaa", "/w/c");

    expect(rows(repos, "name")).toEqual(["/w/b", "  /w/b/aaa", "/w/c"]);
  });
});

describe("orderRepos with worktrees", () => {
  let scratch: string;
  const created: string[] = [];
  const savedGlobal = process.env.GIT_CONFIG_GLOBAL;

  beforeAll(() => {
    scratch = gitPath(fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "ngg-order-"))));
    created.push(scratch);
    fs.writeFileSync(`${scratch}/gitconfig`, "");
    process.env.GIT_CONFIG_GLOBAL = `${scratch}/gitconfig`;
  });

  afterAll(() => {
    if (savedGlobal === undefined) delete process.env.GIT_CONFIG_GLOBAL;
    else process.env.GIT_CONFIG_GLOBAL = savedGlobal;
    for (const dir of created) removeDir(dir);
  });

  it("keeps a sibling worktree below its main worktree", () => {
    const source = makeRepo();
    created.push(source);
    const main = `${scratch}/zulu`;
    const linked = `${scratch}/aaa-worktree`;
    const other = `${scratch}/mike`;
    git(["clone", "-q", source, main], scratch);
    git(["worktree", "add", "-q", "-b", "side", linked], main);
    git(["init", "-q", other], scratch);
    const repos = repoSet(main, linked, other);
    const block = [main, `  ${linked}`];

    expect(rows(repos, "name")).toEqual([other, ...block]);
    expect(rows(repos, "lastUsed", { [linked]: 1 })).toEqual([...block, other]);
    expect(rows(repos, "lastUsed", { [other]: 1 })).toEqual([other, ...block]);
  });

  it("orders the worktrees of a bare repository as one group, by the header's name", () => {
    const source = makeRepo();
    created.push(source);
    const bare = `${scratch}/alpha.git`;
    const first = `${scratch}/trees/x-one`;
    const second = `${scratch}/trees/y-two`;
    const other = `${scratch}/bravo`;
    git(["clone", "-q", "--bare", source, bare], scratch);
    git(["worktree", "add", "-q", "-b", "one", first], bare);
    git(["worktree", "add", "-q", "-b", "two", second], bare);
    git(["init", "-q", other], scratch);
    const repos = repoSet(first, second, other);
    const block = [bare, `  ${first}`, `  ${second}`];

    expect(rows(repos, "name")).toEqual([...block, other]);
    expect(rows(repos, "lastUsed", { [other]: 1 })).toEqual([other, ...block]);
    expect(rows(repos, "lastUsed", { [second]: 1 })).toEqual([...block, other]);
  });
});

function makeManager(initialRepos: GitRepoSet, order: { current: RepoOrder }) {
  const store = { lastOpened: {} as Record<string, number>, saves: 0 };
  const extensionState = {
    getRepos: () => ({ ...initialRepos }),
    saveRepos: () => {},
    getRepoLastOpened: () => ({ ...store.lastOpened }),
    saveRepoLastOpened: (lastOpened: Record<string, number>) => {
      store.lastOpened = { ...lastOpened };
      store.saves++;
    }
  };
  const config = { gitPath: () => "git", repositoryOrder: () => order.current };
  const manager = createRepoManager(
    extensionState as never,
    { setNumRepos: () => {} } as never,
    config as never
  );
  return { manager, store };
}

describe("repoManager repository order", () => {
  const initial = repoSet("/w/a", "/w/b", "/w/c");

  it("does not send the list when a repository is opened, and uses the new order next time", () => {
    const { manager } = makeManager(initial, { current: "lastUsed" });
    const sent: string[][] = [];
    manager.registerViewCallback((repos) => sent.push(Object.keys(repos)));

    manager.markRepoOpened("/w/c");
    expect(sent).toEqual([]);
    manager.sendRepos();
    manager.markRepoOpened("/w/b");
    manager.sendRepos();

    expect(sent).toEqual([
      ["/w/c", "/w/a", "/w/b"],
      ["/w/b", "/w/a", "/w/c"]
    ]);
  });

  it("reads the setting live, and knows what was opened before it was chosen", () => {
    const order: { current: RepoOrder } = { current: "path" };
    const { manager } = makeManager(initial, order);
    manager.markRepoOpened("/w/b");
    expect(Object.keys(manager.getRepos())).toEqual(["/w/a", "/w/b", "/w/c"]);

    order.current = "lastUsed";

    expect(Object.keys(manager.getRepos())).toEqual(["/w/b", "/w/a", "/w/c"]);
  });

  it("saves only when another repository becomes the last one, and ignores unknown ones", () => {
    const { manager, store } = makeManager(initial, { current: "lastUsed" });

    manager.markRepoOpened("");
    manager.markRepoOpened("/w/unknown");
    expect(store.saves).toBe(0);
    manager.markRepoOpened("/w/a");
    manager.markRepoOpened("/w/a");
    expect(store.saves).toBe(1);
    manager.markRepoOpened("/w/b");

    expect(store.saves).toBe(2);
    expect(store.lastOpened["/w/b"]).toBeGreaterThan(store.lastOpened["/w/a"]);
  });

  it("leaves no entry behind for a repository that is gone", () => {
    const { manager, store } = makeManager(initial, { current: "lastUsed" });
    manager.markRepoOpened("/w/a");
    manager.markRepoOpened("/w/c");

    manager.removeRepo("/w/c");

    expect(Object.keys(store.lastOpened)).toEqual(["/w/a"]);
    expect(Object.keys(manager.getRepos())).toEqual(["/w/a", "/w/b"]);
  });

  it("passes over a hidden repository without forgetting when it was opened", () => {
    const { manager, store } = makeManager(initial, { current: "lastUsed" });
    manager.markRepoOpened("/w/b");
    manager.markRepoOpened("/w/c");

    manager.setRepoUnavailable("/w/c");

    expect(Object.keys(manager.getRepos())).toEqual(["/w/b", "/w/a"]);
    expect(Object.keys(store.lastOpened)).toContain("/w/c");
  });
});

describe("selectRepo", () => {
  it("notes the repository the graph shows as opened", async () => {
    const handlers = new Map<string, (msg: RequestMessage) => unknown>();
    const markRepoOpened = vi.fn();
    const bridge = {
      post: () => {},
      onMessage: (command: string, handler: (msg: RequestMessage) => unknown) => {
        handlers.set(command, handler);
      }
    } as unknown as WebviewBridge;
    registerMessageHandlers(bridge, {
      config: {} as Config,
      gitClient: { setRepo: vi.fn() } as never,
      repoManager: { markRepoOpened } as unknown as RepoManager,
      extensionState: { setLastActiveRepo: vi.fn() } as never,
      avatarManager: {} as never,
      repoFileWatcher: { start: vi.fn() } as never
    });

    await handlers.get("selectRepo")?.({ command: "selectRepo", repo: "/w/a" });

    expect(markRepoOpened).toHaveBeenCalledWith("/w/a");
  });
});
