// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * The Git work of a commit an agent proposed (AT19): build the tree the
 * exact hunks make on HEAD, show Git's own diff of it, and, for the person's
 * click only, commit exactly that tree.
 *
 * The tree is built on a scratch index outside the repository, seeded from
 * the recorded HEAD with replace refs ignored; the patch is applied exactly
 * (no whitespace fixing, no ignored whitespace).
 *
 * The commit is the person's own as far as Git can tell. Under `index.lock`,
 * taken before the last checks, a copy of the real index gets the shown
 * files. If it then holds exactly the shown tree, it becomes the real index
 * and a plain `git commit` runs on it: hooks see what they always see, in
 * this repository and in any other, and no index has to follow afterwards.
 * If that commit fails, the shown files are taken out of the index again.
 *
 * With other work staged, the real index holds more than the shown tree. Git
 * answers `git commit -- <path>` with a temporary index that it names to the
 * hooks, and a hook that then works in another repository uses that name
 * there: an index that is not there reads as an empty one, so `git commit`
 * can delete every file of that repository and `git clean` remove them from
 * the disk. No name avoids both. Such a commit is therefore refused where
 * commit hooks would run. Where none do, nobody but Git sees the temporary
 * index, and the lock is held until the real one is put in place.
 *
 * Git runs in the worktree folder with no ambient `GIT_*` variables besides
 * the person's author and committer names and emails (never dates left over
 * in the window's environment). No work-tree file is written. Once the
 * commit exists it is always reported: what a hook changed, or what could
 * not be cleaned up, is a warning and never a failure.
 */

import { randomBytes } from "node:crypto";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";

import type { SimpleGit } from "simple-git";

import { GIT_TIMEOUT_MS, hardenedArgs, hardenedEnvironment } from "@/agent/git";
import {
  buildPatch,
  type CommitFile,
  type CommitHunk,
  type CommitStartRefusal,
  commitIndexConflict,
  type FileMode,
  type IndexStage,
  indexConflictText,
  parseShownCommitFiles
} from "@/agent/proposal";
import { ALLOWED_GIT_ENVIRONMENT, createSimpleGit } from "@/backend/gitClient";
import { otherOperationOf, rebaseStateDirOf } from "@/backend/queries/operationState";
import { resolveGitDirs } from "@/backend/utils/gitDirs";
import {
  GitCommandError,
  type GitCommandRecorder,
  runGitWithEnv,
  runGitWithTimeout
} from "@/backend/utils/gitRunner";

export type CommitProposalInput = {
  repo: string;
  /** Resolved git binary path (`config.gitPath()` in the window). */
  binary: string;
  /** The HEAD the hunks were made against; null before the first commit. */
  head: string | null;
  files: readonly CommitFile[];
};

export type CommitProposalRunInput = CommitProposalInput & {
  message: string;
  /** The branch the dialog named; checked again here when given. */
  branch?: string | null;
  /** The tree the dialog showed; the rebuilt tree must still be this one. */
  tree?: string;
  /**
   * The caller's last checks that have to wait for something (worktree,
   * operation, branch, HEAD, files and policy together), run here before
   * `git commit`. Throws a {@link CommitRefusalError} to refuse.
   */
  beforeCommit?: () => Promise<void>;
  /**
   * Whether agents may still commit here (the setting and the trust list).
   * Read synchronously as the very last thing before `git commit` is
   * spawned, with nothing waited for in between, so taking the permission
   * back at any earlier point still stops the commit. False refuses with
   * reason `trust`.
   */
  permitted?: () => boolean;
};

/** The tree the hunks make, and Git's own diff of it as the files to show. */
export type CheckedCommitPatch = { tree: string; files: CommitFile[] };

export type CommitProposalResult = {
  /**
   * The proposed commit, full ID: the first commit made on the old HEAD,
   * even when a post-commit hook then made more on top of it.
   */
  commit: string;
  /** The tree that commit actually holds. */
  tree: string;
  /** The tree that was shown: the recorded HEAD plus exactly the shown patch. */
  shownTree: string;
  /**
   * Files in which the made commit differs from what was shown: a hook changed
   * them, or they were staged while the hooks ran. Empty when there are none.
   */
  hookFiles: string[];
  /** Whether a hook changed the message that was shown. */
  messageChanged: boolean;
  /** Paths for which the real index does not hold the made commit. */
  indexFiles: string[];
  /** What the person should be told about a commit that was still made. */
  warnings: string[];
};

/** A refusal before anything was committed, with its desk reason. */
export class CommitRefusalError extends Error {
  readonly reason: CommitStartRefusal;

  constructor(reason: CommitStartRefusal, message: string) {
    super(message);
    this.name = "CommitRefusalError";
    this.reason = reason;
    Object.setPrototypeOf(this, CommitRefusalError.prototype);
  }
}

/** Exact application, whatever `apply.*` configuration says. */
const APPLY_FLAGS: readonly string[] = [
  "--whitespace=nowarn",
  "--no-ignore-whitespace",
  "--no-ignore-space-change"
];

type Scratch = { dir: string; index: string; patch: string; message: string };

function scratch(): Scratch {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "ggl-commit-"));
  return {
    dir,
    index: path.join(dir, "index"),
    patch: path.join(dir, "patch"),
    message: path.join(dir, "message")
  };
}

