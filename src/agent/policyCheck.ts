// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * What speaks against one Git step: the policy and the facts of the repository.
 * {@link checkStep} is what `ggl check` answers with, and what anything that
 * carries out a step for an agent asks before it does. It reads only, contacts
 * no remote, and whatever it can't find out is never counted as harmless.
 */

import * as fs from "node:fs";
import * as path from "node:path";

import {
  type Head,
  isShallow,
  lastFetch,
  readHead,
  readOperation,
  type Operation as StoppedOperation
} from "./commands/briefSections";
import { resolveCommit } from "./diffSummary";
import { AgentError } from "./envelope";
import { type AgentGit, createAgentGit, describeFailure, readOptional } from "./git";
import {
  type Accepted,
  matchesBranch,
  type Operation,
  POLICY_FILE,
  type PolicyFile,
  type PolicyRules,
  readAccepted,
  readPolicyFile
} from "./policy";
import type { AgentRepo } from "./repo";
import { refuseAmbiguous } from "./targetCheck";
import { configDir } from "./trust";
import {
  filesInTheWay,
  readWorkTree,
  stagedInTheWay,
  TARGET_FILE_LIMIT,
  type WorkTree
} from "./workTree";

/** Files named in one reason; `more` counts the others. */
export const NAMED_FILES = 20;
/** Characters of names in one reason: an answer that is too large loses whole reasons. */
const NAMED_CHARS = 2000;

export const RESET_MODES = ["soft", "mixed", "hard", "merge", "keep"] as const;
export type ResetMode = (typeof RESET_MODES)[number];

export type Step =
  | { operation: "commit"; amend?: boolean }
  | {
      operation: "push";
      /** The local branch that is pushed (default: the current one). */
      branch?: string;
      remote?: string;
      /** The branch on the remote (default: what Git's configuration says). */
      to?: string;
      force?: "plain" | "lease";
      delete?: boolean;
    }
  | { operation: "reset"; target?: string; mode?: ResetMode }
  | { operation: "rebase"; target?: string; onto?: string; branch?: string };

export type Reason = {
  /** `forbidden` comes from the policy, `caution` is a fact, `unknown` is open. */
  level: "forbidden" | "caution" | "unknown";
  /** `policy.<key>` or `fact.<name>`. */
  rule: string;
  message: string;
  /** Which rules a policy reason comes from. */
  source?: "accepted" | "not accepted";
  files?: string[];
  more?: number;
};

export type PolicyState = {
  /** How the work tree's file stands to what was accepted. */
  file: "none" | "accepted" | "differs" | "removed" | "not accepted" | "refused" | "not read";
  acceptedAt: string | null;
  accepted: PolicyRules | null;
  /** The rules of a file that nobody accepted as it is; they apply too. */
  inFile: PolicyRules | null;
};

export type Verdict = "refused" | "reasons found" | "not known" | "no reason found";

export type StepCheck = {
  operation: Operation;
  verdict: Verdict;
  /** False when the policy forbids the step, or could not be read or judged. */
  policyAllows: boolean;
  /** The branch names the protected patterns were held against; null if not known. */
  branches: string[] | null;
  reasons: Reason[];
  policy: PolicyState;
  limits: string[];
};

/** What the rules judge. */
type Facts = {
  operation: Operation;
  branches: string[] | null;
  amend: boolean;
  delete: boolean;
  /** `configured` when Git's configuration decides what is pushed and how. */
  force: "plain" | "lease" | "configured" | null;
  hardReset: boolean;
  /** Whether a reset or rebase keeps every commit of the branch; null if not known. */
  keeps: boolean | null;
  /** Whether there are uncommitted changes that count for this step. */
  dirty: boolean | null;
};

type Session = {
  repo: AgentRepo;
  git: AgentGit;
  /** Git that reads the real objects, not what a replace ref puts in their place. */
  real: AgentGit;
  shallow: boolean;
  grafts: boolean;
  /** Replace refs: what Git decides by can differ from the real history. */
  replaced: boolean;
  head: Head;
  stopped: StoppedOperation | null;
  reasons: Reason[];
  limits: string[];
};

function caution(session: Session, name: string, message: string, files?: string[]): void {
  session.reasons.push({ level: "caution", rule: `fact.${name}`, message, ...named(files) });
}

function open(session: Session, name: string, message: string): void {
  session.reasons.push({ level: "unknown", rule: `fact.${name}`, message });
}

function named(files: string[] | undefined): Pick<Reason, "files" | "more"> {
  if (files === undefined) return {};
  let room = NAMED_CHARS;
  const shown = files.slice(0, NAMED_FILES).filter((file) => {
    room -= file.length;
    return room >= 0;
  });
  const more = files.length - shown.length;
  return { files: shown, ...(more > 0 ? { more } : {}) };
}

const commits = (count: number) => (count === 1 ? "1 commit" : `${count} commits`);

// ---- Git --------------------------------------------------------------------

