// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * What a work tree holds that a commit, reset or rebase would treat differently
 * from what a person sees on disk, including what `status` is told to hide.
 * Reads only.
 */

import { createHash } from "node:crypto";
import * as fs from "node:fs";
import * as path from "node:path";

import { type ChangedFile, isPartialClone, parseStatus } from "./commands/briefSections";
import { type AgentGit, readOptional } from "./git";

/** Marked files that are compared by content; above this the answer is "not known". */
export const MARKED_LIMIT = 1000;
/** Files that are looked for, or looked at, on disk; above this the answer is "not known". */
export const TARGET_FILE_LIMIT = 20_000;
/** Characters of paths in one command; Windows caps a command line at 32,767. */
const PATHS_PER_RUN_CHARS = 8000;
/** The mode of a submodule, which the index and trees hold like a file. */
const SUBMODULE = "160000";

export type WorkTree = {
  staged: ChangedFile[];
  unstaged: ChangedFile[];
  untracked: string[];
  conflicted: string[];
  /** Added with `add -N`: listed for the next commit, with nothing staged. */
  intentToAdd: string[];
  /** Staged, but the file on disk holds something else, or is left out by a sparse checkout. */
  stagedDiffers: string[];
  /** Staged with another executable bit, which the disk does not show without `core.fileMode`. */
  stagedModes: string[];
  /** Marked assume-unchanged or skip-worktree and different, so `status` is silent. */
  hidden: string[];
  /** What could not be found out. */
  unknown: string[];
  /** Submodules with something in their folder, which is not looked into. */
  submodules: string[];
  /** Every file in the index. What lies at the path of a submodule is not one of them. */
  tracked: string[];
};

type Entry = { tag: string; mode: string; oid: string; path: string };

/** Bytes that are not UTF-8 are read as U+FFFD: the name finds nothing on disk. */
const isReadable = (file: string) => !file.includes("\uFFFD");

function statOf(file: string): fs.BigIntStats | null {
  try {
    return fs.lstatSync(file, { bigint: true });
  } catch (error: unknown) {
    const { code } = error as NodeJS.ErrnoException;
    if (code === "ENOENT" || code === "ENOTDIR") return null;
    throw error;
  }
}

/** What is at a path, or the file that stands where one of its folders would be. */
type OnDisk = { stat: fs.BigIntStats | null; blockedBy: string | null };

/** Looks paths up; what a folder is gets read once for everything below it. */
function diskOf(root: string): (file: string) => OnDisk {
  type Folder = "there" | "missing" | { file: string };
  const folders = new Map<string, Folder>([[".", "there"]]);
  const folderAt = (folder: string): Folder => {
    const known = folders.get(folder);
    if (known !== undefined) return known;
    let found = folderAt(path.posix.dirname(folder));
    if (found === "there") {
      const stat = statOf(path.join(root, folder));
      if (stat === null) found = "missing";
      else if (!stat.isDirectory()) found = { file: folder };
    }
    folders.set(folder, found);
    return found;
  };
  return (file) => {
    const folder = folderAt(path.posix.dirname(file));
    if (folder === "missing") return { stat: null, blockedBy: null };
    if (folder !== "there") return { stat: null, blockedBy: folder.file };
    return { stat: statOf(path.join(root, file)), blockedBy: null };
  };
}

/** Whether two names find one file, as they do when only the case differs. */
function sameFile(root: string, one: string, other: string): boolean {
  const [a, b] = [statOf(path.join(root, one)), statOf(path.join(root, other))];
  return a !== null && b !== null && a.ino === b.ino && a.dev === b.dev;
}

/** A path that left the index and is still, or again, a file of its own on disk. */
function stillThere(root: string, file: string, renamedTo?: string): boolean {
  const old = statOf(path.join(root, file));
  if (old === null || old.isDirectory()) return false;
  return renamedTo === undefined || !sameFile(root, file, renamedTo);
}

function stagedDiffers(
  root: string,
  staged: ChangedFile[],
  unstaged: ChangedFile[],
  hidden: string[]
): string[] {
  const changed = new Set([
    ...unstaged.filter((file) => file.status !== "A").map((file) => file.path),
    ...hidden
  ]);
  const differs = new Set<string>();
  for (const file of staged) {
    if (changed.has(file.path)) differs.add(file.path);
    if (file.status === "D" && stillThere(root, file.path)) differs.add(file.path);
    if (file.status === "R" && file.from !== undefined && stillThere(root, file.from, file.path)) {
      differs.add(file.from);
    }
  }
  return [...differs];
}

