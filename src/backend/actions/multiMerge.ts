// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * Multi-merge: several sources merged into one target as a chain of
 * two-parent merges, oldest tip first, so the graph shows one diagonal
 * "ladder" of merges (maintainer request, `2026-12-05`).
 *
 * The chain is built off history. Each clean merge is computed with
 * `git merge-tree --write-tree` and written with `git commit-tree`, neither
 * of which touches a ref, the index or the working tree. Only the last step,
 * a fast-forward of the target to the chain's last merge, makes the chain
 * part of history, so until then nothing a user can see has changed and an
 * abort leaves no trace but unreachable objects for `git gc`.
 *
 * A conflicting merge stops the chain in the user's own working tree (MM2):
 * HEAD is detached at the stopped merge's first parent, `git merge` brings in
 * the second parent and leaves the conflict for Source Control and the merge
 * editor, and a record in the git dir lets Continue commit the resolution and
 * build the rest, or Abort restore the original checkout. See "Multi-merge" in
 * the knowledge base for the decisions (MM1–MM5) and the Git behavior this
 * relies on.
 *
 * In octopus mode (MM5) the chain is only scaffolding: its last merge holds
 * the tree of merging every commit, and one octopus merge with that tree and
 * the sorted commits as parents, oldest first, is what the target
 * fast-forwards to. Conflicts stop and resume exactly as in a chain.
 */

import * as fs from "node:fs";
import * as path from "node:path";
import type { SimpleGit } from "simple-git";

import {
  type MultiMergeOctopus,
  type MultiMergeStateFile,
  type MultiMergeTip,
  readMultiMergeState,
  removeMultiMergeState,
  writeMultiMergeState
} from "@/backend/multiMerge/state";
import { otherOperationOf, rebaseStateDirOf } from "@/backend/queries/operationState";
import { parseGitVersion, parseMergeTreeOutput } from "@/backend/queries/rebasePrediction";
import {
  type ActionPayload,
  type DateType,
  GIT_DATE_TYPES,
  GIT_MULTI_MERGE_MODES,
  type GitMultiMergeBranch,
  type GitMultiMergeSource
} from "@/backend/types";
import { resolveGitDirs } from "@/backend/utils/gitDirs";
import {
  type GitCommandRecorder,
  type GitExitResult,
  runGitAllowingExitCodes,
  runGitWithInput
} from "@/backend/utils/gitRunner";

const FULL_HASH = /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/;
const BRANCH_REF_PREFIX = "refs/heads/";
/** `merge-tree --write-tree` (Git 2.38) is the oldest feature the chain needs. */
const MIN_GIT = { major: 2, minor: 38 } as const;
/**
 * Every process runs in the C locale, without a terminal prompt and with an
 * editor that accepts what it is given, so no step can stop to ask.
 */
const GIT_ENV = {
  LC_ALL: "C",
  GIT_TERMINAL_PROMPT: "0",
  GIT_EDITOR: "true",
  GIT_MERGE_AUTOEDIT: "no"
} as const;

export type MultiMergeInput = ActionPayload<"multiMerge"> & {
  repo?: string | null;
  /** Resolved git binary path (`config.gitPath()`). */
  binary: string;
  /** Whether Git can build the chain; defaults to `git --version` >= 2.38. Injectable for tests. */
  checkSupport?: () => Promise<boolean>;
};

export type MultiMergeControlInput = { repo?: string | null; binary: string };

type Context = {
  git: SimpleGit;
  repo: string;
  gitDir: string;
  binary: string;
  record?: GitCommandRecorder;
};

/** What a chain needs to know besides its commits: where it ends, how it signs, what it builds. */
type ChainPlan = Pick<
  MultiMergeStateFile,
  "target" | "targetOld" | "origHead" | "sign" | "mode" | "reverseOctopus" | "octopus"
>;

type ChainResult =
  | { kind: "done"; head: string }
  | {
      kind: "conflict";
      head: string;
      current: MultiMergeTip;
      message: string;
      remaining: MultiMergeTip[];
      step: number;
      total: number;
    };

