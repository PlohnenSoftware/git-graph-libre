// SPDX-License-Identifier: AGPL-3.0-or-later

/** `index.lock`, which every Git command takes that changes the index or the files. */

import * as fs from "node:fs/promises";
import * as path from "node:path";

import { replace, unlink } from "./apply";
import { CheckpointRefused, isCheckpointId } from "./format";

/** Another command is often a short one, such as the `git status` of an editor. */
const WAITS_MS = [50, 100, 200, 400, 800];
/** What a restore writes into the lock while it changes files. Git leaves a lock of its own empty. */
const MARK = "ggl checkpoint ";

/** Where a new index is written. Only who has the lock uses it. */
const NEW_INDEX = "ggl-new-index";

const lockOf = (gitDir: string) => path.join(gitDir, "index.lock");
const pause = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/** Why the index can't be used now, or null when nobody has the lock. */
async function holder(gitDir: string): Promise<CheckpointRefused | null> {
  let start: string;
  try {
    const handle = await fs.open(lockOf(gitDir), "r");
    try {
      const bytes = Buffer.alloc(MARK.length + 16);
      const { bytesRead } = await handle.read(bytes, 0, bytes.length, 0);
      start = bytes.toString("latin1", 0, bytesRead);
    } finally {
      await handle.close();
    }
  } catch (error: unknown) {
    const isFree = (error as NodeJS.ErrnoException).code === "ENOENT";
    return isFree ? null : new CheckpointRefused("locked");
  }
  const id = start.startsWith(MARK) ? start.slice(MARK.length) : "";
  return isCheckpointId(id)
    ? new CheckpointRefused("interrupted", [id])
    : new CheckpointRefused("locked");
}

export const isLocked = async (gitDir: string) => (await holder(gitDir)) !== null;

/** Waits a moment for the command that has the lock, and refuses when it keeps it. */
export async function waitUntilFree(gitDir: string): Promise<void> {
  for (const wait of WAITS_MS) {
    if (!(await isLocked(gitDir))) return;
    await pause(wait);
  }
  const held = await holder(gitDir);
  if (held !== null) throw held;
}

export type IndexLock = {
  /**
   * Says which checkpoint holds what was there before. Whoever finds the lock
   * after a crash can then be told. It says so until the lock is gone.
   */
  mark: (id: string) => Promise<void>;
  /** Puts a new index in place, in one step. */
  commit: (from: string) => Promise<void>;
  /** Gives the lock back. What was done stays done, so this never throws. */
  release: () => Promise<void>;
};

export async function takeLock(gitDir: string): Promise<IndexLock> {
  await waitUntilFree(gitDir);
  let handle: fs.FileHandle;
  try {
    handle = await fs.open(lockOf(gitDir), "wx");
  } catch (error: unknown) {
    if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
    throw (await holder(gitDir)) ?? new CheckpointRefused("locked");
  }
  // Both times by its path: with Node 22.15 on Windows that gives another device
  // than the handle does, and our own lock would never be ours.
  const atPath = () => fs.lstat(lockOf(gitDir), { bigint: true }).catch(() => null);
  const mine = await atPath();
  /** Somebody can have deleted it, and another command can have made its own. */
  const isOurs = async () => {
    const now = await atPath();
    return now !== null && now.ino === mine?.ino && now.dev === mine.dev;
  };
  return {
    async mark(id) {
      await handle.write(Buffer.from(`${MARK}${id}\n`), 0, undefined, 0);
      await handle.sync();
    },

    async commit(from) {
      const [index, beside] = [path.join(gitDir, "index"), path.join(gitDir, NEW_INDEX)];
      const { mtimeMs } = await fs.stat(from);
      const mode = await fs.stat(index).then(
        (stat) => stat.mode & 0o777,
        () => null
      );
      // Written beside it, for a rename within one disk.
      await fs.rm(beside, { force: true });
      const made = await fs.open(beside, "wx");
      try {
        await made.writeFile(await fs.readFile(from));
        await made.sync();
        if (mode !== null && process.platform !== "win32") await made.chmod(mode);
        // Not newer than when the files were read, or Git would trust a file changed since.
        const seconds = Math.floor(mtimeMs / 1000);
        await made.utimes(seconds, seconds);
      } finally {
        await made.close();
      }
      if (!(await isOurs())) throw new CheckpointRefused("changing");
      await replace(beside, index);
    },

    async release() {
      const isStillOurs = await isOurs();
      await handle.close().catch(() => undefined);
      // One that stays says what it is about.
      if (isStillOurs) await unlink(lockOf(gitDir)).catch(() => undefined);
    }
  };
}
