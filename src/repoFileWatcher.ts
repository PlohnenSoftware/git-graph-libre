// SPDX-License-Identifier: AGPL-3.0-or-later AND MIT
import * as vscode from "vscode";

import { type GitDirs, resolveGitDirs } from "./backend/utils/gitDirs";
import { getPathFromStr, getPathFromUri } from "./backend/utils/path";

// Files in the git dir that holds this worktree's own HEAD and index.
const watchedGitDirFiles = new Set(["HEAD", "index"]);
// In-progress operation markers in the same per-worktree git dir (F2-03):
// a rebase starting, stopping or ending must refresh the graph and its
// banner. The state directories count with everything below them — Git
// rewrites their progress files as it goes — and the existing debounce
// folds that burst of writes into one refresh at the stop.
const watchedOperationFiles = new Set(["MERGE_HEAD", "REBASE_HEAD"]);
const watchedOperationDirs = new Set(["rebase-merge", "rebase-apply"]);
const watchedOperationDirPrefixes = ["rebase-merge/", "rebase-apply/"];
// Files and ref folders in the common dir, shared by every worktree.
const watchedCommonFiles = new Set(["config", "packed-refs", "refs/stash"]);
const watchedCommonRefPrefixes = ["refs/heads/", "refs/remotes/", "refs/tags/"];
// Admin files of a linked worktree, below `worktrees/<id>/`.
const watchedWorktreeFiles = new Set(["HEAD", "locked", "gitdir"]);
const worktreesPrefix = "worktrees/";

type WatcherKind = "repo" | "gitDir" | "commonDir" | "sharedDir";
type ResolveGitDirs = (repo: string) => GitDirs;

type WorkspaceApi = Pick<typeof vscode.workspace, "createFileSystemWatcher">;
type RelativePatternFactory = (base: string, pattern: string) => vscode.GlobPattern;

function createRelativePattern(base: string, pattern: string): vscode.GlobPattern {
  return new vscode.RelativePattern(base, pattern);
}

function trimTrailingSlashes(path: string) {
  let end = path.length;
  while (end > 1 && path[end - 1] === "/") {
    end--;
  }
  return end === path.length ? path : path.slice(0, end);
}

function normalizeRepoPath(repo: string) {
  const normalized = getPathFromStr(repo);
  return trimTrailingSlashes(normalized);
}

function shouldRefreshRepoPath(relativePath: string) {
  return relativePath !== ".git" && !relativePath.startsWith(".git/");
}

function isWorktreeAdminPath(relativePath: string, watchWorktreeIndex: boolean) {
  if (!relativePath.startsWith(worktreesPrefix)) return false;
  const parts = relativePath.slice(worktreesPrefix.length).split("/");
  // `worktrees/<id>` appearing or vanishing is a worktree added or removed.
  if (parts.length === 1) return parts[0] !== "";
  // A linked worktree's index counts only while its changes are shown in the
  // graph (WT2): staging there is otherwise invisible to this graph, and an
  // index write per stage would refresh it for nothing.
  return (
    parts.length === 2 &&
    (watchedWorktreeFiles.has(parts[1]) || (watchWorktreeIndex && parts[1] === "index"))
  );
}

function shouldRefreshCommonPath(relativePath: string, watchWorktreeIndex: boolean) {
  return (
    watchedCommonFiles.has(relativePath) ||
    // The main worktree's own index, while the graph is open in a linked
    // one and shows the other worktrees' changes (WT2).
    (watchWorktreeIndex && relativePath === "index") ||
    watchedCommonRefPrefixes.some((prefix) => relativePath.startsWith(prefix)) ||
    isWorktreeAdminPath(relativePath, watchWorktreeIndex)
  );
}

function isOperationStatePath(relativePath: string) {
  return (
    watchedOperationFiles.has(relativePath) ||
    watchedOperationDirs.has(relativePath) ||
    watchedOperationDirPrefixes.some((prefix) => relativePath.startsWith(prefix))
  );
}

function shouldRefreshGitPath(
  kind: Exclude<WatcherKind, "repo">,
  relativePath: string,
  watchWorktreeIndex: boolean
) {
  // Operation state lives in the per-worktree git dir, so it counts for the
  // `gitDir` and `sharedDir` watchers. In a linked worktree the main
  // worktree's state sits in the common dir but belongs to that worktree's
  // own graph, which watches it through its `sharedDir` — not through this
  // worktree's `commonDir`.
  if (kind === "gitDir") {
    return watchedGitDirFiles.has(relativePath) || isOperationStatePath(relativePath);
  }
  if (kind === "commonDir") return shouldRefreshCommonPath(relativePath, watchWorktreeIndex);
  return (
    watchedGitDirFiles.has(relativePath) ||
    isOperationStatePath(relativePath) ||
    shouldRefreshCommonPath(relativePath, watchWorktreeIndex)
  );
}

