// SPDX-License-Identifier: AGPL-3.0-or-later AND MIT

import * as fs from "node:fs/promises";
import * as path from "node:path";

import { isGitRepository } from "@/backend/utils/git";
import { evalPromises } from "@/backend/utils/promise";
import { hasGitMarker } from "@/backend/utils/repositoryProbe";

async function isDirectory(pathname: string): Promise<boolean> {
  return fs
    .stat(pathname)
    .then((s) => s.isDirectory())
    .catch(() => false);
}

/**
 * The value of a `path = <value>` entry from a `.gitmodules` section, or
 * `null` for any other line.
 *
 * Hand-parsed rather than matched with `/^\s*path\s*=\s*(.+?)\s*$/`: a lazy
 * `(.+?)` followed by `\s*$` backtracks super-linearly on a long run of
 * whitespace (`typescript:S8786`), and `.gitmodules` is whatever the opened
 * repository happens to contain — not trusted input. Splitting on the first
 * `=` and trimming both halves is linear and decides the same lines, comment
 * lines included: `# path = x` does not trim to the key `path`.
 *
 * The key is compared case-insensitively because git config variable names
 * are, so a hand-written `Path =` is a real submodule entry.
 */
function parseSubmodulePathEntry(line: string): string | null {
  const separator = line.indexOf("=");
  if (separator === -1) return null;
  if (line.slice(0, separator).trim().toLowerCase() !== "path") return null;
  const value = line.slice(separator + 1).trim();
  return value === "" ? null : value;
}

async function readSubmodulePaths(repoPath: string): Promise<string[]> {
  try {
    const content = await fs.readFile(path.join(repoPath, ".gitmodules"), "utf8");
    const submodulePaths = new Set<string>();
    const lines = content.split(/\r?\n/);
    for (const line of lines) {
      const relativePath = parseSubmodulePathEntry(line);
      if (relativePath === null) continue;
      const resolvedPath = path.resolve(repoPath, relativePath);
      const relativeToRepo = path.relative(repoPath, resolvedPath);
      if (
        relativeToRepo === "" ||
        relativeToRepo.startsWith("..") ||
        path.isAbsolute(relativeToRepo)
      ) {
        continue;
      }
      // Forward slashes, because every other repository path in the extension
      // is normalized that way (`getPathFromUri`/`getPathFromStr`) and the
      // containment checks below and in the webview compare on `/`. Inlined
      // rather than imported: `@/backend/utils/path` pulls in `vscode`, which
      // the backend test project cannot load.
      submodulePaths.add(resolvedPath.replaceAll("\\", "/"));
    }
    return [...submodulePaths];
  } catch {
    return [];
  }
}

/** Answers whether a directory is the root of a repository. */
type RootCheck = (candidate: string) => Promise<boolean>;

/** Directory probes in flight at once; every probe may spawn `git`. */
const MAX_PARALLEL_PROBES = 2;

/** Directory names never descended into while scanning for repositories. */
const SKIPPED_DIRECTORY_NAMES = new Set([".git", "node_modules"]);

type SearchContext = {
  known: ReadonlySet<string>;
  probe: RootCheck;
  /** In-flight and completed probe answers, keyed by directory path, so no path is probed twice. */
  probed: Map<string, Promise<boolean>>;
  /** Repositories whose `.gitmodules` entries have been walked, keyed by real path to break cycles. */
  scannedSubmoduleParents: Set<string>;
  /** Discovered repository paths in discovery order. */
  found: Set<string>;
};

async function realPathOrSelf(directory: string): Promise<string> {
  return fs
    .realpath(directory)
    .then((resolved) => resolved.replaceAll("\\", "/"))
    .catch(() => directory);
}

/**
 * Probes `directory` at most once per search. When `checkMarker` is true (every
 * folder below the entry directory), checks for a `.git` entry first so plain
 * folders do not spawn Git; an indeterminate `null` still falls through to the
 * probe.
 */
function probeOnce(directory: string, checkMarker: boolean, ctx: SearchContext): Promise<boolean> {
  const existing = ctx.probed.get(directory);
  if (existing !== undefined) return existing;
  const pending = (async () => {
    if (checkMarker && (await hasGitMarker(directory)) === false) return false;
    return ctx.probe(directory);
  })();
  ctx.probed.set(directory, pending);
  return pending;
}

async function searchSubmodules(repoPath: string, ctx: SearchContext): Promise<void> {
  const canonical = await realPathOrSelf(repoPath);
  if (ctx.scannedSubmoduleParents.has(canonical)) return;
  ctx.scannedSubmoduleParents.add(canonical);

  const submodules = await readSubmodulePaths(repoPath);
  await evalPromises(submodules, MAX_PARALLEL_PROBES, async (submodulePath) => {
    if (ctx.known.has(submodulePath)) {
      await searchSubmodules(submodulePath, ctx);
      return;
    }
    if (!(await probeOnce(submodulePath, true, ctx))) return;
    ctx.found.add(submodulePath);
    await searchSubmodules(submodulePath, ctx);
  });
}

async function readChildDirectories(directory: string): Promise<string[]> {
  const dirContents = await fs.readdir(directory).catch(() => null);
  if (dirContents === null) return [];
  const entries = dirContents
    .filter((entry) => !SKIPPED_DIRECTORY_NAMES.has(entry))
    .map((entry) => `${directory}/${entry}`);
  const flags = await Promise.all(entries.map(isDirectory));
  return entries.filter((_, index) => flags[index]);
}

async function walkDirectory(
  directory: string,
  maxDepth: number,
  isRoot: boolean,
  ctx: SearchContext
): Promise<void> {
  if (ctx.known.has(directory)) {
    await searchSubmodules(directory, ctx);
  } else if (await probeOnce(directory, !isRoot, ctx)) {
    ctx.found.add(directory);
    await searchSubmodules(directory, ctx);
  }

  if (maxDepth <= 0) return;

  const dirs = await readChildDirectories(directory);
  await evalPromises(dirs, MAX_PARALLEL_PROBES, (dir) =>
    walkDirectory(dir, maxDepth - 1, false, ctx)
  );
}

export async function searchDirectoryForRepos(
  directory: string,
  maxDepth: number,
  gitPath: string,
  knownRepoPaths: string[],
  probe: RootCheck = (candidate) => isGitRepository(candidate, gitPath)
): Promise<string[]> {
  const ctx: SearchContext = {
    known: new Set(knownRepoPaths),
    probe,
    probed: new Map(),
    scannedSubmoduleParents: new Set(),
    found: new Set()
  };
  await walkDirectory(directory, maxDepth, true, ctx);
  return [...ctx.found];
}
