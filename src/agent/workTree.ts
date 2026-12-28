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

/** A path that left the index and is still, or again, a file of its own on disk. */
function stillThere(root: string, file: string, renamedTo?: string): boolean {
  const old = statOf(path.join(root, file));
  if (old === null || old.isDirectory()) return false;
  if (renamedTo === undefined) return true;
  // A rename that changes only the case finds the same file under both names.
  const now = statOf(path.join(root, renamedTo));
  return now === null || now.ino !== old.ino || now.dev !== old.dev;
}

function stagedDiffers(root: string, staged: ChangedFile[], unstaged: ChangedFile[]): string[] {
  const changed = new Set(unstaged.filter((file) => file.status !== "A").map((file) => file.path));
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
  for (const entry of marked) {
    const stat = statOf(path.join(root, entry.path));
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
    stagedDiffers: stagedDiffers(root, status.staged, status.unstaged),
    hidden,
    unknown,
    submodules: entries
      .filter((entry) => entry.mode === "160000")
      .map((entry) => entry.path)
      .filter((file) => statOf(path.join(root, file, ".git")) !== null)
  };
}
