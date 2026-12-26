// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * What the Sync dialogs say, and what happens for each answer the
 * `branchSyncState` read can give, kept apart from the view so it can be
 * tested on its own. Only the plan decides behavior; the rest is wording.
 */

import type { BranchSyncStateResult, GitSyncBranchMethod } from "@/backend/types";

import { escapeHtml } from "./utils/html";

/** Why a sync ends in a note instead of an action. */
export type SyncInfoReason =
  | "upToDate"
  | "noUpstream"
  | "localUpstream"
  | "remoteBranchGone"
  | "rewritten"
  | "pushElsewhere"
  | "notCheckedOut"
  | "dirty"
  | "operation";

/** What the page does with one state read. Behind acts at once; a push always asks. */
export type SyncPlan =
  | { kind: "info"; reason: SyncInfoReason }
  | { kind: "fastForward" }
  | { kind: "askPush" }
  | { kind: "askMethod" };

const REMOTE_PREFIX = "refs/remotes/";
const LOCAL_PREFIX = "refs/heads/";

/** `origin/main` for a full upstream ref, as a person names it. */
export function syncUpstreamLabel(upstream: string | null): string {
  if (upstream === null) return "";
  if (upstream.startsWith(REMOTE_PREFIX)) return upstream.slice(REMOTE_PREFIX.length);
  if (upstream.startsWith(LOCAL_PREFIX)) return upstream.slice(LOCAL_PREFIX.length);
  return upstream;
}

function info(reason: SyncInfoReason): SyncPlan {
  return { kind: "info", reason };
}

/**
 * The one decision table of Sync. Pushes to another remote than the
 * upstream's never happen, and a fast-forward is the only step taken
 * without a further question, because the click asked for it and nothing
 * can get lost.
 */
export function syncBranchPlan(result: BranchSyncStateResult): SyncPlan {
  switch (result.state) {
    case "upToDate":
      return info("upToDate");
    case "noUpstream":
      return info("noUpstream");
    case "localUpstream":
      return info("localUpstream");
    case "remoteBranchGone":
      return info("remoteBranchGone");
    case "rewritten":
      return info("rewritten");
    case "behind":
      return { kind: "fastForward" };
    case "ahead":
      return result.pushElsewhere ? info("pushElsewhere") : { kind: "askPush" };
    case "diverged":
      if (result.pushElsewhere) return info("pushElsewhere");
      if (result.worktreePath === null) return info("notCheckedOut");
      if (result.operation !== null) return info("operation");
      if (result.worktreeClean !== true) return info("dirty");
      return { kind: "askMethod" };
    default:
      return info("upToDate");
  }
}

function refHtml(name: string): string {
  return `<b><i>${escapeHtml(name)}</i></b>`;
}

/** Fills `{0}`, `{1}`, ... in order, each argument already safe for a dialog title. */
function fill(template: string, ...args: string[]): string {
  let text = template;
  for (const [index, arg] of args.entries()) {
    text = text.replace(`{${index}}`, () => arg);
  }
  return text;
}

/** The menu item's words, without the ellipsis the caller adds. */
export function syncMenuTitle(upstreamLabel: string): string {
  return fill(l10n.syncWithUpstream, upstreamLabel);
}

/** The note a sync ends in: its title, and the extra lines under it. */
export function syncInfoDialog(
  result: BranchSyncStateResult,
  branch: string,
  reason: SyncInfoReason
): { title: string; inputs: DialogInput[] } {
  const name = refHtml(branch);
  const upstream = refHtml(syncUpstreamLabel(result.upstream));
  switch (reason) {
    case "upToDate":
      return { title: fill(l10n.dialogSyncUpToDate, name, upstream), inputs: [] };
    case "noUpstream":
      return { title: fill(l10n.dialogSyncNoUpstream, name), inputs: [] };
    case "localUpstream":
      return { title: fill(l10n.dialogSyncLocalUpstream, name, upstream), inputs: [] };
    case "remoteBranchGone":
      return {
        title: fill(
          l10n.dialogSyncRemoteBranchGone,
          refHtml(syncUpstreamLabel(result.upstreamRemoteRef)),
          escapeHtml(result.upstreamRemote ?? "")
        ),
        inputs: []
      };
    case "rewritten":
      return {
        title: fill(l10n.dialogSyncRewritten, upstream),
        inputs: [{ type: "note", text: l10n.dialogSyncRewrittenWays }]
      };
    case "pushElsewhere":
      return {
        title: fill(
          l10n.dialogSyncPushElsewhere,
          name,
          upstream,
          escapeHtml(result.pushRemote ?? "")
        ),
        inputs: []
      };
    case "notCheckedOut":
      return { title: fill(l10n.dialogSyncNotCheckedOut, name, upstream), inputs: [] };
    case "dirty":
      return { title: fill(l10n.dialogSyncDirty, name), inputs: [] };
    case "operation":
      return { title: fill(l10n.dialogSyncOperation, name), inputs: [] };
  }
}

/** The question before a push: it names the remote branch and the number of commits. */
export function syncPushTitle(result: BranchSyncStateResult): string {
  const upstream = refHtml(syncUpstreamLabel(result.upstream));
  return result.ahead === 1
    ? fill(l10n.dialogSyncPushOne, upstream)
    : fill(l10n.dialogSyncPushMany, String(result.ahead), upstream);
}

/** The diverged dialog's title: both counts, without a plural to get wrong. */
export function syncDivergedTitle(result: BranchSyncStateResult, branch: string): string {
  return fill(
    l10n.dialogSyncDiverged,
    refHtml(branch),
    String(result.ahead),
    String(result.behind),
    refHtml(syncUpstreamLabel(result.upstream))
  );
}

/**
 * The diverged dialog's rows: the method `git pull` would pick first, the
 * files a merge would conflict in when that is known, and the merge commits
 * a rebase would drop. Read the answer with {@link syncMethodOf}.
 */
export function syncMethodInputs(result: BranchSyncStateResult): DialogInput[] {
  const inputs: DialogInput[] = [
    {
      type: "select",
      name: l10n.dialogSyncMethod,
      options: [
        { name: l10n.dialogSyncMethodRebase, value: "rebase" },
        { name: l10n.dialogSyncMethodMerge, value: "merge" }
      ],
      default: result.preferredMethod
    }
  ];
  if (result.mergeConflictFiles !== null && result.mergeConflictFiles.length > 0) {
    inputs.push({
      type: "note",
      text: fill(l10n.dialogSyncMergeConflicts, result.mergeConflictFiles.join(", "))
    });
  }
  if (result.mergeCommits > 0) {
    inputs.push({
      type: "note",
      text: fill(l10n.dialogSyncMergeCommits, String(result.mergeCommits))
    });
  }
  inputs.push({ type: "note", text: l10n.dialogSyncConflictUndo });
  return inputs;
}

/** What the diverged dialog picked; anything unexpected merges, which drops nothing. */
export function syncMethodOf(values: readonly string[]): GitSyncBranchMethod {
  return values[0] === "rebase" ? "rebase" : "merge";
}

/** The running line while the one branch is fetched, naming that branch. */
export function syncFetchingText(upstreamLabel: string): string {
  return fill(l10n.statusFetchingUpstream, upstreamLabel);
}
