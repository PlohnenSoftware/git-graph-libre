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
import type { AgentGit } from "./git";

/** Marked files that are compared by content; above this the answer is "not known". */
export const MARKED_LIMIT = 1000;
/** Files of a target that are looked for on disk; above this the answer is "not known". */
export const TARGET_FILE_LIMIT = 20_000;
/** Characters of paths in one command; Windows caps a command line at 32,767. */
const PATHS_PER_RUN_CHARS = 8000;

export type WorkTree = {
  staged: ChangedFile[];
  unstaged: ChangedFile[];
  untracked: string[];
  conflicted: string[];
  /** Added with `add -N`: listed for the next commit, with nothing staged. */
  intentToAdd: string[];
  /** Staged, but the file on disk holds something else. */
  stagedDiffers: string[];
  /** Marked assume-unchanged or skip-worktree and different, so `status` is silent. */
  hidden: string[];
  /** What could not be found out. */
  unknown: string[];
  /** Checked-out submodules, whose own changes are not looked into. */
  submodules: string[];
  /** Every path in the index. */
  tracked: string[];
};

type Entry = { tag: string; mode: string; oid: string; path: string };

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

async function hiddenChanges(
  git: AgentGit,
  root: string,
  entries: readonly Entry[],
  unknown: string[]
): Promise<string[]> {
  const marked = entries.filter(
    (entry) => entry.mode !== "160000" && (isAssumed(entry.tag) || isSkipped(entry.tag))
  );
  const hidden: string[] = [];
  const files: Entry[] = [];
  const links: Entry[] = [];
  const look = diskOf(root);
  for (const entry of marked) {
    const { stat } = look(entry.path);
    if (stat === null) {
      // A skipped file is meant to be absent.
      if (!isSkipped(entry.tag)) hidden.push(entry.path);
    } else if (entry.mode === "120000" && stat.isSymbolicLink()) {
      const target = fs.readlinkSync(path.join(root, entry.path), { encoding: "buffer" });
      if (linkId(target, entry.oid.length) !== entry.oid) hidden.push(entry.path);
    } else if (entry.mode === "120000" && stat.isFile()) {
      // Without symbolic links, Git checks a link out as a file that holds its target.
      links.push(entry);
    } else if (stat.isFile()) {
      files.push(entry);
    } else {
      hidden.push(entry.path);
    }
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

/** Paths of `ls-files` that lie in one of the folders, ignored files among them. */
async function untrackedIn(git: AgentGit, folders: readonly string[]): Promise<string[]> {
  const found: string[] = [];
  for (let i = 0; i < folders.length; i += 50) {
    const some = folders.slice(i, i + 50);
    const output = await git(["--literal-pathspecs", "ls-files", "--others", "-z", "--", ...some]);
    found.push(...output.split("\0").filter(Boolean));
  }
  return found;
}

/** Files of a commit that the index lacks, submodules apart: those only need a folder. */
async function missingFromIndex(git: AgentGit, target: string): Promise<string[]> {
  const output = await git([
    "diff-index",
    "--cached",
    "--no-ext-diff",
    "--no-textconv",
    "--no-renames",
    "--diff-filter=D",
    "--raw",
    "-z",
    target,
    "--"
  ]);
  const fields = output.split("\0");
  const files: string[] = [];
  for (let i = 0; i + 1 < fields.length; i += 2) {
    if (!fields[i].startsWith(":160000")) files.push(fields[i + 1]);
  }
  return files;
}

/**
 * Files that Git does not track, ignored ones included, and that lie where
 * `target` has a file or needs a folder: writing the target out replaces them.
 * `restored` are tracked files that are written again, whose place something
 * else may have taken. Null when there are too many places to look at.
 */
export async function filesInTheWay(
  git: AgentGit,
  root: string,
  tracked: readonly string[],
  target: string,
  restored: readonly string[]
): Promise<string[] | null> {
  const wanted = [...(await missingFromIndex(git, target)), ...restored];
  if (wanted.length > TARGET_FILE_LIMIT) return null;
  const names = new Map(tracked.map((file) => [file.toLowerCase(), file]));
  const isTracked = (file: string) => {
    const name = names.get(file.toLowerCase());
    return name !== undefined && (name === file || sameFile(root, name, file));
  };
  const look = diskOf(root);
  const found = new Set<string>();
  const folders: string[] = [];
  for (const file of wanted) {
    const { stat, blockedBy } = look(file);
    const inTheWay = stat === null ? blockedBy : file;
    if (inTheWay === null) continue;
    if (stat?.isDirectory()) folders.push(file);
    else if (!isTracked(inTheWay)) found.add(inTheWay);
  }
  return [...found, ...(await untrackedIn(git, folders))];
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

export async function readWorkTree(git: AgentGit, root: string): Promise<WorkTree> {
  // Finding renames reads file contents, which a partial clone may not have.
  const partial = await isPartialClone(git).catch(() => true);
  const status = parseStatus(
    await git([
      "status",
      "--porcelain=v2",
      "-z",
      "--untracked-files=all",
      // A submodule's work tree has its own configuration: stay out of it.
      "--ignore-submodules=dirty",
      partial ? "--no-renames" : "--renames"
    ])
  );
  const unknown: string[] = [];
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
    stagedDiffers: stagedDiffers(root, status.staged, status.unstaged, hidden),
    hidden,
    unknown,
    submodules: entries
      .filter((entry) => entry.mode === "160000")
      .map((entry) => entry.path)
      .filter((file) => statOf(path.join(root, file, ".git")) !== null),
    tracked: entries.map((entry) => entry.path)
  };
}
