// SPDX-License-Identifier: AGPL-3.0-or-later

/** What `ggl` says about the open windows, in words for the agent. */

import type { Survey } from "../channel/client";
import type { Refusal } from "../channel/protocol";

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