async function readEntries(git: AgentGit): Promise<Entry[]> {
  const output = await git(["ls-files", "-v", "-s", "-z"]);
  return output
    .split("\0")
    .filter(Boolean)
    .map((record) => {
      const tab = record.indexOf("\t");
      const [tag, mode, oid] = record.slice(0, tab).split(" ");
      return { tag, mode, oid, path: record.slice(tab + 1) };
    });
}

const isAssumed = (tag: string) => tag !== tag.toUpperCase();
const isSkipped = (tag: string) => tag.toUpperCase() === "S";

/** What a sparse checkout left out: the index holds the only copy of a staged version. */
function leftOut(root: string, entries: readonly Entry[], staged: readonly ChangedFile[]) {
  const names = new Set(staged.map((file) => file.path));
  return entries
    .filter((entry) => isSkipped(entry.tag) && names.has(entry.path))
    .map((entry) => entry.path)
    .filter((file) => statOf(path.join(root, file)) === null);
}

/** Staged files of `status --porcelain=v2 -z` whose executable bit is not that of `HEAD`. */
function changedBits(status: string): string[] {
  const records = status.split("\0");
  const changed: string[] = [];
  for (let i = 0; i < records.length; i++) {
    const [kind, , , inHead, inIndex, ...rest] = records[i].split(" ");
    // A record of kind 2, a rename, has a score more, and its old path follows.
    if (kind === "2") i++;
    else if (kind !== "1") continue;
    const file = rest.slice(kind === "2" ? 4 : 3).join(" ");
    const deleted = inIndex === "000000";
    if (!deleted && (inHead === "100755") !== (inIndex === "100755")) changed.push(file);
  }
  return changed;
}

async function stagedModes(git: AgentGit, status: string): Promise<string[]> {
  const changed = changedBits(status);
  if (changed.length === 0) return [];
  const kept = await readOptional(git, ["config", "--type=bool", "--get", "core.fileMode"]);
  return kept?.trim() === "false" ? changed : [];
}

function linkId(target: Buffer, length: number): string {
  return createHash(length === 40 ? "sha1" : "sha256")
    .update(`blob ${target.length}\0`)
    .update(target)
    .digest("hex");
}

/** The IDs the files on disk would have when added, filters and line endings applied. */
async function hashFiles(git: AgentGit, files: readonly Entry[], raw: boolean): Promise<string[]> {
  const differ: string[] = [];
  let chunk: Entry[] = [];
  let size = 0;
  const run = async () => {
    if (chunk.length === 0) return;
    const names = chunk.map((entry) => entry.path);
    const args = ["hash-object", ...(raw ? ["--no-filters"] : []), "--", ...names];
    const ids = (await git(args)).split("\n");
    differ.push(...chunk.filter((entry, i) => ids[i] !== entry.oid).map((entry) => entry.path));
    chunk = [];
    size = 0;
  };
  for (const entry of files) {
    if (size + entry.path.length > PATHS_PER_RUN_CHARS) await run();
    chunk.push(entry);
    size += entry.path.length + 3;
  }
  await run();
  return differ;
}

/** Whether a marked entry differs from the disk, or how that is found out. */
function compared(root: string, entry: Entry, on: OnDisk): "same" | "differs" | "file" | "link" {
  const { stat, blockedBy } = on;
  if (entry.mode === SUBMODULE) {
    // It only needs a folder; a file in the place of one is removed.
    const inTheWay = stat === null ? blockedBy !== null : !stat.isDirectory();
    return inTheWay ? "differs" : "same";
  }
  // A skipped file is meant to be absent.
  if (stat === null) return isSkipped(entry.tag) ? "same" : "differs";
  if (entry.mode === "120000" && stat.isSymbolicLink()) {
    const target = fs.readlinkSync(path.join(root, entry.path), { encoding: "buffer" });
    return linkId(target, entry.oid.length) === entry.oid ? "same" : "differs";
  }
  if (!stat.isFile()) return "differs";
  // Without symbolic links, Git checks a link out as a file that holds its target.
  return entry.mode === "120000" ? "link" : "file";
}

