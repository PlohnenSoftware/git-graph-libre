// SPDX-License-Identifier: AGPL-3.0-or-later

/** What a restore would write, remove and leave alone. Changes nothing. */

import * as fs from "node:fs/promises";
import * as path from "node:path";

import type { CheckpointContents } from "@/backend/queries/checkpoints";

import { refuseTooLarge } from "./contents";
import { type DiskFile, diskOf, inParallel, LINK, linkTarget, statOf } from "./disk";
import { blobId, CheckpointRefused, isTemporaryOf } from "./format";
import { blobSizes, type CheckpointGit, records } from "./git";
import { SUBMODULE, type WorktreeState } from "./state";
import { bitsFor } from "./store";

/** A file as the checkpoint has it. */
export type Target = Pick<DiskFile, "path" | "mode" | "raw" | "lf" | "permissions"> & {
  /** The size of the blob that is read for it. */
  blobSize: number;
};

export type RestorePlan = {
  writes: Target[];
  removes: DiskFile[];
  /** Untracked files that the checkpoint doesn't know and that stay. */
  kept: string[];
  /** The tree of the checkpoint's index, and the files in it. */
  indexTree: string;
  staged: Listed[];
};

type Listed = { mode: string; id: string; path: string };

/**
 * The files of a tree. They go through an index, for Git's own check of every
 * path: a tree can hold `..` or `.git`, an index can't.
 */
async function listTree(git: CheckpointGit, tree: string, index: string): Promise<Listed[]> {
  await fs.rm(index, { force: true });
  const env = { GIT_INDEX_FILE: index };
  let listing: Buffer;
  try {
    await git.write(["read-tree", tree], { env });
    listing = await git.read(["ls-files", "-s", "-z"], { env });
  } catch {
    throw new CheckpointRefused("damaged");
  }
  return records(listing).map((record) => {
    const [mode, id] = record.split(" ", 2);
    return { mode, id, path: record.slice(record.indexOf("\t") + 1) };
  });
}

/** Git has refused these already. A path is what a restore writes to, so it is checked twice. */
function isPlainPath(file: string): boolean {
  if (process.platform === "win32" && /[\\:]/.test(file)) return false;
  return file.split("/").every((part) => part !== "" && !/^(?:\.{1,2}|\.git)$/i.test(part));
}

const submodulesOf = (entries: readonly { mode: string; id: string; path: string }[]) =>
  entries
    .filter(({ mode }) => mode === SUBMODULE)
    .map(({ id, path: file }) => `${id} ${file}`)
    .sort()
    .join("\n");

async function targetsOf(
  git: CheckpointGit,
  { worktree, details }: CheckpointContents,
  index: string
): Promise<{ targets: Target[]; submodules: string }> {
  const listed = await listTree(git, worktree, index);
  const files = listed.filter(({ mode }) => mode !== SUBMODULE);
  const sizes = await blobSizes(
    git,
    files.map(({ id }) => id)
  );
  const targets = files.map(({ mode, id, path: file }): Target => {
    const blobSize = sizes.get(id);
    if (blobSize === undefined || !isPlainPath(file)) throw new CheckpointRefused("damaged");
    const raw = details.crlf.get(file);
    const { usual } = details;
    const hasBits = usual !== null && mode !== LINK;
    return {
      path: file,
      mode: mode as Target["mode"],
      raw: raw ?? id,
      lf: raw === undefined ? null : id,
      permissions: hasBits ? (details.modes.get(file) ?? bitsFor(mode, usual)) : null,
      blobSize
    };
  });
  return { targets, submodules: submodulesOf(listed) };
}

function isSame(target: Target, file: DiskFile): boolean {
  const comparable = target.permissions !== null && file.mode !== LINK;
  const samePermissions = !comparable || target.permissions === file.permissions;
  return target.raw === file.raw && target.mode === file.mode && samePermissions;
}

/** Whether a folder, or one above it, has a repository of its own. */
function repositoriesIn(root: string): (folder: string) => Promise<boolean> {
  const known = new Map<string, Promise<boolean>>([[".", Promise.resolve(false)]]);
  const isRepository = (folder: string): Promise<boolean> => {
    const found =
      known.get(folder) ??
      statOf(path.join(root, folder, ".git")).then(
        (stat) => stat !== null || isRepository(path.posix.dirname(folder))
      );
    known.set(folder, found);
    return found;
  };
  return isRepository;
}

/** The exact name of a file that is found under a name of other case. */
async function sameFileAs(
  root: string,
  file: string,
  candidates: readonly DiskFile[]
): Promise<boolean> {
  const folded = file.toLowerCase();
  const stat = await statOf(path.join(root, file));
  for (const candidate of candidates) {
    if (candidate.path.toLowerCase() !== folded) continue;
    const other = await statOf(path.join(root, candidate.path));
    if (stat !== null && other?.ino === stat.ino && other.dev === stat.dev) return true;
  }
  return false;
}

/** Whether only files that go away are below a folder. */
async function emptiesOut(
  root: string,
  folder: string,
  removed: ReadonlySet<string>
): Promise<boolean> {
  for (const entry of await fs.readdir(path.join(root, folder), { withFileTypes: true })) {
    const name = `${folder}/${entry.name}`;
    if (entry.isDirectory() ? !(await emptiesOut(root, name, removed)) : !removed.has(name)) {
      return false;
    }
  }
  return true;
}

