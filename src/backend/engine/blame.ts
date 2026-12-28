// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * Plain revision blame through the engine or the CLI (Blame tab, slice F4-09).
 *
 * The CLI query (`loadBlame`) spawns `rev-parse`, `ls-tree`, `cat-file` and
 * `git blame --porcelain`; the engine blames the file in process through
 * `ggl-blame` with persistent line interning and commit-graph changed-path
 * Bloom filter acceleration. The addon export is optional: a binary built
 * before it loads without `loadBlame` and falls back to the CLI query, so
 * the engine version is not bumped.
 *
 * Working-tree blame (`rev === null`), unsaved buffers (`contents`), and
 * `-w` / `-M` / `-C` / ignore-revs options route directly to the CLI. The
 * engine also declines (`Unsupported`) whenever Git's answer could differ
 * (shallow clones, replace refs, `blame.ignoreRevsFile` / `blame.showRoot`,
 * non-blob targets, non-UTF-8 content or paths, unverified commit encodings,
 * textconv filters, `diff.indentHeuristic=false`, or unresolvable revisions),
 * handing those cleanly back to the CLI.
 */

import { existsSync } from "node:fs";
import * as path from "node:path";
import type { SimpleGit } from "simple-git";
import { loadBlame, ROOT_IGNORE_REVS_FILE } from "@/backend/queries/blame";
import type {
  GitBlameCommit,
  GitBlameHunk,
  GitBlameLine,
  GitBlameRequest,
  GitBlameResult,
  GitBlameState
} from "@/backend/types";
import type { GitCommandRecorder } from "@/backend/utils/gitRunner";
import { logBackendRoute } from "@/backend/utils/operationLog";
import { hasControlCharacter } from "@/backend/utils/string";
import type { EngineBackend } from "@/types";
import { type EngineAddon, loadEngineAddon } from "./addon";
import { isEngineFallbackError } from "./index";

/** The slice of the engine addon the blame read needs. */
export type BlameAddon = Pick<EngineAddon, "loadBlame">;

export type BlameDeps = {
  /** Read live on every call, so flipping the backend needs no reload. */
  backend?: () => EngineBackend;
  addonProvider?: () => BlameAddon | null;
  /** Whether Git confirmed it accepts the repository; see `RepoSearch.isVerified`. */
  isVerified?: (repo: string) => boolean;
};

const OPERATION = "loadBlame";

/**
 * Blames one file: the engine when it may serve plain revision blame, the
 * CLI query (`loadBlame`) otherwise. The result is the CLI query's
 * `GitBlameResult` either way, errors included.
 */
export async function readBlame(
  git: SimpleGit,
  repo: string,
  request: GitBlameRequest,
  deps: BlameDeps = {},
  record?: GitCommandRecorder
): Promise<GitBlameResult> {
  const fromEngine = await readFromEngine(repo, request, deps);
  if (fromEngine !== null) return fromEngine;
  return loadBlame(git, repo, request, record);
}

/**
 * The blame result from the engine, or null when the CLI must serve it.
 */
async function readFromEngine(
  repo: string,
  request: GitBlameRequest,
  deps: BlameDeps
): Promise<GitBlameResult | null> {
  const viaCli = (reason: string) => {
    logBackendRoute(OPERATION, `backend=cli reason=${reason}`);
    return null;
  };
  const declineReason = requestDeclineReason(repo, request);
  if (declineReason !== null) return viaCli(declineReason);
  const backend = deps.backend ?? (() => "git-cli");
  if (backend() !== "auto") return viaCli("setting");
  const isVerified = deps.isVerified ?? (() => false);
  if (!isVerified(repo)) return viaCli("unverified");
  const normalized = normalizeEngineRequest(request);
  if (normalized === null) return viaCli("invalidRequest");
  const addon = (deps.addonProvider ?? (() => loadEngineAddon()))();
  if (addon === null) return viaCli("engineUnavailable");
  if (typeof addon.loadBlame !== "function") return viaCli("noLoadBlame");
  let payload: string;
  try {
    payload = await addon.loadBlame(repo, normalized.filePath, normalized.rev);
  } catch (error: unknown) {
    return viaCli(isEngineFallbackError(error) ? "declined" : "engineThrew");
  }
  const result = parseEngineBlameResult(payload);
  if (result === null) return viaCli("malformedPayload");
  logBackendRoute(OPERATION, "backend=engine");
  return result;
}

