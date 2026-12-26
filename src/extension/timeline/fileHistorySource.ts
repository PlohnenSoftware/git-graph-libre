// SPDX-License-Identifier: AGPL-3.0-or-later

import * as path from "node:path";
import type { SimpleGit } from "simple-git";

import { createSimpleGit } from "@/backend/gitClient";
import {
  DEFAULT_FILE_HISTORY_FOLLOW,
  FileHistoryFormatError,
  MAX_FILE_HISTORY_LIMIT,
  normalizeFileHistoryPath
} from "@/backend/queries/fileHistory";
import type { DateType, GitFileHistoryEntry, GitLogEntry, GitQueryError } from "@/backend/types";
import { canonicalizePath } from "@/backend/utils/git";
import { type GitCommandRecorder, runGitRaw } from "@/backend/utils/gitRunner";
import { toGitQueryError } from "@/backend/utils/queryError";

const WINDOWS_DRIVE_LETTER = /^[a-zA-Z]:/;
const OBJECT_NAME = /^[0-9a-f]{40}(?:[0-9a-f]{24})?$/;
const NAME_STATUS_TOKEN = /^[A-Z]\d{0,3}$/;
const NUL = "\0";
const UNIT_SEPARATOR = "\u001f";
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

/** One Timeline history commit, carrying the path the file had in that commit. */
export type TimelineHistoryEntry = GitFileHistoryEntry & {
  /**
   * Repository-relative path the file had in this commit, or `null` when this
   * commit deleted the file. `undefined` only from injected readers that do
   * not track renames, which fall back to the file's current path.
   */
  historicalPath?: string | null;
};

export type TimelineFileHistoryResult = {
  commits: TimelineHistoryEntry[];
  hasMore: boolean;
  /** Current repository-relative path that was read, or `null` on a validation error. */
  filePath: string | null;
  error: GitQueryError | null;
};

export type TimelineHistoryReader = (
  request: TimelineHistoryRequest
) => Promise<TimelineFileHistoryResult>;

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

