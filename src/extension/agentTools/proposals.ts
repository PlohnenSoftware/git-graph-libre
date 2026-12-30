// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * The window's desk for what agents propose: rebases in the rebase editor
 * and commits in their own dialog. It takes one proposal at a time of
 * either kind, checks it against what Git says in this window, and shows
 * it. Only {@link Proposals.start} and `startCommit` write. They are
 * called for the person's click and for nothing else; no request of the
 * channel leads there.
 */

import { randomBytes } from "node:crypto";

import type {
  OutcomeAnswer,
  OutcomeRequest,
  Refusal,
  Refused,
  ShownAnswer
} from "@/agent/channel/protocol";
import { readOperation } from "@/agent/commands/briefSections";
import {
  createAgentGit,
  GIT_TIMEOUT_MS,
  hardenedArgs,
  hardenedEnvironment,
  resolveGitBinary
} from "@/agent/git";
import { checkStep, type Step } from "@/agent/policyCheck";
import {
  type Base,
  type CommitFile,
  type CommitProposal,
  type CommitStartRefusal,
  changedPlace,
  commitBasesMatch,
  commitIndexConflict,
  keepsCommits,
  MAX_ENTRIES,
  type Place,
  parseCommitMessage,
  parseEntries,
  type RebaseProposal,
  readHeadEntries,
  readPlace,
  type StartRefusal
} from "@/agent/proposal";
import { resolveRepo } from "@/agent/repo";
import { isTrusted } from "@/agent/trust";
import {
  type CommitProposalResult,
  CommitRefusalError,
  checkCommitPatch,
  hooksForbidCommit,
  parseStage,
  runCommitProposal
} from "@/backend/actions/commitProposal";
import {
  type InteractiveRebaseResult,
  runInteractiveRebase
} from "@/backend/actions/rebaseInteractive";
import { createSimpleGit } from "@/backend/gitClient";
import {
  DEFAULT_PREDICTION_PROBE_LIMIT,
  type HardenedPredictionGit,
  predictRebaseConflicts
} from "@/backend/queries/rebasePrediction";
import { loadRebaseRange } from "@/backend/queries/rebaseRange";
import { type TodoEntry, type TodoRunOutcome, validateTodo } from "@/backend/rebase/todo";
import type {
  GitRebasePredictionEntry,
  GitRebasePredictionResult,
  GitRebaseRangeCommit,
  GitRebaseRangeResult
} from "@/backend/types";
import {
  GitCommandError,
  type GitCommandRecorder,
  runGitWithTimeout
} from "@/backend/utils/gitRunner";
import * as l10n from "@/l10n";
import type { ProposedCommit, ProposedRebase } from "@/types";

import type { ProposalDesk } from "./channelServer";
import { foldersOf, type WorktreeFolders } from "./worktreeFolders";

/** After the person closed a proposal, no other one comes up for this long. */
export const PAUSE_MS = 30_000;
/** At most this many come up in {@link SHOWN_MS}, whatever the person does with them. */
export const MAX_SHOWN = 5;
export const SHOWN_MS = 10 * 60_000;
/** How long the graph may take to open and say that the plan is on the screen. */
const DISPLAY_MS = 10_000;
/** Settled proposals whose outcome can still be asked for. */
const MAX_OUTCOMES = 20;

/** What the graph does for a proposal. */
export type ProposalView = {
  /** Hands the plan to the graph, which is opened if needed. False when none can show it. */
  show: (proposal: ProposedRebase) => boolean;
  /** Hands a proposed commit to the graph. False when none can show it. */
  showCommit: (proposal: ProposedCommit) => boolean;
  /** Brings the graph to the front and leaves the keyboard focus where it is. */
  reveal: () => void;
  /** Takes the plan off the screen and says why. */
  close: (id: string, reason: string) => void;
  /** Takes a proposed commit off the screen and says why. */
  closeCommit: (id: string, reason: string) => void;
  /** Switches the graph to a worktree. */
  focusRepository: (repo: string) => void;
  /** Tells the person about a commit that was made with more to check. */
  warnCommit?: (message: string) => void;
};

export type ProposalDeps = {
  enabled: () => boolean;
  workspaceTrusted: () => boolean;
  /** Folders of the repositories this window knows. */
  repositories: () => string[];
  gitPath: () => string;
  view: ProposalView;
  record?: GitCommandRecorder;
  log: (line: string) => void;
  displayMs?: number;
};

/** What the page sends with the person's click. The rest comes from the desk's own record. */
export type StartChoice = { entries: unknown; edited: boolean; autostash: boolean };

/** What the commit dialog sends with the click: the message as left, never the hunks. */
export type CommitChoice = { message: unknown; edited: boolean };

type Plan = {
  repo: string;
  folders: WorktreeFolders;
  base: Base;
  head: string;
  place: Place;
  rangeHashes: string[];
  /** The range as it was shown, so a changed view of it at the click is noticed. */
  rangeCommits: GitRebaseRangeCommit[];
  /** The merge commits of the range, which a plan may only drop. */
  mergeHashes: string[];
  /** What started a comment line when the combined messages were shown. */
  commentPrefix: string;
};

