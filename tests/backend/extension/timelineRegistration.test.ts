// SPDX-License-Identifier: AGPL-3.0-or-later

import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";

const vscodeMocks = vi.hoisted(() => ({
  settings: {} as Record<string, unknown>,
  configListener: null as null | ((e: { affectsConfiguration(section: string): boolean }) => void),
  registerTimelineProvider: undefined as unknown,
  registeredCommands: new Map<string, (...args: unknown[]) => unknown>(),
  executeCommand: vi.fn(async (..._args: unknown[]) => {}),
  showErrorMessage: vi.fn(),
  showWarningMessage: vi.fn(),
  showInformationMessage: vi.fn(),
  channelLines: [] as string[],
  repoWatcherCallback: null as null | (() => void),
  lastActiveRepo: null as string | null,
  serializer: null as null | { deserializeWebviewPanel(panel: unknown): Promise<void> }
}));

const showCommitInGraphMock = vi.hoisted(() => vi.fn(() => false));

vi.mock("vscode", () => {
  class MockEventEmitter<T> {
    private readonly listeners = new Set<(value: T) => void>();
    readonly event = (listener: (value: T) => void) => {
      this.listeners.add(listener);
      return { dispose: () => this.listeners.delete(listener) };
    };
    fire(value: T): void {
      for (const listener of [...this.listeners]) listener(value);
    }
    dispose(): void {
      this.listeners.clear();
    }
  }
  return {
    Uri: {
      file: (p: string) => ({ fsPath: p, path: p.replaceAll("\\", "/"), scheme: "file" }),
      from: (parts: { scheme: string; path: string; query?: string }) => ({
        ...parts,
        query: parts.query ?? "",
        fsPath: parts.path,
        toString: () => `${parts.scheme}://${parts.path}?${parts.query ?? ""}`
      })
    },
    EventEmitter: MockEventEmitter,
    window: {
      createOutputChannel: () => ({
        appendLine: (line: string) => vscodeMocks.channelLines.push(line),
        show: vi.fn(),
        dispose: vi.fn()
      }),
      showErrorMessage: (...args: unknown[]) => vscodeMocks.showErrorMessage(...args),
      showWarningMessage: (...args: unknown[]) => vscodeMocks.showWarningMessage(...args),
      showInformationMessage: (...args: unknown[]) => vscodeMocks.showInformationMessage(...args),
      activeTextEditor: undefined,
      createWebviewPanel: vi.fn(() => ({
        webview: { html: "", options: {}, postMessage: vi.fn(), onDidReceiveMessage: vi.fn() },
        visible: true,
        reveal: vi.fn(),
        dispose: vi.fn()
      })),
      registerWebviewPanelSerializer: (
        _type: string,
        serializer: { deserializeWebviewPanel(panel: unknown): Promise<void> }
      ) => {
        vscodeMocks.serializer = serializer;
        return { dispose: () => {} };
      },
      onDidChangeWindowState: () => ({ dispose: () => {} })
    },
    workspace: {
      getConfiguration: () => ({
        get: (key: string, defaultValue: unknown) =>
          key in vscodeMocks.settings ? vscodeMocks.settings[key] : (defaultValue ?? null),
        inspect: () => undefined
      }),
      onDidChangeConfiguration: (
        listener: (e: { affectsConfiguration(section: string): boolean }) => void
      ) => {
        vscodeMocks.configListener = listener;
        return { dispose: () => {} };
      },
      registerFileSystemProvider: () => ({ dispose: () => {} }),
      get registerTimelineProvider() {
        return vscodeMocks.registerTimelineProvider;
      }
    },
    commands: {
      registerCommand: (id: string, handler: (...args: unknown[]) => unknown) => {
        vscodeMocks.registeredCommands.set(id, handler);
        return {
          dispose: () => {
            vscodeMocks.registeredCommands.delete(id);
          }
        };
      },
      executeCommand: (...args: unknown[]) => vscodeMocks.executeCommand(...args)
    },
    version: "1.145.0",
    env: { language: "en", appName: "Visual Studio Code" },
    ViewColumn: { One: 1 },
    ExtensionMode: { Production: 1, Development: 2, Test: 3 }
  };
});

vi.mock("@/avatarManager", () => ({
  AvatarManager: class {
    registerBridge() {}
  }
}));

vi.mock("@/backend/gitClient", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/backend/gitClient")>()),
  gitClientFactory: () => ({ setGitPath: vi.fn(), getInstance: {} })
}));