/**
 * Removes what this run made, and never throws: another program can hold a
 * file open (Windows then denies the delete), and that must not turn a made
 * commit into a reported failure. What cannot be removed is left behind.
 */
function removeQuietly(candidate: string): void {
  try {
    fs.rmSync(candidate, { recursive: true, force: true, maxRetries: 3, retryDelay: 50 });
  } catch {
    // Left behind on purpose; see above.
  }
}

type RunOnIndex = (label: string, args: readonly string[]) => Promise<string>;

/** One hardened, time-limited Git read (or scratch-index write) for a check. */
function checkGit(
  input: CommitProposalInput,
  index: string,
  record?: GitCommandRecorder
): RunOnIndex {
  return (label, args) =>
    runGitWithTimeout({
      label,
      kind: "query",
      args: hardenedArgs(args),
      repo: input.repo,
      binary: input.binary,
      timeoutMs: GIT_TIMEOUT_MS,
      extraEnv: { ...hardenedEnvironment(), GIT_INDEX_FILE: index, GIT_NO_REPLACE_OBJECTS: "1" },
      record
    });
}

/**
 * Seeds the scratch index from HEAD and applies the patch to it, exactly.
 * A change of kind has no patch form Git accepts, so its hunks are
 * applied as a plain content change and the new mode is then set on the
 * blob they made, all still on the scratch index.
 */
async function seedAndApply(
  run: RunOnIndex,
  head: string | null,
  files: readonly CommitFile[],
  patchFile: string,
  applyLabel: string
): Promise<{ headTree: string; tree: string }> {
  if (head === null) await run("commitProposal.readTree", ["read-tree", "--empty"]);
  else await run("commitProposal.readTree", ["read-tree", head]);
  const headTree = (await run("commitProposal.headTree", ["write-tree"])).trim();
  await run(applyLabel, ["apply", "--cached", ...APPLY_FLAGS, patchFile]);
  const kindChanged = files.filter(
    (file) =>
      file.newPath !== null &&
      file.oldMode !== null &&
      file.newMode !== null &&
      (file.oldMode === "120000") !== (file.newMode === "120000")
  );
  if (kindChanged.length > 0) {
    const applied = parseStage(await run("commitProposal.appliedIndex", ["ls-files", "-s", "-z"]));
    for (const file of kindChanged) {
      const entry = onlyEntry(applied.get(file.newPath as string));
      if (entry === null) throw new Error("The hunks do not make the change they name.");
      await run("commitProposal.kind", [
        "update-index",
        "--add",
        "--cacheinfo",
        `${file.newMode},${entry.oid},${file.newPath}`
      ]);
    }
  }
  const tree = (await run("commitProposal.writeTree", ["write-tree"])).trim();
  if (tree === headTree) throw new Error("This plan changes nothing.");
  return { headTree, tree };
}

type TreeEntry = { mode: string; oid: string };
/** What one path holds in two trees; null where it is not in the tree. */
type Move = { from: TreeEntry | null; to: TreeEntry | null };

/** Every path in which two trees differ, without reading any contents. */
async function movesBetween(
  run: RunOnIndex,
  label: string,
  before: string,
  after: string
): Promise<Map<string, Move>> {
  const output = await run(label, [
    "diff-tree",
    "-r",
    "-z",
    "--raw",
    "--no-renames",
    "--no-abbrev",
    "--ignore-submodules=none",
    before,
    after
  ]);
  const entry = (mode: string, oid: string): TreeEntry | null =>
    mode === "000000" ? null : { mode, oid };
  const moves = new Map<string, Move>();
  const fields = output.split("\0");
  for (let at = 0; at + 1 < fields.length; at += 2) {
    const [oldMode, newMode, oldOid, newOid] = fields[at].slice(1).split(" ");
    moves.set(fields[at + 1], { from: entry(oldMode, oldOid), to: entry(newMode, newOid) });
  }
  return moves;
}

type DiffChunk = {
  file: CommitFile;
  oldMode: string | null;
  newMode: string | null;
  hunks: CommitHunk[];
  current: CommitHunk | null;
};

/**
 * Whether a tree diff would read this change as a deletion and a new
 * file: a rename, or a file that becomes a link (or the other way). Such
 * a file is shown by diffing its two blobs directly, paired by the plan's
 * own names, so one changed line of a large file stays one short hunk
 * and a pure rename shows no contents at all, however large the file is.
 */
function isPaired(file: CommitFile): boolean {
  if (file.oldPath === null || file.newPath === null) return false;
  if (file.oldPath !== file.newPath) return true;
  return (
    file.oldMode !== null &&
    file.newMode !== null &&
    (file.oldMode === "120000") !== (file.newMode === "120000")
  );
}

/** The hunks of a two-blob diff, whose header names hashes, not paths. */
function parseBlobDiff(diff: string): CommitHunk[] {
  const hunks: CommitHunk[] = [];
  const lines = diff.split("\n");
  if (lines.at(-1) === "") lines.pop();
  for (const line of lines) {
    if (line.startsWith("@@ ")) hunks.push({ header: line, lines: [] });
    else hunks.at(-1)?.lines.push(line);
  }
  return hunks;
}

/**
 * Git's own diff of HEAD against the scratch tree for the unpaired files,
 * read back as the files to show. Where the hunks landed and which modes
 * changed are then Git's words, never the header an agent claimed. The
 * diff is read with rename detection off, so a move the plan names as a
 * deletion and a new file stays those two files — never a pairing Git
 * guessed from like contents. Paired files are shown from their blobs in
 * {@link shownFiles} and never reach this parser.
 */