function requireValue(value: string | null | undefined, label: string): string {
  if (value === null || value === undefined || value.trim() === "") {
    throw new Error(`${label} is required.`);
  }
  return value;
}

function hasControlOrSpace(value: string): boolean {
  for (const char of value) {
    const code = char.codePointAt(0) ?? 0;
    if (code <= 0x20 || code === 0x7f) return true;
  }
  return false;
}

/** A branch name safe to put after `refs/heads/` or `refs/remotes/`; Git checks the rest. */
function validBranchName(name: string, label: string): string {
  if (name === "" || name.startsWith("-") || hasControlOrSpace(name)) {
    throw new Error(`${label} "${name}" is not a valid branch name.`);
  }
  return name;
}

function fullRef(branch: GitMultiMergeBranch): string {
  return `${branch.remote ? "refs/remotes/" : BRANCH_REF_PREFIX}${branch.name}`;
}

function createContext(
  git: SimpleGit,
  input: MultiMergeControlInput,
  record?: GitCommandRecorder
): Context {
  const repo = requireValue(input.repo, "Repository");
  const binary = requireValue(input.binary, "Git binary");
  return { git, repo, gitDir: resolveGitDirs(path.resolve(repo)).gitDir, binary, record };
}

function run(
  ctx: Context,
  label: string,
  args: string[],
  allowedExitCodes: readonly number[] = [],
  extraEnv?: Readonly<Record<string, string>>
): Promise<GitExitResult> {
  return runGitAllowingExitCodes(ctx.git, {
    label: `multiMerge.${label}`,
    kind: "action",
    args,
    repo: ctx.repo,
    binary: ctx.binary,
    env: extraEnv === undefined ? GIT_ENV : { ...GIT_ENV, ...extraEnv },
    record: ctx.record,
    allowedExitCodes
  });
}

async function output(
  ctx: Context,
  label: string,
  args: string[],
  extraEnv?: Readonly<Record<string, string>>
): Promise<string> {
  return (await run(ctx, label, args, [], extraEnv)).stdout;
}

/* Reads */

async function supportsChain(ctx: Context): Promise<boolean> {
  const version = parseGitVersion(await output(ctx, "version", ["--version"]));
  if (version === null) return false;
  return (
    version.major > MIN_GIT.major ||
    (version.major === MIN_GIT.major && version.minor >= MIN_GIT.minor)
  );
}

/** The commit `rev` names, or null when it names none. */
async function resolveCommit(ctx: Context, rev: string): Promise<string | null> {
  const result = await run(
    ctx,
    "resolve",
    ["rev-parse", "--verify", "--quiet", "--end-of-options", `${rev}^{commit}`],
    [1]
  );
  const hash = result.stdout.trim();
  return result.exitCode === 0 && FULL_HASH.test(hash) ? hash : null;
}

async function isAncestor(ctx: Context, ancestor: string, descendant: string): Promise<boolean> {
  const result = await run(
    ctx,
    "isAncestor",
    ["merge-base", "--is-ancestor", ancestor, descendant],
    [1]
  );
  return result.exitCode === 0;
}

/** The commits no other one of `hashes` reaches: duplicates and ancestors dropped (MM4). */
async function independentCommits(ctx: Context, hashes: string[]): Promise<Set<string>> {
  const stdout = await output(ctx, "independent", ["merge-base", "--independent", ...hashes]);
  return new Set(
    stdout
      .split("\n")
      .map((line) => line.trim())
      .filter((line) => FULL_HASH.test(line))
  );
}

async function readDates(
  ctx: Context,
  hashes: string[],
  dateType: DateType
): Promise<Map<string, number>> {
  const format = dateType === "Commit Date" ? "%H %ct" : "%H %at";
  const stdout = await output(ctx, "dates", [
    "log",
    "--no-walk=unsorted",
    "--no-show-signature",
    `--format=${format}`,
    ...hashes,
    "--"
  ]);
  const dates = new Map<string, number>();
  for (const line of stdout.split("\n")) {
    const [hash, seconds] = line.trim().split(" ");
    const value = Number.parseInt(seconds ?? "", 10);
    if (hash !== undefined && FULL_HASH.test(hash) && Number.isSafeInteger(value)) {
      dates.set(hash, value);
    }
  }
  return dates;
}

