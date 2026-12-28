// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * The size-limited diff behind `diff` and `show`: first the files with their
 * line counts, then one file's hunks a page at a time. It pages well under the
 * envelope's own limit, which would cut lists without a way to ask for the rest.
 */

import { createHash } from "node:crypto";
import * as fs from "node:fs";
import * as path from "node:path";

import { parseDiffFileChanges, splitNulTerminatedFields } from "@/backend/queries/diffFileChanges";

import { isPartialClone } from "./commands/briefSections";
import type { CommandContext } from "./commands/types";
import { AgentError, printable, TEXT_LIMIT_CHARS } from "./envelope";
import { type AgentGit, createAgentGit, readOptional } from "./git";
import { type AgentRepo, resolveRepo } from "./repo";
import { isTrusted } from "./trust";

export const FILE_PAGE = 200;
export const PAGE_LINES = 400;
export const PAGE_BYTES = 32 * 1024;
export const UNTRACKED_LIMIT_BYTES = 1024 * 1024;
/** Above this many changed lines, moved blocks are looked for in one file only. */
export const MOVED_SCAN_LINES = 20_000;
/** A moved block is this many lines with this many letters and digits, or more. */
const MOVED_BLOCK_LINES = 3;
const MOVED_BLOCK_ALNUM = 20;

export type FileEntry = {
  path: string;
  /** The old path of a renamed file. */
  from?: string;
  /** Git's status letter, `U` for a conflict, `?` for an untracked file. */
  status: string;
  additions: number | null;
  deletions: number | null;
  binary?: true;
  /** Why the hunks are left out unless `full` is given, judged by the name. */
  collapsed?: "lock file" | "likely generated";
  /** More changed lines than one page holds. */
  large?: true;
};

export type Hunk = {
  header: string;
  /** The first part of this hunk was on an earlier page. */
  continued: boolean;
  lines: string[];
  /** Ranges of `lines`, counted from 1, that likely only moved. */
  likelyMoved: { from: number; to: number }[];
};

export type Comparison = {
  kind: "work tree" | "staged" | "revisions" | "commit";
  from: string | null;
  to: string | null;
};

export type DiffData = {
  comparison: Comparison;
  commit?: unknown;
  totals?: { files: number; additions: number; deletions: number };
  files?: FileEntry[];
  file?: FileEntry;
  hunks?: Hunk[];
  nextCursor: string | null;
};

/**
 * What is compared, as one of Git's plumbing commands: unlike `git diff`,
 * they never write the index to refresh it.
 */
export type DiffSource = {
  comparison: Comparison;
  command: "diff-files" | "diff-index" | "diff-tree";
  revisions: readonly string[];
  /** Whether untracked files belong to the comparison. */
  untracked: boolean;
};

export type DiffRequest = { path?: string; cursor?: string; full: boolean };

export async function openTrustedRepo(
  context: CommandContext,
  start: unknown
): Promise<{ repo: AgentRepo; git: AgentGit }> {
  const folder = path.resolve(context.cwd, typeof start === "string" ? start : ".");
  const repo = await resolveRepo(folder, context.gitBinary);
  if (!isTrusted(repo.commonDir)) {
    throw new AgentError(
      "untrusted",
      `This repository is not trusted: ${repo.root}. A person can allow it with: ggl trust`
    );
  }
  return { repo, git: createAgentGit(context.gitBinary, repo.root) };
}

const objectId = /^[0-9a-f]{40}(?:[0-9a-f]{24})?$/;

/** The full ID of the commit a revision names. */
export async function resolveCommit(git: AgentGit, revision: string): Promise<string> {
  const args = ["rev-parse", "--verify", "-q", "--end-of-options", `${revision}^{commit}`];
  const found = (await git(args).catch(() => "")).trim();
  // `^name` excludes commits: Git accepts it and answers with the `^` kept.
  if (!objectId.test(found)) throw new AgentError("bad_input", `Not a commit: ${revision}`);
  return found;
}

/** The empty tree of each object format, which Git knows without storing it. */
const EMPTY_TREE: Readonly<Record<string, string>> = {
  sha1: "4b825dc642cb6eb9a060e54bf8d69288fbee4904",
  sha256: "6ef19b41225c5369f1c104d45d8d85efa9b057b53b14b4b9b939dd74decc5321"
};

