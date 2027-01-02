// SPDX-License-Identifier: AGPL-3.0-or-later

import * as path from "node:path";

import { AgentError, type Answer, printable } from "../envelope";
import { createAgentGit, describeFailure } from "../git";
import { resolveRepo } from "../repo";
import { isTrusted } from "../trust";
import {
  type ChangedFile,
  type Changes,
  type Commit,
  type Head,
  isPartialClone,
  isShallow,
  lastFetch,
  limitFiles,
  type Operation,
  readChanges,
  readCommits,
  readHead,
  readOperation,
  readStashes,
  readUpstream,
  readWorktrees,
  type Stash,
  type Upstream,
  type Worktree
} from "./briefSections";
import type { Command, CommandContext } from "./types";

/** A part of the answer, or why it could not be read. */
type Section<T> = T | { error: string };

export type BriefData = {
  head: Section<Head>;
  upstream: Section<Upstream | null>;
  operation: Section<Operation | null>;
  changes: Section<Changes>;
  stashes: Section<Stash[]>;
  worktrees: Section<Worktree[]>;
  commits: Section<Commit[]>;
};

function failed<T>(section: Section<T>): section is { error: string } {
  return typeof section === "object" && section !== null && "error" in section;
}

export async function attempt<T>(
  name: string,
  limits: string[],
  read: () => T | Promise<T>
): Promise<Section<T>> {
  try {
    return await read();
  } catch (error: unknown) {
    limits.push(`${name}: not read`);
    return { error: describeFailure(error) };
  }
}

/** A part that needs the head is not read when the head is not known. */
function need(head: Section<Head>): Head {
  if (failed(head)) throw new Error("HEAD could not be read");
  return head;
}

async function brief(context: CommandContext, start: string): Promise<Answer> {
  const repo = await resolveRepo(start, context.gitBinary);
  if (!isTrusted(repo.commonDir)) {
    throw new AgentError(
      "untrusted",
      `This repository is not trusted: ${repo.root}. A person can allow it with: ggl trust`
    );
  }
  const git = createAgentGit(context.gitBinary, repo.root);
  const limits: string[] = [];
  const notes: string[] = [];

  const shallow = await attempt("shallow check", notes, () => isShallow(git));
  if (shallow === true) notes.push("shallow clone: older history is missing");
  const partial = await attempt("partial clone check", notes, () => isPartialClone(git));
  if (partial === true) {
    notes.push("partial clone: missing objects were not fetched; renames are not detected");
  }
  notes.push(`last fetch: ${lastFetch(repo.commonDir) ?? "unknown"}`);
  notes.push("submodules: their work trees were not looked into");

  const head = await attempt("head", limits, () => readHead(git));
  const [upstream, operation, changes, stashes, worktrees, commits] = await Promise.all([
    attempt("upstream", limits, () => readUpstream(git, need(head))),
    attempt("operation", limits, () => readOperation(repo.gitDir)),
    attempt("changes", limits, async () => {
      if (repo.bare) throw new Error("A bare repository has no work tree");
      // An unknown answer counts as partial: that reads less, never more.
      return limitFiles(await readChanges(git, partial !== false), limits);
    }),
    attempt("stashes", limits, () => readStashes(git, limits)),
    attempt("worktrees", limits, () => readWorktrees(git, repo, limits)),
    attempt("commits", limits, () => readCommits(git, need(head)))
  ]);
  const data: BriefData = { head, upstream, operation, changes, stashes, worktrees, commits };
  return {
    repo: { root: repo.root, commonDir: repo.commonDir },
    data,
    // Sections finish in any order; sorted, the same state gives the same answer.
    limits: [...notes, ...limits.sort()]
  };
}

function section<T>(name: string, value: Section<T>, lines: (value: T) => string[]): string[] {
  return failed(value) ? [`${name}: not read: ${printable(value.error)}`] : lines(value);
}

