// SPDX-License-Identifier: AGPL-3.0-or-later
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { git, makeRepo, removeDir } from "@tests/backend/helpers";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

const channelLines: string[] = [];

type FakePanel = {
  webview: {
    html: string;
    cspSource: string;
    asWebviewUri: (uri: { fsPath: string; path: string }) => { toString(): string };
    postMessage: ReturnType<typeof vi.fn<(msg: unknown) => Promise<boolean>>>;
    onDidReceiveMessage: (cb: (msg: unknown) => void | Promise<void>) => { dispose(): void };
    options: Record<string, unknown>;
  };
  visible: boolean;
  iconPath: unknown;
  reveal: ReturnType<typeof vi.fn<() => void>>;
  dispose: ReturnType<typeof vi.fn<() => void>>;
  onDidDispose: (cb: () => void) => { dispose(): void };
  onDidChangeViewState: (cb: () => void) => { dispose(): void };
  receiveMessage: (msg: unknown) => Promise<void>;
};

const vscodeMocks = vi.hoisted(() => ({
  settings: {} as Record<string, unknown>,
  workspaceFolders: undefined as undefined | { uri: { fsPath: string; path: string } }[],
  registeredCommands: new Map<string, (...args: unknown[]) => unknown>(),
  createdPanels: [] as FakePanel[],
  focusListener: null as null | ((state: { focused: boolean }) => void),
  /** Every live listener, as in VS Code: an open graph panel adds one of its own. */
  configListeners: new Set<(e: { affectsConfiguration(section: string): boolean }) => void>(),
  serializer: null as null | {
    deserializeWebviewPanel(panel: unknown): Promise<void>;
  }
}));

const panelStub = vi.hoisted(() => ({
  create: vi.fn((_opts: { panel: unknown }) => ({
    reveal: vi.fn(),
    startHistorySearch: vi.fn(),
    getLanguage: () => undefined,
    refreshComponentStatus: async () => {},
    applyTelemetryConsentChange: () => {},
    dispose: vi.fn()
  }))
}));

const gitClientStub = vi.hoisted(() => ({
  factory: vi.fn((..._args: unknown[]) => gitClientStub.client),
  client: {
    setGitPath: vi.fn(),
    getInstance: {}
  }
}));

const repoSearchStub = vi.hoisted(() => ({
  searchWorkspaceForRepos: vi.fn(async () => {}),
  maxDepthChanged: vi.fn()
}));

const repoManagerStub = vi.hoisted(() => ({
  removeReposNotInWorkspace: vi.fn(async () => {}),
  checkReposExist: vi.fn(async () => true),
  sendRepos: vi.fn()
}));

