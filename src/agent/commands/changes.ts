// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * What changed since the caller's last call: refs, commits, the files between
 * the two HEADs, and of the uncommitted work only the hunks that are new,
 * changed or gone. The token of each answer names what the caller has seen.
 */

import { createHash } from "node:crypto";
import * as fs from "node:fs";
import * as path from "node:path";

import { parseDiffFileChanges, splitNulTerminatedFields } from "@/backend/queries/diffFileChanges";

import { baseRanges, readUncommitted } from "../changeSets";
import { emptyTree, openTrustedRepo, parseHunks } from "../diffSummary";
import { AgentError, ANSWER_LIMIT_BYTES, type Answer, answerBytes, printable } from "../envelope";
import { type AgentGit, readOptional } from "../git";
import type { AgentRepo } from "../repo";
import {
  type Area,
  cacheDir,
  compareFiles,
  type FileChange,
  isToken,
  loadSnapshot,
  type Snapshot,
  type State,
  type StoredFile,
  type StoredHunk,
  type StoredRef,
  saveSnapshot,
  seenFiles
} from "../snapshots";
import { isPartialClone, isShallow, readHead } from "./briefSections";
import type { Command, CommandContext, CommandInput } from "./types";

/** Refs kept in a snapshot; above this they are not compared. */
export const REF_STORE_LIMIT = 20_000;
export const REF_LIMIT = 100;
export const NEW_COMMIT_LIMIT = 50;
export const COMMITTED_FILE_LIMIT = 100;
export const UNCOMMITTED_FILE_LIMIT = 100;
/** Uncommitted files whose hunks are read; the rest are compared by content. */
export const HUNK_FILE_LIMIT = 200;
/** Hunks listed for one file; `more` counts the others. */
export const HUNKS_PER_FILE_LIMIT = 50;
export const LINE_BUDGET_BYTES = 24 * 1024;
// The lists of history get a fixed part of the answer, the uncommitted files the rest.
const REF_BYTES = 16 * 1024;
const COMMIT_BYTES = 16 * 1024;
const COMMITTED_BYTES = 10 * 1024;
/** Kept free for the token, the dates and the limits that are still to come. */
const RESERVE_BYTES = 4 * 1024;
const NAMED_UNREAD_FILES = 5;
const RECORDED_FILE_LIMIT = 5000;
const HASHED_FILE_BYTES = 1024 * 1024;
/** Above this many changed refs, new commits are looked for on HEAD only. */
const CHANGED_REF_LIMIT = 100;
const REWRITE_CHECK_LIMIT = 50;
const FIRST_COMMIT_LIMIT = 10;
const AT_ONCE = 4;
const PATHS_PER_CALL = 100;

export type RefChange = {
  name: string;
  /** `current` in a full answer, which has nothing to compare with. */
  change: "current" | "new" | "moved" | "rewritten" | "gone";
  from?: string;
  to?: string;
  /** Commits of the old tip that a rewrite left behind. */
  dropped?: number;
};

export type NewCommit = { oid: string; author: string; time: number; subject: string };

export type CommittedFile = { path: string; status: string; from?: string };

export type HunkReport = {
  state: State;
  /** The first line in the base: HEAD for staged work, the index for unstaged. */
  at: number;
  lines?: string[];
};

export type UncommittedFile = {
  path: string;
  from?: string;
  area: Area;
  state: State;
  hunks: HunkReport[];
  /** Changed hunks of this file that are not listed. */
  more?: number;
};

export type Head = { branch: string | null; oid: string | null };

export type ChangesData = {
  token: string;
  /** Why everything is listed, or null when this is a comparison. */
  full: string | null;
  since: string | null;
  head: { from: Head | null; to: Head };
  refs: RefChange[];
  commits: NewCommit[];
  /** Files that differ between the HEAD of the last call and this one. */
  committed: CommittedFile[];
  uncommitted: UncommittedFile[];
};

type Session = {
  repo: AgentRepo;
  git: AgentGit;
  renames: boolean;
  head: Head;
  shallow: boolean;
  limits: string[];
};

