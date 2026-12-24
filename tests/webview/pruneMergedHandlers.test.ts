// SPDX-License-Identifier: AGPL-3.0-or-later

import { git } from "@tests/backend/helpers";
import {
  clientFor,
  localBranches,
  makeMergedRepo,
  removeFixtures
} from "@tests/backend/mergedFixture";
import { afterEach, describe, expect, it, vi } from "vitest";

import type { AvatarManager } from "@/avatarManager";
import type { GitClient } from "@/backend/gitClient";
import type { Config } from "@/config";
import { registerMessageHandlers } from "@/extension/messageHandler";
import type { RepoManager } from "@/extension/repoManager";
import type { WebviewBridge } from "@/extension/webviewBridge";
import type { ExtensionState } from "@/extensionState";
import type { RepoFileWatcher } from "@/repoFileWatcher";
import type { RequestMessage, ResponseMessage } from "@/types";

afterEach(removeFixtures);

function setup() {
  const repo = makeMergedRepo();
  const handlers = new Map<string, (msg: RequestMessage) => void | Promise<void>>();
  const posts: ResponseMessage[] = [];
  const features: [string, boolean][] = [];
  const bridge = {
    post: (msg: ResponseMessage) => posts.push(msg),
    onMessage: (command: string, handler: (msg: RequestMessage) => void | Promise<void>) => {
      handlers.set(command, handler);
    }
  } as unknown as WebviewBridge;
  registerMessageHandlers(bridge, {
    config: { gitPath: () => "git", backend: () => "git-cli" } as unknown as Config,
    gitClient: { getInstance: () => clientFor(repo) } as unknown as GitClient,
    repoManager: { getRepos: () => ({ [repo]: {} }) } as unknown as RepoManager,
    extensionState: {} as ExtensionState,
    avatarManager: { fetchAvatarImage: vi.fn() } as unknown as AvatarManager,
    repoFileWatcher: { mute: vi.fn(), unmute: vi.fn() } as unknown as RepoFileWatcher,
    telemetry: { logFeature: (name: string, ok: boolean) => features.push([name, ok]) }
  });
  const send = (msg: RequestMessage) => handlers.get(msg.command)?.(msg);
  return { repo, posts, features, send };
}

describe("prune-merged handlers", () => {
  it("answers the query with its request id and repository", async () => {
    const { repo, posts, send } = setup();

    await send({ command: "mergedBranches", requestId: 7, repo, targetBranch: "main" });

    expect(posts).toEqual([
      {
        command: "mergedBranches",
        requestId: 7,
        repo,
        branches: ["feat/one", "feat/two"],
        defaultBranches: [],
        skippedCheckedOut: [],
        error: null
      }
    ]);
  });

  it("answers a full prune with a clean status", async () => {
    const { repo, posts, features, send } = setup();
    const branches = ["feat/one", "feat/two"];

    await send({ command: "pruneMergedBranches", repo, targetBranch: "main", branches });

    expect(posts).toEqual([{ command: "pruneMergedBranches", status: null }]);
    expect(features).toEqual([["pruneMergedBranches", true]]);
    expect(localBranches(repo)).toEqual(["main", "open"]);
  });

  it("answers a partial prune with what is gone and what was kept", async () => {
    const { repo, posts, features, send } = setup();
    git(["checkout", "-q", "feat/one"], repo);
    const branches = ["feat/one", "feat/two"];

    await send({ command: "pruneMergedBranches", repo, targetBranch: "main", branches });

    // feat/two has the merge commit, which HEAD (feat/one) lacks, so Git keeps it too.
    expect(posts).toMatchObject([
      {
        command: "pruneMergedBranches",
        deleted: [],
        failed: [{ branch: "feat/one" }, { branch: "feat/two" }]
      }
    ]);
    expect(features).toEqual([["pruneMergedBranches", false]]);
  });
});
