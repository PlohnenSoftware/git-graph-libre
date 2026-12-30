// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * Writes and removes the files of a restore, and takes it all back when one of
 * them fails. Every file is looked at again right before it is touched: one
 * that is not what the present state's checkpoint holds is left alone, and the
 * restore ends.
 */

import * as fs from "node:fs/promises";
import * as path from "node:path";

import { signatureAt, statOf } from "./disk";
import { blobId, CheckpointRefused, toCrlf } from "./format";
import { blobSizes, type CheckpointGit, readBlobs } from "./git";
import type { RestorePlan, Target } from "./plan";
import { type DiskFile, LINK, type WorktreeState } from "./state";
import { executable } from "./store";

/** Files were changed and could not all be put back. */
export class RestoreIncomplete extends Error {
  /** The files that are not as they were. */
  readonly files: readonly string[];

  constructor(files: readonly string[], cause: unknown) {
    super("the restore failed, and some files could not be put back", { cause });
    this.name = "RestoreIncomplete";
    this.files = files;
  }
}

/** One step that was carried out. */
type Step =
  | { did: "removed"; file: DiskFile }
  | { did: "wrote"; path: string; signature: string; before: DiskFile | null }
  | { did: "made"; folder: string }
  | { did: "unmade"; folder: string };

const PERMISSION_WAITS_MS = [20, 100, 300, 1000];

/** Renames over a file. On Windows a virus scanner can hold one open for a moment. */
export async function replace(from: string, to: string): Promise<void> {
  for (const wait of PERMISSION_WAITS_MS) {
    try {
      await fs.rename(from, to);
      return;
    } catch (error: unknown) {
      const { code } = error as NodeJS.ErrnoException;
      if (process.platform !== "win32" || !["EPERM", "EACCES", "EBUSY"].includes(code ?? "")) {
        throw error;
      }
      await new Promise((resolve) => setTimeout(resolve, wait));
    }
  }
  await fs.rename(from, to);
}

async function setPermissions(file: string, like: Target | DiskFile): Promise<void> {
  if (process.platform === "win32") return;
  const usual = (await fs.stat(file)).mode & 0o777;
  const wanted = like.permissions ?? (like.mode === "100755" ? executable(usual) : usual);
  if (wanted !== usual) await fs.chmod(file, wanted);
}

/** The folders above a path, the outermost first. */
const parentsOf = (file: string): string[] => {
  const folders: string[] = [];
  for (let at = path.posix.dirname(file); at !== "."; at = path.posix.dirname(at)) {
    folders.unshift(at);
  }
  return folders;
};

