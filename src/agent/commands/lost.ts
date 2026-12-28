// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * The lost work finder: commits that only the stash list, a reflog or nothing
 * at all still holds, filtered by path, message or time. It only reads, and
 * recovery is a command given as text.
 */

import { createHash } from "node:crypto";
import { isAbsolute, posix } from "node:path";

import { parseLostCommitRecords, runBoundedGitProcess } from "@/backend/queries/lostCommits";
import { parseReflogRecords } from "@/backend/queries/reflog";
import {
  FSCK_UNREACHABLE_ARGS,
  parseUnreachableCommitHashes,
  summarizeFsckStderr
} from "@/backend/queries/unreachableCommits";
import { getPathFromStr } from "@/backend/utils/path";

import { openTrustedRepo } from "../diffSummary";
import { AgentError, type Answer, printable } from "../envelope";
import {
  type AgentGit,
  createAgentGit,
  describeFailure,
  hardenedArgs,
  hardenedEnvironment,
  readOptional
} from "../git";
import { isPartialClone, isShallow } from "./briefSections";
import { type FoundFile, parseLog } from "./search";
import type { Command, CommandContext, CommandInput } from "./types";

/** The unreachable scan reads every object, so it gets longer than a plain read. */
export const SCAN_TIMEOUT_MS = 30_000;
const READ_TIMEOUT_MS = 30_000;
export const LOST_PAGE = 30;
const FILES_PER_COMMIT = 20;
/** The most lost commits examined, and the most reflog entries read. */
export const CANDIDATE_LIMIT = 5000;
const REFLOG_LIMIT = 5000;
/** Hashes per Git call; Windows caps a command line at 32,767 characters. */
const HASHES_PER_RUN = 200;
const TEXT_MAX_CHARS = 1000;
/** A page stays well under the answer's limit, so that the cursor skips nothing. */
const PAGE_BYTES = 32 * 1024;

const UNIT = "\u001f";
const objectName = /^[0-9a-f]{40}(?:[0-9a-f]{24})?$/;
const stashSubject = /^(?:WIP on|On) [^:]+:/;
const isoTime = /^\d{4}-\d{2}-\d{2}(?:T\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?(?:Z|[+-]\d{2}:\d{2})?)?$/;

export type LostCommit = {
  oid: string;
  /** A stash, whether it is still listed or was dropped, or an ordinary commit. */
  kind: "stash" | "commit";
  /** What still holds it. Git may delete what nothing holds at any time. */
  keptBy: "stash list" | "stash ref" | "reflog" | "nothing";
  author: string;
  time: number;
  subject: string;
  /** The newest reflog entry that names the commit. */
  reflog?: { time: number; message: string };
  files: FoundFile[];
  moreFiles?: number;
  /** A command that brings the work back. It is not run. */
  recover: string;
};

export type LostData = { commits: LostCommit[]; nextCursor: string | null };

type Filters = {
  path: string | undefined;
  message: string | undefined;
  since: number | undefined;
  until: number | undefined;
  cursor: string | undefined;
};

type Candidate = {
  oid: string;
  time: number;
  subject: string;
  message: string;
  parents: string[];
};

// ---- Input ----------------------------------------------------------------

function readTime(value: unknown, name: string, endOfDay: boolean): number | undefined {
  if (value === undefined) return undefined;
  const text = String(value);
  const at = isoTime.test(text) ? Date.parse(text) : Number.NaN;
  // `Date.parse` rolls a day such as February 31 over into the next month.
  const day = text.slice(0, 10);
  if (Number.isNaN(at) || new Date(Date.parse(day)).toISOString().slice(0, 10) !== day) {
    throw new AgentError("bad_input", `${name} is a date such as 2026-01-31 or 2026-01-31T13:00Z.`);
  }
  // A day given as `until` counts to its last second.
  const wholeDay = endOfDay && !text.includes("T") ? 86_399 : 0;
  return Math.floor(at / 1000) + wholeDay;
}

/** A path from the repository's root, spelled the way Git prints it. */
function readPath(value: unknown): string | undefined {
  if (typeof value !== "string") return undefined;
  // Elsewhere than on Windows a backslash is part of a file name.
  const slashed = process.platform === "win32" ? getPathFromStr(value) : value;
  const normal = posix.normalize(slashed).replace(/\/$/, "");
  if (value === "" || isAbsolute(value) || normal.split("/", 1)[0] === "..") {
    throw new AgentError("bad_input", "path starts at the repository root, such as src/main.ts.");
  }
  // The root itself leaves nothing out.
  return normal === "." ? undefined : normal;
}

