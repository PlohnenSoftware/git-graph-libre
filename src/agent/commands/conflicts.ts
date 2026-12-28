// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * Would a merge, cherry-pick or rebase conflict? Answered from commits alone:
 * the work tree, the index and the object folder are not touched.
 */

import { type GitMajorMinorVersion, parseGitVersion } from "@/backend/queries/rebasePrediction";

import { emptyTree, openTrustedRepo, resolveCommit } from "../diffSummary";
import { AgentError, type Answer, printable } from "../envelope";
import { type AgentGit, readOptional } from "../git";
import { type ConflictedPath, type MergeTrial, withScratchObjects } from "../mergeTree";
import { isPartialClone, isShallow } from "./briefSections";
import type { Command, CommandContext, CommandInput } from "./types";

/** Commits of a rebase that are replayed in one answer. */
export const REBASE_STEP_LIMIT = 20;
export const CONFLICT_FILE_LIMIT = 200;

export type Operation = "merge" | "cherry-pick" | "rebase";

/** The oldest Git 2.x minor version with what each operation needs from `merge-tree`. */
const MINIMUM_MINOR: Readonly<Record<Operation, number>> = {
  merge: 38,
  "cherry-pick": 40,
  rebase: 45
};
/** Since this one, `merge-tree` accepts a tree where it wants a base or a side. */
const TREES_MINOR = 45;
/** Since this one, `merge-tree` can read attributes from a commit or tree. */
const ATTRIBUTES_MINOR = 43;

export type Named = { name: string; oid: string };

export type ConflictsData = {
  operation: Operation;
  /** `capped`: no conflict in the steps that were checked, and more were left. */
  status: "clean" | "conflict" | "capped" | "unavailable";
  /** Why it is unavailable. */
  reason: string | null;
  /** The side that would change: merged into, picked onto, or rebased. */
  head: Named;
  /** What is merged or picked, or what is rebased onto. */
  revision: Named;
  /** Rebase only: how many commits would be replayed, and how many were. */
  steps: { checked: number; total: number } | null;
  /** The commit that stops a cherry-pick or rebase. */
  commit: string | null;
  files: ConflictedPath[];
};

type Outcome = Pick<ConflictsData, "status" | "reason" | "steps" | "commit" | "files">;

export type ReadVersion = (git: AgentGit) => Promise<GitMajorMinorVersion | null>;

const SHALLOW_LIMIT = "shallow clone: older history is missing";

const readGitVersion: ReadVersion = async (git) => parseGitVersion(await git(["--version"]));

function atLeast(version: GitMajorMinorVersion | null, minor: number): boolean {
  if (version === null) return false;
  return version.major > 2 || (version.major === 2 && version.minor >= minor);
}

function unavailable(reason: string): Outcome {
  return { status: "unavailable", reason, steps: null, commit: null, files: [] };
}

function tooOld(what: string, minor: number): Outcome {
  return unavailable(`${what} needs Git 2.${minor} or newer`);
}

function operationOf(value: string | boolean | undefined): Operation {
  if (value === undefined) return "merge";
  if (typeof value === "string" && Object.hasOwn(MINIMUM_MINOR, value)) {
    return value as Operation;
  }
  throw new AgentError("bad_input", "The operation is merge, cherry-pick or rebase.");
}

/** A merge driver is a program of the repository's config, so no merge is tried. */
async function mergeDrivers(git: AgentGit): Promise<string[]> {
  const output = await readOptional(git, [
    "config",
    "--name-only",
    "-z",
    "--get-regexp",
    "^merge\\..*\\.driver$"
  ]);
  return [...new Set(output?.split("\0").filter(Boolean) ?? [])];
}

type Request = {
  git: AgentGit;
  merge: MergeTrial;
  head: string;
  revision: string;
  version: GitMajorMinorVersion | null;
  shallow: boolean;
  limits: string[];
};

function result(conflicted: boolean, commit: string | null, files: ConflictedPath[]): Outcome {
  return {
    status: conflicted ? "conflict" : "clean",
    reason: null,
    steps: null,
    commit: conflicted ? commit : null,
    files
  };
}