/** Whether `commit.gpgSign` asks for signed commits, which `commit-tree` does not honor itself. */
async function signsCommits(ctx: Context): Promise<boolean> {
  const result = await run(
    ctx,
    "signing",
    ["config", "--type=bool", "--get", "commit.gpgsign"],
    [1]
  );
  return result.exitCode === 0 && result.stdout.trim() === "true";
}

async function readHead(ctx: Context): Promise<{ branch: string | null; hash: string }> {
  const symbolic = await run(ctx, "head", ["symbolic-ref", "-q", "HEAD"], [1]);
  const ref = symbolic.exitCode === 0 ? symbolic.stdout.trim() : "";
  const branch = ref.startsWith(BRANCH_REF_PREFIX) ? ref.slice(BRANCH_REF_PREFIX.length) : null;
  const hash = await resolveCommit(ctx, "HEAD");
  if (hash === null) throw new Error("HEAD does not point at a commit yet.");
  return { branch, hash };
}

/** The worktree a local branch is checked out in, or "" when none has it. */
async function worktreeHolding(ctx: Context, branch: string): Promise<string> {
  return (
    await output(ctx, "worktree", [
      "for-each-ref",
      "--format=%(worktreepath)",
      `${BRANCH_REF_PREFIX}${branch}`
    ])
  ).trim();
}

async function hasTrackedChanges(ctx: Context): Promise<boolean> {
  const stdout = await output(ctx, "status", [
    "status",
    "--porcelain=v1",
    "--untracked-files=no",
    "-z"
  ]);
  return stdout !== "";
}

async function unmergedPaths(ctx: Context): Promise<string[]> {
  const stdout = await output(ctx, "unmerged", ["diff", "--name-only", "--diff-filter=U", "-z"]);
  return stdout.split("\0").filter((name) => name !== "");
}

async function parentsOf(ctx: Context, hash: string): Promise<string[]> {
  const stdout = await output(ctx, "parents", ["rev-list", "--parents", "-n", "1", hash]);
  return stdout.trim().split(" ").slice(1);
}

function readMergeHead(gitDir: string): string | null {
  try {
    const value = fs.readFileSync(path.join(gitDir, "MERGE_HEAD"), "utf8").split("\n")[0].trim();
    return FULL_HASH.test(value) ? value : null;
  } catch {
    return null;
  }
}

/* The chain */

function fetchHeadLine(tip: MultiMergeTip): string {
  switch (tip.kind) {
    case "branch":
    case "target":
      return `${tip.hash}\t\tbranch '${tip.name}' of .`;
    case "remote":
      return `${tip.hash}\t\tremote-tracking branch '${tip.name}' of .`;
    case "commit":
      return `${tip.hash}\t\tcommit '${tip.hash}'`;
  }
}

/**
 * The message `git merge` would write for merging `tips` into `target`,
 * from Git's own formatter, so `merge.log` and `merge.suppressDest` apply as
 * they would there.
 */
async function mergeMessage(ctx: Context, target: string, tips: MultiMergeTip[]): Promise<string> {
  const stdout = await runGitWithInput(ctx.git, {
    label: "multiMerge.message",
    kind: "action",
    args: ["fmt-merge-msg", "--into-name", target],
    repo: ctx.repo,
    binary: ctx.binary,
    input: `${tips.map(fetchHeadLine).join("\n")}\n`,
    record: ctx.record
  });
  return stdout.trimEnd();
}

async function mergeTree(
  ctx: Context,
  first: string,
  second: string
): Promise<{ tree: string; clean: boolean }> {
  const result = await run(
    ctx,
    "mergeTree",
    [
      "-c",
      "core.quotePath=false",
      "merge-tree",
      "--write-tree",
      "-z",
      "--name-only",
      "--no-messages",
      first,
      second
    ],
    [1]
  );
  const parsed = parseMergeTreeOutput(result.stdout, result.exitCode);
  if (parsed === null) throw new Error("Unexpected git merge-tree output.");
  return { tree: parsed.treeOid, clean: result.exitCode === 0 };
}

