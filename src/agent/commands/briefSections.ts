// SPDX-License-Identifier: AGPL-3.0-or-later

import * as fs from "node:fs";
import * as path from "node:path";

import { otherOperationOf, rebaseStateDirOf } from "@/backend/queries/operationState";
import { parseWorktreeList } from "@/backend/queries/worktrees";
import { canonicalizePath } from "@/backend/utils/git";

import { type AgentGit, readOptional } from "../git";
import type { AgentRepo } from "../repo";

export const FILE_LIMIT = 200;
export const STASH_LIMIT = 50;
export const WORKTREE_LIMIT = 50;
export const COMMIT_LIMIT = 10;

export type Head = { branch: string | null; detached: boolean; oid: string | null };

export type Upstream = {
  ref: string;
  /** Null when the upstream is configured but no longer exists. */
  oid: string | null;
  ahead: number | null;
  behind: number | null;
};

export type ChangedFile = { path: string; status: string; from?: string };

export type Changes = {
  counts: { staged: number; unstaged: number; untracked: number; conflicted: number };
  conflicted: ChangedFile[];
  staged: ChangedFile[];
  unstaged: ChangedFile[];
  untracked: ChangedFile[];
};

export type Operation = {
  kind: "rebase" | "am" | "merge" | "cherry-pick" | "revert" | "bisect";
  branch?: string;
  onto?: string;
  step?: string;
};

export type Stash = { index: number; oid: string; time: number; message: string };

export type Worktree = {
  path: string;
  head: string | null;
  branch: string | null;
  current: boolean;
  bare: boolean;
  locked: string | null;
  prunable: string | null;
};

export type Commit = {
  oid: string;
  parents: string[];
  author: string;
  time: number;
  subject: string;
};

const objectName = /^[0-9a-f]{40}(?:[0-9a-f]{24})?$/;