function parseShownDiff(diff: string, files: readonly CommitFile[]): CommitFile[] {
  const headerOf = (name: string) => `diff --git a/${name} b/${name}`;
  const byHeader = new Map<string, CommitFile>();
  for (const file of files) {
    byHeader.set(headerOf(file.oldPath ?? (file.newPath as string)), file);
  }
  const chunks = new Map<CommitFile, DiffChunk>();
  let chunk: DiffChunk | null = null;
  const lines = diff.split("\n");
  for (const [at, line] of lines.entries()) {
    if (line.startsWith("diff --git ")) {
      const found = byHeader.get(line);
      if (found === undefined || chunks.has(found)) {
        throw new Error("The hunks change a file the plan does not name.");
      }
      chunk = { file: found, oldMode: null, newMode: null, hunks: [], current: null };
      chunks.set(found, chunk);
      continue;
    }
    if (chunk === null) {
      if (line !== "") throw new Error("Git's diff of the plan could not be read.");
      continue;
    }
    if (line.startsWith("@@ ")) {
      chunk.current = { header: line, lines: [] };
      chunk.hunks.push(chunk.current);
      continue;
    }
    if (chunk.current !== null) {
      if (line === "" && at === lines.length - 1) continue;
      chunk.current.lines.push(line);
      continue;
    }
    if (line.startsWith("Binary files")) {
      const name = chunk.file.newPath ?? chunk.file.oldPath;
      throw new Error(`"${name}" is binary; exact hunks cannot show it.`);
    }
    if (line.startsWith("new file mode ")) chunk.newMode = line.slice("new file mode ".length);
    else if (line.startsWith("deleted file mode ")) {
      chunk.oldMode = line.slice("deleted file mode ".length);
    } else if (line.startsWith("old mode ")) chunk.oldMode = line.slice("old mode ".length);
    else if (line.startsWith("new mode ")) chunk.newMode = line.slice("new mode ".length);
    else if (line.startsWith("rename from ") || line.startsWith("rename to ")) {
      throw new Error("The hunks rename a file the plan does not name.");
    }
  }
  return files.map((file) => {
    const found = chunks.get(file);
    if (found === undefined) {
      throw new Error("The hunks do not make the change they name.");
    }
    return {
      ...file,
      oldMode: file.oldPath === null ? null : ((found.oldMode as FileMode | null) ?? file.oldMode),
      newMode: file.newPath === null ? null : ((found.newMode as FileMode | null) ?? file.newMode),
      hunks: found.hunks
    };
  });
}

/** Settings of the person's that would change how a diff reads. */
const DIFF_CONFIG: readonly string[] = [
  "-c",
  "core.quotePath=false",
  "-c",
  "color.ui=false",
  "-c",
  "diff.mnemonicPrefix=false",
  "-c",
  "diff.suppressBlankEmpty=false"
];

/** `--text`, because attributes that hide a file's diff must not hide it here. */
const DIFF_FLAGS: readonly string[] = [
  "--no-ext-diff",
  "--no-textconv",
  "--no-color",
  "--src-prefix=a/",
  "--dst-prefix=b/",
  "--text",
  "--unified=3"
];

/** A file shown from its two blobs; see {@link isPaired}. */
async function shownPair(
  run: RunOnIndex,
  file: CommitFile,
  before: TreeEntry,
  after: TreeEntry
): Promise<CommitFile> {
  const modes = { oldMode: before.mode as FileMode, newMode: after.mode as FileMode };
  if (before.oid === after.oid) return { ...file, ...modes, hunks: [] };
  const diff = await run("commitProposal.blobDiff", [
    ...DIFF_CONFIG,
    "diff",
    ...DIFF_FLAGS,
    before.oid,
    after.oid
  ]);
  return { ...file, ...modes, hunks: parseBlobDiff(diff) };
}

async function shownFiles(
  run: RunOnIndex,
  headTree: string,
  tree: string,
  files: readonly CommitFile[]
): Promise<CommitFile[]> {
  const moves = await movesBetween(run, "commitProposal.diffNames", headTree, tree);
  const named = new Set(files.flatMap((file) => [file.oldPath, file.newPath]));
  named.delete(null);
  if (moves.size !== named.size || [...moves.keys()].some((name) => !named.has(name))) {
    throw new Error("The hunks do not make the change they name.");
  }
  const shown = new Map<CommitFile, CommitFile>();
  const plain = files.filter((file) => !isPaired(file));
  if (plain.length > 0) {
    const diff = await run("commitProposal.diff", [
      ...DIFF_CONFIG,
      "--literal-pathspecs",
      "diff",
      ...DIFF_FLAGS,
      "--no-renames",
      "--cached",
      headTree,
      "--",
      ...plain.map((file) => file.oldPath ?? (file.newPath as string))
    ]);
    for (const [at, one] of parseShownDiff(diff, plain).entries()) shown.set(plain[at], one);
  }
  for (const file of files.filter(isPaired)) {
    const before = moves.get(file.oldPath as string)?.from;
    const after = moves.get(file.newPath as string)?.to;
    if (!before || !after) throw new Error("The hunks do not make the change they name.");
    shown.set(file, await shownPair(run, file, before, after));
  }
  const checked = parseShownCommitFiles(files.map((file) => shown.get(file)));
  if (typeof checked === "string") throw new Error(checked);
  return checked;
}