function readFilters(input: CommandInput): Filters {
  const string = (name: string) => {
    const value = input[name];
    return typeof value === "string" ? value : undefined;
  };
  return {
    path: readPath(input.path),
    message: string("message")?.toLowerCase(),
    since: readTime(input.since, "since", false),
    until: readTime(input.until, "until", true),
    cursor: string("cursor")
  };
}

function validate(input: CommandInput): void {
  for (const name of ["path", "message"]) {
    if (String(input[name] ?? "").length > TEXT_MAX_CHARS) {
      throw new AgentError("bad_input", `${name} is at most ${TEXT_MAX_CHARS} characters.`);
    }
  }
  readFilters(input);
}

// ---- Where lost commits are -----------------------------------------------

function outputLines(output: string): string[] {
  return output.split("\n").filter((line) => objectName.test(line));
}

type Stashes = {
  /** The stash list, newest first. */
  listed: string[];
  /** What `refs/stash` holds, which the list lacks once its reflog is gone. */
  tip: string | undefined;
};

async function readStashes(git: AgentGit): Promise<Stashes> {
  const found = await readOptional(git, ["rev-parse", "--verify", "-q", "refs/stash"]);
  if (found === null) return { listed: [], tip: undefined };
  const listed = await git(["log", "-g", "--format=%H", "refs/stash", "--"]);
  return { listed: outputLines(listed), tip: found.trim() };
}

/** The commit of HEAD and of every other worktree's HEAD, so none of them counts as lost. */
async function worktreeHeads(git: AgentGit): Promise<string[]> {
  const output = await git(["worktree", "list", "--porcelain"]);
  return output
    .split("\n")
    .filter((line) => line.startsWith("HEAD "))
    .map((line) => line.slice("HEAD ".length).trim())
    .filter((oid) => objectName.test(oid) && !/^0+$/.test(oid));
}

/**
 * Commits that a reflog holds and no ref or HEAD does. `refs/stash` does not
 * count, since what the stash holds is part of the answer.
 */
async function reflogOnly(git: AgentGit): Promise<string[]> {
  return outputLines(
    await git([
      "rev-list",
      // A reflog can name an object that Git has already deleted.
      "--ignore-missing",
      `--max-count=${CANDIDATE_LIMIT + 1}`,
      "--reflog",
      "--not",
      "--exclude=refs/stash",
      "--all",
      ...(await worktreeHeads(git)),
      "--"
    ])
  );
}

/** The newest reflog entry of every commit that one names. */
async function reflogEntries(
  git: AgentGit,
  limits: string[]
): Promise<Map<string, { time: number; message: string }>> {
  const read = (format: string, date: string[]) =>
    git([
      "log",
      "-g",
      "-z",
      ...date,
      `--format=${format}`,
      `--max-count=${REFLOG_LIMIT}`,
      "--exclude=refs/ggl/*",
      "--all",
      "--"
    ]);
  const [entries, times] = await Promise.all([
    read(["%H", "%gd", "%gn", "%ge", "%gs"].join("%x1f"), []),
    read(["%H", "%gd"].join("%x1f"), ["--date=unix"])
  ]);
  const parsed = parseReflogRecords(entries, times);
  if (parsed.length === REFLOG_LIMIT) {
    limits.push(`reflog messages: only ${REFLOG_LIMIT} entries read`);
  }
  const newest = new Map<string, { time: number; message: string }>();
  for (const entry of parsed) {
    const known = newest.get(entry.hash);
    if (known === undefined || entry.time > known.time) {
      newest.set(entry.hash, { time: entry.time, message: entry.message });
    }
  }
  return newest;
}

/** What `fsck` says about a damaged object, which it prints on stdout. */
function damage(stdout: string): string | undefined {
  return stdout
    .split("\n")
    .find((line) => line.startsWith("missing "))
    ?.trim();
}

/**
 * `git fsck`'s unreachable commits, which include those that only a reflog
 * holds. A scan that is cut keeps what it had already named and says so.
 */