vi.mock("@/diffDocProvider", () => ({
  DiffDocProvider: class {
    static scheme = "git-graph-libre";
    deps: unknown;
    constructor(deps: unknown) {
      this.deps = deps;
    }
  },
  encodeDiffDocUri: (repo: string, filePath: string, commit: string) => ({
    scheme: "git-graph-libre",
    path: `/${filePath}`,
    query: `commit=${commit}&repo=${repo}`,
    toString: () => `git-graph-libre:///${filePath}?commit=${commit}&repo=${repo}`
  })
}));

vi.mock("@/extension/commandManager", () => ({
  createCommandManager: () => ({ registerAll: () => [] })
}));

vi.mock("@/extension/extensionSettings", () => ({
  explicitExtensionSettings: () => ({})
}));

vi.mock("@/extension/messageHandler", () => ({
  registerMessageHandlers: () => ({ onPanelShown: () => {}, dispose: () => {} })
}));

vi.mock("@/extension/repoManager", () => ({
  createRepoManager: () => ({
    getRepos: () => ({ "/workspace/repo": {} }),
    removeReposNotInWorkspace: vi.fn(async () => {}),
    checkReposExist: vi.fn(async () => true),
    sendRepos: vi.fn()
  })
}));

vi.mock("@/extension/workspaceSearch", () => ({
  createRepoSearch: () => ({
    searchWorkspaceForRepos: vi.fn(async () => {}),
    maxDepthChanged: vi.fn(),
    isVerified: () => true
  })
}));

vi.mock("@/extension/workspaceWatcher", () => ({
  createRepoWatcher: () => ({ startWatching: vi.fn(), dispose: vi.fn() })
}));

vi.mock("@/extensionState", () => ({
  ExtensionState: class {
    getLastActiveRepo() {
      return vscodeMocks.lastActiveRepo;
    }
    setLastActiveRepo(repo: string | null) {
      vscodeMocks.lastActiveRepo = repo;
    }
  }
}));

vi.mock("@/l10n", () => ({
  initL10n: () => {},
  t: (key: string) => (key === "outputChannel.text" ? "Git Graph Libre" : key)
}));

vi.mock("@/repoFileWatcher", () => ({
  RepoFileWatcher: class {
    constructor(cb: () => void) {
      vscodeMocks.repoWatcherCallback = cb;
    }
  }
}));

vi.mock("@/statusBarItem", () => ({
  StatusBarItem: class {
    refresh() {}
  }
}));

vi.mock("@/telemetry", () => ({
  createTelemetryReporter: () => ({ logActivate: vi.fn(), dispose: vi.fn() })
}));

vi.mock("@/telemetry/consentPrompt", () => ({
  createConsentPrompt: () => ({ promptIfUnset: async () => {} })
}));

vi.mock("@/extension/webviewBridge", () => ({
  webviewBridgeFactory: () => ({ post: vi.fn(), onMessage: vi.fn() })
}));

vi.mock("@/extension/webviewPanel", () => ({
  createWebviewPanel: vi.fn(),
  showCommitInGraph: showCommitInGraphMock
}));

import { loadEngineAddon } from "@/backend/engine/addon";
import { activate } from "@/extension";
import {
  createTimelineRegistration,
  TIMELINE_OPEN_COMMIT_COMMAND,
  TIMELINE_PROVIDER_ID,
  type TimelineProvider,
  type TimelineWorkspaceApi
} from "@/extension/timeline";

const logRoots: string[] = [];
afterAll(() => {
  for (const root of logRoots) fs.rmSync(root, { recursive: true, force: true });
});

beforeEach(() => {
  vscodeMocks.configListener = null;
  vscodeMocks.registerTimelineProvider = undefined;
  vscodeMocks.registeredCommands.clear();
  vscodeMocks.executeCommand.mockClear();
  vscodeMocks.showErrorMessage.mockClear();
  vscodeMocks.showWarningMessage.mockClear();
  vscodeMocks.showInformationMessage.mockClear();
  vscodeMocks.channelLines.length = 0;
  vscodeMocks.repoWatcherCallback = null;
  vscodeMocks.lastActiveRepo = null;
  vscodeMocks.serializer = null;
  showCommitInGraphMock.mockReset();
  showCommitInGraphMock.mockReturnValue(false);
  for (const key of Object.keys(vscodeMocks.settings)) delete vscodeMocks.settings[key];
});