export class RepoFileWatcher {
  private readonly bases = new Map<WatcherKind, string>();
  private readonly repoChangeCallback: () => void;
  private readonly workspace: WorkspaceApi;
  private readonly relativePattern: RelativePatternFactory;
  private readonly resolveDirs: ResolveGitDirs;
  private readonly watchWorktreeIndexes: () => boolean;
  private readonly debounceDelay: number;
  private readonly resumeDelay: number;
  private watchers: vscode.FileSystemWatcher[] = [];
  private refreshTimeout: NodeJS.Timeout | null = null;
  private muted: boolean = false;
  private resumeAt: number = 0;

  constructor(
    repoChangeCallback: () => void,
    workspace: WorkspaceApi = vscode.workspace,
    relativePattern: RelativePatternFactory = createRelativePattern,
    debounceDelay = 750,
    resumeDelay = 1500,
    resolveDirs: ResolveGitDirs = resolveGitDirs,
    // Read live, so a settings change needs no new watcher. Only the graph
    // panel passes one; the other tabs never watch another worktree's index.
    watchWorktreeIndexes: () => boolean = () => false
  ) {
    this.repoChangeCallback = repoChangeCallback;
    this.workspace = workspace;
    this.relativePattern = relativePattern;
    this.resolveDirs = resolveDirs;
    this.watchWorktreeIndexes = watchWorktreeIndexes;
    this.debounceDelay = debounceDelay;
    this.resumeDelay = resumeDelay;
  }

  public start(repo: string) {
    this.stop();
    const normalized = normalizeRepoPath(repo);
    if (normalized === "") {
      // An empty repo path (no repositories left) has nothing to watch.
      return;
    }
    const dirs = this.resolveDirs(normalized);
    const gitDir = normalizeRepoPath(dirs.gitDir);
    const commonDir = normalizeRepoPath(dirs.commonDir);
    const repoWatcher = this.createWatcher(normalized, "**", "repo");
    // A linked worktree's own HEAD and index sit apart from the shared refs.
    const gitWatchers =
      gitDir === commonDir
        ? [this.createWatcher(gitDir, "**", "sharedDir")]
        : [
            this.createWatcher(gitDir, "**", "gitDir"),
            this.createWatcher(commonDir, "**", "commonDir")
          ];
    this.watchers.push(repoWatcher, ...gitWatchers);
  }

  public stop() {
    for (const watcher of this.watchers) {
      watcher.dispose();
    }
    this.watchers = [];
    this.bases.clear();
    if (this.refreshTimeout !== null) {
      clearTimeout(this.refreshTimeout);
      this.refreshTimeout = null;
    }
  }

  public mute() {
    this.muted = true;
  }

  public unmute() {
    this.muted = false;
    this.resumeAt = Date.now() + this.resumeDelay;
  }

  private createWatcher(base: string, pattern: string, kind: WatcherKind) {
    this.bases.set(kind, base);
    const watcher = this.workspace.createFileSystemWatcher(this.relativePattern(base, pattern));
    watcher.onDidCreate((uri) => this.refresh(uri, kind));
    watcher.onDidChange((uri) => this.refresh(uri, kind));
    watcher.onDidDelete((uri) => this.refresh(uri, kind));
    return watcher;
  }

  private relativePath(uri: vscode.Uri, kind: WatcherKind) {
    const base = this.bases.get(kind);
    if (base === undefined) return null;
    const path = getPathFromUri(uri);
    if (path === base) return "";

    const basePrefix = `${base}/`;
    if (!path.startsWith(basePrefix)) return null;
    return path.slice(basePrefix.length);
  }

  private refresh(uri: vscode.Uri, kind: WatcherKind) {
    if (this.muted) return;
    const relativePath = this.relativePath(uri, kind);
    if (relativePath === null) return;
    if (kind === "repo" && !shouldRefreshRepoPath(relativePath)) return;
    if (kind !== "repo" && !shouldRefreshGitPath(kind, relativePath, this.watchWorktreeIndexes())) {
      return;
    }
    if (Date.now() < this.resumeAt) return;

    if (this.refreshTimeout !== null) {
      clearTimeout(this.refreshTimeout);
    }
    this.refreshTimeout = setTimeout(() => {
      this.refreshTimeout = null;
      this.repoChangeCallback();
    }, this.debounceDelay);
  }
}
