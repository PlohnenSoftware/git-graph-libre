// SPDX-License-Identifier: AGPL-3.0-or-later AND MIT

import * as fs from "node:fs";

import * as vscode from "vscode";

import { closeEngineRepository } from "@/backend/engine/index";
import { getPathFromUri } from "@/backend/utils/path";
import { evalPromises } from "@/backend/utils/promise";
import { inspectRepository } from "@/backend/utils/repositoryProbe";
import type { Config } from "@/config";
import type { ExtensionState } from "@/extensionState";
import type { StatusBarItem } from "@/statusBarItem";
import type { GitRepoSet, GitRepoState, OutsideWorktree, RepoLayout } from "@/types";

import {
  buildRepoLayout,
  mainWorktreeOf,
  orderRepos,
  type WorktreeDetails,
  worktreeGroupOf
} from "./repoLayout";

/** A folder with symlinks resolved and forward slashes, comparable with `worktreeGroupOf`. */
function realFolder(folder: string): string {
  try {
    return fs.realpathSync(folder).replaceAll("\\", "/");
  } catch {
    return folder.replaceAll("\\", "/");
  }
}

function workspaceRoots(): string[] {
  return (vscode.workspace.workspaceFolders ?? []).map((folder) => getPathFromUri(folder.uri));
}

function isInsideRoots(repoPath: string, roots: readonly string[]) {
  return roots.some((root) => repoPath === root || repoPath.startsWith(`${root}/`));
}

