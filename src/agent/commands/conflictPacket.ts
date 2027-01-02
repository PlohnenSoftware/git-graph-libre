// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * What a person or agent needs to resolve a stopped merge, rebase, cherry-pick,
 * revert or `git am`: the unmerged files, the two sides by branch and commit
 * ("ours" and "theirs" swap meaning in a rebase, so neither word is used), and
 * the valid next steps. It only reads; the steps are text.
 */

import * as fs from "node:fs";
import * as path from "node:path";

import { readMultiMergeState } from "@/backend/multiMerge/state";

import { AgentError, type Answer, printable } from "../envelope";
import { type AgentGit, createAgentGit, readOptional } from "../git";
import { resolveRepo } from "../repo";
import { isTrusted } from "../trust";
import {
  type Head,
  isPartialClone,
  type Operation,
  readHead,
  readOperation
} from "./briefSections";
import type { Command, CommandContext, CommandInput } from "./types";

export const CONFLICT_LIMIT = 50;
export const SIDE_COMMIT_LIMIT = 20;
/** Larger versions of a file are not read, so whether they are binary stays unknown. */
export const BLOB_LIMIT_BYTES = 1024 * 1024;
/** Of the answer's 64 KiB, what all file contents together may take. */
const CONTENT_BUDGET_BYTES = 40 * 1024;
const STAGE_BUDGET_BYTES = 8 * 1024;
/** Git's own test for a binary file: a NUL byte this far from the start. */
const BINARY_PROBE_CHARS = 8000;
const FILES_AT_ONCE = 4;
const GITLINK_MODE = "160000";

type Role = "base" | "current" | "incoming";
const STAGE_ROLES: Readonly<Record<string, Role>> = {
  "1": "base",
  "2": "current",
  "3": "incoming"
};

export type SideCommit = { oid: string; author: string; time: number; subject: string };

export type Side = {
  commit: string | null;
  /** Local and remote branches that point at the commit, or the branch being rebased. */
  branches: string[];
  description: string;
  /** The side's commits since the base, newest first. */
  commits: SideCommit[];
};

export type Content = {
  fromLine: number;
  totalLines: number;
  /** Where to continue with `from-line`, or null when this is the end. */
  nextLine: number | null;
  crlf: boolean;
  lines: string[];
};

export type Stage = { oid: string; mode: string; size: number | null; content?: Content };

export type ConflictKind =
  "modify/modify" | "add/add" | "delete/modify" | "added by one side" | "deleted by both";

export type ConflictFile = {
  path: string;
  kind: ConflictKind;
  deletedBy: "current" | "incoming" | null;
  /** Null when no version could be looked into. */
  binary: boolean | null;
  base: Stage | null;
  current: Stage | null;
  incoming: Stage | null;
};

export type ConflictData = {
  operation: Operation | null;
  base: string | null;
  current: Side;
  incoming: Side | null;
  conflicted: number;
  files: ConflictFile[];
  steps: string[];
};

type Entry = { path: string; stages: Partial<Record<Role, { oid: string; mode: string }>> };

/** Parses `ls-files -u -z`: `<mode> <oid> <stage>\t<path>` records. */
export function parseUnmerged(output: string): Entry[] {
  const entries = new Map<string, Entry>();
  for (const record of output.split("\0")) {
    const tab = record.indexOf("\t");
    if (tab === -1) continue;
    const [mode, oid, stage] = record.slice(0, tab).split(" ");
    const role = STAGE_ROLES[stage];
    if (role === undefined) continue;
    const file = record.slice(tab + 1);
    const entry = entries.get(file) ?? { path: file, stages: {} };
    entry.stages[role] = { oid, mode };
    entries.set(file, entry);
  }
  return [...entries.values()];
}

function classify(stages: Entry["stages"]): Pick<ConflictFile, "kind" | "deletedBy"> {
  const { base, current, incoming } = stages;
  if (current && incoming) {
    return { kind: base ? "modify/modify" : "add/add", deletedBy: null };
  }
  if (!current && !incoming) return { kind: "deleted by both", deletedBy: null };
  // A rename conflict leaves a path that only one side has.
  if (!base) return { kind: "added by one side", deletedBy: null };
  return { kind: "delete/modify", deletedBy: current ? "incoming" : "current" };
}

// ---- The two sides --------------------------------------------------------

const COMMIT_FORMAT = "--format=%H%x00%an%x00%ct%x00%s";

