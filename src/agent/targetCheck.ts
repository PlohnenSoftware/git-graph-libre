// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * What `ancestry` and `contribution` both ask: how a revision stands to a
 * target. History first, then what merging the revision would change, by the
 * trial merge of `conflicts`. Someone may delete a branch because of a "yes",
 * so whatever is not certain is "likely" or "unknown", with the reason.
 */

import * as fs from "node:fs";
import * as path from "node:path";

import { type GitMajorMinorVersion, parseGitVersion } from "@/backend/queries/rebasePrediction";

import { isPartialClone, isShallow } from "./commands/briefSections";
import type { CommandContext, CommandInput, InputField } from "./commands/types";
import { openTrustedRepo, resolveCommit } from "./diffSummary";
import { AgentError, printable } from "./envelope";
import { type AgentGit, describeFailure, readOptional } from "./git";
import { type ConflictedPath, withScratchObjects } from "./mergeTree";
import type { AgentRepo } from "./repo";

/** Commits on either side above which patches are not compared. */
export const PATCH_LIMIT = 2000;
/** Changed paths whose merge attribute is looked at. */
export const ATTRIBUTE_PATH_LIMIT = 5000;
/** Characters of paths in one command; Windows caps a command line at 32,767. */
const PATHS_PER_RUN_CHARS = 8000;
/** Merge bases that are looked at. */
const BASE_LIMIT = 5;

/** Since this one, `merge-tree --write-tree` exists. */
const MERGE_MINOR = 38;
/** Since this one, `merge-tree` takes `--merge-base`. */
const BASE_MINOR = 40;
/** Since this one, `merge-tree` can read attributes from a commit. */
const ATTRIBUTES_MINOR = 43;

const SHALLOW_LIMIT = "shallow clone: older history is missing";

export type ReadVersion = (git: AgentGit) => Promise<GitMajorMinorVersion | null>;

export const readGitVersion: ReadVersion = async (git) => parseGitVersion(await git(["--version"]));

export type Side = {
  name: string;
  oid: string;
  /** The full ref name, when the name is one of a branch, tag or other ref. */
  ref: string | null;
};

export type Question = {
  context: CommandContext;
  repo: AgentRepo;
  git: AgentGit;
  revision: Side;
  target: Side;
  shallow: boolean;
  /** Replace refs or grafts change what history Git shows. */
  altered: boolean;
  partial: boolean;
  version: GitMajorMinorVersion | null;
  limits: string[];
};

export const TARGET_INPUT: Readonly<Record<string, InputField>> = {
  repo: { type: "string", description: "A folder of the repository (default: here)" },
  revision: { type: "string", description: "The commit or branch that is asked about" },
  target: { type: "string", description: "Where it may already be (default: HEAD)" }
};

export function checkRevisions(command: string, input: CommandInput): void {
  if (typeof input.revision !== "string") {
    throw new AgentError("bad_input", `${command} needs a revision.`);
  }
  for (const value of [input.revision, input.target]) {
    if (typeof value === "string" && value.startsWith("-")) {
      throw new AgentError("bad_input", "A revision can't begin with a dash.");
    }
  }
}

function atLeast(version: GitMajorMinorVersion | null, minor: number): boolean {
  if (version === null) return false;
  return version.major > 2 || (version.major === 2 && version.minor >= minor);
}

const lines = (output: string | null): string[] => output?.split("\n").filter(Boolean) ?? [];

// ---- The question -----------------------------------------------------------

