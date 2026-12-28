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
import { type OverlapData, openWorktree, overlapOf } from "@/agent/commands/overlap";
import { type AgentGit, createAgentGit, describeFailure, resolveGitBinary } from "@/agent/git";
import { type AgentRepo, resolveRepo } from "@/agent/repo";
import { parseWorktreeList } from "@/backend/queries/worktrees";
import type { GitWorktree } from "@/backend/types";
import { canonicalizePath } from "@/backend/utils/git";
import type {
  BoardDetails,
  BoardFailure,
  BoardOverlaps,
  BoardRow,
  BoardSnapshot
} from "@/boardTabTypes";

/** Worktrees read at the same time. */
export const BOARD_CONCURRENCY = 4;
/** How long one worktree may take, its overlaps included. */
export const BOARD_ROW_TIMEOUT_MS = 30_000;

export type BoardRead = {
  repo: string;
  /** The `git.path` setting; a bare name is looked up on `PATH`. */
  gitPath: string;
  /** True once the round's answer is not wanted any more; it then starts no Git process. */
  cancelled: () => boolean;
  /** Called with the rows so far, each time one has more to show. */
  onUpdate: (snapshot: BoardSnapshot) => void;
  rowTimeoutMs?: number;
  createGit?: (binary: string, root: string) => AgentGit;
};

class RowTimeout extends Error {}

type Round = {
  input: BoardRead;
  partial: boolean;
  /** Each command once per round and folder: rows compare the same worktrees. */
  gitFor: (root: string) => AgentGit;
  open: (worktree: GitWorktree) => Promise<AgentRepo>;
};

function failureOf(error: unknown): BoardFailure {
  if (error instanceof RowTimeout) return { kind: "timeout" };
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

function sharedGit(input: BoardRead, binary: string): (root: string) => AgentGit {
  const create = input.createGit ?? createAgentGit;
  const perFolder = new Map<string, AgentGit>();
  return (root) => {
    let git = perFolder.get(root);
    if (git === undefined) {
      const run = create(binary, root);
      const once = memoize((key) => run(JSON.parse(key) as string[]));
      git = async (args) => {
        if (input.cancelled()) throw new Error("cancelled");
        return once(JSON.stringify(args));
      };
      perFolder.set(root, git);
    }
    return git;
  };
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
    gitFor
  });
  const { compared } = answer.data as OverlapData;
  return {
    with: compared
      .filter((one) => one.shared > 0)
      .map((one) => ({
        path: one.name,
        shared: one.shared,
        likely: one.files.filter((file) => file.lines === "likely overlap").length,
        files: one.files.map((file) => ({ path: file.path, lines: file.lines }))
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
  const gitFor = sharedGit(input, binary);
  const git = gitFor(repo.root);
  const listed = parseWorktreeList(await git(["worktree", "list", "--porcelain", "-z"]));
  const byPath = new Map(listed.map((worktree) => [worktree.path, worktree]));
  const opened = memoize((path) =>
    openWorktree(repo.commonDir, binary, byPath.get(path) as GitWorktree)
  );
  const round: Round = {
    input,
    // An unknown answer counts as partial: that reads less, never more.
    partial: await isPartialClone(git).catch(() => true),
    gitFor,
    open: (worktree) => opened(worktree.path)
  };
  snapshot.total = listed.length;
  const others = listed.filter((worktree) => !worktree.bare).length - 1;
  const tasks: (() => Promise<void>)[] = [];
  for (const worktree of listed.slice(0, WORKTREE_LIMIT)) {
    const isCurrent = (await canonicalizePath(worktree.path)) === repo.root;
    const row = listedRow(worktree, isCurrent);
    snapshot.rows.push(row);
    if (row.bare || row.missing) continue;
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