vi.mock("vscode", () => ({
  Uri: {
    file: (p: string) => ({ fsPath: p, path: p, toString: () => p })
  },
  window: {
    createOutputChannel: () => ({
      appendLine: (line: string) => {
        channelLines.push(line);
      },
      show: vi.fn(),
      dispose: vi.fn()
    }),
    createStatusBarItem: () => ({
      name: "",
      command: "",
      text: "",
      tooltip: "",
      show: vi.fn(),
      hide: vi.fn(),
      dispose: vi.fn()
    }),
    showInformationMessage: vi.fn(async () => undefined),
    showWarningMessage: vi.fn(async () => undefined),
    showErrorMessage: vi.fn(async () => undefined),
    activeTextEditor: undefined,
    createWebviewPanel: vi.fn(() => {
      const messageListeners: ((msg: unknown) => void | Promise<void>)[] = [];
      const disposeListeners: (() => void)[] = [];
      const panel: FakePanel = {
        webview: {
          html: "",
          cspSource: "vscode-resource:",
          asWebviewUri: (uri) => ({ toString: () => uri.path }),
          postMessage: vi.fn(async () => true),
          onDidReceiveMessage: (cb) => {
            messageListeners.push(cb);
            return { dispose: () => {} };
          },
          options: {}
        },
        visible: true,
        iconPath: undefined,
        reveal: vi.fn(),
        dispose: vi.fn(() => {
          for (const listener of disposeListeners.splice(0)) listener();
        }),
        onDidDispose: (cb) => {
          disposeListeners.push(cb);
          return { dispose: () => {} };
        },
        onDidChangeViewState: () => ({ dispose: () => {} }),
        async receiveMessage(msg: unknown) {
          for (const listener of messageListeners) await listener(msg);
        }
      };
      vscodeMocks.createdPanels.push(panel);
      return panel;
    }),
    registerWebviewPanelSerializer: (_type: string, serializer: never) => {
      vscodeMocks.serializer = serializer;
      return { dispose: () => {} };
    },
    onDidChangeWindowState: (listener: (state: { focused: boolean }) => void) => {
      vscodeMocks.focusListener = listener;
      return { dispose: () => {} };
    }
  },
  workspace: {
    isTrusted: true,
    get workspaceFolders() {
      return vscodeMocks.workspaceFolders;
    },
    getConfiguration: (section?: string) => ({
      get: (key: string, defaultValue: unknown) => {
        const qualified = section ? `${section}.${key}` : key;
        if (qualified in vscodeMocks.settings) return vscodeMocks.settings[qualified];
        if (key in vscodeMocks.settings) return vscodeMocks.settings[key];
        return defaultValue ?? null;
      },
      inspect: () => undefined
    }),
    onDidChangeConfiguration: (
      listener: (e: { affectsConfiguration(section: string): boolean }) => void
    ) => {
      vscodeMocks.configListeners.add(listener);
      return { dispose: () => vscodeMocks.configListeners.delete(listener) };
    },
    onDidChangeWorkspaceFolders: () => ({ dispose: () => {} }),
    createFileSystemWatcher: () => ({
      onDidCreate: () => ({ dispose: () => {} }),
      onDidChange: () => ({ dispose: () => {} }),
      onDidDelete: () => ({ dispose: () => {} }),
      dispose: () => {}
    }),
    onDidCloseTextDocument: () => ({ dispose: () => {} }),
    registerFileSystemProvider: () => ({ dispose: () => {} })
  },
  commands: {
    registerCommand: (id: string, handler: (...args: unknown[]) => unknown) => {
      vscodeMocks.registeredCommands.set(id, handler);
      return { dispose: () => {} };
    },
    executeCommand: vi.fn(async () => {})
  },
  EventEmitter: class {
    event = () => ({ dispose: () => {} });
    fire() {}
    dispose() {}
  },
  version: "1.95.0",
  env: { language: "en", appName: "Visual Studio Code" },
  l10n: { t: (key: string) => key },
  ViewColumn: { One: 1 },
  StatusBarAlignment: { Left: 1, Right: 2 },
  ExtensionMode: { Production: 1, Development: 2, Test: 3 }
}));

vi.mock("@/avatarManager", () => ({
  AvatarManager: class {
    registerBridge() {}
  }
}));

vi.mock("@/backend/gitClient", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  gitClientFactory: (...args: unknown[]) => gitClientStub.factory(...args)
}));

vi.mock("@/diffDocProvider", () => ({
  DiffDocProvider: class {
    static scheme = "git-graph-libre";
    client: unknown;
    constructor(client: unknown) {
      this.client = client;
    }
  }
}));

vi.mock("@/extension/commandManager", () => ({
  createCommandManager: () => ({ registerAll: () => [] })
}));

vi.mock("@/extension/extensionSettings", () => ({
  explicitExtensionSettings: () => ({})
}));

vi.mock("@/extension/messageHandler", () => ({
  registerMessageHandlers: () => ({ onPanelShown: () => {} })
}));

vi.mock("@/extension/repoManager", () => ({
  createRepoManager: () => repoManagerStub
}));

vi.mock("@/extension/workspaceSearch", () => ({
  createRepoSearch: () => repoSearchStub
}));

vi.mock("@/extension/workspaceWatcher", () => ({
  createRepoWatcher: () => ({ startWatching: vi.fn() })
}));

vi.mock("@/extensionState", () => ({
  ExtensionState: class {
    getLastActiveRepo() {
      return null;
    }
    setLastActiveRepo() {}
  }
}));