async function configValue(session: Session, key: string, type?: "bool"): Promise<string | null> {
  const typed = type === undefined ? [] : [`--type=${type}`];
  const value = await readOptional(session.git, ["config", ...typed, "--get", key]);
  return value === null ? null : value.trim();
}

async function isOn(session: Session, key: string): Promise<boolean> {
  return (await configValue(session, key, "bool")) === "true";
}

/** The commit of a ref, or null if there is none. */
async function refOid(git: AgentGit, ref: string): Promise<string | null> {
  const found = await readOptional(
    git,
    ["rev-parse", "--verify", "-q", "--end-of-options", `${ref}^{commit}`],
    [1, 128]
  );
  return found?.trim() ?? null;
}

/** Whether the history of `within` holds `commit`; null when that can't be told. */
async function holds(session: Session, commit: string, within: string): Promise<boolean | null> {
  if (session.grafts) return null;
  try {
    const found = await readOptional(session.real, ["merge-base", "--is-ancestor", commit, within]);
    if (found !== null) return true;
  } catch (error: unknown) {
    session.limits.push(`history: ${describeFailure(error)}`);
    return null;
  }
  // With history cut off, "no" can be wrong.
  return session.shallow ? null : false;
}

async function count(session: Session, ...args: string[]): Promise<number> {
  return Number(await session.real(["rev-list", "--count", ...args]));
}

async function isBranchName(git: AgentGit, name: string): Promise<boolean> {
  return (await readOptional(git, ["check-ref-format", `refs/heads/${name}`])) !== null;
}

