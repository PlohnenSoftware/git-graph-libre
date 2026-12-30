// SPDX-License-Identifier: AGPL-3.0-or-later

/** `index.lock`, which every Git command takes that changes the index or the files. */

import * as fs from "node:fs/promises";
import * as path from "node:path";

import { replace } from "./apply";
import { CheckpointRefused, isCheckpointId } from "./format";

/** Another command is often a short one, such as the `git status` of an editor. */
const WAITS_MS = [50, 100, 200, 400, 800];
/** What a restore writes into the lock while it changes files. Git leaves a lock of its own empty. */
const MARK = "ggl checkpoint ";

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

/** The checkpoint to go back to after a restore that is running or was cut off, if there is one. */
export async function interruptedAt(gitDir: string): Promise<string | null> {
  const held = await holder(gitDir);
  return held?.reason === "interrupted" ? held.files[0] : null;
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
   * after a crash can then be told.
   */
  mark: (id: string) => Promise<void>;
  /** Puts a new index in place and ends the lock with that, as Git does. */
  commit: (from: string) => Promise<void>;
  /** Gives the lock back, unless it has ended. */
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
  let isOurs = true;
  const writeAll = async (bytes: Buffer) => {
    await handle.truncate(0);
    for (let at = 0; at < bytes.length; ) {
      at += (await handle.write(bytes, at, bytes.length - at, at)).bytesWritten;
    }
    await handle.sync();
  };
  return {
    mark: (id) => writeAll(Buffer.from(`${MARK}${id}\n`)),

    async commit(from) {
      const index = path.join(gitDir, "index");
      const { mtimeMs } = await fs.stat(from);
      const mode = await fs.stat(index).then(
        (stat) => stat.mode & 0o777,
        () => null
      );
      await writeAll(await fs.readFile(from));
      if (mode !== null && process.platform !== "win32") await handle.chmod(mode);
      // Not newer than when the files were read, or Git would trust a file changed since.
      const seconds = Math.floor(mtimeMs / 1000);
      await handle.utimes(seconds, seconds);
      await handle.close();
      await replace(lockOf(gitDir), index);
      isOurs = false;
    },

    async release() {
      if (!isOurs) return;
      isOurs = false;
      await handle.close().catch(() => undefined);
      await fs.rm(lockOf(gitDir), { force: true });
    }
  };
}
