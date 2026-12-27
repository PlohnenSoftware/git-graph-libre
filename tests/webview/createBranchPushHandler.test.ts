// SPDX-License-Identifier: AGPL-3.0-or-later

import * as cp from "node:child_process";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { AvatarManager } from "@/avatarManager";
import { createSimpleGit, type GitClient } from "@/backend/gitClient";
import type { Config } from "@/config";
import { registerMessageHandlers } from "@/extension/messageHandler";
import type { RepoManager } from "@/extension/repoManager";
import type { WebviewBridge } from "@/extension/webviewBridge";
import type { ExtensionState } from "@/extensionState";
import type { RepoFileWatcher } from "@/repoFileWatcher";
import type { GitRepoState, RequestMessage, ResponseMessage } from "@/types";

const temporaryDirs: string[] = [];
let savedGlobalConfig: string | undefined;
let savedNoSystem: string | undefined;

function tempDir(prefix: string): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  temporaryDirs.push(dir);
  return dir;
}

function runGit(args: string[], cwd: string): string {
  return cp.execFileSync("git", args, { cwd, encoding: "utf8", stdio: "pipe" }).trim();
}

function makeIsolatedRepoWithRemotes() {
  const repo = tempDir("ggl-cb-repo-");
  const origin = tempDir("ggl-cb-origin-");
  const mirror = tempDir("ggl-cb-mirror-");
  const missingRemote = path.join(tempDir("ggl-cb-missing-"), "nonexistent.git");

  runGit(["init", "--bare", "-b", "main"], origin);
  runGit(["init", "--bare", "-b", "main"], mirror);
  runGit(["init", "-b", "main"], repo);
  runGit(["config", "user.email", "test@example.com"], repo);
  runGit(["config", "user.name", "Test User"], repo);
  runGit(["config", "commit.gpgsign", "false"], repo);
  runGit(["config", "tag.gpgsign", "false"], repo);
  fs.writeFileSync(path.join(repo, "file.txt"), "hello\n");
  runGit(["add", "."], repo);
  runGit(["commit", "-m", "initial commit"], repo);
  runGit(["remote", "add", "origin", origin], repo);
  runGit(["remote", "add", "mirror", mirror], repo);
  runGit(["remote", "add", "broken", missingRemote], repo);
  runGit(["push", "-u", "origin", "main"], repo);

  const headHash = runGit(["rev-parse", "HEAD"], repo);
  return { repo, origin, mirror, headHash };
}

function createHandlerHarness(repo: string) {
  const handlers = new Map<
    RequestMessage["command"],
    (msg: RequestMessage) => void | Promise<void>
  >();
  const posts: ResponseMessage[] = [];
  const telemetryEvents: Array<{ feature: string; ok: boolean }> = [];

  const bridge = {
    post: (msg: ResponseMessage) => {
      posts.push(msg);
    },
    onMessage: <T extends RequestMessage["command"]>(
      command: T,
      handler: (msg: Extract<RequestMessage, { command: T }>) => void | Promise<void>
    ) => {
      handlers.set(command, handler as (msg: RequestMessage) => void | Promise<void>);
    }
  } as unknown as WebviewBridge;

  const gitClient = {
    getInstance: () => createSimpleGit({ baseDir: repo, allowWorktreeDirFlag: true }),
    setRepo: vi.fn(),
    setGitPath: vi.fn()
  } as unknown as GitClient;

  const repoStates = new Map<string, GitRepoState>([[repo, { columnWidths: null }]]);
  const repoManager = {
    getRepos: () => Object.fromEntries(repoStates),
    setRepoState: (repoPath: string, state: GitRepoState) => {
      repoStates.set(repoPath, state);
    }
  } as unknown as RepoManager;

  registerMessageHandlers(bridge, {
    config: {
      dateType: () => "Author Date",
      uncommittedFileViewMode: () => "tree",
      hideBranches: () => [],
      showUncommittedChanges: () => false,
      shortHashLength: () => 8,
      gitPath: () => "git",
      useMailmap: () => false,
      showTagRemotes: () => "off",
      backend: () => "git-cli"
    } as unknown as Config,
    gitClient,
    repoManager,
    extensionState: {} as ExtensionState,
    avatarManager: { fetchAvatarImage: vi.fn() } as unknown as AvatarManager,
    repoFileWatcher: {
      mute: vi.fn(),
      unmute: vi.fn(),
      start: vi.fn()
    } as unknown as RepoFileWatcher,
    telemetry: {
      logFeature: (feature: string, ok: boolean) => {
        telemetryEvents.push({ feature, ok });
      }
    }
  });

  return {
    sendCreateBranch: (msg: Extract<RequestMessage, { command: "createBranch" }>) =>
      handlers.get("createBranch")?.(msg),
    posts,
    telemetryEvents
  };
}

