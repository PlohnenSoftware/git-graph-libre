// SPDX-License-Identifier: AGPL-3.0-or-later

import * as fs from "node:fs/promises";

export type AddToGitignoreUriLike = {
  fsPath: string;
  scheme?: string;
};

export type AddToGitignoreFs = {
  exists(filePath: string): Promise<boolean>;
  isDirectory(filePath: string): Promise<boolean>;
  readFile(filePath: string): Promise<string | null>;
  writeFile(filePath: string, content: string): Promise<void>;
};

export type AddToGitignoreDeps = {
  getKnownRepos(): readonly string[];
  getActiveTextEditorUri(): AddToGitignoreUriLike | undefined;
  showInformationMessage(message: string): Thenable<unknown>;
  showWarningMessage(message: string): Thenable<unknown>;
  showErrorMessage(message: string): Thenable<unknown>;
  logError(message: string): void;
  translate(key: string, ...args: Array<string | number>): string;
  fs?: AddToGitignoreFs;
};

export type GitignoreCandidate = {
  pattern: string;
  isDirectory: boolean;
};

export type AddToGitignoreResult = {
  added: Array<{ repo: string; patterns: string[] }>;
  alreadyIgnoredCount: number;
  skippedOutsideRepoCount: number;
  skippedUnignorableCount: number;
  failedRepos: string[];
};

export type RepoTargetClassification =
  | { kind: "valid"; relativePath: string }
  | { kind: "unignorable" }
  | { kind: "outsideRepo" };

const WINDOWS_DRIVE_ROOT_RE = /^[A-Za-z]:\/+$/;
const WINDOWS_DRIVE_ONLY_RE = /^[A-Za-z]:\/?$/;
const WINDOWS_UPPER_DRIVE_RE = /^[A-Z]:\//;
const UNC_SHARE_ROOT_RE = /^\/\/[^/]+\/[^/]+\/*$/;
const UNC_SHARE_EXACT_RE = /^\/\/[^/]+\/[^/]+$/;

/** Normalizes slashes to POSIX form and removes trailing slashes except on filesystem roots. */
export function normalizeTargetPath(rawPath: string): string {
  const posix = rawPath.replaceAll("\\", "/");
  if (posix === "" || posix === "/") return posix;
  if (WINDOWS_DRIVE_ROOT_RE.test(posix)) return `${posix.slice(0, 2)}/`;
  if (UNC_SHARE_ROOT_RE.test(posix)) {
    // A manual trim, like the one below: a `\/+$/` replace backtracks
    // super-linearly on a path made of slashes (S8786).
    let uncEnd = posix.length;
    while (uncEnd > 0 && posix[uncEnd - 1] === "/") uncEnd--;
    return posix.slice(0, uncEnd);
  }

  let end = posix.length;
  while (end > 1 && posix[end - 1] === "/") end--;
  return posix.slice(0, end);
}

/** Returns the parent directory of a normalized POSIX/Windows/UNC path, or null at its root. */
export function parentDirectory(normalizedPath: string): string | null {
  if (
    normalizedPath === "" ||
    normalizedPath === "/" ||
    WINDOWS_DRIVE_ONLY_RE.test(normalizedPath) ||
    UNC_SHARE_EXACT_RE.test(normalizedPath)
  ) {
    return null;
  }

  const lastSlash = normalizedPath.lastIndexOf("/");
  if (lastSlash < 0) return null;
  if (lastSlash === 0) return "/";

  const parent = normalizedPath.slice(0, lastSlash);
  return /^[A-Za-z]:$/.test(parent) ? `${parent}/` : parent;
}

/** Joins a single child path segment onto a normalized POSIX/Windows/UNC directory path. */
export function joinPosixPath(base: string, child: string): string {
  return base.endsWith("/") ? `${base}${child}` : `${base}/${child}`;
}

function normalizeDriveLetterForCompare(normalizedPath: string): string {
  return WINDOWS_UPPER_DRIVE_RE.test(normalizedPath)
    ? `${normalizedPath[0].toLowerCase()}${normalizedPath.slice(1)}`
    : normalizedPath;
}

