import * as vscode from "vscode";
import { traceRequest } from "@/backend/utils/operationLog";
import { getPathFromUri } from "@/backend/utils/path";
import { evalPromises } from "@/backend/utils/promise";
import { searchDirectoryForRepos as searchDirectoryForReposUtil } from "@/backend/utils/repoSearch";
import { inspectRepository } from "@/backend/utils/repositoryProbe";
import type { Config } from "@/config";
import type { RepositoryProbe } from "@/types";

import type { RepoManager } from "./repoManager";
import type { Logger } from "./utils/logger";
import type { WorktreeDiscovery } from "./worktreeDiscovery";

export type ScanLogger = Pick<Logger, "log" | "warn">;

/** Probes in flight at once during a scan; every probe may spawn `git`. */
const MAX_PARALLEL_PROBES = 2;

/**
 * Which log level a workspace scan summary deserves. An empty scan is worth
 * a warning rather than silence: with no repositories found the usual cause
 * a user can act on is a wrong `git.path`, so the summary names the binary
 * and the warning is what makes it visible.
 */
export function scanLogLevel(totalRepos: number): "log" | "warn" {
  return totalRepos === 0 ? "warn" : "log";
}

export function createRepoSearch(
  repoManager: RepoManager,
  config: Config,
  logger?: ScanLogger,
  worktreeDiscovery?: WorktreeDiscovery
) {
  let maxDepthOfRepoSearch = config.maxDepthOfRepoSearch();

  // The last completed scan's answers. A scan in flight fills its own map and
  // publishes it whole, so readers never see a half-cleared picture: a trust
  // request or a read routed while a scan runs is judged on complete evidence.
  let diagnostics = new Map<string, RepositoryProbe>();
  let scanning: Map<string, RepositoryProbe> | null = null;
  let inFlight: Promise<void> | null = null;
  const probeResults = () => scanning ?? diagnostics;

  async function probe(directory: string): Promise<boolean> {
    const result = await inspectRepository(directory, {
      gitPath: config.gitPath(),
      useEngine: config.backend() === "auto"
    });
    probeResults().set(directory, result);
    const detail = result.detail ? ` detail=${JSON.stringify(result.detail)}` : "";
    logger?.log(
      `[repos] probe path=${JSON.stringify(directory)} state=${result.state} repository=${result.repository} via=${result.detectedBy ?? "unknown"}${detail}`
    );
    // A repository Git refuses still counts as one, so it stays visible in diagnostics.
    return result.state === "ready" || result.state === "untrusted" || result.repository === true;
  }

  function isVerified(repo: string): boolean {
    // A scan still running may already have seen Git refuse it; that
    // answer counts at once, even before the scan publishes the rest.
    const pending = scanning?.get(repo);
    if (pending !== undefined && pending.state !== "ready") return false;
    return diagnostics.get(repo)?.state === "ready";
  }

  async function searchDirectoryForRepos(directory: string, maxDepth: number): Promise<boolean> {
    const found = await searchDirectoryForReposUtil(
      directory,
      maxDepth,
      config.gitPath(),
      [],
      probe
    );
    let changed = false;
    for (const repo of found) {
      if (probeResults().get(repo)?.state !== "ready") continue;
      repoManager.addRepo(repo);
      changed = true;
    }
    // A repository a watcher just found may own worktrees the walk cannot see.
    // A scan reconciles once, after it publishes its verification.
    if (changed && scanning === null && worktreeDiscovery) {
      await worktreeDiscovery.reconcile(isVerified);
    }
    return changed;
  }

  async function scanWorkspace(): Promise<void> {
    const results = new Map<string, RepositoryProbe>();
    scanning = results;
    try {
      await discover(results);
    } finally {
      scanning = null;
    }
    diagnostics = results;
    // Worktrees nested in a repository, or outside the workspace, are found by
    // asking Git, after the walk and its verification are published.
    await worktreeDiscovery?.reconcile(isVerified);
    // Always publish completion, including an empty result: a failure screen
    // needs updated evidence just as much as a graph needs a repository list.
    repoManager.sendRepos();
    const total = Object.keys(repoManager.getRepos()).length;
    const noun = total === 1 ? "repository" : "repositories";
    const message = `[repos] workspace scan complete: ${total} ${noun} (git: "${config.gitPath()}", depth: ${maxDepthOfRepoSearch})`;
    if (scanLogLevel(total) === "warn") {
      logger?.warn(`${message}; if this is unexpected, check the "git.path" setting`);
    } else {
      logger?.log(message);
    }
  }

  async function discover(results: Map<string, RepositoryProbe>): Promise<void> {
    const roots = (vscode.workspace.workspaceFolders ?? []).map((folder) =>
      getPathFromUri(folder.uri)
    );
    // Every remembered repository is probed before the walk below starts, so
    // the walk's own probe of the same path cannot race this one.
    const known = Object.keys(repoManager.getKnownRepos());
    await evalPromises(known, MAX_PARALLEL_PROBES, probe);
    for (const repo of known) {
      const state = results.get(repo)?.state;
      if (state === "notRepository") repoManager.removeRepo(repo);
      else if (state !== "ready") repoManager.setRepoUnavailable(repo);
      else repoManager.addRepo(repo);
    }
    await evalPromises(roots, MAX_PARALLEL_PROBES, (root) =>
      searchDirectoryForRepos(root, maxDepthOfRepoSearch)
    );
  }

  function searchWorkspaceForRepos(force = false): Promise<void> {
    if (inFlight) return force ? inFlight.then(() => searchWorkspaceForRepos()) : inFlight;
    inFlight = traceRequest("discoverRepositories", null, scanWorkspace).finally(() => {
      inFlight = null;
    });
    return inFlight;
  }

  return {
    getDiagnostics() {
      const roots = (vscode.workspace.workspaceFolders ?? []).map((folder) =>
        getPathFromUri(folder.uri)
      );
      return {
        roots,
        repositories: [...diagnostics.values()].filter(
          (result) =>
            roots.includes(result.path) ||
            result.state === "untrusted" ||
            result.repository === true ||
            ((result.state === "error" || result.state === "gitUnavailable") &&
              result.repository !== false)
        )
      };
    },
    /**
     * Whether Git itself last answered that it can read this repository. The
     * Rust engine opens a repository Git rejects for ownership (with reduced
     * trust rather than an error), so only a confirmed one may be read through
     * it; anything else goes to the CLI, which reports the rejection.
     */
    isVerified,
    /** A read just saw Git reject this repository: stop trusting the last answer. */
    forgetVerification(repo: string): void {
      diagnostics.delete(repo);
      scanning?.delete(repo);
    },
    searchDirectoryForRepos,
    searchWorkspaceForRepos,
    maxDepthChanged() {
      const newDepth = config.maxDepthOfRepoSearch();
      if (newDepth > maxDepthOfRepoSearch) {
        maxDepthOfRepoSearch = newDepth;
        void searchWorkspaceForRepos();
      } else {
        maxDepthOfRepoSearch = newDepth;
      }
    }
  };
}

export type RepoSearch = ReturnType<typeof createRepoSearch>;
