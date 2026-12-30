// SPDX-License-Identifier: AGPL-3.0-or-later

import * as cp from "node:child_process";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { git, makeRepo } from "@tests/backend/helpers";
import {
  ConfigurationTarget,
  clipboardWrites,
  commands,
  configurationGlobalValues,
  configurationUpdateErrors,
  configurationUpdates,
  createdTerminals,
  executedCommands,
  openDialogResults,
  openedExternalUris,
  openedTextDocuments,
  resetVscodeMock,
  saveDialogResults,
  setConfigurationValue,
  shownSaveDialogs,
  shownTextDocuments,
  shownWarningMessages,
  unregisteredConfigurationKeys,
  warningMessageResults
} from "@tests/webview/__mocks__/vscode";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type * as vscode from "vscode";
import type { AvatarManager } from "@/avatarManager";
import { createSimpleGit, type GitClient } from "@/backend/gitClient";
import { setOperationLog, traceRequest } from "@/backend/utils/operationLog";
import type { BlameOpenTarget } from "@/blameTabTypes";
import type { Config } from "@/config";
import { type DeepSearchOpening, normalizeDeepSearchFilters } from "@/deepSearchTabTypes";
import { decodeDiffDocUri } from "@/diffDocProvider";
import type { DiffTabRequest } from "@/diffTabTypes";
import { registerMessageHandlers } from "@/extension/messageHandler";
import type { RepoManager } from "@/extension/repoManager";
import type { WebviewBridge } from "@/extension/webviewBridge";
import type { ExtensionState } from "@/extensionState";
import type { RepoFileWatcher } from "@/repoFileWatcher";
import type { GitRepoState, RequestMessage, ResponseMessage } from "@/types";

let repo: string;

beforeAll(() => {
  repo = makeRepo();
});

/**
 * Writes a tag object carrying a PGP signature block without needing a GPG key,
 * the same trick the loadCommits signed-tag suite uses: `%(contents:signature)`
 * keys off the block, not off a valid signature.
 */
function createSignatureBearingTag(dir: string, tagName: string, target: string) {
  const tagHash = cp
    .execFileSync("git", ["mktag"], {
      cwd: dir,
      input: [
        `object ${cp.execFileSync("git", ["rev-parse", target], { cwd: dir }).toString().trim()}`,
        "type commit",
        `tag ${tagName}`,
        "tagger T <t@t.com> 1700000000 +0000",
        "",
        "signed release",
        "-----BEGIN PGP SIGNATURE-----",
        "",
        "aGVsbG8gd29ybGQK",
        "=abcd",
        "-----END PGP SIGNATURE-----",
        ""
      ].join("\n")
    })
    .toString()
    .trim();
  git(["update-ref", `refs/tags/${tagName}`, tagHash], dir);
}

afterAll(() => {
  fs.rmSync(repo, { recursive: true, force: true });
});