function remoteBranchRef(bareRepo: string, branchName: string): string | null {
  try {
    return runGit(["rev-parse", "--verify", `refs/heads/${branchName}`], bareRepo);
  } catch {
    return null;
  }
}

function branchUpstream(repo: string, branchName: string): string | null {
  try {
    return runGit(
      ["rev-parse", "--abbrev-ref", "--symbolic-full-name", `${branchName}@{upstream}`],
      repo
    );
  } catch {
    return null;
  }
}

describe("createBranch message handler with optional remote push targets", () => {
  beforeEach(() => {
    savedGlobalConfig = process.env.GIT_CONFIG_GLOBAL;
    savedNoSystem = process.env.GIT_CONFIG_NOSYSTEM;
    const configDir = tempDir("ggl-cb-gitconfig-");
    const emptyConfig = path.join(configDir, "gitconfig");
    fs.writeFileSync(emptyConfig, "");
    process.env.GIT_CONFIG_GLOBAL = emptyConfig;
    process.env.GIT_CONFIG_NOSYSTEM = "1";
  });

  afterEach(() => {
    if (savedGlobalConfig === undefined) delete process.env.GIT_CONFIG_GLOBAL;
    else process.env.GIT_CONFIG_GLOBAL = savedGlobalConfig;
    if (savedNoSystem === undefined) delete process.env.GIT_CONFIG_NOSYSTEM;
    else process.env.GIT_CONFIG_NOSYSTEM = savedNoSystem;
    for (const dir of temporaryDirs.splice(0)) {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  it("creates only a local branch when pushToRemotes is omitted", async () => {
    const { repo, origin, headHash } = makeIsolatedRepoWithRemotes();
    const { sendCreateBranch, posts, telemetryEvents } = createHandlerHarness(repo);

    await sendCreateBranch({
      command: "createBranch",
      repo,
      branchName: "feat/local-only",
      commitHash: headHash,
      checkout: false
    });

    expect(runGit(["branch", "--list", "feat/local-only"], repo)).toBe("feat/local-only");
    expect(remoteBranchRef(origin, "feat/local-only")).toBeNull();
    expect(branchUpstream(repo, "feat/local-only")).toBeNull();
    expect(posts).toEqual([{ command: "createBranch", status: null }]);
    expect(telemetryEvents).toEqual([{ feature: "createBranch", ok: true }]);
  });

  it("creates and pushes the new branch and sets upstream when setUpstream is true", async () => {
    const { repo, origin, headHash } = makeIsolatedRepoWithRemotes();
    const { sendCreateBranch, posts, telemetryEvents } = createHandlerHarness(repo);

    await sendCreateBranch({
      command: "createBranch",
      repo,
      branchName: "feat/pushed-upstream",
      commitHash: headHash,
      checkout: true,
      pushToRemotes: ["origin"],
      setUpstream: true
    });

    expect(runGit(["rev-parse", "--abbrev-ref", "HEAD"], repo)).toBe("feat/pushed-upstream");
    expect(remoteBranchRef(origin, "feat/pushed-upstream")).toBe(headHash);
    expect(branchUpstream(repo, "feat/pushed-upstream")).toBe("origin/feat/pushed-upstream");
    expect(posts).toEqual([{ command: "createBranch", status: null }]);
    expect(telemetryEvents).toEqual([{ feature: "createBranch", ok: true }]);
    const serializedTelemetry = JSON.stringify(telemetryEvents);
    expect(serializedTelemetry).not.toContain("feat/pushed-upstream");
    expect(serializedTelemetry).not.toContain(repo);
    expect(serializedTelemetry).not.toContain("origin");
  });

  it("pushes without configuring upstream when setUpstream is false", async () => {
    const { repo, origin, headHash } = makeIsolatedRepoWithRemotes();
    const { sendCreateBranch, posts, telemetryEvents } = createHandlerHarness(repo);

    await sendCreateBranch({
      command: "createBranch",
      repo,
      branchName: "feat/pushed-no-upstream",
      commitHash: headHash,
      checkout: false,
      pushToRemotes: ["origin"],
      setUpstream: false
    });

    expect(runGit(["branch", "--list", "feat/pushed-no-upstream"], repo)).toBe(
      "feat/pushed-no-upstream"
    );
    expect(remoteBranchRef(origin, "feat/pushed-no-upstream")).toBe(headHash);
    expect(branchUpstream(repo, "feat/pushed-no-upstream")).toBeNull();
    expect(posts).toEqual([{ command: "createBranch", status: null }]);
    expect(telemetryEvents).toEqual([{ feature: "createBranch", ok: true }]);
  });

  it("sets upstream only on the first remote when pushing to multiple remotes", async () => {
    const { repo, origin, mirror, headHash } = makeIsolatedRepoWithRemotes();
    const { sendCreateBranch, posts } = createHandlerHarness(repo);

    await sendCreateBranch({
      command: "createBranch",
      repo,
      branchName: "feat/multi-remote",
      commitHash: headHash,
      checkout: false,
      pushToRemotes: ["origin", "mirror"],
      setUpstream: true
    });

    expect(remoteBranchRef(origin, "feat/multi-remote")).toBe(headHash);
    expect(remoteBranchRef(mirror, "feat/multi-remote")).toBe(headHash);
    expect(branchUpstream(repo, "feat/multi-remote")).toBe("origin/feat/multi-remote");
    expect(posts).toEqual([{ command: "createBranch", status: null }]);
  });

  it("keeps the newly created local branch and returns pushStatus when pushing fails", async () => {
    const { repo, headHash } = makeIsolatedRepoWithRemotes();
    const { sendCreateBranch, posts, telemetryEvents } = createHandlerHarness(repo);

    await sendCreateBranch({
      command: "createBranch",
      repo,
      branchName: "feat/push-failure",
      commitHash: headHash,
      checkout: true,
      pushToRemotes: ["broken"],
      setUpstream: true
    });

    expect(runGit(["rev-parse", "--abbrev-ref", "HEAD"], repo)).toBe("feat/push-failure");
    expect(runGit(["rev-parse", "feat/push-failure"], repo)).toBe(headHash);
    expect(posts).toHaveLength(1);
    const reply = posts[0];
    expect(reply.command).toBe("createBranch");
    if (reply.command !== "createBranch") throw new Error("Expected createBranch response");
    expect(reply.status).toBeNull();
    expect(typeof reply.pushStatus).toBe("string");
    expect((reply.pushStatus ?? "").length).toBeGreaterThan(0);
    expect(telemetryEvents).toEqual([{ feature: "createBranch", ok: false }]);
    const serializedTelemetry = JSON.stringify(telemetryEvents);
    expect(serializedTelemetry).not.toContain("feat/push-failure");
    expect(serializedTelemetry).not.toContain("broken");
  });

  it("fails without pushing when the branch name already exists locally", async () => {
    const { repo, origin, headHash } = makeIsolatedRepoWithRemotes();
    runGit(["branch", "feat/already-exists"], repo);
    const { sendCreateBranch, posts, telemetryEvents } = createHandlerHarness(repo);

    await sendCreateBranch({
      command: "createBranch",
      repo,
      branchName: "feat/already-exists",
      commitHash: headHash,
      checkout: false,
      pushToRemotes: ["origin"],
      setUpstream: true
    });

    expect(remoteBranchRef(origin, "feat/already-exists")).toBeNull();
    expect(posts).toHaveLength(1);
    const reply = posts[0];
    expect(reply.command).toBe("createBranch");
    if (reply.command !== "createBranch") throw new Error("Expected createBranch response");
    expect(typeof reply.status).toBe("string");
    expect("pushStatus" in reply).toBe(false);
    expect(telemetryEvents).toEqual([{ feature: "createBranch", ok: false }]);
  });
});
