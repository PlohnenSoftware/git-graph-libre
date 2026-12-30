// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * `git svn` keeps its branches under `refs/remotes/` and configures no Git
 * remote, so they are other refs, which the graph hides by default. This finds
 * such a repository and offers, once, to show them.
 */

import { readFile } from "node:fs/promises";

import type { SimpleGit } from "simple-git";

import { resolveLocalGitConfigPath } from "@/backend/utils/gitConfigPaths";
import { type GitCommandRecorder, runGitRaw } from "@/backend/utils/gitRunner";

const SVN_SECTION = /^[ \t]*\[svn-remote[\s."]/im;
const SVN_URL_KEYS = String.raw`^svn-remote\..*\.url$`;

export type SubversionCheckDeps = {
  /** A Git instance rooted at the repository being checked. */
  createGit: (repo: string) => SimpleGit;
  record?: GitCommandRecorder;
  /** Whether the graph of `repo` already draws the commits of other refs. */
  areOtherRefsShown: (repo: string) => boolean;
  wasNoticeShown: (repo: string) => boolean;
  markNoticeShown: (repo: string) => void;
  /** Shows the recommendation; true when the user chose to show other refs. */
  askToShowOtherRefs: () => Promise<boolean>;
  showOtherRefs: (repo: string) => Promise<void>;
  /** Tells the page whether `repo` tracks Subversion, for the delete warning. */
  reportTrace: (repo: string, tracked: boolean) => Promise<void>;
};

/**
 * Whether the repository's own config has an `svn-remote.<name>.url`. The
 * config file is read first, so that the usual repository costs no process.
 * `git-svn-id:` lines in messages are no trace: a clone of a converted
 * repository has them and an ordinary remote.
 */
export async function tracksSubversion(
  repo: string,
  git: SimpleGit,
  record?: GitCommandRecorder
): Promise<boolean> {
  const configPath = resolveLocalGitConfigPath(repo);
  if (configPath === null) return false;
  try {
    if (!SVN_SECTION.test(await readFile(configPath, "utf8"))) return false;
    const args = ["config", "--local", "--get-regexp", SVN_URL_KEYS];
    const found = await runGitRaw(git, { repo, record, label: "subversion.config", args });
    return found.trim() !== "";
  } catch {
    return false;
  }
}

/** Whether some ref under `refs/remotes/` belongs to no configured remote. */
export async function hasHiddenRemoteRefs(
  repo: string,
  git: SimpleGit,
  record?: GitCommandRecorder
): Promise<boolean> {
  const read = (label: string, args: string[]) =>
    runGitRaw(git, { repo, record, label, args }).then((output) =>
      output.split("\n").filter((line) => line.trim() !== "")
    );
  const [remotes, refs] = await Promise.all([
    read("subversion.remotes", ["remote"]),
    read("subversion.refs", ["for-each-ref", "--format=%(refname)", "refs/remotes/"])
  ]);
  const owned = remotes.map((remote) => `refs/remotes/${remote.trim()}/`);
  return refs.some((ref) => !owned.some((prefix) => ref.startsWith(prefix)));
}

/** The check to run after a repository is loaded. */
export function createSubversionCheck(deps: SubversionCheckDeps): (repo: string) => Promise<void> {
  const reported = new Set<string>();
  return async (repo) => {
    const git = deps.createGit(repo);
    const tracked = await tracksSubversion(repo, git, deps.record);
    if (tracked || reported.has(repo)) await deps.reportTrace(repo, tracked);
    if (!tracked) {
      reported.delete(repo);
      return;
    }
    reported.add(repo);

    const settled = () => deps.wasNoticeShown(repo) || deps.areOtherRefsShown(repo);
    if (settled() || !(await hasHiddenRemoteRefs(repo, git, deps.record))) return;
    // Another load may have asked while the refs were read.
    if (settled()) return;
    // Marked before asking: a notification can vanish without ever answering.
    deps.markNoticeShown(repo);
    if (await deps.askToShowOtherRefs()) await deps.showOtherRefs(repo);
  };
}