/**
 * Builds the tree the shown hunks make on HEAD and reads Git's diff of it
 * back. Only a scratch index outside the repository is applied to; HEAD
 * and the real index do not move (the built blobs and trees stay as
 * unreachable objects, as with any trial merge). Throws Git's refusal
 * when the hunks do not apply exactly as named.
 */
export async function checkCommitPatch(
  input: CommitProposalInput,
  record?: GitCommandRecorder
): Promise<CheckedCommitPatch> {
  const files = scratch();
  try {
    fs.writeFileSync(files.patch, buildPatch(input.files), "utf8");
    const run = checkGit(input, files.index, record);
    const { headTree, tree } = await seedAndApply(
      run,
      input.head,
      input.files,
      files.patch,
      "commitProposal.check"
    );
    return { tree, files: await shownFiles(run, headTree, tree, input.files) };
  } finally {
    removeQuietly(files.dir);
  }
}

type StageEntry = IndexStage & { tag: string };

/** The entries of an index by path, with their `ls-files -v` marks. */
export function parseStage(output: string): Map<string, StageEntry[]> {
  const byPath = new Map<string, StageEntry[]>();
  for (const record of output.split("\0")) {
    if (record === "") continue;
    const tab = record.indexOf("\t");
    if (tab === -1) continue;
    const fields = record.slice(0, tab).split(" ");
    const [tag, mode, oid, stage] =
      fields.length === 4 ? fields : ["H", fields[0], fields[1], fields[2]];
    const file = record.slice(tab + 1);
    if (mode === undefined || oid === undefined || stage === undefined) continue;
    const known = byPath.get(file) ?? [];
    known.push({ tag, mode, oid, stage });
    byPath.set(file, known);
  }
  return byPath;
}

function onlyEntry(entries: readonly StageEntry[] | undefined): StageEntry | null {
  return entries?.length === 1 && entries[0].stage === "0" ? entries[0] : null;
}

/** The identity variables that stay: who the commit is by, never when. */
const IDENTITY_ENVIRONMENT: readonly string[] = [
  "GIT_AUTHOR_NAME",
  "GIT_AUTHOR_EMAIL",
  "GIT_COMMITTER_NAME",
  "GIT_COMMITTER_EMAIL"
];

/**
 * What every Git process of the commit runs with: the person's own
 * environment without ambient `GIT_*` variables, which could point Git, and
 * then its hooks, at another repository. Author and committer names and
 * emails stay, as under an ordinary commit. Their dates do not:
 * `GIT_AUTHOR_DATE` and `GIT_COMMITTER_DATE` left over in the window's
 * environment (it is not the person's terminal) would silently date the
 * commit then. The repository is found from the working folder, as Git would.
 * Without an index file named here, Git uses the repository's own.
 */
function commitEnvironment(indexFile?: string): Record<string, string | undefined> {
  const dropped = Object.keys(process.env)
    .filter((name) => {
      const key = name.toUpperCase();
      return (
        key.startsWith("GIT_") &&
        !ALLOWED_GIT_ENVIRONMENT.includes(key) &&
        !IDENTITY_ENVIRONMENT.includes(key)
      );
    })
    .map((name) => [name, undefined] as const);
  return {
    ...Object.fromEntries(dropped),
    LC_ALL: "C",
    GIT_TERMINAL_PROMPT: "0",
    GIT_EDITOR: "true",
    GIT_NO_REPLACE_OBJECTS: "1",
    GIT_INDEX_FILE: indexFile
  };
}

/** Hooks that `git commit` runs with the index of the commit. */
const COMMIT_HOOKS: readonly string[] = [
  "pre-commit",
  "prepare-commit-msg",
  "commit-msg",
  "post-commit",
  "post-index-change",
  "reference-transaction"
];

function canRun(file: string): boolean {
  try {
    fs.accessSync(file, fs.constants.X_OK);
    return fs.statSync(file).isFile();
  } catch {
    return false;
  }
}

/**
 * The hooks an ordinary commit runs here: files in the hooks folder, wherever
 * `core.hooksPath` puts it, and hooks named in the configuration.
 */
async function commitHooks(
  input: Pick<CommitProposalInput, "repo" | "binary">,
  record?: GitCommandRecorder
): Promise<string[]> {
  // Without the options that switch hooks off: they would hide them here too.
  const read = (label: string, args: string[]) =>
    runGitWithTimeout({
      label,
      kind: "query",
      args,
      repo: input.repo,
      binary: input.binary,
      timeoutMs: GIT_TIMEOUT_MS,
      extraEnv: hardenedEnvironment(),
      record
    });
  const folder = (
    await read("commitProposal.hooksPath", ["rev-parse", "--git-path", "hooks"])
  ).replace(/\r?\n$/, "");
  const suffixes = process.platform === "win32" ? ["", ".exe"] : [""];
  const inFolder = COMMIT_HOOKS.filter((name) =>
    suffixes.some((suffix) => canRun(path.resolve(input.repo, folder, name + suffix)))
  );
  const configured = await read("commitProposal.hookConfig", [
    "config",
    "-z",
    "--get-regexp",
    "^hook\\..*\\.event$"
  ]).catch((error: unknown) => {
    if (error instanceof GitCommandError && error.record.error?.exitCode === 1) return "";
    throw error;
  });
  const events = configured.split("\0").map((record) => record.slice(record.indexOf("\n") + 1));
  return [...inFolder, ...COMMIT_HOOKS.filter((name) => events.includes(name))];
}