/** The first items of a list that fit in `room` bytes of the answer. */
function fitting<T>(items: readonly T[], room: number): T[] {
  let left = room;
  let count = 0;
  while (count < items.length) {
    left -= answerBytes(items[count]) + 1;
    if (left < 0) break;
    count++;
  }
  return items.slice(0, count);
}

// ---- Refs -------------------------------------------------------------------

async function readRefs(session: Session): Promise<Record<string, StoredRef> | null> {
  const output = await session.git([
    "for-each-ref",
    "--format=%(refname)%00%(objectname)%00%(objecttype)%00%(*objectname)%00%(*objecttype)",
    "refs/heads",
    "refs/remotes",
    "refs/tags",
    "refs/stash"
  ]);
  const lines = output.split("\n").filter(Boolean);
  if (lines.length > REF_STORE_LIMIT) {
    session.limits.push(`refs: more than ${REF_STORE_LIMIT}; not compared`);
    return null;
  }
  return Object.fromEntries(
    lines.map((line) => {
      const [name, oid, type, peeled, peeledType] = line.split("\0");
      let commit: string | null = null;
      if (type === "commit") commit = oid;
      else if (peeledType === "commit") commit = peeled;
      return [name, { oid, commit }];
    })
  );
}

function refChanges(
  before: Readonly<Record<string, StoredRef>>,
  now: Readonly<Record<string, StoredRef>>
): RefChange[] {
  const changes: RefChange[] = [];
  for (const [name, ref] of Object.entries(now)) {
    const old = Object.hasOwn(before, name) ? before[name] : undefined;
    if (old === undefined) changes.push({ name, change: "new", to: ref.oid });
    else if (old.oid !== ref.oid) {
      changes.push({ name, change: "moved", from: old.oid, to: ref.oid });
    }
  }
  for (const [name, old] of Object.entries(before)) {
    if (!Object.hasOwn(now, name)) changes.push({ name, change: "gone", from: old.oid });
  }
  return changes.sort((a, b) => a.name.localeCompare(b.name, "en"));
}

/** A branch that no longer holds its old tip was rewritten. */
async function markRewritten(session: Session, changes: RefChange[]): Promise<void> {
  const moved = changes.filter(
    (ref) => ref.change === "moved" && /^refs\/(heads|remotes)\//.test(ref.name)
  );
  if (moved.length > REWRITE_CHECK_LIMIT) {
    session.limits.push(`rewrites: checked for ${REWRITE_CHECK_LIMIT} moved branches`);
  }
  for (const ref of moved.slice(0, REWRITE_CHECK_LIMIT)) {
    const [from, to] = [String(ref.from), String(ref.to)];
    try {
      const kept = await readOptional(session.git, ["merge-base", "--is-ancestor", from, to]);
      if (kept !== null) continue;
      // With history cut off, only going back to an older commit is certain.
      if (
        session.shallow &&
        (await readOptional(session.git, ["merge-base", "--is-ancestor", to, from])) === null
      ) {
        session.limits.push(`${ref.name}: shown as moved; a rewrite could not be checked`);
        continue;
      }
      ref.change = "rewritten";
      ref.dropped = Number(await session.git(["rev-list", "--count", `${to}..${from}`]));
    } catch {
      session.limits.push(`${ref.name}: the old tip is gone; a rewrite could not be checked`);
    }
  }
}

// ---- Commits ----------------------------------------------------------------

async function logCommits(git: AgentGit, args: readonly string[]): Promise<NewCommit[]> {
  const output = await git([
    "log",
    "-z",
    "--encoding=UTF-8",
    "--format=%H%x00%an%x00%ct%x00%s",
    ...args
  ]);
  const fields = output.split("\0");
  const commits: NewCommit[] = [];
  for (let i = 0; i + 3 < fields.length; i += 4) {
    commits.push({
      oid: fields[i],
      author: fields[i + 1],
      time: Number(fields[i + 2]),
      subject: fields[i + 3]
    });
  }
  return commits;
}