/** Writes a commit off history; `tree` may be any tree-ish, `<commit>^{tree}` included. */
async function commitTree(
  ctx: Context,
  tree: string,
  parents: readonly string[],
  message: string,
  sign: boolean
): Promise<string> {
  const args = ["commit-tree", ...parents.flatMap((parent) => ["-p", parent]), "-m", message];
  if (sign) args.push("-S");
  args.push(tree);
  const hash = (await output(ctx, "commitTree", args)).trim();
  if (!FULL_HASH.test(hash)) throw new Error("git commit-tree returned no commit.");
  return hash;
}

/**
 * Parent order for each step of the chain:
 * - `chain`: the next picked tip is parent 0 and the previous chain commit is
 *   parent 1, so each merge steps onto its own lane as a diagonal ladder.
 * - `lane`: the previous chain commit is parent 0 and the next picked tip is
 *   parent 1, stacking merges onto lane 0 like repeated merges into one branch.
 * - `octopus`: 3+-commit scaffolding keeps `[chainHead, tipHash]`; a two-commit
 *   octopus (`octopus === null`) uses `[chainHead, tipHash]` (oldest first) or
 *   `[tipHash, chainHead]` (newest first) when `reverseOctopus` is set.
 */
function mergeParents(
  plan: Pick<ChainPlan, "mode" | "octopus" | "reverseOctopus">,
  chainHead: string,
  tipHash: string
): [string, string] {
  if (plan.mode === "chain") return [tipHash, chainHead];
  if (plan.mode === "octopus" && plan.octopus === null && plan.reverseOctopus) {
    return [tipHash, chainHead];
  }
  return [chainHead, tipHash];
}

function stepNamedTips(
  plan: Pick<ChainPlan, "mode" | "octopus" | "reverseOctopus">,
  tip: MultiMergeTip,
  pendingFirst: MultiMergeTip | null
): MultiMergeTip[] {
  if (pendingFirst === null) return [tip];
  if (plan.mode === "octopus" && plan.octopus === null && plan.reverseOctopus) {
    return [tip, pendingFirst];
  }
  return [pendingFirst, tip];
}

/**
 * Merges the first of `tips` with `start.head`, off history, then each newer
 * tip with the resulting merge, and stops at the first that conflicts. It
 * recurses rather than loops because each merge feeds into the next: the steps
 * cannot run side by side. `pendingFirst` is the oldest source while it still
 * stands alone as the chain: the first merge then names both of its commits,
 * as `git merge a b` would. An octopus's scaffolding is not signed: nothing
 * will ever point at it.
 */
async function buildChain(
  ctx: Context,
  plan: ChainPlan,
  start: { head: string; step: number; total: number },
  tips: readonly MultiMergeTip[],
  pendingFirst: MultiMergeTip | null
): Promise<ChainResult> {
  const [tip, ...rest] = tips;
  if (tip === undefined) return { kind: "done", head: start.head };
  const step = start.step + 1;
  const message = await mergeMessage(ctx, plan.target, stepNamedTips(plan, tip, pendingFirst));
  const [firstParent, secondParent] = mergeParents(plan, start.head, tip.hash);
  const merged = await mergeTree(ctx, firstParent, secondParent);
  if (!merged.clean) {
    return {
      kind: "conflict",
      head: start.head,
      current: tip,
      message,
      remaining: rest,
      step,
      total: start.total
    };
  }
  const sign = plan.sign && plan.octopus === null;
  const head = await commitTree(ctx, merged.tree, [firstParent, secondParent], message, sign);
  return buildChain(ctx, plan, { head, step, total: start.total }, rest, null);
}

/**
 * The commit the target fast-forwards to once the chain is built: its last
 * merge, or in octopus mode one merge with that merge's tree and the sorted
 * commits as parents, oldest first (MM5).
 */
async function finalCommit(ctx: Context, plan: ChainPlan, head: string): Promise<string> {
  if (plan.octopus === null) return head;
  return commitTree(ctx, `${head}^{tree}`, plan.octopus.parents, plan.octopus.message, plan.sign);
}

