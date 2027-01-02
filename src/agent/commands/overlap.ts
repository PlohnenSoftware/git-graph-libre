// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * Which other worktrees and named branches change what this worktree changes.
 * Each is compared from its own merge base with this HEAD, uncommitted work
 * included for worktrees. Every worktree comes from Git's own list and must
 * resolve to the same trusted repository before Git runs in it.
 */

import * as fs from "node:fs/promises";

import { parseWorktreeList } from "@/backend/queries/worktrees";
import type { GitWorktree } from "@/backend/types";
import { canonicalizePath } from "@/backend/utils/git";

import {
  type Change,
  type ChangeKind,
  type ChangeSet,
  changeSet,
  committedChanges,
  fileRanges,
  type LineSpan,
  meetingLines,
  readUncommitted,
  type SharedFile,
  sharedFiles,
  type Uncommitted
} from "../changeSets";
import { emptyTree, openTrustedRepo, resolveCommit } from "../diffSummary";
import { AgentError, type Answer, printable } from "../envelope";
import { type AgentGit, createAgentGit, describeFailure, readOptional } from "../git";
import { type AgentRepo, resolveRepo } from "../repo";
import { isPartialClone, readHead } from "./briefSections";
import type { Command, CommandContext, CommandInput } from "./types";

/** Worktrees and branches compared in one answer. */
export const TARGET_LIMIT = 20;
/** Shared files listed for one of them. */
export const SHARED_LIMIT = 100;
/** Shared files whose lines are compared, over the whole answer. */
export const LINE_CHECK_LIMIT = 200;
const SPAN_LIMIT = 10;
const FILES_AT_ONCE = 4;

/** A worktree (with `root`) or a branch that is not read through a worktree. */
type Target = {
  name: string;
  kind: "worktree" | "branch";
  branch: string | null;
  root: string | null;
  head: string | null;
};

export type OverlapFile = {
  path: string;
  /** Their path, when it differs from ours. */
  theirPath?: string;
  match: SharedFile["match"];
  mine: ChangeKind[];
  theirs: ChangeKind[];
  /** `unknown` for a binary, new, untracked or conflicted file, or one not checked. */
  lines: "likely overlap" | "apart" | "unknown";
  /** Line numbers of the base version, when the lines likely overlap. */
  at?: LineSpan[];
};

export type Comparison = {
  kind: Target["kind"];
  /** The worktree's folder, or the branch's name. */
  name: string;
  branch: string | null;
  head: string | null;
  base: string | null;
  /** How many files the other side changes. */
  changed: number;
  shared: number;
  files: OverlapFile[];
};

export type OverlapData = {
  head: { branch: string | null; oid: string | null };
  compared: Comparison[];
};

/** Where a worktree's folder leads, or that the file system did not say in time. */
export type PathAnswer = { kind: "path"; path: string } | { kind: "timeout" };

export class MissingFolder extends Error {
  constructor() {
    super("its folder is missing");
  }
}

/** What a comparison reads through; the command and the Worktree Board give their own. */
export type OverlapSource = {
  /** The worktree that is compared with the others. */
  repo: AgentRepo;
  git: AgentGit;
  /** Another worktree of the same repository, checked; see {@link openWorktree}. */
  open: (worktree: GitWorktree) => Promise<AgentRepo>;
  /** Git in the folder of a worktree that `open` returned. */
  gitFor: (root: string) => AgentGit;
  /**
   * Resolves a listed worktree's path within a time limit. Without it, the path
   * is resolved as long as the file system takes.
   */
  resolve?: (path: string) => Promise<PathAnswer>;
};

type Session = OverlapSource & {
  renames: boolean;
  head: { branch: string | null; oid: string | null };
  empty: string;
  uncommitted: Uncommitted;
  /** This worktree's change set, per base. */
  mine: Map<string, Promise<ChangeSet>>;
  lineChecks: number;
};

// ---- What to compare with ---------------------------------------------------

async function branchHead(git: AgentGit, name: string): Promise<string> {
  for (const ref of [`refs/heads/${name}`, `refs/remotes/${name}`]) {
    const found = await readOptional(git, ["show-ref", "--verify", "--hash", "--", ref], [1, 128]);
    if (found !== null) return resolveCommit(git, found.trim());
  }
  throw new AgentError("bad_input", `Not a local or remote branch: ${name}`);
}

