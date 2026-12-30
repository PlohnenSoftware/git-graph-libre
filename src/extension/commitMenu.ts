// SPDX-License-Identifier: AGPL-3.0-or-later

import * as vscode from "vscode";

import { config } from "@/config";
import type { RepoManager } from "@/extension/repoManager";
import { copyToClipboard } from "@/extension/utils/clipboard";
import { showCommitInGraph } from "@/extension/webviewPanel";
import * as l10n from "@/l10n";
import type { CommitMenuLabels, ReflogActionResultMessage, ReflogDisplay } from "@/reflogTabTypes";
import type { GraphRevealSetting } from "@/types";

/**
 * The extension host's half of the commit menu (`src/webview/commitMenu.ts`),
 * shared by every tab whose rows are commits: its words, the display settings
 * its rows and dialogs use, and the two actions that write nothing to Git.
 */

/** The hash a message from a tab names, or null when it is not one. */
function messageHash(value: unknown): string | null {
  return typeof value === "string" && /^[0-9a-f]{4,64}$/i.test(value) ? value : null;
}

function messageRevealSetting(value: unknown): GraphRevealSetting | null {
  return value === "includeReflog" ||
    value === "includeOtherRefs" ||
    value === "includeUnreachableCommits"
    ? value
    : null;
}

/** Whether the graph of `repo` draws such commits: the repository's own setting, else the extension's. */
export function isRevealSettingOn(
  repo: string,
  setting: GraphRevealSetting,
  repoManager: GraphRevealDeps["repoManager"]
): boolean {
  const override = repoManager?.getRepos?.()[repo]?.[setting];
  if (override === "enabled" || override === "disabled") return override === "enabled";
  return config[setting]();
}

/** Copies a commit hash. Returns the reply to post when that failed, and null otherwise. */
export async function copyCommitHash(
  rawHash: unknown,
  copyText: (text: string) => Promise<boolean> = copyToClipboard
): Promise<ReflogActionResultMessage | null> {
  const hash = messageHash(rawHash);
  if (hash === null || (await copyText(hash))) return null;
  return {
    command: "reflogActionResult",
    action: "copyHash",
    error: l10n.t("error.unableToCopyToClipboard", l10n.t("type.commitHash"))
  };
}

export type GraphRevealDeps = {
  repoManager?: Partial<Pick<RepoManager, "getRepos" | "setRepoState">>;
  /** Reveals a commit in the graph tab; defaults to the open graph panel, or a new one. */
  showInGraph?: (repo: string, commitHash: string, enable: GraphRevealSetting | null) => void;
};

/**
 * "Show in Graph" (F1-06): turns on the setting the user agreed to, if any,
 * and reveals the commit, opening the graph when it is closed. Returns the
 * setting it turned on.
 */
export function revealCommitInGraph(
  repo: string,
  rawHash: unknown,
  rawEnable: unknown,
  deps: GraphRevealDeps
): GraphRevealSetting | null {
  const hash = messageHash(rawHash);
  if (hash === null) return null;
  const enable = messageRevealSetting(rawEnable);
  if (enable !== null) {
    const existing = deps.repoManager?.getRepos?.()[repo];
    if (existing !== undefined) {
      deps.repoManager?.setRepoState?.(repo, { ...existing, [enable]: "enabled" });
    }
  }
  if (deps.showInGraph !== undefined) {
    deps.showInGraph(repo, hash, enable);
  } else if (!showCommitInGraph(repo, hash, enable)) {
    void Promise.resolve(
      vscode.commands.executeCommand("git-graph-libre.view", { rootUri: { fsPath: repo } })
    ).then(() => {
      showCommitInGraph(repo, hash, enable);
    });
  }
  return enable;
}

/**
 * The graph's display settings for one load, through the same validated
 * `config` accessors and bundle keys the graph's boot config reads
 * (`webviewHtml.ts`, `webviewL10n.ts`).
 */
export function readCommitDisplay(): Omit<ReflogDisplay, "includeReflog"> {
  return {
    shortHashLength: config.shortHashLength(),
    dateFormat: config.dateFormat(),
    datePattern: l10n.t("time.dateformat"),
    needMonthName: l10n.t("time.needFormatMonth") === "true",
    months: [
      l10n.t("month.jan"),
      l10n.t("month.feb"),
      l10n.t("month.mar"),
      l10n.t("month.apr"),
      l10n.t("month.may"),
      l10n.t("month.jun"),
      l10n.t("month.jul"),
      l10n.t("month.aug"),
      l10n.t("month.sep"),
      l10n.t("month.oct"),
      l10n.t("month.nov"),
      l10n.t("month.dec")
    ]
  };
}

export function readCommitMenuLabels(): CommitMenuLabels {
  return {
    objectMissing: l10n.t("reflog.objectMissing"),
    menuCreateBranch: l10n.t("reflog.menu.createBranch"),
    menuCreateTag: l10n.t("reflog.menu.createTag"),
    menuCheckoutDetached: l10n.t("reflog.menu.checkoutDetached"),
    menuCopyHash: l10n.t("reflog.menu.copyHash"),
    menuShowInGraph: l10n.t("reflog.menu.showInGraph"),
    menuResetBranch: l10n.t("reflog.menu.resetBranch"),
    menuMissingNote: l10n.t("reflog.menu.missingNote"),
    dialogCreateBranchTitle: l10n.t("dialog.createBranch.title"),
    dialogCreateBranchSubmit: l10n.t("dialog.createBranch.submit"),
    dialogAddTagTitle: l10n.t("dialog.addTag.title"),
    dialogAddTagName: l10n.t("dialog.addTag.name"),
    dialogAddTagType: l10n.t("dialog.addTag.type"),
    dialogAddTagMessage: l10n.t("dialog.addTag.message"),
    dialogAddTagTypeAnnotated: l10n.t("dialog.addTag.typeAnnotated"),
    dialogAddTagTypeLightweight: l10n.t("dialog.addTag.typeLightweight"),
    dialogAddTagLightweightNote: l10n.t("dialog.addTag.lightweightNote"),
    dialogAddTagOptional: l10n.t("dialog.addTag.optional"),
    dialogAddTagSubmit: l10n.t("dialog.addTag.submit"),
    dialogCheckoutConfirm: l10n.t("dialog.checkout.confirm"),
    dialogResetConfirm: l10n.t("dialog.reset.confirm"),
    labelCurrentBranch: l10n.t("label.currentBranch"),
    dialogResetSoft: l10n.t("dialog.reset.soft"),
    dialogResetMixed: l10n.t("dialog.reset.mixed"),
    dialogResetKeep: l10n.t("dialog.reset.keep"),
    dialogResetHard: l10n.t("dialog.reset.hard"),
    dialogYesReset: l10n.t("dialog.yesReset"),
    dialogResetHardConfirm: l10n.t("reflog.resetHard.confirm"),
    dialogYes: l10n.t("dialog.yes"),
    dialogCancel: l10n.t("dialog.cancel"),
    dialogDismiss: l10n.t("dialog.dismiss"),
    errorInvalidCharacters: l10n.t("error.invalidCharacters"),
    errorUnableToCreateBranch: l10n.t("error.unableToCreateBranch"),
    errorUnableToAddTag: l10n.t("error.unableToAddTag"),
    errorUnableToCheckoutCommit: l10n.t("error.unableToCheckoutCommit"),
    errorUnableToReset: l10n.t("error.unableToReset"),
    errorUnableToCopyToClipboard: l10n.t("error.unableToCopyToClipboard"),
    typeCommitHash: l10n.t("type.commitHash")
  };
}
