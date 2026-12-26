// SPDX-License-Identifier: AGPL-3.0-or-later

import * as path from "node:path";
import type { SimpleGit } from "simple-git";

import { createSimpleGit } from "@/backend/gitClient";
import {
  DEFAULT_FILE_HISTORY_FOLLOW,
  FileHistoryFormatError,
  loadFileHistory,
  MAX_FILE_HISTORY_LIMIT,
  normalizeFileHistoryPath,
  parseFileHistoryRecords
} from "@/backend/queries/fileHistory";
import type {
  DateType,
  GitFileHistoryEntry,
  GitFileHistoryResult,
  GitQueryError
} from "@/backend/types";
import { canonicalizePath } from "@/backend/utils/git";
import { type GitCommandRecorder, runGitRaw } from "@/backend/utils/gitRunner";
import { toGitQueryError } from "@/backend/utils/queryError";

const WINDOWS_DRIVE_LETTER = /^[a-zA-Z]:/;
/** Upper bound on total history depth paged for one file so runaway cursors stay bounded. */
export const MAX_TIMELINE_DEPTH = 5000;

/** Repository root and repository-relative file path resolved by Git. */
export type ResolvedTimelineFile = {
  repo: string;
  filePath: string;
};

export type ResolveTimelineFileDeps = {
  gitPath: string;
  knownRepos: Record<string, unknown>;
  record?: GitCommandRecorder;
  signal?: AbortSignal;
  createGit?: (directory: string, binary: string, signal?: AbortSignal) => SimpleGit;
};

/** Parameters for one paginated page of per-file commit history. */
export type TimelineHistoryRequest = {
  repo: string;
  filePath: string;
  /** Non-negative count of newest commits to skip (0 for the first page). */
  skip: number;
  /** Maximum commits to return in this page (clamped to `MAX_FILE_HISTORY_LIMIT`). */
  limit: number;
  dateType: DateType;
  /** Optional abort signal that terminates the underlying Git process on cancellation. */
  signal?: AbortSignal;
};

export type TimelineHistoryReader = (
  request: TimelineHistoryRequest
) => Promise<GitFileHistoryResult>;

export type TimelineFileHistorySourceDeps = {
  /** Resolved git executable, read live (`config.gitPath`). */
  gitPath: () => string;
  /** Optional recorder for diagnostics logs. */
  record?: GitCommandRecorder;
  /** Injectable `SimpleGit` factory; defaults to a repo-scoped client. */
  createGit?: (repo: string, binary: string, signal?: AbortSignal) => SimpleGit;
};

function queryError(message: string): GitQueryError {
  return { message, stderr: null, exitCode: null, task: null };
}

function failure(error: GitQueryError, filePath: string | null = null): GitFileHistoryResult {
  return { commits: [], hasMore: false, filePath, error };
}

function logFormat(dateType: DateType): string {
  const dateField = dateType === "Author Date" ? "%at" : "%ct";
  return ["%H", "%P", "%an", "%ae", dateField, "%s"].join("%x1f");
}

function trimTrailingSeparators(value: string): string {
  let end = value.length;
  while (end > 1 && value.charAt(end - 1) === "/") {
    end -= 1;
  }
  return value.slice(0, end);
}

/**
 * Normalizes a filesystem path for prefix and equality checks: forward slashes,
 * no trailing slash (except `/`), and a lowercase Windows drive letter so
 * VS Code's `Uri.fsPath` (`c:/...`) matches Git's `C:/...`.
 */
export function normalizeComparablePath(value: string): string {
  const trimmed = trimTrailingSeparators(value.replaceAll("\\", "/"));
  return WINDOWS_DRIVE_LETTER.test(trimmed)
    ? trimmed.charAt(0).toLowerCase() + trimmed.slice(1)
    : trimmed;
}