/**
 * Whether a commit here would be refused because work is staged and commit
 * hooks would run; see the top of this file. For the moment a proposal
 * arrives, when no proposed file holds staged work.
 */
export async function hooksForbidCommit(
  input: Pick<CommitProposalInput, "repo" | "binary">,
  record?: GitCommandRecorder
): Promise<boolean> {
  const staged = await runGitWithTimeout({
    label: "commitProposal.stagedElsewhere",
    kind: "query",
    args: hardenedArgs(["diff", "--cached", "--name-only", "-z", "--ignore-submodules=none"]),
    repo: input.repo,
    binary: input.binary,
    timeoutMs: GIT_TIMEOUT_MS,
    extraEnv: { ...hardenedEnvironment(), GIT_NO_REPLACE_OBJECTS: "1" },
    record
  });
  return staged !== "" && (await commitHooks(input, record)).length > 0;
}

/**
 * Where the temporary index of a commit beside other staged work lives, and
 * how `GIT_INDEX_FILE` names it. No commit hook runs with it. Should one turn
 * up all the same, the relative name in a folder of its own is the least
 * harmful: in another repository that folder is not there, so staging or
 * committing there fails loudly. Where `.git` is not the folder itself, Git
 * names its index by the full path, and so does this.
 */
function temporaryIndex(
  repo: string,
  gitDir: string
): { dir: string; file: string; named: string } {
  const name = `ggl-${randomBytes(8).toString("hex")}`;
  const dir = path.join(gitDir, name);
  const file = path.join(dir, "index");
  const ordinary = path.relative(path.join(repo, ".git"), gitDir) === "";
  return { dir, file, named: ordinary ? `.git/${name}/index` : file };
}

/** How long to wait for `index.lock` while another Git process holds it. */
const INDEX_LOCK_WAIT_MS = 2000;
const INDEX_LOCK_RETRY_MS = 50;
/** What Windows answers while another program has the file open for a moment. */
const BUSY_CODES: readonly (string | undefined)[] = ["EPERM", "EACCES", "EBUSY"];

const codeOf = (error: unknown) => (error as NodeJS.ErrnoException).code;

type IndexLock = {
  /** The locked copy, to be changed with `GIT_INDEX_FILE` before it is put in place. */
  file: string;
  /** Makes the copy the real index, which ends the lock. */
  put: () => void;
  /** Ends the lock and leaves the real index as it was. */
  drop: () => void;
};

/** Moves the copy over the index. It never yields: the permission was just read. */
function putInPlace(from: string, to: string): void {
  const pause = new Int32Array(new SharedArrayBuffer(4));
  for (let wait = 10; ; wait *= 2) {
    try {
      fs.renameSync(from, to);
      return;
    } catch (error: unknown) {
      if (!BUSY_CODES.includes(codeOf(error)) || wait > 320) throw error;
      Atomics.wait(pause, 0, 0, wait);
    }
  }
}

/**
 * Takes `index.lock` the way Git does, by creating it, and copies the index
 * into it. While it is held, no other Git process can stage, commit or switch
 * branches here; each says so. Null when another process keeps it. A stale
 * lock is never taken over.
 */
async function lockIndex(gitDir: string): Promise<IndexLock | null> {
  const index = path.join(gitDir, "index");
  const file = path.join(gitDir, "index.lock");
  const deadline = Date.now() + INDEX_LOCK_WAIT_MS;
  for (;;) {
    try {
      fs.closeSync(fs.openSync(file, "wx"));
      break;
    } catch (error: unknown) {
      const wait = codeOf(error) === "EEXIST" || BUSY_CODES.includes(codeOf(error));
      if (!wait) throw error;
      if (Date.now() >= deadline) return null;
      await new Promise((resolve) => setTimeout(resolve, INDEX_LOCK_RETRY_MS));
    }
  }
  let held = true;
  const lock: IndexLock = {
    file,
    put() {
      putInPlace(file, index);
      held = false;
    },
    drop() {
      if (!held) return;
      held = false;
      removeQuietly(`${file}.lock`);
      removeQuietly(file);
    }
  };
  try {
    if (fs.existsSync(index)) {
      const seconds = Math.floor(fs.statSync(index).mtimeMs / 1000);
      fs.copyFileSync(index, file);
      // Git trusts an entry whose file is older than the index and reads the
      // others again. A copy with a new time would make it trust them all, and
      // an edit from the moment of the last `git add` would count as clean.
      fs.utimesSync(file, seconds, seconds);
    }
  } catch (error: unknown) {
    lock.drop();
    throw error;
  }
  return lock;
}

/** Names in batches one command line holds, however many files there are. */
function batched(names: readonly string[]): string[][] {
  const out: string[][] = [];
  let batch: string[] = [];
  let chars = 0;
  for (const name of names) {
    const cost = name.length + 60;
    if (batch.length >= 50 || (batch.length > 0 && chars + cost > 6000)) {
      out.push(batch);
      batch = [];
      chars = 0;
    }
    batch.push(name);
    chars += cost;
  }
  if (batch.length > 0) out.push(batch);
  return out;
}

