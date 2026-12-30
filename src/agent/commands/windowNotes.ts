// SPDX-License-Identifier: AGPL-3.0-or-later

/** What `ggl` says about the open windows, in words for the agent. */

import type { Survey } from "../channel/client";
import type { Refusal } from "../channel/protocol";
import type { StartRefusal } from "../proposal";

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

export const REFUSAL_TEXTS: Readonly<Record<Refusal, string>> = {
  request: "it does not know this request; reload the window",
  rate: "too many requests; try again in 10 seconds",
  size: "the request is too long",
  trust:
    "it does not answer about this repository; its workspace or the repository is not trusted there, or the agent tools are off",
  policy:
    "the safety policy forbids this rebase, or could not be read (ggl policy shows the rules; ggl check rebase says why this plan breaks them — ask it with --force-rebase, and with --root for a plan over the whole history)",
  worktree: "it does not have this worktree open any more",
  busy: "a dialog is open in the graph, or another proposal is not settled yet; ask the person, or try later",
  pause:
    "the person has just closed a proposal or has seen many of them; ask them before you try again",
  changed: "HEAD, the branch or the base is not what the plan was made for; make a new plan",
  operation: "a rebase, merge, cherry-pick or revert is in progress in this worktree",
  elsewhere: "the branch is also checked out in another worktree",
  plan: "the plan does not fit the commits that the window sees; make a new plan",
  failed: "the window could not read the repository",
  display:
    "the graph could not show the plan; the person may have to open Git Graph Libre in that window once",
  unknown: "it knows no such proposal"
};

/** Why the person's click started nothing. */
const START_REFUSAL_TEXTS: Readonly<Record<StartRefusal, string>> = {
  gone: "the plan was not waiting any more",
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

/** The reason a window gave. Another version of the extension may give one that is not known here. */
export function startRefusalNote(reason: string): string {
  const known = Object.hasOwn(START_REFUSAL_TEXTS, reason);
  return known ? `${reason} (${START_REFUSAL_TEXTS[reason as StartRefusal]})` : reason;
}