function makeConfig() {
  return {
    backend: () => "auto" as const,
    gitPath: () => "git",
    dateType: () => "Author Date" as const,
    shortHashLength: () => 8
  };
}

function makeContext() {
  const logRoot = fs.mkdtempSync(path.join(os.tmpdir(), "ggl-timeline-act-"));
  logRoots.push(logRoot);
  return {
    subscriptions: [] as { dispose(): void }[],
    logUri: { fsPath: path.join(logRoot, "logs") },
    globalState: { get: () => undefined, update: async () => {} },
    extensionPath: "",
    extension: { packageJSON: { version: "1.13.1" } }
  } as unknown as import("vscode").ExtensionContext;
}

describe("createTimelineRegistration", () => {
  it("skips registration when the engine gate is false", () => {
    const registerFn = vi.fn(() => ({ dispose: vi.fn() }));
    const registerCommand = vi.fn(() => ({ dispose: vi.fn() }));
    const logs: string[] = [];

    const reg = createTimelineRegistration({
      config: makeConfig(),
      repoManager: { getRepos: () => ({}) },
      logger: { log: (line) => logs.push(line) },
      isAvailable: () => false,
      workspaceApi: { registerTimelineProvider: registerFn },
      commandApi: { registerCommand }
    });

    expect(reg.sync()).toBe(false);
    expect(reg.isRegistered()).toBe(false);
    expect(registerFn).not.toHaveBeenCalled();
    expect(registerCommand).not.toHaveBeenCalled();
    expect(logs).toEqual([]);
    reg.dispose();
  });

  it("skips registration cleanly when registerTimelineProvider is missing", () => {
    const registerCommand = vi.fn(() => ({ dispose: vi.fn() }));
    const logs: string[] = [];

    const reg = createTimelineRegistration({
      config: makeConfig(),
      repoManager: { getRepos: () => ({}) },
      logger: { log: (line) => logs.push(line) },
      isAvailable: () => true,
      workspaceApi: {},
      commandApi: { registerCommand }
    });

    expect(reg.sync()).toBe(false);
    expect(reg.isRegistered()).toBe(false);
    expect(registerCommand).not.toHaveBeenCalled();
    expect(logs).toEqual([]);
    reg.dispose();
  });

  it("catches a throwing registerTimelineProvider (VS Code 1.101), logs one line, and shows nothing to the user", () => {
    const registerFn = vi.fn(() => {
      throw new Error("Extension CANNOT use API proposal: timeline");
    });
    const registerCommand = vi.fn(() => ({ dispose: vi.fn() }));
    const emitterDispose = vi.fn();
    const logs: string[] = [];

    const reg = createTimelineRegistration({
      config: makeConfig(),
      repoManager: { getRepos: () => ({}) },
      logger: { log: (line) => logs.push(line) },
      isAvailable: () => true,
      workspaceApi: { registerTimelineProvider: registerFn },
      commandApi: { registerCommand },
      createEmitter: () => ({
        event: () => ({ dispose: () => {} }),
        fire: () => {},
        dispose: emitterDispose
      })
    });

    expect(reg.sync()).toBe(false);
    expect(reg.isRegistered()).toBe(false);
    expect(registerFn).toHaveBeenCalledTimes(1);
    expect(registerCommand).not.toHaveBeenCalled();
    expect(emitterDispose).toHaveBeenCalledTimes(1);
    expect(logs).toHaveLength(1);
    expect(logs[0]).toContain("[timeline]");
    expect(logs[0]).toContain("API proposal: timeline");
    expect(vscodeMocks.showErrorMessage).not.toHaveBeenCalled();
    expect(vscodeMocks.showWarningMessage).not.toHaveBeenCalled();
    expect(vscodeMocks.showInformationMessage).not.toHaveBeenCalled();

    // Subsequent syncs do not retry or log again on an unsupported host.
    expect(reg.sync()).toBe(false);
    expect(registerFn).toHaveBeenCalledTimes(1);
    expect(logs).toHaveLength(1);
    reg.dispose();
  });

  it("catches a throwing workspace.registerTimelineProvider getter with one log line", () => {
    const logs: string[] = [];
    const workspaceApi: TimelineWorkspaceApi = {};
    Object.defineProperty(workspaceApi, "registerTimelineProvider", {
      get() {
        throw new Error("proposed API getter blocked");
      }
    });

    const reg = createTimelineRegistration({
      config: makeConfig(),
      repoManager: { getRepos: () => ({}) },
      logger: { log: (line) => logs.push(line) },
      isAvailable: () => true,
      workspaceApi
    });

    expect(reg.sync()).toBe(false);
    expect(logs).toHaveLength(1);
    expect(logs[0]).toContain("proposed API getter blocked");
    reg.dispose();
  });

  it("registers with VS Code 1.145 4-arg signature, wires open-commit command, and follows gate flips", async () => {
    let available = true;
    const providerDispose = vi.fn();
    const commandDispose = vi.fn();
    const capturedCalls: Array<[string, string, string | readonly string[], TimelineProvider]> = [];
    const workspaceApi: TimelineWorkspaceApi = {
      registerTimelineProvider(id, label, scheme, provider) {
        capturedCalls.push([id, label, scheme, provider]);
        return { dispose: providerDispose };
      }
    };
    const commands = new Map<string, (...args: unknown[]) => unknown>();
    const commandApi = {
      registerCommand: (id: string, handler: (...args: unknown[]) => unknown) => {
        commands.set(id, handler);
        return {
          dispose: () => {
            commands.delete(id);
            commandDispose();
          }
        };
      }
    };
    const openCommitInGraph = vi.fn();

    const reg = createTimelineRegistration({
      config: makeConfig(),
      repoManager: { getRepos: () => ({ "/workspace/repo": { columnWidths: null } }) },
      logger: { log: () => {} },
      isAvailable: () => available,
      workspaceApi,
      commandApi,
      openCommitInGraph,
      translate: (key) => (key === "outputChannel.text" ? "Git Graph Libre" : key)
    });

    expect(reg.sync()).toBe(true);
    expect(reg.isRegistered()).toBe(true);
    expect(capturedCalls).toHaveLength(1);
    expect(capturedCalls[0]?.[0]).toBe(TIMELINE_PROVIDER_ID);
    expect(capturedCalls[0]?.[1]).toBe("Git Graph Libre");
    expect(capturedCalls[0]?.[2]).toBe("file");
    expect(typeof capturedCalls[0]?.[3].provideTimeline).toBe("function");

    // Clicking an item executes the registered Git Graph reveal command.
    const handler = commands.get(TIMELINE_OPEN_COMMIT_COMMAND);
    expect(handler).toBeTypeOf("function");
    const validHash = "a".repeat(40);
    await handler?.("/workspace/repo", validHash);
    expect(openCommitInGraph).toHaveBeenCalledWith("/workspace/repo", validHash);

    // Malformed arguments are ignored safely.
    openCommitInGraph.mockClear();
    await handler?.("", validHash);
    await handler?.("/workspace/repo", "not-a-hash");
    expect(openCommitInGraph).not.toHaveBeenCalled();

    // Gate flips off -> unregisters provider and command.
    available = false;
    expect(reg.sync()).toBe(false);
    expect(reg.isRegistered()).toBe(false);
    expect(providerDispose).toHaveBeenCalledTimes(1);
    expect(commandDispose).toHaveBeenCalledTimes(1);

    // Gate flips back on -> re-registers cleanly.
    available = true;
    expect(reg.sync()).toBe(true);
    expect(reg.isRegistered()).toBe(true);
    expect(capturedCalls).toHaveLength(2);

    reg.dispose();
    expect(reg.isRegistered()).toBe(false);
    expect(providerDispose).toHaveBeenCalledTimes(2);
    expect(commandDispose).toHaveBeenCalledTimes(2);
  });

  it("opens Git Graph and reveals the commit through the default command handler", async () => {
    const commands = new Map<string, (...args: unknown[]) => unknown>();
    const reg = createTimelineRegistration({
      config: makeConfig(),
      repoManager: { getRepos: () => ({ "/workspace/repo": { columnWidths: null } }) },
      logger: { log: () => {} },
      isAvailable: () => true,
      workspaceApi: { registerTimelineProvider: () => ({ dispose: () => {} }) },
      commandApi: {
        registerCommand: (id, handler) => {
          commands.set(id, handler);
          return { dispose: () => commands.delete(id) };
        }
      }
    });
    expect(reg.sync()).toBe(true);

    const hash = "b".repeat(40);
    const handler = commands.get(TIMELINE_OPEN_COMMIT_COMMAND);

    // When graph is closed, opens graph on repo then reveals commit.
    showCommitInGraphMock.mockReturnValueOnce(false).mockReturnValueOnce(true);
    await handler?.("/workspace/repo", hash);
    expect(vscodeMocks.executeCommand).toHaveBeenCalledWith("git-graph-libre.view", {
      rootUri: expect.objectContaining({ fsPath: "/workspace/repo" })
    });
    expect(showCommitInGraphMock).toHaveBeenCalledTimes(2);

    // When graph is already open, reveals directly without re-running view command.
    vscodeMocks.executeCommand.mockClear();
    showCommitInGraphMock.mockClear();
    showCommitInGraphMock.mockReturnValueOnce(true);
    await handler?.("/workspace/repo", hash);
    expect(vscodeMocks.executeCommand).not.toHaveBeenCalled();
    expect(showCommitInGraphMock).toHaveBeenCalledWith("/workspace/repo", hash);
    reg.dispose();
  });

  it("reports an opened entry by the command's fixed id and outcome only", async () => {
    const commands = new Map<string, (...args: unknown[]) => unknown>();
    const sent: Array<{ feature: string; ok: boolean }> = [];
    const openCommitInGraph = vi.fn(async () => {});
    const reg = createTimelineRegistration({
      config: makeConfig(),
      repoManager: { getRepos: () => ({}) },
      logger: { log: () => {} },
      telemetry: { logFeature: (feature, ok) => sent.push({ feature, ok }) },
      isAvailable: () => true,
      workspaceApi: { registerTimelineProvider: () => ({ dispose: () => {} }) },
      commandApi: {
        registerCommand: (id, handler) => {
          commands.set(id, handler);
          return { dispose: () => commands.delete(id) };
        }
      },
      openCommitInGraph
    });
    expect(reg.sync()).toBe(true);
    const handler = commands.get(TIMELINE_OPEN_COMMIT_COMMAND);
    const hash = "c".repeat(40);

    await handler?.("/workspace/repo", "not-a-hash");
    expect(sent).toEqual([]);

    await handler?.("/workspace/repo", hash);
    openCommitInGraph.mockRejectedValueOnce(new Error("boom"));
    await expect(handler?.("/workspace/repo", hash)).rejects.toThrow("boom");
    expect(sent).toEqual([
      { feature: TIMELINE_OPEN_COMMIT_COMMAND, ok: true },
      { feature: TIMELINE_OPEN_COMMIT_COMMAND, ok: false }
    ]);
    reg.dispose();
  });

  it("rolls back provider registration if registering the item command throws", () => {
    const providerDispose = vi.fn();
    const emitterDispose = vi.fn();
    const logs: string[] = [];

    const reg = createTimelineRegistration({
      config: makeConfig(),
      repoManager: { getRepos: () => ({}) },
      logger: { log: (line) => logs.push(line) },
      isAvailable: () => true,
      workspaceApi: { registerTimelineProvider: () => ({ dispose: providerDispose }) },
      commandApi: {
        registerCommand: () => {
          throw new Error("command already exists");
        }
      },
      createEmitter: () => ({
        event: () => ({ dispose: () => {} }),
        fire: () => {},
        dispose: emitterDispose
      })
    });

    expect(reg.sync()).toBe(false);
    expect(reg.isRegistered()).toBe(false);
    expect(providerDispose).toHaveBeenCalledTimes(1);
    expect(emitterDispose).toHaveBeenCalledTimes(1);
    expect(logs).toHaveLength(1);
    expect(logs[0]).toContain("command already exists");
    reg.dispose();
  });

  it("forwards notifyRepoChanged only while registered", async () => {
    const events: unknown[] = [];
    let capturedProvider: TimelineProvider | null = null;
    const reg = createTimelineRegistration({
      config: makeConfig(),
      repoManager: { getRepos: () => ({ "/workspace/repo": { columnWidths: null } }) },
      logger: { log: () => {} },
      isAvailable: () => true,
      workspaceApi: {
        registerTimelineProvider: (_id, _label, _scheme, provider) => {
          capturedProvider = provider;
          return { dispose: () => {} };
        }
      },
      commandApi: { registerCommand: () => ({ dispose: () => {} }) },
      resolveFileTarget: async () => ({ repo: "/workspace/repo", filePath: "src/app.ts" }),
      readHistory: async () => ({
        commits: [],
        hasMore: false,
        filePath: "src/app.ts",
        error: null
      })
    });

    // Before registration -> no-op
    reg.notifyRepoChanged("/workspace/repo");
    expect(reg.sync()).toBe(true);
    const provider = capturedProvider as TimelineProvider | null;
    expect(provider).not.toBeNull();
    provider?.onDidChangeTimeline?.((uri) => events.push(uri));

    const fileUri = {
      scheme: "file",
      fsPath: "/workspace/repo/src/app.ts",
      path: "/workspace/repo/src/app.ts",
      toString: () => "file:///workspace/repo/src/app.ts"
    } as unknown as import("vscode").Uri;
    await provider?.provideTimeline(
      fileUri,
      { triggerKind: 2 },
      { isCancellationRequested: false, onCancellationRequested: () => ({ dispose: () => {} }) }
    );

    reg.notifyRepoChanged("/workspace/other");
    expect(events).toEqual([]);
    reg.notifyRepoChanged("/workspace/repo");
    expect(events).toEqual([fileUri]);

    reg.dispose();
    reg.notifyRepoChanged("/workspace/repo");
    expect(events).toHaveLength(1);
  });
});