function holds(entries: readonly StageEntry[] | undefined, wanted: TreeEntry | null): boolean {
  if (wanted === null) return entries === undefined;
  const entry = onlyEntry(entries);
  return entry?.oid === wanted.oid && entry.mode === wanted.mode;
}

/**
 * Sets entries of the locked index, null for a path that goes, and gives each
 * the marks of its tag: a lowercase tag is assume-unchanged on any letter, and
 * `s` carries skip-worktree too.
 */
async function setEntries(
  onLocked: RunOnIndex,
  entries: ReadonlyMap<string, TreeEntry | null>,
  tagOf: (name: string) => string | undefined
): Promise<void> {
  const update = (args: string[]) =>
    onLocked("commitProposal.setEntries", ["update-index", ...args]);
  const present = [...entries.keys()].filter((name) => entries.get(name) !== null);
  // What goes is removed first: a file may take the place of a folder.
  for (const batch of batched([...entries.keys()].filter((name) => entries.get(name) === null))) {
    await update(["--force-remove", "--", ...batch]);
  }
  for (const batch of batched(present)) {
    const infos = batch.flatMap((name) => {
      const { mode, oid } = entries.get(name) as TreeEntry;
      return ["--cacheinfo", `${mode},${oid},${name}`];
    });
    await update(["--add", ...infos]);
  }
  const skipped = present.filter((name) => tagOf(name)?.toUpperCase() === "S");
  for (const batch of batched(skipped)) await update(["--skip-worktree", "--", ...batch]);
  const assumed = present.filter((name) => /^[a-z]$/.test(tagOf(name) ?? ""));
  for (const batch of batched(assumed)) await update(["--assume-unchanged", "--", ...batch]);
}

/** Runs Git on the locked index: no hook may see it, and it is written expanded. */
function lockedGit({ run, files }: CommitRun, lock: IndexLock): RunOnIndex {
  // A sparse index holds a whole folder as one entry; a file written beside
  // that entry would corrupt the next commit. The scratch folder has no hooks.
  const config = ["-c", `core.hooksPath=${files.dir}`, "-c", "index.sparse=false"];
  return (label, args) =>
    run(label, [...config, "--literal-pathspecs", ...args], commitEnvironment(lock.file));
}

type RunInRepo = (
  label: string,
  args: string[],
  env: Record<string, string | undefined>
) => Promise<string>;

const LIST_INDEX: readonly string[] = ["ls-files", "-v", "-s", "-z"];

const LOCKED_TEXT =
  "The index is locked (index.lock exists), so no commit was made. Finish the Git command that holds it, or remove the stale lock, then ask for the commit again.";

/** Everything one click works with. */
type CommitRun = {
  input: CommitProposalRunInput;
  repo: string;
  gitDir: string;
  run: RunInRepo;
  /** Git on the real index and refs, as the person would run it. */
  onReal: RunOnIndex;
  /** HEAD's tree and the shown one, and every path in which they differ. */
  headTree: string;
  tree: string;
  moves: ReadonlyMap<string, Move>;
  message: string;
  files: Scratch;
};

async function readHead({ onReal, input }: CommitRun): Promise<string | null> {
  const read = onReal("commitProposal.head", [
    "rev-parse",
    "--verify",
    "--quiet",
    "--end-of-options",
    "HEAD^{commit}"
  ]);
  const head = await read.catch((error: unknown) => {
    if (error instanceof GitCommandError && input.head === null) return "";
    throw error;
  });
  return head.trim() || null;
}

/** Refuses when an operation has begun, or HEAD or the branch is another one. */
async function checkPlace(at: CommitRun): Promise<void> {
  const { input, gitDir, onReal } = at;
  const inProgress =
    rebaseStateDirOf(gitDir) !== null ||
    otherOperationOf(gitDir) !== null ||
    fs.existsSync(path.join(gitDir, "sequencer", "todo")) ||
    fs.existsSync(path.join(gitDir, "BISECT_LOG"));
  if (inProgress) {
    throw new CommitRefusalError("operation", "An operation is in progress in this worktree.");
  }
  if ((await readHead(at)) !== input.head) {
    throw new CommitRefusalError("head", "HEAD has moved.");
  }
  if (input.branch === undefined) return;
  const branch = await onReal("commitProposal.branch", ["symbolic-ref", "--quiet", "HEAD"]).catch(
    (error: unknown) => {
      if (error instanceof GitCommandError && error.record.error?.exitCode === 1) return "";
      throw error;
    }
  );
  if ((branch.trim() || null) !== input.branch) {
    throw new CommitRefusalError("branch", "Another branch is checked out.");
  }
}

function refuseConflict(
  files: readonly CommitFile[],
  index: ReadonlyMap<string, readonly StageEntry[]>,
  head: ReadonlyMap<string, TreeEntry>
): void {
  const conflict = commitIndexConflict(files, index, head);
  if (conflict === null) return;
  throw new CommitRefusalError(conflict.clash ? "file" : "staged", indexConflictText(conflict));
}

/**
 * Takes the shown files out of the real index again after a commit that
 * failed. HEAD is read anew, so that a commit the person made meanwhile is not
 * reversed, and an entry that a hook or the person staged since stays. Returns
 * the files that are still staged, for the person to know.
 */