/** Leaves the given refs out of `--branches`, `--tags` or `--remotes`. */
function unchangedTips(changed: ReadonlySet<string>): string[] {
  return (["heads", "tags", "remotes"] as const).flatMap((kind) => {
    const prefix = `refs/${kind}/`;
    const left = [...changed]
      .filter((name) => name.startsWith(prefix))
      .map((name) => `--exclude=${name.slice(prefix.length)}`);
    return [...left, kind === "heads" ? "--branches" : `--${kind}`];
  });
}

/** Commits that some ref or HEAD reaches now and none reached at the last call. */
async function newCommits(
  session: Session,
  old: Snapshot,
  refs: Snapshot["refs"],
  changes: readonly RefChange[]
): Promise<NewCommit[]> {
  // The stash's commits are not history.
  const changed = changes.filter((ref) => ref.name !== "refs/stash");
  const compared = old.refs !== null && refs !== null && changed.length <= CHANGED_REF_LIMIT;
  if (!compared) session.limits.push("new commits: looked for on HEAD only");
  const commitOf = (list: Snapshot["refs"], name: string) => list?.[name]?.commit ?? null;
  const tips = [
    session.head.oid,
    ...(compared
      ? changed.filter((ref) => ref.change !== "gone").map((ref) => commitOf(refs, ref.name))
      : [])
  ].filter((oid) => oid !== null);
  if (tips.length === 0) return [];
  const seen = [
    old.head.oid,
    ...(compared ? changed.map((ref) => commitOf(old.refs, ref.name)) : [])
  ].filter((oid) => oid !== null);
  const names = new Set(changed.filter((ref) => ref.change !== "gone").map((ref) => ref.name));
  const found = await logCommits(session.git, [
    "--ignore-missing",
    `--max-count=${NEW_COMMIT_LIMIT + 1}`,
    ...new Set(tips),
    "--not",
    ...new Set(seen),
    ...(compared ? unchangedTips(names) : [])
  ]);
  const shown = fitting(found.slice(0, NEW_COMMIT_LIMIT), COMMIT_BYTES);
  if (found.length > shown.length) {
    session.limits.push(`new commits: the newest ${shown.length} shown`);
  }
  return shown;
}

async function committedFiles(session: Session, old: Snapshot): Promise<CommittedFile[]> {
  const { git, head, renames, limits } = session;
  if (head.oid === null || head.oid === old.head.oid) return [];
  let output: string;
  try {
    output = await git([
      "diff-tree",
      "-r",
      "-z",
      "--name-status",
      renames ? "--find-renames" : "--no-renames",
      "--end-of-options",
      old.head.oid ?? (await emptyTree(git)),
      head.oid,
      "--"
    ]);
  } catch {
    limits.push("committed files: the HEAD of the last call is gone");
    return [];
  }
  const files = parseDiffFileChanges(splitNulTerminatedFields(output), []).map((change) => ({
    path: change.newFilePath,
    status: change.type,
    ...(change.type === "R" ? { from: change.oldFilePath } : {})
  }));
  const shown = fitting(files.slice(0, COMMITTED_FILE_LIMIT), COMMITTED_BYTES);
  if (files.length > shown.length) {
    limits.push(`committed files: ${shown.length} of ${files.length} shown`);
  }
  return shown;
}

// ---- Uncommitted work -------------------------------------------------------

/** A junction can lead a listed path out of the work tree. */
function inside(root: string, folder: string): boolean {
  const relative = path.relative(fs.realpathSync.native(root), fs.realpathSync.native(folder));
  return relative.split(path.sep)[0] !== ".." && !path.isAbsolute(relative);
}

const hashOf = (content: string | Buffer) =>
  createHash("sha256").update(content).digest("hex").slice(0, 32);

