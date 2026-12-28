// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * One round of reads for the Worktree Board. The data is the agent core's:
 * the sections `ggl brief` reads, and the comparison of `ggl overlap`, run
 * with the same hardened, read-only Git. VS Code's workspace trust stands in
 * for the command's trust list.
 */

import {
  isPartialClone,
  readChanges,
  readHead,
  readOperation,
  readUpstream,
  WORKTREE_LIMIT
} from "@/agent/commands/briefSections";
import {
  MissingFolder,
  type OverlapData,
  openWorktree,
  overlapOf,
  type PathAnswer
} from "@/agent/commands/overlap";
import { type AgentGit, createAgentGit, describeFailure, resolveGitBinary } from "@/agent/git";
import { type AgentRepo, resolveRepo } from "@/agent/repo";
import { parseWorktreeList } from "@/backend/queries/worktrees";
import type { GitWorktree } from "@/backend/types";
import { canonicalizePath } from "@/backend/utils/git";
import { GitCommandError, GitTimeoutError } from "@/backend/utils/gitRunner";
import {
  BOARD_FILES_SHOWN,
  type BoardDetails,
  type BoardFailure,
  type BoardOverlaps,
  type BoardRow,
  type BoardSnapshot
} from "@/boardTabTypes";

/** Worktrees read at the same time. */
export const BOARD_CONCURRENCY = 4;
/** How long one worktree may take, its overlaps included. */
export const BOARD_ROW_TIMEOUT_MS = 30_000;
/** How long a worktree's folder may take to answer before the round leaves it alone. */
export const BOARD_PATH_TIMEOUT_MS = 2_000;
/** When the process that looks at a folder is stopped; the round stopped waiting long ago. */
const PROBE_KILL_MS = 60_000;

export type BoardRead = {
  repo: string;
  /** The `git.path` setting; a bare name is looked up on `PATH`. */
  gitPath: string;
  /** True once the round's answer is not wanted any more; it then starts no Git process. */
  cancelled: () => boolean;
  /** Called with the rows so far, each time one has more to show. */
  onUpdate: (snapshot: BoardSnapshot) => void;
  rowTimeoutMs?: number;
  pathTimeoutMs?: number;
  createGit?: (binary: string, root: string) => AgentGit;
};

class RowTimeout extends Error {}

type Round = {
  input: BoardRead;
  partial: boolean;
  /** Each command once per round and folder: rows compare the same worktrees. */
  gitFor: (root: string) => AgentGit;
  open: (worktree: GitWorktree) => Promise<AgentRepo>;
  resolve: (path: string) => Promise<PathAnswer>;
};

function isTimeout(error: unknown): boolean {
  if (error instanceof RowTimeout || error instanceof GitTimeoutError) return true;
  if (error instanceof GitCommandError) return error.cause instanceof GitTimeoutError;
  return error instanceof Error && error.cause !== undefined && isTimeout(error.cause);
}

function failureOf(error: unknown): BoardFailure {
  if (isTimeout(error)) return { kind: "timeout" };
  if (error instanceof MissingFolder) return { kind: "missing" };
  return { kind: "error", message: describeFailure(error) };
}

function memoize<T>(read: (key: string) => Promise<T>): (key: string) => Promise<T> {
  const answers = new Map<string, Promise<T>>();
  return (key) => {
    let answer = answers.get(key);
    if (answer === undefined) {
      answer = read(key);
      answers.set(key, answer);
    }
    return answer;
  };
}

/** Their answer is about commits only, so it is the same in every folder. */
const ABOUT_COMMITS: readonly string[] = ["merge-base", "diff-tree", "ls-tree"];

/**
 * Git once per round: each command once per folder, and those about commits
 * once for all folders, asked in `home`, the folder that is open.
 */
function sharedGit(input: BoardRead, binary: string, home: string): (root: string) => AgentGit {
  const create = input.createGit ?? createAgentGit;
  const perFolder = new Map<string, AgentGit>();
  const gitFor = (root: string): AgentGit => {
    let git = perFolder.get(root);
    if (git === undefined) {
      const run = create(binary, root);
      const once = memoize((key) => run(JSON.parse(key) as string[]));
      git = async (args) => {
        if (input.cancelled()) throw new Error("cancelled");
        if (root !== home && ABOUT_COMMITS.includes(args[0] ?? "")) return gitFor(home)(args);
        return once(JSON.stringify(args));
      };
      perFolder.set(root, git);
    }
    return git;
  };
  return gitFor;
}

