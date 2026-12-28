// SPDX-License-Identifier: AGPL-3.0-or-later

/** What a commit or branch would still add to a target. */

import { type Answer, printable } from "../envelope";
import { describeFailure } from "../git";
import type { ConflictedPath } from "../mergeTree";
import {
  type ChangedPath,
  checkRevisions,
  type History,
  mergeBaseOf,
  openQuestion,
  type Question,
  type ReadVersion,
  readGitVersion,
  readHistory,
  type Side,
  sideText,
  TARGET_INPUT,
  type Trial,
  tryContent,
  whyUnknown
} from "../targetCheck";
import type { Command, CommandContext, CommandInput } from "./types";

export const CONTRIBUTION_COMMIT_LIMIT = 50;
export const CONTRIBUTION_FILE_LIMIT = 200;

export type OwnCommit = {
  oid: string;
  subject: string;
  merge: boolean;
  /** Whether the target has a commit with an equal patch; null if not compared. */
  copied: boolean | null;
  /** True for a commit that changes no file; null if not known. */
  empty: boolean | null;
};

export type ContributionData = {
  revision: Side;
  target: Side;
  /** What merging the revision would do to the target's files. */
  adds: "yes" | "nothing" | "conflict" | "unknown" | "unavailable";
  reason: string;
  commits: { ahead: number; behind: number } | null;
  mergeBase: string | null;
  /** The commits the target's history lacks, newest first; null if not listed. */
  own: OwnCommit[] | null;
  /** The files a merge would change or conflict in; null if not worked out. */
  files: (ChangedPath | ConflictedPath)[] | null;
  totals: { files: number; additions: number; deletions: number } | null;
};

type Net = Pick<ContributionData, "adds" | "reason" | "files" | "totals">;

const none = { files: 0, additions: 0, deletions: 0 };

function netOf(trial: Trial): Net {
  switch (trial.status) {
    case "nothing":
      return {
        adds: "nothing",
        reason: "merging it would leave the target's files as they are",
        files: [],
        totals: none
      };
    case "adds": {
      const changes = trial.changes ?? [];
      const sum = (key: "additions" | "deletions") =>
        changes.reduce((total, change) => total + (change[key] ?? 0), 0);
      return {
        adds: "yes",
        reason: "merging it would change these files",
        files: changes,
        totals: { files: changes.length, additions: sum("additions"), deletions: sum("deletions") }
      };
    }
    case "conflict":
      return {
        adds: "conflict",
        reason:
          "merging it conflicts; only the conflicted files are listed, not the rest of its change",
        files: trial.conflicts,
        totals: null
      };
    default:
      return {
        adds: trial.status,
        reason: trial.reason ?? "the content could not be compared",
        files: null,
        totals: null
      };
  }
}

async function net(question: Question, history: History): Promise<Net> {
  const why = whyUnknown(question, history);
  if (why !== null) return { adds: "unknown", reason: why, files: null, totals: null };
  if (history.ancestor) {
    return {
      adds: "nothing",
      reason: "the target's history already holds it",
      files: [],
      totals: none
    };
  }
  return netOf(await tryContent(question, history));
}

async function ownCommits(question: Question, history: History): Promise<OwnCommit[] | null> {
  const { git, target, revision, limits } = question;
  try {
    const output = await git([
      "log",
      "-z",
      `--max-count=${CONTRIBUTION_COMMIT_LIMIT}`,
      "--encoding=UTF-8",
      "--format=%H%x00%P%x00%s",
      "--end-of-options",
      `${target.oid}..${revision.oid}`
    ]);
    const fields = output.split("\0");
    const own: OwnCommit[] = [];
    for (let i = 0; i + 2 < fields.length; i += 3) {
      const oid = fields[i];
      const merge = fields[i + 1].split(" ").length > 1;
      own.push({
        oid,
        subject: fields[i + 2],
        merge,
        copied: merge || history.copied === null ? null : history.copied.has(oid),
        empty: merge || history.changing === null ? null : !history.changing.has(oid)
      });
    }
    const total = history.counts?.ahead;
    if (total !== undefined && total > own.length) {
      limits.push(`commits: ${own.length} of ${total} shown`);
    }
    return own;
  } catch (error: unknown) {
    limits.push(`commits: not listed: ${describeFailure(error)}`);
    return null;
  }
}

async function contribution(
  readVersion: ReadVersion,
  context: CommandContext,
  input: CommandInput
): Promise<Answer> {
  const question = await openQuestion(readVersion, context, input);
  const { repo, revision, target, limits } = question;
  const history = await readHistory(question);
  const found = await net(question, history);
  const own = history.ancestor ? [] : await ownCommits(question, history);
  if (found.adds === "nothing" && (history.counts?.ahead ?? 0) > 0) {
    limits.push(
      "nothing is about files: the commits the target lacks go when their branch is deleted"
    );
  }
  if (history.ancestor) {
    limits.push(
      "the target's history holds it, so its files were not compared: a merge can have dropped the change (merge -s ours) or a later commit reverted it"
    );
  }
  if (found.files !== null && found.files.length > CONTRIBUTION_FILE_LIMIT) {
    limits.push(`files: ${CONTRIBUTION_FILE_LIMIT} of ${found.files.length} shown`);
  }
  const data: ContributionData = {
    revision,
    target,
    ...found,
    files: found.files?.slice(0, CONTRIBUTION_FILE_LIMIT) ?? null,
    commits: history.counts,
    mergeBase: mergeBaseOf(question, history),
    own
  };
  return { repo: { root: repo.root, commonDir: repo.commonDir }, data, limits };
}

function fileLine(file: ChangedPath | ConflictedPath): string {
  if ("kinds" in file) return `  ${printable(file.path)}: ${file.kinds.join(", ")}`;
  const counts = file.additions === null ? "" : ` +${file.additions} -${file.deletions}`;
  return `  ${file.status} ${printable(file.path)}${counts}`;
}

function commitLine(commit: OwnCommit): string {
  const notes = [
    commit.merge ? "merge" : null,
    commit.empty === true ? "changes no files" : null,
    commit.copied === true ? "likely copied" : null
  ].filter((note) => note !== null);
  const listed = notes.length === 0 ? "" : ` (${notes.join(", ")})`;
  return `  ${commit.oid} ${printable(commit.subject)}${listed}`;
}

function text(value: unknown): string[] {
  const data = value as ContributionData;
  const { totals, commits } = data;
  return [
    `what ${sideText(data.revision)} would add to ${sideText(data.target)}`,
    `${data.adds}: ${printable(data.reason)}`,
    ...(totals === null
      ? []
      : [`files: ${totals.files}, +${totals.additions} -${totals.deletions}`]),
    ...(data.files === null ? ["files: not worked out"] : data.files.map(fileLine)),
    `merge base: ${data.mergeBase ?? "none found"}`,
    commits === null
      ? "commits: not counted"
      : `commits: ${commits.ahead} not in the target, ${commits.behind} only in the target`,
    ...(data.own === null ? ["commits: not listed"] : data.own.map(commitLine))
  ];
}

export function createContributionCommand(readVersion: ReadVersion = readGitVersion): Command {
  return {
    name: "contribution",
    summary: "What a commit or branch would still add to a target",
    input: TARGET_INPUT,
    positional: "revision",
    mcp: true,
    validate(input) {
      checkRevisions("contribution", input);
    },
    run: (context, input) => contribution(readVersion, context, input),
    text
  };
}

export const contributionCommand = createContributionCommand();