/**
 * Makes the chain part of history: the one step a user can see. The target
 * must still be where it was when the multi-merge began. Checked out here,
 * it moves with `git merge --ff-only`, which refuses rather than overwrite
 * local changes; checked out nowhere, `update-ref` moves it only if it still
 * holds its old tip.
 */
async function fastForwardTarget(ctx: Context, plan: ChainPlan, final: string): Promise<void> {
  const current = await resolveCommit(ctx, `${BRANCH_REF_PREFIX}${plan.target}`);
  if (current !== plan.targetOld) {
    throw new Error(
      `"${plan.target}" moved while the multi-merge was running, so it was not fast-forwarded.`
    );
  }
  const head = await readHead(ctx);
  if (head.branch === plan.target) {
    await output(ctx, "fastForward", ["merge", "--ff-only", "--quiet", final], {
      GIT_REFLOG_ACTION: `multi-merge (${plan.mode})`
    });
    return;
  }
  if ((await worktreeHolding(ctx, plan.target)) !== "") {
    throw new Error(
      `"${plan.target}" is checked out in another worktree. Run the multi-merge there.`
    );
  }
  await output(ctx, "updateRef", [
    "update-ref",
    "-m",
    `multi-merge (${plan.mode}): fast-forward ${plan.target}`,
    `${BRANCH_REF_PREFIX}${plan.target}`,
    final,
    plan.targetOld
  ]);
}

async function isAtOrigHead(ctx: Context, origHead: ChainPlan["origHead"]): Promise<boolean> {
  const head = await readHead(ctx);
  if (origHead.branch !== null) return head.branch === origHead.branch;
  return head.branch === null && head.hash === origHead.hash;
}

async function restoreOrigHead(ctx: Context, origHead: ChainPlan["origHead"]): Promise<void> {
  if (await isAtOrigHead(ctx, origHead)) return;
  if (origHead.branch === null) {
    await output(ctx, "restore", ["checkout", "--quiet", "--detach", origHead.hash]);
  } else {
    await output(ctx, "restore", ["checkout", "--quiet", origHead.branch, "--"]);
  }
}

/**
 * Runs the stopped merge in the working tree, on a HEAD detached at its
 * first parent. Git usually stops with the conflict `merge-tree` predicted;
 * it may also finish (a recorded `rerere` resolution, for one), and then the
 * chain simply goes on from the merge it wrote.
 */
async function runConflictMerge(
  ctx: Context,
  state: MultiMergeStateFile,
  current: MultiMergeTip
): Promise<{ kind: "stopped" } | { kind: "merged"; head: string }> {
  const [firstParent, secondParent] = mergeParents(state, state.chainHead, current.hash);
  const result = await run(
    ctx,
    "merge",
    ["merge", "--no-ff", "--no-log", "-m", state.message, secondParent],
    [1]
  );
  if (readMergeHead(ctx.gitDir) !== null) return { kind: "stopped" };
  const head = await readHead(ctx);
  const parents = await parentsOf(ctx, head.hash);
  if (
    result.exitCode === 0 &&
    parents.length === 2 &&
    parents[0] === firstParent &&
    parents[1] === secondParent
  ) {
    return { kind: "merged", head: head.hash };
  }
  throw new Error(`git merge of ${current.name} neither merged nor stopped on a conflict.`);
}

/** Abandons a multi-merge as far as it can, for a failure in the step that entered it. */
async function unwindQuietly(ctx: Context, origHead: ChainPlan["origHead"]): Promise<void> {
  try {
    if (readMergeHead(ctx.gitDir) !== null) await output(ctx, "mergeAbort", ["merge", "--abort"]);
    await restoreOrigHead(ctx, origHead);
    removeMultiMergeState(ctx.gitDir);
  } catch {
    // The record stays, so the banner still offers Abort for what is left.
  }
}

/**
 * Stops the chain at a conflicting merge for the user to resolve (MM2). On
 * the multi-merge's first stop the working tree must hold no changes to
 * tracked files, because the conflict is laid out in it; a refusal there
 * still leaves nothing changed.
 */