function defaultResolveGit(directory: string, binary: string, signal?: AbortSignal): SimpleGit {
  return createSimpleGit({
    baseDir: directory,
    binary,
    maxConcurrentProcesses: 1,
    trimmed: false,
    ...(signal !== undefined ? { abort: signal } : {})
  });
}

function parseRevParseFileTarget(
  stdout: string,
  fileName: string
): { root: string; filePath: string } | null {
  const lines = stdout.split(/\r?\n/);
  const rawRoot = (lines[0] ?? "").trim();
  if (rawRoot === "") return null;
  const rawPrefix = (lines[1] ?? "").replaceAll("\\", "/");
  let start = 0;
  while (start < rawPrefix.length && rawPrefix.charAt(start) === "/") {
    start += 1;
  }
  const cleanPrefix = rawPrefix.slice(start);
  const prefix = cleanPrefix === "" || cleanPrefix.endsWith("/") ? cleanPrefix : `${cleanPrefix}/`;
  const normalized = normalizeFileHistoryPath(`${prefix}${fileName}`);
  if ("problem" in normalized) return null;
  return { root: trimTrailingSeparators(rawRoot.replaceAll("\\", "/")), filePath: normalized.path };
}

/**
 * Keeps the extension's own spelling of a known repository root when Git's
 * `--show-toplevel` points to the same folder (differing only by drive-letter
 * case, separators, symlink, or mapped drive), so change notifications and
 * graph reveals match the known repository entry.
 */
async function matchKnownRepoSpelling(
  gitRoot: string,
  knownRepos: Record<string, unknown>
): Promise<string> {
  const candidates = Object.keys(knownRepos);
  if (candidates.length === 0) return gitRoot;
  const targetComparable = normalizeComparablePath(gitRoot);
  for (const candidate of candidates) {
    if (normalizeComparablePath(candidate) === targetComparable) return candidate;
  }
  const canonicalRoot = await canonicalizePath(gitRoot);
  for (const candidate of candidates) {
    if ((await canonicalizePath(candidate)) === canonicalRoot) return candidate;
  }
  return gitRoot;
}

/**
 * Asks Git in the file's own folder for the repository root and relative prefix
 * in a single `git rev-parse --show-toplevel --show-prefix` call. Path prefix
 * matching against known repositories cannot distinguish an unknown nested
 * repository, symlink, or mapped drive; Git always answers for the innermost
 * repository containing the file.
 */
export async function resolveTimelineFileTarget(
  fileFsPath: string,
  deps: ResolveTimelineFileDeps
): Promise<ResolvedTimelineFile | null> {
  if (deps.signal?.aborted) return null;
  const fileName = path.basename(fileFsPath);
  if (fileName === "" || fileName === "." || fileName === "..") return null;
  const directory = path.dirname(fileFsPath);
  try {
    const git = (deps.createGit ?? defaultResolveGit)(directory, deps.gitPath, deps.signal);
    const stdout = await runGitRaw(git, {
      label: "timeline.resolveFileTarget",
      kind: "query",
      repo: directory,
      args: ["rev-parse", "--show-toplevel", "--show-prefix"],
      record: deps.record
    });
    const parsed = parseRevParseFileTarget(stdout, fileName);
    if (parsed === null) return null;
    const repo = await matchKnownRepoSpelling(parsed.root, deps.knownRepos);
    return { repo, filePath: parsed.filePath };
  } catch {
    return null;
  }
}

function defaultCreateGit(repo: string, binary: string, signal?: AbortSignal): SimpleGit {
  return createSimpleGit({
    baseDir: repo,
    binary,
    maxConcurrentProcesses: 2,
    trimmed: false,
    ...(signal !== undefined ? { abort: signal } : {})
  });
}

