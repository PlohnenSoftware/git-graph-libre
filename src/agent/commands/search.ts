// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * Searches history for text that commits added or removed, the code of one
 * revision, or the commits of one file through its renames. It only reads, and
 * the text is a fixed string unless `regex` is given.
 */

import { createHash } from "node:crypto";

import { openTrustedRepo, resolveCommit } from "../diffSummary";
import { AgentError, type Answer, printable } from "../envelope";
import { type AgentGit, createAgentGit, describeFailure, readOptional } from "../git";
import { isPartialClone, isShallow } from "./briefSections";
import type { Command, CommandContext, CommandInput } from "./types";

/** Longer than a plain read: a history search reads the diff of every commit. */
export const SEARCH_TIMEOUT_MS = 30_000;
export const COMMIT_PAGE = 30;
export const MATCH_PAGE = 100;
export const FILES_PER_COMMIT = 20;
export const MATCH_TEXT_CHARS = 300;
/** A page stays well under the answer's limit, so that the cursor skips nothing. */
const PAGE_BYTES = 32 * 1024;
const TEXT_MAX_CHARS = 1000;

type Mode = "changes" | "lines" | "code" | "file";

export type FoundFile = { status: string; path: string; from?: string };

export type FoundCommit = {
  oid: string;
  author: string;
  time: number;
  subject: string;
  files: FoundFile[];
  moreFiles?: number;
};

export type Match = { path: string; line: number; text: string };

export type SearchData = {
  mode: Mode;
  /** The revision searched from, or null for every ref. */
  rev: string | null;
  commits?: FoundCommit[];
  matches?: Match[];
  nextCursor: string | null;
};

type Request = {
  mode: Mode;
  text: string;
  regex: boolean;
  path: string | undefined;
  rev: string | undefined;
  cursor: string | undefined;
};

function readRequest(input: CommandInput): Request {
  const string = (name: string) => {
    const value = input[name];
    return typeof value === "string" ? value : undefined;
  };
  const text = string("text");
  return {
    mode: text === undefined ? "file" : ((string("in") ?? "changes") as Mode),
    text: text ?? "",
    regex: input.regex === true,
    path: string("path"),
    rev: string("rev"),
    cursor: string("cursor")
  };
}

function validate(input: CommandInput): void {
  const mode = input.in;
  const bad = (message: string): never => {
    throw new AgentError("bad_input", message);
  };
  if (mode !== undefined && mode !== "changes" && mode !== "lines" && mode !== "code") {
    bad("in is changes, lines or code.");
  }
  if (input.text === undefined) {
    if (input.path === undefined) bad("Give a text to search for, or path for a file's history.");
    if (mode !== undefined || input.regex === true) bad("in and regex need a text.");
    return;
  }
  const text = String(input.text);
  if (text.length > TEXT_MAX_CHARS) bad(`text is at most ${TEXT_MAX_CHARS} characters.`);
  if ((mode === "lines" || mode === "code") && /[\r\n]/.test(text)) {
    bad("text is one line when searching lines or code.");
  }
}

// ---- Paging ---------------------------------------------------------------

/**
 * A cursor is a place and a digest of the results before it, so that results
 * that moved since the last call are noticed and not skipped.
 */
function digest(request: Request, rev: string | null, before: readonly unknown[]): string {
  const content = JSON.stringify([
    request.mode,
    request.text,
    request.regex,
    request.path ?? null,
    rev,
    before
  ]);
  return createHash("sha256").update(content).digest("hex").slice(0, 12);
}

function cursorPlace(cursor: string | undefined): { offset: number; of: string } {
  if (cursor === undefined) return { offset: 0, of: "" };
  const [, place, of] = /^([1-9]\d{0,5}):([0-9a-f]{12})$/.exec(cursor) ?? [];
  if (place === undefined) throw new AgentError("bad_input", "Not a cursor of this command.");
  return { offset: Number(place), of };
}

function page<T>(
  request: Request,
  rev: string | null,
  results: readonly T[],
  size: number,
  identity: (result: T) => unknown
): { shown: T[]; nextCursor: string | null; from: number } {
  const { offset, of } = cursorPlace(request.cursor);
  const before = (end: number) => digest(request, rev, results.slice(0, end).map(identity));
  if (offset > 0 && (offset > results.length || before(offset) !== of)) {
    throw new AgentError(
      "bad_input",
      "The results changed since this cursor; ask again without it."
    );
  }
  let end = offset;
  let bytes = 0;
  while (end < results.length && end - offset < size) {
    bytes += Buffer.byteLength(JSON.stringify(results[end]), "utf8");
    if (end > offset && bytes > PAGE_BYTES) break;
    end++;
  }
  return {
    shown: results.slice(offset, end),
    nextCursor: end < results.length ? `${end}:${before(end)}` : null,
    from: offset
  };
}

// ---- History --------------------------------------------------------------