export async function emptyTree(git: AgentGit): Promise<string> {
  return EMPTY_TREE[(await git(["rev-parse", "--show-object-format"])).trim()];
}

const ALGORITHMS = ["myers", "minimal", "patience", "histogram", "default"];

type Settings = {
  /** A partial clone may lack the contents that finding renames reads. */
  partial: boolean;
  /** The user's `diff.algorithm`, which plumbing does not read by itself. */
  algorithm: string | null;
};

function diffArgs(source: DiffSource, settings: Settings, extra: readonly string[]): string[] {
  const { algorithm } = settings;
  return [
    source.command,
    "--no-ext-diff",
    "--no-textconv",
    "--no-color",
    "--no-relative",
    "--submodule=short",
    // A submodule's work tree has its own configuration: stay out of it.
    "--ignore-submodules=dirty",
    settings.partial ? "--no-renames" : "--find-renames",
    ...(algorithm === null ? [] : [`--diff-algorithm=${algorithm}`]),
    ...(source.command === "diff-tree" ? ["-r"] : []),
    ...extra,
    ...source.revisions,
    "--"
  ];
}

function patchArgs(source: DiffSource, settings: Settings): string[] {
  // `--cc` only changes how a conflicted file is shown.
  const combined = source.command === "diff-files" ? ["--cc"] : [];
  return diffArgs(source, settings, ["-p", "--unified=3", "--inter-hunk-context=0", ...combined]);
}

export async function readSettings(git: AgentGit, limits: string[]): Promise<Settings> {
  // An unknown answer counts as partial: that reads less, never more.
  const partial = await isPartialClone(git).catch(() => true);
  if (partial) {
    limits.push("partial clone: missing objects were not fetched; renames are not detected");
  }
  const set = (await readOptional(git, ["config", "--get", "diff.algorithm"]))?.trim() ?? "";
  return { partial, algorithm: ALGORITHMS.includes(set) ? set : null };
}

function blobId(content: Buffer, length: number): string {
  return createHash(length === 40 ? "sha1" : "sha256")
    .update(`blob ${content.length}\0`)
    .update(content)
    .digest("hex");
}

/**
 * The files Git lists only because their time or size on disk is not what the
 * index remembers: their mode and content are what is staged.
 */
async function unchangedFiles(
  git: AgentGit,
  root: string,
  source: DiffSource,
  settings: Settings,
  candidates: ReadonlySet<string>
): Promise<Set<string>> {
  const unchanged = new Set<string>();
  if (source.command !== "diff-files" || candidates.size === 0) return unchanged;
  const raw = splitNulTerminatedFields(
    await git(diffArgs(source, settings, ["--raw", "--no-abbrev", "--diff-filter=M", "-z"]))
  );
  const regular: { file: string; staged: string }[] = [];
  for (let i = 0; i + 1 < raw.length; i += 2) {
    const [oldMode, newMode, staged] = raw[i].slice(1).split(" ");
    const file = raw[i + 1];
    if (!candidates.has(file) || oldMode !== newMode) continue;
    if (oldMode.startsWith("100")) {
      regular.push({ file, staged });
    } else if (oldMode === "120000") {
      // `hash-object` would follow the link.
      const target = fs.readlinkSync(path.join(root, file), { encoding: "buffer" });
      if (blobId(target, staged.length) === staged) unchanged.add(file);
    }
  }
  for (let i = 0; i < regular.length; i += 100) {
    const some = regular.slice(i, i + 100);
    const ids = (await git(["hash-object", "--", ...some.map(({ file }) => file)])).split("\n");
    some.forEach(({ file, staged }, index) => {
      if (ids[index]?.trim() === staged) unchanged.add(file);
    });
  }
  return unchanged;
}

const LOCK_FILES = new Set([
  "bun.lock",
  "bun.lockb",
  "cargo.lock",
  "composer.lock",
  "flake.lock",
  "gemfile.lock",
  "go.sum",
  "gradle.lockfile",
  "mix.lock",
  "npm-shrinkwrap.json",
  "package-lock.json",
  "packages.lock.json",
  "pipfile.lock",
  "pnpm-lock.yaml",
  "podfile.lock",
  "poetry.lock",
  "pubspec.lock",
  "uv.lock",
  "yarn.lock"
]);