/** What the file on disk holds. A large one is judged by its size and time. */
function diskId(root: string, name: string): string {
  const full = path.join(root, name);
  try {
    if (!inside(root, path.dirname(full))) return "outside";
    const stats = fs.lstatSync(full);
    if (stats.isSymbolicLink()) return `link:${hashOf(fs.readlinkSync(full))}`;
    if (!stats.isFile()) return "folder";
    if (stats.size > HASHED_FILE_BYTES) return `large:${stats.size}:${stats.mtimeMs}`;
    const executable = process.platform !== "win32" && (stats.mode & 0o111) !== 0;
    return `${executable ? "x:" : ""}${hashOf(fs.readFileSync(full))}`;
  } catch {
    return "absent";
  }
}

type Blob = { id: string; base: string };

/** The staged blob and the one in HEAD, by path. */
async function stagedBlobs(session: Session, against: string): Promise<Map<string, Blob>> {
  const fields = splitNulTerminatedFields(
    await session.git([
      "diff-index",
      "--cached",
      "--raw",
      "--no-abbrev",
      "-z",
      session.renames ? "--find-renames" : "--no-renames",
      against,
      "--"
    ])
  );
  const found = new Map<string, Blob>();
  for (let i = 0; i < fields.length; i++) {
    const [, mode, base, oid, status] = fields[i].split(" ");
    // A rename or copy names the old path first.
    if (status.startsWith("R") || status.startsWith("C")) i++;
    found.set(fields[++i], { id: `${mode}:${oid}`, base });
  }
  return found;
}

/** The blob in the index of each path, which unstaged hunks count their lines in. */
async function indexBlobs(git: AgentGit, names: string[]): Promise<Map<string, string>> {
  const found = new Map<string, string>();
  for (let i = 0; i < names.length; i += PATHS_PER_CALL) {
    const specs = names.slice(i, i + PATHS_PER_CALL).map((name) => `:(literal)${name}`);
    const output = await git(["ls-files", "--stage", "-z", "--", ...specs]);
    for (const record of output.split("\0").filter(Boolean)) {
      const tab = record.indexOf("\t");
      found.set(record.slice(tab + 1), record.slice(0, tab).split(" ")[1]);
    }
  }
  return found;
}

/** The changed lines of one file's hunks, kept beside what a snapshot stores. */
type Read = { file: StoredFile; lines: string[][] };

async function readHunks(
  session: Session,
  file: StoredFile,
  against: string
): Promise<Pick<Read, "lines"> & { hunks: StoredHunk[] }> {
  const names = file.from === undefined ? [file.path] : [file.from, file.path];
  const patch = await session.git([
    ...(file.area === "staged" ? ["diff-index", "--cached"] : ["diff-files"]),
    "-p",
    "--unified=0",
    "--inter-hunk-context=0",
    "--no-ext-diff",
    "--no-textconv",
    "--no-color",
    "--submodule=short",
    "--ignore-submodules=dirty",
    session.renames ? "--find-renames" : "--no-renames",
    ...(file.area === "staged" ? [against] : []),
    "--",
    ...names.map((name) => `:(literal)${name}`)
  ]);
  const parsed = parseHunks(patch);
  const hunks = parsed.map((hunk) => {
    const [range] = baseRanges(hunk.header) ?? [];
    return { ...(range ?? { start: 0, end: 0 }), hash: hashOf(hunk.lines.join("\n")) };
  });
  return { hunks, lines: parsed.map((hunk) => hunk.lines) };
}

/** Every uncommitted file with its content IDs, hunks not read yet. */
async function listUncommitted(session: Session, against: string): Promise<StoredFile[]> {
  const { git, renames, repo, limits } = session;
  const uncommitted = await readUncommitted(git, renames);
  // A cache folder inside the work tree must not report its own snapshots.
  const own = `${path.relative(repo.root, cacheDir()).split(path.sep).join("/")}/`;
  const all = (["conflicted", "staged", "unstaged", "untracked"] as const).flatMap((area) =>
    uncommitted[area]
      .filter((step) => area !== "untracked" || !step.path.startsWith(own))
      .map((step) => ({ area, ...step }))
  );
  if (all.length > RECORDED_FILE_LIMIT) {
    limits.push(
      `uncommitted files: ${RECORDED_FILE_LIMIT} of ${all.length} compared; a file can show as new or gone`
    );
  }
  const listed = all.slice(0, RECORDED_FILE_LIMIT);
  const [staged, index] = await Promise.all([
    stagedBlobs(session, against),
    indexBlobs(
      git,
      listed.filter((file) => file.area === "unstaged").map((file) => file.path)
    )
  ]);
  return listed.map((file) => {
    const blob = file.area === "staged" ? staged.get(file.path) : undefined;
    return {
      ...file,
      id: blob?.id ?? diskId(repo.root, file.path),
      base: blob?.base ?? index.get(file.path) ?? null,
      // Only staged and unstaged work has hunks, and those are read later.
      hunks: file.area === "staged" || file.area === "unstaged" ? null : []
    };
  });
}

