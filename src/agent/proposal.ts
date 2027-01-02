// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * A rebase plan that an agent proposes: entries of `@/backend/rebase/todo` and
 * the place they were made for. `ggl` and the window read the entries with the
 * same strict parser, so nothing but the known verbs and fields gets through:
 * no command, `exec` line, editor, environment or Git option.
 */

import {
  findSquashGroups,
  type TodoAction,
  type TodoEntry,
  type TodoRejection
} from "@/backend/rebase/todo";

import { type AgentGit, readOptional } from "./git";

/** As many as the rebase editor opens without asking about a long range. */
export const MAX_ENTRIES = 500;

const ACTIONS: readonly TodoAction[] = ["pick", "reword", "edit", "squash", "fixup", "drop"];
const FIELDS: readonly string[] = ["action", "hash", "message", "fixupFlag"];
const FULL_HASH = /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/;
/** Git can't store these: NUL, and halves of a character, which have no UTF-8. */
const UNSTORABLE = /\0|\p{Surrogate}/u;

/** What `entries` is over MCP; on the command line it is the same list as JSON text. */
export const entriesSchema = {
  type: "array",
  description:
    "The whole plan: every commit after the base exactly once, in the order to apply, oldest first",
  minItems: 1,
  maxItems: MAX_ENTRIES,
  items: {
    type: "object",
    properties: {
      action: { type: "string", enum: ACTIONS },
      hash: { type: "string", description: "Full commit ID" },
      message: {
        type: "string",
        description: "New message; only for reword, or for the pick that heads a squash group"
      },
      fixupFlag: { type: "string", enum: ["-C"], description: "fixup only: keep its message" }
    },
    required: ["action", "hash"],
    additionalProperties: false
  }
} as const;

export function isFullHash(value: unknown): value is string {
  return typeof value === "string" && FULL_HASH.test(value);
}

/**
 * A full ref name and nothing that Git would read as more than a name. Only
 * the ASCII space is refused as a blank: Git allows other spaces, such as a
 * no-break space, in a branch name, and `\s` would refuse those branches.
 */
