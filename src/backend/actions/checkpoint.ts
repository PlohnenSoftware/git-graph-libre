// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * Saves a worktree's staged, unstaged and untracked work to a ref of our own,
 * and puts it back. Neither moves HEAD or a branch. Only the person's click
 * leads here; see `checkpointDialog.ts`.
 */

import * as fs from "node:fs/promises";
import * as path from "node:path";

import { createApplier } from "@/backend/checkpoint/apply";
import type { StateOptions } from "@/backend/checkpoint/contents";
import {
  CHECKPOINT_REFS,
  type CheckpointInfo,
  type CheckpointRefusal,
  CheckpointRefused
} from "@/backend/checkpoint/format";
import {
  type CheckpointContext,
  type CheckpointGit,
  createCheckpointGit,
  withScratch
} from "@/backend/checkpoint/git";
import { interruptedAt, isLocked, takeLock, waitUntilFree } from "@/backend/checkpoint/lock";
import { planRestore, type RestorePlan } from "@/backend/checkpoint/plan";
import {
  checkUnchanged,
  copyIndex,
  fingerprintOf,
  readState,
  type WorktreeState
} from "@/backend/checkpoint/state";
import { type SaveRequest, storeCheckpoint, worktreeOf } from "@/backend/checkpoint/store";
import {
  type CheckpointContents,
  findCheckpoint,
  loadCheckpoints,
  loadContents,
  type SavedCheckpoint
} from "@/backend/queries/checkpoints";
import { otherOperationOf, rebaseStateDirOf } from "@/backend/queries/operationState";

type Counts = Pick<WorktreeState, "staged" | "unstaged" | "untracked">;

/** What the worktree holds, in numbers for the person. */
export type SavePreview = Counts & {
  /** Folders with a repository of their own, which are not saved. */
  nested: number;
};

/**
 * What the worktree holds while no Git command changes it: a checkout that is
 * halfway through would give a mix of two commits.
 */
async function readUnlocked(git: CheckpointGit, options: StateOptions): Promise<WorktreeState> {
  const { gitDir } = git.folders;
  await waitUntilFree(gitDir);
  const state = await readState(git, options);
  if (!(await isLocked(gitDir))) return state;
  // One has begun since. Whether it changed anything shows once it has ended.
  await waitUntilFree(gitDir);
  await checkUnchanged(git, state);
  if (await isLocked(gitDir)) throw refuse("locked");
  return state;
}

/** Throws what a save would refuse. */
export function previewSave(context: CheckpointContext): Promise<SavePreview> {
  const git = createCheckpointGit(context);
  return withScratch(async (scratch) => {
    const state = await readUnlocked(git, { scratch, store: false });
    const { staged, unstaged, untracked, nested } = state;
    return { staged, unstaged, untracked, nested: nested.length };
  });
}

export function saveCheckpoint(
  context: CheckpointContext,
  request: SaveRequest
): Promise<CheckpointInfo> {
  const git = createCheckpointGit(context);
  return withScratch(async (scratch) => {
    const state = await readUnlocked(git, { scratch, store: true });
    return storeCheckpoint(git, state, scratch, request);
  });
}

export type RestorePreview = {
  info: CheckpointInfo;
  written: number;
  removed: number;
  /** Untracked files that stay, since the checkpoint doesn't know them. */
  kept: number;
  /** Whether another commit is checked out than when it was saved. */
  headMoved: boolean;
  /** What is there now. */
  present: Counts;
  /** What the restore has to find as it is now. */
  shown: Shown;
};

type Shown = { tree: string; state: string };

const refuse = (reason: CheckpointRefusal) => new CheckpointRefused(reason);

async function isRunning(gitDir: string): Promise<boolean> {
  if (rebaseStateDirOf(gitDir) !== null || otherOperationOf(gitDir) !== null) return true;
  // Between two picks of a series there is only this one.
  return (await fs.stat(path.join(gitDir, "sequencer")).catch(() => null)) !== null;
}

type Found = { saved: SavedCheckpoint; contents: CheckpointContents };

/** The checkpoint, if it can be restored into this worktree. */
async function open(git: CheckpointGit, id: string): Promise<Found> {
  const saved = await findCheckpoint(git, id);
  if (typeof saved === "string") throw refuse(saved);
  const { worktree, folder } = worktreeOf(git.folders);
  const isHere = saved.info.worktree === worktree && saved.info.folder === folder;
  if (!isHere) throw refuse("otherWorktree");
  if (await isRunning(git.folders.gitDir)) throw refuse("operation");
  const contents = await loadContents(git, saved.tree);
  if (contents === null) throw refuse("damaged");
  return { saved, contents };
}