async function readWorkTree(session: Session): Promise<Read[]> {
  if (session.repo.bare) return [];
  const against = session.head.oid ?? (await emptyTree(session.git));
  const files = await listUncommitted(session, against);
  let left = HUNK_FILE_LIMIT;
  let unread = 0;
  const reads = files.map((file) => {
    const wanted = file.area === "staged" || file.area === "unstaged";
    const read = wanted && left > 0;
    if (read) left--;
    else if (wanted) unread++;
    return { file, read, lines: [] as string[][] };
  });
  if (unread > 0) {
    session.limits.push(`hunks: read for ${HUNK_FILE_LIMIT} files; ${unread} compared as a whole`);
  }
  const wanted = reads.filter((one) => one.read);
  const failed: string[] = [];
  for (let i = 0; i < wanted.length; i += AT_ONCE) {
    await Promise.all(
      wanted.slice(i, i + AT_ONCE).map(async (one) => {
        try {
          const { hunks, lines } = await readHunks(session, one.file, against);
          one.file.hunks = hunks;
          one.lines = lines;
        } catch {
          // For example a version that a partial clone does not hold.
          failed.push(one.file.path);
        }
      })
    );
  }
  for (const name of failed.slice(0, NAMED_UNREAD_FILES)) {
    session.limits.push(`${name}: hunks not read`);
  }
  if (failed.length > NAMED_UNREAD_FILES) {
    session.limits.push(`hunks not read for ${failed.length - NAMED_UNREAD_FILES} more files`);
  }
  return reads.map(({ file, lines }) => ({ file, lines }));
}

/** What of the compared files is a guess or cannot be seen. */
function doubts(files: readonly StoredFile[], limits: string[]): void {
  if (files.some((file) => file.id.startsWith("large:"))) {
    limits.push("files over 1 MiB: judged by size and time, so a change of one is only likely");
  }
  // Git's output is read as UTF-8, so such a name no longer leads to its file.
  const lost = files.filter(
    (file) => file.area !== "staged" && file.id === "absent" && file.path.includes("\uFFFD")
  );
  if (lost.length > 0) {
    limits.push(
      `${lost.length} files have names that are not UTF-8: a change in one can be missed`
    );
  }
}

/**
 * The changed files with the text of their new and changed hunks, as many as
 * fit in `room` bytes. The others are answered back, to be listed by a later call.
 */
