// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * Why a line is here: the commit that `git blame` gives for it, with that
 * commit's message, and where the line was before. A line that blame follows
 * from somewhere else is a guess by Git, so it is called likely. It only reads.
 */

import { type ParsedBlame, parseBlamePorcelain } from "@/backend/queries/blame";

import { openTrustedRepo, resolveCommit } from "../diffSummary";
import { AgentError, type Answer, printable } from "../envelope";
import { type AgentGit, createAgentGit, describeFailure, readOptional } from "../git";
import { isShallow } from "./briefSections";
import type { Command, CommandContext, CommandInput } from "./types";

export const WHY_TIMEOUT_MS = 30_000;
export const LINE_PAGE = 50;
export const LINE_TEXT_CHARS = 200;
/** Blame only follows a move of enough text, so lines around the asked ones are read too. */
const CONTEXT_LINES = 20;
const BODY_CHARS = 1000;
/** A page stays well under the answer's limit, so that `nextLine` skips nothing. */
const PAGE_BYTES = 40 * 1024;

export type WhyLine = {
  line: number;
  text: string;
  commit: string | null;
  /** The file and line this one had in `commit`. */
  originalPath: string;
  originalLine: number;
  /**
   * Set when the line likely moved or was copied here: the commit that plain
   * blame gives, which put it in this place.
   */
  likelyMovedBy?: string | null;
};

export type WhyCommit = {
  oid: string;
  author: string;
  time: number;
  subject: string;
  body: string;
  /** The version before the change, to ask `why` or `show` about. */
  previous: { commit: string; path: string } | null;
};

export type WhyData = {
  path: string;
  /** Null for the work tree. */
  rev: string | null;
  lines: WhyLine[];
  commits: WhyCommit[];
  nextLine: number | null;
};

type Range = { first: number; last: number };

const lineRange = /^([1-9]\d{0,8})(?:-([1-9]\d{0,8}))?$/;

function readRange(value: unknown): Range {
  const [, first, last] = lineRange.exec(String(value)) ?? [];
  const range = { first: Number(first), last: Number(last ?? first) };
  if (first === undefined || range.last < range.first) {
    throw new AgentError("bad_input", "line is a number or a range, such as 12 or 12-30.");
  }
  return range;
}

function validate(input: CommandInput): void {
  if (input.path === undefined) throw new AgentError("bad_input", "why needs a path.");
  if (input.line === undefined) throw new AgentError("bad_input", "why needs a line.");
  readRange(input.line);
}

async function blame(
  git: AgentGit,
  detect: readonly string[],
  range: Range,
  rev: string | null,
  path: string
): Promise<ParsedBlame> {
  const output = await git([
    "blame",
    "--porcelain",
    "--no-textconv",
    "--encoding=UTF-8",
    ...detect,
    "-L",
    `${range.first},${range.last}`,
    ...(rev === null ? [] : [rev]),
    "--",
    path
  ]);
  return parseBlamePorcelain(output);
}

const uncommitted = /^0+$/;
const committed = (hash: string) => (uncommitted.test(hash) ? null : hash);

function blamedLines(parsed: ParsedBlame) {
  return parsed.hunks.flatMap((hunk) =>
    hunk.lines.map((line) => ({ ...line, commit: hunk.commitHash, path: hunk.filename, hunk }))
  );
}

function cut(value: string, limit: number): string {
  return value.length > limit ? `${value.slice(0, limit)}…` : value;
}

/** The whole messages; blame only has the first lines. */
async function readBodies(git: AgentGit, oids: readonly string[]): Promise<Map<string, string>> {
  const bodies = new Map<string, string>();
  if (oids.length === 0) return bodies;
  const output = await git([
    "log",
    "--no-walk=unsorted",
    "-z",
    "--encoding=UTF-8",
    "--format=%H%x00%b",
    "--end-of-options",
    ...oids
  ]);
  const tokens = output.split("\0");
  for (let i = 0; i + 1 < tokens.length; i += 2) bodies.set(tokens[i], tokens[i + 1].trimEnd());
  return bodies;
}

type Blamed = { found: ParsedBlame; plain: ParsedBlame };

async function readBlame(
  git: AgentGit,
  range: Range,
  rev: string | null,
  path: string
): Promise<Blamed> {
  try {
    // One line more than the page tells whether the range goes on.
    const last = Math.min(range.last, range.first + LINE_PAGE);
    const read = { first: Math.max(1, range.first - CONTEXT_LINES), last: last + CONTEXT_LINES };
    const [found, plain] = await Promise.all([
      blame(git, ["-M", "-C"], read, rev, path),
      blame(git, [], read, rev, path)
    ]);
    return { found, plain };
  } catch (error: unknown) {
    const reason = describeFailure(error);
    // Git's own words for a path or a line that is not there; `LC_ALL=C` keeps them English.
    const asked = /has only \d+ lines|no such path|no such ref|cannot stat|Cannot lstat/i;
    throw new AgentError(asked.test(reason) ? "bad_input" : "failed", reason);
  }
}

