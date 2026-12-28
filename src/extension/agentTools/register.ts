// SPDX-License-Identifier: AGPL-3.0-or-later

import * as path from "node:path";

import * as vscode from "vscode";

import * as l10n from "@/l10n";

import {
  type LauncherFacts,
  launcherDir,
  launcherPath,
  removeLauncher,
  writeLauncher
} from "./launcher";

const PROVIDER_ID = "git-graph-libre.ggl";

export type AgentToolsDeps = {
  context: Pick<
    vscode.ExtensionContext,
    "extensionPath" | "globalStorageUri" | "environmentVariableCollection"
  >;
  extensionVersion: string;
  enabled: () => boolean;
  gitPath: () => string;
  log: (line: string) => void;
  platform?: NodeJS.Platform;
};

/**
 * What the off-by-default setting turns on: the launcher scripts, `ggl` on the
 * path of new terminals, and the MCP server that VS Code's agents see.
 */
export function createAgentTools(deps: AgentToolsDeps) {
  const platform = deps.platform ?? process.platform;
  // Read when needed: nothing here may make activation fail.
  const dir = () => launcherDir(deps.context.globalStorageUri.fsPath);
  let changed: vscode.EventEmitter<void> | undefined;
  let provider: vscode.Disposable | undefined;
  let queue: Promise<void> = Promise.resolve();

  const facts = (): LauncherFacts => ({
    node: process.execPath,
    script: path.join(deps.context.extensionPath, "out", "ggl.js"),
    git: deps.gitPath()
  });

  function registerServer(): void {
    // Forks of VS Code may have no such API; the terminals still work.
    const register = vscode.lm?.registerMcpServerDefinitionProvider;
    if (register === undefined) return;
    changed ??= new vscode.EventEmitter<void>();
    provider = register(PROVIDER_ID, {
      onDidChangeMcpServerDefinitions: changed.event,
      provideMcpServerDefinitions: () => {
        const { node, script, git } = facts();
        return [
          new vscode.McpStdioServerDefinition(
            "Git Graph Libre",
            node,
            [script, "mcp"],
            { ELECTRON_RUN_AS_NODE: "1", GGL_GIT: git },
            deps.extensionVersion
          )
        ];
      }
    });
  }

  function unregister(): void {
    deps.context.environmentVariableCollection.clear();
    provider?.dispose();
    provider = undefined;
  }

  async function apply(): Promise<void> {
    if (!deps.enabled()) {
      unregister();
      await removeLauncher(dir());
      return;
    }
    await writeLauncher(dir(), facts(), platform);
    const terminals = deps.context.environmentVariableCollection;
    terminals.description = l10n.t("agentTools.terminalPath");
    // In front, so that no entry is added after a trailing separator.
    terminals.prepend("PATH", `${dir()}${path.delimiter}`);
    if (provider === undefined) registerServer();
    else changed?.fire();
  }

  return {
    /** Where the script for outside VS Code's terminals is, once `sync` ran. */
    launcher: (): string => launcherPath(dir(), platform),
    /** Brings everything in line with the setting. Calls run one after another. */
    sync(): Promise<void> {
      queue = queue.then(apply).catch((error: unknown) => {
        deps.log(`[agentTools] setup failed: ${String(error)}`);
      });
      return queue;
    },
    /** Closing the window leaves the launchers for terminals outside it. */
    dispose(): void {
      provider?.dispose();
      provider = undefined;
      changed?.dispose();
    }
  };
}

export type AgentTools = ReturnType<typeof createAgentTools>;
