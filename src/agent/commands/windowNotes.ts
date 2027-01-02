// SPDX-License-Identifier: AGPL-3.0-or-later

/** What `ggl` says about the open windows, in words for the agent. */

import type { Survey } from "../channel/client";
import type { Refusal, StatusAnswer } from "../channel/protocol";
import { AgentError } from "../envelope";
import type { CommitStartRefusal, StartRefusal } from "../proposal";

function counted(count: number, one: string, many: string): string[] {
  if (count === 0) return [];
  return [count === 1 ? `1 window ${one}` : `${count} windows ${many}`];
}

/** Why a window may be open although none was found. */
export function notFound(passedOver: number): string[] {
  const reasons =
    "crashed, run as administrator, or not visible from this sandbox, container or computer";
  return [
    ...counted(passedOver, `was passed over: ${reasons}`, `were passed over: ${reasons}`),
    "only windows on this system with git-graph-libre.agentTools.enabled on can be found"
  ];
}

/** The windows whose answer is missing. */
export function unheard(found: Survey<unknown>): string[] {
  const refusals = [...new Set(found.refused.map(({ refused }) => refused))];
  return [
    ...counted(found.silent, "did not answer", "did not answer"),
    ...refusals.map((refusal) => `a window refused: ${REFUSAL_TEXTS[refusal]}`),
    ...counted(
      found.otherVersion,
      "is registered by another version of the extension; reload it",
      "are registered by another version of the extension; reload them"
    ),
    ...counted(found.notAsked, "was not asked", "were not asked")
  ];
}

/** The only window that has this worktree open. It is never picked from several. */
export function pickWindow(found: Survey<StatusAnswer>, worktree: string): string {
  const matching = found.answers.filter(({ answer }) => answer.worktree);
  const notes = [
    ...unheard(found),
    ...(found.answers.some(({ answer }) => answer.total > 0)
      ? ["another worktree of this repository is open in a window"]
      : notFound(found.passedOver))
  ];
  if (matching.length === 0) {
    throw new AgentError(
      "failed",
      `No open window shows this worktree: ${worktree}. Nothing was sent. (${notes.join("; ")})`
    );
  }
  if (matching.length > 1) {
    throw new AgentError(
      "failed",
      `${matching.length} open windows show this worktree: ${worktree}. Nothing was sent; the person has to close it in all but one.`
    );
  }
  return matching[0].window;
}

export const REFUSAL_TEXTS: Readonly<Record<Refusal, string>> = {
  request: "it does not know this request; reload the window",
  rate: "too many requests; try again in 10 seconds",
  size: "the request is too long",
  trust:
    "it does not answer about this repository; its workspace or the repository is not trusted there, or the agent tools are off",
  policy:
    "the safety policy forbids this, or could not be read (ggl policy shows the rules; ggl check commit says what speaks against a commit, and ggl check rebase why a plan breaks them — ask it with --force-rebase, and with --root for a plan over the whole history)",
  worktree: "it does not have this worktree open any more",
  busy: "a dialog is open in the graph, or another proposal is not settled yet; ask the person, or try later",
  pause:
    "the person has just closed a proposal or has seen many of them; ask them before you try again",
  changed: "HEAD, the branch or the base is not what the plan was made for; make a new plan",
  operation: "a rebase, merge, cherry-pick or revert is in progress in this worktree",
  elsewhere: "the branch is also checked out in another worktree",
  staged:
    "a file of the commit already holds staged work; leave that file out, or ask the person to settle it first",
  hooks:
    "other work is staged and the repository has commit hooks, so the commit cannot be made beside that work; ask the person to commit or unstage it first",
  plan: "the plan does not fit the commits that the window sees; make a new plan",
  failed: "the window could not read the repository",
  display:
    "the graph could not show the plan; the person may have to open Git Graph Libre in that window once",
  unknown: "it knows no such proposal",
  unsaved: "files of this worktree have changes that are only in an editor",
  conflicts: "the worktree has conflicts",
  flags:
    "files are marked assume-unchanged, skip-worktree or intent-to-add, which a checkpoint can't keep",
  submodules: "submodules have changes, or are at another commit than in the checkpoint",
  links: "a folder in the worktree is a link that leads outside it",
  names: "a file name is not UTF-8",
  tooLarge: "there is too much to store; commit or ignore large files first",
  changing: "files changed at the same time; try again",
  otherWorktree: "the checkpoint belongs to another worktree, or the folder has been moved",
  locked: "another Git command is using this worktree, or left its index.lock behind",
  interrupted:
    "a restore is still running in this worktree, or was cut off; the person has to look, and a command of theirs says which checkpoint holds what was there before",
  unreadable: "a file can't be read; another program may be using it",
  inTheWay: "files that Git does not track, or a repository, are where the checkpoint has files",
  missing: "there is no such checkpoint; ggl checkpoint lists them",
  damaged: "the checkpoint can't be read"
};

/** Why the person's click started nothing. */
const START_REFUSAL_TEXTS: Readonly<Record<StartRefusal, string>> = {
  gone: "it was not waiting any more",
  trust: "agents may not propose changes to this repository any more",
  policy: REFUSAL_TEXTS.policy,
  worktree: "the worktree is not open there any more, or has changed",
  operation: REFUSAL_TEXTS.operation,
  elsewhere: REFUSAL_TEXTS.elsewhere,
  uncommitted: "there were new uncommitted changes, which the person was not asked about",
  plan: "the plan keeps a merge commit, which a proposed rebase cannot do",
  range: "the commits of the plan read differently than when it was shown",
  head: "HEAD has moved since the plan was made; make a new plan",
  branch: "another branch is checked out than when the plan was made; make a new plan",
  base: "the branch or tag to rebase onto has moved since the plan was made; make a new plan",
  upstream: "the upstream branch has changed, so other commits may now count as published",
  failed: "the window could not check the plan again"
};

const COMMIT_START_TEXTS: Readonly<Record<CommitStartRefusal, string>> = {
  gone: "the commit was not waiting any more",
  trust: "agents may not propose changes to this repository any more",
  policy: REFUSAL_TEXTS.policy,
  worktree: "the worktree is not open there any more, or has changed",
  operation: REFUSAL_TEXTS.operation,
  head: "HEAD has moved since the commit was made; make a new plan",
  branch: "another branch is checked out than when the commit was made; make a new plan",
  file: "a file in HEAD is not what the hunks were made against; make a new plan",
  staged: REFUSAL_TEXTS.staged,
  hooks: REFUSAL_TEXTS.hooks,
  patch: "the hunks do not apply to HEAD any more; make a new plan from diff",
  message: "the message is empty or not text that Git can store",
  failed: "the window could not check the commit again"
};

const REASON_TEXTS: Readonly<Record<string, string>> = {
  ...COMMIT_START_TEXTS,
  ...REFUSAL_TEXTS,
  ...START_REFUSAL_TEXTS,
  // Only a checkpoint ends with these.
  changed: "the worktree has changed since the person was asked; ask again",
  expired: "nobody looked at it in time",
  incomplete: "some files could not be put back; they are in the checkpoint with this ID"
};

/** The reason a window gave. Another version of the extension may give one that is not known here. */
export function startRefusalNote(reason: string): string {
  return Object.hasOwn(REASON_TEXTS, reason) ? `${reason} (${REASON_TEXTS[reason]})` : reason;
}
