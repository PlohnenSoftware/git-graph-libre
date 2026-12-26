// SPDX-License-Identifier: AGPL-3.0-or-later

import * as vscode from "vscode";

import { formatGitCommandRecord } from "@/backend/utils/gitCommandLog";
import type { Config } from "@/config";
import type { RepoManager } from "@/extension/repoManager";
import { isStatsTabAvailable } from "@/extension/statsTab/availability";
import type { Logger } from "@/extension/utils/logger";
import { showCommitInGraph } from "@/extension/webviewPanel";
import * as l10n from "@/l10n";

import { readTimelineFileHistory, type TimelineHistoryReader } from "./fileHistorySource";
import {
  createGitTimelineProvider,
  type GitTimelineProviderHandle,
  TIMELINE_OPEN_COMMIT_COMMAND,
  TIMELINE_PROVIDER_ID,
  type TimelineChangeEmitter
} from "./timelineProvider";
import type { TimelineItemConstructor, TimelineWorkspaceApi } from "./types";

const OBJECT_NAME = /^[0-9a-f]{40}(?:[0-9a-f]{24})?$/;

type CommandRegistrationApi = Pick<typeof vscode.commands, "registerCommand">;

export type TimelineRegistrationDeps = {
  config: Pick<Config, "backend" | "gitPath" | "dateType" | "shortHashLength">;
  repoManager: Pick<RepoManager, "getRepos">;
  logger: Pick<Logger, "log">;
  /** Engine availability gate (F3-03); defaults to `isStatsTabAvailable`. */
  isAvailable?: () => boolean;
  /** Workspace surface probed for `registerTimelineProvider`; defaults to `vscode.workspace`. */
  workspaceApi?: TimelineWorkspaceApi;
  /** Command registration surface; defaults to `vscode.commands`. */
  commandApi?: CommandRegistrationApi;
  /** Opens and reveals a commit in Git Graph Libre; defaults to `showCommitInGraph` + view command. */
  openCommitInGraph?: (repo: string, commitHash: string) => void | Promise<void>;
  /** Injectable per-file history reader; defaults to `readTimelineFileHistory`. */
  readHistory?: TimelineHistoryReader;
  /** Injectable translation lookup; defaults to `l10n.t`. */
  translate?: (key: string) => string;
  /** Injectable `vscode.TimelineItem` constructor for tests. */
  timelineItemCtor?: TimelineItemConstructor;
  /** Injectable change emitter factory for tests. */
  createEmitter?: () => TimelineChangeEmitter;
};

export type TimelineRegistration = {
  /**
   * Aligns Timeline provider registration with the engine gate and host API.
   * Returns `true` while the provider is actively registered.
   */
  sync(): boolean;
  /** Notifies the active provider that a watched repository changed. */
  notifyRepoChanged(repo: string): void;
  /** Whether the provider is currently registered with VS Code. */
  isRegistered(): boolean;
  dispose(): void;
};

