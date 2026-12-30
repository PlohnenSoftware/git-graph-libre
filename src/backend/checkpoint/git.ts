// SPDX-License-Identifier: AGPL-3.0-or-later

/** Git for checkpoints: one worktree, no hooks, no replaced objects, nothing of the caller's. */

import * as fs from "node:fs/promises";
import * as os from "node:os";
import * as path from "node:path";

import { hardenedArgs, hardenedEnvironment } from "@/agent/git";
import { GitCommandError, type GitCommandRecorder, runGuardedGit } from "@/backend/utils/gitRunner";

/** The canonical folders of the one worktree that is saved or restored. */
export type CheckpointFolders = { root: string; gitDir: string; commonDir: string };

export type CheckpointContext = {
  folders: CheckpointFolders;
  /** Absolute path of the Git program. */
  binary: string;
  record?: GitCommandRecorder;
  /** For the reads. Writes are never stopped halfway. */
  timeoutMs: number;
};

export type RunOptions = {
  input?: string | Uint8Array;
  env?: Readonly<NodeJS.ProcessEnv>;
  maxOutputBytes?: number;
};

export type CheckpointGit = {
  folders: CheckpointFolders;
  read: (args: readonly string[], options?: RunOptions) => Promise<Buffer>;
  write: (args: readonly string[], options?: RunOptions) => Promise<Buffer>;
};

/** Settings that would let a temporary index leave files in the Git folder, or a ref a log. */
const PLAIN_FILES: readonly string[] = [
  "-c",
  "core.splitIndex=false",
  "-c",
  "core.untrackedCache=false",
  "-c",
  "core.logAllRefUpdates=false"
];

export function createCheckpointGit(context: CheckpointContext): CheckpointGit {
  const { folders, binary, record, timeoutMs } = context;
  const run =
    (kind: "query" | "action") =>
    (args: readonly string[], { env, ...options }: RunOptions = {}) =>
      runGuardedGit({
        label: `checkpoint.${args[0]}`,
        kind,
        args: [...PLAIN_FILES, ...hardenedArgs(args)],
        repo: folders.root,
        binary,
        record,
        extraEnv: { ...hardenedEnvironment(), GIT_NO_REPLACE_OBJECTS: "1", ...env },
        ...(kind === "query" ? { timeoutMs } : {}),
        ...options
      });
  return { folders, read: run("query"), write: run("action") };
}

/** A line of `ls-files -v -s`. */
export type IndexEntry = { tag: string; mode: string; id: string; stage: string; path: string };

const decoder = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true });

/** Output as text. Throws when a name in it is not UTF-8. */
export function decode(bytes: Uint8Array): string {
  return decoder.decode(bytes);
}

/** The records of an output with `-z`. */
export function records(bytes: Uint8Array): string[] {
  return decode(bytes).split("\0").filter(Boolean);
}

/** The first line of an answer, or null when Git exits with 1 for "there is none". */
export async function optionalLine(
  git: CheckpointGit,
  args: readonly string[]
): Promise<string | null> {
  try {
    return decode(await git.read(args)).split("\n")[0];
  } catch (error: unknown) {
    if (error instanceof GitCommandError && error.record.error?.exitCode === 1) return null;
    throw error;
  }
}

/** A folder of this user's own for temporary indexes, deleted afterwards. */
export async function withScratch<T>(use: (dir: string) => Promise<T>): Promise<T> {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "ggl-checkpoint-"));
  try {
    return await use(dir);
  } finally {
    // What stays behind holds no file contents, and must not hide the result.
    await fs.rm(dir, { recursive: true, force: true, maxRetries: 3 }).catch(() => undefined);
  }
}

const BATCH_OBJECTS = 1000;
const BATCH_BYTES = 32 * 1024 * 1024;
/** More than `<id> blob <size>` and the line ends take. */
const HEADER_BYTES = 128;

export type Sized = { id: string; size: number };

function batches<T extends Sized>(wanted: readonly T[]): T[][] {
  const all: T[][] = [];
  let bytes = 0;
  for (const item of wanted) {
    const last = all.at(-1);
    if (last && last.length < BATCH_OBJECTS && bytes + item.size <= BATCH_BYTES) {
      last.push(item);
      bytes += item.size;
    } else {
      all.push([item]);
      bytes = item.size;
    }
  }
  return all;
}

/** Reads blobs in order, a bounded amount at a time. */
export async function* readBlobs<T extends Sized>(
  git: CheckpointGit,
  wanted: readonly T[]
): AsyncGenerator<{ item: T; bytes: Buffer }> {
  for (const batch of batches(wanted)) {
    const total = batch.reduce((sum, { size }) => sum + size + HEADER_BYTES, 0);
    const output = await git.read(["cat-file", "--batch"], {
      input: batch.map(({ id }) => `${id}\n`).join(""),
      maxOutputBytes: total
    });
    let at = 0;
    for (const item of batch) {
      const end = output.indexOf(10, at);
      if (output.toString("latin1", at, end) !== `${item.id} blob ${item.size}`) {
        throw new Error(`Git did not give the file ${item.id}`);
      }
      yield { item, bytes: output.subarray(end + 1, end + 1 + item.size) };
      at = end + 1 + item.size + 1;
    }
  }
}

/** The sizes of blobs. What is no blob, or not there, is left out. */
export async function blobSizes(
  git: CheckpointGit,
  ids: Iterable<string>
): Promise<Map<string, number>> {
  const wanted = [...new Set(ids)];
  if (wanted.length === 0) return new Map();
  const output = decode(
    await git.read(["cat-file", "--batch-check"], { input: wanted.map((id) => `${id}\n`).join("") })
  );
  const sizes = new Map<string, number>();
  for (const line of output.split("\n")) {
    const [id, type, size] = line.split(" ");
    if (type === "blob") sizes.set(id, Number(size));
  }
  return sizes;
}

/** For a list of names on stdin: Git takes one in quotes with any character in it. */
export function quotedNames(names: readonly string[]): string {
  return names
    .map(
      (name) =>
        `"${name.replace(/["\\\n\r]/g, (c) => ({ "\n": "\\n", "\r": "\\r" })[c] ?? `\\${c}`)}"\n`
    )
    .join("");
}