function requestDeclineReason(repo: string, request: GitBlameRequest): string | null {
  if (request.contents !== undefined) return "contents";
  if (request.rev === null || request.rev === undefined) return "workingTree";
  if (request.ignoreWhitespace === true) return "ignoreWhitespace";
  if (request.detectMoves === true) return "detectMoves";
  if (request.detectCopies === true) return "detectCopies";
  if (typeof request.ignoreRevsFile === "string") return "ignoreRevsFile";
  if ((request.ignoreRevs?.length ?? 0) > 0) return "ignoreRevs";
  // Git 2.98 applies the repository's own list by default, and the engine does not.
  if (
    request.skipRootIgnoreRevsFile !== true &&
    existsSync(path.join(repo, ROOT_IGNORE_REVS_FILE))
  ) {
    return "rootIgnoreRevsFile";
  }
  return null;
}

type NormalizedBlameRequest = { filePath: string; rev: string };

/**
 * Mirrors `loadBlame`'s path and revision validation so malformed inputs
 * stay on the CLI and keep its exact user-facing error wording.
 */
function normalizeEngineRequest(request: GitBlameRequest): NormalizedBlameRequest | null {
  const rev = request.rev;
  if (typeof rev !== "string" || rev === "" || rev.startsWith("-") || hasControlCharacter(rev)) {
    return null;
  }
  const rawPath = request.filePath;
  if (
    rawPath === "" ||
    rawPath.includes("\0") ||
    rawPath.startsWith("/") ||
    /^[A-Za-z]:[\\/]/.test(rawPath)
  ) {
    return null;
  }
  const segments: string[] = [];
  for (const segment of rawPath.split("/")) {
    if (segment === "" || segment === ".") continue;
    if (segment === "..") {
      if (segments.length === 0) return null;
      segments.pop();
    } else {
      segments.push(segment);
    }
  }
  if (segments.length === 0) return null;
  return { filePath: segments.join("/"), rev };
}

const objectName = /^[0-9a-f]{40}(?:[0-9a-f]{24})?$/;
const blameStates: ReadonlySet<unknown> = new Set([
  "lines",
  "empty",
  "binary",
  "tooLarge",
  "untracked",
  "unborn"
]);

function isBlameState(value: unknown): value is GitBlameState {
  return blameStates.has(value);
}

function isSafeIntegerAtLeast(value: unknown, minimum: number): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= minimum;
}

/** A 1-based line number or a non-empty line count. */
function isPositiveInteger(value: unknown): value is number {
  return isSafeIntegerAtLeast(value, 1);
}

/** The resolved commit is a full object name, or null when nothing was blamed. */
function isResolvedRev(value: unknown): value is string | null {
  return value === null || (typeof value === "string" && objectName.test(value));
}

function toPrevious(value: unknown): { hash: string; path: string } | null | undefined {
  if (value === null) return null;
  if (typeof value !== "object") return undefined;
  const { hash, path } = value as Record<string, unknown>;
  if (typeof hash !== "string" || !objectName.test(hash)) return undefined;
  if (typeof path !== "string" || path === "") return undefined;
  return { hash, path };
}

function toCommit(expectedHash: string, value: unknown): GitBlameCommit | null {
  if (typeof value !== "object" || value === null) return null;
  const record = value as Record<string, unknown>;
  if (record.hash !== expectedHash || !objectName.test(expectedHash)) return null;
  if (
    typeof record.author !== "string" ||
    typeof record.authorMail !== "string" ||
    !isSafeIntegerAtLeast(record.authorTime, Number.MIN_SAFE_INTEGER) ||
    typeof record.authorTz !== "string" ||
    typeof record.committer !== "string" ||
    typeof record.committerMail !== "string" ||
    !isSafeIntegerAtLeast(record.committerTime, Number.MIN_SAFE_INTEGER) ||
    typeof record.committerTz !== "string" ||
    typeof record.summary !== "string" ||
    typeof record.boundary !== "boolean" ||
    typeof record.uncommitted !== "boolean" ||
    typeof record.filename !== "string" ||
    record.filename === ""
  ) {
    return null;
  }
  const previous = toPrevious(record.previous);
  if (previous === undefined) return null;
  return {
    hash: expectedHash,
    author: record.author,
    authorMail: record.authorMail,
    authorTime: record.authorTime,
    authorTz: record.authorTz,
    committer: record.committer,
    committerMail: record.committerMail,
    committerTime: record.committerTime,
    committerTz: record.committerTz,
    summary: record.summary,
    boundary: record.boundary,
    uncommitted: record.uncommitted,
    previous,
    filename: record.filename
  };
}