function asDirectUriLike(value: unknown): AddToGitignoreUriLike | null {
  if (typeof value !== "object" || value === null) return null;
  const candidate = value as { fsPath?: unknown; scheme?: unknown };
  if (typeof candidate.fsPath !== "string" || candidate.fsPath === "") return null;
  if (candidate.scheme !== undefined && typeof candidate.scheme !== "string") return null;
  return candidate.scheme === undefined
    ? { fsPath: candidate.fsPath }
    : { fsPath: candidate.fsPath, scheme: candidate.scheme };
}

function extractUriLike(value: unknown): AddToGitignoreUriLike | null {
  const direct = asDirectUriLike(value);
  if (direct !== null) return direct;
  if (typeof value !== "object" || value === null) return null;
  return asDirectUriLike((value as { resourceUri?: unknown }).resourceUri);
}

/**
 * Extracts target URIs from a VS Code command invocation:
 * non-empty `selectedResources` (Explorer multi-select), else `resource`, else active editor URI.
 */
export function extractTargetUris(
  resource: unknown,
  selectedResources: unknown,
  activeEditorUri: AddToGitignoreUriLike | undefined
): AddToGitignoreUriLike[] {
  if (Array.isArray(selectedResources)) {
    const selected = selectedResources
      .map(extractUriLike)
      .filter((uri): uri is AddToGitignoreUriLike => uri !== null);
    if (selected.length > 0) return selected;
  }

  if (resource !== undefined && resource !== null) {
    const single = extractUriLike(resource);
    return single === null ? [] : [single];
  }

  const active = extractUriLike(activeEditorUri);
  return active === null ? [] : [active];
}

/** Keeps only `file`-scheme URIs, normalized and deduplicated while preserving selection order. */
export function filterFileSchemePaths(uris: readonly AddToGitignoreUriLike[]): string[] {
  const seen = new Set<string>();
  const paths: string[] = [];
  for (const uri of uris) {
    if (uri.scheme !== undefined && uri.scheme !== "file") continue;
    const normalized = normalizeTargetPath(uri.fsPath);
    if (normalized === "" || seen.has(normalized)) continue;
    seen.add(normalized);
    paths.push(normalized);
  }
  return paths;
}

function isPathInsideRepo(normalizedRoot: string, normalizedTarget: string): boolean {
  const rootCmp = normalizeDriveLetterForCompare(normalizedRoot);
  const targetCmp = normalizeDriveLetterForCompare(normalizedTarget);
  if (targetCmp === rootCmp) return true;
  if (rootCmp.endsWith("/")) return targetCmp.startsWith(rootCmp);
  return targetCmp.startsWith(`${rootCmp}/`);
}

/** Finds the deepest registered repository containing `normalizedTarget`. */
export function findDeepestKnownRepo(
  knownRepos: readonly string[],
  normalizedTarget: string
): string | null {
  const normalizedRepos = knownRepos
    .map(normalizeTargetPath)
    .filter((repo) => repo !== "")
    .toSorted((left, right) => right.length - left.length);

  for (const repo of normalizedRepos) {
    if (isPathInsideRepo(repo, normalizedTarget)) return repo;
  }
  return null;
}

/** Walks up parent directories looking for a `.git` directory or file (submodules/worktrees). */
export async function findRepoRootByDotGit(
  normalizedTarget: string,
  targetIsDirectory: boolean,
  fsApi: Pick<AddToGitignoreFs, "exists">
): Promise<string | null> {
  let current: string | null = targetIsDirectory
    ? normalizedTarget
    : parentDirectory(normalizedTarget);
  while (current !== null) {
    if (await fsApi.exists(joinPosixPath(current, ".git"))) return current;
    current = parentDirectory(current);
  }
  return null;
}

/**
 * Resolves the deepest containing Git repository root for `normalizedTarget`,
 * combining registered repositories with a filesystem `.git` walk so nested
 * submodules or linked worktrees win over an outer parent repository.
 */