const GENERATED_SUFFIXES = [
  ".min.js",
  ".min.css",
  ".js.map",
  ".css.map",
  ".snap",
  ".pb.go",
  "_pb2.py",
  ".g.dart"
];

export function collapseReason(file: string): FileEntry["collapsed"] {
  const name = file.slice(file.lastIndexOf("/") + 1).toLowerCase();
  if (LOCK_FILES.has(name)) return "lock file";
  return GENERATED_SUFFIXES.some((suffix) => name.endsWith(suffix))
    ? "likely generated"
    : undefined;
}

function entry(
  file: Pick<FileEntry, "path" | "from" | "status" | "additions" | "deletions">
): FileEntry {
  const collapsed = collapseReason(file.path);
  return { ...file, ...(collapsed === undefined ? {} : { collapsed }) };
}

/** Every file of the comparison: tracked ones as Git orders them, then untracked. */
export async function readFiles(
  git: AgentGit,
  root: string,
  source: DiffSource,
  settings: Settings
): Promise<FileEntry[]> {
  const list = async (args: readonly string[]) => splitNulTerminatedFields(await git(args));
  const tracked = ["--diff-filter=AMDRT", "-z"];
  const [names, counts, conflicts, others] = await Promise.all([
    list(diffArgs(source, settings, ["--name-status", ...tracked])),
    list(diffArgs(source, settings, ["--numstat", ...tracked])),
    list(diffArgs(source, settings, ["--diff-filter=U", "--name-only", "-z"])),
    source.untracked ? list(["ls-files", "--others", "--exclude-standard", "-z"]) : []
  ]);
  const conflicted = new Set(conflicts);
  const parsed = parseDiffFileChanges(names, counts).filter(
    (change) => !conflicted.has(change.newFilePath)
  );
  const uncounted = parsed.filter(
    (change) => change.type === "M" && !change.additions && !change.deletions
  );
  const candidates = new Set(uncounted.map((change) => change.newFilePath));
  const unchanged = await unchangedFiles(git, root, source, settings, candidates);
  const changed = parsed
    .filter((change) => !unchanged.has(change.newFilePath))
    .map((change) => {
      const file = entry({
        path: change.newFilePath,
        ...(change.type === "R" ? { from: change.oldFilePath } : {}),
        status: change.type,
        additions: change.additions,
        deletions: change.deletions
      });
      if (change.additions === null) file.binary = true;
      else if (change.additions + (change.deletions ?? 0) > PAGE_LINES) file.large = true;
      return file;
    });
  const bare = (file: string, status: string) =>
    entry({ path: file, status, additions: null, deletions: null });
  return [
    ...[...conflicted].map((file) => bare(file, "U")),
    ...changed,
    ...others.map((file) => bare(file, "?"))
  ];
}

type RawHunk = { header: string; lines: string[] };

export function parseHunks(patch: string): RawHunk[] {
  const lines = patch.split("\n");
  if (lines.at(-1) === "") lines.pop();
  const hunks: RawHunk[] = [];
  let open: RawHunk | null = null;
  for (const line of lines) {
    if (line.startsWith("@@")) {
      open = { header: line, lines: [] };
      hunks.push(open);
    } else if (line.startsWith("diff ") || line.startsWith("* ")) {
      open = null;
    } else {
      open?.lines.push(line);
    }
  }
  return hunks;
}

/** Runs of removed or of added lines, as places in a hunk's lines. */
function runsOf(lines: readonly string[], sign: "+" | "-"): number[][] {
  const runs: number[][] = [];
  let run: number[] = [];
  lines.forEach((line, index) => {
    if (line.startsWith(sign)) {
      run.push(index);
    } else if (run.length > 0) {
      runs.push(run);
      run = [];
    }
  });
  if (run.length > 0) runs.push(run);
  return runs;
}