async function hiddenChanges(
  git: AgentGit,
  root: string,
  entries: readonly Entry[],
  unknown: string[]
): Promise<string[]> {
  const all = entries.filter((entry) => isAssumed(entry.tag) || isSkipped(entry.tag));
  const marked = all.filter((entry) => isReadable(entry.path));
  if (marked.length < all.length) {
    unknown.push(
      "files marked assume-unchanged or skip-worktree have names that are not UTF-8; they were not compared"
    );
  }
  const hidden: string[] = [];
  const files: Entry[] = [];
  const links: Entry[] = [];
  const look = diskOf(root);
  for (const entry of marked) {
    const found = compared(root, entry, look(entry.path));
    if (found === "differs") hidden.push(entry.path);
    if (found === "file") files.push(entry);
    if (found === "link") links.push(entry);
  }
  if (files.length + links.length > MARKED_LIMIT) {
    unknown.push(
      `more than ${MARKED_LIMIT} files are marked assume-unchanged or skip-worktree and are on disk; they were not compared`
    );
    return hidden;
  }
  return [
    ...hidden,
    ...(await hashFiles(git, files, false)),
    ...(await hashFiles(git, links, true))
  ];
}

/** A path that is written: a file, or the folder of a submodule. */
type Wanted = { path: string; submodule: boolean };

/** The paths of `--raw -z`, with the mode before (0) or after (1) the change. */
function rawPaths(output: string, side: 0 | 1): Wanted[] {
  const fields = output.split("\0");
  const wanted: Wanted[] = [];
  for (let i = 0; i + 1 < fields.length; i++) {
    if (!fields[i].startsWith(":")) continue;
    const record = fields[i].slice(1).split(" ");
    wanted.push({ path: fields[++i], submodule: record[side] === SUBMODULE });
  }
  return wanted;
}

/**
 * Files and submodules of a commit that the index lacks, or holds as something
 * else or with other contents: writing any of them can meet a file where one
 * of its folders belongs. A changed submodule counts too: Git writes it over
 * a file in its place.
 */
async function missingFromIndex(git: AgentGit, target: string): Promise<Wanted[]> {
  const output = await git([
    "diff-index",
    "--cached",
    "--no-ext-diff",
    "--no-textconv",
    "--no-renames",
    // The configuration can leave submodules out.
    "--ignore-submodules=none",
    "--diff-filter=DMT",
    "--raw",
    "-z",
    target,
    "--"
  ]);
  return rawPaths(output, 0);
}

/** Whatever one of the commits adds or changes, also if a later one removes it again. */
async function writtenBy(git: AgentGit, commits: string): Promise<Wanted[]> {
  const output = await git([
    "log",
    "--format=",
    "--no-color",
    "--diff-merges=separate",
    "--root",
    "--no-renames",
    "--ignore-submodules=none",
    "--diff-filter=d",
    "--raw",
    "-z",
    commits,
    "--"
  ]);
  return rawPaths(output, 1);
}

/** The files below a folder that Git does not track; a repository among them counts as one. */
function untrackedBelow(
  root: string,
  folder: string,
  isTracked: (file: string) => boolean
): string[] | null {
  const found: string[] = [];
  const folders = [folder];
  let seen = 0;
  for (let at = folders.pop(); at !== undefined; at = folders.pop()) {
    const entries = fs.readdirSync(path.join(root, at), { withFileTypes: true });
    seen += entries.length;
    if (seen > TARGET_FILE_LIMIT) return null;
    if (entries.some((entry) => entry.name === ".git")) {
      found.push(`${at}/`);
      continue;
    }
    for (const entry of entries) {
      const file = `${at}/${entry.name}`;
      if (entry.isDirectory()) folders.push(file);
      else if (!isTracked(file)) found.push(file);
    }
  }
  return found;
}

/** What a step writes out: one commit, or each commit of a range one after the other. */
export type Written = { commit: string } | { eachOf: string };

export type InTheWay = {
  files: string[];
  /** Why there can be more. */
  unknown: string | null;
};

/**
 * Files that Git does not track, ignored ones included, and that lie where a file
 * is written or a folder is needed: they are replaced. `restored` are tracked files
 * that are written again, whose place something else may have taken.
 */