async function readDeepHistoryPage(
  git: SimpleGit,
  repo: string,
  filePath: string,
  skip: number,
  end: number,
  dateType: DateType,
  record?: GitCommandRecorder
): Promise<GitFileHistoryResult> {
  try {
    const args = [
      "log",
      "-z",
      "--no-show-signature",
      "--date-order",
      "--all",
      ...(DEFAULT_FILE_HISTORY_FOLLOW ? ["--follow"] : []),
      `--max-count=${end + 1}`,
      `--format=${logFormat(dateType)}`,
      "--end-of-options",
      "--",
      filePath
    ];
    const stdout = await runGitRaw(git, {
      label: "timeline.fileHistory.log",
      kind: "query",
      args,
      repo,
      record
    });
    const parsed = parseFileHistoryRecords(stdout);
    const hasMore = parsed.length > end && end < MAX_TIMELINE_DEPTH;
    const commits: GitFileHistoryEntry[] = parsed.slice(skip, end).map((entry) => ({
      ...entry,
      loadCount: null
    }));
    return { commits, hasMore, filePath, error: null };
  } catch (error: unknown) {
    if (error instanceof FileHistoryFormatError) {
      return failure(queryError(error.message), filePath);
    }
    return failure(toGitQueryError(error, "Unable to read file history"), filePath);
  }
}

function validateHistoryRequest(
  request: TimelineHistoryRequest
): { filePath: string; limit: number } | GitFileHistoryResult {
  const normalized = normalizeFileHistoryPath(request.filePath);
  if ("problem" in normalized) return failure(queryError(normalized.problem));
  if (!Number.isInteger(request.skip) || request.skip < 0) {
    return failure(queryError("The skip offset must be a whole number of 0 or more."));
  }
  if (!Number.isInteger(request.limit) || request.limit < 1) {
    return failure(queryError("The limit must be a whole number of 1 or more."));
  }
  return { filePath: normalized.path, limit: Math.min(request.limit, MAX_FILE_HISTORY_LIMIT) };
}

/**
 * Reads one page of per-file history for the Timeline provider.
 *
 * Uses `--max-count=<skip + limit + 1>` and slices `[skip, skip + limit)`
 * instead of `git log --skip`: in Git, `--skip` suppresses `--follow` rename
 * detection when the rename commit itself falls inside the skipped prefix,
 * dropping every pre-rename commit on later pages. Pages within F3-07's
 * `MAX_FILE_HISTORY_LIMIT` delegate directly to `loadFileHistory`; deeper
 * pages reuse F3-07's validation and record parser up to `MAX_TIMELINE_DEPTH`.
 */
export async function readTimelineFileHistory(
  request: TimelineHistoryRequest,
  deps: TimelineFileHistorySourceDeps
): Promise<GitFileHistoryResult> {
  const validated = validateHistoryRequest(request);
  if ("error" in validated) return validated;
  const { filePath, limit } = validated;

  if (request.skip >= MAX_TIMELINE_DEPTH) {
    return { commits: [], hasMore: false, filePath, error: null };
  }
  const end = Math.min(request.skip + limit, MAX_TIMELINE_DEPTH);

  let git: SimpleGit;
  try {
    git = (deps.createGit ?? defaultCreateGit)(request.repo, deps.gitPath(), request.signal);
  } catch (error: unknown) {
    return failure(toGitQueryError(error, "Unable to read file history"), filePath);
  }

  if (end > MAX_FILE_HISTORY_LIMIT) {
    return readDeepHistoryPage(
      git,
      request.repo,
      filePath,
      request.skip,
      end,
      request.dateType,
      deps.record
    );
  }

  const loaded = await loadFileHistory(
    git,
    request.repo,
    {
      filePath,
      limit: end,
      follow: DEFAULT_FILE_HISTORY_FOLLOW,
      dateType: request.dateType,
      includeLoadCount: false
    },
    deps.record
  );
  if (loaded.error !== null) return loaded;
  return {
    commits: loaded.commits.slice(request.skip, end),
    hasMore: loaded.hasMore && end < MAX_TIMELINE_DEPTH,
    filePath: loaded.filePath,
    error: null
  };
}
