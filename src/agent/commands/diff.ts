// SPDX-License-Identifier: AGPL-3.0-or-later

import {
  checkRequest,
  type DiffData,
  type DiffSource,
  diffText,
  emptyTree,
  openTrustedRepo,
  readDiff,
  readRequest,
  requestFields,
  resolveCommit
} from "../diffSummary";
import type { Answer } from "../envelope";
import { AgentError } from "../envelope";
import type { AgentGit } from "../git";
import type { Command, CommandContext, CommandInput } from "./types";

async function source(git: AgentGit, input: CommandInput): Promise<DiffSource> {
  if (typeof input.from === "string" && typeof input.to === "string") {
    const [from, to] = await Promise.all([
      resolveCommit(git, input.from),
      resolveCommit(git, input.to)
    ]);
    return {
      comparison: { kind: "revisions", from, to },
      command: "diff-tree",
      revisions: [from, to],
      untracked: false
    };
  }
  if (input.staged === true) {
    // Before the first commit everything staged is new.
    const head = await resolveCommit(git, "HEAD").catch(() => emptyTree(git));
    return {
      comparison: { kind: "staged", from: null, to: null },
      command: "diff-index",
      revisions: ["--cached", head],
      untracked: false
    };
  }
  return {
    comparison: { kind: "work tree", from: null, to: null },
    command: "diff-files",
    revisions: [],
    untracked: true
  };
}

async function diff(context: CommandContext, input: CommandInput): Promise<Answer> {
  const { repo, git } = await openTrustedRepo(context, input.repo);
  if (repo.bare && input.from === undefined) {
    throw new AgentError("bad_input", "A bare repository has no work tree; give from and to.");
  }
  const limits: string[] = [];
  const data = await readDiff(git, repo, await source(git, input), readRequest(input), limits);
  return { repo: { root: repo.root, commonDir: repo.commonDir }, data, limits };
}

export const diffCommand: Command = {
  name: "diff",
  summary:
    "Changed files with line counts (work tree, staged or two revisions), then one file's hunks",
  input: {
    ...requestFields,
    staged: { type: "boolean", description: "What is staged, instead of the work tree" },
    from: { type: "string", description: "The older revision; needs to" },
    to: { type: "string", description: "The newer revision; needs from" }
  },
  mcp: true,
  validate(input) {
    checkRequest(input);
    if ((input.from === undefined) !== (input.to === undefined)) {
      throw new AgentError("bad_input", "Give both from and to, or neither.");
    }
    if (input.staged === true && input.from !== undefined) {
      throw new AgentError("bad_input", "staged cannot be used with from and to.");
    }
  },
  run: diff,
  text: (data) => diffText(data as DiffData)
};