async function stopAtConflict(
  ctx: Context,
  plan: ChainPlan,
  conflict: Extract<ChainResult, { kind: "conflict" }>,
  firstStop: boolean
): Promise<void> {
  if (firstStop && (await hasTrackedChanges(ctx))) {
    throw new Error(
      `Merging ${conflict.current.name} conflicts, and resolving a conflict needs a working ` +
        "tree without uncommitted changes to tracked files. Commit or stash them, then run the " +
        "multi-merge again. Nothing was changed."
    );
  }
  const state: MultiMergeStateFile = {
    version: 1,
    ...plan,
    phase: "conflict",
    chainHead: conflict.head,
    current: conflict.current,
    message: conflict.message,
    remaining: conflict.remaining,
    step: conflict.step,
    total: conflict.total
  };
  writeMultiMergeState(ctx.gitDir, state);
  const [firstParent] = mergeParents(plan, conflict.head, conflict.current.hash);
  let outcome: Awaited<ReturnType<typeof runConflictMerge>>;
  try {
    await output(ctx, "detach", ["checkout", "--quiet", "--detach", firstParent]);
    outcome = await runConflictMerge(ctx, state, conflict.current);
  } catch (error: unknown) {
    if (firstStop) await unwindQuietly(ctx, plan.origHead);
    throw error;
  }
  if (outcome.kind === "merged") await resumeChain(ctx, state, outcome.head);
}

/** Builds the rest of the chain after a resolved merge, and finishes it. */
async function resumeChain(ctx: Context, state: MultiMergeStateFile, head: string): Promise<void> {
  const result = await buildChain(
    ctx,
    state,
    { head, step: state.step, total: state.total },
    state.remaining,
    null
  );
  if (result.kind === "conflict") {
    await stopAtConflict(ctx, state, result, false);
    return;
  }
  const final = await finalCommit(ctx, state, result.head);
  writeMultiMergeState(ctx.gitDir, {
    ...state,
    phase: "finishing",
    chainHead: final,
    current: null,
    message: "",
    remaining: [],
    step: state.total
  });
  await finish(ctx, state, final);
}

/** Restores the original checkout, fast-forwards the target and forgets the record. */
async function finish(ctx: Context, plan: ChainPlan, final: string): Promise<void> {
  await restoreOrigHead(ctx, plan.origHead);
  await fastForwardTarget(ctx, plan, final);
  removeMultiMergeState(ctx.gitDir);
}

function assertNothingInProgress(gitDir: string): void {
  if (readMultiMergeState(gitDir) !== null) {
    throw new Error("A multi-merge is already in progress. Continue or abort it first.");
  }
  if (rebaseStateDirOf(gitDir) !== null) {
    throw new Error("A rebase is in progress. Finish or abort it first.");
  }
  const other = otherOperationOf(gitDir);
  if (other !== null) throw new Error(`A ${other} is in progress. Finish or abort it first.`);
}

async function resolveSource(ctx: Context, source: GitMultiMergeSource): Promise<MultiMergeTip> {
  if (source.kind === "branch") {
    const name = validBranchName(source.name, "Branch");
    const tip = await resolveCommit(ctx, fullRef(source));
    if (tip === null) throw new Error(`Branch "${name}" was not found.`);
    return { hash: tip, kind: source.remote ? "remote" : "branch", name };
  }
  if (!FULL_HASH.test(source.hash)) throw new Error(`"${source.hash}" is not a full commit hash.`);
  const hash = await resolveCommit(ctx, source.hash);
  if (hash === null) throw new Error(`Commit ${source.hash} was not found.`);
  // The branch only names the commit, and only while it still points at it.
  if (source.branch !== null) {
    const name = validBranchName(source.branch.name, "Branch");
    if ((await resolveCommit(ctx, fullRef(source.branch))) === hash) {
      return { hash, kind: source.branch.remote ? "remote" : "branch", name };
    }
  }
  return { hash, kind: "commit", name: hash };
}

/** Each distinct source commit once, in the order given; the reads run side by side. */
async function resolveSources(
  ctx: Context,
  sources: readonly GitMultiMergeSource[]
): Promise<MultiMergeTip[]> {
  const resolved = await Promise.all(sources.map((source) => resolveSource(ctx, source)));
  const seen = new Set<string>();
  return resolved.filter((tip) => {
    if (seen.has(tip.hash)) return false;
    seen.add(tip.hash);
    return true;
  });
}

