// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * What one worktree holds: the index, and the exact bytes of every file on disk
 * that is not ignored. Reads only, except for the file contents, which are put
 * into the object database when `store` says so.
 */

import { createHash } from "node:crypto";
import type { BigIntStats } from "node:fs";
import * as fs from "node:fs/promises";
import * as path from "node:path";

import { type Disk, diskOf, inParallel, linkTarget, signatureAt, signatureOf } from "./disk";
import { blobId, CheckpointRefused, toCrlf } from "./format";
import {
  blobSizes,
  type CheckpointGit,
  decode,
  optionalLine,
  quotedNames,
  readBlobs,
  records
} from "./git";

/** Files whose contents are stored: changed, untracked, or not what the index says. */
export const MAX_STORED_FILES = 20_000;
export const MAX_STORED_BYTES = 512 * 1024 * 1024;
/** Above this a file is stored as it is, without a look at its line ends. */
const MAX_COMPARED_BYTES = 16 * 1024 * 1024;

export const SUBMODULE = "160000";
export const LINK = "120000";

export type IndexEntry = { tag: string; mode: string; id: string; stage: string; path: string };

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

export type WorktreeState = {
  head: string | null;
  branch: string | null;
  /** The index as `ls-files` prints it. */
  listing: Buffer;
  entries: IndexEntry[];
  files: ReadonlyMap<string, DiskFile>;
  /** Folders with a repository of their own, which Git and a checkpoint leave alone. */
  nested: string[];
  staged: number;
  unstaged: number;
  untracked: number;
};

export type StateOptions = {
  /** For temporary files. */
  scratch: string;
  /** Puts the contents that are not in the object database yet there. */
  store: boolean;
};

const LIST_INDEX = ["ls-files", "-v", "-s", "-z"];

/** The index as Git would read it, in a file that nothing else writes to. */
export async function copyIndex(gitDir: string, copy: string): Promise<void> {
  const index = path.join(gitDir, "index");
  const stat = await fs.stat(index).catch(() => null);
  // Before the first `git add` there is none, and Git reads a missing one as empty.
  if (stat === null) return;
  await fs.copyFile(index, copy);
  // Git trusts a file that is older than the index without reading it again.
  const seconds = Math.floor(stat.mtimeMs / 1000);
  await fs.utimes(copy, seconds, seconds);
}

/** Reads names, and refuses when one of them has no text to stand for it. */
function named<T>(read: () => T): T {
  try {
    return read();
  } catch {
    throw new CheckpointRefused("names");
  }
}

function parseEntries(listing: Buffer): IndexEntry[] {
  return named(() => records(listing)).map((record) => {
    const tab = record.indexOf("\t");
    const [tag, mode, id, stage] = record.slice(0, tab).split(" ");
    return { tag, mode, id, stage, path: record.slice(tab + 1) };
  });
}

export const pathsOf = (items: readonly { path: string }[]) => items.map((item) => item.path);

function refuseIf(reason: "conflicts" | "flags" | "submodules", files: readonly string[]): void {
  if (files.length > 0) throw new CheckpointRefused(reason, [...new Set(files)]);
}

type Status = Map<string, { staged: string; unstaged: string }>;

function parseStatus(output: Buffer): Status {
  return new Map(
    named(() => records(output)).map((record) => [
      record.slice(3),
      { staged: record[0], unstaged: record[1] }
    ])
  );
}

/**
 * Files added with `git add -N` are in the index and in no tree made from it.
 * The tree goes to a temporary folder: this is a question.
 */