/** Folders asked about and not answered yet: no round asks again while one hangs. */
const asking = new Map<string, Promise<string>>();

/**
 * The canonical form of a worktree's path. Git looks at the folder first, in its
 * own process: a file call on a share that does not answer would hold one of
 * Node's four file threads, and a few of those stop every other file read.
 */
function askFolder(probe: AgentGit, folder: string): Promise<string> {
  let answer = asking.get(folder);
  if (answer === undefined) {
    answer = probe(["-C", folder, "rev-parse", "--git-dir"])
      // Any answer will do, an error too: opening the worktree checks it properly.
      .catch((error: unknown) => {
        if (isTimeout(error)) throw error;
      })
      .then(() => canonicalizePath(folder));
    asking.set(folder, answer);
    const forget = () => asking.delete(folder);
    answer.then(forget, forget);
  }
  return answer;
}

/** Each folder once per round, each with its own time limit. */
function pathResolver(input: BoardRead, binary: string, home: string): Round["resolve"] {
  const probe = input.createGit?.(binary, home) ?? createAgentGit(binary, home, PROBE_KILL_MS);
  return memoize(async (folder): Promise<PathAnswer> => {
    if (input.cancelled()) return { kind: "timeout" };
    let timer: ReturnType<typeof setTimeout> | undefined;
    const limit = new Promise<PathAnswer>((resolve) => {
      const ms = input.pathTimeoutMs ?? BOARD_PATH_TIMEOUT_MS;
      timer = setTimeout(() => resolve({ kind: "timeout" }), ms);
    });
    const answer = askFolder(probe, folder).then(
      (path): PathAnswer => ({ kind: "path", path }),
      (): PathAnswer => ({ kind: "timeout" })
    );
    try {
      return await Promise.race([answer, limit]);
    } finally {
      clearTimeout(timer);
    }
  });
}

/** Git that is refused once `check` throws, so a row that gave up starts nothing more. */
function guarded(git: AgentGit, check: () => void): AgentGit {
  return async (args) => {
    check();
    return git(args);
  };
}

/** Runs `work` with a deadline, after which `check` throws. */
async function withDeadline(
  timeoutMs: number,
  work: (check: () => void) => Promise<void>
): Promise<void> {
  let expired = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const deadline = new Promise<never>((_, reject) => {
    timer = setTimeout(() => {
      expired = true;
      reject(new RowTimeout());
    }, timeoutMs);
  });
  const check = () => {
    if (expired) throw new RowTimeout();
  };
  try {
    await Promise.race([work(check), deadline]);
  } finally {
    clearTimeout(timer);
  }
}

async function lastActivity(git: AgentGit, hasCommit: boolean): Promise<number | null> {
  if (!hasCommit) return null;
  // With `--date`, the selector carries the entry's own time, not the commit's.
  const output = await git(["log", "-g", "-1", "--date=unix", "--format=%gd", "HEAD", "--"]);
  const found = /@\{(\d+)\}/.exec(output);
  return found === null ? null : Number(found[1]);
}

async function readDetails(round: Round, found: AgentRepo, git: AgentGit): Promise<BoardDetails> {
  const head = await readHead(git);
  const [changes, upstream, activity] = await Promise.all([
    readChanges(git, round.partial),
    readUpstream(git, head),
    // A reflog that is off or damaged leaves only this cell empty.
    lastActivity(git, head.oid !== null).catch(() => null)
  ]);
  const files = [changes.staged, changes.unstaged, changes.untracked, changes.conflicted].flat();
  return {
    changes: new Set(files.map((file) => file.path)).size,
    upstream,
    operation: readOperation(found.gitDir),
    lastActivity: activity
  };
}

async function readOverlaps(
  round: Round,
  found: AgentRepo,
  check: () => void,
  others: number
): Promise<BoardOverlaps> {
  const gitFor = (root: string) => guarded(round.gitFor(root), check);
  const answer = await overlapOf({
    repo: found,
    git: gitFor(found.root),
    open: async (worktree) => {
      check();
      return round.open(worktree);
    },
    gitFor,
    resolve: round.resolve
  });
  const { compared } = answer.data as OverlapData;
  return {
    with: compared
      .filter((one) => one.shared > 0)
      .map((one) => ({
        path: one.name,
        shared: one.shared,
        likely: one.files.filter((file) => file.lines === "likely overlap").length,
        // Only what the view names; `shared` counts them all.
        files: one.files
          .slice(0, BOARD_FILES_SHOWN)
          .map((file) => ({ path: file.path, lines: file.lines }))
      })),
    notCompared: Math.max(0, others - compared.length)
  };
}