export function createRepoManager(
  extensionState: ExtensionState,
  statusBarItem: StatusBarItem,
  config: Config
) {
  const repos = extensionState.getRepos();
  // When each repository was last shown in the graph, for the `lastUsed` order.
  const lastOpened = extensionState.getRepoLastOpened();
  const unavailable = new Set<string>();
  type ViewCallback = (repos: GitRepoSet, numRepos: number, layout: RepoLayout) => void;
  let viewCallback: ViewCallback | null = null;
  // The hook of the tabs bound to one repository (F1-08): such a tab closes
  // when its repository leaves the list, the way the graph drops it from its
  // dropdown. The Reflog and Deep Search tabs can both be open.
  type RepoRemovedCallback = (repo: string) => void;
  const repoRemovedCallbacks = new Set<RepoRemovedCallback>();
  // The hook of a tab that shows a repository's settings, changed elsewhere.
  type RepoStateCallback = (repo: string) => void;
  const repoStateCallbacks = new Set<RepoStateCallback>();
  // What `git worktree list` said at the last scan, for branch labels and the
  // worktrees outside the workspace. The grouping itself needs neither.
  let worktreeDetails: ReadonlyMap<string, WorktreeDetails> = new Map();
  let outsideWorktrees: readonly OutsideWorktree[] = [];

  function sortRepos(set: GitRepoSet) {
    return orderRepos(set, config.repositoryOrder(), lastOpened);
  }

  function getRepos() {
    return sortRepos(
      Object.fromEntries(Object.entries(repos).filter(([repo]) => !unavailable.has(repo)))
    );
  }

  /**
   * Notes that the graph shows `repo`. Nothing is sent, so the list doesn't
   * jump: the new order shows the next time the list goes to the page.
   */
  function markRepoOpened(repo: string) {
    if (!Object.hasOwn(repos, repo)) return;
    const latest = Math.max(0, ...Object.values(lastOpened));
    // The page asks again on every refresh; only a change needs saving.
    if (latest > 0 && lastOpened[repo] === latest) return;
    lastOpened[repo] = Math.max(Date.now(), latest + 1);
    extensionState.saveRepoLastOpened(lastOpened);
  }

  function getLayout(): RepoLayout {
    return buildRepoLayout(Object.keys(getRepos()), worktreeDetails, outsideWorktrees);
  }

  function setWorktreeDetails(
    details: ReadonlyMap<string, WorktreeDetails>,
    outside: readonly OutsideWorktree[]
  ) {
    worktreeDetails = details;
    outsideWorktrees = outside;
  }

  function sendRepos() {
    const sorted = getRepos();
    const numRepos = Object.keys(sorted).length;
    statusBarItem.setNumRepos(numRepos);
    if (viewCallback !== null) viewCallback(sorted, numRepos, getLayout());
  }

  function removeRepo(repo: string) {
    delete repos[repo];
    unavailable.delete(repo);
    extensionState.saveRepos(repos);
    if (Object.hasOwn(lastOpened, repo)) {
      delete lastOpened[repo];
      extensionState.saveRepoLastOpened(lastOpened);
    }
    // Every removal path funnels through here, so the engine handle is
    // dropped in exactly one place. Best effort: removal must succeed
    // whether or not the engine cooperates.
    closeEngineRepository(repo);
    // The tabs bound to the removed repository close with it (F1-08). The
    // handle is already dropped above, so nothing the tab opened leaks.
    // A tab that closes deregisters itself meanwhile, which a Set allows.
    for (const callback of repoRemovedCallbacks) callback(repo);
  }

  function registerViewCallback(cb: ViewCallback) {
    viewCallback = cb;
  }

  function deregisterViewCallback() {
    viewCallback = null;
  }

  function registerRepoRemovedCallback(cb: RepoRemovedCallback) {
    repoRemovedCallbacks.add(cb);
  }

  function deregisterRepoRemovedCallback(cb: RepoRemovedCallback) {
    repoRemovedCallbacks.delete(cb);
  }

  function registerRepoStateCallback(cb: RepoStateCallback) {
    repoStateCallbacks.add(cb);
  }

  function deregisterRepoStateCallback(cb: RepoStateCallback) {
    repoStateCallbacks.delete(cb);
  }

  function isDirectoryWithinRepos(path: string) {
    const repoPaths = Object.keys(repos);
    for (const repoPath of repoPaths) {
      if (path === repoPath || path.startsWith(`${repoPath}/`)) return true;
    }
    return false;
  }

  /**
   * The repository-level settings of the main worktree that owns the linked
   * worktree `repo`, or null when `repo` is not linked or its main worktree is
   * not in the list. The main worktree is the folder whose `.git` is the common
   * dir, read from the file system, so a bare repository never qualifies.
   */
  function mainWorktreeState(repo: string): GitRepoState | null {
    const group = worktreeGroupOf(repo);
    if (!group.linked) return null;
    const mainPath = mainWorktreeOf(group.commonDir);
    if (mainPath === null) return null;
    const main = Object.keys(repos).find(
      (candidate) => realFolder(candidate) === mainPath && !worktreeGroupOf(candidate).linked
    );
    return main === undefined ? null : repos[main];
  }

  /**
   * The issue-linking and pull-request settings a new linked worktree starts
   * with (release 1.10.0, Y18 (a)): copied once, when the worktree is first
   * added, and never synchronized afterwards. View options stay per worktree.
   */
  function inheritedRepoSettings(repo: string): Partial<GitRepoState> {
    const main = mainWorktreeState(repo);
    if (main === null) return {};
    const inherited: Partial<GitRepoState> = {};
    if (main.issueLinking !== undefined)
      inherited.issueLinking = structuredClone(main.issueLinking);
    if (main.pullRequest !== undefined) inherited.pullRequest = structuredClone(main.pullRequest);
    return inherited;
  }

  function addRepo(repo: string) {
    unavailable.delete(repo);
    if (repos[repo]) return;
    repos[repo] = { columnWidths: null, ...inheritedRepoSettings(repo) };
    extensionState.saveRepos(repos);
  }

  function removeReposWithinFolder(path: string) {
    const pathFolder = `${path}/`;
    const repoPaths = Object.keys(repos);
    let changes = false;
    for (const repoPath of repoPaths) {
      if (repoPath === path || repoPath.startsWith(pathFolder)) {
        removeRepo(repoPath);
        changes = true;
      }
    }
    return changes;
  }

  function setRepoState(repo: string, state: GitRepoState) {
    repos[repo] = state;
    extensionState.saveRepos(repos);
    for (const callback of repoStateCallbacks) callback(repo);
  }

  /**
   * Whether an outside-workspace repository stays through activation (Y9): the
   * setting is on, it is a linked worktree, and the main worktree that owns it
   * is a known repository inside the workspace. A later scan drops it if Git
   * no longer lists it.
   */
  function keepsOutsideWorktree(repoPath: string, roots: readonly string[]) {
    if (!config.worktreesOutsideWorkspace()) return false;
    const group = worktreeGroupOf(repoPath);
    if (!group.linked) return false;
    const main = mainWorktreeOf(group.commonDir);
    return main !== null && Object.hasOwn(repos, main) && isInsideRoots(main, roots);
  }

  function removeReposNotInWorkspace() {
    const roots = workspaceRoots();
    for (const repoPath of Object.keys(repos)) {
      if (isInsideRoots(repoPath, roots) || keepsOutsideWorktree(repoPath, roots)) continue;
      removeRepo(repoPath);
    }
  }

  async function checkReposExist() {
    const repoPaths = Object.keys(repos);
    let changes = false;
    const results = await evalPromises(repoPaths, 3, (path) =>
      inspectRepository(path, { gitPath: config.gitPath(), useEngine: config.backend() === "auto" })
    );
    for (let i = 0; i < repoPaths.length; i++) {
      if (results[i].state === "notRepository") {
        removeRepo(repoPaths[i]);
        changes = true;
      } else if (results[i].state !== "ready") {
        // Only the transition closes the engine handle and counts as a
        // change; re-checks of an already-hidden repository (the startup
        // screen polls) must not re-close and re-publish every cycle.
        if (!unavailable.has(repoPaths[i])) {
          unavailable.add(repoPaths[i]);
          closeEngineRepository(repoPaths[i]);
          changes = true;
        }
      } else if (unavailable.delete(repoPaths[i])) {
        changes = true;
      }
    }
    if (changes) sendRepos();
    return changes;
  }

  return {
    registerViewCallback,
    deregisterViewCallback,
    registerRepoRemovedCallback,
    deregisterRepoRemovedCallback,
    registerRepoStateCallback,
    deregisterRepoStateCallback,
    getRepos,
    getLayout,
    markRepoOpened,
    setWorktreeDetails,
    getKnownRepos: () => sortRepos(repos),
    setRepoUnavailable(repo: string) {
      if (unavailable.has(repo)) return;
      unavailable.add(repo);
      closeEngineRepository(repo);
    },
    isDirectoryWithinRepos,
    sendRepos,
    addRepo,
    removeRepo,
    removeReposWithinFolder,
    setRepoState,
    removeReposNotInWorkspace,
    checkReposExist
  };
}

export type RepoManager = ReturnType<typeof createRepoManager>;