type Turn = {
  readonly id: string;
  readonly commonDir: string;
  phase: "checking" | "opening" | "shown" | "starting";
  plan?: Plan;
  /** Ends the wait for the graph while the phase is `opening`. */
  settle?: (result: "shown" | Refusal) => void;
};

type CommitPlan = {
  repo: string;
  folders: WorktreeFolders;
  head: string | null;
  branch: string | null;
  message: string;
  files: CommitFile[];
  /** Git's own diff of the tree the hunks make: what the dialog shows. */
  shown: CommitFile[];
  /** That tree, compared again at the click. */
  tree: string;
};

type CommitTurn = {
  readonly id: string;
  readonly commonDir: string;
  phase: "checking" | "opening" | "shown" | "starting";
  plan?: CommitPlan;
  settle?: (result: "shown" | Refusal) => void;
};

const OUTCOME_STATES: Readonly<Record<TodoRunOutcome, OutcomeAnswer["state"]>> = {
  completed: "completed",
  "paused-edit": "stopped",
  "paused-conflict": "stopped",
  // Git refused the todo and left its state behind, so the person still has
  // a rebase in progress to continue or abort: that is stopped, not failed.
  "invalid-todo": "stopped",
  failed: "failed"
};

/** A merge commit a plan keeps in any way but dropping it, which no proposed rebase runs. */
function keepsMerge(
  entries: readonly { action: string; hash: string }[],
  mergeHashes: readonly string[]
): boolean {
  const merges = new Set(mergeHashes);
  return entries.some((entry) => entry.action !== "drop" && merges.has(entry.hash));
}

/**
 * Whether the range still reads as it was shown. A `git replace` made since
 * changes messages, parents or files while every ref stays where it was, so
 * the commits themselves are compared, not only their hashes in order.
 */
function sameRangeCommits(
  recorded: readonly GitRebaseRangeCommit[],
  now: readonly GitRebaseRangeCommit[]
): boolean {
  const key = (commit: GitRebaseRangeCommit) =>
    JSON.stringify([
      commit.hash,
      commit.parents,
      commit.tree,
      commit.author,
      commit.email,
      commit.subject,
      commit.body,
      commit.fullMessage
    ]);
  return recorded.map(key).join("\n") === now.map(key).join("\n");
}

function sameFolders(one: WorktreeFolders | null, other: WorktreeFolders): boolean {
  return (
    one?.root === other.root && one.gitDir === other.gitDir && one.commonDir === other.commonDir
  );
}

function commitRefusalText(reason: CommitStartRefusal): string {
  switch (reason) {
    case "gone":
      return l10n.t("agentTools.commitProposal.gone");
    case "trust":
      return l10n.t("agentTools.commitProposal.trust");
    case "policy":
      return l10n.t("agentTools.commitProposal.policy");
    case "worktree":
      return l10n.t("agentTools.commitProposal.worktree");
    case "operation":
      return l10n.t("rebase.preflightInProgress");
    case "head":
      return l10n.t("agentTools.commitProposal.head");
    case "branch":
      return l10n.t("agentTools.commitProposal.branch");
    case "file":
      return l10n.t("agentTools.commitProposal.file");
    case "staged":
      return l10n.t("agentTools.commitProposal.staged");
    case "hooks":
      return l10n.t("agentTools.commitProposal.hooks");
    case "patch":
      return l10n.t("agentTools.commitProposal.patch");
    case "message":
      return l10n.t("agentTools.commitProposal.message");
    case "failed":
      return l10n.t("agentTools.commitProposal.failed");
  }
}

function startRefusalText(reason: StartRefusal): string {
  switch (reason) {
    case "gone":
      return l10n.t("agentTools.proposal.gone");
    case "trust":
      return l10n.t("agentTools.proposal.trust");
    case "policy":
      return l10n.t("agentTools.proposal.policy");
    case "worktree":
      return l10n.t("agentTools.proposal.worktree");
    case "operation":
      return l10n.t("rebase.preflightInProgress");
    case "elsewhere":
      return l10n.t("rebase.preflightUsedElsewhere");
    case "uncommitted":
      return l10n.t("agentTools.proposal.uncommitted");
    case "plan":
      return l10n.t("agentTools.proposal.plan");
    case "range":
      return l10n.t("agentTools.proposal.range");
    case "head":
      return l10n.t("agentTools.proposal.head");
    case "branch":
      return l10n.t("agentTools.proposal.branch");
    case "base":
      return l10n.t("agentTools.proposal.base");
    case "upstream":
      return l10n.t("agentTools.proposal.upstream");
    case "failed":
      return l10n.t("agentTools.proposal.failed");
  }
}

