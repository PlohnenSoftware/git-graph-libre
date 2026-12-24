// SPDX-License-Identifier: AGPL-3.0-or-later AND MIT

import * as vscode from "vscode";

import { doesPathExist, getPathFromUri, isDirectory } from "@/backend/utils/path";
import { mapSequential } from "@/backend/utils/sequential";
import type { Config } from "@/config";

import type { RepoManager } from "./repoManager";
import type { RepoSearch } from "./workspaceSearch";

type WorkspaceApi = Pick<
  typeof vscode.workspace,
  "createFileSystemWatcher" | "onDidChangeWorkspaceFolders" | "workspaceFolders"
>;

/**
 * Takes paths off the queue one after another until it is empty, those queued
 * meanwhile included. Resolves to whether any visit changed something.
 */
async function drainQueue(
  queue: string[],
  visit: (path: string) => Promise<boolean>
): Promise<boolean> {
  const path = queue.shift();
  if (path === undefined) return false;
  const changed = await visit(path);
  return (await drainQueue(queue, visit)) || changed;
}

export function createRepoWatcher(
  repoManager: RepoManager,
  config: Config,
  repoSearch: RepoSearch,
  workspace: WorkspaceApi = vscode.workspace,
  debounceDelay = 1000
) {
  const folderWatchers: { [workspace: string]: vscode.FileSystemWatcher } = {};
  const createEventPaths: string[] = [];
  const changeEventPaths: string[] = [];
  let processCreateEventsTimeout: NodeJS.Timeout | null = null;
  let processChangeEventsTimeout: NodeJS.Timeout | null = null;

  async function processCreateEvents() {
    const changes = await drainQueue(
      createEventPaths,
      async (path) =>
        (await isDirectory(path)) &&
        (await repoSearch.searchDirectoryForRepos(path, config.maxDepthOfRepoSearch()))
    );
    processCreateEventsTimeout = null;
    if (changes) repoManager.sendRepos();
  }

  async function processChangeEvents() {
    const changes = await drainQueue(
      changeEventPaths,
      async (path) => !(await doesPathExist(path)) && repoManager.removeReposWithinFolder(path)
    );
    processChangeEventsTimeout = null;
    if (changes) repoManager.sendRepos();
  }

  function onWatcherCreate(uri: vscode.Uri) {
    let path = getPathFromUri(uri);
    if (path.includes("/.git/")) return;
    if (path.endsWith("/.git")) path = path.slice(0, -5);
    if (createEventPaths.includes(path)) return;

    createEventPaths.push(path);
    if (processCreateEventsTimeout !== null) clearTimeout(processCreateEventsTimeout);
    processCreateEventsTimeout = setTimeout(() => processCreateEvents(), debounceDelay);
  }

  function onWatcherChange(uri: vscode.Uri) {
    const path = getPathFromUri(uri);
    if (path.includes("/.git/")) return;
    if (path.endsWith("/.git")) {
      // A .git FILE (linked worktree, submodule) can be delivered as a
      // change instead of a create depending on the watcher backend, and
      // an existing repository's .git changing can mean it became usable
      // again. Discovery must not depend on which channel delivered it,
      // so route it through the create path like a .git directory.
      onWatcherCreate(uri);
      return;
    }
    if (changeEventPaths.includes(path)) return;

    changeEventPaths.push(path);
    if (processChangeEventsTimeout !== null) clearTimeout(processChangeEventsTimeout);
    processChangeEventsTimeout = setTimeout(() => processChangeEvents(), debounceDelay);
  }

  function onWatcherDelete(uri: vscode.Uri) {
    let path = getPathFromUri(uri);
    if (path.includes("/.git/")) return;
    if (path.endsWith("/.git")) path = path.slice(0, -5);
    if (repoManager.removeReposWithinFolder(path)) repoManager.sendRepos();
  }

  function startWatchingFolder(path: string) {
    const watcher = workspace.createFileSystemWatcher(`${path}/**`);
    watcher.onDidCreate((uri) => onWatcherCreate(uri));
    watcher.onDidChange((uri) => onWatcherChange(uri));
    watcher.onDidDelete((uri) => onWatcherDelete(uri));
    folderWatchers[path] = watcher;
  }

  function stopWatchingFolder(path: string) {
    folderWatchers[path].dispose();
    delete folderWatchers[path];
  }

  async function handleAddedWorkspaceFolders(folders: readonly vscode.WorkspaceFolder[]) {
    const changes = await mapSequential(folders, async (folder) => {
      const path = getPathFromUri(folder.uri);
      const found = await repoSearch.searchDirectoryForRepos(path, config.maxDepthOfRepoSearch());
      startWatchingFolder(path);
      return found;
    });
    if (changes.includes(true)) repoManager.sendRepos();
  }

  function handleRemovedWorkspaceFolders(folders: readonly vscode.WorkspaceFolder[]) {
    let changes = false;
    for (const folder of folders) {
      const path = getPathFromUri(folder.uri);
      if (repoManager.removeReposWithinFolder(path)) changes = true;
      stopWatchingFolder(path);
    }
    if (changes) repoManager.sendRepos();
  }

  const folderChangeHandler = workspace.onDidChangeWorkspaceFolders(async (e) => {
    if (e.added.length > 0) {
      await handleAddedWorkspaceFolders(e.added);
    }
    if (e.removed.length > 0) {
      handleRemovedWorkspaceFolders(e.removed);
    }
  });

  return {
    startWatching() {
      const rootFolders = workspace.workspaceFolders;
      if (rootFolders !== undefined) {
        for (const folder of rootFolders) {
          startWatchingFolder(getPathFromUri(folder.uri));
        }
      }
    },
    dispose() {
      folderChangeHandler.dispose();
      const folders = Object.keys(folderWatchers);
      for (const folder of folders) {
        stopWatchingFolder(folder);
      }
    }
  };
}

export type RepoWatcher = ReturnType<typeof createRepoWatcher>;
