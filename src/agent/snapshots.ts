// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * What `changes` remembers between two calls, and how two such states differ.
 * A snapshot holds object IDs, paths, hashes and line numbers, never file text.
 * It lies in the user's cache folder, readable by its owner only.
 */

import { createHash, randomBytes } from "node:crypto";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";

import type { Range } from "./changeSets";
import { AgentError } from "./envelope";

export const SNAPSHOT_DAYS = 7;
export const SNAPSHOTS_PER_REPOSITORY = 50;
const LIFETIME_MS = SNAPSHOT_DAYS * 24 * 60 * 60 * 1000;

export type Area = "staged" | "unstaged" | "untracked" | "conflicted";

/** One hunk without context: its changed lines as a hash, and its place in the base. */
export type StoredHunk = Range & { hash: string };

export type StoredFile = {
  area: Area;
  path: string;
  from?: string;
  /** What the file holds on this side: a blob ID or a hash of the file on disk. */
  id: string;
  /** The blob the hunks count their lines in. */
  base: string | null;
  /** Null when they were not read: then only `id` says whether the file differs. */
  hunks: StoredHunk[] | null;
};

export type StoredRef = { oid: string; commit: string | null };

export type Snapshot = {
  schema: 1;
  created: number;
  commonDir: string;
  /** The worktree; another one has its own HEAD and changes. */
  root: string;
  head: { branch: string | null; oid: string | null };
  /** By full ref name; null when there are too many to keep. */
  refs: Record<string, StoredRef> | null;
  files: StoredFile[];
};

// ---- Storage ----------------------------------------------------------------

export function cacheDir(
  env: NodeJS.ProcessEnv = process.env,
  platform: NodeJS.Platform = process.platform,
  home: string = os.homedir()
): string {
  if (env.GGL_CACHE_DIR) return path.resolve(env.GGL_CACHE_DIR);
  if (platform === "win32") {
    const local = env.LOCALAPPDATA || path.join(home, "AppData", "Local");
    return path.join(local, "git-graph-libre", "cache");
  }
  const xdg = env.XDG_CACHE_HOME;
  const base = xdg && path.isAbsolute(xdg) ? xdg : path.join(home, ".cache");
  return path.join(base, "git-graph-libre");
}

const TOKEN = /^[0-9a-f]{32}$/;

/** Only a token of this shape ever becomes part of a path. */
export function isToken(value: string): boolean {
  return TOKEN.test(value);
}

function repositoryFolder(commonDir: string): string {
  const name = createHash("sha256").update(commonDir).digest("hex").slice(0, 32);
  return path.join(cacheDir(), "snapshots", name);
}

function isSnapshot(value: unknown): value is Snapshot {
  if (typeof value !== "object" || value === null) return false;
  const { schema, created, commonDir, root, head, files } = value as Partial<Snapshot>;
  return (
    schema === 1 &&
    typeof created === "number" &&
    typeof commonDir === "string" &&
    typeof root === "string" &&
    typeof head === "object" &&
    head !== null &&
    Array.isArray(files)
  );
}

export type Loaded = { snapshot: Snapshot } | { missing: "unknown" | "expired" };

/** A damaged file, or one of another repository, is as good as none. */
export function loadSnapshot(commonDir: string, token: string): Loaded {
  if (!isToken(token)) throw new AgentError("bad_input", "Not a token of this command.");
  let value: unknown;
  try {
    value = JSON.parse(
      fs.readFileSync(path.join(repositoryFolder(commonDir), `${token}.json`), "utf8")
    );
  } catch {
    return { missing: "unknown" };
  }
  if (!isSnapshot(value) || value.commonDir !== commonDir) return { missing: "unknown" };
  return Date.now() - value.created > LIFETIME_MS ? { missing: "expired" } : { snapshot: value };
}

/** Removes what is too old, then the oldest until there is room for one more. */
function prune(folder: string): void {
  const kept: { file: string; time: number }[] = [];
  for (const name of fs.readdirSync(folder)) {
    const file = path.join(folder, name);
    try {
      const time = fs.statSync(file).mtimeMs;
      if (Date.now() - time > LIFETIME_MS) fs.rmSync(file, { force: true });
      else if (isToken(name.replace(/\.json$/, ""))) kept.push({ file, time });
    } catch {
      // Another process removed it.
    }
  }
  kept.sort((a, b) => b.time - a.time);
  for (const { file } of kept.slice(SNAPSHOTS_PER_REPOSITORY - 1)) {
    fs.rmSync(file, { force: true });
  }
}

