// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * What a checkpoint is made of. The ref names a tree and not a commit, because
 * `git log --all` and every other walk over "all refs" passes over a ref that
 * leads to no commit. The tree holds:
 *
 * - `checkpoint.json`: {@link CheckpointInfo}
 * - `details.json`: {@link CheckpointDetails}
 * - `index`: the staged version of every file
 * - `worktree`: every file on disk that is not ignored
 */

import { createHash } from "node:crypto";

export const CHECKPOINT_REFS = "refs/ggl/checkpoints/";
export const INFO_FILE = "checkpoint.json";
export const DETAILS_FILE = "details.json";
export const INDEX_TREE = "index";
export const WORKTREE_TREE = "worktree";
/** Characters of the text that says what a checkpoint is for. */
export const LABEL_CHARS = 100;
/** Far more than {@link CheckpointInfo} takes. */
export const INFO_LIMIT_BYTES = 16 * 1024;

const ID = /^[0-9a-f]{16}$/;
const OBJECT_ID = /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/;
const SHA256 = /^[0-9a-f]{64}$/;
/** Refused in a label: line breaks, and characters that hide or reorder text. */
const HIDDEN_CHARACTER =
  /[\p{Cc}\p{Cf}\p{Co}\p{Cn}\p{Cs}\p{Zl}\p{Zp}\u115f\u1160\u2800\u3164\uffa0]/u;

/**
 * Why nothing was saved or restored:
 *
 * - `conflicts`, `flags`, `submodules`, `links`, `names`, `tooLarge`: what the
 *   worktree holds can't be saved exactly; flags are assume-unchanged,
 *   skip-worktree and intent-to-add
 * - `changing`, `changed`: files changed meanwhile, or since they were shown
 * - `otherWorktree`: the checkpoint is another worktree's, or the folder is not its top
 * - `operation`: a rebase, merge, cherry-pick or revert is in progress
 * - `locked`: another Git command is running, or one has crashed
 * - `interrupted`: a restore is running, or was cut off; `files` holds the ID of
 *   the checkpoint with what was there before
 * - `unreadable`: another program keeps a file to itself, or it may not be read
 * - `inTheWay`: something that no checkpoint would hold is in a file's place
 * - `missing`, `damaged`: there is no such checkpoint, or it can't be read
 */
export const CHECKPOINT_REFUSALS = [
  "conflicts",
  "flags",
  "submodules",
  "links",
  "names",
  "tooLarge",
  "changing",
  "changed",
  "otherWorktree",
  "operation",
  "locked",
  "interrupted",
  "unreadable",
  "inTheWay",
  "missing",
  "damaged"
] as const;
export type CheckpointRefusal = (typeof CHECKPOINT_REFUSALS)[number];

/** Nothing was changed, and why. */
export class CheckpointRefused extends Error {
  readonly reason: CheckpointRefusal;
  /** The files it is about, if any. */
  readonly files: readonly string[];

  constructor(reason: CheckpointRefusal, files: readonly string[] = []) {
    super(`checkpoint refused: ${reason}`);
    this.name = "CheckpointRefused";
    this.reason = reason;
    this.files = files;
  }
}

/** Who asked for it. `restore`: saved on its own before a restore. */
export type CheckpointOrigin = "person" | "agent" | "restore";

export type CheckpointInfo = {
  schema: 1;
  id: string;
  /** ISO 8601, in UTC. */
  createdAt: string;
  origin: CheckpointOrigin;
  label: string | null;
  /** The worktree's Git folder below the common one, or `.` for the main worktree. */
  worktree: string;
  /**
   * The SHA-256 of the worktree's folder. Two worktrees can have had one name,
   * and the path itself is not for whoever the ref may be pushed to.
   */
  folder: string;
  /** Which commit was checked out, or null before the first one. It is not kept from being pruned. */
  head: string | null;
  /** Full ref name, or null for a detached HEAD. */
  branch: string | null;
  staged: number;
  unstaged: number;
  untracked: number;
};

/** What the trees can't say about the files on disk. */
export type CheckpointDetails = {
  /**
   * Files that are on disk with CRLF and stored with LF, as they are in the
   * index, with the ID that their bytes on disk have.
   */
  crlf: ReadonlyMap<string, string>;
  /** The permission bits that a new file got there; null on Windows, which has none. */
  usual: number | null;
  /** The bits of the files that had others, so that a private file stays private. */
  modes: ReadonlyMap<string, number>;
  /** Files that a restore is about to add: to go back to this state is to remove them. */
  absent: readonly string[];
};

export function isCheckpointId(value: unknown): value is string {
  return typeof value === "string" && ID.test(value);
}