function toLine(value: unknown): GitBlameLine | null {
  if (typeof value !== "object" || value === null) return null;
  const { finalLine, origLine, content } = value as Record<string, unknown>;
  if (
    !isPositiveInteger(finalLine) ||
    !isPositiveInteger(origLine) ||
    typeof content !== "string"
  ) {
    return null;
  }
  return { finalLine, origLine, content };
}

/** Each line of a hunk, which must run on from its start lines without a gap. */
function toHunkLines(
  rawLines: readonly unknown[],
  startLine: number,
  origStartLine: number
): GitBlameLine[] | null {
  const lines: GitBlameLine[] = [];
  for (const [i, rawLine] of rawLines.entries()) {
    const line = toLine(rawLine);
    if (line?.finalLine !== startLine + i || line.origLine !== origStartLine + i) return null;
    lines.push(line);
  }
  return lines;
}

function toHunk(value: unknown, commits: Record<string, GitBlameCommit>): GitBlameHunk | null {
  if (typeof value !== "object" || value === null) return null;
  const { commitHash, startLine, lineCount, origStartLine, filename, lines, previous } =
    value as Record<string, unknown>;
  if (typeof commitHash !== "string" || !(commitHash in commits)) return null;
  if (
    !isPositiveInteger(startLine) ||
    !isPositiveInteger(lineCount) ||
    !isPositiveInteger(origStartLine) ||
    typeof filename !== "string" ||
    filename === "" ||
    !Array.isArray(lines) ||
    lines.length !== lineCount
  ) {
    return null;
  }
  const mappedPrevious = toPrevious(previous);
  if (mappedPrevious === undefined) return null;
  const mappedLines = toHunkLines(lines, startLine, origStartLine);
  if (mappedLines === null) return null;
  return {
    commitHash,
    startLine,
    lineCount,
    origStartLine,
    filename,
    previous: mappedPrevious,
    lines: mappedLines
  };
}

/** The payload's top-level object, or null for invalid JSON or a non-object. */
function parseJsonObject(payload: string): Record<string, unknown> | null {
  let parsed: unknown;
  try {
    parsed = JSON.parse(payload);
  } catch {
    return null;
  }
  return typeof parsed === "object" && parsed !== null ? (parsed as Record<string, unknown>) : null;
}

function toCommits(value: unknown): Record<string, GitBlameCommit> | null {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return null;
  const commits: Record<string, GitBlameCommit> = {};
  for (const [hash, rawCommit] of Object.entries(value)) {
    const commit = toCommit(hash, rawCommit);
    if (commit === null) return null;
    commits[hash] = commit;
  }
  return commits;
}

/** The hunks in file order, which must cover the file from line 1 without a gap. */
function toHunks(value: unknown, commits: Record<string, GitBlameCommit>): GitBlameHunk[] | null {
  if (!Array.isArray(value)) return null;
  const hunks: GitBlameHunk[] = [];
  let expectedNextLine = 1;
  for (const rawHunk of value) {
    const hunk = toHunk(rawHunk, commits);
    if (hunk?.startLine !== expectedNextLine) return null;
    expectedNextLine += hunk.lineCount;
    hunks.push(hunk);
  }
  return hunks;
}

/**
 * Strictly validates the engine's blame JSON payload and maps it into
 * `GitBlameResult`. Anything malformed returns null so the CLI answers.
 */
export function parseEngineBlameResult(payload: string): GitBlameResult | null {
  const parsed = parseJsonObject(payload);
  if (parsed === null) return null;
  const { state, commits, hunks, resolvedRev, totalLines } = parsed;
  if (!isBlameState(state) || !isResolvedRev(resolvedRev)) return null;
  if (!isSafeIntegerAtLeast(totalLines, 0)) return null;
  const mappedCommits = toCommits(commits);
  if (mappedCommits === null) return null;
  const mappedHunks = toHunks(hunks, mappedCommits);
  if (mappedHunks === null) return null;

  const blamedLines = mappedHunks.reduce((sum, hunk) => sum + hunk.lineCount, 0);
  if (state === "lines") {
    if (resolvedRev === null || blamedLines === 0 || blamedLines !== totalLines) return null;
  } else if (mappedHunks.length > 0 || Object.keys(mappedCommits).length > 0) {
    return null;
  }

  return {
    state,
    commits: mappedCommits,
    hunks: mappedHunks,
    resolvedRev,
    totalLines,
    ignoreRevsFileUsed: null,
    error: null
  };
}