export function createProposals(deps: ProposalDeps) {
  let turn: Turn | null = null;
  let commitTurn: CommitTurn | null = null;
  let shownAt: number[] = [];
  let pausedUntil = 0;
  const outcomes = new Map<string, OutcomeAnswer & { commonDir: string }>();

  const refuse = (refused: Refusal): Refused => ({ refused });
  const canBeOn = () => deps.enabled() && deps.workspaceTrusted();

  /**
   * Whether an agent may propose something about this repository. Asked when a
   * proposal arrives and again at the click. The safety policy (AT10) is asked
   * beside it, in {@link policyRefusal}, and nowhere else.
   */
  const permitted = (commonDir: string) => canBeOn() && isTrusted(commonDir);

  function mayShow(): boolean {
    const now = Date.now();
    shownAt = shownAt.filter((time) => now - time < SHOWN_MS);
    return now >= pausedUntil && shownAt.length < MAX_SHOWN;
  }

  function note(mine: { id: string; commonDir: string }, outcome: OutcomeAnswer): void {
    outcomes.set(mine.id, { ...outcome, commonDir: mine.commonDir });
    const [oldest] = outcomes.keys();
    if (outcomes.size > MAX_OUTCOMES) outcomes.delete(oldest);
    deps.log(`[agentTools] proposal ${mine.id}: ${outcome.state} ${outcome.reason ?? ""}`.trim());
  }

  function end(mine: Turn, outcome: OutcomeAnswer): void {
    note(mine, outcome);
    if (turn === mine) turn = null;
  }

  function endUnstarted(mine: Turn, state: "closed" | "withdrawn"): void {
    end(mine, { state, reason: null, edited: false, commit: null });
    pausedUntil = Date.now() + PAUSE_MS;
  }

  function endCommit(mine: CommitTurn, outcome: OutcomeAnswer): void {
    note(mine, outcome);
    if (commitTurn === mine) commitTurn = null;
  }

  function endCommitUnstarted(mine: CommitTurn, state: "closed" | "withdrawn"): void {
    endCommit(mine, { state, reason: null, edited: false, commit: null });
    pausedUntil = Date.now() + PAUSE_MS;
  }

  /**
   * The agent reads' hardened, time-limited Git, so that a plan that was merely
   * shown writes nothing (no index refresh), starts no program of the
   * repository (no fsmonitor, no hooks) and fetches nothing.
   */
  function hardenedGit(repo: string): HardenedPredictionGit {
    return (args, label, extraEnv = {}) =>
      runGitWithTimeout({
        label,
        kind: "query",
        args: hardenedArgs(args),
        repo,
        binary: resolveGitBinary(deps.gitPath()),
        timeoutMs: GIT_TIMEOUT_MS,
        extraEnv: { ...hardenedEnvironment(), ...extraEnv },
        record: deps.record
      });
  }

  const plainGit = (repo: string) =>
    createSimpleGit({ baseDir: repo, binary: deps.gitPath(), trimmed: false });

  /** Only the worktree list goes through the plain client, which runs no program for it. */
  function readRange(repo: string, base: Base): Promise<GitRebaseRangeResult> {
    return loadRebaseRange(plainGit(repo), {
      repo,
      base: base.commit,
      recordGitCommand: deps.record,
      runRead: hardenedGit(repo)
    });
  }

  /**
   * Whether the plan on the screen would stop on a conflict. As for the click,
   * worktree and base come from the desk's own record.
   */
  async function predict(
    id: string,
    entries: readonly GitRebasePredictionEntry[]
  ): Promise<GitRebasePredictionResult> {
    const plan = turn?.id === id ? turn.plan : undefined;
    if (plan === undefined) {
      const message = startRefusalText("gone");
      return {
        status: "error",
        conflictHash: null,
        conflictFiles: [],
        probedCount: 0,
        totalSteps: 0,
        probeLimit: DEFAULT_PREDICTION_PROBE_LIMIT,
        error: { message, stderr: null, exitCode: null, task: null }
      };
    }
    const { repo, base } = plan;
    return await predictRebaseConflicts(plainGit(repo), {
      repo,
      base: base.commit,
      entries,
      binary: deps.gitPath(),
      hardenedGit: hardenedGit(repo)
    });
  }

  /** How many commits the range holds, counted before any of it is read. */
  async function countRange(repo: string, base: Base, tip: string): Promise<number | null> {
    const git = createAgentGit(resolveGitBinary(deps.gitPath()), repo);
    const output = await git([
      "rev-list",
      "--count",
      "--end-of-options",
      base.commit === null ? tip : `${base.commit}..${tip}`,
      "--"
    ]);
    const count = Number(output.trim());
    return Number.isSafeInteger(count) && count >= 0 ? count : null;
  }

  const placeOf = (repo: string, base: Base) =>
    readPlace(createAgentGit(resolveGitBinary(deps.gitPath()), repo), base);

  /**
   * The safety policy (AT10) on this plan, judged by `checkStep` on the
   * window's own reads. Asked when a plan arrives and again at the click,
   * with the entries as the person left them. Only `policyAllows` gates:
   * cautions still go to the person, whose click decides. An error refuses.
   */
  async function policyRefusal(
    repo: string,
    commonDir: string,
    base: Base,
    entries: readonly TodoEntry[],
    rangeCommits: readonly GitRebaseRangeCommit[]
  ): Promise<"policy" | "failed" | null> {
    try {
      const binary = resolveGitBinary(deps.gitPath());
      const agentRepo = await resolveRepo(repo, binary);
      if (agentRepo.bare || agentRepo.commonDir !== commonDir) return "failed";
      const forceRebase = !keepsCommits(entries, rangeCommits, base.commit);
      // The run replaces Git's todo and passes `-c rebase.updateRefs=false`,
      // so no other branch moves along, whatever the repository configures.
      const facts = { forceRebase, updateRefs: false } as const;
      const step: Step =
        base.commit === null
          ? { operation: "rebase", root: true, ...facts }
          : { operation: "rebase", target: base.commit, ...facts };
      const checked = await checkStep(binary, agentRepo, step);
      if (checked.policyAllows) return null;
      const rules = [...new Set(checked.reasons.map((reason) => reason.rule))].join(", ");
      deps.log(`[agentTools] a proposal was refused by the safety policy: ${rules}`);
      return "policy";
    } catch (error: unknown) {
      deps.log(`[agentTools] a proposal could not be checked for policy: ${String(error)}`);
      return "failed";
    }
  }

  /** The sender's claims against this window's own reads. */
  async function check(
    proposal: RebaseProposal
  ): Promise<{ plan: Plan; range: GitRebaseRangeResult } | Refusal> {
    const known = deps.repositories();
    const found = await Promise.all(known.map(foldersOf));
    const at = found.findIndex(
      (one) => one?.root === proposal.worktree && one.commonDir === proposal.commonDir
    );
    const folders = found[at];
    if (!folders) return "worktree";
    const repo = known[at];
    const base = { commit: proposal.base, ref: proposal.baseRef };
    const place = await placeOf(repo, base);
    const { upstream } = place;
    const { head, branch } = proposal;
    if (changedPlace({ head, branch, base: base.commit, upstream }, place) !== null) {
      return "changed";
    }
    // Counted first, so a plan over a huge history is refused without
    // reading every commit message of it into the window.
    const counted = await countRange(repo, base, head);
    if (counted === null) return "failed";
    if (counted !== proposal.entries.length) return "plan";
    const range = await readRange(repo, base);
    if (range.error !== null) return "failed";
    if (range.inProgress) return "operation";
    if (range.alreadyUsedElsewhere === true) return "elsewhere";
    const rangeHashes = range.commits.map((commit) => commit.hash);
    if (!validateTodo(proposal.entries, rangeHashes, base.commit ?? "").ok) return "plan";
    const rangeCommits = range.commits;
    const mergeHashes = rangeCommits
      .filter((commit) => commit.isMerge)
      .map((commit) => commit.hash);
    if (keepsMerge(proposal.entries, mergeHashes)) return "plan";
    const refusedByPolicy = await policyRefusal(
      repo,
      folders.commonDir,
      base,
      proposal.entries,
      rangeCommits
    );
    if (refusedByPolicy !== null) return refusedByPolicy;
    const { commentPrefix = "#" } = range;
    const places = { repo, folders, base, head, place };
    return { plan: { ...places, rangeHashes, rangeCommits, mergeHashes, commentPrefix }, range };
  }

  function show(mine: Turn, message: ProposedRebase): Promise<"shown" | Refusal> {
    if (!deps.view.show(message)) return Promise.resolve("display");
    mine.phase = "opening";
    return new Promise((resolve) => {
      const timer = setTimeout(() => {
        deps.view.close(mine.id, "");
        mine.settle?.("display");
      }, deps.displayMs ?? DISPLAY_MS);
      mine.settle = (result) => {
        clearTimeout(timer);
        mine.settle = undefined;
        resolve(result);
      };
    });
  }

  async function take(
    mine: Turn,
    proposal: RebaseProposal,
    hungUp: () => boolean
  ): Promise<ShownAnswer | Refused> {
    const checked = await check(proposal);
    if (typeof checked === "string") return refuse(checked);
    // The setting may have been turned off meanwhile.
    if (turn !== mine || !permitted(mine.commonDir)) return refuse("trust");
    // Nobody would learn that it is on the screen.
    if (hungUp()) return refuse("display");
    const { plan, range } = checked;
    mine.plan = plan;
    const result = await show(mine, {
      id: mine.id,
      repo: plan.repo,
      worktree: plan.folders.root,
      base: plan.base.commit,
      baseRef: plan.base.ref,
      entries: proposal.entries,
      range
    });
    if (result === "shown") return { id: mine.id, uncommittedChanges: range.dirty };
    // Opening the graph counts toward the limit even when the plan never
    // came up, so repeated proposals cannot keep reopening a tab that the
    // person keeps closing.
    if (result === "display") shownAt.push(Date.now());
    return refuse(result);
  }

  async function propose(
    proposal: RebaseProposal,
    hungUp: () => boolean
  ): Promise<ShownAnswer | Refused> {
    if (turn !== null || commitTurn !== null) return refuse("busy");
    if (!permitted(proposal.commonDir)) return refuse("trust");
    if (!mayShow()) return refuse("pause");
    const { commonDir } = proposal;
    const mine: Turn = { id: randomBytes(8).toString("hex"), commonDir, phase: "checking" };
    // Taken before the first wait, so that a second one can't slip in.
    turn = mine;
    try {
      return await take(mine, proposal, hungUp);
    } catch (error: unknown) {
      deps.log(`[agentTools] a proposal could not be checked: ${String(error)}`);
      return refuse("failed");
    } finally {
      // Shown, it stays until it is closed or started.
      if (turn === mine && (mine.phase === "checking" || mine.phase === "opening")) turn = null;
    }
  }

  /** Whether the plan's folder no longer holds its worktree in this window. */
  async function worktreeGone(plan: Plan): Promise<boolean> {
    const { repo, folders } = plan;
    return !deps.repositories().includes(repo) || !sameFolders(await foldersOf(repo), folders);
  }

  /** Reads everything again. HEAD and the refs come last, to be as fresh as can be. */
  async function changedSince(plan: Plan, autostash: boolean): Promise<StartRefusal | null> {
    const { repo, base } = plan;
    if (await worktreeGone(plan)) return "worktree";
    const counted = await countRange(repo, base, "HEAD");
    if (counted === null) return "failed";
    if (counted > MAX_ENTRIES) {
      return changedPlace(plan.place, await placeOf(repo, base)) ?? "failed";
    }
    const range = await readRange(repo, base);
    if (range.error !== null) return "failed";
    if (range.inProgress) return "operation";
    if (range.alreadyUsedElsewhere === true) return "elsewhere";
    if (range.dirty && !autostash) return "uncommitted";
    const rangeChanged = !sameRangeCommits(plan.rangeCommits, range.commits);
    // A moved HEAD or ref changes the range too; its own reason is the plainer one.
    return changedPlace(plan.place, await placeOf(repo, base)) ?? (rangeChanged ? "range" : null);
  }

  /** The person's click. Throws the reason when nothing is started. */
  async function start(id: string, choice: StartChoice): Promise<InteractiveRebaseResult> {
    const mine = turn;
    if (mine?.id !== id || mine.plan === undefined || mine.phase !== "shown") {
      throw new Error(startRefusalText("gone"));
    }
    const { plan } = mine;
    const { edited, autostash } = choice;
    // From here on the number starts nothing any more, whatever happens.
    mine.phase = "starting";
    const refuseClick = (reason: StartRefusal): Error => {
      end(mine, { state: "refused", reason, edited, commit: null });
      return new Error(startRefusalText(reason));
    };

    // The order is the safety: each wait comes before the checks it could
    // outdate. The policy check reads Git in this folder for about a second,
    // so the folder has to still hold the plan's worktree before it is asked
    // — a repository that took the folder's place is refused, not judged —
    // and the place is read again after it, worktree included. Permission —
    // read without waiting — is last, with nothing between it and the run.
    const entries = parseEntries(choice.entries);
    if (typeof entries === "string") throw refuseClick("failed");
    if (keepsMerge(entries, plan.mergeHashes)) throw refuseClick("plan");
    let gone: boolean;
    try {
      gone = await worktreeGone(plan);
    } catch (error: unknown) {
      deps.log(`[agentTools] a proposal could not be checked again: ${String(error)}`);
      throw refuseClick("failed");
    }
    if (gone) throw refuseClick("worktree");
    const refusedByPolicy = await policyRefusal(
      plan.repo,
      mine.commonDir,
      plan.base,
      entries,
      plan.rangeCommits
    );
    if (refusedByPolicy !== null) throw refuseClick(refusedByPolicy);
    let changed: StartRefusal | null;
    try {
      changed = await changedSince(plan, autostash);
    } catch (error: unknown) {
      deps.log(`[agentTools] a proposal could not be checked again: ${String(error)}`);
      changed = "failed";
    }
    if (changed !== null) throw refuseClick(changed);
    if (!permitted(mine.commonDir)) throw refuseClick("trust");

    note(mine, { state: "started", reason: null, edited, commit: null });
    let outcome: OutcomeAnswer = { state: "failed", reason: null, edited, commit: null };
    try {
      deps.view.focusRepository(plan.repo);
      const binary = deps.gitPath();
      const result = await runInteractiveRebase(
        createSimpleGit({ baseDir: plan.repo, binary }),
        {
          repo: plan.repo,
          binary,
          base: plan.base.commit,
          entries,
          rangeHashes: plan.rangeHashes,
          proposed: {
            head: plan.head,
            branch: plan.place.branch,
            commentPrefix: plan.commentPrefix
          },
          // Never left to `rebase.autoStash`: the person has been asked.
          autostash
        },
        deps.record
      );
      const state =
        result.autostashConflict === true ? "autostashConflict" : OUTCOME_STATES[result.outcome];
      outcome = { ...outcome, state };
      // Something moved after the last check, and Git was kept from starting.
      const moved =
        state === "failed" ? changedPlace(plan.place, await placeOf(plan.repo, plan.base)) : null;
      if (moved === "head" || moved === "branch") {
        outcome = { state: "refused", reason: moved, edited, commit: null };
        throw new Error(startRefusalText(moved));
      }
      return result;
    } finally {
      end(mine, outcome);
    }
  }

  // ---- Proposed commits ----------------------------------------------------

  /** The commit reads, all on the real objects: replace refs are ignored. */
  const agentGitOf = (repo: string) => {
    const base = createAgentGit(resolveGitBinary(deps.gitPath()), repo);
    return (args: readonly string[]) => base(["--no-replace-objects", ...args]);
  };

  const commitPlaceOf = (repo: string) => readPlace(agentGitOf(repo), { commit: null, ref: null });

  /**
   * The AT10 policy for a commit here. An error is a refusal, as `check`
   * promises anything that carries a step out.
   */
  async function policyAllowsCommit(folders: WorktreeFolders): Promise<boolean> {
    try {
      const checked = await checkStep(
        resolveGitBinary(deps.gitPath()),
        { root: folders.root, gitDir: folders.gitDir, commonDir: folders.commonDir, bare: false },
        { operation: "commit", proposed: true }
      );
      return checked.policyAllows;
    } catch (error: unknown) {
      deps.log(`[agentTools] a commit proposal's policy could not be checked: ${String(error)}`);
      return false;
    }
  }

  /** Whether the work tree holds uncommitted work, read without writing. */
  async function isDirty(repo: string): Promise<boolean> {
    const output = await hardenedGit(repo)(["status", "--porcelain"], "proposal.commitStatus", {
      GIT_NO_REPLACE_OBJECTS: "1"
    });
    return output.split("\n").some((line) => line !== "");
  }

  /** The sender's claims for a commit against this window's own reads. */
  async function checkCommit(
    proposal: CommitProposal
  ): Promise<{ plan: CommitPlan; dirty: boolean } | Refusal> {
    const known = deps.repositories();
    const found = await Promise.all(known.map(foldersOf));
    const at = found.findIndex(
      (one) => one?.root === proposal.worktree && one.commonDir === proposal.commonDir
    );
    const folders = found[at];
    if (!folders) return "worktree";
    const repo = known[at];
    if (readOperation(folders.gitDir) !== null) return "operation";
    const place = await commitPlaceOf(repo);
    if (place.head !== proposal.head || place.branch !== proposal.branch) return "changed";
    const paths = proposal.files.flatMap((file) =>
      [file.oldPath, file.newPath].filter((name): name is string => name !== null)
    );
    const index = parseStage(await agentGitOf(repo)(["ls-files", "-v", "-s", "-z"]));
    const entries = await readHeadEntries(agentGitOf(repo), proposal.head, [
      ...paths,
      ...index.keys()
    ]);
    if (!commitBasesMatch(proposal.files, entries)) return "changed";
    const conflict = commitIndexConflict(proposal.files, index, entries);
    if (conflict !== null) return conflict.clash ? "plan" : "staged";
    const binary = resolveGitBinary(deps.gitPath());
    if (await hooksForbidCommit({ repo, binary }, deps.record)) return "hooks";
    let checked: Awaited<ReturnType<typeof checkCommitPatch>>;
    try {
      checked = await checkCommitPatch(
        {
          repo,
          binary,
          head: proposal.head,
          files: proposal.files
        },
        deps.record
      );
    } catch (error: unknown) {
      deps.log(`[agentTools] a commit proposal does not apply: ${String(error)}`);
      return "plan";
    }
    if (!(await policyAllowsCommit(folders))) return "policy";
    const { head, branch, message, files } = proposal;
    return {
      plan: {
        repo,
        folders,
        head,
        branch,
        message,
        files,
        shown: checked.files,
        tree: checked.tree
      },
      dirty: await isDirty(repo)
    };
  }

  function showCommitPlan(mine: CommitTurn, message: ProposedCommit): Promise<"shown" | Refusal> {
    if (!deps.view.showCommit(message)) return Promise.resolve("display");
    mine.phase = "opening";
    return new Promise((resolve) => {
      const timer = setTimeout(() => {
        deps.view.closeCommit(mine.id, "");
        mine.settle?.("display");
      }, deps.displayMs ?? DISPLAY_MS);
      mine.settle = (result) => {
        clearTimeout(timer);
        mine.settle = undefined;
        resolve(result);
      };
    });
  }

  async function takeCommit(
    mine: CommitTurn,
    proposal: CommitProposal,
    hungUp: () => boolean
  ): Promise<ShownAnswer | Refused> {
    const checked = await checkCommit(proposal);
    if (typeof checked === "string") return refuse(checked);
    if (commitTurn !== mine || !permitted(mine.commonDir)) return refuse("trust");
    if (hungUp()) return refuse("display");
    const { plan, dirty } = checked;
    mine.plan = plan;
    const result = await showCommitPlan(mine, {
      id: mine.id,
      repo: plan.repo,
      worktree: plan.folders.root,
      head: plan.head,
      branch: plan.branch,
      message: plan.message,
      files: plan.shown
    });
    if (result === "shown") return { id: mine.id, uncommittedChanges: dirty };
    if (result === "display") shownAt.push(Date.now());
    return refuse(result);
  }

  async function proposeCommit(
    proposal: CommitProposal,
    hungUp: () => boolean
  ): Promise<ShownAnswer | Refused> {
    if (turn !== null || commitTurn !== null) return refuse("busy");
    if (!permitted(proposal.commonDir)) return refuse("trust");
    if (!mayShow()) return refuse("pause");
    const { commonDir } = proposal;
    const mine: CommitTurn = {
      id: randomBytes(8).toString("hex"),
      commonDir,
      phase: "checking"
    };
    commitTurn = mine;
    try {
      return await takeCommit(mine, proposal, hungUp);
    } catch (error: unknown) {
      deps.log(`[agentTools] a commit proposal could not be checked: ${String(error)}`);
      return refuse("failed");
    } finally {
      if (commitTurn === mine && (mine.phase === "checking" || mine.phase === "opening")) {
        commitTurn = null;
      }
    }
  }

  /** Reads everything again. HEAD comes last, to be as fresh as can be. */
  async function changedSinceCommit(plan: CommitPlan): Promise<CommitStartRefusal | null> {
    const { repo, folders } = plan;
    if (!deps.repositories().includes(repo)) return "worktree";
    if (!sameFolders(await foldersOf(repo), folders)) return "worktree";
    if (readOperation(folders.gitDir) !== null) return "operation";
    const paths = plan.files.flatMap((file) =>
      [file.oldPath, file.newPath].filter((name): name is string => name !== null)
    );
    const place = await commitPlaceOf(repo);
    if (place.branch !== plan.branch) return "branch";
    if (place.head !== plan.head) return "head";
    const index = parseStage(await agentGitOf(repo)(["ls-files", "-v", "-s", "-z"]));
    const entries = await readHeadEntries(agentGitOf(repo), place.head, [
      ...paths,
      ...index.keys()
    ]);
    if (!commitBasesMatch(plan.files, entries)) return "file";
    const conflict = commitIndexConflict(plan.files, index, entries);
    if (conflict === null) return null;
    return conflict.clash ? "file" : "staged";
  }

  /** The person's click in the commit dialog. Throws the reason when nothing is committed. */
  async function startCommit(id: string, choice: CommitChoice): Promise<CommitProposalResult> {
    const mine = commitTurn;
    if (mine?.id !== id || mine.plan === undefined || mine.phase !== "shown") {
      throw new Error(commitRefusalText("gone"));
    }
    const { plan } = mine;
    const { edited } = choice;
    mine.phase = "starting";
    const refuseClick = (reason: CommitStartRefusal): Error => {
      endCommit(mine, { state: "refused", reason, edited, commit: null });
      return new Error(commitRefusalText(reason));
    };

    let changed: CommitStartRefusal | null;
    try {
      changed = await changedSinceCommit(plan);
    } catch (error: unknown) {
      deps.log(`[agentTools] a commit proposal could not be checked again: ${String(error)}`);
      changed = "failed";
    }
    if (changed !== null) throw refuseClick(changed);
    const message = parseCommitMessage(choice.message);
    if (message === null) throw refuseClick("message");
    if (!permitted(mine.commonDir)) throw refuseClick("trust");
    let checked: Awaited<ReturnType<typeof checkCommitPatch>>;
    try {
      checked = await checkCommitPatch(
        {
          repo: plan.repo,
          binary: resolveGitBinary(deps.gitPath()),
          head: plan.head,
          files: plan.files
        },
        deps.record
      );
    } catch {
      throw refuseClick("patch");
    }
    if (checked.tree !== plan.tree) throw refuseClick("patch");
    if (!(await policyAllowsCommit(plan.folders))) throw refuseClick("policy");

    // Repeated inside the run before `git commit`, so that nothing checked
    // here can change in between unnoticed. Permission is not read here:
    // the run reads it last, synchronously, before it spawns the commit,
    // after this and its own last reads are done.
    const beforeCommit = async (): Promise<void> => {
      let again: CommitStartRefusal | null;
      try {
        again = await changedSinceCommit(plan);
      } catch (error: unknown) {
        deps.log(`[agentTools] a commit proposal could not be checked last: ${String(error)}`);
        again = "failed";
      }
      if (again !== null) throw new CommitRefusalError(again, commitRefusalText(again));
      if (!(await policyAllowsCommit(plan.folders))) {
        throw new CommitRefusalError("policy", commitRefusalText("policy"));
      }
    };

    note(mine, { state: "started", reason: null, edited, commit: null });
    let outcome: OutcomeAnswer = { state: "failed", reason: null, edited, commit: null };
    try {
      deps.view.focusRepository(plan.repo);
      const result = await runCommitProposal(
        {
          repo: plan.repo,
          binary: deps.gitPath(),
          head: plan.head,
          branch: plan.branch,
          tree: plan.tree,
          files: plan.files,
          message,
          beforeCommit,
          permitted: () => permitted(mine.commonDir)
        },
        deps.record
      );
      outcome = { state: "completed", reason: null, edited, commit: result.commit };
      for (const warning of result.warnings)
        deps.log(`[agentTools] proposal ${mine.id}: ${warning}`);
      if (result.hookFiles.length > 0) {
        deps.view.warnCommit?.(
          l10n.t(
            "agentTools.commitProposal.hookChanged",
            result.commit,
            result.hookFiles.join(", ")
          )
        );
      }
      if (result.messageChanged) {
        deps.view.warnCommit?.(l10n.t("agentTools.commitProposal.messageChanged", result.commit));
      }
      if (result.indexFiles.length > 0) {
        deps.view.warnCommit?.(
          l10n.t("agentTools.commitProposal.indexLeft", result.commit, result.indexFiles.join(", "))
        );
      }
      return result;
    } catch (error: unknown) {
      if (error instanceof CommitRefusalError) {
        deps.log(`[agentTools] proposal ${mine.id}: ${error.message}`);
        outcome = { state: "refused", reason: error.reason, edited, commit: null };
        throw new Error(commitRefusalText(error.reason), { cause: error });
      }
      const stderr = error instanceof GitCommandError ? (error.record.error?.stderr ?? "") : "";
      const words =
        stderr.trim() !== ""
          ? stderr
          : error instanceof Error && error.message !== ""
            ? error.message
            : commitRefusalText("failed");
      throw new Error(words, { cause: error });
    } finally {
      endCommit(mine, outcome);
    }
  }

  function withdraw(): void {
    const mine = turn;
    if (mine !== null && mine.phase !== "starting") {
      if (mine.phase === "shown") endUnstarted(mine, "withdrawn");
      turn = null;
      deps.view.close(mine.id, l10n.t("agentTools.proposal.withdrawn"));
      mine.settle?.("trust");
    }
    const commit = commitTurn;
    if (commit === null || commit.phase === "starting") return;
    if (commit.phase === "shown") endCommitUnstarted(commit, "withdrawn");
    commitTurn = null;
    deps.view.closeCommit(commit.id, l10n.t("agentTools.commitProposal.withdrawn"));
    commit.settle?.("trust");
  }

  return {
    propose,
    proposeCommit,
    start,
    startCommit,
    predict,

    outcome({ commonDir, id }: OutcomeRequest): OutcomeAnswer | Refused {
      const found = outcomes.get(id);
      if (found?.commonDir !== commonDir) return refuse("unknown");
      return {
        state: found.state,
        reason: found.reason,
        edited: found.edited,
        commit: found.commit
      };
    },

    /** What the page reports: the plan is on the screen, can't be now, or was closed. */
    pageSays(id: string, state: "shown" | "busy" | "closed"): void {
      const mine = turn;
      if (mine?.id !== id) {
        // Too late: the answer has already said that it could not be shown.
        if (state === "shown") deps.view.close(id, l10n.t("agentTools.proposal.gone"));
        return;
      }
      if (mine.phase === "opening" && state === "shown") {
        mine.phase = "shown";
        shownAt.push(Date.now());
        note(mine, { state: "shown", reason: null, edited: false, commit: null });
        deps.view.reveal();
        mine.settle?.("shown");
      } else if (mine.phase === "opening") {
        mine.settle?.("busy");
      } else if (mine.phase === "shown" && state === "closed") {
        endUnstarted(mine, "closed");
      }
    },

    /** What the commit dialog reports, as `pageSays` for a rebase. */
    pageSaysCommit(id: string, state: "shown" | "busy" | "closed"): void {
      const mine = commitTurn;
      if (mine?.id !== id) {
        if (state === "shown") {
          deps.view.closeCommit(id, l10n.t("agentTools.commitProposal.gone"));
        }
        return;
      }
      if (mine.phase === "opening" && state === "shown") {
        mine.phase = "shown";
        shownAt.push(Date.now());
        note(mine, { state: "shown", reason: null, edited: false, commit: null });
        deps.view.reveal();
        mine.settle?.("shown");
      } else if (mine.phase === "opening") {
        mine.settle?.("busy");
      } else if (mine.phase === "shown" && state === "closed") {
        endCommitUnstarted(mine, "closed");
      }
    },

    /** The graph was closed or its page built again, and took the plan with it. */
    pageGone(): void {
      if (turn?.phase === "shown") endUnstarted(turn, "closed");
      else if (turn?.phase === "opening") turn.settle?.("display");
      if (commitTurn?.phase === "shown") endCommitUnstarted(commitTurn, "closed");
      else if (commitTurn?.phase === "opening") commitTurn.settle?.("display");
    },

    /** Takes a waiting proposal back when the setting or the workspace's trust says so. */
    sync(): void {
      if (!canBeOn()) withdraw();
    }
  } satisfies ProposalDesk & Record<string, unknown>;
}

export type Proposals = ReturnType<typeof createProposals>;
