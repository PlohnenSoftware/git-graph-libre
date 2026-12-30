// SPDX-License-Identifier: AGPL-3.0-or-later

import * as cp from "node:child_process";
import { git, makeRepo, removeDir } from "@tests/backend/helpers";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

import type { AvatarManager } from "@/avatarManager";
import type { GitClient } from "@/backend/gitClient";
import type { Config } from "@/config";
import {
  DEEP_SEARCH_PAGE_SIZE,
  type DeepSearchOpening,
  type DeepSearchSource,
  normalizeDeepSearchFilters
} from "@/deepSearchTabTypes";
import { registerMessageHandlers } from "@/extension/messageHandler";
import type { RepoManager } from "@/extension/repoManager";
import type { WebviewBridge } from "@/extension/webviewBridge";
import type { ExtensionState } from "@/extensionState";
import type { RepoFileWatcher } from "@/repoFileWatcher";
import type { RequestMessage } from "@/types";

/**
 * What the graph's handler feeds the Deep Search tab when nothing replaces it:
 * the panel is swapped out, and the source it was given runs against real Git.
 */
const opened = vi.hoisted(() => ({
  calls: [] as Array<{ opening: DeepSearchOpening; source: DeepSearchSource }>
}));
vi.mock("@/extension/deepSearchTab/deepSearchTabPanel", () => ({
  openDeepSearchTab: (opening: DeepSearchOpening, source: DeepSearchSource) => {
    opened.calls.push({ opening, source });
  }
}));

let repo: string;
const read = (...args: string[]) =>
  cp.execFileSync("git", args, { cwd: repo, encoding: "utf8" }).trim();

beforeAll(() => {
  repo = makeRepo();
});
afterAll(() => removeDir(repo));

describe("the Deep Search tab's default source", () => {
  it("searches the repository and recovers what it finds, HEAD staying put", async () => {
    git(["commit", "--allow-empty", "-m", "needle, abandoned"], repo);
    const lost = read("rev-parse", "HEAD");
    git(["reset", "--hard", "HEAD~1"], repo);
    const head = read("rev-parse", "HEAD");

    const handlers = new Map<string, (msg: RequestMessage) => unknown>();
    registerMessageHandlers(
      {
        post: () => {},
        onMessage: (command: string, handler: (msg: RequestMessage) => unknown) => {
          handlers.set(command, handler);
        }
      } as unknown as WebviewBridge,
      {
        config: {
          backend: () => "git-cli",
          gitPath: () => "git",
          useMailmap: () => false,
          dateType: () => "Author Date"
        } as unknown as Config,
        gitClient: { getInstance: () => ({}), setRepo: vi.fn() } as unknown as GitClient,
        repoManager: {
          getRepos: () => ({ [repo]: { columnWidths: null } })
        } as unknown as RepoManager,
        extensionState: {} as ExtensionState,
        avatarManager: {} as AvatarManager,
        repoFileWatcher: {} as RepoFileWatcher
      }
    );
    const opening = {
      repo,
      query: { text: "needle", includeUnreachable: true, onlyUnreachable: false },
      filters: normalizeDeepSearchFilters({})
    };
    handlers.get("showDeepSearch")?.({ command: "showDeepSearch", ...opening });
    expect(opened.calls.map((call) => call.opening)).toEqual([opening]);

    const { source } = opened.calls[0];
    const search = async () => {
      const page = await source.search(
        { ...opening, offset: 0, pageSize: DEEP_SEARCH_PAGE_SIZE },
        new AbortController().signal
      );
      expect(page.error).toBeNull();
      return page.commits.map(({ hash, unreachable }) => ({ hash, unreachable }));
    };
    expect(await search()).toEqual([{ hash: lost, unreachable: true }]);

    const result = await source.runAction(repo, {
      kind: "createBranch",
      commitHash: lost,
      branchName: "recovered",
      worktreePath: null
    });
    expect(result).toEqual({ error: null });
    expect(read("rev-parse", "HEAD")).toBe(head);
    expect(await search()).toEqual([{ hash: lost, unreachable: false }]);
  });
});