export function isObjectId(value: unknown): value is string {
  return typeof value === "string" && OBJECT_ID.test(value);
}

/** One line that a person can read as it is. */
export function isLabel(value: unknown): value is string {
  if (typeof value !== "string" || value.trim() !== value || value === "") return false;
  return value.length <= LABEL_CHARS && !HIDDEN_CHARACTER.test(value);
}

export function folderKey(root: string): string {
  return createHash("sha256").update(root).digest("hex");
}

/** The ID that Git gives a blob with these bytes, in the format of `like`. */
export function blobId(bytes: Uint8Array, like: string): string {
  return createHash(like.length === 40 ? "sha1" : "sha256")
    .update(`blob ${bytes.length}\0`)
    .update(bytes)
    .digest("hex");
}

/** Every line end as CRLF, as Git writes a text file that has LF in the index. */
export function toCrlf(bytes: Buffer): Buffer {
  const parts: Buffer[] = [];
  let start = 0;
  for (let end = bytes.indexOf(10); end !== -1; end = bytes.indexOf(10, end + 1)) {
    if (end > 0 && bytes[end - 1] === 13) continue;
    parts.push(bytes.subarray(start, end), Buffer.from("\r"));
    start = end;
  }
  parts.push(bytes.subarray(start));
  return Buffer.concat(parts);
}

/** A file of a restore on its way to its place. One that is cut off leaves it behind. */
export const temporaryName = (id: string, count: number) => `.ggl-${id}-${count}`;

export function isTemporaryOf(id: string, file: string): boolean {
  const name = file.slice(file.lastIndexOf("/") + 1);
  return name.startsWith(`.ggl-${id}-`) && /^\d+$/.test(name.slice(`.ggl-${id}-`.length));
}

type Fields = Record<string, unknown>;

function parseObject(text: string): Fields | null {
  try {
    const value: unknown = JSON.parse(text);
    const isObject = typeof value === "object" && value !== null && !Array.isArray(value);
    return isObject ? (value as Fields) : null;
  } catch {
    return null;
  }
}

const isCount = (value: unknown) => Number.isSafeInteger(value) && (value as number) >= 0;
const isTime = (value: unknown) =>
  typeof value === "string" && !Number.isNaN(Date.parse(value)) && value.length <= 30;
const isWorktree = (value: unknown) =>
  value === "." || (typeof value === "string" && /^worktrees\/[^/]+$/.test(value));

/** The ref can come from anywhere, so nothing in it is taken as it is. */
export function parseInfo(text: string): CheckpointInfo | null {
  const value = parseObject(text);
  if (value === null) return null;
  const { schema, id, createdAt, origin, label, worktree, folder, head, branch } = value;
  const valid =
    schema === 1 &&
    isCheckpointId(id) &&
    isTime(createdAt) &&
    (origin === "person" || origin === "agent" || origin === "restore") &&
    (label === null || isLabel(label)) &&
    isWorktree(worktree) &&
    typeof folder === "string" &&
    SHA256.test(folder) &&
    (head === null || isObjectId(head)) &&
    (branch === null || (typeof branch === "string" && branch.startsWith("refs/heads/"))) &&
    [value.staged, value.unstaged, value.untracked].every(isCount);
  if (!valid) return null;
  // Only what is known goes on, to a dialog or to an agent.
  const { staged, unstaged, untracked } = value as CheckpointInfo;
  const place = { worktree, folder, head, branch } as Pick<CheckpointInfo, "folder">;
  const known = { schema, id, createdAt, origin, label, ...place, staged, unstaged, untracked };
  return known as CheckpointInfo;
}

function entriesOf<T>(value: unknown, isValid: (item: unknown) => item is T) {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return null;
  const entries = Object.entries(value);
  return entries.every((entry): entry is [string, T] => isValid(entry[1])) ? entries : null;
}

const isPermission = (value: unknown): value is number =>
  isCount(value) && (value as number) <= 0o777;

export function parseDetails(text: string): CheckpointDetails | null {
  const value = parseObject(text);
  const crlf = entriesOf(value?.crlf, isObjectId);
  const modes = entriesOf(value?.modes, isPermission);
  const { absent, usual } = value ?? {};
  if (crlf === null || modes === null || !Array.isArray(absent)) return null;
  if (usual !== null && !isPermission(usual)) return null;
  if (!absent.every((file): file is string => typeof file === "string")) return null;
  return { crlf: new Map(crlf), usual, modes: new Map(modes), absent };
}

export function detailsText({ crlf, usual, modes, absent }: CheckpointDetails): string {
  const [lines, bits] = [Object.fromEntries(crlf), Object.fromEntries(modes)];
  return JSON.stringify({ crlf: lines, usual, modes: bits, absent });
}