async function tryMerge({ git, merge, head, revision, shallow }: Request): Promise<Outcome> {
  if ((await readOptional(git, ["merge-base", head, revision])) === null) {
    const why = shallow ? ` (${SHALLOW_LIMIT})` : "";
    throw new AgentError("failed", `No common commit: a merge refuses unrelated histories${why}.`);
  }
  const { conflicted, files } = await merge(head, revision);
  return result(conflicted, null, files);
}

async function tryCherryPick(request: Request): Promise<Outcome> {
  const { git, merge, head, revision, version } = request;
  const listed = await git(["rev-list", "--parents", "--max-count=1", revision, "--"]);
  const [, ...parents] = listed.trim().split(" ");
  if (parents.length > 1) {
    throw new AgentError("bad_input", "A merge commit needs a mainline; it is not checked.");
  }
  if (parents.length === 0 && !atLeast(version, TREES_MINOR)) {
    return tooOld("Checking a root commit", TREES_MINOR);
  }
  const { conflicted, files } = await merge(head, revision, parents[0] ?? (await emptyTree(git)));
  return result(conflicted, revision, files);
}

/** What a plain rebase replays, oldest first: no merges, no patches already there. */
async function rebasePicks(git: AgentGit, onto: string, head: string): Promise<string[][]> {
  const output = await git([
    "rev-list",
    "--reverse",
    "--topo-order",
    "--parents",
    "--no-merges",
    "--right-only",
    "--cherry-pick",
    `${onto}...${head}`,
    "--"
  ]);
  return output
    .split("\n")
    .filter(Boolean)
    .map((line) => line.trim().split(" "));
}

async function tryRebase({ git, merge, head, revision, limits }: Request): Promise<Outcome> {
  const merges = Number(
    await git(["rev-list", "--count", "--merges", `${revision}..${head}`, "--"])
  );
  // Git replays nothing where `head` already sits on `revision` in a straight line.
  const upToDate =
    merges === 0 && (await readOptional(git, ["merge-base", revision, head]))?.trim() === revision;
  const picks = upToDate ? [] : await rebasePicks(git, revision, head);
  if (merges > 0) {
    const setting = await readOptional(git, ["config", "--get", "rebase.rebaseMerges"]);
    const recreated = setting !== null && !/^(false|no|off|0)?$/i.test(setting.trim());
    const why = recreated
      ? ", although rebase.rebaseMerges is set and a real rebase would recreate them"
      : ", as a plain rebase does";
    limits.push(`merge commits: ${merges} left out${why}`);
  }
  let tree = (await git(["rev-parse", "--verify", `${revision}^{tree}`])).trim();
  const empty = await emptyTree(git);
  const steps = { checked: 0, total: picks.length };
  for (const [commit, parent] of picks.slice(0, REBASE_STEP_LIMIT)) {
    // Each step builds on the tree of the one before, so they can't run at once.
    const step = await merge(tree, commit, parent ?? empty);
    steps.checked++;
    if (step.conflicted) return { ...result(true, commit, step.files), steps };
    tree = step.tree;
  }
  if (steps.total > steps.checked) {
    limits.push(`rebase: ${steps.checked} of ${steps.total} commits checked`);
    return { ...result(false, null, []), status: "capped", steps };
  }
  return { ...result(false, null, []), steps };
}

const TRIALS: Readonly<Record<Operation, (request: Request) => Promise<Outcome>>> = {
  merge: tryMerge,
  "cherry-pick": tryCherryPick,
  rebase: tryRebase
};