/** Each window of a run that is big enough to mean something when it turns up twice. */
function windowsOf(lines: readonly string[], run: readonly number[]) {
  return run.slice(MOVED_BLOCK_LINES - 1).flatMap((_, start) => {
    const places = run.slice(start, start + MOVED_BLOCK_LINES);
    const key = places.map((place) => lines[place].slice(1)).join("\n");
    const letters = key.match(/[\p{L}\p{N}]/gu)?.length ?? 0;
    return letters < MOVED_BLOCK_ALNUM ? [] : [{ key, places }];
  });
}

/**
 * For each hunk, the lines that are in a removed block and also in an added
 * one. Git's `--color-moved` cannot be parsed, so this compares the blocks.
 */
export function movedLines(
  shown: readonly RawHunk[],
  everywhere: readonly RawHunk[]
): Set<number>[] {
  const keys = (sign: "+" | "-") =>
    new Set(
      everywhere.flatMap((hunk) =>
        runsOf(hunk.lines, sign).flatMap((run) =>
          windowsOf(hunk.lines, run).map((window) => window.key)
        )
      )
    );
  const sides = [
    { sign: "-" as const, other: keys("+") },
    { sign: "+" as const, other: keys("-") }
  ];
  return shown.map((hunk) => {
    const moved = new Set<number>();
    for (const { sign, other } of sides) {
      const windows = runsOf(hunk.lines, sign).flatMap((run) => windowsOf(hunk.lines, run));
      for (const window of windows) {
        if (other.has(window.key)) for (const place of window.places) moved.add(place);
      }
    }
    return moved;
  });
}

function ranges(moved: ReadonlySet<number>, start: number, end: number): Hunk["likelyMoved"] {
  const found: Hunk["likelyMoved"] = [];
  for (let place = start; place < end; place++) {
    if (!moved.has(place)) continue;
    const line = place - start + 1;
    const last = found.at(-1);
    if (last?.to === line - 1) last.to = line;
    else found.push({ from: line, to: line });
  }
  return found;
}

/** What one line adds to the JSON answer, with the envelope's cuts and escapes. */
function lineCost(line: string): number {
  const cut = line.slice(0, TEXT_LIMIT_CHARS);
  const escaped = cut.match(/[\p{Cc}\p{Cf}]/gu)?.length ?? 0;
  return Buffer.byteLength(JSON.stringify(cut), "utf8") + 6 * escaped + 1;
}

export function pageHunks(
  hunks: readonly RawHunk[],
  moved: readonly Set<number>[],
  offset: number
): { hunks: Hunk[]; next: number; total: number } {
  const page: Hunk[] = [];
  let before = 0;
  let next = offset;
  let count = 0;
  let bytes = 0;
  let full = false;
  hunks.forEach((hunk, index) => {
    const start = Math.max(offset - before, 0);
    before += hunk.lines.length;
    if (full || start >= hunk.lines.length) return;
    let end = start;
    bytes += lineCost(hunk.header);
    while (end < hunk.lines.length) {
      const cost = lineCost(hunk.lines[end]);
      // A page always takes one line, so that the cursor moves on.
      full = count > 0 && (count >= PAGE_LINES || bytes + cost > PAGE_BYTES);
      if (full) break;
      bytes += cost;
      count++;
      end++;
    }
    if (end === start) return;
    next += end - start;
    page.push({
      header: hunk.header,
      continued: start > 0,
      lines: hunk.lines.slice(start, end),
      likelyMoved: ranges(moved[index], start, end)
    });
  });
  return { hunks: page, next, total: before };
}

function digest(content: string): string {
  return createHash("sha256").update(content).digest("hex").slice(0, 12);
}

/** A cursor is a place and what it was a place in, so a changed diff is noticed. */
function readCursor(cursor: string | undefined, content: string): number {
  if (cursor === undefined) return 0;
  const [, place, of] = /^(\d{1,9}):([0-9a-f]{12})$/.exec(cursor) ?? [];
  if (place === undefined) throw new AgentError("bad_input", "Not a cursor of this command.");
  if (of !== digest(content)) {
    throw new AgentError("bad_input", "The diff changed since this cursor; ask again without it.");
  }
  return Number(place);
}