/** What an extended regular expression would read as more than itself. */
function escapeRegex(text: string): string {
  return text.replace(/[.[*^$\\()+?{|]/g, "\\$&");
}

/** Starts each commit's header, so that it can't be taken for a status letter. */
const COMMIT_MARK = "\u0001";
const objectId = /^[0-9a-f]{40}(?:[0-9a-f]{24})?$/;

/** Reads `log -z --name-status` with the format `%x01%H%x00%an%x00%ct%x00%s`. */
export function parseLog(output: string): FoundCommit[] {
  const tokens = output.split("\0");
  const commits: FoundCommit[] = [];
  let i = 0;
  while (i < tokens.length) {
    // Git ends the header with a NUL and starts the file list with a line end.
    const token = tokens[i].replace(/^\n/, "");
    const oid = token.slice(COMMIT_MARK.length);
    if (token.startsWith(COMMIT_MARK) && objectId.test(oid)) {
      const [author = "", time = "", subject = ""] = tokens.slice(i + 1, i + 4);
      commits.push({ oid, author, time: Number(time), subject, files: [] });
      i += 4;
      continue;
    }
    const commit = commits.at(-1);
    if (token === "" || commit === undefined) {
      i++;
      continue;
    }
    const renamed = token.startsWith("R") || token.startsWith("C");
    const file: FoundFile = renamed
      ? { status: token[0], path: tokens[i + 2] ?? "", from: tokens[i + 1] ?? "" }
      : { status: token[0], path: tokens[i + 1] ?? "" };
    commit.files.push(file);
    i += renamed ? 3 : 2;
  }
  return commits;
}

function pickaxe(request: Request): string[] {
  if (request.mode === "lines") {
    return [`-G${request.regex ? request.text : escapeRegex(request.text)}`];
  }
  if (request.mode === "changes") {
    return [`-S${request.text}`, ...(request.regex ? ["--pickaxe-regex"] : [])];
  }
  return [];
}

async function searchHistory(
  git: AgentGit,
  request: Request,
  rev: string | null,
  limits: string[]
): Promise<Pick<SearchData, "commits" | "nextCursor">> {
  const { offset } = cursorPlace(request.cursor);
  const revisions =
    rev === null
      ? ["--exclude=refs/ggl/*", "--exclude=refs/notes/*", "--all"]
      : ["--end-of-options", rev];
  const paths = request.path === undefined ? [] : [`:(literal)${request.path}`];
  const output = await git([
    "log",
    "-z",
    "--date-order",
    "--root",
    "--diff-merges=off",
    "--encoding=UTF-8",
    "--name-status",
    "-M",
    request.mode === "file" ? "--follow" : "--no-follow",
    ...pickaxe(request),
    // One more than the page tells whether there is more. `--skip` would count
    // commits before the text filter, so the earlier pages are read again.
    `--max-count=${offset + COMMIT_PAGE + 1}`,
    "--format=%x01%H%x00%an%x00%ct%x00%s",
    ...revisions,
    "--",
    ...paths
  ]);
  const found = parseLog(output).map((commit) => {
    const files = commit.files.slice(0, FILES_PER_COMMIT);
    const moreFiles = commit.files.length - files.length;
    return { ...commit, files, ...(moreFiles === 0 ? {} : { moreFiles }) };
  });
  const { shown, nextCursor, from } = page(request, rev, found, COMMIT_PAGE, (entry) => entry.oid);
  if (nextCursor !== null) limits.push(`commits: from ${from + 1}, more with cursor`);
  if (request.mode === "file") {
    limits.push(
      "renames are followed by likeness of content: history before a rename with a rewrite, or one made in a merge, can be missing"
    );
    if (found.length === 0) limits.push("no commit found for this path at this revision");
  } else {
    limits.push(
      "merge commits are not looked into: a change made only while resolving a merge is not found"
    );
  }
  if (rev === null) {
    limits.push("refs/ggl/, refs/notes/ and commits only in the reflog are not searched");
  }
  return { commits: shown, nextCursor };
}

// ---- Code at a revision ---------------------------------------------------

/** Reads `grep -z -n <rev>`: `<rev>:<path> NUL <line> NUL <text> LF`, repeated. */
export function parseGrep(output: string, rev: string): Match[] {
  const matches: Match[] = [];
  let at = 0;
  while (at < output.length) {
    const pathEnd = output.indexOf("\0", at);
    const lineEnd = output.indexOf("\0", pathEnd + 1);
    if (pathEnd === -1 || lineEnd === -1) break;
    const textEnd = output.indexOf("\n", lineEnd + 1);
    const end = textEnd === -1 ? output.length : textEnd;
    const text = output.slice(lineEnd + 1, end).replace(/\r$/, "");
    matches.push({
      path: output.slice(at + rev.length + 1, pathEnd),
      line: Number(output.slice(pathEnd + 1, lineEnd)),
      text: text.length > MATCH_TEXT_CHARS ? `${text.slice(0, MATCH_TEXT_CHARS)}…` : text
    });
    at = end + 1;
  }
  return matches;
}

async function searchCode(
  git: AgentGit,
  request: Request,
  rev: string,
  limits: string[]
): Promise<Pick<SearchData, "matches" | "nextCursor">> {
  // Exit 1 means no line matched.
  const output = await readOptional(git, [
    "grep",
    "-z",
    "-n",
    "-I",
    "--full-name",
    "--no-column",
    "--no-color",
    "--no-textconv",
    "--no-recurse-submodules",
    request.regex ? "-E" : "-F",
    "-e",
    request.text,
    rev,
    "--",
    ...(request.path === undefined ? [] : [`:(literal)${request.path}`])
  ]);
  const found = parseGrep(output ?? "", rev);
  const { shown, nextCursor, from } = page(request, rev, found, MATCH_PAGE, (match) => match);
  if (nextCursor !== null || from > 0) {
    limits.push(`matches: ${from + 1} to ${from + shown.length} of ${found.length} shown`);
  }
  limits.push("binary files and submodules are not searched");
  return { matches: shown, nextCursor };
}

// ---- The command ----------------------------------------------------------

/** A ref of our own is not searched, however it is spelled. */
async function refuseOwnRefs(git: AgentGit, revision: string): Promise<void> {
  const [name] = revision.split(/[~^:]|@\{/, 1);
  if (name === "") return;
  const full = await readOptional(
    git,
    ["rev-parse", "--verify", "-q", "--symbolic-full-name", "--end-of-options", name],
    [1, 128]
  );
  if (full?.startsWith("refs/ggl/")) {
    throw new AgentError("bad_input", "refs/ggl/ is not searched.");
  }
}

async function startOf(git: AgentGit, request: Request): Promise<string | null> {
  if (request.rev !== undefined) {
    await refuseOwnRefs(git, request.rev);
    return resolveCommit(git, request.rev);
  }
  // Code and one file's history are about what is checked out.
  return request.mode === "code" || request.mode === "file" ? resolveCommit(git, "HEAD") : null;
}

async function search(
  context: CommandContext,
  input: CommandInput,
  timeoutMs: number
): Promise<Answer> {
  const { repo, git } = await openTrustedRepo(context, input.repo);
  const request = readRequest(input);
  const rev = await startOf(git, request);
  const limits: string[] = [];
  if (await isShallow(git)) limits.push("shallow clone: older history is missing");
  if (await isPartialClone(git)) limits.push("partial clone: missing contents were not fetched");
  const slow = createAgentGit(context.gitBinary, repo.root, timeoutMs);
  let found: Pick<SearchData, "commits" | "matches" | "nextCursor">;
  try {
    found =
      request.mode === "code"
        ? await searchCode(slow, request, rev as string, limits)
        : await searchHistory(slow, request, rev, limits);
  } catch (error: unknown) {
    if (error instanceof AgentError) throw error;
    throw new AgentError(
      "failed",
      `The search failed: ${describeFailure(error)}. Narrow it with path or rev.`
    );
  }
  const data: SearchData = { mode: request.mode, rev, ...found };
  return { repo: { root: repo.root, commonDir: repo.commonDir }, data, limits };
}

// ---- Text -----------------------------------------------------------------

function commitLines(commit: FoundCommit): string[] {
  const date = new Date(commit.time * 1000).toISOString();
  return [
    `${commit.oid} ${date} ${printable(commit.author)}: ${printable(commit.subject)}`,
    ...commit.files.map((file) => {
      const from = file.from === undefined ? "" : ` (from ${printable(file.from)})`;
      return `  ${file.status} ${printable(file.path)}${from}`;
    }),
    ...(commit.moreFiles === undefined ? [] : [`  and ${commit.moreFiles} more files`])
  ];
}

function text(value: unknown): string[] {
  const data = value as SearchData;
  const results =
    data.commits?.flatMap(commitLines) ??
    (data.matches ?? []).map(
      (match) =>
        `${printable(match.path)}:${match.line}: ${printable(match.text.replaceAll("\t", "    "))}`
    );
  return [
    `searched: ${data.mode} from ${data.rev ?? "every ref"}`,
    ...(results.length === 0 ? ["nothing found"] : results),
    ...(data.nextCursor === null ? [] : [`more: --cursor ${data.nextCursor}`])
  ];
}

/** The time limit is a parameter so that a test can reach it. */
export function createSearchCommand(timeoutMs: number = SEARCH_TIMEOUT_MS): Command {
  return {
    name: "search",
    summary:
      "Commits that added or removed text, matching code at a revision, or a file through renames",
    input: {
      repo: { type: "string", description: "A folder of the repository (default: here)" },
      text: { type: "string", description: "Text to find; without it, give path for its history" },
      in: {
        type: "string",
        description:
          "changes (default: its count changed), lines (in a changed line) or code (one revision)"
      },
      regex: { type: "boolean", description: "Read text as an extended regular expression" },
      path: { type: "string", description: "Only this file or folder, from the top folder" },
      rev: { type: "string", description: "Start here (default: every ref; code and file: HEAD)" },
      cursor: { type: "string", description: "`nextCursor` of the last answer" }
    },
    positional: "text",
    mcp: true,
    validate,
    run: (context, input) => search(context, input, timeoutMs),
    text
  };
}

export const searchCommand = createSearchCommand();
