// SPDX-License-Identifier: AGPL-3.0-or-later

import {
  CHECKPOINT_REFS,
  type CheckpointDetails,
  type CheckpointInfo,
  DETAILS_FILE,
  INDEX_TREE,
  INFO_FILE,
  INFO_LIMIT_BYTES,
  isCheckpointId,
  parseDetails,
  parseInfo,
  WORKTREE_TREE
} from "@/backend/checkpoint/format";
import { blobSizes, type CheckpointGit, decode, readBlobs } from "@/backend/checkpoint/git";

/** A checkpoint and the tree that its ref names. */
export type SavedCheckpoint = { info: CheckpointInfo; tree: string };

export type CheckpointList = {
  /** Of every worktree, the newest first. */
  checkpoints: SavedCheckpoint[];
  /** Refs that lead to something else, by the last part of their name. */
  damaged: { id: string; target: string }[];
};

type Ref = {
  id: string;
  target: string;
  /** The ref that this one is another name for. A checkpoint is never one. */
  symbolicFor: string;
};

/** Without the kind of what a ref leads to: Git would give up at the first one that is not there. */
async function readRefs(git: CheckpointGit, id = ""): Promise<Ref[]> {
  const output = await git.read([
    "for-each-ref",
    "--format=%(refname) %(objectname) %(symref)",
    `${CHECKPOINT_REFS}${id}`
  ]);
  return output
    .toString("utf8")
    .split("\n")
    .filter(Boolean)
    .map((line) => {
      const [name, target, symbolicFor] = line.split(" ");
      return { id: name.slice(CHECKPOINT_REFS.length), target, symbolicFor };
    });
}

type Parts = { info: string; details: string; index: string; worktree: string };

/** What the tree of a checkpoint holds, or null when it isn't one. */
async function partsOf(git: CheckpointGit, tree: string): Promise<Parts | null> {
  const output = decode(await git.read(["ls-tree", "-z", tree]));
  const entries = new Map(
    output
      .split("\0")
      .filter(Boolean)
      .map((record) => {
        const [mode, type, id] = record.split(/[ \t]/, 3);
        return [record.slice(record.indexOf("\t") + 1), { mode, type, id }];
      })
  );
  const get = (name: string, type: string) => {
    const entry = entries.get(name);
    return entry?.type === type ? entry.id : null;
  };
  const info = get(INFO_FILE, "blob");
  const details = get(DETAILS_FILE, "blob");
  const index = get(INDEX_TREE, "tree");
  const worktree = get(WORKTREE_TREE, "tree");
  if (info === null || details === null || index === null || worktree === null) return null;
  return { info, details, index, worktree };
}

/** The kind and size of many objects, or null for one that can't be read. */
async function kindsOf(git: CheckpointGit, names: readonly string[]) {
  if (names.length === 0) return [];
  const input = names.map((name) => `${name}\n`).join("");
  const lines = decode(await git.read(["cat-file", "--batch-check"], { input })).split("\n");
  return names.map((_name, i) => {
    const [id, type, size] = lines[i].split(" ");
    return size === undefined ? null : { id, type, size: Number(size) };
  });
}

/** The `checkpoint.json` of many trees, by tree. Asks Git once for all of them. */
async function readInfos(
  git: CheckpointGit,
  trees: readonly string[]
): Promise<Map<string, CheckpointInfo | null>> {
  const infos = new Map<string, CheckpointInfo | null>();
  const kinds = await kindsOf(
    git,
    trees.map((tree) => `${tree}:${INFO_FILE}`)
  );
  const blobs = trees.flatMap((tree, i) => {
    const kind = kinds[i];
    if (kind?.type !== "blob" || kind.size > INFO_LIMIT_BYTES) return [];
    return [{ id: kind.id, size: kind.size, tree }];
  });
  for await (const { item, bytes } of readBlobs(git, blobs)) {
    infos.set(item.tree, parseInfo(bytes.toString("utf8")));
  }
  return infos;
}

/** One damaged object makes Git give up on all of them, so then each is asked for alone. */
async function readEachInfo(git: CheckpointGit, trees: readonly string[]) {
  try {
    return await readInfos(git, trees);
  } catch (error: unknown) {
    if (trees.length < 2) return new Map<string, CheckpointInfo | null>();
    const infos = new Map<string, CheckpointInfo | null>();
    let read = 0;
    for (const tree of trees) {
      const [found] = await readEachInfo(git, [tree]);
      if (found === undefined) continue;
      infos.set(...found);
      read++;
    }
    // Not even one: that is Git, and not a checkpoint.
    if (read === 0) throw error;
    return infos;
  }
}

async function withInfos(git: CheckpointGit, refs: readonly Ref[]): Promise<CheckpointList> {
  const kinds = await kindsOf(
    git,
    refs.map(({ target }) => target)
  );
  const isTree = (ref: Ref, i: number) => ref.symbolicFor === "" && kinds[i]?.type === "tree";
  const trees = new Set(refs.filter(isTree).map(({ target }) => target));
  const infos = await readEachInfo(git, [...trees]);
  const list: CheckpointList = { checkpoints: [], damaged: [] };
  refs.forEach((ref, i) => {
    const info = isTree(ref, i) ? infos.get(ref.target) : null;
    if (info?.id === ref.id) list.checkpoints.push({ info, tree: ref.target });
    else list.damaged.push({ id: ref.id, target: ref.target });
  });
  list.checkpoints.sort((a, b) => (a.info.createdAt < b.info.createdAt ? 1 : -1));
  return list;
}

/** Every checkpoint of the repository. */
export async function loadCheckpoints(git: CheckpointGit): Promise<CheckpointList> {
  return withInfos(git, await readRefs(git));
}

/** The names of all refs for checkpoints, also of those that can't be read. */
export async function checkpointIds(git: CheckpointGit): Promise<Set<string>> {
  return new Set((await readRefs(git)).map(({ id }) => id));
}

/** One checkpoint, or why there is none. */
export async function findCheckpoint(
  git: CheckpointGit,
  id: string
): Promise<SavedCheckpoint | "missing" | "damaged"> {
  if (!isCheckpointId(id)) return "missing";
  const { checkpoints, damaged } = await withInfos(git, await readRefs(git, id));
  if (checkpoints.length > 0) return checkpoints[0];
  return damaged.length > 0 ? "damaged" : "missing";
}

export type CheckpointContents = {
  details: CheckpointDetails;
  /** The tree of the staged versions. */
  index: string;
  /** The tree of the files on disk. */
  worktree: string;
};

/** Every CRLF file and every odd mode has a line in it. */
const DETAILS_LIMIT_BYTES = 64 * 1024 * 1024;

export async function loadContents(
  git: CheckpointGit,
  tree: string
): Promise<CheckpointContents | null> {
  const parts = await partsOf(git, tree);
  if (parts === null) return null;
  const size = (await blobSizes(git, [parts.details])).get(parts.details);
  if (size === undefined || size > DETAILS_LIMIT_BYTES) return null;
  for await (const { bytes } of readBlobs(git, [{ id: parts.details, size }])) {
    const details = parseDetails(bytes.toString("utf8"));
    if (details !== null) return { ...parts, details };
  }
  return null;
}