async function intentToAdd(
  git: CheckpointGit,
  entries: readonly IndexEntry[],
  env: NodeJS.ProcessEnv,
  scratch: string
): Promise<string[]> {
  const objects = path.join(scratch, "objects");
  await fs.mkdir(objects, { recursive: true });
  const real = path.posix.join(git.folders.commonDir, "objects").replace(/["\\]/g, "\\$&");
  const scratchObjects = {
    ...env,
    GIT_OBJECT_DIRECTORY: objects,
    GIT_ALTERNATE_OBJECT_DIRECTORIES: `"${real}"`
  };
  const tree = decode(await git.read(["write-tree"], { env: scratchObjects })).trim();
  const listed = await git.read(["ls-tree", "-r", "-z", "--name-only", tree], {
    env: scratchObjects
  });
  const inTree = new Set(named(() => records(listed)));
  return pathsOf(entries).filter((file) => !inTree.has(file));
}

function modeOf(stat: BigIntStats): DiskFile["mode"] | null {
  if (stat.isSymbolicLink()) return LINK;
  if (!stat.isFile()) return null;
  return process.platform !== "win32" && (Number(stat.mode) & 0o100) !== 0 ? "100755" : "100644";
}

/** A file that is on disk, before its contents are known. */
type Present = Omit<DiskFile, "raw" | "lf"> & {
  /** The index entry, when Git says that the file holds the same. */
  clean: IndexEntry | null;
};

/** What is at a path that Git says holds a file. */
async function present(disk: Disk, file: string, clean: IndexEntry | null): Promise<Present> {
  const { stat, blockedBy } = await disk(file);
  // On Windows Git follows a junction, and would show what is outside the worktree.
  if (blockedBy?.isLink) throw new CheckpointRefused("links", [blockedBy.path]);
  const mode = stat === null ? null : modeOf(stat);
  if (stat === null || mode === null) throw new CheckpointRefused("changing", [file]);
  return {
    path: file,
    mode,
    size: Number(stat.size),
    signature: signatureOf(stat),
    permissions: process.platform === "win32" ? null : Number(stat.mode) & 0o777,
    clean
  };
}

/** The files for which "unchanged" can mean other bytes of the same number. */
async function converted(git: CheckpointGit, files: readonly string[]): Promise<Set<string>> {
  if (files.length === 0) return new Set();
  const output = await git.read(
    ["check-attr", "-z", "--stdin", "filter", "working-tree-encoding"],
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

/** Finds files whose only difference to their blob is that they have CRLF. */
async function findCrlf(
  git: CheckpointGit,
  files: readonly (Present & { blob: { id: string; size: number } })[],
  contents: Contents
): Promise<void> {
  const wanted = files.map((file) => ({ ...file.blob, file }));
  for await (const { item, bytes } of readBlobs(git, wanted)) {
    const onDisk = await fs.readFile(path.join(git.folders.root, item.file.path));
    if (!toCrlf(bytes).equals(onDisk)) continue;
    contents.set(item.file.path, { raw: blobId(onDisk, item.id), lf: item.id });
  }
}

/** Has Git name the bytes of files on disk, and store them if asked to. */
async function hashFiles(
  git: CheckpointGit,
  files: readonly Present[],
  { scratch, store }: StateOptions,
  contents: Contents
): Promise<void> {
  if (files.length === 0) return;
  const bytes = files.reduce((sum, { size }) => sum + size, 0);
  if (files.length > MAX_STORED_FILES || bytes > MAX_STORED_BYTES) {
    const biggest = [...files].sort((a, b) => b.size - a.size).slice(0, 5);
    throw new CheckpointRefused("tooLarge", pathsOf(biggest));
  }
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
  const ids = decode(await run(args, { input: quotedNames(names) })).split("\n");
  files.forEach((file, i) => {
    contents.set(file.path, { raw: ids[i], lf: null });
  });
}

/** Gives every file the ID of its bytes. Only what is not in the index as it is gets read. */
async function readContents(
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
  const odd = await converted(git, pathsOf(clean));
  const candidates: (Present & { blob: { id: string; size: number } })[] = [];
  for (const { id, ...file } of clean) {
    const size = sizes.get(id);
    if (size === undefined || odd.has(file.path)) continue;
    if (size === file.size) contents.set(file.path, { raw: id, lf: null });
    else if (size < file.size && file.size <= MAX_COMPARED_BYTES) {
      candidates.push({ ...file, blob: { id, size } });
    }
  }
  await findCrlf(git, candidates, contents);
  await hashFiles(
    git,
    files.filter((file) => !contents.has(file.path)),
    options,
    contents
  );
  return contents;
}

/** Refuses a folder that Git takes for something else than the worktree it is known as. */
async function checkPlace(git: CheckpointGit): Promise<void> {
  const answers = decode(
    await git.read(["rev-parse", "--path-format=absolute", "--show-toplevel", "--git-dir"])
  ).split("\n");
  const { root, gitDir } = git.folders;
  const [top, dir] = await Promise.all(answers.slice(0, 2).map((folder) => fs.realpath(folder)));
  const [knownTop, knownDir] = await Promise.all([fs.realpath(root), fs.realpath(gitDir)]);
  if (top !== knownTop || dir !== knownDir) throw new CheckpointRefused("otherWorktree");
}

export async function readState(git: CheckpointGit, options: StateOptions): Promise<WorktreeState> {
  const { root, gitDir } = git.folders;
  await checkPlace(git);
  const copy = path.join(options.scratch, "index");
  await copyIndex(gitDir, copy);
  const env = { GIT_INDEX_FILE: copy };
  const listing = await git.read(LIST_INDEX, { env });
  const entries = parseEntries(listing);
  refuseIf("conflicts", pathsOf(entries.filter(({ stage }) => stage !== "0")));
  // `h` and `s` are assume-unchanged, `S` is skip-worktree.
  refuseIf("flags", pathsOf(entries.filter(({ tag }) => tag !== "H")));
  refuseIf("flags", await intentToAdd(git, entries, env, options.scratch));

  const head = await optionalLine(git, ["rev-parse", "--verify", "--quiet", "HEAD^{commit}"]);
  const branch = await optionalLine(git, ["symbolic-ref", "--quiet", "HEAD"]);
  const status = parseStatus(
    await git.read(
      [
        "status",
        "--porcelain=v1",
        "-z",
        "--untracked-files=all",
        "--ignore-submodules=none",
        "--no-renames"
      ],
      { env }
    )
  );
  const submodules = entries.filter(({ mode }) => mode === SUBMODULE);
  refuseIf(
    "submodules",
    pathsOf(submodules).filter((file) => status.has(file))
  );

  const states = [...status];
  const others = states.filter(([, { staged }]) => staged === "?").map(([file]) => file);
  const untracked = others.filter((file) => !file.endsWith("/"));
  const disk = diskOf(root);
  const found: Present[] = [];
  const tracked = entries.filter(({ mode }) => mode !== SUBMODULE);
  const onDisk = [
    ...tracked
      .filter((entry) => status.get(entry.path)?.unstaged !== "D")
      .map((entry) => {
        const changed = (status.get(entry.path)?.unstaged ?? " ") !== " ";
        return { file: entry.path, clean: changed ? null : entry };
      }),
    ...untracked.map((file) => ({ file, clean: null }))
  ];
  await inParallel(onDisk, async ({ file, clean }) => {
    found.push(await present(disk, file, clean));
  });
  // In one order whatever was read first, so that two reads can be compared.
  found.sort((a, b) => (a.path < b.path ? -1 : 1));
  const contents = await readContents(git, found, options);

  const files = new Map<string, DiskFile>();
  await inParallel(found, async ({ clean: _clean, ...file }) => {
    const content = contents.get(file.path);
    if (
      content === undefined ||
      (await signatureAt(path.join(root, file.path))) !== file.signature
    ) {
      throw new CheckpointRefused("changing", [file.path]);
    }
    files.set(file.path, { ...file, ...content });
  });
  const same =
    listing.equals(await git.read(LIST_INDEX)) &&
    head === (await optionalLine(git, ["rev-parse", "--verify", "--quiet", "HEAD^{commit}"]));
  if (!same) throw new CheckpointRefused("changing");

  const changes = states.filter(([, { staged }]) => staged !== "?").map(([, change]) => change);
  return {
    head,
    branch,
    listing,
    entries,
    files,
    nested: others.filter((file) => file.endsWith("/")),
    staged: changes.filter(({ staged }) => staged !== " ").length,
    unstaged: changes.filter(({ unstaged }) => unstaged !== " ").length,
    untracked: untracked.length
  };
}

/** Equal for two states when everything a checkpoint holds is equal. */
export function fingerprintOf(state: WorktreeState): string {
  const hash = createHash("sha256").update(state.listing);
  const files = [...state.files.values()].sort((a, b) => (a.path < b.path ? -1 : 1));
  const rows = files.map(({ path: file, mode, raw }) => [file, mode, raw]);
  return hash.update(JSON.stringify([state.head, state.branch, rows, state.nested])).digest("hex");
}