function parseCommits(output: string): SideCommit[] {
  const fields = output.split("\0");
  const commits: SideCommit[] = [];
  for (let i = 0; i + 3 < fields.length; i += 4) {
    const [oid, author, time, subject] = fields.slice(i, i + 4);
    commits.push({ oid, author, time: Number(time), subject });
  }
  return commits;
}

async function logCommits(git: AgentGit, count: number, range: string): Promise<SideCommit[]> {
  return parseCommits(
    await git([
      "log",
      "-z",
      `--max-count=${count}`,
      "--encoding=UTF-8",
      COMMIT_FORMAT,
      "--end-of-options",
      range
    ])
  );
}

/** The side's commits that the base does not have. */
async function commitsSince(
  git: AgentGit,
  base: string | null,
  tip: string,
  name: Role,
  limits: string[]
): Promise<SideCommit[]> {
  const range = base === null ? tip : `${base}..${tip}`;
  const commits = await logCommits(git, SIDE_COMMIT_LIMIT + 1, range);
  if (commits.length > SIDE_COMMIT_LIMIT) {
    limits.push(
      `${name} commits: ${SIDE_COMMIT_LIMIT} newest shown; git log ${range} has the rest`
    );
  }
  return commits.slice(0, SIDE_COMMIT_LIMIT);
}