const SNAPSHOT_FILE = /^[0-9a-f]{32}\.json(\.tmp)?$/;

/**
 * Removes the expired snapshots of every repository, also of one that nobody
 * asks about again. Only files that are named as ours, and no link is followed.
 */
function removeExpired(snapshots: string): void {
  for (const folder of fs.readdirSync(snapshots, { withFileTypes: true })) {
    if (!folder.isDirectory() || !isToken(folder.name)) continue;
    const inFolder = path.join(snapshots, folder.name);
    try {
      for (const entry of fs.readdirSync(inFolder, { withFileTypes: true })) {
        if (!entry.isFile() || !SNAPSHOT_FILE.test(entry.name)) continue;
        const file = path.join(inFolder, entry.name);
        if (Date.now() - fs.statSync(file).mtimeMs > LIFETIME_MS) fs.rmSync(file, { force: true });
      }
    } catch {
      // Another process removed it, or it is not ours to read.
    }
  }
}

/** Writes the snapshot in one step and answers its new token. */
export function saveSnapshot(snapshot: Snapshot): string {
  const folder = repositoryFolder(snapshot.commonDir);
  fs.mkdirSync(folder, { recursive: true, mode: 0o700 });
  removeExpired(path.dirname(folder));
  prune(folder);
  const token = randomBytes(16).toString("hex");
  const file = path.join(folder, `${token}.json`);
  const temporary = `${file}.tmp`;
  try {
    fs.writeFileSync(temporary, JSON.stringify(snapshot), { mode: 0o600, flag: "wx" });
    fs.renameSync(temporary, file);
  } finally {
    fs.rmSync(temporary, { force: true });
  }
  return token;
}

// ---- Comparing two states ---------------------------------------------------

export type State = "new" | "changed" | "gone";

/** `index` is the hunk's place among the current ones; a gone hunk has none. */
export type HunkChange = { state: State; index: number | null; start: number };

const touches = (a: Range, b: Range) => a.start <= b.end + 1 && b.start <= a.end + 1;

/** The first place in `hunks` whose `key` reaches `at`; they are sorted by it. */
function firstFrom(hunks: readonly StoredHunk[], key: "start" | "end", at: number): number {
  let low = 0;
  let high = hunks.length;
  while (low < high) {
    const middle = (low + high) >> 1;
    if (hunks[middle][key] < at) low = middle + 1;
    else high = middle;
  }
  return low;
}

/** Follows the links over taken places, shortening them for the next time. */
function free(links: Int32Array, from: number): number {
  let at = from;
  while (links[at] !== at) {
    links[at] = links[links[at]];
    at = links[at];
  }
  return at;
}

/**
 * Hunks in the order of their place, each taken once. A taken one is not looked
 * at again, so that comparing many hunks does not grow with their square.
 */
class Places {
  /** `after[i]` leads to the first free place from i on. */
  private readonly after: Int32Array;
  /** `before[i + 1]` leads to one more than the last free place up to i. */
  private readonly before: Int32Array;

  constructor(private readonly hunks: readonly StoredHunk[]) {
    this.after = Int32Array.from({ length: hunks.length + 1 }, (_, i) => i);
    this.before = this.after.slice();
  }

  private take(index: number): StoredHunk {
    this.after[index] = index + 1;
    this.before[index + 1] = index;
    return this.hunks[index];
  }

  /** Takes the free one that starts nearest to `at`, at most `within` away. */
  takeNearest(at: number, within: number): StoredHunk | null {
    const from = firstFrom(this.hunks, "start", at);
    const distance = (index: number) =>
      index < 0 || index >= this.hunks.length
        ? Number.POSITIVE_INFINITY
        : Math.abs(this.hunks[index].start - at);
    const below = free(this.before, from) - 1;
    const above = free(this.after, from);
    const nearest = distance(below) <= distance(above) ? below : above;
    const found = distance(nearest);
    return Number.isFinite(found) && found <= within ? this.take(nearest) : null;
  }

