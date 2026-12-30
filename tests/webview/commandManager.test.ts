// SPDX-License-Identifier: AGPL-3.0-or-later

import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { git, makeRepo } from "@tests/backend/helpers";
import { describe, expect, it, vi } from "vitest";
import { setOperationLog } from "@/backend/utils/operationLog";
import type { Config } from "@/config";
import { createCommandManager } from "@/extension/commandManager";
import type { DiagnosticsFacts } from "@/extension/diagnosticsReport";
import type { RepoManager } from "@/extension/repoManager";
import type { WebviewPanel } from "@/extension/webviewPanel";
import type { ExtensionState } from "@/extensionState";
import type { GitRepoSet } from "@/types";

type CommandHandler = (...args: unknown[]) => unknown;
type QuickPickItem = {
  label: string;
  description: string;
  repo: string;
};

function makeUri(fsPath: string) {
  return { fsPath };
}

type LogOptions = {
  logPath?: string;
  lines?: string[];
  copyOk?: boolean;
  /** Replaces the fact gathering; omitted, the real gathering runs. */
  facts?: DiagnosticsFacts;
  /** What the quick pick answers; undefined means dismissed. */
  choice?: string;
  /** Whether a graph panel is open; defaults to open. */
  noPanel?: boolean;
  /** Folder paths the mocked workspace starts with. */
  workspaceFolders?: string[];
  /** Whether adding a workspace folder succeeds; defaults to true. */
  addFolderOk?: boolean;
  /** Whether the engine-only Statistics tab is available; defaults to true. */
  statsTabAvailable?: boolean;
  /** The backend setting; defaults to the Git CLI. */
  backend?: "auto" | "git-cli";
  /** Whether Git confirmed the repository; absent means never. */
  isVerified?: (repo: string) => boolean;
};

function makeHarness(
  initialRepos: GitRepoSet = {},
  initialLastRepo: string | null = null,
  logOptions: LogOptions = {}
) {
  const repos: GitRepoSet = { ...initialRepos };
  const handlers = new Map<string, CommandHandler>();
  const disposables: Array<{ dispose: ReturnType<typeof vi.fn> }> = [];
  let lastActiveRepo = initialLastRepo;
  let activeTextEditorUri: { fsPath: string } | undefined;
  let activeTextEditorLine: number | undefined;
  const dirtyDocuments = new Map<string, string>();
  let sendReposCount = 0;
  const outputLines: string[] = [];

  const commandApi = {
    registerCommand: (id: string, handler: CommandHandler) => {
      const disposable = { dispose: vi.fn() };
      handlers.set(id, handler);
      disposables.push(disposable);
      return disposable;
    }
  };

  const windowApi = {
    getActiveTextEditorUri: vi.fn(() => activeTextEditorUri),
    getActiveTextEditorLine: vi.fn(() => activeTextEditorLine),
    getDirtyDocumentText: vi.fn((fsPath: string) => dirtyDocuments.get(fsPath)),
    showErrorMessage: vi.fn(async (_message: string) => undefined),
    showInformationMessage: vi.fn(async (_message: string) => undefined),
    showOpenDialog: vi.fn(async () => undefined as Array<{ fsPath: string }> | undefined),
    showQuickPick: vi.fn(
      async (_items: readonly QuickPickItem[]) => undefined as QuickPickItem | undefined
    ),
    showWarningMessage: vi.fn(async (_message: string) => undefined),
    openFile: vi.fn(async (_filePath: string) => undefined),
    showChoice: vi.fn(
      async (_items: readonly { id: string; label: string }[], _holder: string) => logOptions.choice
    ),
    openUntitledMarkdown: vi.fn(async (_content: string) => undefined)
  };
  const openExternal = vi.fn(async (_url: string) => true);
  const logLines = logOptions.lines ?? [];
  const logAccess = {
    flush: vi.fn(async () => {}),
    logFilePath: () => logOptions.logPath,
    recentLines: vi.fn((count: number) => logLines.slice(-count))
  };
  const copyText = vi.fn(async (_text: string) => logOptions.copyOk ?? true);

  const repoManager = {
    getRepos: () => ({ ...repos }),
    addRepo: (repo: string) => {
      repos[repo] = { columnWidths: null };
    },
    removeRepo: (repo: string) => {
      delete repos[repo];
    },
    sendRepos: () => {
      sendReposCount++;
    }
  } as unknown as RepoManager;

  const extensionState = {
    getLastActiveRepo: () => lastActiveRepo,
    setLastActiveRepo: (repo: string | null) => {
      lastActiveRepo = repo;
    }
  } as unknown as ExtensionState;

  const outputChannel = {
    appendLine: (line: string) => {
      outputLines.push(line);
    },
    show: vi.fn()
  };

  const folderApi = {
    workspaceFolderPaths: vi.fn(() => logOptions.workspaceFolders ?? []),
    addWorkspaceFolder: vi.fn((_folderPath: string) => logOptions.addFolderOk ?? true),
    openFolder: vi.fn(async (_folderPath: string, _newWindow: boolean) => undefined),
    revealInOS: vi.fn(async (_folderPath: string) => undefined)
  };
  const openGraphView = vi.fn();
  const openScmDiffTab = vi.fn();
  const openReflogTab = vi.fn();
  const openStatsTab = vi.fn();
  const openBlameTab = vi.fn();
  const currentPanel = {
    startHistorySearch: vi.fn(),
    showFileHistory: vi.fn(),
    showPruneWorktrees: vi.fn()
  };
  const clearCache = vi.fn();
  const telemetryEvents: Array<{ feature: string; ok: boolean }> = [];
  const manager = createCommandManager({
    commandApi,
    windowApi,
    extensionVersion: "0.4.0",
    outputChannel,
    logAccess,
    copyText,
    openExternal,
    folderApi,
    changedSettings: () => ["git-graph-libre.backend"],
    ...(logOptions.facts === undefined
      ? {}
      : { collectDiagnosticsFacts: async () => logOptions.facts as DiagnosticsFacts }),
    config: {
      gitPath: () => "git",
      useMailmap: () => false,
      backend: () => logOptions.backend ?? "git-cli"
    } as unknown as Config,
    isVerified: logOptions.isVerified,
    extensionState,
    repoManager,
    avatarManager: { clearCache },
    openGraphView,
    openScmDiffTab,
    openReflogTab,
    openStatsTab,
    isStatsTabAvailable: () => logOptions.statsTabAvailable ?? true,
    openBlameTab,
    getCurrentPanel: () =>
      (logOptions.noPanel ? undefined : currentPanel) as unknown as WebviewPanel,
    telemetry: {
      logFeature: (feature: string, ok: boolean) => {
        telemetryEvents.push({ feature, ok });
      }
    }
  });
  manager.registerAll();

  async function run(command: string, ...args: unknown[]) {
    const handler = handlers.get(command);
    if (!handler) throw new Error(`Missing command: ${command}`);
    await handler(...args);
  }

  return {
    clearCache,
    copyText,
    folderApi,
    logAccess,
    currentPanel,
    disposables,
    getLastActiveRepo: () => lastActiveRepo,
    getRepos: () => ({ ...repos }),
    getSendReposCount: () => sendReposCount,
    handlers,
    manager,
    openBlameTab,
    openExternal,
    openGraphView,
    openReflogTab,
    openStatsTab,
    openScmDiffTab,
    outputChannel,
    outputLines,
    run,
    telemetryEvents,
    setActiveTextEditorPath: (filePath: string, line?: number) => {
      activeTextEditorUri = makeUri(filePath);
      activeTextEditorLine = line;
    },
    setDirtyDocumentText: (filePath: string, text: string | undefined) => {
      if (text === undefined) dirtyDocuments.delete(filePath);
      else dirtyDocuments.set(filePath, text);
    },
    windowApi
  };
}