vi.mock("@/l10n", () => ({
  initL10n: () => {},
  t: (key: string) => key
}));

vi.mock("@/repoFileWatcher", () => ({
  RepoFileWatcher: class {
    callback: unknown;
    constructor(callback: unknown) {
      this.callback = callback;
    }
  }
}));

vi.mock("@/statusBarItem", () => ({
  StatusBarItem: class {
    refresh() {}
  }
}));

vi.mock("@/telemetry", () => ({
  createTelemetryReporter: () => ({
    logActivate: vi.fn(),
    logFeature: vi.fn(),
    dispose: () => {}
  })
}));

vi.mock("@/telemetry/consentPrompt", () => ({
  createConsentPrompt: () => ({ promptIfUnset: async () => {} })
}));

vi.mock("@/extension/webviewBridge", () => ({
  webviewBridgeFactory: () => ({ post: vi.fn(), onMessage: vi.fn() })
}));

vi.mock("@/extension/webviewPanel", () => ({
  createWebviewPanel: panelStub.create
}));

import * as vscode from "vscode";

import { activate } from "@/extension";

const logRoots: string[] = [];
afterAll(() => {
  for (const root of logRoots) fs.rmSync(root, { recursive: true, force: true });
});

function makeContext() {
  const logRoot = fs.mkdtempSync(path.join(os.tmpdir(), "ggl-activate-"));
  logRoots.push(logRoot);
  return {
    subscriptions: [] as { dispose(): void }[],
    logUri: { fsPath: path.join(logRoot, "logs") },
    globalState: { get: () => undefined, update: async () => {} },
    extensionPath: "",
    extension: { packageJSON: { version: "1.5.1" } }
  } as unknown as import("vscode").ExtensionContext;
}

/** Tells every listener that settings changed, as VS Code does. */
function changeSettings(affectsConfiguration: (section: string) => boolean) {
  for (const listener of [...vscodeMocks.configListeners]) listener({ affectsConfiguration });
}

describe("activate git.path rescan", () => {
  beforeEach(() => {
    vscodeMocks.configListeners.clear();
  });

  it("writes the session header once, with the host and the log file path", async () => {
    channelLines.length = 0;
    const context = makeContext();
    activate(context);
    await vi.waitFor(() =>
      expect(channelLines.filter((line) => line.includes("[session] engine"))).toHaveLength(1)
    );
    const session = channelLines.filter((line) => line.includes("[session]"));
    expect(session).toHaveLength(5);
    expect(session[0]).toContain('extension=1.5.1 host=1.95.0 app="Visual Studio Code"');
    expect(session[2]).toContain("git-graph-libre.log");
    expect(session[2]).toContain("backend=");
  });

  it("creates the log mirror folder under the context's logUri", () => {
    const context = makeContext();
    activate(context);

    expect(
      fs.existsSync((context as unknown as { logUri: { fsPath: string } }).logUri.fsPath)
    ).toBe(true);
  });

  it("repoints the client and rescans when git.path changes", () => {
    gitClientStub.factory.mockClear();
    gitClientStub.client.setGitPath.mockClear();
    repoSearchStub.searchWorkspaceForRepos.mockClear();
    activate(makeContext());

    expect(gitClientStub.factory).toHaveBeenCalledWith("", "git", expect.any(Function));
    expect(vscodeMocks.configListeners.size).toBeGreaterThan(0);
    changeSettings((section) => section === "git.path");

    expect(gitClientStub.client.setGitPath).toHaveBeenCalledWith("git");
    expect(repoSearchStub.searchWorkspaceForRepos).toHaveBeenCalledWith(true);
    expect(channelLines.some((line) => line.includes("[config] git.path changed"))).toBe(true);
  });

  // Trust granted in an external terminal changes nothing VS Code watches;
  // coming back to the window is the moment to look again.
  it("rediscovers repositories when the window regains focus, not when it loses it", () => {
    activate(makeContext());
    repoSearchStub.searchWorkspaceForRepos.mockClear();

    vscodeMocks.focusListener?.({ focused: false });
    expect(repoSearchStub.searchWorkspaceForRepos).not.toHaveBeenCalled();
    vscodeMocks.focusListener?.({ focused: true });
    expect(repoSearchStub.searchWorkspaceForRepos).toHaveBeenCalledTimes(1);
  });

  it("sends the list again at once when the repository order changes", () => {
    activate(makeContext());
    repoManagerStub.sendRepos.mockClear();

    changeSettings((section) => section === "git-graph-libre.repository.order");

    expect(repoManagerStub.sendRepos).toHaveBeenCalledTimes(1);
  });

  it("ignores unrelated configuration changes", () => {
    activate(makeContext());
    const calls = gitClientStub.client.setGitPath.mock.calls.length;

    changeSettings(() => false);

    expect(gitClientStub.client.setGitPath.mock.calls).toHaveLength(calls);
  });
});