/**
 * The worktree, if it can be read as part of the repository with this common
 * folder. `resolved` is its canonical path, if the caller has it already.
 */
export async function openWorktree(
  commonDir: string,
  gitBinary: string,
  worktree: GitWorktree,
  resolved?: string
): Promise<AgentRepo> {
  const exists = () =>
    fs.stat(worktree.path).then(
      () => true,
      () => false
    );
  if (worktree.prunable !== null || !(await exists())) throw new MissingFolder();
  const found = await resolveRepo(worktree.path, gitBinary);
  // A folder that lost its `.git` file would answer for the repository around it.
  if (
    found.commonDir !== commonDir ||
    found.root !== (resolved ?? (await canonicalizePath(worktree.path)))
  ) {
    throw new Error("the folder is not this worktree of this repository");
  }
  return found;
}

async function worktreeTargets(session: Session, limits: string[]): Promise<Target[]> {
  const output = await session.git(["worktree", "list", "--porcelain", "-z"]);
  const targets: Target[] = [];
  for (const worktree of parseWorktreeList(output)) {
    if (worktree.bare) continue;
    const label = `worktree ${worktree.path}`;
    const answer: PathAnswer =
      session.resolve === undefined
        ? { kind: "path", path: await canonicalizePath(worktree.path) }
        : await session.resolve(worktree.path);
    // Nothing is opened in a folder that did not answer.
    if (answer.kind === "timeout") {
      limits.push(`${label}: not compared: its folder did not answer`);
      continue;
    }
    if (answer.path === session.repo.root) continue;
    try {
      const { root } = await session.open(worktree);
      if (worktree.locked !== null) {
        const reason = worktree.locked.reason === "" ? "" : `: ${worktree.locked.reason}`;
        limits.push(`${label}: locked${reason}; compared all the same`);
      }
      const { branch, head } = worktree;
      targets.push({ name: worktree.path, kind: "worktree", branch, root, head });
    } catch (error: unknown) {
      const locked = worktree.locked === null ? "" : " (locked)";
      limits.push(`${label}${locked}: not compared: ${describeFailure(error)}`);
    }
  }
  // An unborn branch's worktree has no commit, which Git lists as all zeros.
  return targets.map((target) =>
    target.head !== null && /^0+$/.test(target.head) ? { ...target, head: null } : target
  );
}

/** Named branches and the worktrees that hold them first, then the rest. */
async function chooseTargets(
  session: Session,
  names: readonly string[],
  limits: string[]
): Promise<Target[]> {
  const worktrees = await worktreeTargets(session, limits);
  const asked = new Set<Target>();
  for (const name of names) {
    if (name === session.head.branch) {
      limits.push(`branch ${name}: it is this worktree's own; not compared`);
      continue;
    }
    const held = worktrees.find((target) => target.branch === name);
    asked.add(
      held ?? {
        name,
        kind: "branch",
        branch: name,
        root: null,
        head: await branchHead(session.git, name)
      }
    );
  }
  const all = [...asked, ...worktrees.filter((target) => !asked.has(target))];
  if (all.length > TARGET_LIMIT) {
    const left = all.slice(TARGET_LIMIT).map((target) => target.name);
    limits.push(`compared ${TARGET_LIMIT} of ${all.length}; left out: ${left.join(", ")}`);
  }
  return all.slice(0, TARGET_LIMIT);
}

// ---- One comparison ---------------------------------------------------------

async function baseWith(
  session: Session,
  target: Target,
  limits: string[]
): Promise<string | null> {
  const { oid } = session.head;
  if (oid === null || target.head === null) return null;
  const found = await readOptional(session.git, ["merge-base", "--all", oid, target.head]);
  const bases = found?.split("\n").filter(Boolean) ?? [];
  if (bases.length > 1) limits.push(`${target.name}: several merge bases; likely the right one`);
  return bases[0] ?? null;
}

function mineFrom(session: Session, base: string): Promise<ChangeSet> {
  let found = session.mine.get(base);
  if (found === undefined) {
    const { git, head, renames, uncommitted, empty } = session;
    const committed =
      head.oid === null || base === empty
        ? Promise.resolve([])
        : committedChanges(git, base, head.oid, renames);
    found = committed.then((steps) => changeSet(steps, uncommitted));
    session.mine.set(base, found);
  }
  return found;
}

const NO_LINES: ReadonlySet<ChangeKind> = new Set(["untracked", "conflicted"]);

