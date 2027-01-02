// SPDX-License-Identifier: AGPL-3.0-or-later

/** Which bytes the files of a worktree have, each as the ID of a blob. */

import * as fs from "node:fs/promises";
import * as path from "node:path";

import { type DiskFile, idOnDisk, inParallel, LINK, linkTarget, readable } from "./disk";
import { blobId, CheckpointRefused, toCrlf } from "./format";
import {
  blobSizes,
  type CheckpointGit,
  decode,
  type IndexEntry,
  quotedNames,
  readBlobs
} from "./git";

/** Files whose contents are stored: changed, untracked, or not what the index says. */
export const MAX_STORED_FILES = 20_000;
export const MAX_STORED_BYTES = 512 * 1024 * 1024;
/** Above this a file is stored as it is, without a look at its line ends. */
const MAX_COMPARED_BYTES = 16 * 1024 * 1024;

export type StateOptions = {
  /** For temporary files. */
  scratch: string;
  /**
   * Reads every file, and puts what is not in the object database yet there.
   * Without it, a file that Git calls unchanged and that has the size of its
   * blob is taken to have the same bytes. That is for a preview only: the size
   * and times that Git goes by can be the same after an edit.
   */
  store: boolean;
};

/** A file that is on disk, before its contents are known. */
export type Present = Omit<DiskFile, "raw" | "lf"> & {
  /** The index entry, when Git says that the file holds the same. */
  clean: IndexEntry | null;
};

/** Reads names, and refuses when one of them has no text to stand for it. */
export function named<T>(read: () => T): T {
  try {
    return read();
  } catch {
    throw new CheckpointRefused("names");
  }
}

/** Refuses more than a checkpoint holds, and names the biggest files. */
export function refuseTooLarge(files: readonly { path: string; size: number }[]): void {
  const bytes = files.reduce((sum, { size }) => sum + size, 0);
  if (files.length <= MAX_STORED_FILES && bytes <= MAX_STORED_BYTES) return;
  const biggest = [...files].sort((a, b) => b.size - a.size).slice(0, 5);
  throw new CheckpointRefused(
    "tooLarge",
    biggest.map((file) => file.path)
  );
}

/** The files for which "unchanged" is known to mean other bytes than the blob's. */
async function converted(git: CheckpointGit, files: readonly string[]): Promise<Set<string>> {
  if (files.length === 0) return new Set();
  const output = await git.read(
    ["check-attr", "-z", "--stdin", "filter", "working-tree-encoding", "ident"],
    { input: files.map((file) => `${file}\0`).join("") }
  );
  const fields = named(() => decode(output)).split("\0");
  const found = new Set<string>();
  for (let i = 0; i + 2 < fields.length; i += 3) {
    if (!["unspecified", "unset"].includes(fields[i + 2])) found.add(fields[i]);
  }
  return found;
}

type Contents = Map<string, Pick<DiskFile, "raw" | "lf">>;
type WithBlob = Present & { blob: { id: string; size: number } };

/** Finds files whose only difference to their blob is that they have CRLF. */
async function findCrlf(
  git: CheckpointGit,
  files: readonly WithBlob[],
  contents: Contents
): Promise<void> {
  const wanted = files.map((file) => ({ ...file.blob, file }));
  for await (const { item, bytes } of readBlobs(git, wanted)) {
    const file = path.join(git.folders.root, item.file.path);
    const onDisk = await readable(item.file.path, () => fs.readFile(file));
    if (!toCrlf(bytes).equals(onDisk)) continue;
    contents.set(item.file.path, { raw: blobId(onDisk, item.id), lf: item.id });
  }
}

/** Refuses with the name of the first file that can't be opened, if there is one. */
async function refuseUnreadable(git: CheckpointGit, files: readonly Present[]): Promise<void> {
  const plain = files.filter((file) => file.mode !== LINK);
  await inParallel(plain, async ({ path: file }) => {
    const handle = await readable(file, () => fs.open(path.join(git.folders.root, file), "r"));
    await handle.close();
  });
}

/** Has Git name the bytes of files on disk, and store them if asked to. */
async function hashFiles(
  git: CheckpointGit,
  files: readonly Present[],
  { scratch, store }: StateOptions,
  contents: Contents
): Promise<void> {
  if (files.length === 0) return;
  refuseTooLarge(files);
  const names = await Promise.all(
    files.map(async (file, i) => {
      if (file.mode !== LINK) return file.path;
      // Git would read the file that a link leads to, so the target gets a file.
      const target = path.join(scratch, `link-${i}`);
      await fs.writeFile(target, await linkTarget(path.join(git.folders.root, file.path)));
      return target;
    })
  );
  const args = ["hash-object", ...(store ? ["-w"] : []), "--no-filters", "--stdin-paths"];
  const run = store ? git.write : git.read;
  const output = await run(args, { input: quotedNames(names) }).catch(async (error: unknown) => {
    // Git says it only in words.
    await refuseUnreadable(git, files);
    throw error;
  });
  const ids = decode(output).split("\n");
  files.forEach((file, i) => {
    contents.set(file.path, { raw: ids[i], lf: null });
  });
}

/** Gives every file the ID of its bytes. Whether they stayed so is for the caller to check. */
export async function readContents(
  git: CheckpointGit,
  files: readonly Present[],
  options: StateOptions
): Promise<Contents> {
  const contents: Contents = new Map();
  const clean = files.flatMap((file) => {
    const plain = file.clean !== null && file.mode !== LINK && file.clean.mode !== LINK;
    return plain && file.clean !== null ? [{ ...file, id: file.clean.id }] : [];
  });
  const sizes = await blobSizes(
    git,
    clean.map(({ id }) => id)
  );
  const odd = await converted(
    git,
    clean.map((file) => file.path)
  );
  const ofSameSize: WithBlob[] = [];
  const longer: WithBlob[] = [];
  for (const { id, ...file } of clean) {
    const size = sizes.get(id);
    if (size === undefined || odd.has(file.path)) continue;
    const withBlob = { ...file, blob: { id, size } };
    if (size === file.size) ofSameSize.push(withBlob);
    else if (size < file.size && file.size <= MAX_COMPARED_BYTES) longer.push(withBlob);
  }
  await inParallel(ofSameSize, async ({ path: file, size, blob }) => {
    const read = () => idOnDisk(path.join(git.folders.root, file), size, blob.id);
    const id = options.store ? await readable(file, read) : blob.id;
    if (id === blob.id) contents.set(file, { raw: blob.id, lf: null });
  });
  await findCrlf(git, longer, contents);
  await hashFiles(
    git,
    files.filter((file) => !contents.has(file.path)),
    options,
    contents
  );
  return contents;
}