function headLine(head: Head): string {
  if (head.branch === null) return `HEAD: detached at ${head.oid ?? "nothing"}`;
  return `branch: ${printable(head.branch)} at ${head.oid ?? "no commits yet"}`;
}

function upstreamLine(upstream: Upstream | null): string {
  if (upstream === null) return "upstream: none";
  if (upstream.oid === null) return `upstream: ${printable(upstream.ref)} is gone`;
  return `upstream: ${printable(upstream.ref)} at ${upstream.oid}, ${upstream.ahead} ahead, ${upstream.behind} behind`;
}

function operationLine(operation: Operation | null): string {
  if (operation === null) return "operation: none";
  const parts = [
    operation.step === undefined ? "" : `step ${operation.step}`,
    operation.branch === undefined ? "" : `branch ${printable(operation.branch)}`,
    operation.onto === undefined ? "" : `onto ${operation.onto}`
  ].filter(Boolean);
  return `operation: ${[operation.kind, ...parts].join(", ")}`;
}

function changeLines(changes: Changes): string[] {
  const { counts } = changes;
  const file = (label: string) => (entry: ChangedFile) => {
    const from = entry.from === undefined ? "" : ` (from ${printable(entry.from)})`;
    return `  ${label} ${entry.status} ${printable(entry.path)}${from}`;
  };
  return [
    `changes: ${counts.staged} staged, ${counts.unstaged} unstaged, ${counts.untracked} untracked, ${counts.conflicted} conflicted`,
    ...changes.conflicted.map(file("conflicted")),
    ...changes.staged.map(file("staged")),
    ...changes.unstaged.map(file("unstaged")),
    ...changes.untracked.map(file("untracked"))
  ];
}

function worktreeLine(worktree: Worktree): string {
  const at = worktree.bare
    ? "bare"
    : (worktree.branch ?? `detached at ${worktree.head ?? "nothing"}`);
  const marks = [
    worktree.current ? " (current)" : "",
    worktree.locked === null ? "" : ` (locked: ${printable(worktree.locked)})`,
    worktree.prunable === null ? "" : ` (prunable: ${printable(worktree.prunable)})`
  ];
  return `  ${printable(worktree.path)} [${printable(at)}]${marks.join("")}`;
}

function time(seconds: number): string {
  return new Date(seconds * 1000).toISOString();
}

function text(value: unknown): string[] {
  const data = value as BriefData;
  return [
    ...section("head", data.head, (head) => [headLine(head)]),
    ...section("upstream", data.upstream, (upstream) => [upstreamLine(upstream)]),
    ...section("operation", data.operation, (operation) => [operationLine(operation)]),
    ...section("changes", data.changes, changeLines),
    ...section("stashes", data.stashes, (stashes) => [
      `stashes: ${stashes.length}`,
      ...stashes.map(
        (stash) =>
          `  stash@{${stash.index}} ${stash.oid} ${time(stash.time)} ${printable(stash.message)}`
      )
    ]),
    ...section("worktrees", data.worktrees, (worktrees) => [
      `worktrees: ${worktrees.length}`,
      ...worktrees.map(worktreeLine)
    ]),
    ...section("commits", data.commits, (commits) => [
      `last commits: ${commits.length}`,
      ...commits.map(
        (commit) =>
          `  ${commit.oid} ${time(commit.time)} ${printable(commit.author)}: ${printable(commit.subject)}`
      )
    ])
  ];
}

export const briefCommand: Command = {
  name: "brief",
  summary: "The state of a repository: branch, changes, operation, stashes, worktrees, commits",
  input: {
    repo: { type: "string", description: "A folder of the repository (default: here)" }
  },
  mcp: true,
  validate() {
    // One optional field; its type is already checked.
  },
  run(context, input) {
    const start = typeof input.repo === "string" ? input.repo : ".";
    return brief(context, path.resolve(context.cwd, start));
  },
  text
};
