// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * Which checkpoints lead back from a restore that did not end: it was cut off,
 * or could not put a file back. `index.lock` says so too, but whoever wants to
 * go on has to delete that. This file stays, and nothing expires while it does.
 * Only who has the lock writes it.
 */

import * as fs from "node:fs/promises";
import * as path from "node:path";

import { replace } from "./apply";
import { isMissing } from "./disk";
import { isCheckpointId } from "./format";

/** In the Git folder of the worktree, so that it goes when the worktree goes. */
export const recordOf = (gitDir: string) => path.join(gitDir, "ggl-unfinished-restore");

/** The IDs, the oldest first. Null when there is something that can't be read. */
export async function readRecord(gitDir: string): Promise<string[] | null> {
  let text: string;
  try {
    text = await fs.readFile(recordOf(gitDir), "latin1");
  } catch (error: unknown) {
    return isMissing(error) ? [] : null;
  }
  const ids = text.split("\n").filter(Boolean);
  return ids.length > 0 && ids.every(isCheckpointId) ? ids : null;
}

/** Replaces the list in one step, so that a crash leaves the old one or the new one. */
export async function writeRecord(gitDir: string, ids: readonly string[]): Promise<void> {
  const file = recordOf(gitDir);
  if (ids.length === 0) return fs.rm(file, { force: true });
  const beside = `${file}.new`;
  await fs.rm(beside, { force: true });
  const handle = await fs.open(beside, "wx");
  try {
    await handle.writeFile(`${ids.join("\n")}\n`);
    await handle.sync();
  } finally {
    await handle.close();
  }
  await replace(beside, file);
}