export async function readHead(git: AgentGit): Promise<Head> {
  const ref = (await readOptional(git, ["symbolic-ref", "-q", "HEAD"]))?.trim() ?? null;
  const oid = (await readOptional(git, ["rev-parse", "--verify", "-q", "HEAD"]))?.trim() ?? null;
  return { branch: ref?.replace(/^refs\/heads\//, "") ?? null, detached: ref === null, oid };
}

export async function readUpstream(git: AgentGit, head: Head): Promise<Upstream | null> {
  if (head.branch === null || head.oid === null) return null;
  const ref = (
    await git(["for-each-ref", "--format=%(upstream)", `refs/heads/${head.branch}`])
  ).trim();
  if (ref === "") return null;
  const oid =
    (await readOptional(git, ["rev-parse", "--verify", "-q", "--end-of-options", ref]))?.trim() ??
    null;
  if (oid === null) return { ref, oid, ahead: null, behind: null };
  const counts = await git([
    "rev-list",
    "--left-right",
    "--count",
    "--end-of-options",
    `${oid}...${head.oid}`
  ]);
  const [behind, ahead] = counts.trim().split(/\s+/).map(Number);
  return { ref, oid, ahead, behind };
}

/** The fields before the path of each kind of `status --porcelain=v2` record. */
const FIELDS_BEFORE_PATH: Readonly<Record<string, number>> = { "1": 8, "2": 9, u: 10 };

function splitFields(record: string, count: number): { fields: string[]; rest: string } {
  const parts = record.split(" ");
  return { fields: parts.slice(0, count), rest: parts.slice(count).join(" ") };
}

export function parseStatus(output: string): Changes {
  const changes: Omit<Changes, "counts"> = {
    conflicted: [],
    staged: [],
    unstaged: [],
    untracked: []
  };
  const records = output.split("\0");
  for (let i = 0; i < records.length; i++) {
    const record = records[i];
    const kind = record[0];
    if (kind === "?") {
      changes.untracked.push({ path: record.slice(2), status: "?" });
      continue;
    }
    const before = FIELDS_BEFORE_PATH[kind];
    if (before === undefined) continue;
    const { fields, rest } = splitFields(record, before);
    const [index, workTree] = fields[1];
    if (kind === "u") {
      changes.conflicted.push({ path: rest, status: fields[1] });
      continue;
    }
    // A rename or copy is followed by the old path in a record of its own.
    const from = kind === "2" ? records[++i] : undefined;
    const origin = (status: string) => (status === "R" || status === "C" ? { from } : {});
    if (index !== ".") changes.staged.push({ path: rest, status: index, ...origin(index) });
    if (workTree !== ".") {
      changes.unstaged.push({ path: rest, status: workTree, ...origin(workTree) });
    }
  }
  return {
    counts: {
      staged: changes.staged.length,
      unstaged: changes.unstaged.length,
      untracked: changes.untracked.length,
      conflicted: changes.conflicted.length
    },
    ...changes
  };
}

/** Keeps {@link FILE_LIMIT} files over the four lists, conflicts first. */
export function limitFiles(changes: Changes, limits: string[]): Changes {
  let left = FILE_LIMIT;
  const take = (files: ChangedFile[]) => {
    const kept = files.slice(0, left);
    left -= kept.length;
    return kept;
  };
  const limited: Changes = {
    counts: changes.counts,
    conflicted: take(changes.conflicted),
    staged: take(changes.staged),
    unstaged: take(changes.unstaged),
    untracked: take(changes.untracked)
  };
  const total = Object.values(changes.counts).reduce((sum, count) => sum + count, 0);
  if (total > FILE_LIMIT) {
    limits.push(`files: ${FILE_LIMIT} of ${total} shown; git status lists the rest`);
  }
  return limited;
}

export async function readChanges(git: AgentGit, partialClone: boolean): Promise<Changes> {
  // Finding renames reads file contents, which a partial clone may not have.
  const renames = partialClone ? "--no-renames" : "--renames";
  return parseStatus(
    await git([
      "status",
      "--porcelain=v2",
      "-z",
      "--untracked-files=normal",
      // A submodule's work tree has its own configuration: stay out of it.
      "--ignore-submodules=dirty",
      renames
    ])
  );
}

function readState(file: string): string | null {
  try {
    return fs.readFileSync(file, "utf8").trim() || null;
  } catch {
    return null;
  }
}

/** Read from the state files of this worktree's Git folder, never from messages. */
export function readOperation(gitDir: string): Operation | null {
  const rebase = rebaseStateDirOf(gitDir);
  if (rebase === null) {
    const kind = otherOperationOf(gitDir);
    if (kind !== null && kind !== "rebase") return { kind };
    // A cherry-pick or revert of several commits that stopped between two.
    const next = readState(path.join(gitDir, "sequencer", "todo"))?.split(" ", 1)[0];
    if (next === "pick") return { kind: "cherry-pick" };
    if (next === "revert") return { kind: "revert" };
    return fs.existsSync(path.join(gitDir, "BISECT_LOG")) ? { kind: "bisect" } : null;
  }
  const at = (name: string) => readState(path.join(rebase.dir, name));
  const merge = rebase.backend === "merge";
  // `git am` shares `rebase-apply`; its `applying` marker is an empty file.
  const isAm = !merge && fs.existsSync(path.join(rebase.dir, "applying"));
  const operation: Operation = { kind: isAm ? "am" : "rebase" };
  const branch = at("head-name");
  if (branch?.startsWith("refs/heads/")) operation.branch = branch.slice("refs/heads/".length);
  const onto = at("onto");
  if (onto !== null && objectName.test(onto)) operation.onto = onto;
  const current = at(merge ? "msgnum" : "next");
  const total = at(merge ? "end" : "last");
  if (current !== null && total !== null) operation.step = `${current} of ${total}`;
  return operation;
}

export async function readStashes(git: AgentGit, limits: string[]): Promise<Stash[]> {
  if ((await readOptional(git, ["rev-parse", "--verify", "-q", "refs/stash"])) === null) {
    return [];
  }
  const output = await git([
    "log",
    "--walk-reflogs",
    "-z",
    `--max-count=${STASH_LIMIT + 1}`,
    "--encoding=UTF-8",
    "--format=%H%x00%ct%x00%gs",
    "refs/stash"
  ]);
  const fields = output.split("\0");
  const stashes: Stash[] = [];
  for (let i = 0; i + 2 < fields.length; i += 3) {
    stashes.push({
      index: stashes.length,
      oid: fields[i],
      time: Number(fields[i + 1]),
      message: fields[i + 2]
    });
  }
  if (stashes.length > STASH_LIMIT) {
    limits.push(`stashes: first ${STASH_LIMIT} shown; git stash list has the rest`);
  }
  return stashes.slice(0, STASH_LIMIT);
}

export async function readWorktrees(
  git: AgentGit,
  repo: AgentRepo,
  limits: string[]
): Promise<Worktree[]> {
  const all = parseWorktreeList(await git(["worktree", "list", "--porcelain", "-z"]));
  if (all.length > WORKTREE_LIMIT) {
    limits.push(
      `worktrees: ${WORKTREE_LIMIT} of ${all.length} shown; git worktree list has the rest`
    );
  }
  return Promise.all(
    all.slice(0, WORKTREE_LIMIT).map(async (worktree) => ({
      path: worktree.path,
      head: worktree.head,
      branch: worktree.branch,
      current: (await canonicalizePath(worktree.path)) === repo.root,
      bare: worktree.bare,
      locked: worktree.locked?.reason ?? null,
      prunable: worktree.prunable?.reason ?? null
    }))
  );
}

/** The newest commits of HEAD, or with `since` those it has and `since` lacks. */
export async function readCommits(
  git: AgentGit,
  head: Head,
  since?: string,
  limit: number = COMMIT_LIMIT
): Promise<Commit[]> {
  if (head.oid === null) return [];
  const output = await git([
    "log",
    "-z",
    `--max-count=${limit}`,
    "--encoding=UTF-8",
    "--format=%H%x00%P%x00%an%x00%ct%x00%s",
    "--end-of-options",
    since === undefined ? head.oid : `${since}..${head.oid}`
  ]);
  const fields = output.split("\0");
  const commits: Commit[] = [];
  for (let i = 0; i + 4 < fields.length; i += 5) {
    commits.push({
      oid: fields[i],
      parents: fields[i + 1].split(" ").filter(Boolean),
      author: fields[i + 2],
      time: Number(fields[i + 3]),
      subject: fields[i + 4]
    });
  }
  return commits;
}

export async function isShallow(git: AgentGit): Promise<boolean> {
  return (await git(["rev-parse", "--is-shallow-repository"])).trim() === "true";
}

export async function isPartialClone(git: AgentGit): Promise<boolean> {
  const pattern = "^(extensions\\.partialclone|remote\\..*\\.(promisor|partialclonefilter))$";
  return (await readOptional(git, ["config", "--get-regexp", pattern])) !== null;
}

function modifiedAt(file: string): number | null {
  try {
    return fs.statSync(file).mtimeMs;
  } catch {
    return null;
  }
}

/** When any worktree last fetched, from the age of its `FETCH_HEAD`. */
export function lastFetch(commonDir: string): string | null {
  let linked: string[] = [];
  try {
    const folder = path.join(commonDir, "worktrees");
    linked = fs.readdirSync(folder).map((name) => path.join(folder, name));
  } catch {
    // No linked worktrees.
  }
  const times = [commonDir, ...linked]
    .map((folder) => modifiedAt(path.join(folder, "FETCH_HEAD")))
    .filter((time) => time !== null);
  return times.length === 0 ? null : new Date(Math.max(...times)).toISOString();
}