async function scanUnreachable(
  binary: string,
  root: string,
  timeoutMs: number,
  limits: string[]
): Promise<string[]> {
  const run = await runBoundedGitProcess({
    binary,
    args: hardenedArgs(FSCK_UNREACHABLE_ARGS),
    cwd: root,
    env: hardenedEnvironment() as Record<string, string>,
    timeoutMs
  });
  if (run.stopReason !== null) {
    limits.push(
      `unreachable objects: the scan was cut after ${timeoutMs} ms, so dropped stashes and commits that no reflog holds can be missing`
    );
    // The last line may be half written.
    return parseUnreachableCommitHashes(run.stdout.slice(0, run.stdout.lastIndexOf("\n") + 1));
  }
  const hashes = parseUnreachableCommitHashes(run.stdout);
  if (run.exitCode !== 0) {
    const reason =
      summarizeFsckStderr(run.stderr).split("\n", 1)[0] ||
      damage(run.stdout) ||
      `exit code ${run.exitCode}`;
    if (hashes.length === 0) {
      limits.push(`unreachable objects: not searched, git fsck failed: ${reason}`);
    } else {
      limits.push(`unreachable objects: git fsck reported problems: ${reason}`);
    }
  }
  return hashes;
}

// ---- Reading the commits --------------------------------------------------

function chunks(items: readonly string[]): string[][] {
  const made: string[][] = [];
  for (let start = 0; start < items.length; start += HASHES_PER_RUN) {
    made.push(items.slice(start, start + HASHES_PER_RUN));
  }
  return made;
}

function logCommits(git: AgentGit, oids: readonly string[], options: string[]): Promise<string> {
  return git([
    "log",
    "--no-walk=unsorted",
    "--ignore-missing",
    "-z",
    "--encoding=UTF-8",
    ...options,
    ...oids,
    "--"
  ]);
}

/** Each commit's time, parents and message, newest first. */
async function readCandidates(git: AgentGit, oids: readonly string[]): Promise<Candidate[]> {
  let output = "";
  for (const part of chunks(oids)) {
    output += `${await logCommits(git, part, ["--format=%H%x1f%ct%x1f%P%x1f%B"])}\0`;
  }
  return parseLostCommitRecords(output).map(({ hash, time, subject }) => {
    // The reader's last field is everything after the time.
    const [parents = "", ...body] = subject.split(UNIT);
    const message = body.join(UNIT);
    return {
      oid: hash,
      time,
      message,
      subject: message.split("\n", 1)[0],
      parents: parents.split(" ").filter(Boolean)
    };
  });
}

type Files = { author: string; files: FoundFile[] };

/**
 * Each commit's author and the files it changed against its first parent.
 * Finding renames reads file contents, which a partial clone may not have.
 */
async function readFiles(
  git: AgentGit,
  oids: readonly string[],
  partial: boolean
): Promise<Map<string, Files>> {
  const found = new Map<string, Files>();
  for (const part of chunks(oids)) {
    const output = await logCommits(git, part, [
      "--root",
      "--diff-merges=first-parent",
      "--name-status",
      partial ? "--no-renames" : "-M",
      "--format=%x01%H%x00%an%x00%ct%x00%s"
    ]);
    for (const commit of parseLog(output)) {
      found.set(commit.oid, { author: commit.author, files: commit.files });
    }
  }
  return found;
}

function isStash(candidate: Candidate): boolean {
  return candidate.parents.length >= 2 && stashSubject.test(candidate.message);
}

/** A stash keeps its untracked files in a third parent, which is read with it. */
async function readWork(
  git: AgentGit,
  candidates: readonly Candidate[],
  partial: boolean
): Promise<Map<string, Files>> {
  const untracked = candidates.filter(isStash).flatMap((c) => c.parents.slice(2, 3));
  const found = await readFiles(git, [...candidates.map((c) => c.oid), ...untracked], partial);
  for (const candidate of candidates.filter(isStash)) {
    const own = found.get(candidate.oid);
    const extra = found.get(candidate.parents[2] ?? "");
    if (own !== undefined && extra !== undefined) own.files.push(...extra.files);
  }
  return found;
}

function touches(files: Files | undefined, path: string): boolean {
  const under = (name: string | undefined) =>
    name === path || name?.startsWith(`${path}/`) === true;
  return files?.files.some((file) => under(file.path) || under(file.from)) === true;
}