  /** Takes the free one that touches `hunk` and starts nearest to it. */
  takeTouching(hunk: Range): StoredHunk | null {
    let best = -1;
    let distance = Number.POSITIVE_INFINITY;
    // The hunks of one diff do not overlap, so their ends are sorted as well.
    let index = free(this.after, firstFrom(this.hunks, "end", hunk.start - 1));
    for (; index < this.hunks.length; index = free(this.after, index + 1)) {
      const old = this.hunks[index];
      if (old.start > hunk.end + 1) break;
      const apart = Math.abs(old.start - hunk.start);
      if (touches(old, hunk) && apart < distance) [best, distance] = [index, apart];
    }
    return best < 0 ? null : this.take(best);
  }
}

/**
 * Which hunks are new, changed or gone. A hunk with the same changed lines is
 * the same one; in an unchanged base it must also be at the same place. Of the
 * rest, two that touch are taken for one that changed.
 */
export function compareHunks(
  before: readonly StoredHunk[],
  now: readonly StoredHunk[],
  sameBase: boolean
): HunkChange[] {
  const sorted = [...before].sort((a, b) => a.start - b.start);
  const byHash = new Map<string, StoredHunk[]>();
  for (const old of sorted) {
    const group = byHash.get(old.hash);
    if (group === undefined) byHash.set(old.hash, [old]);
    else group.push(old);
  }
  const equal = new Map([...byHash].map(([hash, group]) => [hash, new Places(group)]));
  const taken = new Set<StoredHunk>();
  const within = sameBase ? 0 : Number.POSITIVE_INFINITY;
  const unmatched = now
    .map((hunk, index) => ({ hunk, index }))
    .filter(({ hunk }) => {
      const old = equal.get(hunk.hash)?.takeNearest(hunk.start, within) ?? null;
      if (old !== null) taken.add(old);
      return old === null;
    });
  const rest = new Places(sorted.filter((old) => !taken.has(old)));
  const changes: HunkChange[] = unmatched.map(({ hunk, index }) => {
    const old = rest.takeTouching(hunk);
    if (old !== null) taken.add(old);
    return { state: old === null ? "new" : "changed", index, start: hunk.start };
  });
  for (const old of before) {
    if (!taken.has(old)) changes.push({ state: "gone", index: null, start: old.start });
  }
  return changes;
}

export type FileChange = {
  state: State;
  /** The file as it is now, or as it was for a gone one. */
  file: StoredFile;
  /** As it was at the last call; a new one has none. */
  old?: StoredFile;
  hunks: HunkChange[];
};

const keyOf = (area: Area, name: string) => `${area}\0${name}`;

function changeOf(old: StoredFile | undefined, file: StoredFile): FileChange | null {
  // Hunks unread on either side would show as new or gone without being so.
  const known = file.hunks !== null && old?.hunks !== null;
  const hunks = known
    ? compareHunks(old?.hunks ?? [], file.hunks ?? [], old?.base === file.base)
    : [];
  if (old === undefined) return { state: "new", file, hunks };
  const same =
    hunks.length === 0 && old.id === file.id && old.path === file.path && old.from === file.from;
  return same ? null : { state: "changed", file, old, hunks };
}

/** The files that differ, by area and path; a rename is followed to its old path. */
export function compareFiles(
  before: readonly StoredFile[],
  now: readonly StoredFile[]
): FileChange[] {
  const left = new Map(before.map((file) => [keyOf(file.area, file.path), file]));
  const changes: FileChange[] = [];
  for (const file of now) {
    const key = [file.path, file.from]
      .filter((name) => name !== undefined)
      .map((name) => keyOf(file.area, name))
      .find((candidate) => left.has(candidate));
    const old = key === undefined ? undefined : left.get(key);
    if (key !== undefined) left.delete(key);
    const change = changeOf(old, file);
    if (change !== null) changes.push(change);
  }
  for (const file of left.values()) {
    const hunks = compareHunks(file.hunks ?? [], [], true);
    changes.push({ state: "gone", file, old: file, hunks });
  }
  return changes.sort(
    (a, b) => a.file.path.localeCompare(b.file.path, "en") || a.file.area.localeCompare(b.file.area)
  );
}

/**
 * The files a snapshot records. A change that the answer did not list keeps its
 * old state, or stays unknown if it is new, so that the next call finds it.
 */
export function seenFiles(
  now: readonly StoredFile[],
  unlisted: readonly FileChange[]
): StoredFile[] {
  const held = new Set(unlisted.map((change) => change.file));
  return [
    ...now.filter((file) => !held.has(file)),
    ...unlisted.flatMap((change) => (change.old === undefined ? [] : [change.old]))
  ];
}