async function compareLines(
  session: Session,
  target: Target,
  targetGit: AgentGit,
  base: string,
  file: SharedFile
): Promise<Pick<OverlapFile, "lines" | "at">> {
  const unknown = { lines: "unknown" } as const;
  if ([...file.mine.kinds, ...file.theirs.kinds].some((kind) => NO_LINES.has(kind))) return unknown;
  if (session.lineChecks >= LINE_CHECK_LIMIT) {
    session.lineChecks++;
    return unknown;
  }
  session.lineChecks++;
  const { renames } = session;
  const tip = target.root === null ? target.head : null;
  try {
    const [mine, theirs] = await Promise.all([
      fileRanges(session.git, base, null, file.mine, renames),
      fileRanges(targetGit, base, tip, file.theirs, renames)
    ]);
    // No hunk: a mode change, or work that the work tree has undone again.
    if (mine === null || theirs === null || mine.length === 0 || theirs.length === 0) {
      return unknown;
    }
    const at = meetingLines(mine, theirs).slice(0, SPAN_LIMIT);
    return at.length === 0 ? { lines: "apart" } : { lines: "likely overlap", at };
  } catch {
    // For example a version that a partial clone does not hold.
    return unknown;
  }
}

function addedByBoth(mine: Change, theirs: Change): boolean {
  return mine.from === undefined && theirs.from === undefined && mine.path === theirs.path;
}

async function describeShared(
  session: Session,
  target: Target,
  targetGit: AgentGit,
  /** Null when the two have no common commit, and so no common line numbers. */
  base: string | null,
  inBase: ReadonlySet<string>,
  file: SharedFile
): Promise<OverlapFile> {
  const { mine, theirs, match } = file;
  // Without a version in the base there are no common line numbers.
  const isNew = addedByBoth(mine, theirs) && !inBase.has(mine.path);
  const lines =
    base === null || isNew
      ? ({ lines: "unknown" } as const)
      : await compareLines(session, target, targetGit, base, file);
  return {
    path: mine.path,
    ...(theirs.path === mine.path ? {} : { theirPath: theirs.path }),
    match,
    mine: mine.kinds,
    theirs: theirs.kinds,
    ...lines
  };
}

async function pathsInBase(
  git: AgentGit,
  base: string,
  files: readonly SharedFile[]
): Promise<Set<string>> {
  if (files.length === 0) return new Set();
  const specs = files.map((file) => `:(literal)${file.mine.path}`);
  const output = await git(["ls-tree", "-r", "-z", "--name-only", "--full-tree", base, ...specs]);
  return new Set(output.split("\0").filter(Boolean));
}

async function compare(session: Session, target: Target, limits: string[]): Promise<Comparison> {
  const { git, renames, empty } = session;
  const targetGit = target.root === null ? git : session.gitFor(target.root);
  const found = await baseWith(session, target, limits);
  if (found === null) {
    limits.push(`${target.name}: no common commit; only uncommitted changes are compared`);
  }
  // With no common commit, neither side's commits are a change against the other.
  const base = found ?? session.head.oid ?? empty;
  const committed =
    found === null || target.head === null
      ? []
      : await committedChanges(git, found, target.head, renames);
  const uncommitted = target.root === null ? undefined : await readUncommitted(targetGit, renames);
  const theirs = changeSet(committed, uncommitted);
  const shared = sharedFiles(await mineFrom(session, base), theirs);
  if (shared.length > SHARED_LIMIT) {
    limits.push(`${target.name}: ${SHARED_LIMIT} of ${shared.length} shared files shown`);
  }
  const shown = shared.slice(0, SHARED_LIMIT);
  const inBase = await pathsInBase(git, base, shown);
  const files: OverlapFile[] = [];
  const describe = (file: SharedFile) =>
    describeShared(session, target, targetGit, found, inBase, file);
  for (let i = 0; i < shown.length; i += FILES_AT_ONCE) {
    // Line checks are handed out as the calls start, so the order stays.
    files.push(...(await Promise.all(shown.slice(i, i + FILES_AT_ONCE).map(describe))));
  }
  return {
    kind: target.kind,
    name: target.name,
    branch: target.branch,
    head: target.head,
    base: found,
    changed: theirs.size,
    shared: shared.length,
    files
  };
}