async function bytesMatch(git: CheckpointGit, target: Target, size: number): Promise<boolean> {
  const file = path.join(git.folders.root, target.path);
  // A CRLF file is longer than its blob.
  if (target.lf === null ? size !== target.blobSize : size < target.blobSize) return false;
  const bytes = target.mode === LINK ? await linkTarget(file) : await fs.readFile(file);
  return blobId(bytes, target.raw) === target.raw;
}

/**
 * Splits the wanted files into those that are written and those that are there
 * as they should be, and refuses when anything is in the way that the present
 * state doesn't hold: an ignored file, a repository, or a link for a folder.
 */
async function writesOf(
  git: CheckpointGit,
  wanted: readonly Target[],
  state: WorktreeState,
  removes: readonly DiskFile[]
): Promise<Target[]> {
  const { root } = git.folders;
  const removed = new Set(removes.map((file) => file.path));
  const disk = diskOf(root);
  const writes: Target[] = [];
  const inTheWay: string[] = [];
  const isRepository = repositoriesIn(root);

  const judge = async (target: Target): Promise<"write" | "same" | "blocked"> => {
    const { stat, blockedBy } = await disk(target.path);
    if (blockedBy !== null) return removed.has(blockedBy.path) ? "write" : "blocked";
    if (await isRepository(path.posix.dirname(target.path))) return "blocked";
    if (stat === null || state.files.has(target.path)) return "write";
    if (stat.isDirectory()) {
      return (await emptiesOut(root, target.path, removed)) ? "write" : "blocked";
    }
    if (await sameFileAs(root, target.path, removes)) return "write";
    const sameKind = target.mode === LINK ? stat.isSymbolicLink() : stat.isFile();
    return sameKind && (await bytesMatch(git, target, Number(stat.size))) ? "same" : "blocked";
  };

  // Nothing could bring one back into a repository that is not this one.
  await inParallel(removes, async (file) => {
    if (await isRepository(path.posix.dirname(file.path))) inTheWay.push(file.path);
  });
  await inParallel(wanted, async (target) => {
    const verdict = await judge(target);
    if (verdict === "write") writes.push(target);
    if (verdict === "blocked") inTheWay.push(target.path);
  });
  if (inTheWay.length > 0) throw new CheckpointRefused("inTheWay", inTheWay.sort());
  return writes.sort((a, b) => (a.path < b.path ? -1 : 1));
}

/**
 * Refuses a restore that is too large, or after which the way back would be:
 * the checkpoint of what is there now has to be one that can be restored.
 */
function checkSizes(
  { writes, removes, staged }: RestorePlan,
  targets: readonly Target[],
  state: WorktreeState,
  kept: readonly DiskFile[]
): void {
  const sized = (files: readonly Target[]) =>
    files.map((file) => ({ path: file.path, size: file.blobSize }));
  const overwritten = writes.flatMap((file) => state.files.get(file.path) ?? []);
  refuseTooLarge(sized(writes));
  refuseTooLarge([...removes, ...overwritten]);
  // What the next checkpoint would have to store.
  const inIndex = new Map(staged.map((entry) => [entry.path, entry.id]));
  const changed = targets.filter(
    ({ path: file, mode, lf, raw }) => mode === LINK || inIndex.get(file) !== (lf ?? raw)
  );
  refuseTooLarge([...kept, ...sized(changed)]);
}

export type RestoreFrom = {
  contents: CheckpointContents;
  /** Restores that were cut off, by the checkpoint that was made for each. */
  cutOff: readonly string[];
};

export async function planRestore(
  git: CheckpointGit,
  { contents, cutOff }: RestoreFrom,
  state: WorktreeState,
  scratch: string
): Promise<RestorePlan> {
  const index = path.join(scratch, "checkpoint-index");
  const staged = await listTree(git, contents.index, index);
  const { targets, submodules } = await targetsOf(git, contents, index);
  const present = submodulesOf(state.entries);
  if (submodulesOf(staged) !== present || submodules !== present) {
    throw new CheckpointRefused(
      "submodules",
      state.entries.filter(({ mode }) => mode === SUBMODULE).map((entry) => entry.path)
    );
  }
  const wanted = new Set(targets.map((target) => target.path));
  const known = new Set([
    ...[...staged, ...state.entries].map((entry) => entry.path),
    ...contents.details.absent
  ]);
  // Tracked now or then, and known not to have been on disk then. Or half a file
  // that a restore left when it was cut off.
  const isKnown = ({ path: file }: DiskFile) =>
    known.has(file) || cutOff.some((id) => isTemporaryOf(id, file));
  const others = [...state.files.values()].filter((file) => !wanted.has(file.path));
  const removes = others.filter(isKnown);
  const kept = others.filter((file) => !isKnown(file));
  const missing = targets.filter((target) => {
    const file = state.files.get(target.path);
    return file === undefined || !isSame(target, file);
  });
  const writes = await writesOf(git, missing, state, removes);
  const plan = {
    writes,
    removes,
    kept: kept.map((file) => file.path),
    indexTree: contents.index,
    staged
  };
  checkSizes(plan, targets, state, kept);
  return plan;
}