function failure(error: GitQueryError, filePath: string | null = null): TimelineFileHistoryResult {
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

type NameStatusEntry = { status: string; oldPath: string; newPath: string | null };

function parseTimelineHistoryHeader(token: string): GitLogEntry {
  const fields = token.replace(/^[\r\n]+/, "").split(UNIT_SEPARATOR);
  if (fields.length < 6) {
    throw new FileHistoryFormatError("Timeline history record has too few fields.");
  }
  const [hash, parentField, author, email, dateText, ...subjectParts] = fields;
  if (hash === undefined || !OBJECT_NAME.test(hash)) {
    throw new FileHistoryFormatError("Timeline history record has an unexpected commit hash.");
  }
  const date = Number(dateText);
  if (!Number.isSafeInteger(date)) {
    throw new FileHistoryFormatError("Timeline history record has an invalid commit timestamp.");
  }
  return {
    hash,
    parentHashes: parentField === undefined || parentField === "" ? [] : parentField.split(" "),
    author: author ?? "",
    email: email ?? "",
    date,
    message: subjectParts.join(UNIT_SEPARATOR)
  };
}

function normalizeHistoricalPath(token: string): string {
  const normalized = normalizeFileHistoryPath(token);
  if ("problem" in normalized) {
    throw new FileHistoryFormatError("Timeline history record has an unexpected file path.");
  }
  return normalized.path;
}

function nameStatusOf(token: string): string | null {
  const status = token.replace(/^[\r\n]+/, "");
  return NAME_STATUS_TOKEN.test(status) ? status : null;
}

function chooseNameStatus(names: NameStatusEntry[], trackedPath: string): NameStatusEntry | null {
  if (names.length === 0) return null;
  return (
    names.find((name) => name.newPath === trackedPath) ??
    names.find((name) => name.oldPath === trackedPath) ??
    names[0] ??
    null
  );
}

/** Reads the path token at `index`, or fails with `problem` when the output ends before it. */
function pathTokenAt(tokens: readonly string[], index: number, problem: string): string {
  const token = tokens[index];
  if (token === undefined) throw new FileHistoryFormatError(problem);
  return normalizeHistoricalPath(token);
}

/**
 * Reads one commit's changed names from `start` on. A rename or copy has two
 * path tokens after its status, every other change has one. `next` is the
 * first token that is not part of them: the next commit's header, or the end.
 */
function readNameStatuses(
  tokens: readonly string[],
  start: number
): { names: NameStatusEntry[]; next: number } {
  const names: NameStatusEntry[] = [];
  let next = start;
  while (next < tokens.length) {
    const status = nameStatusOf(tokens[next] ?? "");
    if (status === null) break;
    if (status.startsWith("R") || status.startsWith("C")) {
      const problem = "Timeline history rename is missing a file path.";
      const oldPath = pathTokenAt(tokens, next + 1, problem);
      names.push({ status, oldPath, newPath: pathTokenAt(tokens, next + 2, problem) });
      next += 3;
    } else {
      const problem = "Timeline history entry is missing a file path.";
      const filePath = pathTokenAt(tokens, next + 1, problem);
      names.push({ status, oldPath: filePath, newPath: status.startsWith("D") ? null : filePath });
      next += 2;
    }
  }
  return { names, next };
}

/**
 * Parses `git log -z --follow --name-status --format=<fields>` output.
 *
 * Each commit is one header token, then for each changed name a status token
 * (`M`, `A`, `D`, `R100`, ...) and its path token(s); a rename carries the old
 * path first and the new path second. Walking newest-first, an entry's own
 * new side is the path the file had in that commit, and its old side becomes
 * the tracked path for older entries. A commit with no name at all (a merge
 * Git lists without a diff) therefore takes the next newer commit's old side,
 * which is exactly the tracked path when such a commit is reached. A
 * deletion yields `historicalPath: null`.
 */
export function parseTimelineHistoryRecords(
  stdout: string,
  currentFilePath: string
): TimelineHistoryEntry[] {
  if (stdout === "") return [];
  const tokens = stdout.split(NUL);
  if (tokens.at(-1) === "") tokens.pop();

  const entries: TimelineHistoryEntry[] = [];
  let trackedPath = currentFilePath;
  let index = 0;
  while (index < tokens.length) {
    const headerToken = tokens[index] ?? "";
    index += 1;
    if (headerToken.replace(/[\r\n]+/g, "") === "") continue;
    const header = parseTimelineHistoryHeader(headerToken);

    const { names, next } = readNameStatuses(tokens, index);
    index = next;

    const chosen = chooseNameStatus(names, trackedPath);
    let historicalPath: string | null;
    if (chosen === null) {
      historicalPath = trackedPath;
    } else {
      historicalPath = chosen.newPath;
      trackedPath = chosen.oldPath;
    }
    entries.push({ ...header, loadCount: null, historicalPath });
  }
  return entries;
}

function validateHistoryRequest(
  request: TimelineHistoryRequest
): { filePath: string; limit: number } | TimelineFileHistoryResult {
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
 * dropping every pre-rename commit on later pages. All pages use this one
 * `--follow --name-status -z` reader up to `MAX_TIMELINE_DEPTH`, so every
 * entry carries the path the file had in its own commit and a comparison
 * against a pre-rename entry reads that commit's path, not today's.
 */
export async function readTimelineFileHistory(
  request: TimelineHistoryRequest,
  deps: TimelineFileHistorySourceDeps
): Promise<TimelineFileHistoryResult> {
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

  try {
    const args = [
      "log",
      "-z",
      "--no-show-signature",
      "--date-order",
      "--all",
      ...(DEFAULT_FILE_HISTORY_FOLLOW ? ["--follow"] : []),
      "--name-status",
      `--max-count=${end + 1}`,
      `--format=${logFormat(request.dateType)}`,
      "--end-of-options",
      "--",
      filePath
    ];
    const stdout = await runGitRaw(git, {
      label: "timeline.fileHistory.log",
      kind: "query",
      args,
      repo: request.repo,
      record: deps.record
    });
    const parsed = parseTimelineHistoryRecords(stdout, filePath);
    return {
      commits: parsed.slice(request.skip, end),
      hasMore: parsed.length > end && end < MAX_TIMELINE_DEPTH,
      filePath,
      error: null
    };
  } catch (error: unknown) {
    if (error instanceof FileHistoryFormatError) {
      return failure(queryError(error.message), filePath);
    }
    return failure(toGitQueryError(error, "Unable to read file history"), filePath);
  }
}