// Runs before the cases below, while no graph panel is live, so closing the
// restored tab can only come from the setting, not from the duplicate path.
describe("activate webview panel serializer with restoring off", () => {
  it("closes a restored tab without opening the graph", async () => {
    vscodeMocks.settings.restoreTabOnStartup = false;
    try {
      activate(makeContext());
      const restored = { webview: {}, visible: true, dispose: vi.fn(), reveal: vi.fn() };

      await vscodeMocks.serializer?.deserializeWebviewPanel(restored);

      expect(restored.dispose).toHaveBeenCalledTimes(1);
      expect(panelStub.create).not.toHaveBeenCalled();
      expect(
        channelLines.some((line) =>
          line.includes("[panel] restore skipped (restoreTabOnStartup=false)")
        )
      ).toBe(true);
    } finally {
      delete vscodeMocks.settings.restoreTabOnStartup;
    }
  });
});

// Order-coupled on purpose: `currentPanel` is module state in extension.ts,
// so the duplicate-restore case needs the panel the first case rebound.
describe("activate webview panel serializer", () => {
  it("rebinds a restored panel instead of creating a new one, then rescans", async () => {
    activate(makeContext());
    expect(vscodeMocks.serializer).not.toBeNull();
    const restored = { webview: {}, visible: true, dispose: vi.fn(), reveal: vi.fn() };

    await vscodeMocks.serializer?.deserializeWebviewPanel(restored);

    expect(panelStub.create).toHaveBeenCalledTimes(1);
    expect(panelStub.create.mock.calls[0]?.[0]).toMatchObject({ panel: restored });
    expect(repoSearchStub.searchWorkspaceForRepos).toHaveBeenCalled();
    expect(restored.dispose).not.toHaveBeenCalled();
  });

  it("disposes a duplicate restored panel when a graph panel is already live", async () => {
    let disposed = 0;
    const duplicate = {
      webview: {},
      visible: true,
      dispose: () => {
        disposed += 1;
      },
      reveal: vi.fn()
    };

    await vscodeMocks.serializer?.deserializeWebviewPanel(duplicate);

    expect(disposed).toBe(1);
    // Call counts reset between tests; no new panel may be created here.
    expect(panelStub.create).not.toHaveBeenCalled();
  });
});

function findRealGitOnPath(): string | null {
  const names = process.platform === "win32" ? ["git.exe", "git"] : ["git"];
  for (const dir of (process.env.PATH ?? "").split(path.delimiter)) {
    if (dir === "") continue;
    for (const name of names) {
      const candidate = path.join(dir, name);
      if (fs.existsSync(candidate)) return candidate;
    }
  }
  return null;
}

function makeMemoryMemento(initial: Record<string, unknown> = {}) {
  const store = new Map<string, unknown>(Object.entries(initial));
  return {
    keys: () => [...store.keys()],
    get: <T>(key: string, defaultValue?: T): T =>
      store.has(key) ? (store.get(key) as T) : (defaultValue as T),
    update: async (key: string, value: unknown) => {
      if (value === undefined) store.delete(key);
      else store.set(key, value);
    }
  };
}