async function branchesAt(git: AgentGit, oid: string): Promise<string[]> {
  const output = await git([
    "for-each-ref",
    "--count=5",
    `--points-at=${oid}`,
    "--format=%(if)%(symref)%(then)%(else)%(refname)%(end)",
    "refs/heads",
    "refs/remotes"
  ]);
  return output
    .split("\n")
    .map((ref) => ref.trim().replace(/^refs\/(heads|remotes)\//, ""))
    .filter(Boolean);
}

async function resolveCommit(git: AgentGit, revision: string): Promise<string | null> {
  const found = await readOptional(git, [
    "rev-parse",
    "--verify",
    "-q",
    "--end-of-options",
    `${revision}^{commit}`
  ]);
  return found?.trim() ?? null;
}

/** Every commit a merge brings in; an octopus merge has several. */
function mergeHeads(gitDir: string): string[] {
  try {
    return fs.readFileSync(path.join(gitDir, "MERGE_HEAD"), "utf8").split(/\s+/).filter(Boolean);
  } catch {
    return [];
  }
}

/** What is being brought in: a merged commit, or one commit that is replayed. */
type Applied = { how: "merge" | "pick" | "revert"; commit: string };

async function readApplied(
  git: AgentGit,
  gitDir: string,
  operation: Operation | null,
  limits: string[]
): Promise<Applied | null> {
  if (operation === null || operation.kind === "am" || operation.kind === "bisect") return null;
  const merged = mergeHeads(gitDir);
  if (merged.length > 1)
    limits.push(`merge: ${merged.length} commits; only the first is described`);
  const fromMerge = merged.length > 0 ? await resolveCommit(git, merged[0]) : null;
  if (fromMerge !== null) return { how: "merge", commit: fromMerge };
  if (operation.kind === "revert") {
    const reverted = await resolveCommit(git, "REVERT_HEAD");
    return reverted === null ? null : { how: "revert", commit: reverted };
  }
  const picked =
    (await resolveCommit(git, "CHERRY_PICK_HEAD")) ??
    (operation.kind === "rebase" ? await resolveCommit(git, "REBASE_HEAD") : null);
  return picked === null ? null : { how: "pick", commit: picked };
}

async function mergeBase(
  git: AgentGit,
  one: string,
  other: string,
  limits: string[]
): Promise<string | null> {
  const bases = (await readOptional(git, ["merge-base", "--all", one, other]))?.split("\n");
  const found = bases?.filter(Boolean) ?? [];
  if (found.length > 1) {
    limits.push("base: several merge bases; Git merged them into the base versions of the files");
  }
  return found[0] ?? null;
}

async function parentOf(git: AgentGit, commit: string, limits: string[]): Promise<string | null> {
  if ((await resolveCommit(git, `${commit}^2`)) !== null) {
    limits.push("base: a merge commit is applied; likely against its first parent");
  }
  return resolveCommit(git, `${commit}^1`);
}

const short = (oid: string | null) => (oid === null ? "nothing" : oid.slice(0, 10));

function named(branches: string[], oid: string | null): string {
  return branches.length > 0 ? `branch ${branches[0]}` : `commit ${short(oid)}`;
}

async function currentDescription(
  git: AgentGit,
  head: Head,
  operation: Operation | null,
  branches: string[]
): Promise<string> {
  if (operation?.kind === "rebase" && operation.onto !== undefined) {
    const onto = named(await branchesAt(git, operation.onto), operation.onto);
    return `the new base, ${onto}, with the commits already replayed onto it`;
  }
  return head.branch === null ? named(branches, head.oid) : `branch ${head.branch}`;
}

async function readCurrent(
  git: AgentGit,
  head: Head,
  operation: Operation | null,
  /** Null when there is none; undefined when it is not known, so no commits are listed. */
  base: string | null | undefined,
  limits: string[]
): Promise<Side> {
  if (head.oid === null) {
    return { commit: null, branches: [], description: "no commits yet", commits: [] };
  }
  const branches = head.branch === null ? await branchesAt(git, head.oid) : [head.branch];
  return {
    commit: head.oid,
    branches,
    description: await currentDescription(git, head, operation, branches),
    commits: base === undefined ? [] : await commitsSince(git, base, head.oid, "current", limits)
  };
}

function patchSide(operation: Operation | null): Side | null {
  if (operation?.kind !== "am") return null;
  return { commit: null, branches: [], description: "the patch being applied", commits: [] };
}

async function readReverted(git: AgentGit, reverted: string, parent: string | null): Promise<Side> {
  return {
    commit: parent,
    branches: [],
    description: `the state before commit ${short(reverted)}, which is being reverted`,
    commits: await logCommits(git, 1, reverted)
  };
}

async function readIncoming(
  git: AgentGit,
  applied: Applied,
  operation: Operation | null,
  base: string | null,
  limits: string[]
): Promise<Side> {
  const { commit } = applied;
  const commits = await commitsSince(git, base, commit, "incoming", limits);
  if (applied.how === "pick" && operation?.kind === "rebase") {
    const branches = operation.branch === undefined ? [] : [operation.branch];
    const of = operation.branch === undefined ? "" : ` of branch ${operation.branch}`;
    const description = `commit ${short(commit)}${of}, being replayed`;
    return { commit, branches, description, commits };
  }
  const branches = await branchesAt(git, commit);
  const description =
    applied.how === "merge"
      ? named(branches, commit)
      : `commit ${short(commit)}, being cherry-picked`;
  return { commit, branches, description, commits };
}

type Sides = Pick<ConflictData, "base" | "current" | "incoming">;

async function readSides(
  git: AgentGit,
  gitDir: string,
  operation: Operation | null,
  limits: string[]
): Promise<Sides> {
  const head = await readHead(git);
  const applied = await readApplied(git, gitDir, operation, limits);
  if (applied === null) {
    const incoming = patchSide(operation);
    limits.push("base and incoming commits: not known from the repository's state");
    return {
      base: null,
      current: await readCurrent(git, head, operation, undefined, limits),
      incoming
    };
  }
  if (applied.how === "revert") {
    // Reverting applies the change from the commit back to its parent.
    const parent = await parentOf(git, applied.commit, limits);
    const current = await readCurrent(git, head, operation, applied.commit, limits);
    const incoming = await readReverted(git, applied.commit, parent);
    return { base: applied.commit, current, incoming };
  }
  const base =
    applied.how === "merge" && head.oid !== null
      ? await mergeBase(git, head.oid, applied.commit, limits)
      : await parentOf(git, applied.commit, limits);
  return {
    base,
    current: await readCurrent(git, head, operation, base, limits),
    incoming: await readIncoming(git, applied, operation, base, limits)
  };
}

// ---- The files ------------------------------------------------------------

type Loaded = { stage: Stage; text: string | null };

async function loadStage(
  git: AgentGit,
  blob: { oid: string; mode: string },
  partial: boolean
): Promise<Loaded> {
  const stage: Stage = { ...blob, size: null };
  // A submodule's entry names a commit of another repository, not a file.
  if (blob.mode === GITLINK_MODE) return { stage, text: null };
  try {
    stage.size = Number((await git(["cat-file", "-s", blob.oid])).trim());
    if (stage.size > BLOB_LIMIT_BYTES) return { stage, text: null };
    return { stage, text: await git(["cat-file", "blob", blob.oid]) };
  } catch (error: unknown) {
    // A partial clone may not have the object, and nothing is fetched.
    if (partial) return { stage, text: null };
    throw error;
  }
}

const isBinary = (text: string) => text.slice(0, BINARY_PROBE_CHARS).includes("\0");

type Budget = { left: number };

/** As many whole lines from `fromLine` as the budgets allow. */
function cutContent(text: string, fromLine: number, budget: Budget): Content {
  const all = text.split("\n");
  if (all.at(-1) === "") all.pop();
  const lines: string[] = [];
  let room = Math.min(STAGE_BUDGET_BYTES, budget.left);
  let next = fromLine - 1;
  for (; next < all.length; next++) {
    const line = all[next].replace(/\r$/, "");
    const size = Buffer.byteLength(JSON.stringify(line.slice(0, 1001)), "utf8") + 1;
    if (size > room) break;
    room -= size;
    budget.left -= size;
    lines.push(line);
  }
  return {
    fromLine,
    totalLines: all.length,
    nextLine: next < all.length ? next + 1 : null,
    crlf: text.includes("\r\n"),
    lines
  };
}

type Loads = Partial<Record<Role, Loaded>>;

async function loadFile(git: AgentGit, entry: Entry, partial: boolean): Promise<Loads> {
  const loads: Loads = {};
  for (const role of Object.values(STAGE_ROLES)) {
    const blob = entry.stages[role];
    if (blob !== undefined) loads[role] = await loadStage(git, blob, partial);
  }
  return loads;
}

async function loadFiles(git: AgentGit, entries: Entry[], partial: boolean): Promise<Loads[]> {
  const loads: Loads[] = [];
  for (let i = 0; i < entries.length; i += FILES_AT_ONCE) {
    const group = entries.slice(i, i + FILES_AT_ONCE);
    loads.push(...(await Promise.all(group.map((entry) => loadFile(git, entry, partial)))));
  }
  return loads;
}

function describeFile(
  entry: Entry,
  loads: Loads,
  contents: { fromLine: number; budget: Budget } | null
): ConflictFile {
  const texts = Object.values(loads).flatMap((load) => (load.text === null ? [] : [load.text]));
  const binary = texts.length === 0 ? null : texts.some(isBinary);
  const stageOf = (role: Role): Stage | null => {
    const load = loads[role];
    if (load === undefined) return null;
    if (contents === null || binary !== false || load.text === null) return load.stage;
    return { ...load.stage, content: cutContent(load.text, contents.fromLine, contents.budget) };
  };
  return {
    path: entry.path,
    ...classify(entry.stages),
    binary,
    base: stageOf("base"),
    current: stageOf("current"),
    incoming: stageOf("incoming")
  };
}

// ---- The answer -----------------------------------------------------------

/** The commands that move the operation on. They are only printed. */
export function nextSteps(operation: Operation | null, conflicted: number): string[] {
  const resolve =
    conflicted > 0 ? ["edit each file, then git add <file>, or git rm <file> to delete it"] : [];
  if (operation === null || operation.kind === "bisect") {
    return conflicted > 0 ? [...resolve, "there is no operation to continue or abort"] : [];
  }
  const run = `git ${operation.kind}`;
  const skip = operation.kind === "merge" ? [] : [`skip this one: ${run} --skip`];
  return [...resolve, `continue: ${run} --continue`, ...skip, `abort: ${run} --abort`];
}

function selectEntries(entries: Entry[], wanted: string | undefined, limits: string[]): Entry[] {
  if (wanted === undefined) {
    if (entries.length > CONFLICT_LIMIT) {
      limits.push(`files: ${CONFLICT_LIMIT} of ${entries.length} shown; name one with path`);
    }
    return entries.slice(0, CONFLICT_LIMIT);
  }
  const asked = process.platform === "win32" ? wanted.replaceAll("\\", "/") : wanted;
  const found = entries.filter((entry) => entry.path === asked);
  if (found.length === 0) {
    throw new AgentError("bad_input", `Not a conflicted file (path from the top): ${wanted}`);
  }
  return found;
}

function contentNotes(files: ConflictFile[], limits: string[]): void {
  const cut = files.some((file) =>
    [file.base, file.current, file.incoming].some((stage) => stage?.content?.nextLine != null)
  );
  if (cut) limits.push("contents: cut; ask again with path and from-line = nextLine");
}

type Request = { path: string | undefined; contents: boolean; fromLine: number };

async function conflictPacket(
  context: CommandContext,
  start: string,
  request: Request
): Promise<Answer> {
  const repo = await resolveRepo(start, context.gitBinary);
  if (!isTrusted(repo.commonDir)) {
    throw new AgentError(
      "untrusted",
      `This repository is not trusted: ${repo.root}. A person can allow it with: ggl trust`
    );
  }
  if (repo.bare) throw new AgentError("failed", "A bare repository has no conflicts to read.");
  const git = createAgentGit(context.gitBinary, repo.root);
  const limits: string[] = [];
  const found = readOperation(repo.gitDir);
  const operation = found?.kind === "bisect" ? null : found;
  if (readMultiMergeState(repo.gitDir) !== null) {
    limits.push("a Git Graph Libre multi-merge is running; continue or abort it in its banner");
  }
  const entries = parseUnmerged(await git(["ls-files", "-u", "-z"]));
  const selected = selectEntries(entries, request.path, limits);
  const partial = await isPartialClone(git);
  if (partial) limits.push("partial clone: missing file versions were not fetched");
  const loads = await loadFiles(git, selected, partial);
  const contents = request.contents
    ? { fromLine: request.fromLine, budget: { left: CONTENT_BUDGET_BYTES } }
    : null;
  const files = selected.map((entry, i) => describeFile(entry, loads[i], contents));
  contentNotes(files, limits);
  // Without a conflict or an operation there are no sides to describe.
  const idle = operation === null && entries.length === 0;
  const sides: Sides = idle
    ? {
        base: null,
        current: { commit: null, branches: [], description: "no conflict", commits: [] },
        incoming: null
      }
    : await readSides(git, repo.gitDir, operation, limits);
  const data: ConflictData = {
    operation,
    ...sides,
    conflicted: entries.length,
    files,
    steps: nextSteps(operation, entries.length)
  };
  return { repo: { root: repo.root, commonDir: repo.commonDir }, data, limits };
}

// ---- Text -----------------------------------------------------------------

function sideLines(label: string, side: Side | null): string[] {
  if (side === null) return [`${label}: unknown`];
  return [
    `${label}: ${printable(side.description)} (${side.commit ?? "no commit"})`,
    ...side.commits.map(
      (commit) => `  ${commit.oid} ${printable(commit.author)}: ${printable(commit.subject)}`
    )
  ];
}

function stageLines(label: string, stage: Stage | null): string[] {
  if (stage === null) return [`  ${label}: not present`];
  const size = stage.size === null ? "" : `, ${stage.size} bytes`;
  const head = `  ${label}: ${stage.oid} mode ${stage.mode}${size}`;
  const { content } = stage;
  if (content === undefined) return [head];
  return [
    head,
    ...content.lines.map(
      (line, i) => `    ${content.fromLine + i}| ${printable(line.replaceAll("\t", "    "))}`
    )
  ];
}

function fileLines(file: ConflictFile): string[] {
  const deleted = file.deletedBy === null ? "" : `, deleted by the ${file.deletedBy} side`;
  const binary = file.binary ? ", binary" : "";
  return [
    `conflict: ${printable(file.path)} (${file.kind}${deleted}${binary})`,
    ...stageLines("base", file.base),
    ...stageLines("current", file.current),
    ...stageLines("incoming", file.incoming)
  ];
}

function text(value: unknown): string[] {
  const data = value as ConflictData;
  const step = data.operation?.step === undefined ? "" : `, step ${data.operation.step}`;
  return [
    `operation: ${data.operation === null ? "none" : data.operation.kind}${step}`,
    `conflicted files: ${data.conflicted}`,
    ...(data.operation === null && data.conflicted === 0
      ? []
      : [
          `base: ${data.base ?? "unknown"}`,
          ...sideLines("current", data.current),
          ...sideLines("incoming", data.incoming)
        ]),
    ...data.files.flatMap(fileLines),
    ...(data.steps.length === 0 ? [] : ["next steps (nothing was run):"]),
    ...data.steps.map((line) => `  ${printable(line)}`)
  ];
}

const lineNumber = /^[1-9]\d{0,8}$/;

function validate(input: CommandInput): void {
  const from = input["from-line"];
  if (from === undefined) return;
  if (input.contents !== true || typeof from !== "string" || !lineNumber.test(from)) {
    throw new AgentError("bad_input", "from-line is a line number, used with contents.");
  }
}

export const conflictPacketCommand: Command = {
  name: "conflict-packet",
  summary:
    "A stopped merge, rebase, cherry-pick or revert: conflicted files, both sides, next steps",
  input: {
    repo: { type: "string", description: "A folder of the repository (default: here)" },
    path: { type: "string", description: "Only this conflicted file, from the top folder" },
    contents: { type: "boolean", description: "Include the text of each version of the files" },
    "from-line": { type: "string", description: "First line of the contents (default: 1)" }
  },
  mcp: true,
  validate,
  run(context, input) {
    const start = typeof input.repo === "string" ? input.repo : ".";
    return conflictPacket(context, path.resolve(context.cwd, start), {
      path: typeof input.path === "string" ? input.path : undefined,
      contents: input.contents === true,
      fromLine: typeof input["from-line"] === "string" ? Number(input["from-line"]) : 1
    });
  },
  text
};