export async function resolveRepoRootForTarget(
  normalizedTarget: string,
  targetIsDirectory: boolean,
  knownRepos: readonly string[],
  fsApi: Pick<AddToGitignoreFs, "exists">
): Promise<string | null> {
  const knownRepo = findDeepestKnownRepo(knownRepos, normalizedTarget);
  const dotGitRepo = await findRepoRootByDotGit(normalizedTarget, targetIsDirectory, fsApi);
  if (knownRepo === null) return dotGitRepo;
  if (dotGitRepo === null) return knownRepo;
  return dotGitRepo.length > knownRepo.length ? dotGitRepo : knownRepo;
}

/** Validates that a target lies strictly inside `repoRoot` and is not root, `.git`, or root `.gitignore`. */
export function classifyRepoTarget(
  repoRoot: string,
  normalizedTarget: string
): RepoTargetClassification {
  const normalizedRoot = normalizeTargetPath(repoRoot);
  const rootCmp = normalizeDriveLetterForCompare(normalizedRoot);
  const targetCmp = normalizeDriveLetterForCompare(normalizedTarget);
  if (targetCmp === rootCmp) return { kind: "unignorable" };

  const prefix = rootCmp.endsWith("/") ? rootCmp : `${rootCmp}/`;
  if (!targetCmp.startsWith(prefix)) return { kind: "outsideRepo" };

  const relativePath = normalizedTarget.slice(prefix.length);
  if (
    relativePath === "" ||
    relativePath === ".git" ||
    relativePath.startsWith(".git/") ||
    relativePath === ".gitignore"
  ) {
    return { kind: "unignorable" };
  }
  if (
    relativePath === ".." ||
    relativePath.startsWith("../") ||
    relativePath.includes("/../") ||
    relativePath.endsWith("/..")
  ) {
    return { kind: "outsideRepo" };
  }
  return { kind: "valid", relativePath };
}

/** A space escaped the way `gitignore(5)` requires for trailing spaces. */
const ESCAPED_SPACE = String.raw`\ `;

function escapeTrailingSpaces(value: string): string {
  let end = value.length;
  while (end > 0 && value[end - 1] === " ") end--;
  if (end === value.length) return value;
  return `${value.slice(0, end)}${value.slice(end).replaceAll(" ", ESCAPED_SPACE)}`;
}

/**
 * Formats a repo-relative POSIX path as a root-anchored `.gitignore` pattern:
 * - leading `/` anchors to the repository root (so leading `#` or `!` in names are never column 0)
 * - trailing `/` marks directories
 * - escapes glob metacharacters (`*`, `?`, `[`, `]`) and trailing spaces per `gitignore(5)`
 */
export function formatGitignorePattern(relativePath: string, isDirectory: boolean): string {
  const escaped = relativePath.replace(/[*?[\]]/g, String.raw`\$&`);
  if (isDirectory) return `/${escaped}/`;
  return `/${escapeTrailingSpaces(escaped)}`;
}

function trimGitignoreLine(line: string): string {
  const startTrimmed = line.trimStart();
  let end = startTrimmed.length;
  while (end > 0 && (startTrimmed[end - 1] === " " || startTrimmed[end - 1] === "\t")) {
    let backslashes = 0;
    while (end - 1 - backslashes > 0 && startTrimmed[end - 2 - backslashes] === "\\") {
      backslashes++;
    }
    if (backslashes % 2 === 1) break;
    end--;
  }
  return startTrimmed.slice(0, end);
}

function negationTargetForms(negatedPattern: string): string[] {
  const withoutLeading = negatedPattern.startsWith("/") ? negatedPattern.slice(1) : negatedPattern;
  const stem = withoutLeading.endsWith("/") ? withoutLeading.slice(0, -1) : withoutLeading;
  if (stem === "") return [];
  return [`/${stem}`, stem, `/${stem}/`, `${stem}/`];
}

function collectActivePatterns(existingContent: string): Set<string> {
  const active = new Set<string>();
  for (const rawLine of existingContent.split(/\r?\n/)) {
    const entry = trimGitignoreLine(rawLine);
    if (entry === "" || entry.startsWith("#")) continue;
    if (entry.startsWith("!")) {
      for (const form of negationTargetForms(entry.slice(1))) active.delete(form);
      continue;
    }
    active.add(entry);
  }
  return active;
}