export async function outcomeOf(
  context: CommandContext,
  root: string,
  operation: Operation,
  request: Omit<Request, "merge">
): Promise<Outcome> {
  const { git, version, limits } = request;
  if (!atLeast(version, MINIMUM_MINOR[operation])) {
    return tooOld(`Checking a ${operation}`, MINIMUM_MINOR[operation]);
  }
  const drivers = await mergeDrivers(git);
  if (drivers.length > 0) {
    return unavailable(`a merge driver is configured and is not run: ${drivers.join(", ")}`);
  }
  const renormalize = await readOptional(git, ["config", "--type=bool", "merge.renormalize"]);
  if (renormalize?.trim() === "true") {
    limits.push("merge.renormalize: ignored, since it would run filter programs");
  }
  const attributesOfHead = atLeast(version, ATTRIBUTES_MINOR);
  if (!attributesOfHead) {
    limits.push(
      `attributes: read from the checked-out files, not from the side merged into (needs Git 2.${ATTRIBUTES_MINOR})`
    );
  }
  const objects = await git(["rev-parse", "--path-format=absolute", "--git-path", "objects"]);
  return withScratchObjects(
    context.gitBinary,
    root,
    objects.replace(/\r?\n$/, ""),
    attributesOfHead,
    (merge) => TRIALS[operation]({ ...request, merge })
  );
}

async function conflicts(
  readVersion: ReadVersion,
  context: CommandContext,
  input: CommandInput
): Promise<Answer> {
  const operation = operationOf(input.operation);
  const { repo, git } = await openTrustedRepo(context, input.repo);
  const headName = typeof input.head === "string" ? input.head : "HEAD";
  const head = { name: headName, oid: await resolveCommit(git, headName) };
  const revisionName = String(input.revision);
  const revision = { name: revisionName, oid: await resolveCommit(git, revisionName) };
  const limits = [
    "commits only: uncommitted and untracked changes are not considered",
    operation === "rebase"
      ? "a real rebase can differ: its options, strategy and todo edits are not applied"
      : `a real ${operation} can differ: its options and strategy are not applied`
  ];
  const shallow = await isShallow(git);
  if (shallow) limits.push(SHALLOW_LIMIT);
  // An unknown answer counts as partial.
  if (await isPartialClone(git).catch(() => true)) {
    limits.push("partial clone: missing objects were not fetched");
  }
  const outcome = await outcomeOf(context, repo.root, operation, {
    git,
    head: head.oid,
    revision: revision.oid,
    version: await readVersion(git),
    shallow,
    limits
  });
  if (outcome.files.length > CONFLICT_FILE_LIMIT) {
    limits.push(`files: ${CONFLICT_FILE_LIMIT} of ${outcome.files.length} shown`);
  }
  const data: ConflictsData = {
    operation,
    head,
    revision,
    ...outcome,
    files: outcome.files.slice(0, CONFLICT_FILE_LIMIT)
  };
  return { repo: { root: repo.root, commonDir: repo.commonDir }, data, limits };
}

function text(value: unknown): string[] {
  const data = value as ConflictsData;
  const side = ({ name, oid }: Named) => `${printable(name)} (${oid})`;
  const steps =
    data.steps === null ? [] : [`commits checked: ${data.steps.checked} of ${data.steps.total}`];
  return [
    `${data.operation}: ${side(data.revision)}; head: ${side(data.head)}`,
    data.reason === null ? data.status : `${data.status}: ${printable(data.reason)}`,
    ...steps,
    ...(data.commit === null ? [] : [`stops at: ${data.commit}`]),
    ...data.files.map((file) => `  ${printable(file.path)}: ${file.kinds.join(", ")}`)
  ];
}

export function createConflictsCommand(readVersion: ReadVersion = readGitVersion): Command {
  return {
    name: "conflicts",
    summary: "Would a merge, cherry-pick or rebase conflict, without changing anything",
    input: {
      repo: { type: "string", description: "A folder of the repository (default: here)" },
      revision: {
        type: "string",
        description: "What to merge or cherry-pick, or what to rebase onto"
      },
      operation: { type: "string", description: "merge (default), cherry-pick or rebase" },
      head: {
        type: "string",
        description: "The side that would change (default: HEAD)"
      }
    },
    positional: "revision",
    mcp: true,
    validate(input) {
      if (typeof input.revision !== "string") {
        throw new AgentError("bad_input", "conflicts needs a revision.");
      }
      operationOf(input.operation);
    },
    run: (context, input) => conflicts(readVersion, context, input),
    text
  };
}

export const conflictsCommand = createConflictsCommand();