// ---- Paging ---------------------------------------------------------------

/** A cursor is a place and a digest of the results before it, so that moved results are noticed. */
function digest(filters: Filters, before: readonly Candidate[]): string {
  const content = JSON.stringify([
    filters.path ?? null,
    filters.message ?? null,
    filters.since ?? null,
    filters.until ?? null,
    before.map((candidate) => candidate.oid)
  ]);
  return createHash("sha256").update(content).digest("hex").slice(0, 12);
}

function cursorPlace(filters: Filters, matched: readonly Candidate[]): number {
  if (filters.cursor === undefined) return 0;
  const [, place, of] = /^([1-9]\d{0,5}):([0-9a-f]{12})$/.exec(filters.cursor) ?? [];
  if (place === undefined) throw new AgentError("bad_input", "Not a cursor of this command.");
  const offset = Number(place);
  if (offset > matched.length || digest(filters, matched.slice(0, offset)) !== of) {
    throw new AgentError(
      "bad_input",
      "The results changed since this cursor; ask again without it."
    );
  }
  return offset;
}

// ---- The command ----------------------------------------------------------

type Sources = {
  stashes: Stashes;
  entries: Map<string, { time: number; message: string }>;
  inReflog: ReadonlySet<string>;
};

function describe(candidate: Candidate, work: Files | undefined, sources: Sources): LostCommit {
  const { oid } = candidate;
  const listed = sources.stashes.listed.includes(oid);
  const tip = sources.stashes.tip === oid;
  const stash = listed || tip || isStash(candidate);
  const files = work?.files.slice(0, FILES_PER_COMMIT) ?? [];
  const moreFiles = (work?.files.length ?? 0) - files.length;
  const entry = sources.entries.get(oid);
  const reflog = sources.inReflog.has(oid) || entry !== undefined ? "reflog" : "nothing";
  return {
    oid,
    kind: stash ? "stash" : "commit",
    keptBy: listed ? "stash list" : tip ? "stash ref" : reflog,
    author: work?.author ?? "",
    time: candidate.time,
    subject: candidate.subject,
    ...(entry === undefined ? {} : { reflog: entry }),
    files,
    ...(moreFiles === 0 ? {} : { moreFiles }),
    recover: stash ? `git stash apply ${oid}` : `git branch lost-${oid.slice(0, 8)} ${oid}`
  };
}

/** The lost commits' IDs, without the commits that are only parts of a stash. */
async function findLost(
  git: AgentGit,
  slow: AgentGit,
  binary: string,
  root: string,
  timeoutMs: number,
  limits: string[]
): Promise<{ candidates: Candidate[]; sources: Sources }> {
  const stashes = await readStashes(slow);
  const tip = stashes.tip === undefined ? [] : [stashes.tip];
  const kept = await reflogOnly(slow);
  const scanned = await scanUnreachable(binary, root, timeoutMs, limits);
  const all = [...new Set([...stashes.listed, ...tip, ...kept, ...scanned])];
  if (all.length > CANDIDATE_LIMIT) {
    limits.push(`lost commits: only ${CANDIDATE_LIMIT} of ${all.length} examined`);
  }
  const read = await readCandidates(slow, all.slice(0, CANDIDATE_LIMIT));
  const parts = new Set(read.filter(isStash).flatMap((c) => c.parents.slice(1)));
  return {
    candidates: read.filter((candidate) => !parts.has(candidate.oid)),
    sources: { stashes, entries: await reflogEntries(git, limits), inReflog: new Set(kept) }
  };
}

function matches(filters: Filters, candidate: Candidate): boolean {
  const { message, since, until } = filters;
  return (
    (message === undefined || candidate.message.toLowerCase().includes(message)) &&
    (since === undefined || candidate.time >= since) &&
    (until === undefined || candidate.time <= until)
  );
}