describe("activate timeline wiring", () => {
  it("registers on activation when engine and host API allow it, forwards watcher changes, and unregisters on git-cli switch", async () => {
    const addon = loadEngineAddon();
    const engineHasStats =
      typeof addon?.authorStats === "function" && typeof addon?.activityHeatmap === "function";
    const providerDispose = vi.fn();
    let registeredProvider: TimelineProvider | null = null;
    const registerTimelineProvider = vi.fn(
      (
        _id: string,
        _label: string,
        _scheme: string | readonly string[],
        provider: TimelineProvider
      ) => {
        registeredProvider = provider;
        return { dispose: providerDispose };
      }
    );
    vscodeMocks.registerTimelineProvider = registerTimelineProvider;
    vscodeMocks.settings.backend = "auto";
    vscodeMocks.lastActiveRepo = "/workspace/repo";

    const context = makeContext();
    activate(context);

    if (engineHasStats) {
      expect(registerTimelineProvider).toHaveBeenCalledTimes(1);
      expect(registerTimelineProvider).toHaveBeenCalledWith(
        TIMELINE_PROVIDER_ID,
        "Git Graph Libre",
        "file",
        expect.objectContaining({ provideTimeline: expect.any(Function) })
      );

      // Open the graph panel so extension.ts constructs RepoFileWatcher and wires notifyRepoChanged.
      await vscodeMocks.serializer?.deserializeWebviewPanel({
        webview: { html: "", options: {}, postMessage: vi.fn(), onDidReceiveMessage: vi.fn() },
        visible: true,
        reveal: vi.fn(),
        dispose: vi.fn()
      });
      expect(vscodeMocks.repoWatcherCallback).toBeTypeOf("function");

      const changes: unknown[] = [];
      (registeredProvider as TimelineProvider | null)?.onDidChangeTimeline?.((e) =>
        changes.push(e)
      );
      // No shown files yet -> watcher tick fires nothing.
      vscodeMocks.repoWatcherCallback?.();
      expect(changes).toEqual([]);

      vscodeMocks.settings.backend = "git-cli";
      vscodeMocks.configListener?.({
        affectsConfiguration: (s) => s === "git-graph-libre.backend"
      });
      expect(providerDispose).toHaveBeenCalledTimes(1);

      vscodeMocks.settings.backend = "auto";
      vscodeMocks.configListener?.({
        affectsConfiguration: (s) => s === "git-graph-libre.backend"
      });
      expect(registerTimelineProvider).toHaveBeenCalledTimes(2);
    } else {
      expect(registerTimelineProvider).not.toHaveBeenCalled();
    }

    for (const sub of context.subscriptions) sub.dispose();
  });

  it("logs once and keeps activating when host registerTimelineProvider throws", () => {
    const addon = loadEngineAddon();
    const engineHasStats =
      typeof addon?.authorStats === "function" && typeof addon?.activityHeatmap === "function";
    vscodeMocks.registerTimelineProvider = vi.fn(() => {
      throw new Error("proposed api timeline not enabled");
    });
    vscodeMocks.settings.backend = "auto";

    const context = makeContext();
    expect(() => activate(context)).not.toThrow();

    const timelineLogs = vscodeMocks.channelLines.filter((line) => line.includes("[timeline]"));
    expect(timelineLogs).toHaveLength(engineHasStats ? 1 : 0);
    expect(vscodeMocks.showErrorMessage).not.toHaveBeenCalled();
    expect(vscodeMocks.showWarningMessage).not.toHaveBeenCalled();

    for (const sub of context.subscriptions) sub.dispose();
  });
});