describe("registerMessageHandlers", () => {
  function registerHandlersForTest(
    activeRepo = repo,
    options: {
      extensionPath?: string;
      diffTabAvailable?: boolean;
      statsTabAvailable?: boolean;
      showTagRemotes?: "off" | "origin" | "all";
      postFails?: boolean;
    } = {}
  ) {
    const telemetryEvents: Array<{ feature: string; ok: boolean }> = [];
    const consentPrompts: number[] = [];
    const openedDiffTabs: DiffTabRequest[] = [];
    const openedReflogTabs: string[] = [];
    const openedDeepSearches: DeepSearchOpening[] = [];
    const openedStatsTabs: string[] = [];
    const openedBlameTabs: BlameOpenTarget[] = [];
    const handlers = new Map<
      RequestMessage["command"],
      (msg: RequestMessage) => void | Promise<void>
    >();
    const posts: ResponseMessage[] = [];
    const outputLines: string[] = [];
    const bridge = {
      post: (msg: ResponseMessage) => {
        posts.push(msg);
        // A disposed webview rejects its posts.
        return options.postFails ? Promise.reject(new Error("Webview is disposed")) : undefined;
      },
      onMessage: <T extends RequestMessage["command"]>(
        command: T,
        handler: (msg: Extract<RequestMessage, { command: T }>) => void | Promise<void>
      ) => {
        handlers.set(command, handler as (msg: RequestMessage) => void | Promise<void>);
      }
    } as unknown as WebviewBridge;
    const gitClient = {
      getInstance: () => createSimpleGit({ baseDir: activeRepo, allowWorktreeDirFlag: true }),
      setRepo: vi.fn(),
      setGitPath: vi.fn()
    } as unknown as GitClient;

    const repoStates = new Map<string, GitRepoState>([[activeRepo, { columnWidths: null }]]);
    const repoManager = {
      getRepos: () => Object.fromEntries(repoStates),
      setRepoState: (repoPath: string, state: unknown) => {
        repoStates.set(repoPath, state as { columnWidths: null });
      }
    } as unknown as RepoManager;
    const repoFileWatcher = {
      mute: vi.fn(),
      unmute: vi.fn(),
      start: vi.fn()
    } as unknown as RepoFileWatcher;

    const registered = registerMessageHandlers(bridge, {
      config: {
        dateType: () => "Author Date",
        // Read by the uncommittedDetails route to decide the folder-tree
        // telemetry signal. This mock is untyped, so a missing accessor is
        // invisible to tsc and fails at runtime instead.
        uncommittedFileViewMode: () => "tree",
        hideBranches: () => [],
        showUncommittedChanges: () => false,
        shortHashLength: () => 4,
        gitPath: () => "git",
        useMailmap: () => false,
        showTagRemotes: () => options.showTagRemotes ?? "all",
        // Pinned to the CLI: the engine routing lives in the reader and
        // parity suites, not in these route-shape tests.
        backend: () => "git-cli"
      } as unknown as Config,
      gitClient,
      repoManager,
      extensionState: {} as ExtensionState,
      avatarManager: { fetchAvatarImage: vi.fn() } as unknown as AvatarManager,
      repoFileWatcher,
      extensionPath: options.extensionPath,
      outputChannel: {
        appendLine: (line: string) => outputLines.push(line)
      },
      telemetry: {
        logFeature: (feature: string, ok: boolean) => {
          telemetryEvents.push({ feature, ok });
        }
      },
      telemetryConsentPrompt: {
        promptIfUnset: () => {
          consentPrompts.push(Date.now());
          return Promise.resolve();
        }
      },
      // The tab itself is captured, never opened: these tests pin the
      // request the handler builds and the fallback when it cannot be fed.
      openDiffTab: (request: DiffTabRequest) => {
        openedDiffTabs.push(request);
      },
      openReflogTab: (repoPath: string) => {
        openedReflogTabs.push(repoPath);
      },
      openDeepSearchTab: (opening: DeepSearchOpening) => {
        openedDeepSearches.push(opening);
      },
      openStatsTab: (repoPath: string) => {
        openedStatsTabs.push(repoPath);
      },
      openBlameTab: (target: BlameOpenTarget) => {
        openedBlameTabs.push(target);
      },
      isDiffTabAvailable: () => options.diffTabAvailable ?? true,
      isStatsTabAvailable: () => options.statsTabAvailable ?? true
    });

    return {
      registered,
      handlers,
      posts,
      outputLines,
      repoStates,
      repoFileWatcher,
      telemetryEvents,
      consentPrompts,
      openedDiffTabs,
      openedReflogTabs,
      openedDeepSearches,
      openedStatsTabs,
      openedBlameTabs
    };
  }

  // runAction is the chokepoint the whole action surface funnels through,
  // so one call there instruments every context-menu item, dialog, and toolbar
  // action at once.
  it("records a feature event with the outcome for a successful action", async () => {
    const { handlers, telemetryEvents } = registerHandlersForTest();

    await handlers.get("addTag")?.({
      command: "addTag",
      repo,
      tagName: "v9.9.9-telemetry",
      commitHash: "HEAD",
      lightweight: true
    } as RequestMessage);

    expect(telemetryEvents).toEqual([{ feature: "addTag", ok: true }]);
  });

  it("records ok:false when an action throws", async () => {
    const { handlers, telemetryEvents } = registerHandlersForTest();

    await handlers.get("deleteTag")?.({
      command: "deleteTag",
      repo,
      tagName: "definitely-not-a-real-tag"
    } as RequestMessage);

    expect(telemetryEvents).toEqual([{ feature: "deleteTag", ok: false }]);
  });

  // The payload is in scope at the chokepoint and carries repository paths,
  // branch names, and commit hashes. Only the command name may be sent.
  it("never sends the action payload", async () => {
    const { handlers, telemetryEvents } = registerHandlersForTest();

    await handlers.get("deleteTag")?.({
      command: "deleteTag",
      repo,
      tagName: "acme-corp-release"
    } as RequestMessage);

    const serialized = JSON.stringify(telemetryEvents);
    expect(serialized).not.toContain("acme-corp-release");
    expect(serialized).not.toContain(repo);
    expect(Object.keys(telemetryEvents[0])).toEqual(["feature", "ok"]);
  });

  // Set now on the consent screen. That screen replaces the graph while the
  // question is open, so without this route a dismissed notification would
  // leave the user with nothing to click.
  it("re-opens the consent notification for the consent screen's button", async () => {
    const { handlers, consentPrompts, posts, telemetryEvents } = registerHandlersForTest();

    await handlers.get("showTelemetryConsent")?.({
      command: "showTelemetryConsent"
    } as RequestMessage);

    expect(consentPrompts).toHaveLength(1);
    // Not an action: nothing to answer, and nothing to report about a request
    // made while telemetry is by definition off.
    expect(posts).toEqual([]);
    expect(telemetryEvents).toEqual([]);
  });

  // The status indicator's popup asks when a hover begins. The answer reads
  // the live settings — git-cli here, so the engine is off without loading.
  it("answers the status indicator with the live component status", async () => {
    const { handlers, posts, telemetryEvents } = registerHandlersForTest();

    await handlers.get("componentStatus")?.({ command: "componentStatus" } as RequestMessage);

    const version = cp.execFileSync("git", ["--version"], { encoding: "utf8" }).trim();
    expect(posts).toEqual([
      {
        command: "componentStatus",
        components: {
          git: { state: "ok", path: "git", version },
          engine: { state: "off" },
          graphLoad: expect.toBeOneOf([null, expect.any(String)])
        }
      }
    ]);
    // A read of the extension's own state: no git action to report.
    expect(telemetryEvents).toEqual([]);
  });

  // The action chokepoint above cannot see features that consist of something
  // being shown, so the commit-load route reports those separately.
  describe("read-side features", () => {
    // A function, not a shared object literal: `repo` is assigned in
    // `beforeAll`, which runs after this block is collected, so a `const`
    // captured it while it was still undefined and quietly sent
    // `repo: undefined` into the route.
    const makeLoadCommitsRequest = () => ({
      command: "loadCommits" as const,
      requestId: 1,
      branchName: "",
      branches: null,
      authors: null,
      tags: null,
      maxCommits: 50,
      showRemoteBranches: false,
      hiddenRemotes: [],
      showTags: true,
      includeReflog: false,
      includeOtherRefs: false,
      includeUnreachableCommits: false,
      onlyFollowFirstParent: false,
      commitOrdering: "date" as const,
      hard: true,
      repo
    });

    it("reports history recovery when the log actually included it", async () => {
      const { handlers, telemetryEvents } = registerHandlersForTest();

      await handlers.get("loadCommits")?.({
        ...makeLoadCommitsRequest(),
        includeReflog: true,
        includeOtherRefs: true,
        includeUnreachableCommits: true
      } as RequestMessage);

      expect(telemetryEvents).toEqual([
        { feature: "view.includeReflog", ok: true },
        { feature: "view.includeOtherRefs", ok: true },
        { feature: "view.includeUnreachableCommits", ok: true }
      ]);
    });

    // The query itself skips the unreachable scan and other refs unless the
    // log covers all refs, so an enabled setting under a branch filter is
    // intent, not use.
    it("does not report other refs or the unreachable scan under a branch filter", async () => {
      const { handlers, telemetryEvents } = registerHandlersForTest();

      await handlers.get("loadCommits")?.({
        ...makeLoadCommitsRequest(),
        branches: ["main"],
        includeOtherRefs: true,
        includeUnreachableCommits: true
      } as RequestMessage);

      expect(telemetryEvents).toEqual([]);
    });

    it("reports the signed-tag badge from the commits the load returned", async () => {
      createSignatureBearingTag(repo, "v9.9.9-signed", "HEAD");
      const { handlers, telemetryEvents } = registerHandlersForTest();

      await handlers.get("loadCommits")?.(makeLoadCommitsRequest() as RequestMessage);

      expect(telemetryEvents).toEqual([{ feature: "view.signedTagBadge", ok: true }]);
      git(["tag", "-d", "v9.9.9-signed"], repo);
    });

    // Covers the wiring, not the predicate: the facts must come from the live
    // repository set, so a submodule discovered by a watcher tick mid-session
    // still registers.
    it("reports a submodule from the repository set the load ran against", async () => {
      const { handlers, telemetryEvents, repoStates } = registerHandlersForTest();
      const submoduleDir = path.join(repo, "modules", "vendor-lib");
      fs.mkdirSync(submoduleDir, { recursive: true });
      fs.writeFileSync(path.join(submoduleDir, ".git"), "gitdir: ../../.git/modules/vendor-lib\n");
      try {
        repoStates.set(`${repo}/modules/vendor-lib`, { columnWidths: null });

        await handlers.get("loadCommits")?.(makeLoadCommitsRequest() as RequestMessage);

        expect(telemetryEvents).toEqual([{ feature: "view.submoduleRepo", ok: true }]);
        // The paths that decided it stay inside the extension.
        const serialized = JSON.stringify(telemetryEvents);
        expect(serialized).not.toContain(repo);
        expect(serialized).not.toContain("vendor-lib");
      } finally {
        fs.rmSync(path.join(repo, "modules"), { recursive: true, force: true });
      }
    });

    // The load path runs on every refresh and every watcher tick.
    it("reports each read-side feature once per session", async () => {
      const { handlers, telemetryEvents } = registerHandlersForTest();

      await handlers.get("loadCommits")?.({
        ...makeLoadCommitsRequest(),
        includeReflog: true
      } as RequestMessage);
      await handlers.get("loadCommits")?.({
        ...makeLoadCommitsRequest(),
        includeReflog: true
      } as RequestMessage);

      expect(telemetryEvents).toEqual([{ feature: "view.includeReflog", ok: true }]);
    });

    it("still answers the request with the commits", async () => {
      const { handlers, posts } = registerHandlersForTest();

      await handlers.get("loadCommits")?.({
        ...makeLoadCommitsRequest(),
        includeReflog: true
      } as RequestMessage);

      expect(posts).toHaveLength(1);
      expect(posts[0]).toMatchObject({ command: "loadCommits", requestId: 1 });
      expect((posts[0] as { commits: unknown[] }).commits.length).toBeGreaterThan(0);
    });
  });

  it("answers remoteTags with an empty result and spawns nothing while the setting is off", async () => {
    const { handlers, posts, outputLines } = registerHandlersForTest(repo, {
      showTagRemotes: "off"
    });
    await handlers.get("remoteTags")?.({ command: "remoteTags", requestId: 7, repo });
    // Every Git process the handler starts is traced to the output channel.
    expect(outputLines.join("\n")).not.toContain("remoteTags");
    expect(posts).toEqual([
      {
        command: "remoteTags",
        requestId: 7,
        repo,
        tags: {},
        unavailableRemotes: [],
        error: null
      }
    ]);
  });

  it("reads remote tags through the handler while the setting is on", async () => {
    const { handlers, posts, outputLines } = registerHandlersForTest(repo);
    handlers.get("remoteTags")?.({ command: "remoteTags", requestId: 8, repo });
    await vi.waitFor(() => expect(posts).toHaveLength(1));
    expect(outputLines.join("\n")).toContain("remoteTags");
    expect(posts[0]).toMatchObject({ command: "remoteTags", requestId: 8, repo, error: null });
  });

  describe("tag remote modes through the handler", () => {
    let dir: string;
    beforeEach(() => {
      dir = fs.mkdtempSync(path.join(os.tmpdir(), "ggl-handler-modes-"));
      fs.writeFileSync(path.join(dir, "gitconfig"), "");
      vi.stubEnv("GIT_CONFIG_GLOBAL", path.join(dir, "gitconfig"));
      vi.stubEnv("GIT_CONFIG_NOSYSTEM", "1");
      cp.execFileSync("git", ["init", "--bare", path.join(dir, "bare")]);
      cp.execFileSync("git", ["remote", "add", "backup", path.join(dir, "bare")], { cwd: repo });
      cp.execFileSync("git", ["tag", "mode-release"], { cwd: repo });
    });
    afterEach(() => {
      cp.execFileSync("git", ["remote", "remove", "backup"], { cwd: repo });
      cp.execFileSync("git", ["tag", "-d", "mode-release"], { cwd: repo });
      fs.rmSync(dir, { recursive: true, force: true });
      vi.unstubAllEnvs();
    });
    const remoteReads = (outputLines: string[]) =>
      outputLines.filter((line) => line.includes("remoteTags.remote")).length;

    it.each([
      ["origin", 1],
      ["all", 2]
    ] as const)(
      "%s mode reads %i remotes of a repository with origin and a backup",
      async (mode, reads) => {
        const { handlers, posts, outputLines } = registerHandlersForTest(repo, {
          showTagRemotes: mode
        });
        handlers.get("remoteTags")?.({ command: "remoteTags", requestId: 20, repo });
        await vi.waitFor(() => expect(posts).toHaveLength(1));
        expect(remoteReads(outputLines)).toBe(reads);
        expect(posts[0]).toMatchObject({ error: null });
      }
    );
  });

  it("logs a remoteTags reply the webview rejects instead of leaving it unhandled", async () => {
    const { handlers, posts, outputLines } = registerHandlersForTest(repo, { postFails: true });
    await handlers.get("remoteTags")?.({ command: "remoteTags", requestId: 9, repo });
    await vi.waitFor(() => expect(outputLines.join("\n")).toContain("reply not delivered"));
    expect(outputLines.join("\n")).toContain("Webview is disposed");
    expect(posts).toHaveLength(1);
  });

  describe.skipIf(process.platform === "win32")("with a remote that never answers", () => {
    let helperDir: string;
    const savedPath = process.env.PATH;
    beforeEach(() => {
      helperDir = fs.mkdtempSync(path.join(os.tmpdir(), "ggl-handler-slow-"));
      const helper = path.join(helperDir, "git-remote-slow");
      fs.writeFileSync(
        helper,
        `#!/bin/sh\necho started > '${path.join(helperDir, "started")}'\nsleep 30\n`
      );
      fs.chmodSync(helper, 0o755);
      process.env.PATH = `${helperDir}:${savedPath}`;
      cp.execFileSync("git", ["tag", "slow-release"], { cwd: repo });
      cp.execFileSync("git", ["remote", "add", "slow", "slow::x"], { cwd: repo });
    });
    afterEach(() => {
      process.env.PATH = savedPath;
      cp.execFileSync("git", ["remote", "remove", "slow"], { cwd: repo });
      cp.execFileSync("git", ["tag", "-d", "slow-release"], { cwd: repo });
      fs.rmSync(helperDir, { recursive: true, force: true });
    });

    const running = () => fs.existsSync(path.join(helperDir, "started"));
    // The Git recorder logs a read only when it ends, so its line is the
    // evidence that the read was killed rather than left running.
    const ended = (outputLines: string[]) =>
      outputLines.some((line) => line.includes("remoteTags.remote"));

    it("ends the running read when the panel is disposed, without a reply", async () => {
      const { handlers, posts, outputLines, registered } = registerHandlersForTest(repo);
      handlers.get("remoteTags")?.({ command: "remoteTags", requestId: 10, repo });
      await vi.waitFor(() => expect(running()).toBe(true));
      registered.dispose();
      await vi.waitFor(() => expect(ended(outputLines)).toBe(true));
      expect(posts).toEqual([]);
    });

    it("aborts the previous read when a newer request for the panel starts", async () => {
      const { handlers, posts, outputLines } = registerHandlersForTest(repo);
      handlers.get("remoteTags")?.({ command: "remoteTags", requestId: 11, repo });
      await vi.waitFor(() => expect(running()).toBe(true));
      handlers.get("remoteTags")?.({ command: "remoteTags", requestId: 12, repo });
      await vi.waitFor(() => expect(ended(outputLines)).toBe(true));
      expect(posts).toEqual([]);
    });
  });

  it("echoes request ids when loading repository info", async () => {
    const { handlers, posts } = registerHandlersForTest();

    const handler = handlers.get("loadRepoInfo");
    expect(handler).toBeDefined();
    await handler?.({ command: "loadRepoInfo", requestId: 42, repo, showStashes: true });

    expect(posts).toHaveLength(1);
    expect(posts[0]).toMatchObject({
      command: "loadRepoInfo",
      requestId: 42,
      repoInfo: {
        isRepo: true,
        head: "main"
      },
      error: null
    });
  });

  it("shows the whole chain in the log when a sub-query errors on loadRepoInfo (the #30 shape)", async () => {
    const globalDir = fs.mkdtempSync(path.join(os.tmpdir(), "ggl-d62-chain-"));
    const savedGlobal = process.env.GIT_CONFIG_GLOBAL;
    // A directory where the global config file belongs: reading it errors.
    process.env.GIT_CONFIG_GLOBAL = globalDir;
    const lines: string[] = [];
    const log = setOperationLog((line) => lines.push(line));
    try {
      const { handlers, posts } = registerHandlersForTest();
      const handler = handlers.get("loadRepoInfo");
      await traceRequest("loadRepoInfo", 42, async () => {
        await handler?.({ command: "loadRepoInfo", requestId: 42, repo, showStashes: true });
      });
      const response = posts[0] as { error: { message: string } | null };
      expect(response.error).not.toBeNull();
      const chain = lines.filter((line) => /^\[(request|result|application)\]/.test(line));
      expect(chain).toEqual([
        expect.stringMatching(
          /^\[request\] request=\d+ command=loadRepoInfo clientRequest=42 started$/
        ),
        expect.stringMatching(
          /^\[result\] request=\d+ command=loadRepoInfo clientRequest=42 remotes=\d+ authors=\d+ tags=\d+ stashes=\d+ error=".+" servedBy=cli$/
        ),
        expect.stringMatching(
          /^\[application\] request=\d+ command=loadRepoInfo clientRequest=42 response=loadRepoInfo category=errorResponse$/
        ),
        expect.stringMatching(/^\[request\] .* completed \d+ms$/)
      ]);
    } finally {
      log.dispose();
      if (savedGlobal === undefined) delete process.env.GIT_CONFIG_GLOBAL;
      else process.env.GIT_CONFIG_GLOBAL = savedGlobal;
      fs.rmSync(globalDir, { recursive: true, force: true });
    }
  });

  it("logs a loadCommits result line and an application line for a failed action", async () => {
    const lines: string[] = [];
    const log = setOperationLog((line) => lines.push(line));
    try {
      const { handlers } = registerHandlersForTest();
      await traceRequest("loadCommits", 3, async () => {
        await handlers.get("loadCommits")?.({
          command: "loadCommits",
          requestId: 3,
          repo,
          branchName: "",
          branches: null,
          authors: null,
          tags: null,
          maxCommits: 5,
          showRemoteBranches: true,
          hiddenRemotes: [],
          showTags: true,
          includeReflog: false,
          includeOtherRefs: false,
          includeUnreachableCommits: false,
          onlyFollowFirstParent: false,
          commitOrdering: "date",
          hard: true
        } as RequestMessage);
      });
      expect(lines.find((line) => line.startsWith("[result]"))).toMatch(
        /command=loadCommits clientRequest=3 commits=\d+ moreAvailable=(true|false) error=none servedBy=cli$/
      );
      await traceRequest("checkoutBranch", 4, async () => {
        await handlers.get("checkoutBranch")?.({
          command: "checkoutBranch",
          requestId: 4,
          repo,
          branchName: "does-not-exist-xyz",
          remoteBranch: null
        } as RequestMessage);
      });
      expect(lines.find((line) => line.startsWith("[application]"))).toMatch(
        /command=checkoutBranch clientRequest=4 response=checkoutBranch category=errorResponse$/
      );
      expect(lines.join("\n")).not.toContain("does-not-exist-xyz");
    } finally {
      log.dispose();
    }
  });

  it("routes fileHistory queries and echoes request ids and repo", async () => {
    const { handlers, posts } = registerHandlersForTest();

    const handler = handlers.get("fileHistory");
    expect(handler).toBeDefined();
    await handler?.({
      command: "fileHistory",
      requestId: 11,
      repo,
      filePath: "f",
      maxResults: 10
    });

    expect(posts).toHaveLength(1);
    expect(posts[0]).toMatchObject({
      command: "fileHistory",
      requestId: 11,
      repo,
      filePath: "f",
      hasMore: false,
      commits: [expect.objectContaining({ message: "init", loadCount: 1 })],
      error: null
    });

    await handler?.({
      command: "fileHistory",
      requestId: 12,
      repo,
      filePath: "../escape.txt"
    });
    expect(posts[1]).toMatchObject({
      command: "fileHistory",
      requestId: 12,
      repo,
      commits: [],
      filePath: null,
      error: expect.objectContaining({ message: expect.stringMatching(/inside the repository/) })
    });
  });

  it("routes tag detail queries", async () => {
    git(["tag", "-a", "v-details", "-m", "Release details", "-m", "Body"], repo);
    const { handlers, posts, outputLines } = registerHandlersForTest();

    const handler = handlers.get("tagDetails");
    expect(handler).toBeDefined();
    await handler?.({ command: "tagDetails", repo, tagName: "v-details" });

    expect(posts[posts.length - 1]).toMatchObject({
      command: "tagDetails",
      tagName: "v-details",
      tagDetails: {
        type: "annotated",
        subject: "Release details",
        body: "Body"
      },
      error: null
    });
    expect(outputLines.some((line) => line.includes("tagDetails.info"))).toBe(true);
  });

  it("routes resolveRef queries and echoes the request id", async () => {
    const { handlers, posts, outputLines } = registerHandlersForTest();
    const hash = cp.execFileSync("git", ["rev-parse", "HEAD"], { cwd: repo }).toString().trim();

    const handler = handlers.get("resolveRef");
    expect(handler).toBeDefined();
    await handler?.({ command: "resolveRef", repo, ref: "HEAD", requestId: 99 });

    expect(posts[posts.length - 1]).toEqual({
      command: "resolveRef",
      requestId: 99,
      hash,
      error: null
    });
    expect(outputLines.some((line) => line.includes("resolveRef"))).toBe(true);
  });

  it("routes branchPushDefaults queries and echoes the request id", async () => {
    const { handlers, posts, outputLines } = registerHandlersForTest();

    const handler = handlers.get("branchPushDefaults");
    expect(handler).toBeDefined();
    await handler?.({ command: "branchPushDefaults", repo, branch: "main", requestId: 7 });

    expect(posts[posts.length - 1]).toEqual({
      command: "branchPushDefaults",
      requestId: 7,
      upstreamRemote: null,
      pushRemote: null,
      error: null
    });
    expect(outputLines.some((line) => line.includes("branchPushDefaults"))).toBe(true);
  });

  it("routes nearestTag queries and echoes request id and repo", async () => {
    const { handlers, posts, outputLines } = registerHandlersForTest();
    const handler = handlers.get("nearestTag");
    expect(handler).toBeDefined();

    // An unknown commit still runs `git describe`, which fails, and answers null.
    await handler?.({ command: "nearestTag", repo, commitHash: "0".repeat(40), requestId: 12 });
    expect(posts.at(-1)).toEqual({ command: "nearestTag", requestId: 12, repo, tagName: null });
    expect(outputLines.some((line) => line.includes("nearestTag.read"))).toBe(true);

    // HEAD may already carry tags from earlier tests ("v-details"). `git
    // describe` picks the newest annotated tag on a commit, so one dated in the
    // future is the answer whichever of this file's tests ran before.
    const hash = cp.execFileSync("git", ["rev-parse", "HEAD"], { cwd: repo }).toString().trim();
    cp.execFileSync("git", ["tag", "-a", "v-nearest-route", "-m", "route", hash], {
      cwd: repo,
      env: { ...process.env, GIT_COMMITTER_DATE: "2099-01-01T00:00:00Z" },
      stdio: "pipe"
    });
    try {
      await handler?.({ command: "nearestTag", repo, commitHash: hash, requestId: 13 });
      expect(posts.at(-1)).toEqual({
        command: "nearestTag",
        requestId: 13,
        repo,
        tagName: "v-nearest-route"
      });
    } finally {
      git(["tag", "-d", "v-nearest-route"], repo);
    }
  });

  it("routes uncommitted detail queries", async () => {
    fs.writeFileSync(path.join(repo, "route-staged.txt"), "staged");
    fs.writeFileSync(path.join(repo, "f"), "route unstaged change");
    git(["add", "route-staged.txt"], repo);
    const { handlers, posts, outputLines } = registerHandlersForTest();

    const handler = handlers.get("uncommittedDetails");
    expect(handler).toBeDefined();
    await handler?.({ command: "uncommittedDetails", repo, requestId: 41, worktree: null });

    const posted = posts[posts.length - 1];
    expect(posted).toMatchObject({
      command: "uncommittedDetails",
      requestId: 41,
      worktree: null,
      error: null
    });
    if (!("changes" in posted) || posted.changes === null) {
      throw new Error("Expected uncommitted changes");
    }
    expect(posted.changes.staged).toEqual(
      expect.arrayContaining([expect.objectContaining({ path: "route-staged.txt" })])
    );
    expect(posted.changes.unstaged).toEqual(
      expect.arrayContaining([expect.objectContaining({ path: "f" })])
    );
    expect(outputLines.some((line) => line.includes("uncommittedDetails.status"))).toBe(true);
    git(["reset", "HEAD", "--", "route-staged.txt"], repo);
    git(["checkout", "--", "f"], repo);
    fs.rmSync(path.join(repo, "route-staged.txt"));
  });

  it("stages and unstages files through registered actions", async () => {
    fs.writeFileSync(path.join(repo, "route-move.txt"), "move me");
    const { handlers, posts } = registerHandlersForTest();

    await handlers.get("stageFiles")?.({
      command: "stageFiles",
      repo,
      filePaths: ["route-move.txt"]
    });
    expect(posts[posts.length - 1]).toMatchObject({ command: "stageFiles", status: null });
    expect(
      cp.execFileSync("git", ["diff", "--cached", "--name-only"], { cwd: repo }).toString()
    ).toContain("route-move.txt");

    await handlers.get("unstageFiles")?.({
      command: "unstageFiles",
      repo,
      filePaths: ["route-move.txt"]
    });
    expect(posts[posts.length - 1]).toMatchObject({ command: "unstageFiles", status: null });
    expect(
      cp.execFileSync("git", ["diff", "--cached", "--name-only"], { cwd: repo }).toString()
    ).not.toContain("route-move.txt");
    fs.rmSync(path.join(repo, "route-move.txt"));
  });

  describe("Add Tag with optional push targets (#84)", () => {
    // Each test runs about a dozen Git processes, and on a busy Windows
    // machine one alone can take over a second, so the default 5 s is too short.
    const REAL_GIT_TIMEOUT_MS = 60000;
    // The repository, its bare remotes and an empty global config all live in
    // temporary folders, so these tests never read the user's own Git config.
    let dir: string;
    let localRepo: string;
    beforeEach(() => {
      dir = fs.mkdtempSync(path.join(os.tmpdir(), "ggl-addtag-push-"));
      fs.writeFileSync(path.join(dir, "gitconfig"), "");
      vi.stubEnv("GIT_CONFIG_GLOBAL", path.join(dir, "gitconfig"));
      vi.stubEnv("GIT_CONFIG_NOSYSTEM", "1");
      localRepo = makeRepo();
    }, REAL_GIT_TIMEOUT_MS);
    afterEach(() => {
      fs.rmSync(localRepo, { recursive: true, force: true });
      fs.rmSync(dir, { recursive: true, force: true });
      vi.unstubAllEnvs();
    }, REAL_GIT_TIMEOUT_MS);

    const gitOutput = (args: string[], cwd: string) =>
      cp.execFileSync("git", args, { cwd }).toString().trim();
    /** Adds an empty bare remote under the temporary folder; pushing a tag sends its commit. */
    function addBareRemote(name: string) {
      const bare = path.join(dir, `${name}.git`);
      cp.execFileSync("git", ["init", "--bare", "-b", "main", bare]);
      git(["remote", "add", name, bare], localRepo);
      return bare;
    }

    it(
      "creates an annotated tag and pushes it to the checked remote only",
      async () => {
        const origin = addBareRemote("origin");
        const backup = addBareRemote("backup");
        const { handlers, posts, outputLines, telemetryEvents } =
          registerHandlersForTest(localRepo);

        await handlers.get("addTag")?.({
          command: "addTag",
          repo: localRepo,
          tagName: "v1.0.0",
          commitHash: "HEAD",
          lightweight: false,
          message: "Release 1.0.0",
          pushToRemotes: ["origin"]
        });

        expect(posts).toEqual([{ command: "addTag", status: null }]);
        expect(telemetryEvents).toEqual([{ feature: "addTag", ok: true }]);
        expect(gitOutput(["cat-file", "-t", "v1.0.0"], localRepo)).toBe("tag");
        // The remote holds the same tag object that was just created.
        expect(gitOutput(["rev-parse", "refs/tags/v1.0.0"], origin)).toBe(
          gitOutput(["rev-parse", "refs/tags/v1.0.0"], localRepo)
        );
        expect(gitOutput(["tag", "-l"], backup)).toBe("");
        expect(outputLines.some((line) => line.includes("tag.addTag"))).toBe(true);
        expect(
          outputLines.some(
            (line) => line.includes("tag.pushTag") && line.includes("refs/tags/v1.0.0")
          )
        ).toBe(true);
      },
      REAL_GIT_TIMEOUT_MS
    );

    it(
      "keeps a new lightweight tag and reports pushFailed when a push fails",
      async () => {
        const origin = addBareRemote("origin");
        // Never created, so pushing to it fails after origin has the tag.
        git(["remote", "add", "broken", path.join(dir, "missing.git")], localRepo);
        const { handlers, posts, outputLines, telemetryEvents } =
          registerHandlersForTest(localRepo);

        await handlers.get("addTag")?.({
          command: "addTag",
          repo: localRepo,
          tagName: "v1.1.0-lw",
          commitHash: "HEAD",
          lightweight: true,
          pushToRemotes: ["origin", "broken"]
        });

        expect(posts).toEqual([
          { command: "addTag", status: expect.any(String), pushFailed: true }
        ]);
        expect((posts[0] as { status: string }).status).not.toBe("");
        expect(telemetryEvents).toEqual([{ feature: "addTag", ok: false }]);
        expect(gitOutput(["tag", "-l"], localRepo)).toBe("v1.1.0-lw");
        expect(gitOutput(["cat-file", "-t", "v1.1.0-lw"], localRepo)).toBe("commit");
        expect(gitOutput(["tag", "-l"], origin)).toBe("v1.1.0-lw");
        expect(outputLines.some((line) => line.includes("tag.addTag"))).toBe(true);
        expect(outputLines.some((line) => line.includes("tag.pushTag"))).toBe(true);
      },
      REAL_GIT_TIMEOUT_MS
    );

    it(
      "stops without pushing when the tag already exists locally",
      async () => {
        const origin = addBareRemote("origin");
        git(["tag", "v1.2.0"], localRepo);
        const { handlers, posts, outputLines, telemetryEvents } =
          registerHandlersForTest(localRepo);

        await handlers.get("addTag")?.({
          command: "addTag",
          repo: localRepo,
          tagName: "v1.2.0",
          commitHash: "HEAD",
          lightweight: true,
          pushToRemotes: ["origin"]
        });

        // Add Tag's own error, without pushFailed: the webview shows "Unable to Add Tag".
        expect(posts).toEqual([{ command: "addTag", status: expect.any(String) }]);
        expect("pushFailed" in posts[0]).toBe(false);
        expect(telemetryEvents).toEqual([{ feature: "addTag", ok: false }]);
        expect(gitOutput(["tag", "-l"], origin)).toBe("");
        expect(outputLines.some((line) => line.includes("tag.pushTag"))).toBe(false);
      },
      REAL_GIT_TIMEOUT_MS
    );

    it(
      "creates the tag locally only without remotes, or when no remote is checked",
      async () => {
        const { handlers, posts, outputLines, telemetryEvents } =
          registerHandlersForTest(localRepo);

        // A repository without remotes, and a request without pushToRemotes.
        await handlers.get("addTag")?.({
          command: "addTag",
          repo: localRepo,
          tagName: "v1.3.0-omitted",
          commitHash: "HEAD",
          lightweight: true
        });
        // A repository with a remote, and an empty pushToRemotes.
        const origin = addBareRemote("origin");
        await handlers.get("addTag")?.({
          command: "addTag",
          repo: localRepo,
          tagName: "v1.3.1-empty",
          commitHash: "HEAD",
          lightweight: false,
          message: "",
          pushToRemotes: []
        });

        expect(posts).toEqual([
          { command: "addTag", status: null },
          { command: "addTag", status: null }
        ]);
        expect(telemetryEvents).toEqual([
          { feature: "addTag", ok: true },
          { feature: "addTag", ok: true }
        ]);
        expect(gitOutput(["tag", "-l"], localRepo).split(/\r?\n/)).toEqual([
          "v1.3.0-omitted",
          "v1.3.1-empty"
        ]);
        expect(gitOutput(["tag", "-l"], origin)).toBe("");
        expect(outputLines.some((line) => line.includes("tag.pushTag"))).toBe(false);
      },
      REAL_GIT_TIMEOUT_MS
    );
  });

  it("pushes a tag to the selected remote and records the git command", async () => {
    const bare = fs.mkdtempSync(path.join(os.tmpdir(), "ngg-push-bare-"));
    try {
      cp.execFileSync("git", ["init", "--bare", "-b", "main", bare]);
      git(["remote", "add", "origin", bare], repo);
      git(["tag", "v-push"], repo);
      const { handlers, posts, outputLines } = registerHandlersForTest();

      const handler = handlers.get("pushTag");
      expect(handler).toBeDefined();
      await handler?.({
        command: "pushTag",
        repo,
        tagName: "v-push",
        remotes: ["origin"],
        mode: "normal",
        noVerify: false
      });

      expect(posts[posts.length - 1]).toEqual({ command: "pushTag", status: null });
      expect(cp.execFileSync("git", ["tag", "-l"], { cwd: bare }).toString().trim()).toBe("v-push");
      expect(
        outputLines.some(
          (line) => line.includes("tag.pushTag") && line.includes("refs/tags/v-push")
        )
      ).toBe(true);
    } finally {
      fs.rmSync(bare, { recursive: true, force: true });
    }
  });

  it("pushes all tags to the selected remotes and records the git command", async () => {
    const bare = fs.mkdtempSync(path.join(os.tmpdir(), "ngg-pushall-bare-"));
    try {
      cp.execFileSync("git", ["init", "--bare", "-b", "main", bare]);
      git(["remote", "add", "alltags", bare], repo);
      git(["tag", "v-all1"], repo);
      git(["tag", "v-all2"], repo);
      const { handlers, posts, outputLines } = registerHandlersForTest();

      const handler = handlers.get("pushAllTags");
      expect(handler).toBeDefined();
      await handler?.({
        command: "pushAllTags",
        repo,
        remotes: ["alltags"],
        mode: "normal",
        noVerify: false
      });

      expect(posts[posts.length - 1]).toEqual({ command: "pushAllTags", status: null });
      // `--tags` carries every local tag, including those created by earlier
      // tests; the assertion only pins this test's tags.
      const bareTags = cp.execFileSync("git", ["tag", "-l"], { cwd: bare }).toString();
      expect(bareTags).toContain("v-all1");
      expect(bareTags).toContain("v-all2");
      expect(
        outputLines.some((line) => line.includes("tag.pushAllTags") && line.includes("--tags"))
      ).toBe(true);
    } finally {
      fs.rmSync(bare, { recursive: true, force: true });
    }
  });

  it("fetches tags from the selected remote and records the git command", async () => {
    const source = fs.mkdtempSync(path.join(os.tmpdir(), "ngg-fetchtags-src-"));
    const bare = fs.mkdtempSync(path.join(os.tmpdir(), "ngg-fetchtags-bare-"));
    try {
      cp.execFileSync("git", ["init", "-b", "main", source]);
      git(["config", "user.email", "t@t.com"], source);
      git(["config", "user.name", "T"], source);
      git(["config", "commit.gpgsign", "false"], source);
      git(["config", "tag.gpgsign", "false"], source);
      fs.writeFileSync(path.join(source, "f"), "x");
      git(["add", "."], source);
      git(["commit", "-m", "init"], source);
      git(["tag", "v-fetched"], source);
      cp.execFileSync("git", ["init", "--bare", "-b", "main", bare]);
      git(["remote", "add", "origin", bare], source);
      git(["push", "origin", "main", "--tags"], source);

      git(["remote", "add", "tagsource", bare], repo);
      const { handlers, posts, outputLines } = registerHandlersForTest();

      const handler = handlers.get("fetchTags");
      expect(handler).toBeDefined();
      await handler?.({
        command: "fetchTags",
        repo,
        remotes: ["tagsource"],
        pruneTags: false
      });

      expect(posts[posts.length - 1]).toEqual({ command: "fetchTags", status: null });
      expect(cp.execFileSync("git", ["tag", "-l"], { cwd: repo }).toString()).toContain(
        "v-fetched"
      );
      expect(
        outputLines.some((line) => line.includes("remote.fetchTags") && line.includes("--tags"))
      ).toBe(true);
    } finally {
      fs.rmSync(source, { recursive: true, force: true });
      fs.rmSync(bare, { recursive: true, force: true });
    }
  });

  it("does not register a webview diagnostic channel", () => {
    const { handlers } = registerHandlersForTest();
    expect(handlers.get("webviewDiagnostic" as never)).toBeUndefined();
  });

  it("opens current files from repo-contained paths", async () => {
    resetVscodeMock();
    const { handlers, posts } = registerHandlersForTest();
    const handler = handlers.get("openFile");
    const filePath = path.join(repo, "src/example.ts");
    fs.mkdirSync(path.dirname(filePath), { recursive: true });
    fs.writeFileSync(filePath, "export const value = 1;\n");

    expect(handler).toBeDefined();
    await handler?.({ command: "openFile", repo, filePath: "src/example.ts" });

    expect(posts[posts.length - 1]).toEqual({
      command: "openFile",
      success: true
    });
    expect(openedTextDocuments[openedTextDocuments.length - 1]?.fsPath).toBe(filePath);
    expect(shownTextDocuments[shownTextDocuments.length - 1]?.document.uri.fsPath).toBe(filePath);
  });

  it("creates archives from a save-dialog path", async () => {
    resetVscodeMock();
    const { handlers, posts, outputLines } = registerHandlersForTest();
    const handler = handlers.get("createArchive");
    const archivePath = path.join(repo, "archive.tar");
    saveDialogResults.push({ fsPath: archivePath });

    expect(handler).toBeDefined();
    await handler?.({ command: "createArchive", repo, ref: "HEAD" });

    expect(posts[posts.length - 1]).toEqual({
      command: "createArchive",
      status: null
    });
    expect(fs.existsSync(archivePath)).toBe(true);
    expect(shownSaveDialogs).toHaveLength(1);
    expect(
      outputLines.some((line) => line.includes("archive.create") && line.includes('"--format=tar"'))
    ).toBe(true);
  });

  it("does not run archive when the save dialog is canceled", async () => {
    resetVscodeMock();
    const { handlers, posts, outputLines } = registerHandlersForTest();
    const handler = handlers.get("createArchive");
    saveDialogResults.push(undefined);

    expect(handler).toBeDefined();
    await handler?.({ command: "createArchive", repo, ref: "HEAD" });

    expect(posts[posts.length - 1]).toEqual({
      command: "createArchive",
      status: null
    });
    expect(outputLines.some((line) => line.includes("archive --format"))).toBe(false);
  });

  it("rejects archive output paths without tar or zip extensions", async () => {
    resetVscodeMock();
    const { handlers, posts, outputLines } = registerHandlersForTest();
    const handler = handlers.get("createArchive");
    saveDialogResults.push({ fsPath: path.join(repo, "archive.txt") });

    expect(handler).toBeDefined();
    await handler?.({ command: "createArchive", repo, ref: "HEAD" });

    expect(posts[posts.length - 1]).toMatchObject({
      command: "createArchive",
      status: expect.stringContaining(".tar or .zip")
    });
    expect(outputLines.some((line) => line.includes("archive --format"))).toBe(false);
  });

  it("rejects file open paths outside the selected repo", async () => {
    resetVscodeMock();
    const { handlers, posts } = registerHandlersForTest();
    const handler = handlers.get("openFile");

    expect(handler).toBeDefined();
    await handler?.({ command: "openFile", repo, filePath: "../outside.ts" });

    expect(posts[posts.length - 1]).toEqual({
      command: "openFile",
      success: false
    });
    expect(openedTextDocuments).toHaveLength(0);
    expect(shownTextDocuments).toHaveLength(0);
  });

  it("uses configured short hashes in diff titles while opening full hash revisions", async () => {
    resetVscodeMock();
    const { handlers, posts } = registerHandlersForTest();
    const handler = handlers.get("viewDiff");

    expect(handler).toBeDefined();
    await handler?.({
      command: "viewDiff",
      repo,
      commitHash: "abcdef1234567890",
      oldFilePath: "src/example.ts",
      newFilePath: "src/example.ts",
      type: "M"
    });

    expect(posts[posts.length - 1]).toEqual({
      command: "viewDiff",
      success: true
    });
    expect(executedCommands[executedCommands.length - 1]?.[3]).toBe("example.ts (abcd^ ↔ abcd)");
    expect(JSON.stringify(executedCommands[executedCommands.length - 1])).toContain(
      "abcdef1234567890"
    );

    // A type change keeps both of its sides, so its title is the ordinary
    // two-revision one a modification gets, never "added/deleted in".
    await handler?.({
      command: "viewDiff",
      repo,
      commitHash: "abcdef1234567890",
      oldFilePath: "src/example.ts",
      newFilePath: "src/example.ts",
      type: "T"
    });
    expect(executedCommands[executedCommands.length - 1]?.[3]).toBe("example.ts (abcd^ ↔ abcd)");

    await handler?.({
      command: "viewDiff",
      repo,
      commitHash: "def4567890abcdef",
      oldRef: "def4567890abcdef",
      newRef: "HEAD",
      oldFilePath: "src/example.ts",
      newFilePath: "src/example.ts",
      type: "M"
    });
    expect(executedCommands[executedCommands.length - 1]?.[3]).toBe("example.ts (def4 ↔ HEAD)");

    // A comparison side named by its picked ref keeps the whole label in
    // the title, while a hash side still falls back to its abbreviation.
    await handler?.({
      command: "viewDiff",
      repo,
      commitHash: "def4567890abcdef",
      oldRef: "feature/old",
      newRef: "HEAD",
      oldFilePath: "src/example.ts",
      newFilePath: "src/example.ts",
      type: "M"
    });
    expect(executedCommands[executedCommands.length - 1]?.[3]).toBe(
      "example.ts (feature/old ↔ HEAD)"
    );

    await handler?.({
      command: "viewDiff",
      repo,
      commitHash: "def4567890abcdef",
      oldRef: "def4567890abcdef^",
      newRef: "def4567890abcdef^3",
      oldFilePath: "src/example.ts",
      newFilePath: "src/example.ts",
      type: "M"
    });
    expect(executedCommands[executedCommands.length - 1]?.[3]).toBe("example.ts (def4^ ↔ def4^3)");
  });

  it("routes commit comparison queries", async () => {
    const comparisonRepo = makeRepo();
    try {
      const baseHash = cp
        .execFileSync("git", ["rev-parse", "HEAD"], { cwd: comparisonRepo })
        .toString()
        .trim();
      fs.writeFileSync(path.join(comparisonRepo, "f"), "x\nchanged\n");
      git(["add", "."], comparisonRepo);
      git(["commit", "-m", "change file"], comparisonRepo);

      const { handlers, posts } = registerHandlersForTest(comparisonRepo);
      const handler = handlers.get("commitComparison");

      expect(handler).toBeDefined();
      await handler?.({
        command: "commitComparison",
        repo: comparisonRepo,
        commitHash: baseHash,
        baseRef: baseHash,
        compareRef: "HEAD"
      });

      expect(posts[posts.length - 1]).toMatchObject({
        command: "commitComparison",
        commitDetails: {
          hash: baseHash,
          fileChanges: [expect.objectContaining({ newFilePath: "f", type: "M" })]
        },
        error: null
      });
    } finally {
      fs.rmSync(comparisonRepo, { recursive: true, force: true });
    }
  });

  it("opens files at a selected revision through the virtual document provider", async () => {
    resetVscodeMock();
    const { handlers, posts } = registerHandlersForTest();
    const handler = handlers.get("viewFileAtRevision");

    expect(handler).toBeDefined();
    await handler?.({
      command: "viewFileAtRevision",
      repo,
      commitHash: "abcdef1234567890",
      filePath: "src/example.ts"
    });

    expect(posts[posts.length - 1]).toEqual({
      command: "viewFileAtRevision",
      success: true
    });
    expect(openedTextDocuments[openedTextDocuments.length - 1]?.value).toContain(
      "git-graph-libre:/src/example.ts"
    );
    expect(openedTextDocuments[openedTextDocuments.length - 1]?.query).toContain(
      "commit=abcdef1234567890"
    );
    expect(shownTextDocuments[shownTextDocuments.length - 1]?.options).toEqual({ preview: true });
  });

  it("compares a revision file with the working tree file", async () => {
    resetVscodeMock();
    const { handlers, posts } = registerHandlersForTest();
    const handler = handlers.get("compareFileWithWorkingTree");

    expect(handler).toBeDefined();
    await handler?.({
      command: "compareFileWithWorkingTree",
      repo,
      commitHash: "abcdef1234567890",
      filePath: "src/example.ts"
    });

    expect(posts[posts.length - 1]).toEqual({
      command: "compareFileWithWorkingTree",
      success: true
    });
    const command = executedCommands[executedCommands.length - 1];
    expect(command?.[0]).toBe("vscode.diff");
    expect(command?.[1]).toMatchObject({ path: "/src/example.ts" });
    expect(command?.[2]).toMatchObject({ fsPath: path.join(repo, "src/example.ts") });
    expect(command?.[3]).toBe("example.ts (abcd ↔ Working Tree)");
  });

  it("shows the working file on the right for viewDiff against the working tree", async () => {
    resetVscodeMock();
    const { handlers, posts } = registerHandlersForTest();
    const handler = handlers.get("viewDiff");

    expect(handler).toBeDefined();
    await handler?.({
      command: "viewDiff",
      repo,
      commitHash: "abcdef1234567890",
      oldRef: "abcdef1234567890",
      newRef: "*",
      oldFilePath: "src/example.ts",
      newFilePath: "src/example.ts",
      type: "M"
    });

    expect(posts[posts.length - 1]).toEqual({ command: "viewDiff", success: true });
    const command = executedCommands[executedCommands.length - 1];
    expect(command?.[0]).toBe("vscode.diff");
    expect(command?.[1]).toMatchObject({ path: "/src/example.ts" });
    // The right side is the file: URI (it carries an fsPath, unlike the
    // diff document on the left, which carries a path instead).
    expect(command?.[2]).toMatchObject({ fsPath: path.join(repo, "src/example.ts") });
    expect(command?.[3]).toBe("example.ts (abcd ↔ Working Tree)");
  });

  it("opens the revision alone for a file deleted in the working tree", async () => {
    resetVscodeMock();
    const { handlers, posts } = registerHandlersForTest();
    const handler = handlers.get("viewDiff");

    expect(handler).toBeDefined();
    await handler?.({
      command: "viewDiff",
      repo,
      commitHash: "abcdef1234567890",
      oldRef: "abcdef1234567890",
      newRef: "*",
      oldFilePath: "src/example.ts",
      newFilePath: "src/example.ts",
      type: "D"
    });

    expect(posts[posts.length - 1]).toEqual({ command: "viewDiff", success: true });
    const command = executedCommands[executedCommands.length - 1];
    expect(command?.[0]).toBe("vscode.open");
    expect(command?.[1]).toMatchObject({ path: "/src/example.ts" });
    expect(command?.[2]).toEqual({ preview: true });
  });

  it("shows the working file on the left for a swapped viewDiff", async () => {
    resetVscodeMock();
    const { handlers, posts } = registerHandlersForTest();
    const handler = handlers.get("viewDiff");

    expect(handler).toBeDefined();
    await handler?.({
      command: "viewDiff",
      repo,
      commitHash: "abcdef1234567890",
      oldRef: "*",
      newRef: "abcdef1234567890",
      oldFilePath: "src/example.ts",
      newFilePath: "src/example.ts",
      type: "M"
    });

    expect(posts[posts.length - 1]).toEqual({ command: "viewDiff", success: true });
    const command = executedCommands[executedCommands.length - 1];
    expect(command?.[0]).toBe("vscode.diff");
    expect(command?.[1]).toMatchObject({ fsPath: path.join(repo, "src/example.ts") });
    expect(command?.[2]).toMatchObject({ path: "/src/example.ts" });
    expect(command?.[3]).toBe("example.ts (Working Tree ↔ abcd)");
  });

  it("opens every comparison change in one multi-file diff editor", async () => {
    resetVscodeMock();
    const { handlers, posts } = registerHandlersForTest();
    const handler = handlers.get("viewComparisonChanges");

    expect(handler).toBeDefined();
    await handler?.({
      command: "viewComparisonChanges",
      repo,
      oldRef: "abcdef1234567890",
      newRef: "HEAD",
      fileChanges: [
        { oldFilePath: "src/changed.ts", newFilePath: "src/changed.ts", type: "M" },
        { oldFilePath: "src/added.ts", newFilePath: "src/added.ts", type: "A" },
        { oldFilePath: "src/deleted.ts", newFilePath: "src/deleted.ts", type: "D" },
        { oldFilePath: "src/before.ts", newFilePath: "src/after.ts", type: "R" }
      ]
    });

    expect(posts[posts.length - 1]).toEqual({
      command: "viewComparisonChanges",
      success: true,
      canceled: false
    });
    expect(shownWarningMessages).toHaveLength(0);
    const command = executedCommands[executedCommands.length - 1];
    expect(command?.[0]).toBe("vscode.changes");
    expect(command?.[1]).toBe("abcd ↔ HEAD");
    if (command === undefined) throw new Error("Expected a vscode.changes command");
    const resources = command[2] as Array<[unknown, unknown, unknown]>;
    // Every entry has exactly the three parts the command asks for, in the
    // comparison's own order.
    expect(resources.map((entry) => entry.length)).toEqual([3, 3, 3, 3]);
    const [changed, added, deleted, renamed] = resources;
    expect(changed[1]).toMatchObject({ path: "/src/changed.ts" });
    expect(changed[1]).toMatchObject(
      expect.objectContaining({ query: expect.stringContaining("commit=abcdef1234567890") })
    );
    expect(changed[2]).toMatchObject({ path: "/src/changed.ts" });
    expect(changed[2]).toMatchObject(
      expect.objectContaining({ query: expect.stringContaining("commit=HEAD") })
    );
    // The naming part is the right side, or the left when there is no right.
    expect(changed[0]).toBe(changed[2]);
    expect(added[1]).toBeUndefined();
    expect(added[0]).toBe(added[2]);
    expect(deleted[2]).toBeUndefined();
    expect(deleted[0]).toBe(deleted[1]);
    // A renamed file reads its old path on the left.
    expect(renamed[1]).toMatchObject({ path: "/src/before.ts" });
    expect(renamed[2]).toMatchObject({ path: "/src/after.ts" });
  });

  it("swaps the sides of every change with the compared refs", async () => {
    resetVscodeMock();
    const { handlers } = registerHandlersForTest();
    const handler = handlers.get("viewComparisonChanges");

    await handler?.({
      command: "viewComparisonChanges",
      repo,
      oldRef: "HEAD",
      newRef: "abcdef1234567890",
      fileChanges: [{ oldFilePath: "src/example.ts", newFilePath: "src/example.ts", type: "M" }]
    });

    const command = executedCommands[executedCommands.length - 1];
    expect(command?.[1]).toBe("HEAD ↔ abcd");
    if (command === undefined) throw new Error("Expected a vscode.changes command");
    const [entry] = command[2] as Array<[unknown, unknown, unknown]>;
    expect(entry[1]).toMatchObject(
      expect.objectContaining({ query: expect.stringContaining("commit=HEAD") })
    );
    expect(entry[2]).toMatchObject(
      expect.objectContaining({ query: expect.stringContaining("commit=abcdef1234567890") })
    );
  });

  it("opens comparison changes against the working tree from disk", async () => {
    resetVscodeMock();
    const { handlers, posts } = registerHandlersForTest();
    const handler = handlers.get("viewComparisonChanges");

    await handler?.({
      command: "viewComparisonChanges",
      repo,
      oldRef: "abcdef1234567890",
      newRef: "*",
      fileChanges: [
        { oldFilePath: "src/example.ts", newFilePath: "src/example.ts", type: "M" },
        { oldFilePath: "src/gone.ts", newFilePath: "src/gone.ts", type: "D" },
        { oldFilePath: "src/before.ts", newFilePath: "src/after.ts", type: "R" }
      ]
    });

    expect(posts[posts.length - 1]).toEqual({
      command: "viewComparisonChanges",
      success: true,
      canceled: false
    });
    const command = executedCommands[executedCommands.length - 1];
    expect(command?.[0]).toBe("vscode.changes");
    expect(command?.[1]).toBe("abcd ↔ Working Tree");
    if (command === undefined) throw new Error("Expected a vscode.changes command");
    type Sides = [unknown, vscode.Uri | undefined, vscode.Uri | undefined];
    const [changed, deleted, renamed] = command[2] as Sides[];
    // The editor calls a file renamed when the paths of its sides differ, so
    // the old version has the path of the file on disk, and only a file that
    // really was renamed has two.
    expect(changed[1]?.path).toBe(changed[2]?.path);
    expect(changed[1]?.query).toContain("commit=abcdef1234567890");
    expect(renamed[1]?.path).not.toBe(renamed[2]?.path);
    expect(
      [changed, deleted, renamed].map(([, left]) => decodeDiffDocUri(left as vscode.Uri))
    ).toEqual(
      ["src/example.ts", "src/gone.ts", "src/before.ts"].map((filePath) => ({
        filePath,
        commit: "abcdef1234567890",
        repo
      }))
    );
    expect(changed[2]).toMatchObject({ fsPath: path.join(repo, "src/example.ts") });
    expect(changed[0]).toBe(changed[2]);
    expect(deleted[2]).toBeUndefined();
    expect(deleted[0]).toBe(deleted[1]);

    // Swapped, the working tree is the left side, still from disk.
    await handler?.({
      command: "viewComparisonChanges",
      repo,
      oldRef: "*",
      newRef: "abcdef1234567890",
      fileChanges: [{ oldFilePath: "src/example.ts", newFilePath: "src/example.ts", type: "M" }]
    });
    const swapped = executedCommands[executedCommands.length - 1];
    expect(swapped?.[1]).toBe("Working Tree ↔ abcd");
    if (swapped === undefined) throw new Error("Expected a vscode.changes command");
    const [swappedEntry] = swapped[2] as Sides[];
    expect(swappedEntry[1]).toMatchObject({ fsPath: path.join(repo, "src/example.ts") });
    expect(swappedEntry[2]?.path).toBe(swappedEntry[1]?.path);
    expect(decodeDiffDocUri(swappedEntry[2] as vscode.Uri).filePath).toBe("src/example.ts");
  });

  it("refuses a working-tree path outside the repository and an empty comparison", async () => {
    resetVscodeMock();
    const { handlers, posts } = registerHandlersForTest();
    const handler = handlers.get("viewComparisonChanges");

    await handler?.({
      command: "viewComparisonChanges",
      repo,
      oldRef: "abcdef1234567890",
      newRef: "*",
      fileChanges: [{ oldFilePath: "../outside.ts", newFilePath: "../outside.ts", type: "M" }]
    });
    await handler?.({
      command: "viewComparisonChanges",
      repo,
      oldRef: "abcdef1234567890",
      newRef: "HEAD",
      fileChanges: []
    });

    expect(posts.slice(-2)).toEqual([
      { command: "viewComparisonChanges", success: false, canceled: false },
      { command: "viewComparisonChanges", success: false, canceled: false }
    ]);
    expect(executedCommands.some((args) => args[0] === "vscode.changes")).toBe(false);
  });

  it("reports a failed vscode.changes command", async () => {
    resetVscodeMock();
    const { handlers, posts, telemetryEvents } = registerHandlersForTest();
    const handler = handlers.get("viewComparisonChanges");
    const execute = vi
      .spyOn(commands, "executeCommand")
      .mockRejectedValueOnce(new Error("no multi diff"));
    try {
      await handler?.({
        command: "viewComparisonChanges",
        repo,
        oldRef: "abcdef1234567890",
        newRef: "HEAD",
        fileChanges: [{ oldFilePath: "f.ts", newFilePath: "f.ts", type: "M" }]
      });
    } finally {
      execute.mockRestore();
    }

    expect(posts[posts.length - 1]).toEqual({
      command: "viewComparisonChanges",
      success: false,
      canceled: false
    });
    expect(telemetryEvents).toEqual([{ feature: "viewComparisonChanges", ok: false }]);
  });

  it("asks before opening more than 200 comparison changes", async () => {
    resetVscodeMock();
    const { handlers, posts, telemetryEvents } = registerHandlersForTest();
    const handler = handlers.get("viewComparisonChanges");
    const many = (count: number) =>
      Array.from({ length: count }, (_, index) => ({
        oldFilePath: `f${index}.ts`,
        newFilePath: `f${index}.ts`,
        type: "M" as const
      }));

    // 200 files open unasked.
    await handler?.({
      command: "viewComparisonChanges",
      repo,
      oldRef: "abcdef1234567890",
      newRef: "HEAD",
      fileChanges: many(200)
    });
    expect(shownWarningMessages).toHaveLength(0);
    expect(posts[posts.length - 1]).toEqual({
      command: "viewComparisonChanges",
      success: true,
      canceled: false
    });
    const opened = executedCommands.filter((args) => args[0] === "vscode.changes");
    expect(opened).toHaveLength(1);
    expect(opened[0]?.[2]).toHaveLength(200);

    // The 201st file tips it into asking, with the number; a dismissal
    // opens nothing and is not a failure.
    warningMessageResults.push(undefined);
    await handler?.({
      command: "viewComparisonChanges",
      repo,
      oldRef: "abcdef1234567890",
      newRef: "HEAD",
      fileChanges: many(201)
    });
    expect(shownWarningMessages).toHaveLength(1);
    expect(shownWarningMessages[0]?.[0]).toContain("201");
    expect(shownWarningMessages[0]?.[1]).toEqual({ modal: true });
    expect(shownWarningMessages[0]?.[2]).toBe("Open All Changes");
    expect(posts[posts.length - 1]).toEqual({
      command: "viewComparisonChanges",
      success: false,
      canceled: true
    });
    expect(executedCommands.filter((args) => args[0] === "vscode.changes")).toHaveLength(1);

    // Confirmed, all 201 open.
    warningMessageResults.push("Open All Changes");
    await handler?.({
      command: "viewComparisonChanges",
      repo,
      oldRef: "abcdef1234567890",
      newRef: "HEAD",
      fileChanges: many(201)
    });
    expect(posts[posts.length - 1]).toEqual({
      command: "viewComparisonChanges",
      success: true,
      canceled: false
    });
    const confirmed = executedCommands.filter((args) => args[0] === "vscode.changes");
    expect(confirmed).toHaveLength(2);
    expect(confirmed[1]?.[2]).toHaveLength(201);
    // The dismissed question opened nothing, so only the two opens count.
    expect(telemetryEvents).toEqual([
      { feature: "viewComparisonChanges", ok: true },
      { feature: "viewComparisonChanges", ok: true }
    ]);
  });

  it("builds the GGL Diff tab request with viewDiff's sides and titles", async () => {
    resetVscodeMock();
    const { handlers, posts, openedDiffTabs } = registerHandlersForTest();
    const handler = handlers.get("openDiffTab");
    const hash = "abcdef1234567890";

    expect(handler).toBeDefined();
    await handler?.({
      command: "openDiffTab",
      repo,
      commitHash: hash,
      oldFilePath: "src/example.ts",
      newFilePath: "src/example.ts",
      type: "M"
    });
    await handler?.({
      command: "openDiffTab",
      repo,
      commitHash: hash,
      oldFilePath: "src/example.ts",
      newFilePath: "src/example.ts",
      type: "A"
    });
    await handler?.({
      command: "openDiffTab",
      repo,
      commitHash: hash,
      oldFilePath: "src/example.ts",
      newFilePath: "src/example.ts",
      type: "D"
    });
    await handler?.({
      command: "openDiffTab",
      repo,
      commitHash: hash,
      oldFilePath: "src/before.ts",
      newFilePath: "src/after.ts",
      type: "R"
    });
    // Comparison labels travel as refs, exactly as viewDiff receives them.
    await handler?.({
      command: "openDiffTab",
      repo,
      commitHash: hash,
      oldRef: "feature/old",
      newRef: "HEAD",
      oldFilePath: "src/example.ts",
      newFilePath: "src/example.ts",
      type: "T"
    });
    // A stashed untracked file rides as <hash>^ / <hash>^3 (D03).
    await handler?.({
      command: "openDiffTab",
      repo,
      commitHash: hash,
      oldRef: `${hash}^`,
      newRef: `${hash}^3`,
      oldFilePath: "src/example.ts",
      newFilePath: "src/example.ts",
      type: "M"
    });

    expect(posts[posts.length - 1]).toEqual({ command: "openDiffTab", success: true });
    expect(openedDiffTabs).toEqual([
      {
        repo,
        left: { kind: "revision", ref: `${hash}^`, path: "src/example.ts" },
        right: { kind: "revision", ref: hash, path: "src/example.ts" },
        title: "example.ts (abcd^ ↔ abcd)"
      },
      {
        repo,
        left: { kind: "empty" },
        right: { kind: "revision", ref: hash, path: "src/example.ts" },
        title: "example.ts (Added in abcd)"
      },
      {
        repo,
        left: { kind: "revision", ref: `${hash}^`, path: "src/example.ts" },
        right: { kind: "empty" },
        title: "example.ts (Deleted in abcd)"
      },
      {
        repo,
        left: { kind: "revision", ref: `${hash}^`, path: "src/before.ts" },
        right: { kind: "revision", ref: hash, path: "src/after.ts" },
        title: "after.ts (abcd^ ↔ abcd)"
      },
      {
        repo,
        left: { kind: "revision", ref: "feature/old", path: "src/example.ts" },
        right: { kind: "revision", ref: "HEAD", path: "src/example.ts" },
        title: "example.ts (feature/old ↔ HEAD)"
      },
      {
        repo,
        left: { kind: "revision", ref: `${hash}^`, path: "src/example.ts" },
        right: { kind: "revision", ref: `${hash}^3`, path: "src/example.ts" },
        title: "example.ts (abcd^ ↔ abcd^3)"
      }
    ]);
    // The tab route never opens vscode.diff.
    expect(executedCommands).toHaveLength(0);
  });

  it("opens working-tree comparisons in the tab on the '*' side", async () => {
    resetVscodeMock();
    const { handlers, openedDiffTabs } = registerHandlersForTest();
    const handler = handlers.get("openDiffTab");
    const hash = "abcdef1234567890";

    expect(handler).toBeDefined();
    await handler?.({
      command: "openDiffTab",
      repo,
      commitHash: hash,
      oldRef: hash,
      newRef: "*",
      oldFilePath: "src/example.ts",
      newFilePath: "src/example.ts",
      type: "M"
    });
    // Deleted in the working tree: no file on disk, so the right side is
    // empty where viewDiff opens the revision alone.
    await handler?.({
      command: "openDiffTab",
      repo,
      commitHash: hash,
      oldRef: hash,
      newRef: "*",
      oldFilePath: "src/example.ts",
      newFilePath: "src/example.ts",
      type: "D"
    });
    await handler?.({
      command: "openDiffTab",
      repo,
      commitHash: hash,
      oldRef: "*",
      newRef: hash,
      oldFilePath: "src/example.ts",
      newFilePath: "src/example.ts",
      type: "M"
    });
    // Swapped and added-back: the working-tree side is the missing one.
    await handler?.({
      command: "openDiffTab",
      repo,
      commitHash: hash,
      oldRef: "*",
      newRef: hash,
      oldFilePath: "src/example.ts",
      newFilePath: "src/example.ts",
      type: "A"
    });

    expect(openedDiffTabs).toEqual([
      {
        repo,
        left: { kind: "revision", ref: hash, path: "src/example.ts" },
        right: { kind: "workingTree", path: "src/example.ts" },
        title: "example.ts (abcd ↔ Working Tree)"
      },
      {
        repo,
        left: { kind: "revision", ref: hash, path: "src/example.ts" },
        right: { kind: "empty" },
        title: "example.ts (abcd ↔ Working Tree)"
      },
      {
        repo,
        left: { kind: "workingTree", path: "src/example.ts" },
        right: { kind: "revision", ref: hash, path: "src/example.ts" },
        title: "example.ts (Working Tree ↔ abcd)"
      },
      {
        repo,
        left: { kind: "empty" },
        right: { kind: "revision", ref: hash, path: "src/example.ts" },
        title: "example.ts (Working Tree ↔ abcd)"
      }
    ]);
  });

  it("falls back to viewDiff when the GGL Diff tab is unavailable", async () => {
    resetVscodeMock();
    const { handlers, posts, outputLines, openedDiffTabs, telemetryEvents } =
      registerHandlersForTest(repo, {
        diffTabAvailable: false
      });
    const handler = handlers.get("openDiffTab");
    const hash = "abcdef1234567890";

    expect(handler).toBeDefined();
    await handler?.({
      command: "openDiffTab",
      repo,
      commitHash: hash,
      oldFilePath: "src/example.ts",
      newFilePath: "src/example.ts",
      type: "M"
    });

    expect(posts[posts.length - 1]).toEqual({ command: "openDiffTab", success: true });
    expect(openedDiffTabs).toHaveLength(0);
    // T1: the GGL Diff tab did not open, whatever the fallback then does.
    expect(telemetryEvents).toEqual([{ feature: "tab.diff", ok: false }]);
    expect(outputLines).toContain("[diffTab] unavailable; falling back to vscode.diff");
    const command = executedCommands[executedCommands.length - 1];
    expect(command?.[0]).toBe("vscode.diff");
    expect(command?.[3]).toBe("example.ts (abcd^ ↔ abcd)");

    // The fallback is viewDiff itself, working-tree rules included: a file
    // deleted on disk opens its revision alone.
    await handler?.({
      command: "openDiffTab",
      repo,
      commitHash: hash,
      oldRef: hash,
      newRef: "*",
      oldFilePath: "src/example.ts",
      newFilePath: "src/example.ts",
      type: "D"
    });
    expect(executedCommands[executedCommands.length - 1]?.[0]).toBe("vscode.open");
  });

  it("opens the VS Code Source Control view", async () => {
    resetVscodeMock();
    const { handlers, posts } = registerHandlersForTest();
    const handler = handlers.get("openSourceControl");

    expect(handler).toBeDefined();
    await handler?.({ command: "openSourceControl" });

    expect(posts[posts.length - 1]).toEqual({
      command: "openSourceControl",
      success: true
    });
    expect(executedCommands[executedCommands.length - 1]?.[0]).toBe("workbench.view.scm");
  });

  it("opens safe external URLs and rejects unsafe schemes", async () => {
    resetVscodeMock();
    const { handlers, posts } = registerHandlersForTest();
    const handler = handlers.get("openExternalUrl");

    expect(handler).toBeDefined();
    await handler?.({ command: "openExternalUrl", url: "https://example.test/pull/1" });
    await handler?.({ command: "openExternalUrl", url: "javascript:alert(1)" });

    expect(posts.at(-2)).toEqual({ command: "openExternalUrl", success: true });
    expect(posts.at(-1)).toEqual({ command: "openExternalUrl", success: false });
    expect(openedExternalUris.map((uri) => uri.toString())).toEqual([
      "https://example.test/pull/1"
    ]);
  });

  it("exports and imports repository configuration files", async () => {
    const { handlers, posts, repoStates, repoFileWatcher } = registerHandlersForTest();
    repoStates.set(repo, {
      columnWidths: null,
      displayName: "Test Repo",
      issueLinking: { pattern: "#(\\d+)", urlTemplate: "https://issues.test/$1" }
    });

    const exportHandler = handlers.get("exportRepoConfig");
    expect(exportHandler).toBeDefined();
    await exportHandler?.({ command: "exportRepoConfig", repo });

    expect(posts.at(-1)).toEqual({ command: "exportRepoConfig", status: null });
    expect(repoFileWatcher.mute).toHaveBeenCalled();
    expect(repoFileWatcher.unmute).toHaveBeenCalled();
    const configPath = path.join(repo, ".vscode", "git-graph-libre.json");
    expect(fs.existsSync(configPath)).toBe(true);

    fs.writeFileSync(
      configPath,
      JSON.stringify({
        version: 1,
        repoState: {
          displayName: "Imported Repo",
          showTags: "disabled"
        }
      })
    );

    const importHandler = handlers.get("importRepoConfig");
    expect(importHandler).toBeDefined();
    await importHandler?.({ command: "importRepoConfig", repo });

    expect(posts.at(-1)).toMatchObject({
      command: "importRepoConfig",
      repo,
      status: null,
      state: {
        displayName: "Imported Repo",
        showTags: "disabled"
      }
    });
  });

  it("loads, updates, exports, and imports extension settings", async () => {
    resetVscodeMock();
    setConfigurationValue("git-graph-libre", "graph.fontSize", 17);
    setConfigurationValue("git-graph-libre", "graphColors", [
      "oklch(63% 0.2 245)",
      "oklch(63% 0.2 350)"
    ]);
    const { handlers, posts } = registerHandlersForTest();

    const loadHandler = handlers.get("loadExtensionSettings");
    expect(loadHandler).toBeDefined();
    await loadHandler?.({ command: "loadExtensionSettings", requestId: 91 });

    const manifest = JSON.parse(fs.readFileSync(path.join(process.cwd(), "package.json"), "utf8"));
    const expectedSettings = Object.keys(
      manifest.contributes.configuration.properties as Record<string, unknown>
    ).filter((key) => key.startsWith("git-graph-libre."));
    const loadResponse = posts.at(-1);
    expect(loadResponse).toMatchObject({
      command: "loadExtensionSettings",
      requestId: 91,
      status: null
    });
    if (loadResponse?.command !== "loadExtensionSettings") {
      throw new Error("Missing loadExtensionSettings response");
    }
    const loadedSettings = loadResponse.settings;
    expect(loadedSettings).toHaveLength(expectedSettings.length);
    expect(
      loadedSettings.find((setting) => setting.key === "git-graph-libre.graph.fontSize")
    ).toMatchObject({
      value: 17,
      scope: "global",
      minimum: 8,
      maximum: 24
    });
    expect(
      loadedSettings.find((setting) => setting.key === "git-graph-libre.graphColors")
    ).toMatchObject({
      type: "array",
      value: ["oklch(63% 0.2 245)", "oklch(63% 0.2 350)"]
    });

    const updateHandler = handlers.get("updateExtensionSetting");
    expect(updateHandler).toBeDefined();
    await updateHandler?.({
      command: "updateExtensionSetting",
      key: "git-graph-libre.graph.fontSize",
      value: 99,
      global: true
    });

    expect(configurationUpdates.at(-1)).toEqual({
      section: "git-graph-libre",
      key: "graph.fontSize",
      value: 24,
      target: ConfigurationTarget.Global
    });
    expect(posts.at(-1)).toMatchObject({
      command: "updateExtensionSetting",
      key: "git-graph-libre.graph.fontSize",
      status: null
    });

    await updateHandler?.({
      command: "updateExtensionSetting",
      key: "git-graph-libre.unknown",
      value: true,
      global: true
    });
    expect(posts.at(-1)).toMatchObject({
      command: "updateExtensionSetting",
      key: "git-graph-libre.unknown",
      status: "Unknown setting: git-graph-libre.unknown",
      settings: expect.arrayContaining([
        expect.objectContaining({ key: "git-graph-libre.graph.fontSize" })
      ])
    });

    const exportPath = path.join(repo, "git-graph-libre.settings.json");
    saveDialogResults.push({ fsPath: exportPath });
    const exportHandler = handlers.get("exportExtensionSettings");
    expect(exportHandler).toBeDefined();
    await exportHandler?.({ command: "exportExtensionSettings" });

    expect(shownSaveDialogs).toHaveLength(1);
    expect(posts.at(-1)).toEqual({
      command: "exportExtensionSettings",
      status: null,
      exportedPath: exportPath
    });
    const exported = JSON.parse(fs.readFileSync(exportPath, "utf8"));
    expect(exported).toMatchObject({
      kind: "git-graph-libre.extension-settings",
      version: 1,
      settings: {
        "git-graph-libre.graph.fontSize": 24,
        "git-graph-libre.graphColors": ["oklch(63% 0.2 245)", "oklch(63% 0.2 350)"]
      }
    });
    expect(exported.settings["git-graph-libre.loadMoreCommits"]).toBeUndefined();

    const importPath = path.join(repo, "imported-extension-settings.json");
    fs.writeFileSync(
      importPath,
      JSON.stringify({
        kind: "git-graph-libre.extension-settings",
        version: 1,
        settings: {
          "git-graph-libre.graph.rowHeight": 18,
          "git-graph-libre.unknown": true
        }
      })
    );
    openDialogResults.push([{ fsPath: importPath }]);
    warningMessageResults.push("Apply Settings");
    const importHandler = handlers.get("importExtensionSettings");
    expect(importHandler).toBeDefined();
    await importHandler?.({ command: "importExtensionSettings" });

    expect(shownWarningMessages).toHaveLength(1);
    expect(configurationGlobalValues.get("git-graph-libre.graph.rowHeight")).toBe(18);
    expect(posts.at(-1)).toMatchObject({
      command: "importExtensionSettings",
      status: null,
      importedKeys: ["git-graph-libre.graph.rowHeight"],
      skippedKeys: ["git-graph-libre.unknown"]
    });
  });

  it("asks for a window reload when VS Code doesn't know the setting yet", async () => {
    resetVscodeMock();
    const key = "git-graph-libre.showStatusStrip";
    unregisteredConfigurationKeys.add(key);
    const { handlers, posts } = registerHandlersForTest();
    const update = { command: "updateExtensionSetting", key, value: false, global: true } as const;

    await handlers.get("updateExtensionSetting")?.(update);
    expect(posts.at(-1)).toMatchObject({
      command: "updateExtensionSetting",
      status: expect.any(String),
      reloadRequired: true
    });

    const importPath = path.join(repo, "import-before-reload.json");
    fs.writeFileSync(
      importPath,
      JSON.stringify({
        kind: "git-graph-libre.extension-settings",
        version: 1,
        settings: { [key]: false }
      })
    );
    openDialogResults.push([{ fsPath: importPath }]);
    warningMessageResults.push("Apply Settings");
    await handlers.get("importExtensionSettings")?.({ command: "importExtensionSettings" });
    expect(posts.at(-1)).toMatchObject({
      command: "importExtensionSettings",
      status: expect.any(String),
      reloadRequired: true
    });

    unregisteredConfigurationKeys.clear();
    configurationUpdateErrors.push(new Error("disk full"));
    await handlers.get("updateExtensionSetting")?.(update);
    expect(posts.at(-1)).toMatchObject({ status: "disk full", reloadRequired: false });

    await handlers.get("reloadWindow")?.({ command: "reloadWindow" });
    expect(executedCommands).toContainEqual(["workbench.action.reloadWindow"]);
  });

  it("reports extension settings failures from an unreadable manifest path", async () => {
    resetVscodeMock();
    const badExtensionPath = path.join(repo, "missing-extension");
    const { handlers, posts } = registerHandlersForTest(repo, { extensionPath: badExtensionPath });

    await handlers.get("loadExtensionSettings")?.({
      command: "loadExtensionSettings",
      requestId: 111
    });
    expect(posts.at(-1)).toMatchObject({
      command: "loadExtensionSettings",
      requestId: 111,
      settings: [],
      status: expect.stringContaining("package.json")
    });

    await handlers.get("updateExtensionSetting")?.({
      command: "updateExtensionSetting",
      key: "git-graph-libre.graph.fontSize",
      value: 14,
      global: true
    });
    expect(posts.at(-1)).toMatchObject({
      command: "updateExtensionSetting",
      key: "git-graph-libre.graph.fontSize",
      settings: [],
      status: expect.stringContaining("package.json")
    });

    saveDialogResults.push({ fsPath: path.join(repo, "bad-export.json") });
    await handlers.get("exportExtensionSettings")?.({ command: "exportExtensionSettings" });
    expect(posts.at(-1)).toMatchObject({
      command: "exportExtensionSettings",
      exportedPath: null,
      status: expect.stringContaining("package.json")
    });

    openDialogResults.push(undefined);
    await handlers.get("importExtensionSettings")?.({ command: "importExtensionSettings" });
    expect(posts.at(-1)).toMatchObject({
      command: "importExtensionSettings",
      settings: [],
      importedKeys: [],
      skippedKeys: [],
      status: expect.stringContaining("package.json")
    });
  });

  it("opens generated pull request URLs from the create pull request action", async () => {
    resetVscodeMock();
    const { handlers, posts } = registerHandlersForTest();
    const handler = handlers.get("createPullRequest");

    expect(handler).toBeDefined();
    await handler?.({
      command: "createPullRequest",
      repo,
      branchName: "feature/demo",
      remoteName: "origin",
      remoteUrl: "https://github.com/owner/repo.git",
      baseBranch: "main",
      urlTemplate: "https://{host}/{owner}/{repo}/compare/{baseBranch}...{sourceBranch}",
      pushBeforeCreate: false
    });

    expect(posts.at(-1)).toEqual({ command: "createPullRequest", status: null });
    expect(openedExternalUris.map((uri) => uri.toString())).toEqual([
      "https://github.com/owner/repo/compare/main...feature%2Fdemo"
    ]);
  });

  it("runs rebaseCurrentBranch without opening a terminal", async () => {
    resetVscodeMock();
    const { handlers, posts } = registerHandlersForTest();
    const handler = handlers.get("rebaseCurrentBranch");

    expect(handler).toBeDefined();
    await handler?.({
      command: "rebaseCurrentBranch",
      repo,
      target: "HEAD",
      targetType: "commit",
      ignoreDate: false
    });

    expect(posts[posts.length - 1]).toEqual({
      command: "rebaseCurrentBranch",
      status: null
    });
    expect(createdTerminals).toHaveLength(0);
  });

  it("opens the reflog tab for the graph's known repository (F1-03)", async () => {
    const { handlers, openedReflogTabs, telemetryEvents } = registerHandlersForTest();
    const handler = handlers.get("showReflog");
    expect(handler).toBeDefined();
    await handler?.({ command: "showReflog", repo });
    expect(openedReflogTabs).toEqual([repo]);
    // T1: the route reports only a refused open; an opened tab is reported
    // by its panel, which the injected double here is not.
    expect(telemetryEvents).toEqual([]);
  });

  it("refuses a reflog for a repository the extension does not know (F1-03)", async () => {
    const { handlers, openedReflogTabs, telemetryEvents } = registerHandlersForTest();
    await handlers.get("showReflog")?.({ command: "showReflog", repo: "/elsewhere" });
    expect(openedReflogTabs).toEqual([]);
    // T1: a refused open is a failed open, carrying nothing about the path.
    expect(telemetryEvents).toEqual([{ feature: "tab.reflog", ok: false }]);
    expect(JSON.stringify(telemetryEvents)).not.toContain("elsewhere");
  });

  it("opens the Deep Search tab on what the graph asks for, made safe for Git", async () => {
    const { handlers, openedDeepSearches, telemetryEvents } = registerHandlersForTest();
    const filters = {
      showRemoteBranches: false,
      hiddenRemotes: ["backup"],
      showTags: true,
      branches: ["main", "--output=x"],
      authors: null,
      tags: null
    };
    await handlers.get("showDeepSearch")?.({
      command: "showDeepSearch",
      repo,
      query: { text: "fix", includeUnreachable: true, onlyUnreachable: false },
      filters
    });
    expect(openedDeepSearches).toEqual([
      {
        repo,
        query: { text: "fix", includeUnreachable: true, onlyUnreachable: false },
        filters: { ...filters, branches: ["main"] }
      }
    ]);
    // Its panel reports the open, which the injected double here is not.
    expect(telemetryEvents).toEqual([]);
  });

  it("refuses a Deep Search in a repository the extension does not know", async () => {
    const { handlers, openedDeepSearches, telemetryEvents } = registerHandlersForTest();
    await handlers.get("showDeepSearch")?.({
      command: "showDeepSearch",
      repo: "/elsewhere",
      query: { text: "fix", includeUnreachable: false, onlyUnreachable: false },
      filters: normalizeDeepSearchFilters({})
    });
    expect(openedDeepSearches).toEqual([]);
    expect(telemetryEvents).toEqual([{ feature: "tab.deepSearch", ok: false }]);
  });

  it("opens the blame tab for a known repository and safe path without emitting unapproved telemetry (F4-07)", async () => {
    const { handlers, openedBlameTabs, telemetryEvents } = registerHandlersForTest();
    const handler = handlers.get("showBlame");
    expect(handler).toBeDefined();
    await handler?.({
      command: "showBlame",
      repo,
      filePath: "src/app.ts",
      rev: "abc1234"
    });
    await handler?.({
      command: "showBlame",
      repo,
      filePath: "src/working.ts",
      rev: "*"
    });
    expect(openedBlameTabs).toEqual([
      { repo, filePath: "src/app.ts", rev: "abc1234", targetLine: null },
      { repo, filePath: "src/working.ts", rev: null, targetLine: null }
    ]);
    // T1b: valid opens are reported by the panel once their first load settles,
    // not by the bridge route.
    expect(telemetryEvents).toEqual([]);
  });

  it("refuses showBlame for an unknown repository or unsafe path and reports tab.blame ok:false (F4-07)", async () => {
    const { handlers, openedBlameTabs, telemetryEvents } = registerHandlersForTest();
    const handler = handlers.get("showBlame");
    await handler?.({
      command: "showBlame",
      repo: "/elsewhere",
      filePath: "src/app.ts",
      rev: "abc1234"
    });
    await handler?.({
      command: "showBlame",
      repo,
      filePath: "../secret.txt",
      rev: "abc1234"
    });
    await handler?.({
      command: "showBlame",
      repo,
      filePath: "/etc/passwd",
      rev: "abc1234"
    });
    await handler?.({
      command: "showBlame",
      repo,
      filePath: "",
      rev: "abc1234"
    });
    await handler?.({
      command: "showBlame",
      repo,
      filePath: "src/bad\0file.ts",
      rev: "abc1234"
    });

    expect(openedBlameTabs).toEqual([]);
    expect(telemetryEvents).toEqual([
      { feature: "tab.blame", ok: false },
      { feature: "tab.blame", ok: false },
      { feature: "tab.blame", ok: false },
      { feature: "tab.blame", ok: false },
      { feature: "tab.blame", ok: false }
    ]);
    expect(JSON.stringify(telemetryEvents)).not.toContain("elsewhere");
    expect(JSON.stringify(telemetryEvents)).not.toContain("secret");
  });

  // T1: the Worktrees popup's Copy Path button, measured like the other
  // worktree buttons; the copied path itself never reaches telemetry.
  it("reports the worktree Copy Path button, without the path", async () => {
    resetVscodeMock();
    const { handlers, posts, telemetryEvents } = registerHandlersForTest();
    await handlers.get("copyToClipboard")?.({
      command: "copyToClipboard",
      type: "Worktree Path",
      data: "/home/someone/secret-worktree"
    } as RequestMessage);

    expect(posts[posts.length - 1]).toEqual({
      command: "copyToClipboard",
      type: "Worktree Path",
      success: true
    });
    expect(clipboardWrites).toEqual(["/home/someone/secret-worktree"]);
    expect(telemetryEvents).toEqual([{ feature: "copyWorktreePath", ok: true }]);
    expect(JSON.stringify(telemetryEvents)).not.toContain("secret-worktree");
  });

  it("does not report other clipboard writes", async () => {
    resetVscodeMock();
    const { handlers, telemetryEvents } = registerHandlersForTest();
    await handlers.get("copyToClipboard")?.({
      command: "copyToClipboard",
      type: "Commit Hash",
      data: "a".repeat(40)
    } as RequestMessage);

    expect(telemetryEvents).toEqual([]);
  });

  it("opens the statistics tab for a known repository when available (F3-03)", async () => {
    const { handlers, openedStatsTabs } = registerHandlersForTest();
    await handlers.get("showStatistics")?.({ command: "showStatistics", repo });
    expect(openedStatsTabs).toEqual([repo]);
  });

  it("refuses showStatistics when the engine is unavailable or the repository is unknown (F3-03)", async () => {
    const unavailable = registerHandlersForTest(repo, { statsTabAvailable: false });
    await unavailable.handlers.get("showStatistics")?.({ command: "showStatistics", repo });
    expect(unavailable.openedStatsTabs).toEqual([]);
    expect(unavailable.outputLines).toContain("[statsTab] unavailable; refusing showStatistics");
    expect(unavailable.telemetryEvents).toEqual([{ feature: "tab.statistics", ok: false }]);

    const unknown = registerHandlersForTest();
    await unknown.handlers.get("showStatistics")?.({
      command: "showStatistics",
      repo: "/elsewhere"
    });
    expect(unknown.openedStatsTabs).toEqual([]);
    expect(unknown.telemetryEvents).toEqual([{ feature: "tab.statistics", ok: false }]);
  });
});
