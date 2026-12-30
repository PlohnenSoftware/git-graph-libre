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
  type WorkTree,
  type Written
} from "./workTree";

/** Files named in one reason; `more` counts the others. */
export const NAMED_FILES = 20;
/** Characters of names in one reason: an answer that is too large loses whole reasons. */
const NAMED_CHARS = 2000;
/** Variables that change what Git reads; {@link createAgentGit} sets them aside. */
const REDIRECTIONS =
  /^GIT_(DIR|COMMON_DIR|WORK_TREE|INDEX_FILE|NAMESPACE|OBJECT_DIRECTORY|ALTERNATE_OBJECT_DIRECTORIES|CONFIG|CONFIG_COUNT|CONFIG_PARAMETERS|GRAFT_FILE|SHALLOW_FILE|REPLACE_REF_BASE|NO_REPLACE_OBJECTS)$/i;

export const RESET_MODES = ["soft", "mixed", "hard", "merge", "keep"] as const;
export type ResetMode = (typeof RESET_MODES)[number];

export type Step =
  | {
      operation: "commit";
      amend?: boolean;
      /**
       * A proposed commit of exact hunks through a scratch index. What is
       * staged stays out of it, so staged work counts against a clean tree,
       * and every read ignores replace refs, as the commit itself does.
       */
      proposed?: boolean;
    }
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
  | {
      operation: "rebase";
      target?: string;
      onto?: string;
      branch?: string;
      /** The whole history (`--root`), with no target or onto. */
      root?: boolean;
      /**
       * The rebase rewrites the commits it replays even in place, as an
       * interactive todo that changes history does (`--force-rebase`).
       */
      forceRebase?: boolean;
      /**
       * `false` when the run moves no other branch along, whatever
       * `rebase.updateRefs` says — for example because it is run with
       * `-c rebase.updateRefs=false`. Unset, the configuration decides.
       */
      updateRefs?: boolean;
    };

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
  file:
    | "none"
    | "accepted"
    | "differs"
    | "removed"
    | "not accepted"
    | "refused"
    | "not read"
    /** What was accepted can't be read, whatever the file is. */
    | "damaged";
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
  /** Submodules that keep `dirty` from being known. */
  submodules: string[];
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

/** The ref a branch stands for: another one if it is a symbolic ref, else its own. */
async function refOf(session: Session, branch: string): Promise<string> {
  const ref = branch.startsWith("refs/") ? branch : `refs/heads/${branch}`;
  return (await readOptional(session.git, ["symbolic-ref", "-q", ref], [1, 128]))?.trim() ?? ref;
}

/** Loose branch refs read for the ones a listing omits; above this the answer is "not known". */
const LOOSE_REF_LIMIT = 10_000;

const refKey = (ref: string) => ref.toLowerCase();