async function takeBack(at: CommitRun, tagOf: (name: string) => string | undefined) {
  const { gitDir, onReal, headTree, tree, moves } = at;
  let lock: IndexLock | null = null;
  try {
    const head = await readHead(at);
    lock = await lockIndex(gitDir);
    if (lock === null) return [...moves.keys()];
    const onLocked = lockedGit(at, lock);
    const now = head === null ? headTree : `${head}^{tree}`;
    const back = await movesBetween(onReal, "commitProposal.takeBack", tree, now);
    const held = parseStage(await onLocked("commitProposal.indexNow", LIST_INDEX));
    const names = [...moves.keys()].filter((name) => back.has(name));
    const ours = names.filter((name) => holds(held.get(name), back.get(name)?.from ?? null));
    const left = names.filter(
      (name) => !ours.includes(name) && !holds(held.get(name), back.get(name)?.to ?? null)
    );
    await setEntries(
      onLocked,
      new Map(ours.map((name) => [name, back.get(name)?.to ?? null])),
      tagOf
    );
    lock.put();
    return left;
  } catch {
    return [...moves.keys()];
  } finally {
    lock?.drop();
  }
}

/** The commit made on the recorded HEAD, or null while there is none. */
async function madeCommit({ onReal, input }: CommitRun): Promise<string | null> {
  // A post-commit hook may point HEAD at another branch; the commit was made
  // on the branch that was shown, so that ref names it.
  const madeOn = input.branch || "HEAD";
  const range = input.head === null ? [madeOn] : [madeOn, `^${input.head}`];
  const list = await onReal("commitProposal.newHead", [
    "rev-list",
    "--first-parent",
    "--reverse",
    ...range,
    "--"
  ]);
  return /^[0-9a-f]+/.exec(list)?.[0] ?? null;
}

async function messageOf(onReal: RunOnIndex, commit: string): Promise<string> {
  const raw = await onReal("commitProposal.newMessage", ["cat-file", "commit", commit]);
  return raw.slice(raw.indexOf("\n\n") + 2);
}

/** The words of a failed commit, with what it left staged. */
function failedCommit(error: unknown, left: readonly string[]): unknown {
  if (left.length === 0) return error;
  const stderr = error instanceof GitCommandError ? (error.record.error?.stderr ?? "") : "";
  const words = stderr.trim() || (error instanceof Error ? error.message : String(error));
  return new Error(`${words}\n\nNo commit was made. Still staged: ${left.join(", ")}.`, {
    cause: error
  });
}

/**
 * The commit under `index.lock`. Returns the paths for which the real index
 * could not be put in place after a made commit.
 */
async function commitLocked(
  at: CommitRun,
  lock: IndexLock,
  headEntries: ReadonlyMap<string, TreeEntry>
): Promise<string[]> {
  const { input, repo, gitDir, run, tree, moves } = at;
  await input.beforeCommit?.();

  const onLocked = lockedGit(at, lock);
  if (fs.statSync(lock.file).size === 0) {
    await onLocked("commitProposal.newIndex", ["read-tree", "--empty"]);
  }
  const index = parseStage(await onLocked("commitProposal.lockedIndex", LIST_INDEX));
  refuseConflict(input.files, index, headEntries);
  const renamedFrom = new Map(input.files.map((file) => [file.newPath, file.oldPath]));
  const tagOf = (name: string) => onlyEntry(index.get(name))?.tag;
  await setEntries(onLocked, new Map([...moves].map(([name, { to }]) => [name, to])), (name) =>
    tagOf(renamedFrom.get(name) ?? name)
  );
  // No tree can be written while another file is unmerged: other work, too.
  const whole = await onLocked("commitProposal.lockedTree", ["write-tree", "--missing-ok"]).catch(
    () => ""
  );
  const alone = whole.trim() === tree;
  if (!alone && (await commitHooks(input)).length > 0) {
    throw new CommitRefusalError("hooks", "Other work is staged and commit hooks would run.");
  }
  await checkPlace(at);

  const commit = (options: string[], env: Record<string, string | undefined>) =>
    run(
      "commitProposal.commit",
      [
        ...["-c", "i18n.commitEncoding=UTF-8", ...options, "commit"],
        ...["--cleanup=verbatim", "--no-edit", "--no-verbose", "-F", at.files.message]
      ],
      env
    );
  const permit = () => {
    if (input.permitted === undefined || input.permitted()) return;
    throw new CommitRefusalError("trust", "Agents may not propose changes here any more.");
  };

  if (alone) {
    // Permission is read last and synchronously: nothing is waited for
    // between this read and the commit process it allows.
    permit();
    lock.put();
    try {
      await commit([], commitEnvironment());
    } catch (error: unknown) {
      if (await madeAnyway(at)) return [];
      throw failedCommit(error, await takeBack(at, tagOf));
    }
    return [];
  }

  const temporary = temporaryIndex(repo, gitDir);
  try {
    fs.mkdirSync(temporary.dir);
    fs.copyFileSync(at.files.index, temporary.file);
    permit();
    // Git cleans up after a commit now and then, and would do it by this
    // index: old staged work that only the real index holds would be deleted.
    const noCleanup = ["-c", "gc.auto=0", "-c", "maintenance.auto=false"];
    await commit(noCleanup, commitEnvironment(temporary.named)).catch(async (error: unknown) => {
      if (!(await madeAnyway(at))) throw error;
    });
  } finally {
    removeQuietly(temporary.dir);
  }
  try {
    lock.put();
    return [];
  } catch {
    return [...moves.keys()];
  }
}

