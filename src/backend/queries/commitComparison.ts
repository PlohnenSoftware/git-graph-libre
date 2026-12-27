// SPDX-License-Identifier: AGPL-3.0-or-later

import type { SimpleGit } from "simple-git";

import type { DateType, QueryResult } from "@/backend/types";
import { type GitCommandRecorder, runGitRaw } from "@/backend/utils/gitRunner";
import { toGitQueryError } from "@/backend/utils/queryError";

import { fetchCommitInfo } from "./commitInfo";
import { parseDiffFileChanges, splitNulTerminatedFields } from "./diffFileChanges";

type CommitComparisonInput = {
  commitHash: string;
  baseRef: string;
  compareRef: string;
  dateType: DateType;
  useMailmap?: boolean;
  repo?: string | null;
  recordGitCommand?: GitCommandRecorder;
};

function requireRef(value: string, label: string) {
  if (value.trim() === "") throw new Error(`${label} is required.`);
}

// "*" names the working tree: `git diff <commit>` with no second revision
// compares that commit against the files on disk (untracked files stay
// unlisted, as Git reports them). A swapped comparison puts the working
// tree on the left instead, which is the same diff reversed with `-R`.
function comparisonRevisions(input: CommitComparisonInput): string[] {
  if (input.baseRef === "*") return ["-R", input.compareRef];
  if (input.compareRef === "*") return [input.baseRef];
  return [input.baseRef, input.compareRef];
}

async function fetchComparisonDiff(
  git: SimpleGit,
  arg: "--name-status" | "--numstat",
  input: CommitComparisonInput,
  repo: string | null,
  record?: GitCommandRecorder
): Promise<string[]> {
  const revisions = comparisonRevisions(input);
  const args = ["diff", arg, "-z", "--find-renames", "--diff-filter=AMDRT", ...revisions];
  const stdout = await runGitRaw(git, {
    label: arg === "--name-status" ? "commitComparison.nameStatus" : "commitComparison.numStat",
    args,
    repo,
    record
  });
  return splitNulTerminatedFields(stdout);
}

export async function commitComparison(
  git: SimpleGit,
  input: CommitComparisonInput
): Promise<QueryResult<"commitComparison">> {
  try {
    requireRef(input.commitHash, "Commit hash");
    requireRef(input.baseRef, "Base ref");
    requireRef(input.compareRef, "Compare ref");

    const repo = input.repo ?? null;
    const record = input.recordGitCommand;
    const [details, nameStatusLines, numStatLines] = await Promise.all([
      fetchCommitInfo(git, input.commitHash, repo, record, input.useMailmap),
      fetchComparisonDiff(git, "--name-status", input, repo, record),
      fetchComparisonDiff(git, "--numstat", input, repo, record)
    ]);

    details.fileChanges = parseDiffFileChanges(nameStatusLines, numStatLines);
    return { commitDetails: details, error: null };
  } catch (error: unknown) {
    return {
      commitDetails: null,
      error: toGitQueryError(error, "Unable to load commit comparison")
    };
  }
}