function equivalentPatternsForCandidate(candidate: GitignoreCandidate): string[] {
  const withoutLeading = candidate.pattern.slice(1);
  if (!candidate.isDirectory) {
    return [candidate.pattern, withoutLeading];
  }
  const stem = withoutLeading.slice(0, -1);
  return [`/${stem}/`, `${stem}/`, `/${stem}`, stem];
}

/**
 * Merges candidate patterns into existing `.gitignore` text while preserving existing
 * lines and EOL convention (`\r\n` vs `\n`), ensuring newline separation, and skipping
 * duplicates (including equivalent anchored/unanchored and directory trailing-slash forms).
 */
export function mergeGitignoreContent(
  existingContent: string | null,
  candidates: readonly GitignoreCandidate[]
): { nextContent: string; addedPatterns: string[]; skippedDuplicates: number } {
  const active =
    existingContent === null ? new Set<string>() : collectActivePatterns(existingContent);
  const addedPatterns: string[] = [];
  let skippedDuplicates = 0;

  for (const candidate of candidates) {
    const equivalents = equivalentPatternsForCandidate(candidate);
    if (equivalents.some((entry) => active.has(entry))) {
      skippedDuplicates++;
      continue;
    }
    addedPatterns.push(candidate.pattern);
    active.add(candidate.pattern);
  }

  if (addedPatterns.length === 0) {
    return { nextContent: existingContent ?? "", addedPatterns, skippedDuplicates };
  }

  const eol = existingContent?.includes("\r\n") ? "\r\n" : "\n";
  const block = `${addedPatterns.join(eol)}${eol}`;
  if (existingContent === null || existingContent === "") {
    return { nextContent: block, addedPatterns, skippedDuplicates };
  }

  const separator = existingContent.endsWith("\n") || existingContent.endsWith("\r") ? "" : eol;
  return {
    nextContent: `${existingContent}${separator}${block}`,
    addedPatterns,
    skippedDuplicates
  };
}

/** Default Node.js filesystem adapter for `.gitignore` updates. */
export function createNodeAddToGitignoreFs(): AddToGitignoreFs {
  return {
    exists: async (filePath) => {
      try {
        await fs.lstat(filePath);
        return true;
      } catch {
        return false;
      }
    },
    isDirectory: async (filePath) => {
      try {
        return (await fs.lstat(filePath)).isDirectory();
      } catch {
        return false;
      }
    },
    readFile: async (filePath) => {
      try {
        return await fs.readFile(filePath, "utf8");
      } catch (error: unknown) {
        if ((error as NodeJS.ErrnoException).code === "ENOENT") return null;
        throw error;
      }
    },
    writeFile: async (filePath, content) => {
      await fs.writeFile(filePath, content, "utf8");
    }
  };
}

async function groupTargetsByRepo(
  filePaths: readonly string[],
  knownRepos: readonly string[],
  fsApi: AddToGitignoreFs
): Promise<{
  grouped: Map<string, GitignoreCandidate[]>;
  skippedOutsideRepoCount: number;
  skippedUnignorableCount: number;
}> {
  const grouped = new Map<string, GitignoreCandidate[]>();
  let skippedOutsideRepoCount = 0;
  let skippedUnignorableCount = 0;

  // The per-target filesystem reads are independent, so they run together;
  // the fold below stays sequential and in input order, which keeps the
  // grouped order and the skip counts exactly as a serial walk produced.
  const resolved = await Promise.all(
    filePaths.map(async (targetPath) => {
      const dir = await fsApi.isDirectory(targetPath);
      const repoRoot = await resolveRepoRootForTarget(targetPath, dir, knownRepos, fsApi);
      return { targetPath, dir, repoRoot };
    })
  );

  for (const { targetPath, dir, repoRoot } of resolved) {
    if (repoRoot === null) {
      skippedOutsideRepoCount++;
      continue;
    }

    const classified = classifyRepoTarget(repoRoot, targetPath);
    if (classified.kind === "outsideRepo") {
      skippedOutsideRepoCount++;
      continue;
    }
    if (classified.kind === "unignorable") {
      skippedUnignorableCount++;
      continue;
    }

    const list = grouped.get(repoRoot) ?? [];
    list.push({
      pattern: formatGitignorePattern(classified.relativePath, dir),
      isDirectory: dir
    });
    grouped.set(repoRoot, list);
  }

  return { grouped, skippedOutsideRepoCount, skippedUnignorableCount };
}

