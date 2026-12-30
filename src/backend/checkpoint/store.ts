// SPDX-License-Identifier: AGPL-3.0-or-later

/** Turns what a worktree holds into one tree, and gives it a ref. */

import { randomBytes } from "node:crypto";
import * as fs from "node:fs/promises";
import * as path from "node:path";

import { type DiskFile, LINK } from "./disk";
import {
  CHECKPOINT_REFS,
  type CheckpointDetails,
  type CheckpointInfo,
  type CheckpointOrigin,
  DETAILS_FILE,
  detailsText,
  folderKey,
  INDEX_TREE,
  INFO_FILE,
  WORKTREE_TREE
} from "./format";
import { type CheckpointFolders, type CheckpointGit, decode } from "./git";
import { SUBMODULE, type WorktreeState } from "./state";

export type SaveRequest = {
  /** Chosen before the save, so that whoever asked for it can name it. */
  id: string;
  origin: CheckpointOrigin;
  label: string | null;
  /** See {@link CheckpointDetails.absent}. */
  absent?: readonly string[];
};

export const newCheckpointId = () => randomBytes(8).toString("hex");

/** What tells this worktree from the others of its repository. */
export function worktreeOf(folders: CheckpointFolders): { worktree: string; folder: string } {
  const { gitDir, commonDir, root } = folders;
  const worktree = gitDir === commonDir ? "." : path.posix.relative(commonDir, gitDir);
  return { worktree, folder: folderKey(root) };
}

async function storeText(git: CheckpointGit, text: string): Promise<string> {
  return decode(await git.write(["hash-object", "-w", "--stdin"], { input: text })).trim();
}

/** The permission bits that a new file gets here, which the umask decides. Null on Windows. */
async function newFileBits(scratch: string): Promise<number | null> {
  if (process.platform === "win32") return null;
  const probe = path.join(scratch, "probe");
  await fs.writeFile(probe, "");
  return (await fs.stat(probe)).mode & 0o777;
}

/** The bits of a file with the access of a new one, which can be run by who can read it. */
export const bitsFor = (mode: string, usual: number) =>
  mode === "100755" ? usual | ((usual & 0o444) >> 2) : usual;

async function detailsOf(
  files: readonly DiskFile[],
  absent: readonly string[],
  scratch: string
): Promise<CheckpointDetails> {
  const usual = await newFileBits(scratch);
  const crlf = files.flatMap(({ path: file, raw, lf }) =>
    lf === null ? [] : [[file, raw] as const]
  );
  const modes = files.flatMap(({ path: file, mode, permissions }) => {
    if (permissions === null || usual === null || mode === LINK) return [];
    return permissions === bitsFor(mode, usual) ? [] : [[file, permissions] as const];
  });
  return { crlf: new Map(crlf), usual, modes: new Map(modes), absent };
}

async function worktreeTree(
  git: CheckpointGit,
  state: WorktreeState,
  scratch: string
): Promise<string> {
  const index = path.join(scratch, "worktree-index");
  await fs.rm(index, { force: true });
  const env = { GIT_INDEX_FILE: index };
  const submodules = state.entries.filter(({ mode }) => mode === SUBMODULE);
  const lines = [
    ...submodules.map(({ id, path: file }) => `${SUBMODULE} ${id}\t${file}\0`),
    ...[...state.files.values()].map(
      ({ mode, raw, lf, path: file }) => `${mode} ${lf ?? raw}\t${file}\0`
    )
  ];
  await git.write(["update-index", "-z", "--index-info"], { env, input: lines.join("") });
  return decode(await git.write(["write-tree"], { env })).trim();
}

/**
 * Saves a state whose contents are in the object database already. The index
 * comes from the copy that {@link readState} left in `scratch`. Up to the last
 * command nothing names what was written, and Git removes it in time.
 */
export async function storeCheckpoint(
  git: CheckpointGit,
  state: WorktreeState,
  scratch: string,
  { id, origin, label, absent = [] }: SaveRequest
): Promise<CheckpointInfo> {
  const { head, branch, staged, unstaged, untracked } = state;
  const info: CheckpointInfo = {
    schema: 1,
    id,
    createdAt: new Date().toISOString(),
    origin,
    label,
    ...worktreeOf(git.folders),
    head,
    branch,
    staged,
    unstaged,
    untracked
  };
  const env = { GIT_INDEX_FILE: path.join(scratch, "index") };
  const index = decode(await git.write(["write-tree"], { env })).trim();
  const worktree = await worktreeTree(git, state, scratch);
  const details = await storeText(
    git,
    detailsText(await detailsOf([...state.files.values()], absent, scratch))
  );
  const infoBlob = await storeText(git, JSON.stringify(info));
  const lines = [
    `100644 blob ${infoBlob}\t${INFO_FILE}\0`,
    `100644 blob ${details}\t${DETAILS_FILE}\0`,
    `040000 tree ${index}\t${INDEX_TREE}\0`,
    `040000 tree ${worktree}\t${WORKTREE_TREE}\0`
  ];
  const tree = decode(await git.write(["mktree", "-z"], { input: lines.join("") })).trim();
  // Zeros: only if there is no such ref yet.
  const none = "0".repeat(tree.length);
  await git.write(["update-ref", "--no-deref", `${CHECKPOINT_REFS}${id}`, tree, none]);
  return info;
}