export function createApplier(git: CheckpointGit, state: WorktreeState, id: string) {
  const { root } = git.folders;
  const steps: Step[] = [];
  const at = (file: string) => path.join(root, file);
  let temporary = 0;

  async function makeParents(file: string): Promise<void> {
    for (const folder of parentsOf(file)) {
      const stat = await statOf(at(folder));
      if (stat?.isDirectory()) continue;
      // Nothing is written through a link that has just taken a folder's place.
      if (stat !== null) throw new CheckpointRefused("changing", [folder]);
      await fs.mkdir(at(folder));
      steps.push({ did: "made", folder });
    }
  }

  /** Removes a folder that holds nothing but empty folders. Fails when it holds more. */
  async function removeEmpty(folder: string): Promise<void> {
    for (const name of await fs.readdir(at(folder))) await removeEmpty(`${folder}/${name}`);
    await fs.rmdir(at(folder));
    steps.push({ did: "unmade", folder });
  }

  /**
   * Puts bytes at a path in one step, so that nobody reads half a file.
   * `expected` is the signature of what it replaces, or null for nothing.
   */
  async function put(
    file: string,
    bytes: Buffer,
    like: Target | DiskFile,
    expected: string | null
  ): Promise<string> {
    const beside = path.join(path.dirname(at(file)), `.ggl-${id}-${temporary++}`);
    try {
      if (like.mode === LINK) {
        const target = process.platform === "win32" ? bytes.toString("utf8") : bytes;
        await fs.symlink(target, beside);
      } else {
        await fs.writeFile(beside, bytes, { flag: "wx" });
        await setPermissions(beside, like);
      }
      if ((await signatureAt(at(file))) !== expected) {
        throw new CheckpointRefused("changing", [file]);
      }
      await replace(beside, at(file));
    } catch (error: unknown) {
      await fs.rm(beside, { force: true }).catch(() => undefined);
      throw error;
    }
    return (await signatureAt(at(file))) ?? "";
  }

  async function remove(file: DiskFile): Promise<void> {
    if ((await signatureAt(at(file.path))) !== file.signature) {
      throw new CheckpointRefused("changing", [file.path]);
    }
    await fs.unlink(at(file.path));
    steps.push({ did: "removed", file });
  }

  async function write(target: Target, blob: Buffer): Promise<void> {
    const bytes = target.lf === null ? blob : toCrlf(blob);
    if (blobId(bytes, target.raw) !== target.raw) throw new CheckpointRefused("damaged");
    await makeParents(target.path);
    const stat = await statOf(at(target.path));
    if (stat?.isDirectory()) await removeEmpty(target.path);
    const before = state.files.get(target.path) ?? null;
    const signature = await put(target.path, bytes, target, before?.signature ?? null);
    steps.push({ did: "wrote", path: target.path, signature, before });
  }

  /** The bytes a file had, from the checkpoint of the present state. */
  async function bytesOf(file: DiskFile): Promise<Buffer> {
    const blob = file.lf ?? file.raw;
    const size = (await blobSizes(git, [blob])).get(blob) ?? 0;
    for await (const { bytes } of readBlobs(git, [{ id: blob, size }])) {
      return file.lf === null ? bytes : toCrlf(bytes);
    }
    throw new Error(`nothing to put back for ${file.path}`);
  }

  async function undoStep(step: Step): Promise<void> {
    if (step.did === "made") {
      // Something else may have come into it since.
      await fs.rmdir(at(step.folder)).catch(() => undefined);
    } else if (step.did === "unmade") {
      await fs.mkdir(at(step.folder), { recursive: true });
    } else if (step.did === "removed") {
      await fs.mkdir(path.dirname(at(step.file.path)), { recursive: true });
      await put(step.file.path, await bytesOf(step.file), step.file, null);
    } else if (step.before !== null) {
      await put(step.path, await bytesOf(step.before), step.before, step.signature);
    } else {
      if ((await signatureAt(at(step.path))) !== step.signature) throw new Error("it has changed");
      await fs.unlink(at(step.path));
    }
  }

  return {
    async apply({ writes, removes }: RestorePlan): Promise<void> {
      // First, since a file and a folder can want the same name.
      for (const file of removes) await remove(file);
      const wanted = writes.map((target) => ({
        id: target.lf ?? target.raw,
        size: target.blobSize,
        target
      }));
      for await (const { item, bytes } of readBlobs(git, wanted)) await write(item.target, bytes);
    },

    /** Puts everything back, the last step first. Throws when a file is not as it was. */
    async undo(cause: unknown): Promise<void> {
      const failed: string[] = [];
      for (const step of steps.reverse()) {
        try {
          await undoStep(step);
        } catch {
          if (step.did === "removed") failed.push(step.file.path);
          if (step.did === "wrote") failed.push(step.path);
        }
      }
      if (failed.length > 0) throw new RestoreIncomplete(failed, cause);
    },

    /** Folders that a removed file leaves empty go too, as they do with Git. */
    async tidy(): Promise<void> {
      const folders = steps.flatMap((step) =>
        step.did === "removed" ? parentsOf(step.file.path) : []
      );
      for (const folder of [...new Set(folders)].sort((a, b) => b.length - a.length)) {
        await fs.rmdir(at(folder)).catch(() => undefined);
      }
    }
  };
}