const shortNames = (names: string[]) => [
  ...new Set(names.map((name) => shortName(name).replace(/^refs\/remotes\//, "")))
];

/**
 * The symbolic branch refs, each with the ref it stands for next; null when they
 * can't all be read. A listing omits one whose branch has no commit and says
 * only what it stands for in the end, so the loose files are read too: a
 * symbolic ref is never packed, and its file names the next ref. A repository
 * that keeps its refs elsewhere (reftable) has no loose files — `.git/refs/heads`
 * is a plain file there — so the listing is all that is read, and a stand-in of
 * an unborn branch can be missed there.
 */
async function symrefs(session: Session): Promise<Map<string, string> | null> {
  const found = new Map<string, string>();
  const folder = path.join(session.repo.commonDir, "refs", "heads");
  const folders = [""];
  let seen = 0;
  for (let at = folders.pop(); at !== undefined; at = folders.pop()) {
    let entries: fs.Dirent[];
    try {
      entries = fs.readdirSync(path.join(folder, at), { withFileTypes: true });
    } catch (error: unknown) {
      const { code } = error as NodeJS.ErrnoException;
      if (at === "" && (code === "ENOENT" || code === "ENOTDIR")) break;
      return null;
    }
    for (const entry of entries) {
      const name = at === "" ? entry.name : `${at}/${entry.name}`;
      if (entry.isDirectory()) folders.push(name);
      else if (entry.isFile()) {
        if (++seen > LOOSE_REF_LIMIT) return null;
        let first: string;
        try {
          first = fs.readFileSync(path.join(folder, name), "utf8").split("\n")[0];
        } catch {
          return null;
        }
        if (first.startsWith("ref: ")) found.set(`refs/heads/${name}`, first.slice(5).trim());
      }
    }
  }
  const listed = await session.git(["for-each-ref", "--format=%(symref) %(refname)", "refs/heads"]);
  for (const line of listed.split("\n")) {
    const [target, name] = line.split(" ");
    if (target === "" || name === undefined) continue;
    if ([...found.keys()].some((known) => refKey(known) === refKey(name))) continue;
    // The listing names what it stands for in the end; ask for the next ref.
    const next = ["symbolic-ref", "-q", "--no-recurse", name];
    found.set(name, (await readOptional(session.git, next, [1, 128, 129]))?.trim() ?? target);
  }
  return found;
}

/** What a ref stands for in the end, by the symbolic refs that were read. */
function resolver(byName: Map<string, string>): (ref: string) => string {
  const next = new Map([...byName].map(([name, target]) => [refKey(name), target]));
  return (ref) => {
    let at = ref;
    const seen = new Set<string>();
    for (;;) {
      const on = next.get(refKey(at));
      if (on === undefined || seen.has(refKey(at))) return at;
      seen.add(refKey(at));
      at = on;
    }
  };
}

/**
 * Every name of a local branch: a commit under one of them moves all. These are
 * the name itself, the ref it stands for, and the branches that stand for that,
 * through as many symbolic refs as there are. Null when they can't all be read.
 */
async function namesOf(session: Session, branch: string): Promise<string[] | null> {
  const { git, head } = session;
  const byName = await symrefs(session);
  if (byName === null) return null;
  const resolve = resolver(byName);
  const ref = await refOf(session, branch);
  const names = [branch, ref];
  // One file can hold a ref whose names differ in case.
  for (const name of byName.keys()) {
    if (refKey(resolve(name)) === refKey(ref)) names.push(name);
  }
  if (head.oid === null && branch === head.branch) {
    // Refs without a commit are not listed. Older versions of Git lack the option.
    const own = ["symbolic-ref", "-q", "--no-recurse", "HEAD"];
    names.push((await readOptional(git, own, [1, 128, 129]))?.trim() ?? branch);
  }
  return shortNames(names);
}

/**
 * A branch name on a remote, and the names here that stand for it, through as
 * many symbolic refs as there are. What the name itself stands for here does
 * not count: that ref on the remote is a branch of its own. Null when the
 * symbolic refs can't all be read.
 */
async function standInsOf(session: Session, branch: string): Promise<string[] | null> {
  const byName = await symrefs(session);
  if (byName === null) return null;
  const start = branch.startsWith("refs/") ? branch : `refs/heads/${branch}`;
  const found = new Set([refKey(start)]);
  const names = [start];
  for (let grew = true; grew; ) {
    grew = false;
    for (const [name, target] of byName) {
      if (!found.has(refKey(name)) && found.has(refKey(target))) {
        found.add(refKey(name));
        names.push(name);
        grew = true;
      }
    }
  }
  return shortNames(names);
}

/** Whether refs hold a commit that don't go or move with `ref`. */
async function heldBeside(session: Session, commit: string, ref: string | null): Promise<boolean> {
  const format = "--format=%(refname) %(symref)";
  const holders = await session.git(["for-each-ref", format, `--contains=${commit}`]);
  return holders
    .split("\n")
    .some((line) => line !== "" && (ref === null || !line.split(" ").includes(ref)));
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
  "files that Git does not track are in the way: they would be overwritten, or Git refuses";

/** Untracked and ignored files where one of `written` has a file or needs a folder. */
async function inTheWay(
  session: Session,
  tree: WorkTree,
  written: readonly Written[],
  what = IN_THE_WAY,
  restored: readonly string[] = []
): Promise<void> {
  const { git, repo } = session;
  const found = new Set<string>();
  const unknown = (why: string) =>
    open(session, "untracked", `whether untracked files are in the way is not known: ${why}`);
  for (const one of written) {
    try {
      const looked = await filesInTheWay(git, repo.root, tree.tracked, one, restored);
      if (looked.unknown !== null) unknown(looked.unknown);
      for (const file of looked.files) found.add(file);
    } catch (error: unknown) {
      unknown(describeFailure(error));
    }
  }
  if (found.size > 0) caution(session, "overwrites-untracked", what, [...found]);
}

/** Whether the work tree is clean enough for a rule that asks for that. */
function dirtiness(
  session: Session,
  operation: Operation,
  tree: WorkTree | null,
  countStaged = false
): Pick<Facts, "dirty" | "submodules"> {
  if (tree === null) return { dirty: session.repo.bare ? false : null, submodules: [] };
  const { submodules } = tree;
  const changed =
    tree.unstaged.length + tree.untracked.length + tree.conflicted.length + tree.hidden.length;
  // What is staged is the commit itself, unless this step commits hunks of
  // its own through another index: then staged work is left over, not in it.
  if (changed > 0 || ((operation !== "commit" || countStaged) && tree.staged.length > 0)) {
    return { dirty: true, submodules };
  }
  return { dirty: tree.unknown.length > 0 || submodules.length > 0 ? null : false, submodules };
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

function commitCautions(session: Session, tree: WorkTree, amend: boolean, proposed = false): void {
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
  if (!amend && !proposed && !merging && tree.staged.length === 0 && tree.conflicted.length === 0) {
    caution(session, "nothing-staged", "nothing is staged");
  }
}

async function commitFacts(
  session: Session,
  step: Extract<Step, { operation: "commit" }>
): Promise<Facts> {
  needsTree(session, "commit");
  const amend = step.amend === true;
  const proposed = step.proposed === true;
  session.limits.push(
    proposed
      ? "judged as a proposed commit of exact hunks: what is staged stays out of it"
      : "judged as git commit of what is staged: -a or paths take files from disk"
  );
  const { oid } = session.head;
  if (amend && oid === null) throw new AgentError("bad_input", "There is no commit to amend.");
  const branch = currentBranch(session);
  if (branch === null) {
    caution(session, "detached-head", "HEAD is detached: the commit will be on no branch");
  }
  noteStopped(session);
  const tree = await workTree(session);
  if (tree !== null) commitCautions(session, tree, amend, proposed);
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
    ...dirtiness(session, "commit", tree, proposed)
  };
}

type Destination =
  | { branch: string }
  /** `forces`: what decides instead can also force the push. */
  | { unknown: string; forces?: true };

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

/** Whether Git reads a remote from the old files `remotes/` or `branches/` of its folder. */
async function isInOldFile(session: Session, remote: string): Promise<boolean> {
  // As in Git, an address or a path names no such file.
  if (remote === "." || remote === ".." || /[/\\]/.test(remote)) return false;
  const files = ["remotes", "branches"].map((folder) =>
    path.join(session.repo.commonDir, folder, remote)
  );
  if (!files.some((file) => fs.existsSync(file))) return false;
  return (await configValue(session, `remote.${remote}.url`)) === null;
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
  if (refspecs !== null) {
    return { unknown: `remote.${remote}.push decides what is pushed`, forces: true };
  }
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
  return { branch: await pushedName(session, branch) };
}

/** The name a branch is pushed under: a symbolic ref goes by what it stands for. */
async function pushedName(session: Session, branch: string): Promise<string> {
  const ref = await refOf(session, branch);
  return ref.startsWith("refs/heads/") ? shortName(ref) : branch;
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

/** An address without the `.git` and slashes at its end, which name nothing. */
const barePath = (value: string) =>
  value
    .replace(/\/+$/, "")
    .replace(/\.git$/i, "")
    .replace(/\/+$/, "");

/** The port a scheme uses when an address names none. */
const DEFAULT_PORTS: Readonly<Record<string, string>> = {
  ssh: ":22",
  git: ":9418",
  http: ":80",
  https: ":443"
};

/**
 * One spelling of an address: two that reach one folder or one server read the
 * same, by relative or `file:` path, by the short or the long address, and
 * whatever the case of the parts that carry no case.
 */
function addressKey(address: string, root: string): string {
  const value = address.trim();
  const local = (where: string) => {
    const resolved = barePath(path.resolve(root, where).replaceAll("\\", "/"));
    return process.platform === "win32" ? resolved.toLowerCase() : resolved;
  };
  const file = /^file:\/\/(.*)$/i.exec(value);
  if (file !== null) {
    const cut = file[1].indexOf("/");
    const host = cut === -1 ? file[1] : file[1].slice(0, cut);
    const rest = cut === -1 ? "/" : file[1].slice(cut);
    let where = host === "" || /^localhost$/i.test(host) ? rest : `//${host}${rest}`;
    where = where.replace(/^\/(?=[A-Za-z]:)/, "");
    try {
      where = decodeURIComponent(where);
    } catch {
      // A name that is no escape sequence keeps its spelling.
    }
    return local(where);
  }
  const url = /^([A-Za-z][A-Za-z0-9+.-]*):\/\/([^/]*)(.*)$/.exec(value);
  if (url !== null) {
    const [, rawScheme, authority, rest] = url;
    const scheme = rawScheme.toLowerCase();
    const at = authority.lastIndexOf("@");
    const who = at === -1 ? "" : `${authority.slice(0, at)}@`;
    let host = (at === -1 ? authority : authority.slice(at + 1)).toLowerCase();
    const port = DEFAULT_PORTS[scheme];
    if (port !== undefined && host.endsWith(port)) host = host.slice(0, -port.length);
    return `${scheme}://${who}${host}${barePath(rest)}`;
  }
  const colon = value.indexOf(":");
  const slash = value.search(/[/\\]/);
  if (colon > 0 && !/^[A-Za-z]:/.test(value) && (slash === -1 || colon < slash)) {
    // The short spelling of an ssh address: `git@server:org/repo`.
    const who = value.slice(0, colon);
    const at = who.lastIndexOf("@");
    const user = at === -1 ? "" : `${who.slice(0, at)}@`;
    const host = (at === -1 ? who : who.slice(at + 1)).toLowerCase();
    return `ssh://${user}${host}/${barePath(value.slice(colon + 1).replace(/^\/+/, ""))}`;
  }
  return local(value);
}

/** The remote, and other names for the addresses that a push to it reaches. */
async function namesOfRemote(
  session: Session,
  remote: string,
  remotes: readonly string[]
): Promise<string[]> {
  if (remote === "." || remotes.length < 2) return [remote];
  const listed = (await session.git(["remote", "-v"])).split("\n").flatMap((line) => {
    const [, name, address, use] = /^([^\t]+)\t(.*) \((fetch|push)\)/.exec(line) ?? [];
    return name === undefined
      ? []
      : [{ name, address: addressKey(address, session.repo.root), use }];
  });
  const reached = new Set(
    listed.filter(({ name, use }) => name === remote && use === "push").map((one) => one.address)
  );
  const same = listed.filter(({ address }) => reached.has(address)).map(({ name }) => name);
  return [...new Set([remote, ...same])];
}

/** Says what a delete on the remote takes away. */
async function deletion(session: Session, tracking: string | null, what: string): Promise<void> {
  const before = tracking === null ? null : await refOid(session.git, tracking);
  let held = "; whether something else holds its commits is not known";
  if (before !== null) {
    const beside = await heldBeside(session, before, tracking);
    held = beside ? "" : "; no other ref here holds its commits";
  }
  caution(session, "deletes-branch", `deletes ${what}${held}`);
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
  const oldFile = await isInOldFile(session, remote);
  if (
    step.remote !== undefined &&
    step.remote !== "." &&
    !remotes.includes(step.remote) &&
    !oldFile
  ) {
    throw new AgentError("bad_input", `Not a remote of this repository: ${step.remote}`);
  }
  // Git's configuration can hold a URL or a folder in place of a name.
  const byAddress = remote !== "." && !remotes.includes(remote);
  if (deleting && step.to === undefined && step.branch === undefined) {
    throw new AgentError("bad_input", "Name what is deleted with --to.");
  }

  const mirror = await isOn(session, `remote.${remote}.mirror`);
  let destination: Destination;
  if (mirror) {
    destination = { unknown: `${remote} is a mirror: every ref is overwritten`, forces: true };
  } else if (oldFile) {
    // Its own lines can send a named branch elsewhere, or force it.
    destination = {
      unknown: `${remote} is set up in an old file, which is not read`,
      forces: true
    };
  } else if (step.to !== undefined) destination = await givenDestination(session, step.to);
  else if (deleting && branch !== null) destination = { branch };
  else if (step.branch !== undefined && step.remote !== undefined && branch !== null) {
    // `git push <remote> <branch>` names what goes where; nothing else decides.
    destination = { branch: await pushedName(session, branch) };
  } else destination = await configuredDestination(session, remote, branch);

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
    if (destination.forces) force ??= "configured";
  } else {
    let tracking: string | null = `refs/remotes/${remote}/${destination.branch}`;
    if (remote === ".") tracking = `refs/heads/${destination.branch}`;
    if (byAddress) tracking = null;
    if (deleting) {
      const on = byAddress ? "a remote given by its address" : remote;
      await deletion(session, tracking, `${destination.branch} on ${on}`);
    } else {
      const source =
        branch === null ? session.head.oid : await refOid(session.git, `refs/heads/${branch}`);
      if (source === null) throw new AgentError("bad_input", "There is no commit to push yet.");
      await pushEffect(session, tracking, source, force);
    }
  }
  let branches: string[] | null = null;
  if (!("unknown" in destination)) {
    // A name given for a remote, or deleted there, is that ref alone: the names
    // that stand for it here count, what it stands for here does not. A push to
    // this repository moves the branch here under every name of it.
    const literal = (deleting || step.to !== undefined) && remote !== ".";
    const names = literal
      ? await standInsOf(session, destination.branch)
      : await namesOf(session, destination.branch);
    if (names !== null) {
      // An address can be that of any remote.
      const on = byAddress ? remotes : await namesOfRemote(session, remote, remotes);
      branches = names.flatMap((name) => [name, ...on.map((of) => `${of}/${name}`)]);
    }
  }
  return {
    ...NO_FACTS,
    operation: "push",
    branches,
    delete: deleting,
    force,
    ...dirtiness(session, "push", await workTree(session))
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
  const onlyStaged = [...new Set([...tree.stagedDiffers, ...tree.stagedModes])];
  if ((mode === "mixed" || mode === "keep") && onlyStaged.length > 0) {
    caution(
      session,
      "loses-staged",
      "the staged version differs from what is on disk and would be lost",
      onlyStaged
    );
  }
  // A mixed reset writes no file; the others write the target's.
  if (mode === "mixed") return;
  hiddenCaution(session, tree);
  // The folder of a submodule stays as it is.
  const files = (paths: string[]) => paths.filter((file) => !tree.submodules.includes(file));
  if (mode === "hard") {
    const deleted = tree.unstaged.filter((file) => file.status === "D");
    const restored = files([...pathsOf(deleted), ...tree.conflicted, ...tree.hidden]);
    const what = "files that Git does not track would be overwritten";
    await inTheWay(session, tree, [{ commit: target }], what, restored);
  } else {
    await inTheWay(session, tree, [{ commit: target }], IN_THE_WAY, files(tree.conflicted));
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
    const moved = branch === null ? null : await refOf(session, branch);
    const alone = (await heldBeside(session, oid, moved)) ? "" : "; no other ref holds them";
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
    ...dirtiness(session, "reset", tree)
  };
}

/**
 * With `rebase.updateRefs`, the branches that point into the rebased commits
 * are moved along, so they are rewritten too. A step that runs with it off
 * moves none, whatever the configuration says.
 */
async function movedAlong(
  session: Session,
  tip: string,
  upstream: string | null,
  updateRefs: boolean | undefined
): Promise<string[]> {
  if (updateRefs === false) return [];
  if (!(await isOn(session, "rebase.updateRefs"))) return [];
  const refs = await session.git([
    "for-each-ref",
    "--format=%(refname)",
    `--merged=${tip}`,
    ...(upstream === null ? [] : [`--no-merged=${upstream}`]),
    "refs/heads"
  ]);
  return refs.split("\n").filter(Boolean).map(shortName);
}

type RebasePlan = {
  tip: string;
  /** Null for the whole history (`--root`), whose upstream is empty. */
  upstream: string | null;
  onto: string | null;
  /** The upstream's ref when nobody named it, as in a plain `git rebase`. */
  implicit: string | null;
  forceRebase: boolean;
};

/**
 * How many commits of the branch a rebase without a named upstream leaves out:
 * those that the upstream's reflog says it once held, and no longer does.
 */
async function forkPointDrops(session: Session, plan: RebasePlan): Promise<number> {
  if (plan.implicit === null || plan.upstream === null) return 0;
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
  const { tip, upstream, onto, forceRebase } = plan;
  const range = upstream === null ? tip : `${upstream}..${tip}`;
  const replayed = await count(session, range, "--");
  const merges = await count(session, "--merges", range, "--");
  const dropped = await forkPointDrops(session, plan);
  // For the whole history there is no upstream to hold: straight and unforced
  // is up to date, and anything else rewrites.
  const holdsUpstream = upstream === null ? true : (await holds(session, upstream, tip)) === true;
  const upToDate =
    !forceRebase && onto === upstream && merges === 0 && dropped === 0 && holdsUpstream;
  let kept: boolean | null = upToDate;
  if (!upToDate && replayed === 0) kept = onto === null ? false : await holds(session, tip, onto);
  if (forceRebase && replayed > 0) kept = false;
  // Git decides by the history it shows, which shallow and replaced commits
  // change. A forced rewrite is known from the step itself.
  if ((!kept && session.shallow && !forceRebase) || (kept && session.replaced)) kept = null;
  if (kept === null) {
    open(session, "rewrites-commits", "whether the rebase rewrites commits is not known");
  } else if (!kept) {
    const local = await count(session, range, "--not", "--remotes", "--");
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

/** What a rebase does to files; `written` is what it checks out. */
async function rebaseLosses(session: Session, tree: WorkTree, written: Written[]): Promise<void> {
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
  if (step.root === true && (step.target !== undefined || step.onto !== undefined)) {
    throw new AgentError("bad_input", "A root rebase names no target or onto.");
  }
  let upstream = step.target;
  if (upstream === undefined && step.root !== true) {
    const found =
      branch === null
        ? ""
        : (
            await session.git(["for-each-ref", "--format=%(upstream)", `refs/heads/${branch}`])
          ).trim();
    if (found === "") throw new AgentError("bad_input", "No upstream here; name it with --target.");
    upstream = found;
  }
  const upstreamOid =
    step.root === true || upstream === undefined ? null : await revision(session, upstream);
  const onto =
    step.root === true
      ? null
      : step.onto === undefined
        ? upstreamOid
        : await revision(session, step.onto);
  noteStopped(session);
  const { keeps, idle } = await rebaseEffect(session, {
    tip,
    upstream: upstreamOid,
    onto,
    // With a branch of its own, the command has to name the upstream too.
    implicit:
      step.root !== true && step.target === undefined && step.branch === undefined
        ? (upstream ?? null)
        : null,
    forceRebase: step.forceRebase === true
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
  const written: Written[] = switches ? [{ commit: tip }] : [];
  if (!idle && onto !== null) written.push({ commit: onto });
  if (keeps !== true) {
    // Each commit is written out, so a file that a later one removes is too.
    written.push({ eachOf: upstreamOid === null ? tip : `${upstreamOid}..${tip}` });
    session.limits.push(
      "files that a conflict or a renamed folder puts under a new name are not looked for"
    );
  }
  if (tree !== null) await rebaseLosses(session, tree, written);
  const own = branch === null ? [] : await namesOf(session, branch);
  const along = keeps === true ? [] : await movedAlong(session, tip, upstreamOid, step.updateRefs);
  session.limits.push(
    step.forceRebase === true
      ? "judged as a rebase that rewrites in place: which commits a todo drops or folds is the caller's fact"
      : "judged as a plain git rebase: --interactive, --force-rebase or --update-refs can change more"
  );
  if (step.updateRefs === false) {
    session.limits.push("judged with no branch moving along, as the step says");
  }
  return {
    ...NO_FACTS,
    operation: "rebase",
    branches: own === null ? null : [...new Set([...own, ...along])],
    keeps,
    ...dirtiness(session, "rebase", tree)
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

type Add = (
  level: "forbidden" | "unknown",
  key: keyof PolicyRules,
  message: string,
  files?: string[]
) => void;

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
      const inside = facts.submodules.length > 0;
      const where = inside
        ? "there are uncommitted changes in submodules"
        : "the work tree is clean";
      add(
        "unknown",
        "requireCleanTree",
        `whether ${where} is not known`,
        inside ? facts.submodules : undefined
      );
    }
  }
}

type Loaded = { state: PolicyState; sets: [PolicyRules, "accepted" | "not accepted"][] };

function stateOf(accepted: Accepted, file: PolicyFile | null): PolicyState["file"] {
  if (accepted.state === "damaged") return "damaged";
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
  const base = createAgentGit(gitBinary, repo.root);
  const real: AgentGit = (args) => base(["--no-replace-objects", ...args]);
  // A proposed commit is seeded and committed without replace refs, so it
  // is judged on the real objects too, never on what a ref puts in place.
  const git = step.operation === "commit" && step.proposed === true ? real : base;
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
  const ignored = Object.keys(process.env).filter((name) => REDIRECTIONS.test(name));
  if (ignored.length > 0) {
    session.limits.push(
      `set in the environment and ignored here, not by a git command: ${ignored.join(", ")}`
    );
  }
  if (session.shallow) session.limits.push("shallow clone: older history is missing");
  if (session.grafts) session.limits.push("grafts change the history that Git shows");
  if (session.replaced) session.limits.push("replace refs change the history that Git shows");

  const facts = await factsOf(session, step);
  if (facts.branches?.some((branch) => branch.includes("\uFFFD"))) {
    // A name that is not UTF-8 reads back replaced: no pattern can be held against it.
    open(
      session,
      "branch-name",
      "a branch name is not UTF-8, so the protected names can't be held against it"
    );
    facts.branches = null;
  }
  const policy = loadPolicy(session, dir);
  const seen = new Set<string>();
  for (const [rules, source] of policy.sets) {
    judge(rules, facts, (level, key, message, files) => {
      const rule = `policy.${key}`;
      if (seen.has(`${rule} ${message}`)) return;
      seen.add(`${rule} ${message}`);
      session.reasons.push({ level, rule, message, source, ...named(files) });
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
