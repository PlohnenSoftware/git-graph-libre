// SPDX-License-Identifier: AGPL-3.0-or-later

import {
  checkRequest,
  type DiffData,
  diffText,
  emptyTree,
  openTrustedRepo,
  readDiff,
  readRequest,
  requestFields,
  resolveCommit
} from "../diffSummary";
import { type Answer, printable } from "../envelope";
import type { AgentGit } from "../git";
import type { Command, CommandContext, CommandInput } from "./types";

export type ShownCommit = {
  oid: string;
  parents: string[];
  author: string;
  time: number;
  subject: string;
  body: string;
};

async function readCommit(git: AgentGit, oid: string): Promise<ShownCommit> {
  // The parents as the commit object names them: a shallow clone hides them.
  const [header] = (await git(["cat-file", "commit", oid])).split("\n\n", 1);
  const parents = header
    .split("\n")
    .filter((line) => line.startsWith("parent "))
    .map((line) => line.slice("parent ".length));
  const output = await git([
    "log",
    "--no-walk",
    "-z",
    "--encoding=UTF-8",
    "--format=%an%x00%ct%x00%s%x00%b",
    "--end-of-options",
    oid
  ]);
  const [author = "", time = "", subject = "", body = ""] = output.split("\0");
  return { oid, parents, author, time: Number(time), subject, body: body.trimEnd() };
}

/** What a commit is compared with: its first parent, or nothing. */
async function baseOf(git: AgentGit, commit: ShownCommit, limits: string[]): Promise<string> {
  const [first] = commit.parents;
  if (first === undefined) return emptyTree(git);
  if (commit.parents.length > 1) limits.push("merge commit: compared with its first parent only");
  try {
    return await resolveCommit(git, first);
  } catch {
    throw new Error(
      `The parent ${first} is not in this clone, so there is nothing to compare with`
    );
  }
}

async function show(context: CommandContext, input: CommandInput): Promise<Answer> {
  const { repo, git } = await openTrustedRepo(context, input.repo);
  const limits: string[] = [];
  const oid = await resolveCommit(git, typeof input.rev === "string" ? input.rev : "HEAD");
  const commit = await readCommit(git, oid);
  const base = await baseOf(git, commit, limits);
  const source = {
    comparison: { kind: "commit" as const, from: base, to: oid },
    command: "diff-tree" as const,
    revisions: [base, oid],
    untracked: false
  };
  const data = await readDiff(git, repo, source, readRequest(input), limits);
  // Hunk pages repeat neither the message nor its length.
  return {
    repo: { root: repo.root, commonDir: repo.commonDir },
    data: input.path === undefined ? { ...data, commit } : data,
    limits
  };
}

function text(value: unknown): string[] {
  const data = value as DiffData & { commit?: ShownCommit };
  const { commit } = data;
  const header =
    commit === undefined
      ? []
      : [
          `commit: ${commit.oid}`,
          `parents: ${commit.parents.join(" ") || "none"}`,
          `author: ${printable(commit.author)}, ${new Date(commit.time * 1000).toISOString()}`,
          `subject: ${printable(commit.subject)}`,
          ...(commit.body === ""
            ? []
            : commit.body.split("\n").map((line) => `  ${printable(line)}`))
        ];
  return [...header, ...diffText(data)];
}

export const showCommand: Command = {
  name: "show",
  summary: "A commit, its changed files with line counts, then one file's hunks",
  input: {
    ...requestFields,
    rev: { type: "string", description: "The commit to show (default: HEAD)" }
  },
  positional: "rev",
  mcp: true,
  validate: checkRequest,
  run: show,
  text
};