export function previewRestore(context: CheckpointContext, id: string): Promise<RestorePreview> {
  const git = createCheckpointGit(context);
  return withScratch(async (scratch) => {
    const { saved, contents } = await open(git, id);
    const state = await readUnlocked(git, { scratch, store: false });
    const plan = await planRestore(git, { id, contents }, state, scratch);
    const { staged, unstaged, untracked } = state;
    return {
      present: { staged, unstaged, untracked },
      info: saved.info,
      written: plan.writes.length,
      removed: plan.removes.length,
      kept: plan.kept.length,
      headMoved: state.head !== saved.info.head,
      shown: { tree: saved.tree, state: fingerprintOf(state) }
    };
  });
}

export type RestoreRequest = {
  id: string;
  /** From the preview that the person has seen. */
  shown: Shown;
  /** The ID for the checkpoint of the present state. */
  safetyId: string;
};

export type RestoreResult = Pick<RestorePreview, "written" | "removed" | "kept">;

/** The checkpoint's index, with the file times of the files that are there now. */
async function buildIndex(git: CheckpointGit, plan: RestorePlan, scratch: string): Promise<string> {
  const index = path.join(scratch, "new-index");
  await copyIndex(git.folders.gitDir, index);
  const env = { GIT_INDEX_FILE: index };
  await git.write(["read-tree", "-m", "-i", plan.indexTree], { env });
  // Git takes a file of another size than the index remembers for a changed one,
  // without a look at its line ends. What was written is to be read anew.
  const written = new Set(plan.writes.map((file) => file.path));
  const forgotten = plan.staged.filter((entry) => written.has(entry.path));
  await git.write(["update-index", "-z", "--index-info"], {
    env,
    input: forgotten.map(({ mode, id, path: file }) => `${mode} ${id}\t${file}\0`).join("")
  });
  // Exits with 1 when files differ from the index, which is what a checkpoint is for.
  await git.write(["update-index", "-q", "--refresh"], { env }).catch(() => undefined);
  return index;
}

/**
 * Puts a checkpoint back, after the present state was saved under `safetyId`.
 * Until the new index is in place every step can be undone, and an error means
 * that the worktree is as it was, or a {@link RestoreIncomplete} says what is
 * not. After that nothing can fail any more.
 */
export function restoreCheckpoint(
  context: CheckpointContext,
  { id, shown, safetyId }: RestoreRequest
): Promise<RestoreResult> {
  const git = createCheckpointGit(context);
  const { gitDir } = git.folders;
  return withScratch(async (scratch) => {
    const lock = await takeLock(gitDir);
    try {
      const { saved, contents } = await open(git, id);
      const state = await readState(git, { scratch, store: true });
      if (saved.tree !== shown.tree || fingerprintOf(state) !== shown.state) {
        throw refuse("changed");
      }
      const plan = await planRestore(git, { id, contents }, state, scratch);
      await storeCheckpoint(git, state, scratch, {
        id: safetyId,
        origin: "restore",
        label: null,
        absent: plan.writes.map((file) => file.path).filter((file) => !state.files.has(file))
      });

      await lock.mark(safetyId);

      const applier = createApplier(git, state, safetyId);
      try {
        await applier.apply(plan);
        await lock.commit(await buildIndex(git, plan, scratch));
      } catch (error: unknown) {
        await applier.undo(error);
        throw error;
      }
      await applier.tidy();
      const { writes, removes, kept } = plan;
      return { written: writes.length, removed: removes.length, kept: kept.length };
    } finally {
      await lock.release();
    }
  });
}

/** Deletes the ref if it still leads to `tree`. Git removes the contents in time. */
export async function deleteCheckpoint(
  context: CheckpointContext,
  id: string,
  tree: string
): Promise<void> {
  const git = createCheckpointGit(context);
  // Never the branch that a symbolic ref of this name leads to.
  await git.write(["update-ref", "--no-deref", "-d", `${CHECKPOINT_REFS}${id}`, tree]);
}

const DAY_MS = 24 * 60 * 60 * 1000;

export type Expired = { deleted: string[]; failed: string[] };

/**
 * Deletes the checkpoints of every worktree that are older than `days`. Only a
 * policy that a person has accepted asks for that. What a restore that was cut
 * off needs for the way back stays until somebody has seen to it.
 */
export async function expireCheckpoints(
  context: CheckpointContext,
  days: number
): Promise<Expired> {
  const { checkpoints } = await loadCheckpoints(createCheckpointGit(context));
  const oldest = Date.now() - days * DAY_MS;
  const expired: Expired = { deleted: [], failed: [] };
  for (const { info, tree } of checkpoints) {
    if (Date.parse(info.createdAt) >= oldest) continue;
    const gitDir = path.join(context.folders.commonDir, info.worktree);
    if ((await interruptedAt(gitDir)) === info.id) continue;
    await deleteCheckpoint(context, info.id, tree).then(
      () => expired.deleted.push(info.id),
      () => expired.failed.push(info.id)
    );
  }
  return expired;
}