async function compareAll(
  session: Session,
  targets: readonly Target[],
  limits: string[]
): Promise<Comparison[]> {
  const compared: Comparison[] = [];
  // One after another, so that the line checks go to the same files every time.
  for (const target of targets) {
    try {
      compared.push(await compare(session, target, limits));
    } catch (error: unknown) {
      limits.push(`${target.name}: not compared: ${describeFailure(error)}`);
    }
  }
  return compared;
}

// ---- The answer -------------------------------------------------------------

export function branchNames(value: string | boolean | undefined): string[] {
  return typeof value === "string" ? [...new Set(value.split(/\s+/).filter(Boolean))] : [];
}

/**
 * The comparison itself. The caller decides that the repository may be read:
 * the command by the trust list, VS Code by its workspace trust.
 */
export async function overlapOf(
  source: OverlapSource,
  branches: readonly string[] = []
): Promise<Answer> {
  const { repo, git } = source;
  if (repo.bare) throw new AgentError("bad_input", "A bare repository has no work tree.");
  const limits: string[] = [];
  // An unknown answer counts as partial: that reads less, never more.
  const partial = await isPartialClone(git).catch(() => true);
  if (partial) {
    limits.push("partial clone: missing objects were not fetched; renames are not detected");
  }
  const head = await readHead(git);
  const session: Session = {
    ...source,
    renames: !partial,
    head,
    empty: await emptyTree(git),
    uncommitted: await readUncommitted(git, !partial),
    mine: new Map(),
    lineChecks: 0
  };
  const targets = await chooseTargets(session, branches, limits);
  const compared = await compareAll(session, targets, limits);
  if (session.lineChecks > LINE_CHECK_LIMIT) {
    limits.push(`lines: compared in ${LINE_CHECK_LIMIT} shared files; the rest are unknown`);
  }
  limits.push("submodules: their work trees were not looked into");
  // Those that share something first.
  compared.sort((a, b) => b.shared - a.shared);
  const data: OverlapData = { head: { branch: head.branch, oid: head.oid }, compared };
  return { repo: { root: repo.root, commonDir: repo.commonDir }, data, limits };
}

function overlap(context: CommandContext, input: CommandInput): Promise<Answer> {
  return openTrustedRepo(context, input.repo).then(({ repo, git }) =>
    overlapOf(
      {
        repo,
        git,
        open: (worktree) => openWorktree(repo.commonDir, context.gitBinary, worktree),
        gitFor: (root) => createAgentGit(context.gitBinary, root)
      },
      branchNames(input.branches)
    )
  );
}

function fileLines(file: OverlapFile): string[] {
  const their = file.theirPath === undefined ? "" : ` (theirs: ${printable(file.theirPath)})`;
  const match = file.match === "same path" ? "" : `, ${file.match}`;
  const at = (file.at ?? [])
    .map(({ from, to }) => (from === to ? `${from}` : `${from}-${to}`))
    .join(", ");
  const lines = file.lines === "unknown" ? "lines unknown" : `lines ${file.lines}`;
  return [
    `  ${printable(file.path)}${their}${match}; mine: ${file.mine.join(", ")}; theirs: ${file.theirs.join(", ")}; ${lines}${at === "" ? "" : ` at base ${at}`}`
  ];
}

function text(value: unknown): string[] {
  const data = value as OverlapData;
  return [
    `this worktree: ${data.head.branch === null ? "detached" : printable(data.head.branch)} at ${data.head.oid ?? "no commits yet"}`,
    `compared with: ${data.compared.length}`,
    ...data.compared.flatMap((one) => {
      const branch =
        one.kind === "worktree" && one.branch !== null ? ` [${printable(one.branch)}]` : "";
      return [
        `${one.kind} ${printable(one.name)}${branch}: ${one.shared} shared of ${one.changed} changed`,
        ...one.files.flatMap(fileLines)
      ];
    })
  ];
}

export const overlapCommand: Command = {
  name: "overlap",
  summary:
    "Which other worktrees and named branches change the same files or lines as this worktree",
  input: {
    repo: { type: "string", description: "A folder of the worktree (default: here)" },
    branches: {
      type: "string",
      description: "Local or remote branches to compare with too, separated by spaces"
    }
  },
  mcp: true,
  validate(input) {
    if (branchNames(input.branches).length > TARGET_LIMIT) {
      throw new AgentError("bad_input", `At most ${TARGET_LIMIT} branches.`);
    }
  },
  run: overlap,
  text
};
