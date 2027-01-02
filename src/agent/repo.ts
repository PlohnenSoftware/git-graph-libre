// SPDX-License-Identifier: AGPL-3.0-or-later

import * as fs from "node:fs/promises";
import * as path from "node:path";

import { canonicalizePath } from "@/backend/utils/git";

import { AgentError } from "./envelope";
import { createAgentGit, describeFailure } from "./git";

export type AgentRepo = {
  /** The work tree's top level, or the Git folder of a bare repository. */
  root: string;
  gitDir: string;
  /** What trust is keyed by: shared by all worktrees of one repository. */
  commonDir: string;
  bare: boolean;
};

// Asynchronous: on a share that does not answer, a synchronous call would stop
// the whole extension host, which reads worktrees through this.
async function isFolder(candidate: string): Promise<boolean> {
  try {
    return (await fs.stat(candidate)).isDirectory();
  } catch {
    return false;
  }
}

/**
 * A linked worktree's Git folder lies in `<common>/worktrees/`. Anything else
 * that names another repository's common folder would borrow its trust.
 */
function belongsTo(gitDir: string, commonDir: string): boolean {
  return gitDir === commonDir || path.posix.dirname(gitDir) === `${commonDir}/worktrees`;
}

function lines(output: string): string[] {
  return output.split("\n").map((line) => line.replace(/\r$/, ""));
}

/** Finds the one repository a request is about. Runs `rev-parse` and nothing else. */
export async function resolveRepo(start: string, gitBinary: string): Promise<AgentRepo> {
  const folder = path.resolve(start);
  if (!(await isFolder(folder))) throw new AgentError("bad_input", `Not a folder: ${folder}`);
  const git = createAgentGit(gitBinary, folder);
  let answers: string[];
  try {
    answers = lines(
      await git([
        "rev-parse",
        "--path-format=absolute",
        "--git-dir",
        "--git-common-dir",
        "--is-bare-repository",
        "--is-inside-work-tree"
      ])
    );
  } catch (error: unknown) {
    const reason = describeFailure(error);
    // `LC_ALL=C` keeps this message in English.
    const code = reason.includes("not a git repository") ? "bad_input" : "failed";
    // The cause says what failed, for example that Git timed out.
    throw Object.assign(new AgentError(code, reason), { cause: error });
  }
  const [rawGitDir = "", rawCommonDir = "", bareAnswer, insideAnswer] = answers;
  const bare = bareAnswer === "true";
  if (!bare && insideAnswer !== "true") {
    throw new AgentError("bad_input", "This folder is inside a Git folder; name the work tree.");
  }
  const gitDir = await canonicalizePath(rawGitDir);
  const commonDir = await canonicalizePath(rawCommonDir);
  if (!belongsTo(gitDir, commonDir)) {
    throw new AgentError("failed", "The Git folder names a common folder it does not belong to.");
  }
  const top = bare ? gitDir : lines(await git(["rev-parse", "--show-toplevel"]))[0];
  return { root: await canonicalizePath(top), gitDir, commonDir, bare };
}