async function collect(git: AgentGit, { found, plain }: Blamed, range: Range, limits: string[]) {
  const before = new Map(blamedLines(plain).map((line) => [line.finalLine, line.commit]));
  const last = Math.min(range.last, range.first + LINE_PAGE);
  const all = blamedLines(found).filter(
    (line) => line.finalLine >= range.first && line.finalLine <= last
  );
  if (all.length === 0) {
    throw new AgentError("bad_input", `The file has no line ${range.first}.`);
  }
  if (all.some((line) => line.content.includes("\0"))) {
    throw new AgentError("failed", "A binary file has no lines to explain.");
  }
  const bodies = await readBodies(git, [
    ...new Set(all.map((line) => line.commit).filter((hash) => !uncommitted.test(hash)))
  ]);
  const lines: WhyLine[] = [];
  const commits = new Map<string, WhyCommit>();
  let bytes = 0;
  for (const entry of all.slice(0, LINE_PAGE)) {
    const moved = before.get(entry.finalLine);
    const line: WhyLine = {
      line: entry.finalLine,
      text: cut(entry.content, LINE_TEXT_CHARS),
      commit: committed(entry.commit),
      originalPath: entry.path,
      originalLine: entry.origLine,
      ...(moved === undefined || moved === entry.commit ? {} : { likelyMovedBy: committed(moved) })
    };
    let commit: WhyCommit | undefined;
    const meta = found.commits[entry.commit];
    if (!uncommitted.test(entry.commit) && !commits.has(entry.commit)) {
      const { previous } = entry.hunk;
      commit = {
        oid: entry.commit,
        author: meta.author,
        time: meta.authorTime,
        subject: meta.summary,
        body: cut(bodies.get(entry.commit) ?? "", BODY_CHARS),
        previous: previous === null ? null : { commit: previous.hash, path: previous.path }
      };
    }
    bytes += Buffer.byteLength(JSON.stringify([line, commit ?? null]), "utf8");
    if (lines.length > 0 && bytes > PAGE_BYTES) break;
    lines.push(line);
    if (commit !== undefined) commits.set(commit.oid, commit);
  }
  const more = lines.length < all.length;
  const nextLine = more ? all[lines.length].finalLine : null;
  if (more) limits.push(`lines: cut, more from line ${nextLine}`);
  if (lines.some((line) => line.likelyMovedBy !== undefined)) {
    limits.push("moved or copied lines are a likeness Git found, not a record");
  }
  if (lines.some((line) => line.commit === null)) {
    limits.push("some lines are not committed yet, so no commit explains them");
  }
  return { lines, commits: [...commits.values()], nextLine };
}

async function why(context: CommandContext, input: CommandInput): Promise<Answer> {
  const { repo } = await openTrustedRepo(context, input.repo);
  const git = createAgentGit(context.gitBinary, repo.root, WHY_TIMEOUT_MS);
  const path = String(input.path);
  let rev: string | null = null;
  if (typeof input.rev === "string") rev = await resolveCommit(git, input.rev);
  else if (repo.bare) rev = await resolveCommit(git, "HEAD");
  const limits: string[] = [];
  if (await isShallow(git)) {
    limits.push("shallow clone: older commits are missing, so lines can stop at the boundary");
  }
  if ((await readOptional(git, ["config", "--get-all", "blame.ignoreRevsFile"])) !== null) {
    limits.push("blame.ignoreRevsFile is set: the commits it lists are skipped");
  }
  const range = readRange(input.line);
  const blamed = await readBlame(git, range, rev, path);
  const data: WhyData = { path, rev, ...(await collect(git, blamed, range, limits)) };
  return { repo: { root: repo.root, commonDir: repo.commonDir }, data, limits };
}

// ---- Text -----------------------------------------------------------------

function lineText(line: WhyLine, path: string): string {
  const origin =
    line.originalPath === path && line.originalLine === line.line
      ? ""
      : ` (${printable(line.originalPath)}:${line.originalLine})`;
  const moved =
    line.likelyMovedBy === undefined
      ? ""
      : ` [likely moved here by ${line.likelyMovedBy?.slice(0, 10) ?? "an uncommitted change"}]`;
  const code = printable(line.text.replace(/\r$/, "").replaceAll("\t", "    "));
  return `  ${line.line} ${line.commit?.slice(0, 10) ?? "uncommitted"}${origin}${moved}| ${code}`;
}

function commitText(commit: WhyCommit): string[] {
  const { previous } = commit;
  return [
    `${commit.oid} ${new Date(commit.time * 1000).toISOString()} ${printable(commit.author)}`,
    `  ${printable(commit.subject)}`,
    ...(commit.body === "" ? [] : commit.body.split("\n").map((line) => `  ${printable(line)}`)),
    ...(previous === null ? [] : [`  before: ${previous.commit} ${printable(previous.path)}`])
  ];
}

function text(value: unknown): string[] {
  const data = value as WhyData;
  return [
    `${printable(data.path)} at ${data.rev ?? "the work tree"}`,
    ...data.lines.map((line) => lineText(line, data.path)),
    ...data.commits.flatMap(commitText),
    ...(data.nextLine === null ? [] : [`more: --line ${data.nextLine}`])
  ];
}

export const whyCommand: Command = {
  name: "why",
  summary: "Why lines are here: the commits behind them, their messages and where they came from",
  input: {
    repo: { type: "string", description: "A folder of the repository (default: here)" },
    path: { type: "string", description: "The file, from the top folder" },
    line: { type: "string", description: "A line or a range, such as 12 or 12-30" },
    rev: { type: "string", description: "The revision (default: the work tree)" }
  },
  positional: "path",
  mcp: true,
  validate,
  run: why,
  text
};
