// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * What a worktree or a branch changes against a base commit, and where two such
 * change sets meet. Only reads: `status` and Git's plumbing diffs, none of
 * which writes an index.
 */

import { parseDiffFileChanges, splitNulTerminatedFields } from "@/backend/queries/diffFileChanges";

import { parseStatus } from "./commands/briefSections";
import type { AgentGit } from "./git";

export type ChangeKind = "committed" | "staged" | "unstaged" | "untracked" | "conflicted";

export type Change = {
  path: string;
  /** The path this file had in the base, when Git takes it for renamed. */
  from?: string;
  kinds: ChangeKind[];
};

/** Keyed by the current path. */
export type ChangeSet = Map<string, Change>;

type Step = { path: string; from?: string };

/** Adds one layer of changes; a rename moves what is known about the old path. */
export function addChanges(set: ChangeSet, kind: ChangeKind, steps: readonly Step[]): void {
  // Looked up before any is moved, so that two files that swap names stay apart.
  const earlier = steps.map((step) => set.get(step.from ?? step.path) ?? set.get(step.path));
  for (const step of steps) if (step.from !== undefined) set.delete(step.from);
  steps.forEach((step, index) => {
    const known = earlier[index];
    const from = known?.from ?? step.from;
    const kinds = known?.kinds ?? [];
    set.set(step.path, {
      path: step.path,
      ...(from === undefined ? {} : { from }),
      kinds: kinds.includes(kind) ? kinds : [...kinds, kind]
    });
  });
}

/** The committed changes from the base to a tip. */
export async function committedChanges(
  git: AgentGit,
  base: string,
  tip: string,
  renames: boolean
): Promise<Step[]> {
  if (base === tip) return [];
  const output = await git([
    "diff-tree",
    "-r",
    "-z",
    "--name-status",
    renames ? "--find-renames" : "--no-renames",
    "--end-of-options",
    base,
    tip,
    "--"
  ]);
  return parseDiffFileChanges(splitNulTerminatedFields(output), []).map((change) => ({
    path: change.newFilePath,
    ...(change.type === "R" ? { from: change.oldFilePath } : {})
  }));
}

/** What a work tree holds beyond its HEAD, by kind. */
export type Uncommitted = Record<Exclude<ChangeKind, "committed">, Step[]>;

export async function readUncommitted(git: AgentGit, renames: boolean): Promise<Uncommitted> {
  const status = parseStatus(
    await git([
      "status",
      "--porcelain=v2",
      "-z",
      "--untracked-files=all",
      // A submodule's work tree has its own configuration: stay out of it.
      "--ignore-submodules=dirty",
      renames ? "--renames" : "--no-renames"
    ])
  );
  const steps = (files: readonly { path: string; from?: string; status: string }[]): Step[] =>
    files.map((file) => ({
      path: file.path,
      // A copy leaves its source as it was, so only a rename counts as the old path.
      ...(file.status === "R" && file.from !== undefined ? { from: file.from } : {})
    }));
  return {
    staged: steps(status.staged),
    unstaged: steps(status.unstaged),
    untracked: steps(status.untracked),
    conflicted: steps(status.conflicted)
  };
}

export function changeSet(committed: readonly Step[], uncommitted?: Uncommitted): ChangeSet {
  const set: ChangeSet = new Map();
  addChanges(set, "committed", committed);
  if (uncommitted !== undefined) {
    for (const kind of ["staged", "unstaged", "untracked", "conflicted"] as const) {
      addChanges(set, kind, uncommitted[kind]);
    }
  }
  return set;
}

export type SharedFile = {
  mine: Change;
  theirs: Change;
  /** A match through a rename rests on Git's guess. */
  match: "same path" | "likely renamed";
};

const namesOf = (change: Change) =>
  change.from === undefined ? [change.path] : [change.path, change.from];

/** The files both sets change, by the current or the old path. */
export function sharedFiles(mine: ChangeSet, theirs: ChangeSet): SharedFile[] {
  const byName = new Map<string, Change[]>();
  for (const change of theirs.values()) {
    for (const name of namesOf(change)) byName.set(name, [...(byName.get(name) ?? []), change]);
  }
  const shared: SharedFile[] = [];
  for (const change of mine.values()) {
    const found = new Set(namesOf(change).flatMap((name) => byName.get(name) ?? []));
    for (const other of found) {
      const same =
        change.path === other.path && change.from === undefined && other.from === undefined;
      shared.push({ mine: change, theirs: other, match: same ? "same path" : "likely renamed" });
    }
  }
  return shared.sort((a, b) => a.mine.path.localeCompare(b.mine.path, "en"));
}

/** Lines of the base, inclusive. `end < start` is an insertion between the two. */
export type Range = { start: number; end: number };

const hunkHeader = /^@@ -(\d+)(?:,(\d+))? \+/;

/** The base lines each hunk of a `-U0` patch replaces; null for a binary file. */
export function baseRanges(patch: string): Range[] | null {
  const ranges: Range[] = [];
  for (const line of patch.split("\n")) {
    if (line.startsWith("Binary files ") || line.startsWith("GIT binary patch")) return null;
    const found = hunkHeader.exec(line);
    if (found === null) continue;
    const at = Number(found[1]);
    const count = found[2] === undefined ? 1 : Number(found[2]);
    ranges.push(count === 0 ? { start: at + 1, end: at } : { start: at, end: at + count - 1 });
  }
  return ranges;
}

export type LineSpan = { from: number; to: number };

/**
 * Where hunks of the two sides touch or cross, which is where Git would likely
 * ask a person: the base lines from the first to the last line of each pair.
 */
export function meetingLines(mine: readonly Range[], theirs: readonly Range[]): LineSpan[] {
  const spans: LineSpan[] = [];
  for (const one of mine) {
    for (const other of theirs) {
      if (one.start > other.end + 1 || other.start > one.end + 1) continue;
      const from = Math.min(one.start, other.start);
      const to = Math.max(one.end, other.end);
      // An insertion on both sides covers no line: name the lines around it.
      spans.push(to < from ? { from: Math.max(to, 1), to: from } : { from, to });
    }
  }
  spans.sort((a, b) => a.from - b.from);
  const merged: LineSpan[] = [];
  for (const span of spans) {
    const last = merged.at(-1);
    if (last !== undefined && span.from <= last.to + 1) last.to = Math.max(last.to, span.to);
    else merged.push({ ...span });
  }
  return merged;
}

/**
 * The patch of one file from the base to the work tree, or to `tip` when the
 * side is a branch, as base line ranges.
 */
export async function fileRanges(
  git: AgentGit,
  base: string,
  tip: string | null,
  change: Change,
  renames: boolean
): Promise<Range[] | null> {
  const specs = namesOf(change).map((name) => `:(literal)${name}`);
  const patch = await git([
    tip === null ? "diff-index" : "diff-tree",
    ...(tip === null ? [] : ["-r"]),
    "-p",
    "--unified=0",
    "--inter-hunk-context=0",
    "--no-ext-diff",
    "--no-textconv",
    "--no-color",
    "--submodule=short",
    "--ignore-submodules=dirty",
    renames ? "--find-renames" : "--no-renames",
    "--end-of-options",
    base,
    ...(tip === null ? [] : [tip]),
    "--",
    ...specs
  ]);
  return baseRanges(patch);
}