export function isFullRef(value: unknown): value is string {
  return (
    typeof value === "string" &&
    /^refs\/[^ ~^:?*[\\\p{Cc}]+$/u.test(value) &&
    !value.includes("..") &&
    !value.includes("@{")
  );
}

function parseEntry(item: unknown): TodoEntry | string {
  if (typeof item !== "object" || item === null || Array.isArray(item)) return "not an object";
  const unknown = Object.keys(item).find((name) => !FIELDS.includes(name));
  if (unknown !== undefined) return `unknown field ${JSON.stringify(unknown)}`;
  const { action, hash, message, fixupFlag } = item as Record<string, unknown>;
  const known = ACTIONS.find((candidate) => candidate === action);
  if (known === undefined) return `the action must be one of: ${ACTIONS.join(", ")}`;
  const id = typeof hash === "string" ? hash.toLowerCase() : hash;
  if (!isFullHash(id)) return "the hash must be a full commit ID";
  if (message !== undefined && (typeof message !== "string" || UNSTORABLE.test(message))) {
    return "the message is not text that Git can store";
  }
  if (fixupFlag !== undefined && (fixupFlag !== "-C" || known !== "fixup")) {
    return "fixupFlag can only be -C, on a fixup";
  }
  return {
    action: known,
    hash: id,
    // As the field shows it, so that what is read is what is stored.
    ...(message === undefined ? {} : { message: message.replace(/\r\n?/g, "\n") }),
    ...(fixupFlag === undefined ? {} : { fixupFlag })
  };
}

/** The rebase applies a message to a reword and to a pick that heads a group, and drops others. */
function findIgnoredMessage(entries: readonly TodoEntry[]): number {
  const heads = new Set(
    findSquashGroups(entries)
      .filter((group) => group.memberIndices.length > 0)
      .map((group) => group.targetIndex)
  );
  return entries.findIndex(
    ({ action, message }, index) =>
      message !== undefined && action !== "reword" && !(action === "pick" && heads.has(index))
  );
}

/** The plan, or what is wrong with it. `validateTodo` then checks it against the commits. */
export function parseEntries(value: unknown): TodoEntry[] | string {
  if (!Array.isArray(value) || value.length === 0 || value.length > MAX_ENTRIES) {
    return `A plan is a list of 1 to ${MAX_ENTRIES} commits.`;
  }
  const entries: TodoEntry[] = [];
  for (const [index, item] of value.entries()) {
    const entry = parseEntry(item);
    if (typeof entry === "string") return `Commit ${index + 1} of the plan: ${entry}.`;
    entries.push(entry);
  }
  const ignored = findIgnoredMessage(entries);
  if (ignored === -1) return entries;
  return `Commit ${ignored + 1} of the plan: a message belongs to a reword, or to the pick that heads a squash group.`;
}

function listed(hashes: readonly string[]): string {
  const shown = hashes.slice(0, 5).join(", ");
  return hashes.length > 5 ? `${shown} and ${hashes.length - 5} more` : shown;
}

/**
 * Whether the plan keeps every commit as it is: each one picked, in the
 * order and on the parent it already has, with no new message. Anything else
 * rewrites history, which is the fact the safety policy judges a rebase by.
 * `range` lists the commits oldest first, as both sides read them.
 */
export function keepsCommits(
  entries: readonly TodoEntry[],
  range: readonly { hash: string; parents: readonly string[] }[],
  base: string | null
): boolean {
  if (entries.length !== range.length) return false;
  return entries.every((entry, index) => {
    const commit = range[index];
    const before = index === 0 ? base : range[index - 1].hash;
    const straight = commit.parents.join() === (before ?? "");
    return (
      entry.action === "pick" &&
      entry.message === undefined &&
      entry.hash === commit.hash &&
      straight
    );
  });
}

/** Why `validateTodo` refused a plan, in words for the agent. */
export function rejectionText(rejection: TodoRejection): string {
  switch (rejection.reason) {
    case "base-is-option":
      return "The base cannot start with a dash.";
    case "empty":
      return "The plan is empty.";
    case "bad-hash":
      return `Not a full commit ID: ${rejection.hash}`;
    case "duplicate-hash":
      return `The plan names a commit twice: ${rejection.hash}`;
    case "first-entry-squash":
      return `The first commit cannot be a ${rejection.action}: there is nothing before it.`;
    case "squash-without-target":
      return `Nothing before this commit is kept that it could go into: ${rejection.hash}`;
    case "range-mismatch":
      return [
        "The plan must name every commit after the base exactly once; use drop to leave one out.",
        ...(rejection.missing.length === 0 ? [] : [`Missing: ${listed(rejection.missing)}.`]),
        ...(rejection.extra.length === 0 ? [] : [`Not in the range: ${listed(rejection.extra)}.`])
      ].join(" ");
    case "empty-message":
      return `The message is empty: ${rejection.hash}`;
  }
}

/** What `ggl` sends. The window compares all of it with what it reads itself. */
export type RebaseProposal = {
  /** The canonical common Git folder, as on the trust list. */
  commonDir: string;
  /** The canonical top folder of the one worktree the plan is for. */
  worktree: string;
  head: string;
  branch: string | null;
  base: string | null;
  baseRef: string | null;
  entries: TodoEntry[];
};

/** What the rebase starts after. No commit means the whole history (`--root`). */
export type Base = {
  commit: string | null;
  /** The full ref the base was named by, if any. It has to stay on the commit. */
  ref: string | null;
};

/** What a plan was made for. If one of these changes, the plan is refused. */
export type Place = {
  head: string | null;
  /** The full name of the checked-out branch, or null for a detached HEAD. */
  branch: string | null;
  base: string | null;
  /** The upstream's ref and commit in one text: it decides which commits count as pushed. */
  upstream: string | null;
};

/** Why a click starts nothing. `gone`: closed, withdrawn, started before, or never shown here. */
export type StartRefusal =
  | "gone"
  | "trust"
  | "policy"
  | "worktree"
  | "operation"
  | "elsewhere"
  | "uncommitted"
  | "plan"
  | "range"
  | keyof Place
  | "failed";

export async function readPlace(git: AgentGit, base: Base): Promise<Place> {
  const read = async (...args: string[]) => (await readOptional(git, args))?.trim() || null;
  const commitOf = (revision: string) =>
    read("rev-parse", "--verify", "--quiet", "--end-of-options", `${revision}^{commit}`);
  const upstreamOf = async (branch: string) => {
    const ref = await read("for-each-ref", "--count=1", "--format=%(upstream)", branch);
    return ref === null ? null : `${ref} ${(await commitOf(ref)) ?? "gone"}`;
  };
  const branch = await read("symbolic-ref", "--quiet", "HEAD");
  const [head, baseNow, upstream] = await Promise.all([
    commitOf("HEAD"),
    base.ref === null ? base.commit : commitOf(base.ref),
    branch === null ? null : upstreamOf(branch)
  ]);
  return { head, branch, base: baseNow, upstream };
}

/** The first thing that is no longer as it was. */
export function changedPlace(before: Place, now: Place): keyof Place | null {
  const names = ["branch", "head", "base", "upstream"] as const;
  return names.find((name) => before[name] !== now[name]) ?? null;
}

// ---- A proposed commit (AT19) ----------------------------------------------

/** A commit proposal is exact hunks against HEAD, never whole files. */
export const MAX_COMMIT_FILES = 50;
export const MAX_COMMIT_HUNKS_PER_FILE = 50;
export const MAX_COMMIT_LINES = 4000;
export const MAX_COMMIT_LINE_CHARS = 10_000;
export const MAX_COMMIT_MESSAGE_CHARS = 8000;
/** The patch as bytes; the channel request that carries it fits around it. */
export const MAX_PATCH_BYTES = 512 * 1024;

export const FILE_MODES = ["100644", "100755", "120000"] as const;
export type FileMode = (typeof FILE_MODES)[number];

const NO_NEWLINE = "\\ No newline at end of file";
const HUNK_HEADER = /^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@(?: (.*))?$/;
const COMMIT_FILE_FIELDS: readonly string[] = [
  "oldPath",
  "newPath",
  "oldMode",
  "newMode",
  "baseOid",
  "baseMode",
  "hunks"
];
const HUNK_FIELDS: readonly string[] = ["header", "lines"];

export type CommitHunk = { header: string; lines: string[] };

/** One file of a proposed commit, as `ggl` sends it and the window checks it. */
export type CommitFile = {
  /** Null for a new file. */
  oldPath: string | null;
  /** Null for a deleted file. */
  newPath: string | null;
  /** Null exactly when `oldPath` is. */
  oldMode: FileMode | null;
  /** Null exactly when `newPath` is. */
  newMode: FileMode | null;
  /** The blob of `oldPath` in HEAD when the proposal was made; null for a new file. */
  baseOid: string | null;
  /** Its mode in HEAD, which `oldMode` must repeat; null for a new file. */
  baseMode: FileMode | null;
  hunks: CommitHunk[];
};

/** What the agent gives: the same without what only HEAD can say. */
export type CommitFileInput = {
  oldPath: string | null;
  newPath: string | null;
  oldMode?: FileMode;
  newMode?: FileMode;
  hunks: CommitHunk[];
};

/** What `ggl` sends for a commit. The window compares all of it itself. */
export type CommitProposal = {
  commonDir: string;
  worktree: string;
  /** Null before the first commit. */
  head: string | null;
  branch: string | null;
  message: string;
  files: CommitFile[];
};

/** What `files` is over MCP; on the command line it is the same list as JSON text. */
export const filesSchema = {
  type: "array",
  description:
    "Every file of the commit, with exact hunks against HEAD: oldPath null makes a file, newPath null deletes one",
  minItems: 1,
  maxItems: MAX_COMMIT_FILES,
  items: {
    type: "object",
    properties: {
      oldPath: {
        type: ["string", "null"],
        description: "Path in HEAD, from the repository root; null for a new file"
      },
      newPath: {
        type: ["string", "null"],
        description: "Path in the commit; null for a deleted file"
      },
      oldMode: { type: "string", enum: FILE_MODES, description: "Mode in HEAD, if it matters" },
      newMode: { type: "string", enum: FILE_MODES, description: "Mode in the commit" },
      hunks: {
        type: "array",
        description: "Unified-diff hunks against the HEAD version, oldest first",
        maxItems: MAX_COMMIT_HUNKS_PER_FILE,
        items: {
          type: "object",
          properties: {
            header: { type: "string", description: "The @@ line, without its newline" },
            lines: {
              type: "array",
              items: { type: "string" },
              description: "Each line with its first character: space, + or -"
            }
          },
          required: ["header", "lines"],
          additionalProperties: false
        }
      }
    },
    required: ["oldPath", "newPath", "hunks"],
    additionalProperties: false
  }
} as const;

/**
 * A path a patch can carry without quoting tricks: repository-relative, `/`
 * between names, and nothing that a patch header, a command line or Windows
 * would read as more than a name.
 */
const DOS_DEVICE = /^(con|prn|aux|nul|com[1-9]|lpt[1-9])(\..*)?$/i;

export function isCommitPath(value: unknown): value is string {
  if (typeof value !== "string" || value === "" || value.length > 500) return false;
  // A colon is a drive, a data stream or pathspec magic, never a plain name here.
  if (/["\\:]|\0|[\p{Cc}]|\p{Surrogate}/u.test(value)) return false;
  if (value.startsWith("/") || value.endsWith("/")) return false;
  return value.split("/").every((part) => {
    if (part === "" || part === "." || part === "..") return false;
    // Windows drops a trailing dot or space, which would name another file.
    if (part.endsWith(".") || part.endsWith(" ")) return false;
    const folded = part.replace(/\p{Cf}/gu, "").toLowerCase();
    return folded !== ".git" && !/^git~\d+$/i.test(part) && !DOS_DEVICE.test(part);
  });
}

function isFileMode(value: unknown): value is FileMode {
  return FILE_MODES.some((mode) => mode === value);
}

function parseHunk(item: unknown, where: string, limited = true): CommitHunk | string {
  if (typeof item !== "object" || item === null || Array.isArray(item)) {
    return `${where}: not an object`;
  }
  const unknown = Object.keys(item).find((name) => !HUNK_FIELDS.includes(name));
  if (unknown !== undefined) return `${where}: unknown field ${JSON.stringify(unknown)}`;
  const { header, lines } = item as Record<string, unknown>;
  if (typeof header !== "string" || header.includes("\n") || UNSTORABLE.test(header)) {
    return `${where}: the header is not one line of text that Git can store`;
  }
  const match = HUNK_HEADER.exec(header);
  if (match === null) return `${where}: the header is not an @@ line`;
  const [, oldStart, oldCountText, newStart, newCountText] = match;
  const oldCount = oldCountText === undefined ? 1 : Number(oldCountText);
  const newCount = newCountText === undefined ? 1 : Number(newCountText);
  // A count of 0 names the line before, so 0 is a start only with count 0.
  const starts = [
    [Number(oldStart), oldCount],
    [Number(newStart), newCount]
  ] as const;
  if (starts.some(([start, count]) => start < 0 || (start === 0 && count !== 0))) {
    return `${where}: the header names no line`;
  }
  if (!Array.isArray(lines) || lines.length === 0) return `${where}: a hunk holds lines`;
  let oldSeen = 0;
  let newSeen = 0;
  for (const [index, line] of lines.entries()) {
    if (
      typeof line !== "string" ||
      line.includes("\n") ||
      (limited && line.length > MAX_COMMIT_LINE_CHARS) ||
      UNSTORABLE.test(line)
    ) {
      return `${where}, line ${index + 1}: not one line of text that Git can store`;
    }
    if (line === NO_NEWLINE) {
      if (index === 0 || lines[index - 1] === NO_NEWLINE) {
        return `${where}, line ${index + 1}: the no-newline mark follows a changed line`;
      }
      // The mark ends its side of the file: no line of that side may follow,
      // or Git would join it to the marked line instead of starting a new one.
      const side = (lines[index - 1] as string)[0];
      const rest = (lines as string[]).slice(index + 1).filter((later) => later !== NO_NEWLINE);
      const endsSide =
        side === " "
          ? rest.length === 0
          : rest.every((later) => later[0] === (side === "-" ? "+" : "-"));
      if (!endsSide) {
        return `${where}, line ${index + 1}: the no-newline mark belongs to the last line of its side`;
      }
      continue;
    }
    const sign = line[0];
    if (sign !== " " && sign !== "+" && sign !== "-") {
      return `${where}, line ${index + 1}: a line starts with a space, + or -`;
    }
    if (sign !== "+") oldSeen++;
    if (sign !== "-") newSeen++;
  }
  if (oldSeen !== oldCount || newSeen !== newCount) {
    return `${where}: the header counts ${oldCount} and ${newCount} lines, the hunk holds ${oldSeen} and ${newSeen}`;
  }
  if ((lines as string[]).every((line) => line[0] === " " || line === NO_NEWLINE)) {
    return `${where}: a hunk changes at least one line`;
  }
  return { header, lines: lines as string[] };
}

function parseCommitFile(
  item: unknown,
  index: number,
  withBase: boolean,
  limited = true
): CommitFile | CommitFileInput | string {
  const where = `File ${index + 1} of the commit`;
  if (typeof item !== "object" || item === null || Array.isArray(item)) {
    return `${where}: not an object`;
  }
  const unknown = Object.keys(item).find((name) => !COMMIT_FILE_FIELDS.includes(name));
  if (unknown !== undefined) return `${where}: unknown field ${JSON.stringify(unknown)}`;
  const fields = item as Record<string, unknown>;
  const { oldPath, newPath, oldMode, newMode, baseOid, baseMode, hunks } = fields;
  if (oldPath !== null && !isCommitPath(oldPath)) return `${where}: oldPath is no path in HEAD`;
  if (newPath !== null && !isCommitPath(newPath)) return `${where}: newPath is no path`;
  if (oldPath === null && newPath === null) return `${where}: a file needs a path`;
  if (oldMode !== undefined && oldMode !== null && !isFileMode(oldMode)) {
    return `${where}: oldMode is one of ${FILE_MODES.join(", ")}`;
  }
  if (newMode !== undefined && newMode !== null && !isFileMode(newMode)) {
    return `${where}: newMode is one of ${FILE_MODES.join(", ")}`;
  }
  if (!withBase && oldPath === null && oldMode !== undefined) {
    return `${where}: a new file has no oldMode`;
  }
  if (!withBase && newPath === null && newMode !== undefined) {
    return `${where}: a deleted file has no newMode`;
  }
  if (!withBase && (oldMode === null || newMode === null)) {
    return `${where}: a mode is text, or left out`;
  }
  if (!Array.isArray(hunks) || (limited && hunks.length > MAX_COMMIT_HUNKS_PER_FILE)) {
    return `${where}: hunks is a list of at most ${MAX_COMMIT_HUNKS_PER_FILE}`;
  }
  const parsed: CommitHunk[] = [];
  for (const [at, hunk] of hunks.entries()) {
    const found = parseHunk(hunk, `${where}, hunk ${at + 1}`, limited);
    if (typeof found === "string") return found;
    parsed.push(found);
  }
  const renamed = oldPath !== null && newPath !== null && oldPath !== newPath;
  // In the agent's form a mode may name the change on its own; whether it
  // differs from HEAD is settled against HEAD, not here.
  const modeOnly = withBase
    ? oldMode !== undefined && newMode !== undefined && oldMode !== newMode
    : newMode !== undefined || oldMode !== undefined;
  if (parsed.length === 0 && !renamed && !modeOnly) {
    return `${where}: without hunks only a rename or a mode change changes anything`;
  }
  if (!withBase) {
    if (baseOid !== undefined || baseMode !== undefined) {
      return `${where}: baseOid and baseMode come from HEAD, not from the plan`;
    }
    return {
      oldPath,
      newPath,
      ...(oldMode === undefined ? {} : { oldMode: oldMode as FileMode }),
      ...(newMode === undefined ? {} : { newMode: newMode as FileMode }),
      hunks: parsed
    };
  }
  // The channel form: every mode and base is settled, null with its path.
  const settled =
    (oldPath === null) === (oldMode === null || oldMode === undefined) &&
    (newPath === null) === (newMode === null || newMode === undefined);
  if (!settled) return `${where}: a mode goes with its path`;
  const oldSettled = oldPath === null ? null : (oldMode as FileMode);
  const newSettled = newPath === null ? null : (newMode as FileMode);
  if (oldPath !== null && !isFileMode(oldSettled)) return `${where}: oldMode is missing`;
  if (newPath !== null && !isFileMode(newSettled)) return `${where}: newMode is missing`;
  if (oldPath === null ? baseOid !== null || baseMode !== null : !isFullHash(baseOid)) {
    return `${where}: baseOid is the full ID of the file in HEAD, or null for a new file`;
  }
  if (oldPath !== null && baseMode !== oldSettled) {
    return `${where}: baseMode and oldMode disagree`;
  }
  return {
    oldPath,
    newPath,
    oldMode: oldSettled,
    newMode: newSettled,
    baseOid: baseOid as string | null,
    baseMode: baseMode as FileMode | null,
    hunks: parsed
  };
}

function checkFileList(files: readonly { oldPath: string | null; newPath: string | null }[]) {
  const seen = new Map<string, number>();
  for (const [index, file] of files.entries()) {
    for (const field of ["oldPath", "newPath"] as const) {
      const value = file[field];
      if (value === null) continue;
      // One file may name its path twice (a change in place); no other may.
      if (field === "newPath" && value === file.oldPath) continue;
      const before = seen.get(value);
      if (before !== undefined) {
        return `Files ${before + 1} and ${index + 1} of the commit both name ${JSON.stringify(value)}.`;
      }
      seen.set(value, index);
    }
  }
  return null;
}

function parseFileList(
  value: unknown,
  withBase: boolean,
  limited = true
): CommitFile[] | CommitFileInput[] | string {
  if (!Array.isArray(value) || value.length === 0 || value.length > MAX_COMMIT_FILES) {
    return `A commit is a list of 1 to ${MAX_COMMIT_FILES} files.`;
  }
  const files: (CommitFile | CommitFileInput)[] = [];
  let lines = 0;
  for (const [index, item] of value.entries()) {
    const file = parseCommitFile(item, index, withBase, limited);
    if (typeof file === "string") return `${file}.`;
    lines += file.hunks.reduce((total, hunk) => total + hunk.lines.length, 0);
    if (limited && lines > MAX_COMMIT_LINES) {
      return `A commit holds at most ${MAX_COMMIT_LINES} hunk lines.`;
    }
    files.push(file);
  }
  const shared = checkFileList(files);
  return shared ?? (files as CommitFile[]);
}

/** The agent's files, or what is wrong with them. Applying them is checked with Git. */
export function parseCommitFiles(value: unknown): CommitFileInput[] | string {
  return parseFileList(value, false) as CommitFileInput[] | string;
}

/** The files as they travel to the window, with their HEAD entries settled. */
export function parseProposalFiles(value: unknown): CommitFile[] | string {
  return parseFileList(value, true) as CommitFile[] | string;
}

/** How much of Git's diff one dialog page holds: hunk lines, then characters. */
export const MAX_SHOWN_LINES = 8000;
export const MAX_SHOWN_CHARS = 1_000_000;

/**
 * Git's own diff of the built tree, read back for the dialog. The lines Git
 * adds there (its context) are not the agent's input, so the agent's size
 * limits do not count them; the shape of a file and of every hunk is still
 * checked as strictly. What is sent to the page has a limit of its own:
 * a change whose shown diff passes it is refused in so many words, never
 * cut, because the person must see every hunk in full.
 */
export function parseShownCommitFiles(value: unknown): CommitFile[] | string {
  const files = parseFileList(value, true, false);
  if (typeof files === "string") return files;
  let lines = 0;
  let chars = 0;
  for (const file of files as CommitFile[]) {
    for (const hunk of file.hunks) {
      chars += hunk.header.length;
      for (const line of hunk.lines) {
        lines++;
        chars += line.length;
      }
    }
  }
  if (lines > MAX_SHOWN_LINES || chars > MAX_SHOWN_CHARS) {
    return `The change is too large to show in full: its diff has ${lines} lines and ${chars} characters, and the dialog shows at most ${MAX_SHOWN_LINES} lines and ${MAX_SHOWN_CHARS} characters. Split it into smaller commits`;
  }
  return files as CommitFile[];
}

/** The commit message as shown and as stored, or what is wrong with it. */
export function parseCommitMessage(value: unknown): string | null {
  if (typeof value !== "string" || UNSTORABLE.test(value)) return null;
  const message = value.replace(/\r\n?/g, "\n");
  if (message.trim() === "" || message.length > MAX_COMMIT_MESSAGE_CHARS) return null;
  return message;
}

function headerPath(prefix: string, file: string): string {
  // Git ends a header path that holds a space with a tab, and reads it back.
  return `${prefix}${file}${file.includes(" ") ? "\t" : ""}`;
}

/**
 * The one patch the shown hunks make. Both the check and the commit apply
 * exactly this text, so what was shown is what Git is given. Throws when the
 * patch is too large to travel or to apply in one go.
 */
export function buildPatch(files: readonly CommitFile[]): string {
  const out: string[] = [];
  for (const file of files) {
    // A mode alone cannot say what a symbolic link should point at, or
    // what a file made from one should hold: the hunks have to show it.
    const kindAlone =
      file.oldPath !== null &&
      file.newPath !== null &&
      file.oldMode !== null &&
      file.newMode !== null &&
      (file.oldMode === "120000") !== (file.newMode === "120000") &&
      file.hunks.length === 0;
    if (kindAlone) {
      throw new Error(
        `"${file.newPath}" changes between a file and a symbolic link, which needs hunks that show its new contents.`
      );
    }
    const before = file.oldPath ?? file.newPath;
    const after = file.newPath ?? file.oldPath;
    if (before === null || after === null) continue;
    out.push(`diff --git a/${before} b/${after}`);
    if (file.oldPath === null) out.push(`new file mode ${file.newMode}`);
    if (file.newPath === null) out.push(`deleted file mode ${file.oldMode}`);
    if (file.oldPath !== null && file.newPath !== null) {
      if (file.oldPath !== file.newPath) {
        out.push(`rename from ${file.oldPath}`, `rename to ${file.newPath}`);
      }
      // A change of kind (a file becomes a link, or the other way) has no
      // mode lines Git accepts beside hunks; the applier sets that mode
      // on the applied blob instead (see `seedAndApply`).
      const kindChanges = (file.oldMode === "120000") !== (file.newMode === "120000");
      if (file.oldMode !== file.newMode && !kindChanges) {
        out.push(`old mode ${file.oldMode}`, `new mode ${file.newMode}`);
      }
    }
    if (file.hunks.length > 0) {
      out.push(
        file.oldPath === null ? "--- /dev/null" : headerPath("--- a/", file.oldPath),
        file.newPath === null ? "+++ /dev/null" : headerPath("+++ b/", file.newPath)
      );
      for (const hunk of file.hunks) out.push(hunk.header, ...hunk.lines);
    }
  }
  const patch = `${out.join("\n")}\n`;
  if (Buffer.byteLength(patch, "utf8") > MAX_PATCH_BYTES) {
    throw new Error(`The patch is longer than ${MAX_PATCH_BYTES / 1024} KiB.`);
  }
  return patch;
}

/** One file of HEAD: its blob and mode as `ls-tree` spells them. */
export type HeadEntry = { oid: string; mode: string };

/**
 * The HEAD entries of `paths`, by exact name. The whole tree is listed
 * because a path argument to `ls-tree` is a pattern, and a file may be named
 * with pattern characters. Absent paths are missing from the map.
 */
export async function readHeadEntries(
  git: AgentGit,
  head: string | null,
  paths: readonly string[]
): Promise<Map<string, HeadEntry>> {
  const wanted = new Set(paths);
  const found = new Map<string, HeadEntry>();
  if (head === null || wanted.size === 0) return found;
  const output = await git(["ls-tree", "-r", "-z", "--full-tree", head, "--"]);
  for (const record of output.split("\0")) {
    if (record === "") continue;
    const tab = record.indexOf("\t");
    if (tab === -1) continue;
    const file = record.slice(tab + 1);
    if (!wanted.has(file)) continue;
    const [mode, , oid] = record.slice(0, tab).split(" ");
    if (mode !== undefined && oid !== undefined) found.set(file, { oid, mode });
  }
  return found;
}

/**
 * The agent's files with their HEAD entries settled, or why they do not fit
 * HEAD. Whether the hunks apply is for Git to say on a scratch index.
 */
export function settleCommitFiles(
  inputs: readonly CommitFileInput[],
  entries: ReadonlyMap<string, HeadEntry>
): CommitFile[] | string {
  const files: CommitFile[] = [];
  for (const [index, input] of inputs.entries()) {
    const where = `File ${index + 1} of the commit`;
    const base = input.oldPath === null ? undefined : entries.get(input.oldPath);
    if (input.oldPath !== null && base === undefined) {
      return `${where}: ${JSON.stringify(input.oldPath)} is not a file in HEAD.`;
    }
    if (base !== undefined && !isFileMode(base.mode)) {
      return `${where}: ${JSON.stringify(input.oldPath)} is no plain file in HEAD.`;
    }
    const taken =
      input.newPath === null || input.newPath === input.oldPath
        ? undefined
        : entries.get(input.newPath);
    if (taken !== undefined) {
      return `${where}: ${JSON.stringify(input.newPath)} is already a file in HEAD.`;
    }
    const baseMode = base === undefined ? null : (base.mode as FileMode);
    if (input.oldMode !== undefined && input.oldMode !== baseMode) {
      return `${where}: oldMode is ${input.oldMode}, HEAD has ${baseMode}.`;
    }
    const settledNew = input.newPath === null ? null : (input.newMode ?? baseMode ?? "100644");
    if (
      baseMode !== null &&
      settledNew !== null &&
      (baseMode === "120000") !== (settledNew === "120000") &&
      input.hunks.length === 0
    ) {
      return `${where}: ${JSON.stringify(input.oldPath)} changes between a file and a symbolic link, which needs hunks that show its new contents; a mode alone cannot show them.`;
    }
    const renamed =
      input.oldPath !== null && input.newPath !== null && input.oldPath !== input.newPath;
    if (input.hunks.length === 0 && !renamed && settledNew === baseMode) {
      return `${where}: without hunks only a rename or a mode change changes anything.`;
    }
    files.push({
      oldPath: input.oldPath,
      newPath: input.newPath,
      oldMode: baseMode,
      newMode: settledNew,
      baseOid: base?.oid ?? null,
      baseMode,
      hunks: input.hunks
    });
  }
  return files;
}

/** Whether HEAD still holds every file as the proposal recorded it. */
export function commitBasesMatch(
  files: readonly CommitFile[],
  entries: ReadonlyMap<string, HeadEntry>
): boolean {
  return files.every((file) => {
    const base = file.oldPath === null ? undefined : entries.get(file.oldPath);
    const baseOk =
      file.oldPath === null
        ? file.baseOid === null && file.baseMode === null
        : base?.oid === file.baseOid && base.mode === file.baseMode;
    const taken =
      file.newPath === null || file.newPath === file.oldPath
        ? undefined
        : entries.get(file.newPath);
    return baseOk && taken === undefined;
  });
}

/** One entry of the real index, as `ls-files --stage` spells it. */
export type IndexStage = { mode: string; oid: string; stage: string };

/** A proposed path the real index cannot take as it stands. */
export type IndexConflict = {
  /** The index path that blocks the commit. */
  path: string;
  /** The proposed path it blocks, when a file and a folder want one name. */
  inTheWayOf: string | null;
  /**
   * True when the blocking entry is a file of HEAD itself, unchanged: the
   * plan does not fit HEAD's tree. False when it is work the person staged.
   */
  clash: boolean;
};

/**
 * A proposed path whose real-index entry holds staged work of the person's,
 * or that a file or folder of HEAD itself stands in the way of, or null
 * when every proposed path still holds only HEAD (or nothing, for a new
 * file). The commit's index is a scratch index from HEAD, so staged work
 * in the same place could not follow the commit without being changed by
 * it. `head` tells the two apart: an entry that is exactly HEAD's is in
 * the way, anything else in that place is staged work.
 */
export function commitIndexConflict(
  files: readonly CommitFile[],
  index: ReadonlyMap<string, readonly IndexStage[]>,
  head: ReadonlyMap<string, HeadEntry> = new Map()
): IndexConflict | null {
  const removals = new Set(
    files
      .filter((file) => file.oldPath !== null && file.oldPath !== file.newPath)
      .map((file) => file.oldPath as string)
  );
  const single = (name: string): IndexStage | null | undefined => {
    const entries = index.get(name);
    if (entries === undefined) return undefined;
    return entries.length === 1 && entries[0].stage === "0" ? entries[0] : null;
  };
  const asHead = (name: string): boolean => {
    const held = head.get(name);
    const entry = single(name);
    return (
      held !== undefined && entry != null && entry.oid === held.oid && entry.mode === held.mode
    );
  };
  for (const file of files) {
    if (file.oldPath !== null) {
      const entry = single(file.oldPath);
      if (entry == null || entry.oid !== file.baseOid || entry.mode !== file.baseMode) {
        return { path: file.oldPath, inTheWayOf: null, clash: false };
      }
    }
    if (file.newPath !== null && file.newPath !== file.oldPath && index.has(file.newPath)) {
      return { path: file.newPath, inTheWayOf: file.newPath, clash: asHead(file.newPath) };
    }
    if (file.newPath === null) continue;
    for (const held of index.keys()) {
      if (held === file.newPath || held === file.oldPath || removals.has(held)) continue;
      if (held.startsWith(`${file.newPath}/`) || file.newPath.startsWith(`${held}/`)) {
        return { path: held, inTheWayOf: file.newPath, clash: asHead(held) };
      }
    }
  }
  return null;
}

/** What an index conflict is called, in words for the agent and the person. */
export function indexConflictText(conflict: IndexConflict): string {
  if (!conflict.clash) return `"${conflict.path}" already holds staged work.`;
  if (conflict.inTheWayOf !== null && conflict.inTheWayOf !== conflict.path) {
    return `"${conflict.path}" in HEAD is in the way of "${conflict.inTheWayOf}".`;
  }
  return `"${conflict.path}" is already a file in HEAD.`;
}

/** Why a commit click starts nothing; `gone` as for a rebase. */
export type CommitStartRefusal =
  | "gone"
  | "trust"
  | "policy"
  | "worktree"
  | "operation"
  | "head"
  | "branch"
  | "file"
  | "staged"
  | "hooks"
  | "patch"
  | "message"
  | "failed";