/** A tag and a branch of one name: Git would answer for the tag without a word. */
export async function refuseAmbiguous(git: AgentGit, name: string): Promise<void> {
  const bare = name.replace(/([~^:]|@\{)[\s\S]*$/, "");
  if (bare === "" || bare.startsWith("refs/")) return;
  const found = new Map<string, string>();
  for (const prefix of ["refs/", "refs/tags/", "refs/heads/", "refs/remotes/"]) {
    const ref = `${prefix}${bare}`;
    const commit = await readOptional(
      git,
      ["rev-parse", "--verify", "-q", "--end-of-options", `${ref}^{commit}`],
      [1, 128]
    );
    if (commit !== null) found.set(ref, commit.trim());
  }
  if (new Set(found.values()).size > 1) {
    const names = [...found.keys()].join(" and ");
    throw new AgentError("bad_input", `Ambiguous name: ${bare} is ${names}. Give the full name.`);
  }
}

export async function sideOf(git: AgentGit, name: string): Promise<Side> {
  await refuseAmbiguous(git, name);
  const oid = await resolveCommit(git, name);
  const full = await readOptional(
    git,
    ["rev-parse", "--symbolic-full-name", "--verify", "-q", "--end-of-options", name],
    [1, 128]
  );
  const ref = full?.trim() ?? "";
  return { name, oid, ref: ref.startsWith("refs/") ? ref : null };
}

/** A target behind its upstream can lack what has long arrived there. */
async function noteBehindUpstream(git: AgentGit, target: Side, limits: string[]): Promise<void> {
  if (!target.ref?.startsWith("refs/heads/")) return;
  const upstream = (await git(["for-each-ref", "--format=%(upstream)", target.ref])).trim();
  if (upstream === "") return;
  const behind = await readOptional(
    git,
    ["rev-list", "--count", `${target.oid}..${upstream}`, "--"],
    [1, 128]
  );
  if (behind !== null && Number(behind) > 0) {
    limits.push(
      `target ${target.name}: ${Number(behind)} commits behind ${upstream}, which was not asked about`
    );
  }
}

export async function openQuestion(
  readVersion: ReadVersion,
  context: CommandContext,
  input: CommandInput
): Promise<Question> {
  const { repo, git } = await openTrustedRepo(context, input.repo);
  const targetName = typeof input.target === "string" ? input.target : "HEAD";
  const revision = await sideOf(git, String(input.revision));
  const target = await sideOf(git, targetName);
  if (revision.ref !== null && revision.ref === target.ref) {
    throw new AgentError(
      "bad_input",
      `${revision.name} is the target itself; name another one with --target.`
    );
  }
  const limits = ["commits only: uncommitted and untracked changes are not considered"];
  const shallow = await isShallow(git);
  if (shallow) limits.push(SHALLOW_LIMIT);
  // An unknown answer counts as partial.
  const partial = await isPartialClone(git).catch(() => true);
  if (partial) limits.push("partial clone: missing objects were not fetched");
  const replaced = await git(["for-each-ref", "--count=1", "--format=%(refname)", "refs/replace"]);
  const altered =
    replaced.trim() !== "" || fs.existsSync(path.join(repo.commonDir, "info", "grafts"));
  if (altered) limits.push("replace refs or grafts change the history that Git shows");
  await noteBehindUpstream(git, target, limits);
  if (targetName === "HEAD" && target.ref === null) {
    limits.push("target: a detached HEAD, so no branch keeps what it holds");
  }
  const version = await readVersion(git);
  return { context, repo, git, revision, target, shallow, altered, partial, version, limits };
}

// ---- History ----------------------------------------------------------------

/** The commit both sides share, or the revision itself if the target holds it. */
export function mergeBaseOf(question: Question, history: History): string | null {
  if (history.ancestor) return question.revision.oid;
  return history.bases[0] ?? null;
}

export type History = {
  /** Whether the target's history holds the revision itself. */
  ancestor: boolean;
  /** Commits only in the revision and only in the target; null if not counted. */
  counts: { ahead: number; behind: number } | null;
  bases: string[];
  /** The commits with an equal patch in the target; null if not compared. */
  copied: Set<string> | null;
  /** The non-merge commits that change a file; merges and empty ones are not. */
  changing: Set<string> | null;
  merges: number;
};

async function isAncestor(git: AgentGit, commit: string, of: string): Promise<boolean> {
  return (await readOptional(git, ["merge-base", "--is-ancestor", commit, of])) !== null;
}

async function countSides({ git, target, revision, limits }: Question): Promise<History["counts"]> {
  try {
    const range = `${target.oid}...${revision.oid}`;
    const output = await git(["rev-list", "--left-right", "--count", range, "--"]);
    const [behind, ahead] = output.trim().split(/\s+/).map(Number);
    return { ahead, behind };
  } catch (error: unknown) {
    limits.push(`commit counts: not counted: ${describeFailure(error)}`);
    return null;
  }
}

async function comparePatches(
  question: Question,
  counts: History["counts"]
): Promise<Pick<History, "copied" | "changing">> {
  const { git, target, revision, limits } = question;
  const none = { copied: null, changing: null };
  if (counts === null || counts.ahead > PATCH_LIMIT || counts.behind > PATCH_LIMIT) {
    limits.push(`equal patches: not compared, more than ${PATCH_LIMIT} commits on a side`);
    return none;
  }
  try {
    const marked = await git([
      "rev-list",
      "--cherry-mark",
      "--right-only",
      "--no-merges",
      `${target.oid}...${revision.oid}`,
      "--"
    ]);
    // Git calls two empty commits equal, so only commits that change a file count.
    const changing = await git([
      "rev-list",
      "--no-merges",
      "--full-history",
      `${target.oid}..${revision.oid}`,
      "--",
      "."
    ]);
    const equal = lines(marked)
      .filter((line) => line.startsWith("="))
      .map((line) => line.slice(1));
    const changed = new Set(lines(changing));
    return { copied: new Set(equal.filter((oid) => changed.has(oid))), changing: changed };
  } catch (error: unknown) {
    limits.push(`equal patches: not compared: ${describeFailure(error)}`);
    return none;
  }
}

export async function readHistory(question: Question): Promise<History> {
  const { git, target, revision } = question;
  const ancestor = await isAncestor(git, revision.oid, target.oid);
  const counts = await countSides(question);
  if (ancestor) {
    return { ancestor, counts, bases: [], copied: null, changing: null, merges: 0 };
  }
  const bases = lines(await readOptional(git, ["merge-base", "--all", target.oid, revision.oid]));
  if (bases.length > 1) question.limits.push("several merge bases; the first one is shown");
  const patches = await comparePatches(question, counts);
  const merges = Number(
    await git(["rev-list", "--count", "--merges", `${target.oid}..${revision.oid}`, "--"])
  );
  return { ancestor, counts, bases, merges, ...patches };
}

/** Whether every commit that changes a file has an equal patch in the target. */
export function allCopied({ copied, changing }: History): boolean {
  return copied !== null && changing !== null && changing.size > 0 && copied.size === changing.size;
}

// ---- Content ----------------------------------------------------------------

export type ChangedPath = {
  path: string;
  /** Git's status letter, seen from the target. */
  status: string;
  /** Null for a binary file, or when the lines could not be counted. */
  additions: number | null;
  deletions: number | null;
};

export type Trial = {
  /** What merging does to the target's files. */
  status: "nothing" | "adds" | "conflict" | "unknown" | "unavailable";
  reason: string | null;
  /** With `adds`, the files it would change; null if they were not listed. */
  changes: ChangedPath[] | null;
  conflicts: ConflictedPath[];
};

function trialAs(status: Trial["status"], reason: string | null): Trial {
  return { status, reason, changes: null, conflicts: [] };
}

/** A merge driver is a program of the repository's config, so no merge is tried. */
async function whyNotTried(question: Question, minor: number): Promise<string | null> {
  if (!atLeast(question.version, minor)) return `a trial merge needs Git 2.${minor} or newer`;
  const output = await readOptional(question.git, [
    "config",
    "--name-only",
    "-z",
    "--get-regexp",
    "^merge\\..*\\.driver$"
  ]);
  const drivers = [...new Set(output?.split("\0").filter(Boolean) ?? [])];
  if (drivers.length === 0) return null;
  return `a merge driver is configured and is not run: ${drivers.join(", ")}`;
}

function chunks(paths: readonly string[]): string[][] {
  const all: string[][] = [];
  let size = PATHS_PER_RUN_CHARS;
  for (const file of paths) {
    if (size + file.length > PATHS_PER_RUN_CHARS) {
      all.push([]);
      size = 0;
    }
    all[all.length - 1].push(file);
    size += file.length + 3;
  }
  return all;
}

/**
 * The files the revision's side changes. If the target lacks one of them, it may
 * have moved it, and then every file it added since counts too. Names only:
 * finding renames has a limit and needs contents, which a partial clone may lack.
 */
async function changedByRevision(question: Question, bases: readonly string[]): Promise<string[]> {
  const { git, revision, target } = question;
  const names = async (from: string, to: string, ...options: string[]) => {
    const args = ["diff-tree", "-r", "-z", "--name-only", "--no-renames", ...options];
    return (await git([...args, from, to, "--"])).split("\0").filter(Boolean);
  };
  const looked = bases.slice(0, BASE_LIMIT);
  const found = new Set<string>();
  for (const base of looked) {
    for (const file of await names(base, revision.oid)) found.add(file);
  }
  const lacking = await names(revision.oid, target.oid, "--diff-filter=D");
  if (lacking.some((file) => found.has(file))) {
    for (const base of looked) {
      for (const file of await names(base, target.oid, "--diff-filter=A")) found.add(file);
    }
  }
  return [...found];
}

/** The options before a subcommand that reads attributes. */
function attributeSource(target: Side, fromTarget: boolean): string[] {
  return fromTarget ? [`--attr-source=${target.oid}`] : [];
}

/**
 * The built-in `union` driver keeps lines of both sides, so it can drop one
 * side's deletion and leave the files as they are: then nothing is proven.
 */
async function unionMerged(
  question: Question,
  bases: readonly string[],
  attributesOfTarget: boolean
): Promise<string | null> {
  const { git, target } = question;
  const fallback = await readOptional(git, ["config", "--get", "merge.default"]);
  if (fallback?.trim() === "union") return "merge.default is union";
  const paths = await changedByRevision(question, bases);
  if (paths.length > ATTRIBUTE_PATH_LIMIT) {
    return `more than ${ATTRIBUTE_PATH_LIMIT} files changed, so their merge attributes were not read`;
  }
  const source = attributeSource(target, attributesOfTarget);
  for (const chunk of chunks(paths)) {
    const output = await git([...source, "check-attr", "-z", "merge", "--", ...chunk]);
    const fields = output.split("\0");
    for (let i = 0; i + 2 < fields.length; i += 3) {
      if (fields[i + 2] === "union") return "files with the union merge attribute";
    }
  }
  return null;
}

/**
 * The files that differ between the target and the merged tree. `source` says
 * where attributes come from, which decide whether lines are counted.
 */
async function treeChanges(
  git: AgentGit,
  source: readonly string[],
  from: string,
  to: string
): Promise<ChangedPath[]> {
  const read = (format: string) =>
    git([
      ...source,
      "diff-tree",
      "--no-ext-diff",
      "--no-textconv",
      "-r",
      "-z",
      "--no-renames",
      format,
      from,
      to,
      "--"
    ]);
  const status = (await read("--name-status")).split("\0");
  const changes: ChangedPath[] = [];
  for (let i = 0; i + 1 < status.length; i += 2) {
    changes.push({ path: status[i + 1], status: status[i], additions: null, deletions: null });
  }
  // Counting lines reads contents, which a partial clone may not have.
  const counted = await read("--numstat").catch(() => "");
  const byPath = new Map(changes.map((change) => [change.path, change]));
  for (const record of counted.split("\0")) {
    const [additions, deletions, ...rest] = record.split("\t");
    const change = byPath.get(rest.join("\t"));
    if (change === undefined || additions === "-") continue;
    change.additions = Number(additions);
    change.deletions = Number(deletions);
  }
  return changes;
}

async function mergeIntoTarget(question: Question, bases: readonly string[]): Promise<Trial> {
  const { context, repo, git, revision, target, limits } = question;
  const attributesOfTarget = atLeast(question.version, ATTRIBUTES_MINOR);
  if (!attributesOfTarget) {
    limits.push(
      `attributes: read from the checked-out files, not from the target (needs Git 2.${ATTRIBUTES_MINOR})`
    );
  }
  const renormalize = await readOptional(git, ["config", "--type=bool", "merge.renormalize"]);
  if (renormalize?.trim() === "true") {
    limits.push("merge.renormalize: ignored, since it would run filter programs");
  }
  const objects = await git(["rev-parse", "--path-format=absolute", "--git-path", "objects"]);
  return withScratchObjects(
    context.gitBinary,
    repo.root,
    objects.replace(/\r?\n$/, ""),
    attributesOfTarget,
    async (merge, scratch): Promise<Trial> => {
      const merged = await merge(target.oid, revision.oid);
      if (merged.conflicted) {
        return { ...trialAs("conflict", null), conflicts: merged.files };
      }
      const tree = (await git(["rev-parse", "--verify", `${target.oid}^{tree}`])).trim();
      if (merged.tree !== tree) {
        const source = attributeSource(target, attributesOfTarget);
        const changes = await treeChanges(scratch, source, tree, merged.tree);
        return { ...trialAs("adds", null), changes };
      }
      const union = await unionMerged(question, bases, attributesOfTarget);
      return union === null
        ? trialAs("nothing", null)
        : trialAs("unknown", `the trial merge proves nothing here: ${union}`);
    }
  );
}

/** What merging the whole revision into the target would do; never fails. */
export async function tryContent(question: Question, history: History): Promise<Trial> {
  try {
    const why = await whyNotTried(question, MERGE_MINOR);
    if (why !== null) return trialAs("unavailable", why);
    return await mergeIntoTarget(question, history.bases);
  } catch (error: unknown) {
    // For example an object that a partial clone does not hold.
    return trialAs("unknown", `the trial merge failed: ${describeFailure(error)}`);
  }
}

/** Whether the revision's files equal those of a merge base: it changes nothing. */
export async function changesNothingItself(question: Question, history: History): Promise<boolean> {
  const { git, revision } = question;
  const tree = async (commit: string) =>
    (await git(["rev-parse", "--verify", `${commit}^{tree}`])).trim();
  const own = await tree(revision.oid);
  for (const base of history.bases.slice(0, BASE_LIMIT)) {
    if ((await tree(base)) === own) return true;
  }
  return false;
}

/** Why neither history nor content can say "no" or "likely"; null if they can. */
export function whyUnknown(question: Question, history: History): string | null {
  if (question.altered) return "replace refs or grafts change the history that Git shows";
  if (history.ancestor) return null;
  if (question.shallow) return SHALLOW_LIMIT;
  if (history.bases.length === 0) return "no common commit: the histories are unrelated";
  return null;
}

// ---- One commit alone -------------------------------------------------------

export type Verdict = {
  inTarget: "yes" | "likely" | "no" | "unknown";
  reason: string;
};

async function tryOwnChange(question: Question, parent: string): Promise<Trial["status"]> {
  const { context, repo, git, revision, target } = question;
  const objects = await git(["rev-parse", "--path-format=absolute", "--git-path", "objects"]);
  const attributesOfTarget = atLeast(question.version, ATTRIBUTES_MINOR);
  return withScratchObjects(
    context.gitBinary,
    repo.root,
    objects.replace(/\r?\n$/, ""),
    attributesOfTarget,
    async (merge) => {
      const merged = await merge(target.oid, revision.oid, parent);
      if (merged.conflicted) return "conflict";
      const tree = (await git(["rev-parse", "--verify", `${target.oid}^{tree}`])).trim();
      if (merged.tree !== tree) return "adds";
      const union = await unionMerged(question, [parent], attributesOfTarget);
      return union === null ? "nothing" : "unknown";
    }
  );
}

/** Why the own change is neither "likely" nor "no". */
function ownDoubt(status: Trial["status"]): string {
  if (status === "conflict") return "merging its own change into the target conflicts";
  if (status === "nothing") {
    return "the target already holds its lines, but no commit there has the same patch";
  }
  if (status === "adds") {
    return "the target has an equal patch, but merging it would still change files there";
  }
  return "merge attributes keep the trial merge from proving anything";
}

/**
 * Whether the last commit's own change was copied into the target. It needs
 * both an equal patch and a merge that changes nothing.
 */
export async function ownVerdict(question: Question, history: History): Promise<Verdict> {
  const unknown = (reason: string): Verdict => ({ inTarget: "unknown", reason });
  const { git, revision } = question;
  try {
    const listed = await git(["rev-list", "--parents", "--max-count=1", revision.oid, "--"]);
    const [, parent, ...more] = listed.trim().split(" ");
    if (parent === undefined || more.length > 0) {
      return unknown("the own change of a merge or root commit is not checked");
    }
    if (history.changing === null || history.copied === null) {
      return unknown("patches were not compared");
    }
    if (!history.changing.has(revision.oid)) return unknown("it changes no files");
    const why = await whyNotTried(question, BASE_MINOR);
    if (why !== null) return unknown(why);
    const copied = history.copied.has(revision.oid);
    const status = await tryOwnChange(question, parent);
    if (status === "nothing" && copied) {
      return {
        inTarget: "likely",
        reason: "the target has a commit with an equal patch, and merging it changes nothing"
      };
    }
    if (status === "adds" && !copied) {
      return {
        inTarget: "no",
        reason:
          "no equal patch, and merging it would change the target (it may have arrived and been changed or reverted since)"
      };
    }
    return unknown(ownDoubt(status));
  } catch (error: unknown) {
    return unknown(`not checked: ${describeFailure(error)}`);
  }
}

export const sideText = ({ name, oid }: Side): string => `${printable(name)} (${oid})`;