async function pageOf(
  git: AgentGit,
  filters: Filters,
  candidates: readonly Candidate[],
  sources: Sources,
  partial: boolean,
  limits: string[]
): Promise<LostData> {
  let matched = candidates.filter((candidate) => matches(filters, candidate));
  let work: Map<string, Files> | undefined;
  const { path } = filters;
  if (path !== undefined) {
    work = await readWork(git, matched, partial);
    matched = matched.filter((candidate) => touches(work?.get(candidate.oid), path));
  }
  const offset = cursorPlace(filters, matched);
  const next = matched.slice(offset, offset + LOST_PAGE);
  work ??= await readWork(git, next, partial);

  const commits: LostCommit[] = [];
  let bytes = 0;
  for (const candidate of next) {
    const commit = describe(candidate, work.get(candidate.oid), sources);
    bytes += Buffer.byteLength(JSON.stringify(commit), "utf8");
    if (commits.length > 0 && bytes > PAGE_BYTES) break;
    commits.push(commit);
  }
  const end = offset + commits.length;
  const nextCursor =
    end < matched.length ? `${end}:${digest(filters, matched.slice(0, end))}` : null;
  if (nextCursor !== null || offset > 0) {
    limits.push(`lost commits: ${offset + 1} to ${end} of ${matched.length} shown`);
  }
  return { commits, nextCursor };
}

async function lost(
  context: CommandContext,
  input: CommandInput,
  timeoutMs: number
): Promise<Answer> {
  const { repo, git } = await openTrustedRepo(context, input.repo);
  const filters = readFilters(input);
  const limits = [
    "only what Git still has can be found: it deletes unreferenced objects after a while, and changes never staged or committed are not kept",
    "staged contents that were never committed are not searched"
  ];
  if (await isShallow(git)) limits.push("shallow clone: older history is missing");
  const partial = await isPartialClone(git);
  if (partial) {
    limits.push("partial clone: missing contents were not fetched; renames are not detected");
  }
  const slow = createAgentGit(context.gitBinary, repo.root, READ_TIMEOUT_MS);
  let data: LostData;
  try {
    const { candidates, sources } = await findLost(
      git,
      slow,
      context.gitBinary,
      repo.root,
      timeoutMs,
      limits
    );
    data = await pageOf(slow, filters, candidates, sources, partial, limits);
  } catch (error: unknown) {
    if (error instanceof AgentError) throw error;
    throw new AgentError("failed", `The search failed: ${describeFailure(error)}.`);
  }
  return { repo: { root: repo.root, commonDir: repo.commonDir }, data, limits };
}

// ---- Text -----------------------------------------------------------------

function iso(time: number): string {
  return new Date(time * 1000).toISOString();
}

function commitLines(commit: LostCommit): string[] {
  return [
    `${commit.oid} ${iso(commit.time)} ${commit.kind}, kept by ${commit.keptBy}, ${printable(commit.author)}: ${printable(commit.subject)}`,
    ...(commit.reflog === undefined
      ? []
      : [`  reflog ${iso(commit.reflog.time)}: ${printable(commit.reflog.message)}`]),
    ...commit.files.map((file) => {
      const from = file.from === undefined ? "" : ` (from ${printable(file.from)})`;
      return `  ${file.status} ${printable(file.path)}${from}`;
    }),
    ...(commit.moreFiles === undefined ? [] : [`  and ${commit.moreFiles} more files`]),
    `  recover: ${commit.recover}`
  ];
}

function text(value: unknown): string[] {
  const data = value as LostData;
  return [
    ...(data.commits.length === 0 ? ["nothing lost found"] : data.commits.flatMap(commitLines)),
    ...(data.nextCursor === null ? [] : [`more: --cursor ${data.nextCursor}`])
  ];
}

/** The scan's time limit is a parameter so that a test can reach it. */
export function createLostCommand(timeoutMs: number = SCAN_TIMEOUT_MS): Command {
  return {
    name: "lost",
    summary: "Commits and stashes that only the stash list, a reflog or nothing still holds",
    input: {
      repo: { type: "string", description: "A folder of the repository (default: here)" },
      path: {
        type: "string",
        description:
          "Only commits that changed this file or folder, from the root of the repository"
      },
      message: { type: "string", description: "Only commits whose message holds this text" },
      since: { type: "string", description: "Committed at or after, such as 2026-01-31 (UTC)" },
      until: { type: "string", description: "Committed at or before" },
      cursor: { type: "string", description: "`nextCursor` of the last answer" }
    },
    mcp: true,
    validate,
    run: (context, input) => lost(context, input, timeoutMs),
    text
  };
}

export const lostCommand = createLostCommand();