/** Runs the Explorer / Command Palette "Add to .gitignore" action. */
export async function addToGitignore(
  deps: AddToGitignoreDeps,
  resource?: unknown,
  selectedResources?: unknown
): Promise<AddToGitignoreResult> {
  const result: AddToGitignoreResult = {
    added: [],
    alreadyIgnoredCount: 0,
    skippedOutsideRepoCount: 0,
    skippedUnignorableCount: 0,
    failedRepos: []
  };

  const candidates = extractTargetUris(resource, selectedResources, deps.getActiveTextEditorUri());
  if (candidates.length === 0) {
    await deps.showWarningMessage(deps.translate("command.addToGitignore.noTarget"));
    return result;
  }

  const filePaths = filterFileSchemePaths(candidates);
  if (filePaths.length === 0) {
    result.skippedOutsideRepoCount = candidates.length;
    await deps.showWarningMessage(deps.translate("command.addToGitignore.noRepo"));
    return result;
  }

  const fsApi = deps.fs ?? createNodeAddToGitignoreFs();
  const { grouped, skippedOutsideRepoCount, skippedUnignorableCount } = await groupTargetsByRepo(
    filePaths,
    deps.getKnownRepos(),
    fsApi
  );
  result.skippedOutsideRepoCount = skippedOutsideRepoCount + (candidates.length - filePaths.length);
  result.skippedUnignorableCount = skippedUnignorableCount;

  if (grouped.size === 0) {
    const key =
      skippedUnignorableCount > 0
        ? "command.addToGitignore.cannotIgnore"
        : "command.addToGitignore.noRepo";
    await deps.showWarningMessage(deps.translate(key));
    return result;
  }

  // Each repository's read-merge-write is independent of the others, so the
  // updates run together; their outcomes are folded into `result` afterwards,
  // in grouped order, exactly as the serial walk accumulated them.
  const outcomes = await Promise.all(
    Array.from(grouped, async ([repo, repoCandidates]) => {
      const gitignorePath = joinPosixPath(repo, ".gitignore");
      let skippedDuplicates = 0;
      try {
        const existing = await fsApi.readFile(gitignorePath);
        const merged = mergeGitignoreContent(existing, repoCandidates);
        skippedDuplicates = merged.skippedDuplicates;
        if (merged.addedPatterns.length > 0) {
          await fsApi.writeFile(gitignorePath, merged.nextContent);
        }
        return { repo, addedPatterns: merged.addedPatterns, skippedDuplicates, failed: false };
      } catch (error: unknown) {
        const message = error instanceof Error ? error.message : String(error);
        deps.logError(`[addToGitignore] Failed to update ${gitignorePath}: ${message}`);
        await deps.showErrorMessage(deps.translate("command.addToGitignore.failed", message));
        return { repo, addedPatterns: [] as string[], skippedDuplicates, failed: true };
      }
    })
  );
  for (const outcome of outcomes) {
    result.alreadyIgnoredCount += outcome.skippedDuplicates;
    if (outcome.failed) {
      result.failedRepos.push(outcome.repo);
    } else if (outcome.addedPatterns.length > 0) {
      result.added.push({ repo: outcome.repo, patterns: outcome.addedPatterns });
    }
  }

  if (
    result.added.length === 0 &&
    result.failedRepos.length === 0 &&
    result.alreadyIgnoredCount > 0
  ) {
    await deps.showInformationMessage(deps.translate("command.addToGitignore.alreadyIgnored"));
  }

  return result;
}