/** Whether Git made the commit although it then ended with an error. */
async function madeAnyway(at: CommitRun): Promise<boolean> {
  try {
    const made = await madeCommit(at);
    return made !== null && (await messageOf(at.onReal, made)) === at.message;
  } catch {
    return false;
  }
}

/**
 * Commits exactly the shown hunks. The caller has already refused a moved
 * HEAD, a changed file, staged work in the same place, a running operation
 * and a forbidden policy; the caller's `beforeCommit` repeats those checks
 * here under the index lock, the index, HEAD and the branch are read once more
 * after it, and permission is read last, synchronously, before the commit is
 * spawned. The small gap Git leaves before it reads HEAD itself stays (the
 * README says so). Throws with Git's words when the patch, a hook or signing
 * refuses, and a {@link CommitRefusalError} when a check here refuses; once the
 * commit exists it is always returned, with warnings for what to check.
 */
export async function runCommitProposal(
  input: CommitProposalRunInput,
  record?: GitCommandRecorder
): Promise<CommitProposalResult> {
  const repo = path.resolve(input.repo);
  const { gitDir } = resolveGitDirs(repo);
  const git: SimpleGit = createSimpleGit({ baseDir: repo, binary: input.binary, trimmed: false });
  const run: RunInRepo = (label, args, env) =>
    runGitWithEnv(git, { label, kind: "action", args, repo, binary: input.binary, env, record });
  const onReal: RunOnIndex = (label, args) => run(label, [...args], commitEnvironment());
  const files = scratch();
  let lock: IndexLock | null = null;
  try {
    const message = input.message.endsWith("\n") ? input.message : `${input.message}\n`;
    fs.writeFileSync(files.message, message, "utf8");
    fs.writeFileSync(files.patch, buildPatch(input.files), "utf8");

    const index = parseStage(await onReal("commitProposal.realIndex", LIST_INDEX));
    const headEntries = await treeEntries(onReal, "commitProposal.headEntries", input.head);
    refuseConflict(input.files, index, headEntries);
    const onScratch = checkGit({ ...input, repo }, files.index, record);
    const { headTree, tree } = await seedAndApply(
      onScratch,
      input.head,
      input.files,
      files.patch,
      "commitProposal.apply"
    );
    if (input.tree !== undefined && tree !== input.tree) {
      throw new CommitRefusalError("patch", "The hunks no longer make the tree that was shown.");
    }
    const moves = await movesBetween(onScratch, "commitProposal.moves", headTree, tree);

    lock = await lockIndex(gitDir);
    if (lock === null) throw new Error(LOCKED_TEXT);
    const at: CommitRun = {
      ...{ input, repo, gitDir, run, onReal },
      ...{ headTree, tree, moves, message, files }
    };
    const indexFiles = await commitLocked(at, lock, headEntries);
    return await describeCommit(at, indexFiles);
  } finally {
    lock?.drop();
    removeQuietly(files.dir);
  }
}

/** Every leaf of a tree as `ls-tree -r -z` names it, by exact path. */
async function treeEntries(
  onReal: RunOnIndex,
  label: string,
  commit: string | null
): Promise<Map<string, TreeEntry>> {
  const byPath = new Map<string, TreeEntry>();
  if (commit === null) return byPath;
  const output = await onReal(label, ["ls-tree", "-r", "-z", "--full-tree", commit, "--"]);
  for (const record of output.split("\0")) {
    const tab = record.indexOf("\t");
    if (tab === -1) continue;
    const [mode, , oid] = record.slice(0, tab).split(" ");
    byPath.set(record.slice(tab + 1), { mode, oid });
  }
  return byPath;
}

/**
 * Compares the made commit with what was shown. The proposed commit is the
 * first one on the recorded HEAD, so a second commit from a post-commit hook is
 * not reported in its place, while an amend by such a hook is: it replaces the
 * first on the same parent.
 */
async function describeCommit(at: CommitRun, notInIndex: string[]): Promise<CommitProposalResult> {
  const { onReal, tree: shownTree, message } = at;
  const commit = await madeCommit(at).catch(() => null);
  if (commit === null) {
    throw new Error("Git reported a commit, but the branch does not hold one. Check its history.");
  }
  const warnings: string[] = [];
  let tree = shownTree;
  let hookFiles: string[] = [];
  let messageChanged = false;
  try {
    tree = (await onReal("commitProposal.newTree", ["rev-parse", `${commit}^{tree}`])).trim();
    hookFiles = [
      ...(await movesBetween(onReal, "commitProposal.hookDiff", shownTree, tree)).keys()
    ];
    messageChanged = (await messageOf(onReal, commit)) !== message;
  } catch {
    warnings.push("The new commit could not be compared with what was shown.");
  }
  if (hookFiles.length > 0) {
    warnings.push(`The commit differs from what was shown: ${hookFiles.join(", ")}.`);
  }
  if (messageChanged) warnings.push("A hook changed the commit message.");
  if (notInIndex.length > 0) {
    warnings.push(`The index could not follow the commit for ${notInIndex.join(", ")}.`);
  }
  return {
    ...{ commit, tree, shownTree, hookFiles, messageChanged, warnings },
    indexFiles: notInIndex
  };
}