async function sortOldestFirst(
  ctx: Context,
  tips: MultiMergeTip[],
  dateType: DateType
): Promise<MultiMergeTip[]> {
  const dates = await readDates(
    ctx,
    tips.map((tip) => tip.hash),
    dateType
  );
  const dateOf = (tip: MultiMergeTip) => dates.get(tip.hash) ?? 0;
  return [...tips].sort((a, b) => dateOf(a) - dateOf(b) || a.name.localeCompare(b.name));
}

/**
 * The commits the chain merges, oldest first: the sources no other source
 * contains and the target does not contain yet (MM4), plus the target's own
 * tip when no source contains it, so the final fast-forward can apply (MM1).
 */
async function planTips(
  ctx: Context,
  input: MultiMergeInput,
  target: string,
  targetOld: string
): Promise<MultiMergeTip[]> {
  const sources = await resolveSources(ctx, input.sources);
  if (sources.length === 0) throw new Error("Choose at least one branch or commit to merge.");
  const independent = await independentCommits(
    ctx,
    sources.map((tip) => tip.hash)
  );
  const candidates = sources.filter((tip) => independent.has(tip.hash));
  const alreadyMerged = await Promise.all(
    candidates.map((tip) => isAncestor(ctx, tip.hash, targetOld))
  );
  const tips = candidates.filter((_tip, index) => !alreadyMerged[index]);
  if (tips.length === 0) {
    throw new Error(`Everything selected is already merged into "${target}".`);
  }
  const containsTarget = await Promise.all(tips.map((tip) => isAncestor(ctx, targetOld, tip.hash)));
  if (!containsTarget.includes(true)) tips.push({ hash: targetOld, kind: "target", name: target });
  return sortOldestFirst(ctx, tips, input.dateType);
}

/**
 * The octopus merge to write in octopus mode (MM5): every planned commit as
 * a parent, oldest first (or newest first when `reverseOctopus` is set), and
 * the message `git merge` would give merging all but the target's own tip. Two
 * commits make an ordinary merge, which the chain writes as is, and one makes
 * a plain fast-forward: null for both.
 */
async function planOctopus(
  ctx: Context,
  input: MultiMergeInput,
  target: string,
  tips: readonly MultiMergeTip[],
  reverseOctopus: boolean
): Promise<MultiMergeOctopus | null> {
  if (input.mode !== "octopus" || tips.length < 3) return null;
  const ordered = reverseOctopus ? [...tips].reverse() : tips;
  const named = ordered.filter((tip) => tip.kind !== "target");
  return {
    parents: ordered.map((tip) => tip.hash),
    message: await mergeMessage(ctx, target, named)
  };
}

/**
 * Starts a multi-merge: plans the chain, builds it off history and, when no
 * merge conflicts, fast-forwards the target. A conflict stops the chain for
 * the user (MM2) and returns; the banner takes it from there. Any failure
 * before that stop leaves the repository exactly as it was.
 */