function errorText(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/** Same reveal route as Blame (F4-06) and Reflog (F1-06): reveal open graph, else open then reveal. */
async function defaultOpenCommitInGraph(repo: string, commitHash: string): Promise<void> {
  if (showCommitInGraph(repo, commitHash)) return;
  await vscode.commands.executeCommand("git-graph-libre.view", {
    rootUri: vscode.Uri.file(repo)
  });
  showCommitInGraph(repo, commitHash);
}

async function handleOpenTimelineCommit(
  repo: unknown,
  commitHash: unknown,
  openCommit: (repo: string, commitHash: string) => void | Promise<void>
): Promise<void> {
  if (typeof repo !== "string" || repo === "") return;
  if (typeof commitHash !== "string" || !OBJECT_NAME.test(commitHash)) return;
  await openCommit(repo, commitHash);
}

/**
 * Manages registration of Git Graph Libre's VS Code Timeline provider.
 *
 * Registration requires two conditions:
 * 1. The Statistics engine gate (F3-03's `isStatsTabAvailable`) is true.
 * 2. `vscode.workspace.registerTimelineProvider` exists as a function AND its
 *    4-argument VS Code 1.145+ call succeeds without throwing. On older hosts
 *    such as VS Code 1.101, the function may exist behind a proposed-API check
 *    that throws; one log line is written and nothing is shown to the user.
 */
export function createTimelineRegistration(deps: TimelineRegistrationDeps): TimelineRegistration {
  const isAvailable =
    deps.isAvailable ?? (() => isStatsTabAvailable({ backend: deps.config.backend }));
  const translate = deps.translate ?? l10n.t;
  const openCommit = deps.openCommitInGraph ?? defaultOpenCommitInGraph;
  const readHistory: TimelineHistoryReader =
    deps.readHistory ??
    ((request) =>
      readTimelineFileHistory(request, {
        gitPath: deps.config.gitPath,
        record: (record) => deps.logger.log(formatGitCommandRecord(record))
      }));

  let activeHandle: GitTimelineProviderHandle | null = null;
  let providerDisposable: vscode.Disposable | null = null;
  let commandDisposable: vscode.Disposable | null = null;
  let hostUnsupported = false;
  let disposed = false;

  function teardown(): void {
    commandDisposable?.dispose();
    commandDisposable = null;
    providerDisposable?.dispose();
    providerDisposable = null;
    activeHandle?.dispose();
    activeHandle = null;
  }

  function registerNow(): boolean {
    const workspaceApi = deps.workspaceApi ?? (vscode.workspace as unknown as TimelineWorkspaceApi);
    let registerFn: TimelineWorkspaceApi["registerTimelineProvider"];
    try {
      registerFn = workspaceApi.registerTimelineProvider;
    } catch (error: unknown) {
      hostUnsupported = true;
      deps.logger.log(`[timeline] registerTimelineProvider unavailable: ${errorText(error)}`);
      return false;
    }
    if (typeof registerFn !== "function") return false;

    const handle = createGitTimelineProvider({
      getKnownRepos: () => deps.repoManager.getRepos(),
      gitPath: deps.config.gitPath,
      dateType: deps.config.dateType,
      shortHashLength: deps.config.shortHashLength,
      readHistory,
      translate,
      log: deps.logger.log,
      timelineItemCtor: deps.timelineItemCtor,
      createEmitter: deps.createEmitter
    });

    let registeredProvider: vscode.Disposable;
    try {
      registeredProvider = registerFn.call(
        workspaceApi,
        TIMELINE_PROVIDER_ID,
        translate("outputChannel.text"),
        "file",
        handle.provider
      );
    } catch (error: unknown) {
      handle.dispose();
      hostUnsupported = true;
      deps.logger.log(`[timeline] registerTimelineProvider failed: ${errorText(error)}`);
      return false;
    }

    const commandApi = deps.commandApi ?? vscode.commands;
    try {
      commandDisposable = commandApi.registerCommand(
        TIMELINE_OPEN_COMMIT_COMMAND,
        (repo: unknown, commitHash: unknown) =>
          handleOpenTimelineCommit(repo, commitHash, openCommit)
      );
    } catch (error: unknown) {
      registeredProvider.dispose();
      handle.dispose();
      deps.logger.log(`[timeline] failed to register item command: ${errorText(error)}`);
      return false;
    }

    activeHandle = handle;
    providerDisposable = registeredProvider;
    return true;
  }

  return {
    sync(): boolean {
      if (disposed) return false;
      if (!isAvailable()) {
        teardown();
        return false;
      }
      if (activeHandle !== null) return true;
      if (hostUnsupported) return false;
      return registerNow();
    },
    notifyRepoChanged(repo: string): void {
      if (disposed) return;
      activeHandle?.notifyRepoChanged(repo);
    },
    isRegistered(): boolean {
      return !disposed && activeHandle !== null;
    },
    dispose(): void {
      if (disposed) return;
      disposed = true;
      teardown();
    }
  };
}