/** Fills one row in place; `update` shows what is read so far. */
async function readRow(
  round: Round,
  row: BoardRow,
  worktree: GitWorktree,
  others: number,
  update: () => void
): Promise<void> {
  try {
    await withDeadline(round.input.rowTimeoutMs ?? BOARD_ROW_TIMEOUT_MS, async (check) => {
      const found = await round.open(worktree);
      const details = await readDetails(round, found, guarded(round.gitFor(found.root), check));
      check();
      row.details = details;
      update();
      const overlaps = await readOverlaps(round, found, check, others);
      // A comparison that the deadline cut short is not the row's answer.
      check();
      row.overlaps = overlaps;
    });
  } catch (error: unknown) {
    if (row.details === undefined) row.failure = failureOf(error);
    else row.overlapFailure = failureOf(error);
  }
  update();
}

function listedRow(worktree: GitWorktree, isCurrent: boolean): BoardRow {
  return {
    path: worktree.path,
    // An unborn branch's worktree has no commit, which Git lists as all zeros.
    head: worktree.head !== null && /^0+$/.test(worktree.head) ? null : worktree.head,
    branch: worktree.branch,
    bare: worktree.bare,
    isMain: worktree.isMain,
    isCurrent,
    locked: worktree.locked?.reason ?? null,
    missing: worktree.prunable !== null
  };
}

async function runPool(tasks: readonly (() => Promise<void>)[], size: number): Promise<void> {
  let next = 0;
  const worker = async () => {
    while (next < tasks.length) await tasks[next++]?.();
  };
  await Promise.all(Array.from({ length: Math.min(size, tasks.length) }, worker));
}

async function readRows(input: BoardRead, snapshot: BoardSnapshot, update: () => void) {
  const binary = resolveGitBinary(input.gitPath);
  const repo = await resolveRepo(input.repo, binary);
  const gitFor = sharedGit(input, binary, repo.root);
  const git = gitFor(repo.root);
  const listed = parseWorktreeList(await git(["worktree", "list", "--porcelain", "-z"]));
  const byPath = new Map(listed.map((worktree) => [worktree.path, worktree]));
  const resolve = pathResolver(input, binary, repo.root);
  const opened = memoize(async (path) => {
    const answer = await resolve(path);
    if (answer.kind === "timeout") throw new RowTimeout();
    return openWorktree(repo.commonDir, binary, byPath.get(path) as GitWorktree, answer.path);
  });
  const round: Round = {
    input,
    // An unknown answer counts as partial: that reads less, never more.
    partial: await isPartialClone(git).catch(() => true),
    gitFor,
    open: (worktree) => opened(worktree.path),
    resolve
  };
  snapshot.total = listed.length;
  const others = listed.filter((worktree) => !worktree.bare).length - 1;
  const tasks: (() => Promise<void>)[] = [];
  const shown = listed.slice(0, WORKTREE_LIMIT);
  // All at once: a folder that does not answer must not hold up the others.
  const answers = await Promise.all(
    shown.map((worktree) => (worktree.prunable === null ? resolve(worktree.path) : null))
  );
  for (const [index, worktree] of shown.entries()) {
    const answer = answers[index];
    const row = listedRow(worktree, answer?.kind === "path" && answer.path === repo.root);
    snapshot.rows.push(row);
    if (row.bare || row.missing) continue;
    if (answer?.kind === "timeout") {
      row.failure = { kind: "timeout" };
      continue;
    }
    tasks.push(async () => {
      if (!input.cancelled()) await readRow(round, row, worktree, others, update);
    });
  }
  update();
  await runPool(tasks, BOARD_CONCURRENCY);
}

/** Reads the board once. A failure is part of the answer, never an exception. */
export async function readBoard(input: BoardRead): Promise<BoardSnapshot> {
  const snapshot: BoardSnapshot = { rows: [], total: 0, failure: null };
  const update = () => {
    if (input.cancelled()) return;
    input.onUpdate({ ...snapshot, rows: snapshot.rows.map((row) => ({ ...row })) });
  };
  try {
    await readRows(input, snapshot, update);
  } catch (error: unknown) {
    snapshot.failure = failureOf(error);
  }
  return snapshot;
}