describe("command manager", () => {
  it("registers the extension command surface", () => {
    const { handlers, manager } = makeHarness();

    expect([...handlers.keys()].toSorted()).toEqual([
      "git-graph-libre.addRepo",
      "git-graph-libre.addToGitignore",
      "git-graph-libre.addWorktreeToWorkspace",
      "git-graph-libre.clearAvatarCache",
      "git-graph-libre.copyDiagnostics",
      "git-graph-libre.copyRecentLog",
      "git-graph-libre.deleteCheckpoint",
      "git-graph-libre.openDiffTab.index",
      "git-graph-libre.openDiffTab.untracked",
      "git-graph-libre.openDiffTab.workingTree",
      "git-graph-libre.openLogFile",
      "git-graph-libre.openWorktree",
      "git-graph-libre.pruneStaleWorktrees",
      "git-graph-libre.removeRepo",
      "git-graph-libre.restoreCheckpoint",
      "git-graph-libre.revealWorktree",
      "git-graph-libre.saveCheckpoint",
      "git-graph-libre.searchCommits",
      "git-graph-libre.setUpAgentTools",
      "git-graph-libre.showBlame",
      "git-graph-libre.showDiagnostics",
      "git-graph-libre.showFileHistory",
      "git-graph-libre.showReflog",
      "git-graph-libre.showStatistics",
      "git-graph-libre.showWorktreeBoard",
      "git-graph-libre.switchGraphToWorktree",
      "git-graph-libre.trustRepository",
      "git-graph-libre.view",
      "git-graph-libre.viewActiveEditorRepo",
      "git-graph-libre.writeAgentInstructions"
    ]);
    expect(
      manager
        .getRegisteredCommands()
        .map((command) => command.id)
        .toSorted()
    ).toEqual([
      "git-graph-libre.addRepo",
      "git-graph-libre.addToGitignore",
      "git-graph-libre.addWorktreeToWorkspace",
      "git-graph-libre.clearAvatarCache",
      "git-graph-libre.copyDiagnostics",
      "git-graph-libre.copyRecentLog",
      "git-graph-libre.deleteCheckpoint",
      "git-graph-libre.openDiffTab.index",
      "git-graph-libre.openDiffTab.untracked",
      "git-graph-libre.openDiffTab.workingTree",
      "git-graph-libre.openLogFile",
      "git-graph-libre.openWorktree",
      "git-graph-libre.pruneStaleWorktrees",
      "git-graph-libre.removeRepo",
      "git-graph-libre.restoreCheckpoint",
      "git-graph-libre.revealWorktree",
      "git-graph-libre.saveCheckpoint",
      "git-graph-libre.searchCommits",
      "git-graph-libre.setUpAgentTools",
      "git-graph-libre.showBlame",
      "git-graph-libre.showDiagnostics",
      "git-graph-libre.showFileHistory",
      "git-graph-libre.showReflog",
      "git-graph-libre.showStatistics",
      "git-graph-libre.showWorktreeBoard",
      "git-graph-libre.switchGraphToWorktree",
      "git-graph-libre.trustRepository",
      "git-graph-libre.view",
      "git-graph-libre.viewActiveEditorRepo",
      "git-graph-libre.writeAgentInstructions"
    ]);
  });

  it("opens the GGL Diff tab for a Source Control resource, through register", async () => {
    const { openScmDiffTab, run, telemetryEvents } = makeHarness({
      "/workspace/project": { columnWidths: null }
    });

    await run("git-graph-libre.openDiffTab.workingTree", {
      resourceUri: { fsPath: "/workspace/project/src/file.ts" }
    });

    expect(openScmDiffTab).toHaveBeenCalledWith({
      repo: "/workspace/project",
      left: { kind: "index", path: "src/file.ts" },
      right: { kind: "workingTree", path: "src/file.ts" },
      title: "file.ts (Index ↔ Working Tree)"
    });
    // Through `register`, so the telemetry wrapper reports the outcome.
    expect(telemetryEvents).toContainEqual({
      feature: "git-graph-libre.openDiffTab.workingTree",
      ok: true
    });
  });

  it.each([
    ["/workspace/b", "/workspace/b"],
    ["/workspace/a/nested", "/workspace/a/nested"],
    ["C:/workspace/b", "C:\\workspace\\b"]
  ])("opens the clicked Source Control repository %s", async (repo, fsPath) => {
    const repos = {
      "/workspace/a": { columnWidths: null },
      [repo]: { columnWidths: null }
    };
    const harness = makeHarness(repos, "/workspace/a");
    harness.setActiveTextEditorPath("/workspace/a/file.ts");

    await harness.run("git-graph-libre.view", { rootUri: makeUri("/workspace/a") });
    await harness.run("git-graph-libre.view", { rootUri: makeUri(fsPath) });

    expect(harness.openGraphView.mock.calls).toEqual([["/workspace/a"], [repo]]);
    expect(harness.getLastActiveRepo()).toBe(repo);
    expect(harness.getSendReposCount()).toBe(2);
    expect(harness.getRepos()).toEqual(repos);
    expect(harness.outputLines).toEqual([]);
    expect(harness.telemetryEvents).toEqual([
      { feature: "git-graph-libre.view", ok: true },
      { feature: "git-graph-libre.view", ok: true }
    ]);
  });

  it.each([false, true])(
    "discovers the clicked Source Control repository (known parent: %s)",
    async (knownParent) => {
      const repo = makeRepo();
      const initialRepos = knownParent ? { [path.dirname(repo)]: { columnWidths: null } } : {};
      const harness = makeHarness(initialRepos);
      try {
        await harness.run("git-graph-libre.view", { rootUri: makeUri(repo) });

        expect(harness.getRepos()[repo]).toEqual({ columnWidths: null });
        expect(harness.getLastActiveRepo()).toBe(repo);
        expect(harness.openGraphView).toHaveBeenCalledExactlyOnceWith(repo);
        expect(harness.getSendReposCount()).toBe(1);
        expect(harness.outputLines.join("\n")).toContain('args=["rev-parse" "--show-toplevel"]');
      } finally {
        fs.rmSync(repo, { recursive: true, force: true });
      }
    }
  );

  it("keeps the last repository when opened without a Source Control context", async () => {
    const harness = makeHarness({ "/workspace/a": { columnWidths: null } }, "/workspace/a");

    await harness.run("git-graph-libre.view");

    expect(harness.openGraphView).toHaveBeenCalledExactlyOnceWith();
    expect(harness.getLastActiveRepo()).toBe("/workspace/a");
    expect(harness.getSendReposCount()).toBe(0);
  });

  it.each([
    null,
    "invalid",
    {},
    { rootUri: null },
    { rootUri: {} },
    { rootUri: { fsPath: 42 } },
    { rootUri: { fsPath: "" } }
  ])("ignores a malformed Source Control context: %j", async (context) => {
    const harness = makeHarness({ "/workspace/a": { columnWidths: null } }, "/workspace/a");

    await harness.run("git-graph-libre.view", context);

    expect(harness.openGraphView).toHaveBeenCalledExactlyOnceWith();
    expect(harness.getLastActiveRepo()).toBe("/workspace/a");
    expect(harness.getSendReposCount()).toBe(0);
    expect(harness.outputLines).toEqual([]);
  });

  it("keeps the last repository if the Source Control root cannot be resolved", async () => {
    const dir = fs.mkdtempSync("/tmp/ngg-command-manager-");
    const repos = { "/workspace/a": { columnWidths: null } };
    const harness = makeHarness(repos, "/workspace/a");
    try {
      await harness.run("git-graph-libre.view", { rootUri: makeUri(dir) });

      expect(harness.openGraphView).toHaveBeenCalledExactlyOnceWith();
      expect(harness.getLastActiveRepo()).toBe("/workspace/a");
      expect(harness.getRepos()).toEqual(repos);
      expect(harness.getSendReposCount()).toBe(0);
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  it("opens the longest matching known repository for the active editor", async () => {
    const { getLastActiveRepo, getSendReposCount, openGraphView, run, setActiveTextEditorPath } =
      makeHarness({
        "/workspace/project": { columnWidths: null },
        "/workspace/project-nested": { columnWidths: null }
      });
    setActiveTextEditorPath("/workspace/project/src/file.ts");

    await run("git-graph-libre.viewActiveEditorRepo");

    expect(getLastActiveRepo()).toBe("/workspace/project");
    expect(openGraphView).toHaveBeenCalledWith("/workspace/project");
    expect(getSendReposCount()).toBe(1);
  });

  it("discovers and opens the active editor git root when it is not known yet", async () => {
    const repo = makeRepo();
    const fileDir = path.join(repo, "src");
    const filePath = path.join(fileDir, "file.ts");
    fs.mkdirSync(fileDir);
    fs.writeFileSync(filePath, "export const value = 1;\n");
    try {
      const { getLastActiveRepo, getRepos, openGraphView, run, setActiveTextEditorPath } =
        makeHarness();
      setActiveTextEditorPath(filePath);

      await run("git-graph-libre.viewActiveEditorRepo");

      expect(getRepos()[repo]).toEqual({ columnWidths: null });
      expect(getLastActiveRepo()).toBe(repo);
      expect(openGraphView).toHaveBeenCalledWith(repo);
    } finally {
      fs.rmSync(repo, { recursive: true, force: true });
    }
  });

  it("shows a warning when the active editor is not in a git repository", async () => {
    const dir = fs.mkdtempSync("/tmp/ngg-command-manager-");
    const filePath = path.join(dir, "file.ts");
    fs.writeFileSync(filePath, "export const value = 1;\n");
    try {
      const { openGraphView, run, setActiveTextEditorPath, windowApi } = makeHarness();
      setActiveTextEditorPath(filePath);

      await run("git-graph-libre.viewActiveEditorRepo");

      expect(windowApi.showWarningMessage).toHaveBeenCalled();
      expect(openGraphView).not.toHaveBeenCalled();
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  it("shows a warning when no active editor is open", async () => {
    const { openGraphView, run, windowApi } = makeHarness();

    await run("git-graph-libre.viewActiveEditorRepo");

    expect(windowApi.showWarningMessage).toHaveBeenCalledWith(
      "Open a file inside a Git repository first."
    );
    expect(openGraphView).not.toHaveBeenCalled();
  });

  it("adds a selected repository and opens it", async () => {
    const repo = makeRepo();
    try {
      const { getLastActiveRepo, getRepos, openGraphView, run, windowApi } = makeHarness();
      windowApi.showOpenDialog.mockResolvedValue([makeUri(repo)]);

      await run("git-graph-libre.addRepo");

      expect(getRepos()[repo]).toEqual({ columnWidths: null });
      expect(getLastActiveRepo()).toBe(repo);
      expect(openGraphView).toHaveBeenCalledWith(repo);
    } finally {
      fs.rmSync(repo, { recursive: true, force: true });
    }
  });

  it("rejects a selected folder that is not a git repository", async () => {
    const dir = fs.mkdtempSync("/tmp/ngg-command-manager-");
    try {
      const { getRepos, openGraphView, run, windowApi } = makeHarness();
      windowApi.showOpenDialog.mockResolvedValue([makeUri(dir)]);

      await run("git-graph-libre.addRepo");

      expect(getRepos()).toEqual({});
      expect(windowApi.showErrorMessage).toHaveBeenCalled();
      expect(openGraphView).not.toHaveBeenCalled();
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  it("removes a selected repository and advances last active repo", async () => {
    const { getLastActiveRepo, getRepos, getSendReposCount, run, windowApi } = makeHarness(
      {
        "/workspace/a": { columnWidths: null },
        "/workspace/b": { columnWidths: null }
      },
      "/workspace/b"
    );
    windowApi.showQuickPick.mockImplementation(async (items: readonly QuickPickItem[]) =>
      items.find((item) => item.repo === "/workspace/b")
    );

    await run("git-graph-libre.removeRepo");

    expect(getRepos()).toEqual({ "/workspace/a": { columnWidths: null } });
    expect(getLastActiveRepo()).toBe("/workspace/a");
    expect(getSendReposCount()).toBe(1);
  });

  it("shows an information message when there are no repositories to remove", async () => {
    const { getSendReposCount, run, windowApi } = makeHarness();

    await run("git-graph-libre.removeRepo");

    expect(windowApi.showInformationMessage).toHaveBeenCalledWith(
      "There are no Git repositories to remove."
    );
    expect(getSendReposCount()).toBe(0);
  });

  it("keeps the existing avatar cache command registered", async () => {
    const { clearCache, run } = makeHarness();

    await run("git-graph-libre.clearAvatarCache");

    expect(clearCache).toHaveBeenCalled();
  });

  it("opens the graph and has it start the full history search", async () => {
    const { currentPanel, openGraphView, run } = makeHarness();

    await run("git-graph-libre.searchCommits");

    expect(openGraphView).toHaveBeenCalledTimes(1);
    expect(openGraphView.mock.calls[0]).toEqual([]);
    expect(currentPanel.startHistorySearch).toHaveBeenCalled();
  });

  // register() is the palette-side chokepoint, mirroring registerAction for
  // webview actions.
  it("records a feature event for a command that succeeds", async () => {
    const harness = makeHarness();

    await harness.run("git-graph-libre.view");

    expect(harness.telemetryEvents).toContainEqual({
      feature: "git-graph-libre.view",
      ok: true
    });
  });

  // Telemetry observes the outcome; it must not swallow it.
  it("records ok:false and rethrows when a command throws", async () => {
    const harness = makeHarness();
    harness.openGraphView.mockImplementationOnce(() => {
      throw new Error("panel unavailable");
    });

    await expect(harness.run("git-graph-libre.view")).rejects.toThrow("panel unavailable");

    expect(harness.telemetryEvents).toContainEqual({
      feature: "git-graph-libre.view",
      ok: false
    });
  });

  it("disposes all command registrations", () => {
    const { disposables, manager } = makeHarness();

    manager.dispose();

    for (const disposable of disposables) expect(disposable.dispose).toHaveBeenCalled();
  });

  it("opens the log mirror file after flushing it, through register", async () => {
    const { logAccess, run, telemetryEvents, windowApi } = makeHarness({}, null, {
      logPath: "/logs/git-graph-libre.log"
    });

    await run("git-graph-libre.openLogFile");

    expect(logAccess.flush).toHaveBeenCalled();
    expect(windowApi.openFile).toHaveBeenCalledWith("/logs/git-graph-libre.log");
    expect(telemetryEvents).toEqual([{ feature: "git-graph-libre.openLogFile", ok: true }]);
  });

  it("says so and shows the channel when the log mirror is disabled", async () => {
    const { outputChannel, run, windowApi } = makeHarness();

    await run("git-graph-libre.openLogFile");

    expect(windowApi.openFile).not.toHaveBeenCalled();
    expect(outputChannel.show).toHaveBeenCalledWith(true);
    expect(windowApi.showWarningMessage).toHaveBeenCalled();
  });

  it("copies at most the last 200 log lines and confirms the count", async () => {
    const lines = Array.from({ length: 250 }, (_, index) => `line ${index}`);
    const { copyText, run, windowApi } = makeHarness({}, null, { lines });

    await run("git-graph-libre.copyRecentLog");

    const copied = String(copyText.mock.calls[0]?.[0]).split("\n");
    expect(copied).toHaveLength(200);
    expect(copied[0]).toBe("line 50");
    expect(copied.at(-1)).toBe("line 249");
    expect(windowApi.showInformationMessage).toHaveBeenCalled();
  });

  it("warns instead of copying an empty log, and reports a clipboard failure", async () => {
    const empty = makeHarness();
    await empty.run("git-graph-libre.copyRecentLog");
    expect(empty.copyText).not.toHaveBeenCalled();
    expect(empty.windowApi.showWarningMessage).toHaveBeenCalled();

    const failing = makeHarness({}, null, { lines: ["a"], copyOk: false });
    await failing.run("git-graph-libre.copyRecentLog");
    expect(failing.windowApi.showErrorMessage).toHaveBeenCalled();
  });

  it("writes version diagnostics to the output channel", async () => {
    const { outputChannel, outputLines, run, windowApi } = makeHarness({
      "/workspace/repo": { columnWidths: null }
    });

    await run("git-graph-libre.showDiagnostics");

    const written = outputLines.join("\n");
    expect(written).toContain("- Extension version: 0.4.0");
    expect(written).toContain("- Backend setting: git-cli");
    expect(written).toContain("Count: 1");
    expect(written).toContain("- /workspace/repo");
    expect(written).toContain("- git-graph-libre.backend");
    expect(written).toContain("- Path: git");
    expect(outputChannel.show).toHaveBeenCalledWith(true);
    expect(windowApi.showInformationMessage).toHaveBeenCalled();
  });

  describe("Copy Diagnostics Report", () => {
    const FACTS: DiagnosticsFacts = {
      extensionVersion: "1.9.0",
      repos: [
        {
          path: "/home/u/secret/repo",
          remotes: [{ name: "origin", url: "https://user:ghp_TOKEN@host/o/r.git" }]
        }
      ],
      logLines: ["[t] [git:query] cwd=/home/u/secret/repo"]
    };

    it("does nothing when the quick pick is dismissed", async () => {
      const harness = makeHarness({}, null, { facts: FACTS });

      await harness.run("git-graph-libre.copyDiagnostics");

      expect(harness.copyText).not.toHaveBeenCalled();
      expect(harness.windowApi.openUntitledMarkdown).not.toHaveBeenCalled();
      expect(harness.openExternal).not.toHaveBeenCalled();
      expect(harness.windowApi.showChoice.mock.calls[0]?.[0].map((item) => item.id)).toEqual([
        "clipboard",
        "documentFull",
        "documentFolders",
        "issue"
      ]);
    });

    it("copies the full report to the clipboard, redacted, and says paths are included", async () => {
      const harness = makeHarness({}, null, { facts: FACTS, choice: "clipboard" });

      await harness.run("git-graph-libre.copyDiagnostics");

      const copied = String(harness.copyText.mock.calls[0]?.[0]);
      expect(copied).toContain("/home/u/secret/repo");
      expect(copied).toContain("Repository paths are included.");
      expect(copied).not.toContain("ghp_TOKEN");
      expect(harness.windowApi.showInformationMessage).toHaveBeenCalled();
    });

    it("reports a clipboard failure", async () => {
      const harness = makeHarness({}, null, { facts: FACTS, choice: "clipboard", copyOk: false });

      await harness.run("git-graph-libre.copyDiagnostics");

      expect(harness.windowApi.showErrorMessage).toHaveBeenCalled();
    });

    it("opens an untitled document with full paths", async () => {
      const harness = makeHarness({}, null, { facts: FACTS, choice: "documentFull" });

      await harness.run("git-graph-libre.copyDiagnostics");

      const content = String(harness.windowApi.openUntitledMarkdown.mock.calls[0]?.[0]);
      expect(content).toContain("- /home/u/secret/repo");
      expect(harness.copyText).not.toHaveBeenCalled();
    });

    it("opens an untitled document with folder names only", async () => {
      const harness = makeHarness({}, null, { facts: FACTS, choice: "documentFolders" });

      await harness.run("git-graph-libre.copyDiagnostics");

      const content = String(harness.windowApi.openUntitledMarkdown.mock.calls[0]?.[0]);
      expect(content).not.toContain("/home/u");
      expect(content).toContain("- repo");
    });

    it("opens a prefilled GitHub issue with the report as its body", async () => {
      const harness = makeHarness({}, null, {
        facts: { extensionVersion: "1.9.0" },
        choice: "issue"
      });

      await harness.run("git-graph-libre.copyDiagnostics");

      const url = String(harness.openExternal.mock.calls[0]?.[0]);
      expect(url.startsWith("https://github.com/PlohnenSoftware/git-graph-libre/issues/new?")).toBe(
        true
      );
      expect(decodeURIComponent(url)).toContain("- Extension version: 1.9.0");
      expect(decodeURIComponent(url)).toContain("Recent log (last 200 lines)");
      expect(harness.copyText).not.toHaveBeenCalled();
    });

    it("drops the log tail first when only that makes the issue link fit", async () => {
      const lines = Array.from(
        { length: 200 },
        (_, index) => `[t] line ${index} ${"x".repeat(40)}`
      );
      const harness = makeHarness({}, null, {
        facts: { extensionVersion: "1.9.0", logLines: lines },
        choice: "issue"
      });

      await harness.run("git-graph-libre.copyDiagnostics");

      const url = decodeURIComponent(String(harness.openExternal.mock.calls[0]?.[0]));
      expect(url).not.toContain("line 199");
      expect(url).toContain("The recent log was left out to fit the link");
      expect(url).toContain("Copy Recent Log");
      expect(url).toContain("- Extension version: 1.9.0");
      expect(harness.copyText).not.toHaveBeenCalled();
    });

    it("copies to the clipboard when even the report without the tail is too long", async () => {
      const harness = makeHarness({}, null, {
        facts: {
          extensionVersion: "1.9.0",
          logLines: ["[t] line 7"],
          changedSettings: Array.from({ length: 400 }, (_, index) => `git-graph-libre.s${index}`)
        },
        choice: "issue"
      });

      await harness.run("git-graph-libre.copyDiagnostics");

      expect(harness.openExternal).not.toHaveBeenCalled();
      expect(String(harness.copyText.mock.calls[0]?.[0])).toContain("line 7");
      expect(harness.windowApi.showInformationMessage).toHaveBeenCalledWith(
        expect.stringContaining("too long")
      );
    });

    it("counts only through register, with no payload beyond the command id", async () => {
      const harness = makeHarness({}, null, { facts: FACTS, choice: "clipboard" });

      await harness.run("git-graph-libre.copyDiagnostics");

      expect(harness.telemetryEvents).toEqual([
        { feature: "git-graph-libre.copyDiagnostics", ok: true }
      ]);
    });
  });

  describe("worktree commands (W31)", () => {
    /** A repository with a linked worktree at a path with a space and an accent. */
    function makeWorktreeRepo() {
      const repo = makeRepo();
      const parent = fs.mkdtempSync(path.join(os.tmpdir(), "ngg-w31-"));
      git(["branch", "feat"], repo);
      const featPath = path.join(parent, "wt feat é");
      git(["worktree", "add", featPath, "feat"], repo);
      const cleanup = () => {
        fs.rmSync(repo, { recursive: true, force: true });
        fs.rmSync(parent, { recursive: true, force: true });
      };
      return { repo, featPath, cleanup };
    }

    // Needs the built engine (`pnpm run engine:build`), as the W03 parity tests do.
    it.each([
      ["from the engine", "auto", true, "engine"],
      ["from Git with the git-cli setting", "git-cli", true, "cli reason=setting"],
      ["from Git in an unconfirmed repository", "auto", false, "cli reason=unverified"]
    ] as const)("lists the worktree %s", async (_name, backend, verified, route) => {
      const { repo, featPath, cleanup } = makeWorktreeRepo();
      const lines: string[] = [];
      const log = setOperationLog((line) => {
        if (line.includes("operation=listWorktrees backend="))
          lines.push(line.replace(/^.* backend=/, ""));
      });
      try {
        const harness = makeHarness({ [repo]: { columnWidths: null } }, null, {
          backend,
          isVerified: () => verified
        });
        await harness.run("git-graph-libre.revealWorktree", { repo, path: featPath });

        expect(lines).toEqual([route]);
        expect(harness.folderApi.revealInOS).toHaveBeenCalledTimes(1);
      } finally {
        log.dispose();
        cleanup();
      }
    });

    it("opens a linked and the main worktree through the folder API", async () => {
      const { repo, featPath, cleanup } = makeWorktreeRepo();
      try {
        const harness = makeHarness({ [repo]: { columnWidths: null } });

        await harness.run("git-graph-libre.openWorktree", {
          repo,
          path: featPath,
          newWindow: true
        });
        await harness.run("git-graph-libre.openWorktree", {
          repo,
          path: repo,
          newWindow: false
        });

        expect(harness.folderApi.openFolder.mock.calls).toEqual([
          [featPath, true],
          [repo, false]
        ]);
      } finally {
        cleanup();
      }
    });

    it("adds a worktree to the workspace, and says when it is already there", async () => {
      const { repo, featPath, cleanup } = makeWorktreeRepo();
      try {
        const harness = makeHarness({ [repo]: { columnWidths: null } });
        await harness.run("git-graph-libre.addWorktreeToWorkspace", { repo, path: featPath });
        expect(harness.folderApi.addWorkspaceFolder).toHaveBeenCalledExactlyOnceWith(featPath);

        const already = makeHarness({ [repo]: { columnWidths: null } }, null, {
          workspaceFolders: [featPath]
        });
        await already.run("git-graph-libre.addWorktreeToWorkspace", { repo, path: featPath });
        expect(already.folderApi.addWorkspaceFolder).not.toHaveBeenCalled();
        expect(already.windowApi.showInformationMessage).toHaveBeenCalledWith(
          expect.stringContaining("already a folder")
        );
      } finally {
        cleanup();
      }
    });

    it("reveals a worktree in the OS file manager", async () => {
      const { repo, featPath, cleanup } = makeWorktreeRepo();
      try {
        const harness = makeHarness({ [repo]: { columnWidths: null } });

        await harness.run("git-graph-libre.revealWorktree", { repo, path: featPath });

        expect(harness.folderApi.revealInOS).toHaveBeenCalledExactlyOnceWith(featPath);
      } finally {
        cleanup();
      }
    });

    it("switches the graph to an unknown worktree by adding and focusing it", async () => {
      const { repo, featPath, cleanup } = makeWorktreeRepo();
      try {
        const harness = makeHarness({ [repo]: { columnWidths: null } }, repo);
        const expected = fs.realpathSync(featPath);

        await harness.run("git-graph-libre.switchGraphToWorktree", { repo, path: featPath });

        expect(harness.getRepos()[expected]).toEqual({ columnWidths: null });
        expect(harness.getLastActiveRepo()).toBe(expected);
        expect(harness.openGraphView).toHaveBeenCalledExactlyOnceWith(expected);
        expect(harness.getSendReposCount()).toBe(1);
      } finally {
        cleanup();
      }
    });

    it("switches the graph to a known worktree without adding it again", async () => {
      const { repo, featPath, cleanup } = makeWorktreeRepo();
      try {
        const repos = {
          [repo]: { columnWidths: null },
          [featPath]: { columnWidths: null }
        };
        const harness = makeHarness(repos, repo);

        await harness.run("git-graph-libre.switchGraphToWorktree", { repo, path: featPath });

        expect(harness.getRepos()).toEqual(repos);
        expect(harness.getLastActiveRepo()).toBe(featPath);
        expect(harness.openGraphView).toHaveBeenCalledExactlyOnceWith(featPath);
      } finally {
        cleanup();
      }
    });

    it("refuses a path Git no longer lists, and a malformed request", async () => {
      const { repo, cleanup } = makeWorktreeRepo();
      try {
        const harness = makeHarness({ [repo]: { columnWidths: null } });

        await expect(
          harness.run("git-graph-libre.openWorktree", {
            repo,
            path: path.join(repo, "not-a-worktree"),
            newWindow: true
          })
        ).rejects.toThrow("not listed");
        await expect(harness.run("git-graph-libre.openWorktree", {})).rejects.toThrow(
          "did not name"
        );
        await expect(harness.run("git-graph-libre.openWorktree", null)).rejects.toThrow(
          "did not name"
        );
        expect(harness.folderApi.openFolder).not.toHaveBeenCalled();
      } finally {
        cleanup();
      }
    });

    it("refuses a stale worktree instead of opening its gone folder", async () => {
      const { repo, featPath, cleanup } = makeWorktreeRepo();
      try {
        fs.rmSync(featPath, { recursive: true });
        const harness = makeHarness({ [repo]: { columnWidths: null } });

        await expect(
          harness.run("git-graph-libre.openWorktree", { repo, path: featPath, newWindow: true })
        ).rejects.toThrow("stale worktree entry");
        expect(harness.folderApi.openFolder).not.toHaveBeenCalled();
      } finally {
        cleanup();
      }
    });

    it("prune from the palette opens the graph preview, or says no graph is open", async () => {
      const harness = makeHarness();
      await harness.run("git-graph-libre.pruneStaleWorktrees");
      expect(harness.currentPanel.showPruneWorktrees).toHaveBeenCalledTimes(1);

      const noGraph = makeHarness({}, null, { noPanel: true });
      await noGraph.run("git-graph-libre.pruneStaleWorktrees");
      expect(noGraph.windowApi.showInformationMessage).toHaveBeenCalledWith(
        expect.stringContaining("Open a Git graph first")
      );
    });

    describe("show reflog (F1-03)", () => {
      const one = { "/repos/one": { columnWidths: null } };
      const two = {
        "/repos/one": { columnWidths: null },
        "/repos/two": { columnWidths: null }
      };

      it("opens the tab for the last active repository and counts it once", async () => {
        const harness = makeHarness(two, "/repos/two");
        await harness.run("git-graph-libre.showReflog");
        expect(harness.openReflogTab).toHaveBeenCalledWith("/repos/two");
        expect(harness.telemetryEvents).toEqual([
          { feature: "git-graph-libre.showReflog", ok: true }
        ]);
      });

      it("prefers a named known repository over the last active one", async () => {
        const harness = makeHarness(two, "/repos/two");
        await harness.run("git-graph-libre.showReflog", "/repos/one");
        expect(harness.openReflogTab).toHaveBeenCalledWith("/repos/one");
      });

      it("falls back to the only known repository", async () => {
        const harness = makeHarness(one, null);
        await harness.run("git-graph-libre.showReflog");
        expect(harness.openReflogTab).toHaveBeenCalledWith("/repos/one");
      });

      it("asks when several repositories are known and none is selected", async () => {
        const harness = makeHarness(two, null);
        harness.windowApi.showQuickPick.mockResolvedValueOnce({
          label: "two",
          description: "/repos/two",
          repo: "/repos/two"
        });
        await harness.run("git-graph-libre.showReflog");
        expect(harness.windowApi.showQuickPick).toHaveBeenCalledOnce();
        expect(harness.openReflogTab).toHaveBeenCalledWith("/repos/two");
        const dismissed = makeHarness(two, null);
        await dismissed.run("git-graph-libre.showReflog");
        expect(dismissed.openReflogTab).not.toHaveBeenCalled();
        // T1: dismissing the picker is not a failed open — no repository was
        // ever chosen, so no tab event joins the command event.
        expect(dismissed.telemetryEvents).toEqual([
          { feature: "git-graph-libre.showReflog", ok: true }
        ]);
      });

      it("says so when no repository is known, and opens nothing", async () => {
        const harness = makeHarness();
        await harness.run("git-graph-libre.showReflog");
        expect(harness.openReflogTab).not.toHaveBeenCalled();
        expect(harness.windowApi.showInformationMessage).toHaveBeenCalledWith(
          expect.stringContaining("no Git repositories")
        );
        // T1: the tab could not open — a failed open beside the command event.
        expect(harness.telemetryEvents).toEqual([
          { feature: "tab.reflog", ok: false },
          { feature: "git-graph-libre.showReflog", ok: true }
        ]);
      });
    });

    describe("show blame (F4-03)", () => {
      it("opens the Blame tab for the active editor in the longest matching known repo, with cursor line", async () => {
        const harness = makeHarness({
          "/workspace/project": { columnWidths: null },
          "/workspace/project/packages/app": { columnWidths: null }
        });
        harness.setActiveTextEditorPath("/workspace/project/packages/app/src/index.ts", 42);

        await harness.run("git-graph-libre.showBlame");

        expect(harness.openBlameTab).toHaveBeenCalledExactlyOnceWith({
          repo: "/workspace/project/packages/app",
          filePath: "src/index.ts",
          targetLine: 42
        });
        expect(harness.telemetryEvents).toEqual([
          { feature: "git-graph-libre.showBlame", ok: true }
        ]);
      });

      it("discovers and adds an unknown repository for the active editor, then blames the file", async () => {
        const repo = makeRepo();
        const fileDir = path.join(repo, "src");
        const filePath = path.join(fileDir, "file.ts");
        fs.mkdirSync(fileDir);
        fs.writeFileSync(filePath, "export const value = 1;\n");
        try {
          const harness = makeHarness();
          harness.setActiveTextEditorPath(filePath);

          await harness.run("git-graph-libre.showBlame");

          expect(harness.getRepos()[repo]).toEqual({ columnWidths: null });
          expect(harness.openBlameTab).toHaveBeenCalledExactlyOnceWith({
            repo,
            filePath: "src/file.ts",
            targetLine: null
          });
        } finally {
          fs.rmSync(repo, { recursive: true, force: true });
        }
      });

      it("warns and opens nothing when no active editor is open", async () => {
        const harness = makeHarness({ "/workspace/project": { columnWidths: null } });

        await harness.run("git-graph-libre.showBlame");

        expect(harness.openBlameTab).not.toHaveBeenCalled();
        expect(harness.windowApi.showWarningMessage).toHaveBeenCalledWith(
          "Open a file inside a Git repository first, then show its blame."
        );
        // T1b: no file to blame, so the tab's failed open is reported beside the command.
        expect(harness.telemetryEvents).toEqual([
          { feature: "tab.blame", ok: false },
          { feature: "git-graph-libre.showBlame", ok: true }
        ]);
      });

      it("warns and opens nothing when the active editor is not inside a Git repository", async () => {
        const dir = fs.mkdtempSync(path.join(os.tmpdir(), "ngg-blame-cmd-"));
        const filePath = path.join(dir, "file.ts");
        fs.writeFileSync(filePath, "export const value = 1;\n");
        try {
          const harness = makeHarness();
          harness.setActiveTextEditorPath(filePath, 7);

          await harness.run("git-graph-libre.showBlame");

          expect(harness.openBlameTab).not.toHaveBeenCalled();
          expect(harness.windowApi.showWarningMessage).toHaveBeenCalledWith(
            "The active editor is not inside a Git repository."
          );
          expect(harness.telemetryEvents).toEqual([
            { feature: "tab.blame", ok: false },
            { feature: "git-graph-libre.showBlame", ok: true }
          ]);
        } finally {
          fs.rmSync(dir, { recursive: true, force: true });
        }
      });

      it("uses the active cursor line when an Editor context Uri matches the active editor (F4-07)", async () => {
        const harness = makeHarness({ "/workspace/project": { columnWidths: null } });
        harness.setActiveTextEditorPath("/workspace/project/src/app.ts", 18);

        await harness.run("git-graph-libre.showBlame", {
          fsPath: "/workspace/project/src/app.ts",
          scheme: "file"
        });

        expect(harness.openBlameTab).toHaveBeenCalledExactlyOnceWith({
          repo: "/workspace/project",
          filePath: "src/app.ts",
          targetLine: 18
        });
        expect(harness.telemetryEvents).toEqual([
          { feature: "git-graph-libre.showBlame", ok: true }
        ]);
      });

      it("blames an Explorer Uri without reusing another file's cursor line (F4-07)", async () => {
        const harness = makeHarness({
          "/workspace/project": { columnWidths: null },
          "/workspace/project/packages/app": { columnWidths: null }
        });
        harness.setActiveTextEditorPath("/workspace/project/packages/app/src/other.ts", 99);

        await harness.run(
          "git-graph-libre.showBlame",
          { fsPath: "/workspace/project/packages/app/src/clicked.ts", scheme: "file" },
          [{ fsPath: "/workspace/project/packages/app/src/clicked.ts", scheme: "file" }]
        );

        expect(harness.openBlameTab).toHaveBeenCalledExactlyOnceWith({
          repo: "/workspace/project/packages/app",
          filePath: "src/clicked.ts",
          targetLine: null
        });
      });

      it("blames a Source Control SourceControlResourceState via resourceUri (F4-07)", async () => {
        const harness = makeHarness({ "/workspace/project": { columnWidths: null } });
        harness.setActiveTextEditorPath("/workspace/project/src/staged.ts", 27);

        await harness.run("git-graph-libre.showBlame", {
          resourceUri: { fsPath: "/workspace/project/src/staged.ts", scheme: "file" }
        });

        expect(harness.openBlameTab).toHaveBeenCalledExactlyOnceWith({
          repo: "/workspace/project",
          filePath: "src/staged.ts",
          targetLine: 27
        });
        expect(harness.telemetryEvents).toEqual([
          { feature: "git-graph-libre.showBlame", ok: true }
        ]);
      });

      it("rejects non-file schemes and reports a failed open (F4-07)", async () => {
        const harness = makeHarness({ "/workspace/project": { columnWidths: null } });

        await harness.run("git-graph-libre.showBlame", {
          fsPath: "Untitled-1",
          scheme: "untitled"
        });

        expect(harness.openBlameTab).not.toHaveBeenCalled();
        expect(harness.windowApi.showWarningMessage).toHaveBeenCalledWith(
          "Open a file inside a Git repository first, then show its blame."
        );
        expect(harness.telemetryEvents).toEqual([
          { feature: "tab.blame", ok: false },
          { feature: "git-graph-libre.showBlame", ok: true }
        ]);
      });

      it("warns and reports a failed open when an explicit Explorer file is outside Git (F4-07)", async () => {
        const dir = fs.mkdtempSync(path.join(os.tmpdir(), "ngg-blame-explorer-"));
        const filePath = path.join(dir, "notes.txt");
        fs.writeFileSync(filePath, "hello\n");
        try {
          const harness = makeHarness();

          await harness.run("git-graph-libre.showBlame", { fsPath: filePath, scheme: "file" });

          expect(harness.openBlameTab).not.toHaveBeenCalled();
          expect(harness.windowApi.showWarningMessage).toHaveBeenCalledWith(
            "This file is not inside a Git repository."
          );
          expect(harness.telemetryEvents).toEqual([
            { feature: "tab.blame", ok: false },
            { feature: "git-graph-libre.showBlame", ok: true }
          ]);
        } finally {
          fs.rmSync(dir, { recursive: true, force: true });
        }
      });

      it("passes dirty unsaved editor contents through to openBlameTab (F4-08)", async () => {
        const harness = makeHarness({ "/workspace/project": { columnWidths: null } });
        harness.setActiveTextEditorPath("/workspace/project/src/dirty.ts", 5);
        harness.setDirtyDocumentText("/workspace/project/src/dirty.ts", "unsaved\ncontent\n");

        await harness.run("git-graph-libre.showBlame");

        expect(harness.openBlameTab).toHaveBeenCalledExactlyOnceWith({
          repo: "/workspace/project",
          filePath: "src/dirty.ts",
          targetLine: 5,
          contents: "unsaved\ncontent\n"
        });
      });

      it("resolves a nested linked worktree to the linked worktree root, never the main worktree (F4-08)", async () => {
        const mainRepo = makeRepo();
        const nestedWt = path.join(mainRepo, ".worktrees", "feature");
        try {
          fs.writeFileSync(path.join(mainRepo, "app.txt"), "base\n");
          git(["add", "app.txt"], mainRepo);
          git(["commit", "-m", "init"], mainRepo);
          git(["worktree", "add", "-q", nestedWt], mainRepo);
          const wtFile = path.join(nestedWt, "app.txt");

          // Only the main worktree is known beforehand; nested linked worktree must still win.
          const harness = makeHarness({ [mainRepo]: { columnWidths: null } });
          harness.setActiveTextEditorPath(wtFile, 1);

          await harness.run("git-graph-libre.showBlame");

          expect(harness.openBlameTab).toHaveBeenCalledExactlyOnceWith({
            repo: nestedWt,
            filePath: "app.txt",
            targetLine: 1
          });
          expect(harness.getRepos()[nestedWt]).toEqual({ columnWidths: null });
        } finally {
          fs.rmSync(mainRepo, { recursive: true, force: true });
        }
      });
    });

    describe("show statistics (F3-02)", () => {
      const two = {
        "/repos/one": { columnWidths: null },
        "/repos/two": { columnWidths: null }
      };

      it("opens the tab for the last active repository and counts it once", async () => {
        const harness = makeHarness(two, "/repos/two");
        await harness.run("git-graph-libre.showStatistics");
        expect(harness.openStatsTab).toHaveBeenCalledWith("/repos/two");
        expect(harness.telemetryEvents).toEqual([
          { feature: "git-graph-libre.showStatistics", ok: true }
        ]);
      });

      it("prefers a named known repository, and opens nothing without one known", async () => {
        const harness = makeHarness(two, "/repos/two");
        await harness.run("git-graph-libre.showStatistics", "/repos/one");
        expect(harness.openStatsTab).toHaveBeenCalledWith("/repos/one");

        const none = makeHarness();
        await none.run("git-graph-libre.showStatistics");
        expect(none.openStatsTab).not.toHaveBeenCalled();
        expect(none.telemetryEvents).toEqual([
          { feature: "tab.statistics", ok: false },
          { feature: "git-graph-libre.showStatistics", ok: true }
        ]);
        expect(none.windowApi.showInformationMessage).toHaveBeenCalledWith(
          expect.stringContaining("no Git repositories")
        );
      });

      it("refuses to open or prompt when the engine is unavailable (F3-03)", async () => {
        const harness = makeHarness(two, null, { statsTabAvailable: false });
        await harness.run("git-graph-libre.showStatistics", "/repos/one");
        expect(harness.openStatsTab).not.toHaveBeenCalled();
        expect(harness.windowApi.showQuickPick).not.toHaveBeenCalled();
        expect(harness.windowApi.showInformationMessage).not.toHaveBeenCalled();
        expect(harness.outputLines).toContain("[statsTab] unavailable; refusing showStatistics");
        expect(harness.telemetryEvents).toContainEqual({ feature: "tab.statistics", ok: false });
      });
    });

    describe("show file history (F3-07)", () => {
      it("opens file history from an Explorer or Editor URI in a known repository", async () => {
        const harness = makeHarness(
          {
            "/repos/app": { columnWidths: null },
            "/repos/app/sub": { columnWidths: null }
          },
          "/repos/app"
        );

        await harness.run("git-graph-libre.showFileHistory", {
          fsPath: "/repos/app/sub/src/index.ts",
          scheme: "file"
        });

        // Longest matching repo root wins (nested submodule or worktree).
        expect(harness.getLastActiveRepo()).toBe("/repos/app/sub");
        expect(harness.openGraphView).toHaveBeenCalledWith("/repos/app/sub");
        expect(harness.currentPanel.showFileHistory).toHaveBeenCalledWith(
          "/repos/app/sub",
          "src/index.ts"
        );
        expect(harness.telemetryEvents).toEqual([
          { feature: "git-graph-libre.showFileHistory", ok: true }
        ]);
      });

      it("falls back to the active editor file when invoked from the Command Palette", async () => {
        const harness = makeHarness({ "/repos/app": { columnWidths: null } });
        harness.setActiveTextEditorPath("/repos/app/README.md");

        await harness.run("git-graph-libre.showFileHistory");

        expect(harness.openGraphView).toHaveBeenCalledWith("/repos/app");
        expect(harness.currentPanel.showFileHistory).toHaveBeenCalledWith(
          "/repos/app",
          "README.md"
        );
      });

      it("discovers an unlisted repository from a file URI via git rev-parse", async () => {
        const repoDir = makeRepo();
        const filePath = path.join(repoDir, "src", "file.ts");
        fs.mkdirSync(path.dirname(filePath), { recursive: true });
        fs.writeFileSync(filePath, "export const v = 1;\n");
        try {
          const harness = makeHarness();
          await harness.run("git-graph-libre.showFileHistory", {
            fsPath: filePath,
            scheme: "file"
          });

          const normalizedRepo = repoDir.replaceAll("\\", "/");
          expect(Object.hasOwn(harness.getRepos(), normalizedRepo)).toBe(true);
          expect(harness.currentPanel.showFileHistory).toHaveBeenCalledWith(
            normalizedRepo,
            "src/file.ts"
          );
        } finally {
          fs.rmSync(repoDir, { recursive: true, force: true });
        }
      });

      it("warns and opens nothing when no editor is open, the scheme is not file, or no repo matches", async () => {
        const noEditor = makeHarness({ "/repos/app": { columnWidths: null } });
        await noEditor.run("git-graph-libre.showFileHistory");
        expect(noEditor.currentPanel.showFileHistory).not.toHaveBeenCalled();
        expect(noEditor.windowApi.showWarningMessage).toHaveBeenCalledOnce();

        const untitled = makeHarness({ "/repos/app": { columnWidths: null } });
        await untitled.run("git-graph-libre.showFileHistory", {
          fsPath: "/repos/app/draft.ts",
          scheme: "untitled"
        });
        expect(untitled.currentPanel.showFileHistory).not.toHaveBeenCalled();
        expect(untitled.windowApi.showWarningMessage).toHaveBeenCalledOnce();

        const outsideDir = fs.mkdtempSync(path.join(os.tmpdir(), "ggl-no-git-"));
        const outsideFile = path.join(outsideDir, "plain.txt");
        fs.writeFileSync(outsideFile, "plain\n");
        try {
          const outside = makeHarness();
          await outside.run("git-graph-libre.showFileHistory", {
            fsPath: outsideFile,
            scheme: "file"
          });
          expect(outside.currentPanel.showFileHistory).not.toHaveBeenCalled();
          expect(outside.windowApi.showWarningMessage).toHaveBeenCalledOnce();
        } finally {
          fs.rmSync(outsideDir, { recursive: true, force: true });
        }

        // Passing the repository root itself (not a file inside it) warns cleanly.
        const rootOnly = makeHarness({ "/repos/app": { columnWidths: null } });
        await rootOnly.run("git-graph-libre.showFileHistory", {
          fsPath: "/repos/app",
          scheme: "file"
        });
        expect(rootOnly.currentPanel.showFileHistory).not.toHaveBeenCalled();
        expect(rootOnly.windowApi.showWarningMessage).toHaveBeenCalledOnce();
      });
    });

    describe("add to .gitignore", () => {
      it("adds selected files and folders to .gitignore and records command telemetry", async () => {
        const repoDir = makeRepo();
        const filePath = path.join(repoDir, "notes.tmp");
        const folderPath = path.join(repoDir, "scratch");
        fs.writeFileSync(filePath, "tmp\n");
        fs.mkdirSync(folderPath);
        try {
          const harness = makeHarness({ [repoDir]: { columnWidths: null } });
          await harness.run(
            "git-graph-libre.addToGitignore",
            { fsPath: filePath, scheme: "file" },
            [
              { fsPath: filePath, scheme: "file" },
              { fsPath: folderPath, scheme: "file" }
            ]
          );

          expect(fs.readFileSync(path.join(repoDir, ".gitignore"), "utf8")).toBe(
            "/notes.tmp\n/scratch/\n"
          );
          expect(harness.telemetryEvents).toEqual([
            { feature: "git-graph-libre.addToGitignore", ok: true }
          ]);
        } finally {
          fs.rmSync(repoDir, { recursive: true, force: true });
        }
      });
    });
  });
});
