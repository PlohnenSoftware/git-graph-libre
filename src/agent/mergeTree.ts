// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * Trial merges with `git merge-tree --write-tree` that leave the repository as
 * it is: the objects Git writes go into a temporary folder, which reads the
 * real ones as an alternate and is deleted afterwards.
 */

import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";

import { parseMergeTreeOutput } from "@/backend/queries/rebasePrediction";
import { GitCommandError, runGitWithTimeout } from "@/backend/utils/gitRunner";

import { AgentError } from "./envelope";
import {
  type AgentGit,
  describeFailure,
  GIT_TIMEOUT_MS,
  hardenedArgs,
  hardenedEnvironment
} from "./git";

export type ConflictedPath = {
  path: string;
  /** Git's short conflict types, such as `contents` or `rename/delete`. */
  kinds: string[];
};

export type TrialMerge = {
  /** The merged tree; with conflicts it holds the markers. */
  tree: string;
  conflicted: boolean;
  files: ConflictedPath[];
};

/** Merges `theirs` into `ours`; without `base`, Git finds the merge base. */
export type MergeTrial = (ours: string, theirs: string, base?: string) => Promise<TrialMerge>;

// Git leaves the space out of `CONFLICT(directory rename unclear split)`.
const CONFLICT_TYPE = /^CONFLICT ?\((.+)\)$/;

/**
 * The messages after the file list are records of a path count, the paths, a
 * short type and a text. Only the types of conflicts are kept, never the text.
 */
export function conflictedPaths(stdout: string, files: readonly string[]): ConflictedPath[] {
  const found = new Map<string, Set<string>>(files.map((file) => [file, new Set<string>()]));
  const tokens = stdout.split("\0");
  let at = tokens.indexOf("", 1) + 1;
  while (at > 0 && at < tokens.length) {
    const count = Number(tokens[at]);
    if (!Number.isInteger(count) || count < 1) break;
    const paths = tokens.slice(at + 1, at + 1 + count);
    const kind = CONFLICT_TYPE.exec(tokens[at + 1 + count] ?? "")?.[1];
    at += count + 3;
    if (kind === undefined) continue;
    const listed = paths.filter((file) => found.has(file));
    // A conflict that names no file of the list is still a conflict.
    for (const file of listed.length > 0 ? listed : paths.slice(0, 1)) {
      const kinds = found.get(file) ?? new Set<string>();
      found.set(file, kinds.add(kind));
    }
  }
  return [...found].map(([file, kinds]) => ({ path: file, kinds: [...kinds] }));
}

/** Git exits 1 for a merge with conflicts, which is an answer. */
function conflictOutput(error: unknown): string {
  if (error instanceof GitCommandError && error.record.error?.exitCode === 1) {
    const { stdout } = error.cause as { stdout?: unknown };
    if (typeof stdout === "string") return stdout;
  }
  throw new AgentError("failed", describeFailure(error));
}

/** An entry of `GIT_ALTERNATE_OBJECT_DIRECTORIES`, quoted so no character splits it. */
function quoted(folder: string): string {
  return `"${folder.replaceAll("\\", "\\\\").replaceAll('"', '\\"')}"`;
}

/**
 * Runs `use` with a merge that writes its objects to a temporary folder only,
 * and a Git that reads them there, to compare a merged tree while it exists.
 * `merge.renormalize` is off, since it would run the repository's filters.
 * With `attributesOfOurs`, `.gitattributes` are read from the side merged into,
 * not from what happens to be checked out; `merge-tree` can do that since Git
 * 2.43 (before, it lacks the option or crashes with it).
 */
export async function withScratchObjects<T>(
  binary: string,
  repoRoot: string,
  objects: string,
  attributesOfOurs: boolean,
  use: (merge: MergeTrial, git: AgentGit) => Promise<T>
): Promise<T> {
  const scratch = fs.mkdtempSync(path.join(os.tmpdir(), "ggl-merge-"));
  const extraEnv = {
    ...hardenedEnvironment(),
    GIT_OBJECT_DIRECTORY: scratch,
    GIT_ALTERNATE_OBJECT_DIRECTORIES: quoted(objects)
  };
  const merge: MergeTrial = async (ours, theirs, base) => {
    const args = hardenedArgs([
      ...(attributesOfOurs ? [`--attr-source=${ours}`] : []),
      "-c",
      "merge.renormalize=false",
      "merge-tree",
      "--write-tree",
      "-z",
      "--name-only",
      ...(base === undefined ? [] : [`--merge-base=${base}`]),
      "--end-of-options",
      ours,
      theirs
    ]);
    let stdout: string;
    let exitCode = 0;
    try {
      stdout = await runGitWithTimeout({
        label: "agent.merge-tree",
        args,
        repo: repoRoot,
        binary,
        timeoutMs: GIT_TIMEOUT_MS,
        extraEnv
      });
    } catch (error: unknown) {
      stdout = conflictOutput(error);
      exitCode = 1;
    }
    const parsed = parseMergeTreeOutput(stdout, exitCode);
    if (parsed === null) throw new AgentError("failed", "Unexpected git merge-tree output.");
    const conflicted = exitCode === 1;
    return {
      tree: parsed.treeOid,
      conflicted,
      files: conflicted ? conflictedPaths(stdout, parsed.conflictFiles) : []
    };
  };
  const scratchGit: AgentGit = (args) =>
    runGitWithTimeout({
      label: `agent.${args[0] ?? "git"}`,
      args: hardenedArgs(args),
      repo: repoRoot,
      binary,
      timeoutMs: GIT_TIMEOUT_MS,
      extraEnv
    });
  try {
    return await use(merge, scratchGit);
  } finally {
    // Windows can hold a file for a moment after Git has ended.
    fs.rmSync(scratch, { recursive: true, force: true, maxRetries: 5 });
  }
}