export async function filesInTheWay(
  git: AgentGit,
  root: string,
  tracked: readonly string[],
  written: Written,
  restored: readonly string[]
): Promise<InTheWay> {
  const wanted =
    "commit" in written
      ? await missingFromIndex(git, written.commit)
      : await writtenBy(git, written.eachOf);
  const places = new Map(restored.map((file) => [file, false]));
  // A path can be a file in one commit and a submodule in another.
  for (const { path: file, submodule } of wanted) {
    places.set(file, submodule && places.get(file) !== false);
  }
  const tooMany = `more than ${TARGET_FILE_LIMIT} files to look at`;
  if (places.size > TARGET_FILE_LIMIT) return { files: [], unknown: tooMany };
  const names = new Map(tracked.map((file) => [file.toLowerCase(), file]));
  const isTracked = (file: string) => {
    const name = names.get(file.toLowerCase());
    return isReadable(file) && name !== undefined && (name === file || sameFile(root, name, file));
  };
  const look = diskOf(root);
  const found = new Set<string>();
  let unknown: string | null = null;
  for (const [file, submodule] of places) {
    if (!isReadable(file)) unknown = "a file name is not UTF-8";
    const { stat, blockedBy } = look(file);
    const inTheWay = stat === null ? blockedBy : file;
    if (inTheWay === null) continue;
    if (stat?.isDirectory()) {
      const below = submodule ? [] : untrackedBelow(root, file, isTracked);
      if (below === null) unknown = tooMany;
      for (const one of below ?? []) found.add(one);
    } else if (!isTracked(inTheWay)) found.add(inTheWay);
  }
  return { files: [...found], unknown };
}

/** The folders a path lies in, the nearest first. */
function foldersOf(file: string): string[] {
  const folders: string[] = [];
  for (let at = path.posix.dirname(file); at !== "."; at = path.posix.dirname(at)) folders.push(at);
  return folders;
}

/**
 * Staged files that lie below a file which `HEAD` and `target` don't share, or in
 * the place of a folder for one. Writing or removing that file, `reset --keep`
 * can delete them without a word; what it refuses depends on the version of Git.
 */
export async function stagedInTheWay(
  git: AgentGit,
  staged: readonly string[],
  target: string
): Promise<string[]> {
  if (staged.length === 0) return [];
  const output = await git([
    "diff-tree",
    "-r",
    "--no-ext-diff",
    "--no-textconv",
    "--no-renames",
    "--ignore-submodules=none",
    "--name-only",
    "-z",
    "HEAD",
    target,
    "--"
  ]);
  const files = new Set(output.split("\0").filter(Boolean));
  const folders = new Set([...files].flatMap(foldersOf));
  return staged.filter(
    (file) => folders.has(file) || foldersOf(file).some((folder) => files.has(folder))
  );
}

/** Whether the folder of a submodule holds anything; whatever is in it, `status` may not say. */
function isFilled(root: string, submodule: string): boolean {
  if (!isReadable(submodule)) return true;
  if (statOf(path.join(root, submodule))?.isDirectory() !== true) return false;
  return fs.readdirSync(path.join(root, submodule)).length > 0;
}

export async function readWorkTree(git: AgentGit, root: string): Promise<WorkTree> {
  // Finding renames reads file contents, which a partial clone may not have.
  const partial = await isPartialClone(git).catch(() => true);
  const shown = await git([
    "status",
    "--porcelain=v2",
    "-z",
    "--untracked-files=all",
    // A submodule's work tree has its own configuration: stay out of it.
    "--ignore-submodules=dirty",
    partial ? "--no-renames" : "--renames"
  ]);
  const status = parseStatus(shown);
  const unknown: string[] = [];
  const gone = status.staged.filter((file) => file.status === "D" || file.status === "R");
  if (gone.some((file) => !isReadable(`${file.path}${file.from ?? ""}`))) {
    unknown.push("whether a file with a staged deletion or rename is on disk: a name is not UTF-8");
  }
  const entries = await readEntries(git);
  const hidden = await hiddenChanges(git, root, entries, unknown).catch(() => {
    unknown.push("files marked assume-unchanged or skip-worktree could not be compared");
    return [];
  });
  return {
    staged: status.staged,
    unstaged: status.unstaged,
    untracked: status.untracked.map((file) => file.path),
    conflicted: status.conflicted.map((file) => file.path),
    intentToAdd: status.unstaged.filter((file) => file.status === "A").map((file) => file.path),
    stagedDiffers: stagedDiffers(root, status.staged, status.unstaged, [
      ...hidden,
      ...leftOut(root, entries, status.staged)
    ]),
    stagedModes: await stagedModes(git, shown),
    hidden,
    unknown,
    submodules: entries
      .filter((entry) => entry.mode === SUBMODULE)
      .map((entry) => entry.path)
      .filter((file) => isFilled(root, file)),
    tracked: entries.filter((entry) => entry.mode !== SUBMODULE).map((entry) => entry.path)
  };
}
