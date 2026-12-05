// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * The banner of a stopped multi-merge (MM2): which merge of the chain waits
 * (named an octopus merge when the chain builds one, MM5), what to do about
 * it, and Continue and Abort. It takes the rebase banner's
 * slot, shape and classes, because it is the same thing to the user: an
 * operation paused in the working tree. Every value from outside the
 * extension is set through `textContent`.
 */

import type { GitMultiMergeState, GitOperationStateResult } from "@/backend/types";
import { abbrevCommit } from "@/backend/utils/string";
import { octicon } from "@/octicons";

import { bannerButton, renderConflictFiles } from "./rebaseBanner";

export type MultiMergeBannerCallbacks = {
  onContinue: () => void;
  onAbort: () => void;
  /** Open one conflicted file; VS Code offers its merge editor for it. */
  onOpenFile: (filePath: string) => void;
};

export type MultiMergeBannerOptions = {
  /** The graph's own hash length (`shortHashLength`), for a commit named by hash. */
  shortHashLength: number;
  /** A control is running: both buttons stay disabled until it answers. */
  busy?: boolean;
};

/** Renders the banner for `state.multiMerge` into `container`, replacing what was there. */
export function renderMultiMergeBanner(
  container: HTMLElement,
  state: GitOperationStateResult & { multiMerge: GitMultiMergeState },
  options: MultiMergeBannerOptions,
  callbacks: MultiMergeBannerCallbacks
): void {
  const multiMerge = state.multiMerge;
  const banner = document.createElement("section");
  banner.className = "rebaseBanner multiMergeBanner";
  banner.dataset.reason = reasonOf(multiMerge, state.conflictFiles);
  banner.setAttribute(
    "aria-label",
    l10n.multiMergeInProgress.replace("{0}", () => multiMerge.target)
  );

  const main = document.createElement("div");
  main.className = "rebaseBannerMain";
  const icon = document.createElement("span");
  icon.className = "rebaseBannerIcon";
  icon.setAttribute("aria-hidden", "true");
  icon.innerHTML = octicon("alert");
  const text = document.createElement("span");
  text.className = "rebaseBannerText";
  text.textContent = bannerTitle(multiMerge, options.shortHashLength);
  const hint = document.createElement("span");
  hint.className = "rebaseBannerHint";
  hint.textContent = bannerHint(multiMerge, state.conflictFiles);
  main.append(icon, text, hint);
  banner.appendChild(main);

  if (state.conflictFiles.length > 0) {
    banner.appendChild(renderConflictFiles(state.conflictFiles, callbacks.onOpenFile));
  }
  banner.appendChild(renderActions(state.conflictFiles, options.busy === true, callbacks));
  container.replaceChildren(banner);
}

function reasonOf(multiMerge: GitMultiMergeState, conflictFiles: string[]): string {
  if (multiMerge.phase === "finishing") return "finishing";
  return conflictFiles.length > 0 ? "conflict" : "other";
}

function bannerTitle(multiMerge: GitMultiMergeState, shortHashLength: number): string {
  if (multiMerge.phase === "finishing" || multiMerge.merging === null) {
    return l10n.multiMergeFinishing.replace("{0}", () => multiMerge.target);
  }
  const merging = multiMerge.merging;
  const name =
    merging.kind === "commit" ? abbrevCommit(merging.name, shortHashLength) : merging.name;
  const step = String(multiMerge.step);
  const total = String(multiMerge.total);
  // Replacer functions: a branch name holding `$&` must reach the banner verbatim.
  const stoppedAt = multiMerge.octopus ? l10n.multiMergeOctopusStoppedAt : l10n.multiMergeStoppedAt;
  const title = stoppedAt.replace("{0}", () => multiMerge.target).replace("{1}", () => name);
  return `${title} ${l10n.rebaseProgress.replace("{0}", () => step).replace("{1}", () => total)}`;
}

function bannerHint(multiMerge: GitMultiMergeState, conflictFiles: string[]): string {
  if (multiMerge.phase === "finishing") return l10n.multiMergeFinishingHint;
  if (conflictFiles.length > 0) return l10n.rebaseConflictHint;
  return multiMerge.mergeInProgress ? l10n.multiMergeResolvedHint : l10n.multiMergeStoppedHint;
}

function renderActions(
  conflictFiles: string[],
  busy: boolean,
  callbacks: MultiMergeBannerCallbacks
): HTMLElement {
  const actions = document.createElement("div");
  actions.className = "rebaseBannerActions";
  const blockedByConflicts = conflictFiles.length > 0;

  const continueBtn = bannerButton(
    l10n.rebaseContinue,
    "rebaseBannerBtnPrimary",
    callbacks.onContinue
  );
  continueBtn.dataset.action = "continue";
  continueBtn.disabled = busy || blockedByConflicts;
  if (blockedByConflicts) continueBtn.title = l10n.rebaseConflictHint;

  const abortBtn = bannerButton(l10n.rebaseAbort, "", callbacks.onAbort);
  abortBtn.dataset.action = "abort";
  abortBtn.disabled = busy;

  actions.append(continueBtn, abortBtn);
  return actions;
}