function fileList(
  files: readonly FileEntry[],
  cursor: string | undefined,
  limits: string[]
): Pick<DiffData, "totals" | "files" | "nextCursor"> {
  const content = JSON.stringify(files);
  const offset = readCursor(cursor, content);
  let end = offset;
  let bytes = 0;
  while (end < files.length && end - offset < FILE_PAGE) {
    bytes += Buffer.byteLength(JSON.stringify(files[end]), "utf8");
    if (end > offset && bytes > PAGE_BYTES) break;
    end++;
  }
  const more = end < files.length;
  if (more || offset > 0) {
    limits.push(`files: ${offset + 1} to ${end} of ${files.length} shown`);
  }
  const sum = (key: "additions" | "deletions") =>
    files.reduce((total, file) => total + (file[key] ?? 0), 0);
  return {
    totals: { files: files.length, additions: sum("additions"), deletions: sum("deletions") },
    files: files.slice(offset, end),
    nextCursor: more ? `${end}:${digest(content)}` : null
  };
}

function inside(root: string, folder: string): boolean {
  const relative = path.relative(fs.realpathSync.native(root), fs.realpathSync.native(folder));
  return relative.split(path.sep)[0] !== ".." && !path.isAbsolute(relative);
}

/** An untracked file as the hunk that adding it would make. */
function untrackedHunks(root: string, file: FileEntry, limits: string[]): RawHunk[] {
  const full = path.join(root, file.path);
  // A junction can lead Git, and so this path, out of the work tree.
  if (!inside(root, path.dirname(full))) {
    limits.push("untracked file: it is outside the work tree; not read");
    return [];
  }
  const stats = fs.lstatSync(full);
  let content: string;
  if (stats.isSymbolicLink()) {
    limits.push("symbolic link: its target is shown, not followed");
    content = fs.readlinkSync(full);
  } else if (!stats.isFile()) {
    limits.push("a folder or nested repository: not read");
    return [];
  } else if (stats.size > UNTRACKED_LIMIT_BYTES) {
    file.large = true;
    limits.push("untracked file over 1 MiB: not read");
    return [];
  } else {
    content = fs.readFileSync(full, "utf8");
    if (content.includes("\0")) {
      file.binary = true;
      return [];
    }
  }
  const lines = content.split("\n");
  if (lines.at(-1) === "") lines.pop();
  if (lines.length === 0) return [];
  return [{ header: `@@ -0,0 +1,${lines.length} @@`, lines: lines.map((line) => `+${line}`) }];
}

async function movedScan(
  git: AgentGit,
  source: DiffSource,
  settings: Settings,
  files: readonly FileEntry[],
  shown: readonly RawHunk[],
  limits: string[]
): Promise<readonly RawHunk[]> {
  const changed = files.reduce(
    (total, file) => total + (file.additions ?? 0) + (file.deletions ?? 0),
    0
  );
  if (changed > MOVED_SCAN_LINES) {
    limits.push("moved blocks: looked for in this file only; the whole diff is too large");
    return shown;
  }
  if (files.some((file) => file.status === "?")) {
    limits.push("moved blocks: other untracked files were not compared");
  }
  return [...shown, ...parseHunks(await git(patchArgs(source, settings)))];
}

async function oneFile(
  git: AgentGit,
  repo: AgentRepo,
  source: DiffSource,
  settings: Settings,
  files: readonly FileEntry[],
  request: DiffRequest & { path: string },
  limits: string[]
): Promise<Pick<DiffData, "file" | "hunks" | "nextCursor">> {
  const found =
    files.find((file) => file.path === request.path) ??
    files.find((file) => file.from === request.path);
  if (found === undefined) {
    throw new AgentError("bad_input", `Not a changed file: ${request.path}`);
  }
  const file = { ...found };
  if (file.collapsed !== undefined && !request.full) {
    limits.push(`${file.collapsed}: hunks left out; ask with full to see them`);
    return { file, hunks: [], nextCursor: null };
  }
  let hunks: RawHunk[];
  if (file.status === "?") {
    hunks = untrackedHunks(repo.root, file, limits);
  } else {
    const names = file.from === undefined ? [file.path] : [file.from, file.path];
    const specs = names.map((name) => `:(literal)${name}`);
    hunks = parseHunks(await git([...patchArgs(source, settings), ...specs]));
  }
  if (file.binary) limits.push("binary file: no text shown");
  if (hunks.some((hunk) => hunk.lines.some((line) => line.includes("\uFFFD")))) {
    limits.push("some bytes are not UTF-8 and are shown as U+FFFD");
  }
  const content = JSON.stringify(hunks);
  const offset = readCursor(request.cursor, content);
  const everywhere =
    hunks.length === 0 ? [] : await movedScan(git, source, settings, files, hunks, limits);
  const page = pageHunks(hunks, movedLines(hunks, everywhere), offset);
  const more = page.next < page.total;
  if (more || offset > 0) {
    limits.push(`hunk lines: ${offset + 1} to ${page.next} of ${page.total} shown`);
  }
  return { file, hunks: page.hunks, nextCursor: more ? `${page.next}:${digest(content)}` : null };
}