function report(
  changes: readonly FileChange[],
  reads: readonly Read[],
  room: number,
  limits: string[]
): { shown: UncommittedFile[]; unlisted: FileChange[] } {
  const text = new Map(reads.map((read) => [read.file, read.lines]));
  let lineRoom = LINE_BUDGET_BYTES;
  let left = room;
  let cut = false;
  const shown: UncommittedFile[] = [];
  for (const { state, file, hunks } of changes.slice(0, UNCOMMITTED_FILE_LIMIT)) {
    let used = 0;
    const listed = hunks.slice(0, HUNKS_PER_FILE_LIMIT).map((hunk): HunkReport => {
      const lines = hunk.index === null ? undefined : text.get(file)?.[hunk.index];
      const at = { state: hunk.state, at: hunk.start };
      if (lines === undefined) return at;
      const cost = Buffer.byteLength(JSON.stringify(lines), "utf8");
      if (used + cost > lineRoom) {
        cut = true;
        return at;
      }
      used += cost;
      return { ...at, lines };
    });
    let entry: UncommittedFile = {
      path: file.path,
      ...(file.from === undefined ? {} : { from: file.from }),
      area: file.area,
      state,
      hunks: listed,
      ...(hunks.length > listed.length ? { more: hunks.length - listed.length } : {})
    };
    if (answerBytes(entry) > left) {
      if (shown.length > 0) break;
      // At least one file is listed, so that asking again always goes on.
      entry = { ...entry, hunks: listed.map(({ state, at }) => ({ state, at })) };
      cut = true;
      used = 0;
    }
    left -= answerBytes(entry) + 1;
    lineRoom -= used;
    shown.push(entry);
  }
  const unlisted = changes.slice(shown.length);
  if (unlisted.length > 0) {
    limits.push(
      `uncommitted: ${shown.length} of ${changes.length} changed files shown; the others are not counted as seen, ask again with the new token`
    );
  }
  if (shown.some((file) => file.more !== undefined)) {
    limits.push(
      `hunks: ${HUNKS_PER_FILE_LIMIT} listed for a file; \`more\` counts the rest, ggl diff --path <file> shows them`
    );
  }
  if (cut) limits.push("hunk lines: some left out; ggl diff --path <file> shows them");
  if (shown.some((file) => file.area === "untracked" || file.area === "conflicted")) {
    limits.push("untracked and conflicted files: compared as a whole, without hunks");
  }
  return { shown, unlisted };
}

// ---- The answer -------------------------------------------------------------

type Previous = { old: Snapshot | null; full: string | null };

function previous(repo: AgentRepo, token: string | undefined): Previous {
  if (token === undefined) return { old: null, full: "no token given" };
  const loaded = loadSnapshot(repo.commonDir, token);
  if ("missing" in loaded) {
    const why = loaded.missing === "expired" ? "expired" : "unknown here, or expired";
    return { old: null, full: `the token is ${why}` };
  }
  if (loaded.snapshot.root !== repo.root) {
    return { old: null, full: "the token is of another worktree" };
  }
  return { old: loaded.snapshot, full: null };
}

type History = Pick<ChangesData, "refs" | "commits" | "committed">;

async function history(
  session: Session,
  old: Snapshot | null,
  refs: Snapshot["refs"]
): Promise<History> {
  let changes: RefChange[];
  if (old === null) {
    changes = Object.entries(refs ?? {}).map(([name, ref]) => ({
      name,
      change: "current",
      to: ref.oid
    }));
  } else if (old.refs === null || refs === null) {
    changes = [];
  } else {
    changes = refChanges(old.refs, refs);
    await markRewritten(session, changes);
  }
  const shown = fitting(changes.slice(0, REF_LIMIT), REF_BYTES);
  if (changes.length > shown.length) {
    session.limits.push(`refs: ${shown.length} of ${changes.length} shown`);
  }
  if (old !== null) {
    const [commits, committed] = await Promise.all([
      newCommits(session, old, refs, changes),
      committedFiles(session, old)
    ]);
    return { refs: shown, commits, committed };
  }
  const last =
    session.head.oid === null
      ? []
      : await logCommits(session.git, [`--max-count=${FIRST_COMMIT_LIMIT}`, session.head.oid]);
  const commits = fitting(last, COMMIT_BYTES);
  session.limits.push(`full answer: the last ${FIRST_COMMIT_LIMIT} commits of HEAD only`);
  return { refs: shown, commits, committed: [] };
}