export async function startMultiMerge(
  git: SimpleGit,
  input: MultiMergeInput,
  record?: GitCommandRecorder
): Promise<void> {
  const ctx = createContext(git, input, record);
  const target = validBranchName(requireValue(input.target, "Target branch"), "Target branch");
  if (!GIT_MULTI_MERGE_MODES.includes(input.mode)) {
    throw new Error(`"${String(input.mode)}" is not a multi-merge mode.`);
  }
  if (!GIT_DATE_TYPES.includes(input.dateType)) {
    throw new Error(`"${String(input.dateType)}" is not a date to sort by.`);
  }
  const supported = await (input.checkSupport ?? (() => supportsChain(ctx)))();
  if (!supported) throw new Error("Multi-merge needs Git 2.38 or newer.");
  assertNothingInProgress(ctx.gitDir);

  const targetOld = await resolveCommit(ctx, `${BRANCH_REF_PREFIX}${target}`);
  if (targetOld === null) throw new Error(`Branch "${target}" was not found.`);
  const origHead = await readHead(ctx);
  if (origHead.branch !== target && (await worktreeHolding(ctx, target)) !== "") {
    throw new Error(`"${target}" is checked out in another worktree. Run the multi-merge there.`);
  }

  const tips = await planTips(ctx, input, target, targetOld);
  const reverseOctopus = input.mode === "octopus" && input.reverseOctopus === true;
  const plan: ChainPlan = {
    target,
    targetOld,
    origHead,
    sign: await signsCommits(ctx),
    mode: input.mode,
    reverseOctopus,
    octopus: await planOctopus(ctx, input, target, tips, reverseOctopus)
  };
  const [first, ...rest] = tips;
  const result = await buildChain(
    ctx,
    plan,
    { head: first.hash, step: 0, total: rest.length },
    rest,
    first.kind === "target" ? null : first
  );
  if (result.kind === "done") {
    await fastForwardTarget(ctx, plan, await finalCommit(ctx, plan, result.head));
    return;
  }
  await stopAtConflict(ctx, plan, result, true);
}

/**
 * The merge the user resolved, as a commit: committed here when Git's merge
 * is still open, or found at HEAD when the user committed it themselves. A
 * merge the user aborted by hand is run again, which may stop again (null).
 */
async function resolvedMerge(
  ctx: Context,
  state: MultiMergeStateFile,
  current: MultiMergeTip
): Promise<string | null> {
  const [firstParent, secondParent] = mergeParents(state, state.chainHead, current.hash);
  const mergeHead = readMergeHead(ctx.gitDir);
  if (mergeHead !== null) {
    if (mergeHead !== secondParent) {
      throw new Error("Another merge is in progress in this worktree. Finish or abort it first.");
    }
    if ((await unmergedPaths(ctx)).length > 0) {
      throw new Error(
        "Unmerged paths remain. Resolve the conflicts and stage the files before continuing."
      );
    }
    await output(ctx, "commit", ["commit", "--no-edit", "--quiet"]);
    return (await readHead(ctx)).hash;
  }
  const head = await readHead(ctx);
  const parents = await parentsOf(ctx, head.hash);
  if (parents.length === 2 && parents[0] === firstParent && parents[1] === secondParent) {
    return head.hash;
  }
  if (head.branch === null && head.hash === firstParent) {
    const outcome = await runConflictMerge(ctx, state, current);
    return outcome.kind === "stopped" ? null : outcome.head;
  }
  throw new Error(
    "HEAD moved since the multi-merge stopped, so it cannot tell which merge to continue " +
      "from. Abort the multi-merge to restore the original checkout."
  );
}

/** Continue: commits the resolved merge and builds the rest of the chain, or retries the fast-forward. */
export async function continueMultiMerge(
  git: SimpleGit,
  input: MultiMergeControlInput,
  record?: GitCommandRecorder
): Promise<void> {
  const ctx = createContext(git, input, record);
  const state = readMultiMergeState(ctx.gitDir);
  if (state === null) throw new Error("No multi-merge is in progress.");
  if (state.current === null) {
    await finish(ctx, state, state.chainHead);
    return;
  }
  const head = await resolvedMerge(ctx, state, state.current);
  if (head === null) return;
  if (await hasTrackedChanges(ctx)) {
    throw new Error(
      "Uncommitted changes remain in the working tree. Commit, stash or discard them, then " +
        "continue."
    );
  }
  await resumeChain(ctx, state, head);
}

/** Abort: drops the open merge, restores the original checkout and forgets the chain. */
export async function abortMultiMerge(
  git: SimpleGit,
  input: MultiMergeControlInput,
  record?: GitCommandRecorder
): Promise<void> {
  const ctx = createContext(git, input, record);
  const state = readMultiMergeState(ctx.gitDir);
  if (state === null) throw new Error("No multi-merge is in progress.");
  if (readMergeHead(ctx.gitDir) !== null) await output(ctx, "mergeAbort", ["merge", "--abort"]);
  await restoreOrigHead(ctx, state.origHead);
  removeMultiMergeState(ctx.gitDir);
}