const shortName = (name: string) => name.replace(/^(refs\/)?heads\//, "");

/** `+name` in a push forces it, whatever the options say, so it is not taken as a name. */
function refuseForceSign(given: string): void {
  if (given.startsWith("+")) {
    throw new AgentError("bad_input", `Not a branch name: ${given} (a forced push is --force)`);
  }
}

/** A local branch the caller named. */
async function localBranch(session: Session, given: string): Promise<string> {
  refuseForceSign(given);
  const current = currentBranch(session);
  if (given === "HEAD" && current !== null) return current;
  const name = shortName(given);
  const exists =
    (await isBranchName(session.git, name)) &&
    (await refOid(session.git, `refs/heads/${name}`)) !== null;
  if (!exists) throw new AgentError("bad_input", `Not a local branch: ${given}`);
  return name;
}

/**
 * The branch a step here would move: with HEAD detached by a stopped rebase, the
 * one being rebased. Someone can check out another branch in the middle of one.
 */
function currentBranch({ head, stopped }: Session): string | null {
  if (head.branch !== null) return head.branch;
  return (stopped?.kind === "rebase" ? stopped.branch : null) ?? null;
}

/** A branch, and the branch it stands for if it is a symbolic ref. */
async function namesOf(session: Session, branch: string): Promise<string[]> {
  const ref = branch.startsWith("refs/") ? branch : `refs/heads/${branch}`;
  const target = await readOptional(session.git, ["symbolic-ref", "-q", ref], [1, 128]);
  const names = [branch, ...(target === null ? [] : [target.trim()])];
  return [...new Set(names.map((name) => shortName(name).replace(/^refs\/remotes\//, "")))];
}

// ---- Work tree --------------------------------------------------------------

async function workTree(session: Session): Promise<WorkTree | null> {
  if (session.repo.bare) return null;
  try {
    const tree = await readWorkTree(session.git, session.repo.root);
    for (const what of tree.unknown) open(session, "work-tree", what);
    return tree;
  } catch (error: unknown) {
    open(session, "work-tree", `the work tree could not be read: ${describeFailure(error)}`);
    return null;
  }
}

const pathsOf = (...lists: { path: string }[][]) => lists.flat().map((file) => file.path);

/** Changes to tracked files that `git status` shows. */
function shownChanges(tree: WorkTree): string[] {
  return [...new Set([...pathsOf(tree.staged, tree.unstaged), ...tree.conflicted])];
}

/** Marked files that differ: Git takes them for unchanged when it writes files. */
function hiddenCaution(session: Session, tree: WorkTree): void {
  if (tree.hidden.length === 0) return;
  caution(
    session,
    "hidden-changes",
    "marked assume-unchanged or skip-worktree, and different on disk: Git can refuse, or overwrite them",
    tree.hidden
  );
}

const IN_THE_WAY =
  "files that Git does not track are in the way: ignored ones would be overwritten, for others Git refuses";

/** Untracked and ignored files where one of `targets` has a file or needs a folder. */
async function inTheWay(
  session: Session,
  tree: WorkTree,
  targets: readonly string[],
  what: string = IN_THE_WAY,
  restored: readonly string[] = []
): Promise<void> {
  const { git, repo } = session;
  const found = new Set<string>();
  const unknown = (why: string) =>
    open(session, "untracked", `whether untracked files are in the way is not known: ${why}`);
  for (const target of targets) {
    try {
      const files = await filesInTheWay(git, repo.root, tree.tracked, target, restored);
      if (files === null) unknown(`the target adds more than ${TARGET_FILE_LIMIT} files`);
      for (const file of files ?? []) found.add(file);
    } catch (error: unknown) {
      unknown(describeFailure(error));
    }
  }
  if (found.size > 0) caution(session, "overwrites-untracked", what, [...found]);
}

/** Whether the work tree is clean enough for a rule that asks for that. */
function dirtiness(session: Session, operation: Operation, tree: WorkTree | null): boolean | null {
  if (session.repo.bare) return false;
  if (tree === null) return null;
  const changed =
    tree.unstaged.length + tree.untracked.length + tree.conflicted.length + tree.hidden.length;
  // What is staged is the commit itself.
  if (changed > 0 || (operation !== "commit" && tree.staged.length > 0)) return true;
  return tree.unknown.length > 0 || tree.submodules.length > 0 ? null : false;
}

// ---- The steps --------------------------------------------------------------

function needsTree(session: Session, operation: Operation): void {
  if (session.repo.bare) {
    throw new AgentError("bad_input", `A bare repository has no work tree to ${operation} in.`);
  }
}

function noteStopped(session: Session): void {
  if (session.stopped === null) return;
  const { kind, branch } = session.stopped;
  const where = branch === undefined ? "" : ` of ${branch}`;
  caution(session, "operation-in-progress", `a ${kind}${where} is stopped here`);
}

const NO_FACTS = {
  amend: false,
  delete: false,
  force: null,
  hardReset: false,
  keeps: true
} as const;

function commitCautions(session: Session, tree: WorkTree, amend: boolean): void {
  if (tree.conflicted.length > 0) {
    caution(session, "conflicts", "unresolved conflicts: Git will not commit", tree.conflicted);
  }
  if (tree.stagedDiffers.length > 0) {
    caution(
      session,
      "staged-differs-from-disk",
      "staged lines differ from the file on disk; the commit takes the staged ones",
      tree.stagedDiffers
    );
  }
  const unstaged = tree.unstaged
    .filter((file) => file.status !== "A" && !tree.stagedDiffers.includes(file.path))
    .map((file) => file.path);
  if (unstaged.length > 0) {
    caution(session, "not-staged", "changes on disk that the commit leaves out", unstaged);
  }
  if (tree.intentToAdd.length > 0) {
    caution(
      session,
      "intent-to-add",
      "added with intent only: nothing of these files is staged",
      tree.intentToAdd
    );
  }
  if (tree.hidden.length > 0) {
    caution(
      session,
      "hidden-changes",
      "marked assume-unchanged or skip-worktree, and different on disk: git status does not show them",
      tree.hidden
    );
  }
  const merging = session.stopped !== null;
  if (!amend && !merging && tree.staged.length === 0 && tree.conflicted.length === 0) {
    caution(session, "nothing-staged", "nothing is staged");
  }
}

async function commitFacts(
  session: Session,
  step: Extract<Step, { operation: "commit" }>
): Promise<Facts> {
  needsTree(session, "commit");
  const amend = step.amend === true;
  session.limits.push("judged as git commit of what is staged: -a or paths take files from disk");
  const { oid } = session.head;
  if (amend && oid === null) throw new AgentError("bad_input", "There is no commit to amend.");
  const branch = currentBranch(session);
  if (branch === null) {
    caution(session, "detached-head", "HEAD is detached: the commit will be on no branch");
  }
  noteStopped(session);
  const tree = await workTree(session);
  if (tree !== null) commitCautions(session, tree, amend);
  if (amend && oid !== null) {
    const holder = await session.git([
      "for-each-ref",
      "--count=1",
      "--format=%(refname)",
      `--contains=${oid}`,
      "refs/remotes"
    ]);
    if (holder.trim() !== "") {
      caution(session, "published", `amend rewrites a commit that ${holder.trim()} holds`);
    }
  }
  return {
    ...NO_FACTS,
    operation: "commit",
    branches: branch === null ? [] : await namesOf(session, branch),
    amend,
    keeps: !amend,
    dirty: dirtiness(session, "commit", tree)
  };
}

type Destination = { branch: string } | { unknown: string };

async function pushRemote(session: Session, branch: string | null): Promise<string> {
  const keys = [
    ...(branch === null ? [] : [`branch.${branch}.pushRemote`]),
    "remote.pushDefault",
    ...(branch === null ? [] : [`branch.${branch}.remote`])
  ];
  for (const key of keys) {
    const value = await configValue(session, key);
    if (value !== null && value !== "") return value;
  }
  const remotes = (await session.git(["remote"])).split("\n").filter(Boolean);
  return remotes.length === 1 ? remotes[0] : "origin";
}

/** Where `git push <remote> <branch>` goes, by `push.default`. */
async function configuredDestination(
  session: Session,
  remote: string,
  branch: string | null
): Promise<Destination> {
  const refspecs = await readOptional(session.git, [
    "config",
    "--get-all",
    `remote.${remote}.push`
  ]);
  if (refspecs !== null) return { unknown: `remote.${remote}.push decides what is pushed` };
  if (branch === null) return { unknown: "HEAD is detached; name the branch with --to" };
  const mode = (await configValue(session, "push.default"))?.toLowerCase() ?? "simple";
  const merge = await configValue(session, `branch.${branch}.merge`);
  const upstream = merge === null ? null : shortName(merge);
  if (mode === "upstream" || mode === "tracking") {
    if (upstream !== null) return { branch: upstream };
    return { unknown: "push.default is upstream and the branch has none" };
  }
  if (mode !== "simple" && mode !== "current") {
    return { unknown: `push.default is ${mode}, which does not name one branch` };
  }
  const tracked = await configValue(session, `branch.${branch}.remote`);
  if (mode === "simple" && upstream !== null && upstream !== branch && tracked === remote) {
    caution(
      session,
      "upstream-name",
      `the upstream is ${remote}/${upstream}: Git refuses a plain push when the names differ`
    );
  }
  return { branch };
}

async function givenDestination(session: Session, to: string): Promise<Destination> {
  const branch = shortName(to);
  refuseForceSign(branch);
  // On a remote, `HEAD` stands for its default branch, whatever that is.
  if (branch === "HEAD" || branch === "@") {
    throw new AgentError("bad_input", "Name the branch on the remote, not HEAD.");
  }
  if (to.startsWith("refs/") && !to.startsWith("refs/heads/")) {
    throw new AgentError("bad_input", "check push answers for branches only.");
  }
  if (!(await isBranchName(session.git, branch))) {
    throw new AgentError("bad_input", `Not a branch name: ${to}`);
  }
  return { branch };
}

/** What the push does to the branch as it was at the last fetch, if there is a ref for that. */
async function pushEffect(
  session: Session,
  tracking: string | null,
  source: string,
  force: Facts["force"]
): Promise<void> {
  const before = tracking === null ? null : await refOid(session.git, tracking);
  if (before === null) {
    // An address is not repeated: it can hold a password.
    const missing = tracking === null ? "the remote is given by its address" : `no ${tracking}`;
    if (force === null) {
      session.limits.push(`${missing}: whether the branch exists on the remote is not known`);
    } else {
      open(session, "overwritten", `what the forced push overwrites is not known: ${missing}`);
    }
    return;
  }
  const kept = await holds(session, before, source);
  if (kept === null) {
    open(session, "overwritten", `whether the push keeps the commits of ${tracking} is not known`);
  } else if (!kept && force === null) {
    caution(session, "rejected", `${tracking} has commits this lacks: Git will reject the push`);
  } else if (!kept) {
    const dropped = await count(session, `${source}..${before}`, "--");
    caution(session, "drops-commits", `the push drops ${commits(dropped)} of ${tracking}`);
  }
}

async function pushFacts(
  session: Session,
  step: Extract<Step, { operation: "push" }>
): Promise<Facts> {
  const deleting = step.delete === true;
  session.limits.push("judged as a push of one branch: --all, --tags and --mirror are not covered");
  const branch =
    step.branch === undefined ? currentBranch(session) : await localBranch(session, step.branch);
  // With HEAD detached by a rebase, the branch is still where it was before.
  if (step.branch === undefined && session.stopped?.kind === "rebase") noteStopped(session);
  const remote = step.remote ?? (await pushRemote(session, branch));
  const remotes = (await session.git(["remote"])).split("\n").filter(Boolean);
  if (step.remote !== undefined && step.remote !== "." && !remotes.includes(step.remote)) {
    throw new AgentError("bad_input", `Not a remote of this repository: ${step.remote}`);
  }
  // Git's configuration can hold a URL or a folder in place of a name.
  const byAddress = remote !== "." && !remotes.includes(remote);
  if (deleting && step.to === undefined && step.branch === undefined) {
    throw new AgentError("bad_input", "Name what is deleted with --to.");
  }

  const mirror = await isOn(session, `remote.${remote}.mirror`);
  let destination: Destination;
  if (mirror) destination = { unknown: `${remote} is a mirror: every ref is overwritten` };
  else if (step.to !== undefined) destination = await givenDestination(session, step.to);
  else if (deleting && branch !== null) destination = { branch };
  else destination = await configuredDestination(session, remote, branch);

  let force: Facts["force"] = deleting ? null : (step.force ?? null);
  if (force !== null) {
    const how =
      force === "lease"
        ? "overwrites the remote branch if it is still where it was last fetched"
        : "overwrites the remote branch whatever it holds";
    caution(session, "forced-push", `the forced push ${how}`);
  }
  if ("unknown" in destination) {
    open(session, "destination", `the branch this pushes to is not known: ${destination.unknown}`);
    if (mirror || destination.unknown.startsWith("remote.")) force ??= "configured";
  } else {
    if (deleting) {
      const on = byAddress ? "a remote given by its address" : remote;
      caution(session, "deletes-branch", `deletes ${destination.branch} on ${on}`);
    } else {
      const source =
        branch === null ? session.head.oid : await refOid(session.git, `refs/heads/${branch}`);
      if (source === null) throw new AgentError("bad_input", "There is no commit to push yet.");
      let tracking = `refs/remotes/${remote}/${destination.branch}`;
      if (remote === ".") tracking = `refs/heads/${destination.branch}`;
      await pushEffect(session, byAddress ? null : tracking, source, force);
    }
  }
  let branches: string[] | null = null;
  if (!("unknown" in destination)) {
    // Pushing to `.` moves a local branch, and so the one a symbolic ref stands for.
    const names =
      remote === "." ? await namesOf(session, destination.branch) : [destination.branch];
    // An address can be that of any remote.
    const on = byAddress ? remotes : [remote];
    branches = names.flatMap((name) => [name, ...on.map((of) => `${of}/${name}`)]);
  }
  return {
    ...NO_FACTS,
    operation: "push",
    branches,
    delete: deleting,
    force,
    dirty: dirtiness(session, "push", await workTree(session))
  };
}

async function revision(session: Session, name: string): Promise<string> {
  if (name.startsWith("-"))
    throw new AgentError("bad_input", "A revision can't begin with a dash.");
  await refuseAmbiguous(session.git, name);
  return resolveCommit(session.git, name);
}

/** What each mode does with the conflicts of a stopped operation or a stash. */
const CONFLICTS_IN_RESET: Readonly<Record<ResetMode, string>> = {
  soft: "unresolved conflicts: Git refuses this reset",
  keep: "unresolved conflicts: Git refuses this reset",
  mixed: "unresolved conflicts: the reset forgets which files they are in",
  merge: "unresolved conflicts: the reset ends them and drops what was resolved",
  hard: "unresolved conflicts: the reset ends them and drops what was resolved"
};

/** Names the changes that would be gone from the index and the disk. */
async function changesLost(
  session: Session,
  tree: WorkTree,
  target: string,
  mode: ResetMode
): Promise<void> {
  const lose = (files: string[], what: string) => {
    if (files.length > 0) caution(session, "loses-changes", what, files);
  };
  const staged = pathsOf(tree.staged);
  if (mode === "hard") lose(shownChanges(tree), "uncommitted changes would be lost");
  if (mode === "merge") lose(staged, "staged changes would be lost");
  if (mode !== "keep") return;
  try {
    lose(
      await stagedInTheWay(session.git, staged, target),
      "staged files are in the way of the target's: they would be lost, or Git refuses"
    );
  } catch (error: unknown) {
    open(session, "staged", `whether staged changes stay is not known: ${describeFailure(error)}`);
  }
}

async function resetLosses(
  session: Session,
  tree: WorkTree,
  target: string,
  mode: ResetMode
): Promise<void> {
  if (tree.conflicted.length > 0) {
    caution(session, "conflicts", CONFLICTS_IN_RESET[mode], tree.conflicted);
  }
  if (mode === "soft") return;
  await changesLost(session, tree, target, mode);
  if ((mode === "mixed" || mode === "keep") && tree.stagedDiffers.length > 0) {
    caution(
      session,
      "loses-staged",
      "the staged version differs from the file on disk and would be lost",
      tree.stagedDiffers
    );
  }
  // A mixed reset writes no file; the others write the target's.
  if (mode === "mixed") return;
  hiddenCaution(session, tree);
  if (mode === "hard") {
    const deleted = tree.unstaged.filter((file) => file.status === "D");
    const restored = [...pathsOf(deleted), ...tree.conflicted, ...tree.hidden];
    const what = "files that Git does not track would be overwritten";
    await inTheWay(session, tree, [target], what, restored);
  } else {
    await inTheWay(session, tree, [target]);
    session.limits.push(`whether other local changes stop reset --${mode} is not predicted`);
  }
  if (tree.submodules.length > 0 && (await isOn(session, "submodule.recurse"))) {
    open(session, "submodules", "submodule.recurse is on: changes inside submodules can be lost");
  }
}

async function resetFacts(
  session: Session,
  step: Extract<Step, { operation: "reset" }>
): Promise<Facts> {
  const mode = step.mode ?? "mixed";
  if (session.repo.bare && mode !== "soft") needsTree(session, "reset");
  const { oid } = session.head;
  if (oid === null) throw new AgentError("bad_input", "There is no commit yet.");
  const target = await revision(session, step.target ?? "HEAD");
  const branch = currentBranch(session);
  noteStopped(session);
  const kept = await holds(session, oid, target);
  if (kept === null) {
    open(session, "drops-commits", "whether the reset leaves commits behind is not known");
  } else if (!kept) {
    const dropped = await count(session, `${target}..${oid}`, "--");
    const local = await count(session, `${target}..${oid}`, "--not", "--remotes", "--");
    const published =
      dropped > local
        ? `; ${commits(dropped - local)} of them are on a remote-tracking branch`
        : "";
    const refs = await session.git(["for-each-ref", "--format=%(refname)", `--contains=${oid}`]);
    const others = refs.split("\n").filter((ref) => ref !== "" && ref !== `refs/heads/${branch}`);
    const alone = others.length === 0 ? "; no other ref holds them" : "";
    caution(
      session,
      "drops-commits",
      `the reset leaves ${commits(dropped)} behind${published}${alone}`
    );
  }
  const tree = await workTree(session);
  if (tree !== null) await resetLosses(session, tree, target, mode);
  return {
    ...NO_FACTS,
    operation: "reset",
    branches: branch === null ? [] : await namesOf(session, branch),
    hardReset: mode === "hard",
    keeps: kept,
    dirty: dirtiness(session, "reset", tree)
  };
}

/**
 * With `rebase.updateRefs`, the branches that point into the rebased commits
 * are moved along, so they are rewritten too.
 */
async function movedAlong(session: Session, tip: string, upstream: string): Promise<string[]> {
  if (!(await isOn(session, "rebase.updateRefs"))) return [];
  const refs = await session.git([
    "for-each-ref",
    "--format=%(refname)",
    `--merged=${tip}`,
    `--no-merged=${upstream}`,
    "refs/heads"
  ]);
  return refs.split("\n").filter(Boolean).map(shortName);
}

type RebasePlan = {
  tip: string;
  upstream: string;
  onto: string;
  /** The upstream's ref when nobody named it, as in a plain `git rebase`. */
  implicit: string | null;
};

/**
 * How many commits of the branch a rebase without a named upstream leaves out:
 * those that the upstream's reflog says it once held, and no longer does.
 */
async function forkPointDrops(session: Session, plan: RebasePlan): Promise<number> {
  if (plan.implicit === null) return 0;
  if ((await configValue(session, "rebase.forkPoint", "bool")) === "false") return 0;
  const args = ["merge-base", "--fork-point", plan.implicit, plan.tip];
  const point = (await readOptional(session.git, args))?.trim() ?? "";
  return point === "" ? 0 : count(session, `${plan.upstream}..${point}`, "--");
}

type RebaseEffect = {
  /** Whether the branch keeps its commits: nothing to do, or only a fast-forward. */
  keeps: boolean | null;
  /** Whether Git finds the branch up to date and touches no file. */
  idle: boolean;
};

async function rebaseEffect(session: Session, plan: RebasePlan): Promise<RebaseEffect> {
  const { tip, upstream, onto } = plan;
  const replayed = await count(session, `${upstream}..${tip}`, "--");
  const merges = await count(session, "--merges", `${upstream}..${tip}`, "--");
  const dropped = await forkPointDrops(session, plan);
  const upToDate =
    onto === upstream &&
    merges === 0 &&
    dropped === 0 &&
    (await holds(session, upstream, tip)) === true;
  let kept: boolean | null = upToDate;
  if (!upToDate && replayed === 0) kept = await holds(session, tip, onto);
  // Git decides by the history it shows, which shallow and replaced commits change.
  if ((!kept && session.shallow) || (kept && session.replaced)) kept = null;
  if (kept === null) {
    open(session, "rewrites-commits", "whether the rebase rewrites commits is not known");
  } else if (!kept) {
    const local = await count(session, `${upstream}..${tip}`, "--not", "--remotes", "--");
    const published =
      replayed > local
        ? `; ${commits(replayed - local)} of them are on a remote-tracking branch`
        : "";
    caution(
      session,
      "rewrites-commits",
      replayed === 0
        ? "the rebase moves the branch to a commit that does not hold its history"
        : `the rebase rewrites ${commits(replayed)}${published}`
    );
  }
  if (dropped > 0) {
    caution(
      session,
      "drops-commits",
      `the rebase leaves out ${commits(dropped)} that the upstream once held and no longer does`
    );
  }
  if (kept !== true && merges > 0) {
    caution(session, "merges", `${commits(merges)} merging are not kept without --rebase-merges`);
  }
  return { keeps: kept, idle: upToDate && kept === true };
}

/** What a rebase does to files; `written` are the commits it checks out. */
async function rebaseLosses(session: Session, tree: WorkTree, written: string[]): Promise<void> {
  const changed = shownChanges(tree);
  if (changed.length > 0) {
    const what = "uncommitted changes: Git refuses to rebase, or stashes them";
    caution(session, "uncommitted-changes", what, changed);
  }
  if (written.length === 0) return;
  hiddenCaution(session, tree);
  await inTheWay(session, tree, written);
}

async function rebaseFacts(
  session: Session,
  step: Extract<Step, { operation: "rebase" }>
): Promise<Facts> {
  needsTree(session, "rebase");
  const branch =
    step.branch === undefined ? currentBranch(session) : await localBranch(session, step.branch);
  const tip =
    step.branch === undefined
      ? session.head.oid
      : await refOid(session.git, `refs/heads/${branch}`);
  if (tip === null) throw new AgentError("bad_input", "There is no commit yet.");
  let upstream = step.target;
  if (upstream === undefined) {
    const found =
      branch === null
        ? ""
        : (
            await session.git(["for-each-ref", "--format=%(upstream)", `refs/heads/${branch}`])
          ).trim();
    if (found === "") throw new AgentError("bad_input", "No upstream here; name it with --target.");
    upstream = found;
  }
  const upstreamOid = await revision(session, upstream);
  const onto = step.onto === undefined ? upstreamOid : await revision(session, step.onto);
  noteStopped(session);
  const { keeps, idle } = await rebaseEffect(session, {
    tip,
    upstream: upstreamOid,
    onto,
    // With a branch of its own, the command has to name the upstream too.
    implicit: step.target === undefined && step.branch === undefined ? upstream : null
  });
  if (branch !== null) {
    const elsewhere = (
      await session.git(["for-each-ref", "--format=%(worktreepath)", `refs/heads/${branch}`])
    ).trim();
    if (step.branch !== undefined && elsewhere !== "" && branch !== session.head.branch) {
      caution(session, "checked-out-elsewhere", `${branch} is checked out in another worktree`);
    }
  }
  const tree = await workTree(session);
  // Naming a branch switches to it first, even when there is nothing to rebase.
  const switches = step.branch !== undefined && branch !== session.head.branch;
  const written = [...(idle ? [] : [onto]), ...(switches ? [tip] : [])];
  if (tree !== null) await rebaseLosses(session, tree, written);
  const own = branch === null ? [] : await namesOf(session, branch);
  const along = keeps === true ? [] : await movedAlong(session, tip, upstreamOid);
  session.limits.push(
    "judged as a plain git rebase: --interactive, --force-rebase or --update-refs can change more"
  );
  return {
    ...NO_FACTS,
    operation: "rebase",
    branches: [...new Set([...own, ...along])],
    keeps,
    dirty: dirtiness(session, "rebase", tree)
  };
}

function factsOf(session: Session, step: Step): Promise<Facts> {
  switch (step.operation) {
    case "commit":
      return commitFacts(session, step);
    case "push":
      return pushFacts(session, step);
    case "reset":
      return resetFacts(session, step);
    case "rebase":
      return rebaseFacts(session, step);
  }
}

// ---- The rules --------------------------------------------------------------

type Add = (level: "forbidden" | "unknown", key: keyof PolicyRules, message: string) => void;

function judgeProtected(rules: PolicyRules, facts: Facts, add: Add): void {
  if (rules.protectedBranches.length === 0) return;
  const { operation, branches } = facts;
  if (branches === null) {
    add("unknown", "protectedBranches", "whether a protected branch is pushed to is not known");
    return;
  }
  const protects = (branch: string) =>
    rules.protectedBranches.find((pattern) => matchesBranch(pattern, branch));
  const matched = branches.find((branch) => protects(branch) !== undefined);
  if (matched === undefined) return;
  const on = `${matched} is protected (${protects(matched)})`;
  if ((rules.forbidOnProtected as string[]).includes(operation)) {
    add("forbidden", "forbidOnProtected", `${on}: no ${operation}`);
  }
  if (operation === "commit" && facts.amend) {
    add("forbidden", "protectedBranches", `${on}: no amend`);
  }
  if (operation === "push" && (facts.delete || facts.force !== null)) {
    add("forbidden", "protectedBranches", `${on}: no ${facts.delete ? "deleting" : "forced push"}`);
  }
  if (operation !== "reset" && operation !== "rebase") return;
  if (facts.keeps === false) {
    add("forbidden", "protectedBranches", `${on}: no ${operation} that drops commits`);
  } else if (facts.keeps === null) {
    add("unknown", "protectedBranches", `${on}, and whether commits are dropped is not known`);
  }
}

function judge(rules: PolicyRules, facts: Facts, add: Add): void {
  judgeProtected(rules, facts, add);
  const { operation, force } = facts;
  if (force === "configured" && rules.forbidForce.some((entry) => entry !== "reset-hard")) {
    add("unknown", "forbidForce", "whether the push is forced is decided by Git's configuration");
  }
  if (force === "plain" || force === "lease") {
    if (rules.forbidForce.includes("push")) add("forbidden", "forbidForce", "no forced push");
    else if (force === "plain" && rules.forbidForce.includes("push-without-lease")) {
      add("forbidden", "forbidForce", "no forced push without a lease");
    }
  }
  if (facts.hardReset && rules.forbidForce.includes("reset-hard")) {
    add("forbidden", "forbidForce", "no git reset --hard");
  }
  if (rules.requireCleanTree.includes(operation)) {
    if (facts.dirty === true) {
      add("forbidden", "requireCleanTree", `no ${operation} with uncommitted changes`);
    } else if (facts.dirty === null) {
      add("unknown", "requireCleanTree", "whether there are uncommitted changes is not known");
    }
  }
}

type Loaded = { state: PolicyState; sets: [PolicyRules, "accepted" | "not accepted"][] };

function stateOf(accepted: Accepted, file: PolicyFile | null): PolicyState["file"] {
  if (file === null) return "not read";
  if (file.state === "refused") return "refused";
  if (accepted.state !== "ok") return file.state === "ok" ? "not accepted" : "none";
  if (file.state === "absent") return "removed";
  return file.hash === accepted.hash ? "accepted" : "differs";
}

/** The accepted rules and those of the file, and what is wrong with either. */
function loadPolicy(session: Session, dir: string): Loaded {
  const { repo, reasons, limits } = session;
  const accepted = readAccepted(repo.commonDir, dir);
  const file = repo.bare ? null : readPolicyFile(repo.root);
  const state = stateOf(accepted, file);
  const sets: Loaded["sets"] = [];
  if (accepted.state === "ok") sets.push([accepted.rules, "accepted"]);
  const inFile = file?.state === "ok" && state !== "accepted" ? file.rules : null;
  if (inFile !== null) sets.push([inFile, "not accepted"]);

  const forbid = (rule: string, message: string) =>
    reasons.push({ level: "forbidden", rule, message });
  if (accepted.state === "damaged") {
    forbid("policy.accepted", `what was accepted can't be read: ${accepted.file}`);
  }
  if (file?.state === "refused") forbid("policy.file", file.reason);

  if (file === null) limits.push("bare repository: no policy file is read");
  if (state === "removed") {
    limits.push(`${POLICY_FILE} is gone; the accepted rules still apply`);
  } else if (state === "differs") {
    limits.push(
      `${POLICY_FILE} differs from the accepted one; the accepted rules and the file's apply`
    );
  } else if (state === "not accepted") {
    limits.push(
      `${POLICY_FILE} is not accepted: its rules apply, but only as long as the file holds them (ggl policy accept)`
    );
  }
  return {
    state: {
      file: state,
      acceptedAt: accepted.state === "ok" ? accepted.acceptedAt : null,
      accepted: accepted.state === "ok" ? accepted.rules : null,
      inFile
    },
    sets
  };
}

function verdictOf(policyAllows: boolean, reasons: readonly Reason[]): Verdict {
  if (!policyAllows) return "refused";
  if (reasons.some((reason) => reason.level === "caution")) return "reasons found";
  return reasons.length > 0 ? "not known" : "no reason found";
}

/**
 * Judges one step in one repository. The caller has established that the
 * repository may be read. Anything that would carry the step out goes on only
 * when `policyAllows` is true, and treats an error as a refusal.
 */
export async function checkStep(
  gitBinary: string,
  repo: AgentRepo,
  step: Step,
  dir: string = configDir()
): Promise<StepCheck> {
  const git = createAgentGit(gitBinary, repo.root);
  const real: AgentGit = (args) => git(["--no-replace-objects", ...args]);
  const session: Session = {
    repo,
    git,
    real,
    shallow: await isShallow(git),
    grafts: fs.existsSync(path.join(repo.commonDir, "info", "grafts")),
    replaced: (await git(["for-each-ref", "--count=1", "refs/replace/"])).trim() !== "",
    head: await readHead(git),
    stopped: repo.bare ? null : readOperation(repo.gitDir),
    reasons: [],
    limits: [
      "advice only: this stops nothing that runs Git itself",
      "hooks, the server's own rules and permissions are not looked at"
    ]
  };
  session.limits.push(
    `no remote was contacted: remote-tracking branches can be old (last fetch: ${lastFetch(repo.commonDir) ?? "unknown"})`
  );
  if (session.shallow) session.limits.push("shallow clone: older history is missing");
  if (session.grafts) session.limits.push("grafts change the history that Git shows");
  if (session.replaced) session.limits.push("replace refs change the history that Git shows");

  const facts = await factsOf(session, step);
  const policy = loadPolicy(session, dir);
  const seen = new Set<string>();
  for (const [rules, source] of policy.sets) {
    judge(rules, facts, (level, key, message) => {
      const rule = `policy.${key}`;
      if (seen.has(`${rule} ${message}`)) return;
      seen.add(`${rule} ${message}`);
      session.reasons.push({ level, rule, message, source });
    });
  }

  const order = { forbidden: 0, caution: 1, unknown: 2 };
  const reasons = session.reasons.sort((a, b) => order[a.level] - order[b.level]);
  const policyAllows = !reasons.some(
    (reason) =>
      reason.level === "forbidden" ||
      (reason.level === "unknown" && reason.rule.startsWith("policy."))
  );
  return {
    operation: step.operation,
    verdict: verdictOf(policyAllows, reasons),
    policyAllows,
    branches: facts.branches,
    reasons,
    policy: policy.state,
    limits: session.limits
  };
}