async function changes(context: CommandContext, input: CommandInput): Promise<Answer> {
  const { repo, git } = await openTrustedRepo(context, input.repo);
  const limits: string[] = [];
  // An unknown answer counts as partial: that reads less, never more.
  const partial = await isPartialClone(git).catch(() => true);
  if (partial) {
    limits.push("partial clone: missing objects were not fetched; renames are not detected");
  }
  const shallow = await isShallow(git);
  if (shallow) limits.push("shallow clone: older history is missing");
  const { branch, oid } = await readHead(git);
  const head = { branch, oid };
  const session: Session = { repo, git, renames: !partial, head, shallow, limits };
  const { old, full } = previous(repo, typeof input.since === "string" ? input.since : undefined);
  const refs = await readRefs(session);
  const listed = await history(session, old, refs);
  const reads = await readWorkTree(session);
  const files = reads.map((read) => read.file);
  doubts(files, limits);
  limits.push("submodules: their work trees were not looked into");
  const headChange = { from: old?.head ?? null, to: session.head };
  const rest = answerBytes({ repo, head: headChange, ...listed, limits });
  const { shown: uncommitted, unlisted } = report(
    compareFiles(old?.files ?? [], files),
    reads,
    ANSWER_LIMIT_BYTES - RESERVE_BYTES - rest,
    limits
  );
  const token = saveSnapshot({
    schema: 1,
    created: Date.now(),
    commonDir: repo.commonDir,
    root: repo.root,
    head: session.head,
    refs,
    files: seenFiles(files, unlisted)
  });
  const data: ChangesData = {
    token,
    full,
    since: old === null ? null : new Date(old.created).toISOString(),
    head: headChange,
    ...listed,
    uncommitted
  };
  return { repo: { root: repo.root, commonDir: repo.commonDir }, data, limits };
}

// ---- Text -------------------------------------------------------------------

function headName(head: Head): string {
  const branch = head.branch === null ? "detached" : printable(head.branch);
  return `${branch} at ${head.oid ?? "no commits yet"}`;
}

function refLine(ref: RefChange): string {
  const ends = [ref.from, ref.to].filter(Boolean).join(" to ");
  const dropped = ref.dropped === undefined ? "" : `, ${ref.dropped} commits left behind`;
  return `  ${ref.change} ${printable(ref.name)} ${ends}${dropped}`;
}

function fileLines(file: UncommittedFile): string[] {
  const from = file.from === undefined ? "" : ` (from ${printable(file.from)})`;
  return [
    `  ${file.state} ${file.area} ${printable(file.path)}${from}`,
    ...file.hunks.flatMap((hunk) => [
      `    ${hunk.state} hunk at base line ${hunk.at}`,
      ...(hunk.lines ?? []).map(
        (line) => `      ${printable(line.replace(/\r$/, "").replaceAll("\t", "    "))}`
      )
    ]),
    ...(file.more === undefined ? [] : [`    ${file.more} more hunks`])
  ];
}

function text(value: unknown): string[] {
  const data = value as ChangesData;
  const { from, to } = data.head;
  return [
    data.full === null ? `changes since: ${data.since}` : `full answer: ${data.full}`,
    `token: ${data.token}`,
    from === null || (from.oid === to.oid && from.branch === to.branch)
      ? `HEAD: ${headName(to)}`
      : `HEAD: ${headName(from)}, now ${headName(to)}`,
    `refs: ${data.refs.length}`,
    ...data.refs.map(refLine),
    `${data.full === null ? "new" : "last"} commits: ${data.commits.length}`,
    ...data.commits.map(
      (commit) => `  ${commit.oid} ${printable(commit.author)}: ${printable(commit.subject)}`
    ),
    `committed files changed: ${data.committed.length}`,
    ...data.committed.map((file) => {
      const old = file.from === undefined ? "" : ` (from ${printable(file.from)})`;
      return `  ${file.status} ${printable(file.path)}${old}`;
    }),
    `uncommitted files changed: ${data.uncommitted.length}`,
    ...data.uncommitted.flatMap(fileLines)
  ];
}

export const changesCommand: Command = {
  name: "changes",
  summary:
    "What changed in refs, commits and files since your last call; pass the token of that answer",
  input: {
    repo: { type: "string", description: "A folder of the worktree (default: here)" },
    since: { type: "string", description: "The token of the last answer; without it, everything" }
  },
  positional: "since",
  mcp: true,
  validate(input) {
    if (typeof input.since === "string" && !isToken(input.since)) {
      throw new AgentError("bad_input", "Not a token of this command.");
    }
  },
  run: changes,
  text
};