export async function readDiff(
  git: AgentGit,
  repo: AgentRepo,
  source: DiffSource,
  request: DiffRequest,
  limits: string[]
): Promise<DiffData> {
  const settings = await readSettings(git, limits);
  const files = await readFiles(git, repo.root, source, settings);
  const { comparison } = source;
  if (request.path === undefined) {
    return { comparison, ...fileList(files, request.cursor, limits) };
  }
  const wanted = { ...request, path: request.path };
  return { comparison, ...(await oneFile(git, repo, source, settings, files, wanted, limits)) };
}

/** The request fields `diff` and `show` share. */
export const requestFields = {
  repo: { type: "string", description: "A folder of the repository (default: here)" },
  path: {
    type: "string",
    description: "One changed file, from the root of the repository: show its hunks"
  },
  cursor: { type: "string", description: "`nextCursor` of the last answer, for what comes next" },
  full: { type: "boolean", description: "With path: also show a lock or generated file's hunks" }
} as const;

export function readRequest(input: Readonly<Record<string, string | boolean | undefined>>) {
  return {
    path: typeof input.path === "string" ? input.path : undefined,
    cursor: typeof input.cursor === "string" ? input.cursor : undefined,
    full: input.full === true
  };
}

export function checkRequest(input: Readonly<Record<string, string | boolean | undefined>>): void {
  if (input.full === true && input.path === undefined) {
    throw new AgentError("bad_input", "full needs path.");
  }
}

function fileLine(file: FileEntry): string {
  let counts = `+${file.additions} -${file.deletions}`;
  if (file.binary) counts = "binary";
  else if (file.additions === null) counts = "not counted";
  const from = file.from === undefined ? "" : ` (from ${printable(file.from)})`;
  const marks = [file.collapsed, file.large ? "large" : undefined]
    .filter((mark) => mark !== undefined)
    .map((mark) => ` [${mark}]`);
  return `  ${file.status} ${counts} ${printable(file.path)}${from}${marks.join("")}`;
}

/** Tabs and a Windows line end are part of code, not something to mark as unsafe. */
function codeLine(line: string): string {
  return `  ${printable(line.replace(/\r$/, "").replaceAll("\t", "    "))}`;
}

function hunkLines(hunk: Hunk): string[] {
  const moved = hunk.likelyMoved.map(({ from, to }) => `${from}-${to}`).join(", ");
  return [
    `${printable(hunk.header)}${hunk.continued ? " (continued)" : ""}`,
    ...(moved === "" ? [] : [`  likely moved: lines ${moved} of this part`]),
    ...hunk.lines.map(codeLine)
  ];
}

export function diffText(data: DiffData): string[] {
  const { comparison, totals, file, nextCursor } = data;
  const ends = comparison.from === null ? "" : `: ${comparison.from} to ${comparison.to}`;
  return [
    `compared: ${comparison.kind}${ends}`,
    ...(totals === undefined
      ? []
      : [`files: ${totals.files}, +${totals.additions} -${totals.deletions}`]),
    ...(data.files ?? []).map(fileLine),
    ...(file === undefined ? [] : [fileLine(file)]),
    ...(data.hunks ?? []).flatMap(hunkLines),
    ...(nextCursor === null ? [] : [`more: --cursor ${nextCursor}`])
  ];
}