// Runs the real `activate()` against only the `vscode` stand-in above so every
// `git.path` shape and a deleted last repository exercise the real Git client,
// command registration, workspace scan, and startup-screen wiring.
describe("activate startup with real git client and discovery", () => {
  const savedGlobal = process.env.GIT_CONFIG_GLOBAL;
  const savedNoSystem = process.env.GIT_CONFIG_NOSYSTEM;
  let tempRoot: string;
  let realRepo: string;
  let emptyFolder: string;
  let goneRepo: string;
  let workingGitWithSpace: string;
  const activeContexts: { subscriptions: { dispose(): void }[] }[] = [];

  beforeAll(() => {
    tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), "ggl-pf1-activate-"));
    const emptyConfig = path.join(tempRoot, "empty.gitconfig");
    fs.writeFileSync(emptyConfig, "");
    process.env.GIT_CONFIG_GLOBAL = emptyConfig;
    process.env.GIT_CONFIG_NOSYSTEM = "1";

    realRepo = makeRepo();
    emptyFolder = path.join(tempRoot, "empty-workspace");
    fs.mkdirSync(emptyFolder, { recursive: true });
    goneRepo = path.join(tempRoot, "deleted-repo");

    const realGit = findRealGitOnPath();
    if (realGit === null) throw new Error("git executable not found on PATH");
    if (realGit.includes(" ")) {
      workingGitWithSpace = realGit.replaceAll("\\", "/");
    } else {
      const spacedDir = path.join(tempRoot, "git with space");
      fs.mkdirSync(spacedDir, { recursive: true });
      workingGitWithSpace = path.join(spacedDir, path.basename(realGit));
      fs.symlinkSync(realGit, workingGitWithSpace);
    }
  });

  beforeEach(() => {
    vi.resetModules();
    for (const moduleId of [
      "@/avatarManager",
      "@/backend/gitClient",
      "@/diffDocProvider",
      "@/extension/commandManager",
      "@/extension/extensionSettings",
      "@/extension/messageHandler",
      "@/extension/repoManager",
      "@/extension/webviewBridge",
      "@/extension/webviewPanel",
      "@/extension/workspaceSearch",
      "@/extension/workspaceWatcher",
      "@/extensionState",
      "@/l10n",
      "@/repoFileWatcher",
      "@/statusBarItem",
      "@/telemetry/consentPrompt"
    ]) {
      vi.doUnmock(moduleId);
    }
    channelLines.length = 0;
    vscodeMocks.registeredCommands.clear();
    vscodeMocks.createdPanels.length = 0;
    vscodeMocks.configListeners.clear();
    vscodeMocks.workspaceFolders = undefined;
    for (const key of Object.keys(vscodeMocks.settings)) delete vscodeMocks.settings[key];
    vscodeMocks.settings["git-graph-libre.telemetry.enabled"] = "disabled";
    vscodeMocks.settings["git-graph-libre.backend"] = "git-cli";
  });

  afterEach(() => {
    vi.unstubAllEnvs();
    for (const panel of vscodeMocks.createdPanels.splice(0)) panel.dispose();
    for (const ctx of activeContexts.splice(0)) {
      for (const sub of ctx.subscriptions) sub.dispose();
    }
  });

  afterAll(() => {
    if (savedGlobal === undefined) delete process.env.GIT_CONFIG_GLOBAL;
    else process.env.GIT_CONFIG_GLOBAL = savedGlobal;
    if (savedNoSystem === undefined) delete process.env.GIT_CONFIG_NOSYSTEM;
    else process.env.GIT_CONFIG_NOSYSTEM = savedNoSystem;
    removeDir(realRepo);
    removeDir(tempRoot);
  });

  function makeRealContext(lastActiveRepo: string | null) {
    const runDir = fs.mkdtempSync(path.join(tempRoot, "run-"));
    const ctx = {
      subscriptions: [] as { dispose(): void }[],
      logUri: { fsPath: path.join(runDir, "logs") },
      globalStorageUri: { fsPath: path.join(runDir, "global-storage") },
      globalState: makeMemoryMemento(),
      workspaceState: makeMemoryMemento(lastActiveRepo === null ? {} : { lastActiveRepo }),
      extensionPath: process.cwd(),
      extensionMode: 3,
      extension: { packageJSON: { version: "1.13.0" } }
    };
    activeContexts.push(ctx);
    return ctx as unknown as import("vscode").ExtensionContext;
  }

  async function activateReal(lastActiveRepo: string | null) {
    const mod = await import("@/extension");
    mod.activate(makeRealContext(lastActiveRepo));
  }

  it.each([
    { name: "git.path unset and last repository present", gitPath: null, missingRepo: false },
    {
      name: "git.path with parentheses (C:/Program Files (x86)/...)",
      gitPath: "C:/Program Files (x86)/Git/cmd/git.exe",
      missingRepo: false
    },
    { name: "empty string git.path", gitPath: "", missingRepo: false },
    { name: "empty list git.path", gitPath: [], missingRepo: false },
    {
      name: "list of two git.path entries",
      gitPath: ["/no/such/git", "git"],
      missingRepo: false
    },
    {
      name: "list of three git.path entries",
      gitPath: ["/no/such/a", "/no/such/b", "git"],
      missingRepo: false
    },
    {
      name: "remembered last repository folder is gone",
      gitPath: null,
      missingRepo: true
    }
  ])("registers all 27 commands when $name", async ({ gitPath, missingRepo }) => {
    vscodeMocks.settings["git.path"] = gitPath;
    vscodeMocks.workspaceFolders = [{ uri: { fsPath: realRepo, path: realRepo } }];

    await activateReal(missingRepo ? goneRepo : realRepo);

    expect(vscodeMocks.registeredCommands.size).toBe(27);
    if (missingRepo) {
      expect(
        channelLines.some(
          (line) =>
            line.includes("[git]") && line.includes("deleted-repo") && line.includes("missing")
        )
      ).toBe(true);
    }
  });

  it("opens the startup screen naming a configured git.path that does not exist", async () => {
    const missingBinary = "C:/Program Files (x86)/Missing Git/cmd/git.exe";
    vscodeMocks.settings["git.path"] = missingBinary;
    vscodeMocks.workspaceFolders = [{ uri: { fsPath: realRepo, path: realRepo } }];

    await activateReal(realRepo);
    await vi.waitFor(() =>
      expect(channelLines.some((line) => line.includes("workspace scan complete:"))).toBe(true)
    );

    const openView = vscodeMocks.registeredCommands.get("git-graph-libre.view");
    expect(openView).toBeTypeOf("function");
    await openView?.();

    const panel = vscodeMocks.createdPanels.at(-1);
    expect(panel).toBeDefined();
    expect(panel?.webview.html).toContain("repositoryStartup");

    await panel?.receiveMessage({ command: "repositoryStatus" });
    const statusMessage = panel?.webview.postMessage.mock.calls
      .map((args) => args[0] as { command?: string; startup?: { components?: { git?: unknown } } })
      .find((msg) => msg.command === "repositoryStatus");
    expect(statusMessage?.startup?.components?.git).toMatchObject({
      state: "failed",
      path: missingBinary
    });
  });

  it("opens the graph on another repository when the remembered repository is gone", async () => {
    vscodeMocks.settings["git.path"] = null;
    vscodeMocks.workspaceFolders = [{ uri: { fsPath: realRepo, path: realRepo } }];

    await activateReal(goneRepo);
    await vi.waitFor(() =>
      expect(
        channelLines.some((line) => line.includes("workspace scan complete: 1 repository"))
      ).toBe(true)
    );

    await vscodeMocks.registeredCommands.get("git-graph-libre.view")?.();

    const panel = vscodeMocks.createdPanels.at(-1);
    expect(panel?.webview.html).toContain("web.min.js");
    expect(panel?.webview.html).not.toContain("repositoryStartup");
    expect(panel?.webview.html).toContain(realRepo);
  });

  it("opens the startup screen when the remembered repository is gone and no other exists", async () => {
    vscodeMocks.settings["git.path"] = null;
    vscodeMocks.workspaceFolders = [{ uri: { fsPath: emptyFolder, path: emptyFolder } }];

    await activateReal(goneRepo);
    await vi.waitFor(() =>
      expect(
        channelLines.some((line) => line.includes("workspace scan complete: 0 repositories"))
      ).toBe(true)
    );

    await vscodeMocks.registeredCommands.get("git-graph-libre.view")?.();

    const panel = vscodeMocks.createdPanels.at(-1);
    expect(panel?.webview.html).toContain("repositoryStartup");
  });

  it("finds repositories when git.path is a list whose second entry works and has a space", async () => {
    vscodeMocks.settings["git.path"] = [
      path.join(tempRoot, "missing-git-entry"),
      workingGitWithSpace
    ];
    vscodeMocks.workspaceFolders = [{ uri: { fsPath: realRepo, path: realRepo } }];

    await activateReal(null);
    await vi.waitFor(() =>
      expect(
        channelLines.some((line) => line.includes("workspace scan complete: 1 repository"))
      ).toBe(true)
    );

    await vscodeMocks.registeredCommands.get("git-graph-libre.view")?.();

    const panel = vscodeMocks.createdPanels.at(-1);
    expect(panel?.webview.html).toContain("web.min.js");
    expect(panel?.webview.html).toContain(realRepo);
  });

  it("switches live when git.path changes to and from bad values", async () => {
    vscodeMocks.settings["git.path"] = null;
    vscodeMocks.workspaceFolders = [{ uri: { fsPath: realRepo, path: realRepo } }];

    await activateReal(realRepo);
    await vi.waitFor(() =>
      expect(
        channelLines.some((line) => line.includes("workspace scan complete: 1 repository"))
      ).toBe(true)
    );

    await vscodeMocks.registeredCommands.get("git-graph-libre.view")?.();
    const panel = vscodeMocks.createdPanels.at(-1);
    expect(panel?.webview.html).toContain("web.min.js");

    // Switch to a missing path containing parentheses: swaps to startup screen naming it.
    const badPath = "C:/Program Files (x86)/Broken/git.exe";
    vscodeMocks.settings["git.path"] = badPath;
    expect(() => changeSettings((section) => section === "git.path")).not.toThrow();

    await vi.waitFor(() => expect(panel?.webview.html).toContain("repositoryStartup"));
    await vi.waitFor(() =>
      expect(
        panel?.webview.postMessage.mock.calls.some((args) => {
          const msg = args[0] as {
            command?: string;
            startup?: { components?: { git?: { path?: string; state?: string } } };
          };
          return (
            msg.command === "repositoryStatus" &&
            msg.startup?.components?.git?.state === "failed" &&
            msg.startup?.components?.git?.path === badPath
          );
        })
      ).toBe(true)
    );

    // Switch to an empty string (falls back to `git`): recovers the graph immediately.
    vscodeMocks.settings["git.path"] = "";
    expect(() => changeSettings((section) => section === "git.path")).not.toThrow();

    await vi.waitFor(() => expect(panel?.webview.html).toContain("web.min.js"));

    // Switch to an empty list and a three-entry list without throwing.
    vscodeMocks.settings["git.path"] = [];
    expect(() => changeSettings((section) => section === "git.path")).not.toThrow();
    vscodeMocks.settings["git.path"] = [
      path.join(tempRoot, "nope-1"),
      path.join(tempRoot, "nope-2"),
      workingGitWithSpace
    ];
    expect(() => changeSettings((section) => section === "git.path")).not.toThrow();
    await vi.waitFor(() =>
      expect(
        channelLines.filter((line) => line.includes("[config] git.path changed"))
      ).toHaveLength(4)
    );
  });

  /** A window with the agent tools on, and what its graph is told. */
  async function openWithAgentTools() {
    // Loaded here, where the Git client is the real one.
    const { gglJson, trust } = await import("@tests/backend/agent/fixture");
    const repo = makeRepo();
    // Commits with a change each: the rebase runner's message amend refuses a
    // commit that would be empty, which is not what this test is about.
    for (const name of ["one", "two"]) {
      fs.writeFileSync(path.join(repo, `${name}.txt`), name);
      git(["add", "--", `${name}.txt`], repo);
      git(["commit", "-q", "-m", name], repo);
    }
    const log = () => execFileSync("git", ["log", "--format=%H %s"], { cwd: repo }).toString();
    const [two, one, base] = log()
      .split("\n")
      .map((line) => line.split(" ")[0]);
    vi.stubEnv("GGL_CONFIG_DIR", fs.mkdtempSync(path.join(tempRoot, "g-")));
    await trust(repo);
    vscodeMocks.settings["git-graph-libre.agentTools.enabled"] = true;
    vscodeMocks.workspaceFolders = [{ uri: { fsPath: repo, path: repo } }];
    vi.mocked(vscode.window.createWebviewPanel).mockClear();
    await activateReal(repo);
    await vi.waitFor(async () => {
      const { envelope } = await gglJson(["window", "status"], repo);
      expect(envelope.data).toMatchObject({ windows: [{ worktree: true }] });
    }, 10_000);

    const entries = [
      { action: "drop", hash: one },
      { action: "reword", hash: two, message: "two, better" }
    ];
    const args = ["--base", base, "--entries", JSON.stringify(entries)];
    const answer = gglJson(["propose-rebase", ...args], repo);
    const panel = await vi.waitFor(() => {
      const [created] = vscodeMocks.createdPanels;
      expect(created).toBeDefined();
      return created;
    }, 10_000);
    const posted = (command: string) =>
      panel.webview.postMessage.mock.calls
        .map(([message]) => message as { command: string; proposal?: { id: string } })
        .filter((message) => message.command === command);
    // Held until the graph listens.
    expect(posted("showRebaseProposal")).toEqual([]);
    await panel.receiveMessage({ command: "graphReady" });
    const id = posted("showRebaseProposal")[0].proposal?.id ?? "";
    await panel.receiveMessage({ command: "rebaseProposalState", id, state: "shown" });
    expect((await answer).envelope.data).toMatchObject({ proposal: id, state: "shown" });
    const click = () =>
      panel.receiveMessage({
        command: "interactiveRebase",
        repo: "/elsewhere",
        base: "0".repeat(40),
        rangeHashes: [],
        entries,
        proposal: { id, edited: false }
      });
    return { repo, log, panel, posted, id, click, gglJson };
  }

  it("takes a rebase from ggl to the graph, and runs it for the click", async () => {
    const { repo, log, panel, posted, click } = await openWithAgentTools();
    // The graph came up without taking the keyboard from what the person does.
    expect(vscode.window.createWebviewPanel).toHaveBeenCalledWith(
      expect.anything(),
      expect.anything(),
      { viewColumn: 1, preserveFocus: true },
      expect.anything()
    );
    expect(panel.reveal).toHaveBeenLastCalledWith(undefined, true);
    expect(log()).toMatch(/two\n.* one\n/);
    // Repository, base and range of the message are not what counts.
    await click();
    expect(posted("interactiveRebase")).toEqual([{ command: "interactiveRebase", status: null }]);
    expect(log().replace(/\S+ /, "")).toMatch(/^two, better\n\S+ init\n$/);
    removeDir(repo);
  }, 30_000);

  it("takes a proposed rebase back when the setting is turned off", async () => {
    const { repo, log, posted, id, click } = await openWithAgentTools();
    const before = log();
    vscodeMocks.settings["git-graph-libre.agentTools.enabled"] = false;
    changeSettings((section) => section === "git-graph-libre.agentTools.enabled");
    expect(posted("closeRebaseProposal")).toEqual([
      { command: "closeRebaseProposal", id, reason: expect.stringMatching(/\S/) }
    ]);
    await click();
    expect(posted("interactiveRebase")).toMatchObject([{ status: expect.stringMatching(/\S/) }]);
    expect(log()).toBe(before);
    removeDir(repo);
  }, 30_000);

  it("ends a proposed rebase with the tab that shows it", async () => {
    const { repo, log, panel, posted, id, click, gglJson } = await openWithAgentTools();
    const before = log();
    panel.dispose();
    const { envelope } = await gglJson(["window", "proposal", "--id", id], repo);
    expect(envelope.data).toMatchObject({ state: "closed" });
    await click();
    expect(posted("interactiveRebase")).toMatchObject([{ status: expect.stringMatching(/\S/) }]);
    expect(log()).toBe(before);
    removeDir(repo);
  }, 30_000);
});
