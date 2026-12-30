// SPDX-License-Identifier: AGPL-3.0-or-later

/** What is on disk in a worktree. Links are looked at and never followed. */

import { createHash } from "node:crypto";
import { type BigIntStats, constants } from "node:fs";
import * as fs from "node:fs/promises";
import * as path from "node:path";

import { CheckpointRefused } from "./format";

export const LINK = "120000";

export type DiskFile = {
  path: string;
  mode: "100644" | "100755" | typeof LINK;
  size: number;
  /** See {@link signatureOf}. */
  signature: string;
  /** Permission bits; null where there are none. */
  permissions: number | null;
  /** The ID of a blob with the bytes on disk. */
  raw: string;
  /** The blob that has them with LF, when they have CRLF and that is all that differs. */
  lf: string | null;
};

/** Files looked at or read at the same time. */
const PARALLEL = 32;

export async function inParallel<T>(
  items: readonly T[],
  use: (item: T) => Promise<void>
): Promise<void> {
  const queue = items.values();
  const worker = async () => {
    for (const item of queue) await use(item);
  };
  await Promise.all(Array.from({ length: Math.min(PARALLEL, items.length) }, worker));
}

export function isMissing(error: unknown): boolean {
  const { code } = error as NodeJS.ErrnoException;
  return code === "ENOENT" || code === "ENOTDIR";
}

export async function statOf(file: string): Promise<BigIntStats | null> {
  try {
    return await fs.lstat(file, { bigint: true });
  } catch (error: unknown) {
    if (isMissing(error)) return null;
    throw error;
  }
}

/** Changes whenever the file is written, replaced or made executable. */
export function signatureOf(stat: BigIntStats): string {
  return [stat.dev, stat.ino, stat.mode, stat.size, stat.mtimeNs, stat.ctimeNs].join(":");
}

export async function signatureAt(file: string): Promise<string | null> {
  const stat = await statOf(file);
  return stat === null ? null : signatureOf(stat);
}

/** What is at a path, or what stands where one of its folders would be. */
export type Found = {
  stat: BigIntStats | null;
  blockedBy: { path: string; isLink: boolean } | null;
};

export type Disk = (file: string) => Promise<Found>;

/** Looks paths up. What a folder is gets read once for everything below it. */
export function diskOf(root: string): Disk {
  type Folder = "there" | "missing" | NonNullable<Found["blockedBy"]>;
  const folders = new Map<string, Promise<Folder>>([[".", Promise.resolve("there")]]);

  const readFolder = async (folder: string): Promise<Folder> => {
    const above = await folderAt(path.posix.dirname(folder));
    if (above !== "there") return above;
    const stat = await statOf(path.join(root, folder));
    if (stat === null) return "missing";
    return stat.isDirectory() ? "there" : { path: folder, isLink: stat.isSymbolicLink() };
  };
  const folderAt = (folder: string): Promise<Folder> => {
    const found = folders.get(folder) ?? readFolder(folder);
    folders.set(folder, found);
    return found;
  };

  return async (file) => {
    const folder = await folderAt(path.posix.dirname(file));
    if (folder === "missing") return { stat: null, blockedBy: null };
    if (folder !== "there") return { stat: null, blockedBy: folder };
    return { stat: await statOf(path.join(root, file)), blockedBy: null };
  };
}

/** The target of a link as the bytes that Git stores for it. */
export async function linkTarget(file: string): Promise<Buffer> {
  if (process.platform !== "win32") return fs.readlink(file, { encoding: "buffer" });
  return Buffer.from((await fs.readlink(file)).replaceAll("\\", "/"));
}

const PIECE_BYTES = 256 * 1024;
/** Without following a link that has just come there, or waiting for a pipe. Not on Windows. */
const READ_FLAGS = constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0) | (constants.O_NONBLOCK ?? 0);

/**
 * The ID of the blob that has the bytes of a file, in the format of `like`, or
 * null when the file does not have `size` bytes. Reads it piece by piece.
 */
export async function idOnDisk(file: string, size: number, like: string): Promise<string | null> {
  const handle = await fs.open(file, READ_FLAGS);
  try {
    const hash = createHash(like.length === 40 ? "sha1" : "sha256").update(`blob ${size}\0`);
    // One more, to notice a file that has grown.
    const piece = Buffer.allocUnsafe(Math.min(PIECE_BYTES, size + 1));
    let length = 0;
    for (;;) {
      const { bytesRead } = await handle.read(piece, 0, piece.length, null);
      if (bytesRead === 0) return length === size ? hash.digest("hex") : null;
      length += bytesRead;
      if (length > size) return null;
      hash.update(piece.subarray(0, bytesRead));
    }
  } finally {
    await handle.close();
  }
}

/** Reads a file, and names it when it can't be read or is not there any more. */
export async function readable<T>(file: string, read: () => Promise<T>): Promise<T> {
  try {
    return await read();
  } catch (error: unknown) {
    const { code } = error as NodeJS.ErrnoException;
    if (["EACCES", "EBUSY", "EPERM"].includes(code ?? "")) {
      throw new CheckpointRefused("unreadable", [file]);
    }
    if (["ENOENT", "ENOTDIR", "ELOOP"].includes(code ?? "")) {
      throw new CheckpointRefused("changing", [file]);
    }
    throw error;
  }
}
