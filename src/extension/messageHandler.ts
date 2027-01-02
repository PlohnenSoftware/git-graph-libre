// SPDX-License-Identifier: AGPL-3.0-or-later AND MIT

import * as path from "node:path";

import * as vscode from "vscode";

import type { AvatarManager } from "@/avatarManager";
import { archiveFormatFromPath, createArchive } from "@/backend/actions/archive";
import {
  checkoutAndFastForward,
  checkoutBranch,
  createBranch,
  deleteBranch,
  renameBranch
} from "@/backend/actions/branch";
import {
  deleteRemoteBranch,
  fetchIntoLocalBranch,
  pullBranch,
  pushBranch,
  updateBranchFromUpstream
} from "@/backend/actions/branchRemote";
import {
  checkoutCommit,
  cherrypickCommit,
  commitFixup,
  dropCommit,
  dropCommitSelection,
  editHeadCommitMessage,
  loadFixupDialogInfo,
  resetToCommit,
  revertCommit,
  squashCommitSelection,
  undoLastCommit
} from "@/backend/actions/commit";
import { openExternalDirDiff } from "@/backend/actions/externalDiff";
import { resetFileToRevision } from "@/backend/actions/file";
import { mergeBranch, mergeCommit } from "@/backend/actions/merge";
import { abortMultiMerge, continueMultiMerge, startMultiMerge } from "@/backend/actions/multiMerge";
import { deleteOtherRef } from "@/backend/actions/otherRef";
import { pruneMergedBranches } from "@/backend/actions/pruneMergedBranches";
import {
  abortRebase,
  continueRebase,
  rebaseCurrentBranch,
  skipRebase
} from "@/backend/actions/rebase";
import { runInteractiveRebase } from "@/backend/actions/rebaseInteractive";
import {
  addRemote,
  deleteRemote,
  editRemote,
  fetchRemotes,
  fetchTags,
  pruneRemote
} from "@/backend/actions/remote";
import { stageFiles, unstageFiles } from "@/backend/actions/stage";
import {
  applyStash,
  branchFromStash,
  cleanUntrackedFiles,
  dropStash,
  popStash,
  pushStash,
  resetUncommittedChanges
} from "@/backend/actions/stash";
import { syncBranch } from "@/backend/actions/syncBranch";
import { addTag, deleteTag, pushAllTags, pushTag } from "@/backend/actions/tag";
import { deleteUserDetails, editUserDetails } from "@/backend/actions/userConfig";
import {
  addWorktree,
  lockWorktree,
  moveWorktree,
  pruneWorktrees,
  removeWorktree,
  repairWorktree,
  unlockWorktree,
  worktreeChanges
} from "@/backend/actions/worktree";
import {
  closeEngineRepository,
  createRepoReader,
  didEngineDeclineRead,
  didEngineFailRead,
  didEngineServeRead,
  engineUnavailableReason
} from "@/backend/engine/index";
import { readMergedRefs } from "@/backend/engine/mergedBranches";
import { readWorktrees as readWorktreeList } from "@/backend/engine/worktrees";
import type { GitClient } from "@/backend/gitClient";
import { createSimpleGit } from "@/backend/gitClient";
import { branchPushDefaults } from "@/backend/queries/branchPushDefaults";
import { branchSyncState } from "@/backend/queries/branchSyncState";
import { commitSignatures } from "@/backend/queries/commitSignatures";
import { loadFileHistory } from "@/backend/queries/fileHistory";
import { loadBranches, type WorktreeReader } from "@/backend/queries/loadBranches";
import { mergedBranches } from "@/backend/queries/mergedBranches";
import { loadNearestTag } from "@/backend/queries/nearestTag";
import { loadOperationState } from "@/backend/queries/operationState";
import { predictRebaseConflicts } from "@/backend/queries/rebasePrediction";
import { loadRebaseRange } from "@/backend/queries/rebaseRange";
import { predictPlainRebaseConflicts } from "@/backend/queries/rebaseReplay";
import { remoteTags } from "@/backend/queries/remoteTags";
import { resolveRef } from "@/backend/queries/resolveRef";
import { tagDetails } from "@/backend/queries/tagDetails";
import { uncommittedDetails } from "@/backend/queries/uncommittedDetails";
import { worktreeStatus } from "@/backend/queries/worktreeStatus";
import type {
  GitCommandStatus,
  GitFileChangeType,
  GitPrunedBranches,
  GitQueryError
} from "@/backend/types";
import { canonicalizePath } from "@/backend/utils/git";
import { formatGitCommandRecord } from "@/backend/utils/gitCommandLog";
import type { GitCommandRecorder } from "@/backend/utils/gitRunner";
import { selectedLogRefs } from "@/backend/utils/logFilters";
import {
  describeCommitCounts,
  describeRepoInfoCounts,
  logApplication,
  logReadResponse,
  traceRequest
} from "@/backend/utils/operationLog";
import { abbrevCommit } from "@/backend/utils/string";
import type { BlameOpenTarget } from "@/blameTabTypes";
import type { Config } from "@/config";
import {
  type DeepSearchOpening,
  normalizeDeepSearchFilters,
  normalizeDeepSearchQuery
} from "@/deepSearchTabTypes";
import { encodeDiffDocUri } from "@/diffDocProvider";
import type { DiffTabRequest, DiffTabSide } from "@/diffTabTypes";
import { isRevealSettingOn } from "@/extension/commitMenu";
import { openDeepSearchTab as openGglDeepSearchTab } from "@/extension/deepSearchTab/deepSearchTabPanel";
import { runRecoveryAction } from "@/extension/recoveryActions";
import { createSubversionCheck } from "@/extension/subversionCheck";
import { copyToClipboard } from "@/extension/utils/clipboard";
import type { ExtensionState } from "@/extensionState";
import * as l10n from "@/l10n";
import type { RepoFileWatcher } from "@/repoFileWatcher";
import type { TelemetryReporter } from "@/telemetry";
import {
  createTabOpenReporter,
  TAB_FEATURE_BLAME,
  TAB_FEATURE_DEEP_SEARCH,
  TAB_FEATURE_DIFF,
  TAB_FEATURE_REFLOG,
  TAB_FEATURE_STATISTICS
} from "@/telemetry/tabOpen";
import { createViewFeatureReporter } from "@/telemetry/viewFeatures";
import type {
  ComparisonFileChange,
  ExtensionSetting,
  GitRepoState,
  RequestMessage,
  ResponseMessage
} from "@/types";

import type { Proposals } from "./agentTools/proposals";
import { createBlameSource } from "./blameTab/blameData";
import { openBlameTab as openGglBlameTab } from "./blameTab/blameTabPanel";
import { buildComponentStatus } from "./componentStatus";
import { openDiffTab as openGglDiffTab } from "./diffTab/diffTabPanel";
import { createEngineDiffTabSource, isDiffTabAvailable } from "./diffTab/engineSource";
import {
  loadExtensionSettings,
  SettingNotRegisteredError,
  updateExtensionSetting
} from "./extensionSettings";
import { exportExtensionSettingsFile, importExtensionSettingsFile } from "./extensionSettingsFile";
import { createFileIconService } from "./fileIcons";
import { buildPullRequestUrl } from "./pullRequest";
import { createReflogSource } from "./reflogTab/reflogData";
import { openReflogTab as openGglReflogTab } from "./reflogTab/reflogTabPanel";
import { exportRepoConfigFile, importRepoConfigFile } from "./repoConfigFile";
import type { RepoManager } from "./repoManager";
import { isStatsTabAvailable } from "./statsTab/availability";
import { createStatsSource } from "./statsTab/statsData";
import { openStatsTab as openGglStatsTab } from "./statsTab/statsTabPanel";
import type { WebviewBridge } from "./webviewBridge";
import type { RepoSearch } from "./workspaceSearch";

type ViewDiffInput = {
  repo: string;
  commitHash: string;
  oldFilePath: string;
  newFilePath: string;
  type: GitFileChangeType;
  shortHashLength: number;
  oldRef?: string;
  newRef?: string;
};

async function viewDiff(input: ViewDiffInput): Promise<boolean> {
  const { repo, commitHash, oldFilePath, newFilePath, oldRef, newRef } = input;
  const oldRevision = oldRef ?? `${commitHash}^`;
  const newRevision = newRef ?? commitHash;
  // "*" names the working tree, on either side after a swap: that side is
  // the file on disk, not a revision document.
  const side = worktreeSideOf(oldRef, newRef);
  if (side !== null) return viewWorktreeDiff(input, side, oldRevision, newRevision);
  const title = diffTitleFor(input, oldRevision, newRevision, null);
  try {
    await vscode.commands.executeCommand(
      "vscode.diff",
      encodeDiffDocUri(repo, oldFilePath, oldRevision),
      encodeDiffDocUri(repo, newFilePath, newRevision),
      title,
      { preview: true }
    );
    return true;
  } catch {
    return false;
  }
}

type ViewComparisonChangesInput = {
  repo: string;
  oldRef: string;
  newRef: string;
  fileChanges: ComparisonFileChange[];
  shortHashLength: number;
};

/** Above this many files, opening every change at once asks first. */
const VIEW_COMPARISON_CHANGES_CONFIRM_LIMIT = 200;

type ViewComparisonChangesResult = { success: boolean; canceled: boolean };

/**
 * Open every file of a comparison in VS Code's multi-file diff editor.
 *
 * The editor reads every version when it opens, not only the ones on
 * screen, so a comparison with more than
 * `VIEW_COMPARISON_CHANGES_CONFIRM_LIMIT` files asks first, with the
 * number; the reads themselves stay bounded by `DiffDocProvider`. Files VS
 * Code cannot show as text never appear in the editor, without a word from
 * it — they stay in the comparison's own list.
 */
async function viewComparisonChanges(
  input: ViewComparisonChangesInput
): Promise<ViewComparisonChangesResult> {
  if (input.fileChanges.length > VIEW_COMPARISON_CHANGES_CONFIRM_LIMIT) {
    const openLabel = l10n.t("detail.openAllChanges");
    let answer: string | undefined;
    try {
      answer = await vscode.window.showWarningMessage(
        l10n.t("dialog.viewComparisonChanges.confirm", input.fileChanges.length),
        { modal: true },
        openLabel
      );
    } catch {
      return { success: false, canceled: false };
    }
    if (answer !== openLabel) return { success: false, canceled: true };
  }
  const resources = buildComparisonChangeResources(input);
  if (resources.length === 0) return { success: false, canceled: false };
  try {
    await vscode.commands.executeCommand(
      "vscode.changes",
      comparisonChangesTitle(input),
      resources
    );
    return { success: true, canceled: false };
  } catch {
    return { success: false, canceled: false };
  }
}

/**
 * The `vscode.changes` entries for a whole comparison, in the comparison's
 * own file order. Each entry is exactly three parts — the file the editor
 * names the entry by, the left side, and the right side — because the
 * command refuses the whole list over any other shape. An added file has
 * no left side and a deleted file no right one; the naming part is the
 * right side, or the left when there is no right. A `"*"` side is the file
 * on disk, as in `viewWorktreeDiff`; a file whose disk path would leave
 * the repository cannot be opened that way, so it is left out rather than
 * taken at its word. Beside the file on disk, a version carries that file's
 * path, or the editor would mark every changed file as renamed.
 */
function buildComparisonChangeResources(
  input: ViewComparisonChangesInput
): Array<[vscode.Uri, vscode.Uri | undefined, vscode.Uri | undefined]> {
  const resources: Array<[vscode.Uri, vscode.Uri | undefined, vscode.Uri | undefined]> = [];
  const besideDisk = worktreeSideOf(input.oldRef, input.newRef) !== null;
  for (const change of input.fileChanges) {
    const left =
      change.type === "A"
        ? undefined
        : comparisonSideUri(input.repo, input.oldRef, change.oldFilePath, besideDisk);
    const right =
      change.type === "D"
        ? undefined
        : comparisonSideUri(input.repo, input.newRef, change.newFilePath, besideDisk);
    if (left === null || right === null) continue;
    const label = right ?? left;
    if (label === undefined) continue;
    resources.push([label, left, right]);
  }
  return resources;
}

function comparisonSideUri(
  repo: string,
  ref: string,
  filePath: string,
  besideDisk: boolean
): vscode.Uri | null {
  if (!besideDisk) return encodeDiffDocUri(repo, filePath, ref);
  const absolutePath = resolveRepoFilePath(repo, filePath);
  if (absolutePath === null) return null;
  const diskUri = vscode.Uri.file(absolutePath);
  return ref === "*" ? diskUri : encodeDiffDocUri(repo, filePath, ref, diskUri);
}

/** The editor title for a whole comparison: the two sides `viewDiff` titles one file by, without a file name. */
function comparisonChangesTitle(input: ViewComparisonChangesInput): string {
  const side = worktreeSideOf(input.oldRef, input.newRef);
  if (side === null) {
    return formatRevisionDiffTitle(input.oldRef, input.newRef, input.shortHashLength);
  }
  const revisionLabel = formatRevisionLabel(
    side === "new" ? input.oldRef : input.newRef,
    input.shortHashLength
  );
  const workingTree = l10n.t("diff.workingTree");
  return side === "new" ? `${revisionLabel} ↔ ${workingTree}` : `${workingTree} ↔ ${revisionLabel}`;
}

type WorktreeSide = "new" | "old";

function worktreeSideOf(
  oldRef: string | undefined,
  newRef: string | undefined
): WorktreeSide | null {
  if (newRef === "*") return "new";
  if (oldRef === "*") return "old";
  return null;
}

function formatWorktreeDiffTitle(
  fileName: string | undefined,
  revisionLabel: string,
  side: WorktreeSide
) {
  const workingTree = l10n.t("diff.workingTree");
  const sides =
    side === "new" ? `${revisionLabel} ↔ ${workingTree}` : `${workingTree} ↔ ${revisionLabel}`;
  return `${fileName} (${sides})`;
}

async function viewWorktreeDiff(
  input: ViewDiffInput,
  side: WorktreeSide,
  oldRevision: string,
  newRevision: string
): Promise<boolean> {
  const isNew = side === "new";
  const absolutePath = resolveRepoFilePath(
    input.repo,
    isNew ? input.newFilePath : input.oldFilePath
  );
  if (absolutePath === null) return false;
  const revision = isNew ? oldRevision : newRevision;
  const title = diffTitleFor(input, oldRevision, newRevision, side);
  const revisionUri = encodeDiffDocUri(
    input.repo,
    isNew ? input.oldFilePath : input.newFilePath,
    revision
  );
  // A file missing from the working tree (deleted on the right, added-back
  // on the left) has no file to diff against, so its remaining side opens
  // alone.
  const missingInWorktree = isNew ? input.type === "D" : input.type === "A";
  try {
    if (missingInWorktree) {
      await vscode.commands.executeCommand("vscode.open", revisionUri, { preview: true });
    } else {
      const fileUri = vscode.Uri.file(absolutePath);
      const [leftUri, rightUri] = isNew ? [revisionUri, fileUri] : [fileUri, revisionUri];
      await vscode.commands.executeCommand("vscode.diff", leftUri, rightUri, title, {
        preview: true
      });
    }
    return true;
  } catch {
    return false;
  }
}

function formatDiffTitle(type: GitFileChangeType, abbrevHash: string) {
  if (type === "A") return l10n.t("diff.addedIn", abbrevHash);
  if (type === "D") return l10n.t("diff.deletedIn", abbrevHash);
  return `${abbrevHash}^ ↔ ${abbrevHash}`;
}

const HASH_REVISION = /^([0-9a-f]{7,64})([~^]\d*)?$/;

function formatRevisionDiffTitle(oldRef: string, newRef: string, shortHashLength: number) {
  return `${formatRevisionLabel(oldRef, shortHashLength)} ↔ ${formatRevisionLabel(newRef, shortHashLength)}`;
}

// A comparison may name a side by the ref the user picked (`HEAD`, a branch
// or a tag) instead of its hash; keep such labels whole and abbreviate only
// hashes, preserving a `^`/`~` suffix (e.g. a stash's third parent).
function formatRevisionLabel(ref: string, shortHashLength: number) {
  const hash = HASH_REVISION.exec(ref);
  if (hash === null) return ref;
  return `${abbrevCommit(hash[1], shortHashLength)}${hash[2] ?? ""}`;
}

/** The title `viewDiff` shows, shared so the GGL Diff tab names the same pair. */
function diffTitleFor(
  input: ViewDiffInput,
  oldRevision: string,
  newRevision: string,
  side: WorktreeSide | null
): string {
  const fileName = input.newFilePath.split("/").at(-1);
  if (side !== null) {
    const revision = side === "new" ? oldRevision : newRevision;
    return formatWorktreeDiffTitle(
      fileName,
      formatRevisionLabel(revision, input.shortHashLength),
      side
    );
  }
  if (input.oldRef === undefined && input.newRef === undefined) {
    const abbrevHash = abbrevCommit(input.commitHash, input.shortHashLength);
    return `${fileName} (${formatDiffTitle(input.type, abbrevHash)})`;
  }
  return `${fileName} (${formatRevisionDiffTitle(oldRevision, newRevision, input.shortHashLength)})`;
}

/**
 * The GGL Diff tab request for a commit-details file: the same two sides
 * `viewDiff` opens (labels ride as refs, a stashed untracked file as
 * `<hash>^`/`<hash>^3`). `"*"` names the working tree on its own side; an
 * added file has no left side and a deleted file no right side, whichever
 * kind the other side is — the empty side stands in for the file
 * `viewWorktreeDiff` finds missing on disk. Binary content needs no case
 * here: the engine source answers the tab's binary payload.
 */
export function buildCommitDetailsDiffRequest(input: ViewDiffInput): DiffTabRequest {
  const oldRevision = input.oldRef ?? `${input.commitHash}^`;
  const newRevision = input.newRef ?? input.commitHash;
  const side = worktreeSideOf(input.oldRef, input.newRef);
  return {
    repo: input.repo,
    left: diffTabLeftSide(input, oldRevision, side),
    right: diffTabRightSide(input, newRevision, side),
    title: diffTitleFor(input, oldRevision, newRevision, side)
  };
}

function diffTabLeftSide(
  input: ViewDiffInput,
  oldRevision: string,
  side: WorktreeSide | null
): DiffTabSide {
  if (input.type === "A") return { kind: "empty" };
  if (side === "old") return { kind: "workingTree", path: input.oldFilePath };
  return { kind: "revision", ref: oldRevision, path: input.oldFilePath };
}

function diffTabRightSide(
  input: ViewDiffInput,
  newRevision: string,
  side: WorktreeSide | null
): DiffTabSide {
  if (input.type === "D") return { kind: "empty" };
  if (side === "new") return { kind: "workingTree", path: input.newFilePath };
  return { kind: "revision", ref: newRevision, path: input.newFilePath };
}

/**
 * Open a commit-details file in the tab, or — while the tab cannot be fed
 * (D45's availability check, since a context key cannot be read back) — in
 * `vscode.diff` through `viewDiff` itself, saying so in the log.
 */
async function openCommitDetailsDiffTab(
  input: ViewDiffInput,
  openTab: (request: DiffTabRequest) => void,
  available: boolean,
  logFallback: () => void,
  reportOpenFailure: () => void
): Promise<boolean> {
  if (!available) {
    // The GGL Diff tab did not open (T1), whatever the fallback then does.
    reportOpenFailure();
    logFallback();
    return viewDiff(input);
  }
  try {
    openTab(buildCommitDetailsDiffRequest(input));
    return true;
  } catch {
    reportOpenFailure();
    return false;
  }
}

function resolveRepoFilePath(repo: string, filePath: string): string | null {
  const repoRoot = path.resolve(repo);
  const absolutePath = path.resolve(repoRoot, filePath);
  const relativePath = path.relative(repoRoot, absolutePath);
  if (relativePath === "" || relativePath.startsWith("..") || path.isAbsolute(relativePath)) {
    return null;
  }
  return absolutePath;
}

function resolveRepoRelativeFilePath(repo: string, filePath: string): string | null {
  const absolutePath = resolveRepoFilePath(repo, filePath);
  if (absolutePath === null) return null;
  return path.relative(path.resolve(repo), absolutePath).split(path.sep).join("/");
}

function getFileName(filePath: string) {
  return filePath.split("/").at(-1) ?? filePath;
}

async function viewFileAtRevision(
  repo: string,
  commitHash: string,
  filePath: string
): Promise<boolean> {
  const repoRelativePath = resolveRepoRelativeFilePath(repo, filePath);
  if (commitHash.trim() === "" || repoRelativePath === null) return false;

  try {
    const document = await vscode.workspace.openTextDocument(
      encodeDiffDocUri(repo, repoRelativePath, commitHash)
    );
    await vscode.window.showTextDocument(document, { preview: true });
    return true;
  } catch {
    return false;
  }
}

async function compareFileWithWorkingTree(
  repo: string,
  commitHash: string,
  filePath: string,
  shortHashLength: number
): Promise<boolean> {
  const repoRelativePath = resolveRepoRelativeFilePath(repo, filePath);
  const absolutePath = resolveRepoFilePath(repo, filePath);
  if (commitHash.trim() === "" || repoRelativePath === null || absolutePath === null) return false;

  const abbrevHash = abbrevCommit(commitHash, shortHashLength);
  const title = `${getFileName(repoRelativePath)} (${abbrevHash} ↔ ${l10n.t("diff.workingTree")})`;

  try {
    await vscode.commands.executeCommand(
      "vscode.diff",
      encodeDiffDocUri(repo, repoRelativePath, commitHash),
      vscode.Uri.file(absolutePath),
      title,
      { preview: true }
    );
    return true;
  } catch {
    return false;
  }
}

async function openFile(repo: string, filePath: string): Promise<boolean> {
  const absolutePath = resolveRepoFilePath(repo, filePath);
  if (absolutePath === null) return false;

  try {
    const document = await vscode.workspace.openTextDocument(vscode.Uri.file(absolutePath));
    await vscode.window.showTextDocument(document, { preview: true });
    return true;
  } catch {
    return false;
  }
}

async function chooseArchiveOutputPath(repo: string) {
  try {
    const uri = await vscode.window.showSaveDialog({
      defaultUri: vscode.Uri.file(repo),
      saveLabel: l10n.t("action.createArchive"),
      filters: {
        [l10n.t("dialog.archiveTarFilter")]: ["tar"],
        [l10n.t("dialog.archiveZipFilter")]: ["zip"]
      }
    });
    if (uri === undefined) return { canceled: true as const };

    const format = archiveFormatFromPath(uri.fsPath);
    if (format === null) {
      const extension = path.extname(uri.fsPath).slice(1) || "?";
      return {
        canceled: false as const,
        error: l10n.t("error.invalidArchiveExtension", extension)
      };
    }

    return {
      canceled: false as const,
      outputFilePath: uri.fsPath,
      format
    };
  } catch {
    return {
      canceled: false as const,
      error: l10n.t("error.unableToOpenArchiveSaveDialog")
    };
  }
}

async function openSourceControl(): Promise<boolean> {
  try {
    await vscode.commands.executeCommand("workbench.view.scm");
    return true;
  } catch {
    return false;
  }
}

async function openExternalUrl(url: string): Promise<boolean> {
  if (!isHttpUrl(url)) return false;
  try {
    return await vscode.env.openExternal(vscode.Uri.parse(url));
  } catch {
    return false;
  }
}

function isHttpUrl(value: string) {
  try {
    const url = new URL(value);
    return url.protocol === "http:" || url.protocol === "https:";
  } catch {
    return false;
  }
}

/** Asks the user for a folder with VS Code's folder picker; null when the picker is cancelled. */
async function pickFolder(title: string, openLabel: string): Promise<string | null> {
  const picked = await vscode.window.showOpenDialog({
    canSelectFolders: true,
    canSelectFiles: false,
    canSelectMany: false,
    title,
    openLabel
  });
  return picked?.[0]?.fsPath ?? null;
}

/** Asks for the folder a worktree was moved to; null when the picker is cancelled. */
function pickWorktreeFolder(): Promise<string | null> {
  return pickFolder(
    l10n.t("dialog.repairWorktree.pickFolder"),
    l10n.t("dialog.repairWorktree.pickFolderLabel")
  );
}

/**
 * Distinguishes a push failure after local branch creation succeeded so the
 * webview can refresh the newly created local branch while reporting the push
 * error separately through the single `registerAction` chokepoint.
 */
class CreateBranchPushError extends Error {
  constructor(message: string, options?: ErrorOptions) {
    super(message, options);
    this.name = "CreateBranchPushError";
  }
}

/**
 * Signals that pushing a newly created tag failed after local creation already
 * succeeded, so `registerAction` keeps telemetry/logging unified while telling
 * the webview to refresh the graph and show the push-error dialog.
 */
class TagPushAfterCreateError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "TagPushAfterCreateError";
  }
}

/**
 * Signals that Git kept some of the branches a prune was asked to delete. It
 * carries the whole result, because the others may be gone already.
 */
class PruneMergedPartialError extends Error {
  readonly result: GitPrunedBranches;

  constructor(result: GitPrunedBranches) {
    super(result.failed.map(({ branch, reason }) => `${branch}: ${reason}`).join("\n"));
    this.name = "PruneMergedPartialError";
    this.result = result;
  }
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/** An action's reply, adding what did succeed when only a part of the action failed. */
function buildActionResponse(
  command: RequestMessage["command"],
  status: GitCommandStatus,
  pushStatus: string | undefined,
  error: unknown
): ResponseMessage {
  if (pushStatus !== undefined) {
    return { command, status, pushStatus } as ResponseMessage;
  }
  if (error instanceof TagPushAfterCreateError) {
    return { command, status, pushFailed: true } as ResponseMessage;
  }
  if (error instanceof PruneMergedPartialError) {
    return { command, status, ...error.result } as ResponseMessage;
  }
  return { command, status } as ResponseMessage;
}

async function createAndOptionallyPushBranch(
  git: ReturnType<GitClient["getInstance"]>,
  msg: Extract<RequestMessage, { command: "createBranch" }>,
  recordGitCommand?: GitCommandRecorder
): Promise<void> {
  await createBranch(git, msg, recordGitCommand);
  if (msg.pushToRemotes === undefined || msg.pushToRemotes.length === 0) return;
  try {
    await pushBranch(
      git,
      {
        repo: msg.repo,
        branchName: msg.branchName,
        remotes: msg.pushToRemotes,
        setUpstream: msg.setUpstream === true,
        mode: "normal",
        noVerify: false
      },
      recordGitCommand
    );
  } catch (error: unknown) {
    throw new CreateBranchPushError(
      errorMessage(error),
      error instanceof Error ? { cause: error } : undefined
    );
  }
}

/**
 * Add Tag, optionally pushing the new tag (issue #84, an opt-in Workflow
 * Shortcut). The tag is created locally first; a failure there stops before
 * any push and is reported as Add Tag's own error. Only then is it pushed with
 * the same `pushTag` the Push Tag dialog uses, in the normal mode and with
 * hooks run, and a failed push leaves the local tag in place.
 */
async function runAddTagAction(
  git: ReturnType<GitClient["getInstance"]>,
  msg: Extract<RequestMessage, { command: "addTag" }>,
  record: GitCommandRecorder | undefined
): Promise<void> {
  await addTag(git, msg, record);
  const pushToRemotes = msg.pushToRemotes ?? [];
  if (pushToRemotes.length === 0) return;
  try {
    await pushTag(
      git,
      {
        repo: msg.repo,
        tagName: msg.tagName,
        remotes: pushToRemotes,
        mode: "normal",
        noVerify: false
      },
      record
    );
  } catch (e: unknown) {
    throw new TagPushAfterCreateError(errorMessage(e));
  }
}

export function registerMessageHandlers(
  bridge: WebviewBridge,
  deps: {
    config: Config;
    gitClient: GitClient;
    repoManager: RepoManager;
    repoSearch?: RepoSearch;
    extensionState: ExtensionState;
    avatarManager: AvatarManager;
    repoFileWatcher: RepoFileWatcher;
    extensionPath?: string;
    /**
     * The graph's effective language, so the settings hub is built in the
     * language the panel is actually showing rather than the editor's. The
     * panel owns it (the temporary switcher writes it there); this reads it
     * lazily so a switch applies to the next list without re-registering.
     */
    getLanguage?: () => string | undefined;
    outputChannel?: Pick<vscode.OutputChannel, "appendLine">;
    telemetry?: Pick<TelemetryReporter, "logFeature">;
    /** Re-opens the consent notification for the screen's Set now button. */
    telemetryConsentPrompt?: { promptIfUnset: () => Promise<void> };
    /** What agents propose (AT18, AT19). Without it, none can be started. */
    proposals?: Pick<
      Proposals,
      "start" | "startCommit" | "pageSays" | "pageSaysCommit" | "predict"
    >;
    /**
     * Opens the GGL Diff tab for a commit-details file. Defaults to D44's
     * panel fed by D45's engine source, assembled from this handler's live
     * deps the way `extension.ts` assembles it for Source Control (D46);
     * `extension.ts` is outside D47's Touch, so the assembly is repeated
     * here rather than hoisted into one shared place.
     */
    openDiffTab?: (request: DiffTabRequest) => void;
    /**
     * Opens the Reflog tab for a repository (F1-03). Defaults to the reflog
     * panel fed by the engine-first source, assembled from this handler's
     * live deps like the diff route above; each page reads through a Git
     * instance rooted at the tab's own repository, so a later graph repo
     * switch cannot redirect the retained tab's reads.
     */
    openReflogTab?: (repo: string) => void;
    /**
     * Opens the Deep Search tab on a search. Defaults to the tab fed by the
     * interim provider and this handler's live deps, like the reflog route
     * above; tests replace it.
     */
    openDeepSearchTab?: (opening: DeepSearchOpening) => void;
    /**
     * Opens the Statistics tab for a repository (F3-02). Defaults to the
     * statistics panel fed by F3-01's engine-only source, assembled from
     * this handler's live deps like the reflog route above.
     */
    openStatsTab?: (repo: string) => void;
    /**
     * Opens the Blame tab for a commit-details file (F4-07). Defaults to the
     * blame panel fed by the CLI blame source, assembled from this handler's
     * live deps like the reflog route above; tests replace it.
     */
    openBlameTab?: (target: BlameOpenTarget) => void;
    /** Whether the tab can be fed (D45); defaults to the engine check. */
    isDiffTabAvailable?: () => boolean;
    /** Whether the engine-only Statistics tab can be offered (F3-03); defaults to the engine check. */
    isStatsTabAvailable?: () => boolean;
  }
) {
  const {
    config,
    gitClient,
    repoManager,
    extensionState,
    avatarManager,
    repoFileWatcher,
    extensionPath = process.cwd(),
    getLanguage,
    outputChannel,
    telemetry,
    telemetryConsentPrompt
  } = deps;

  let currentRepo: string | null = null;
  const viewFeatures = createViewFeatureReporter(telemetry);
  // Tab opens that never reach a panel report their failure here (T1);
  // every open that reaches one is reported by the panel itself.
  const reportReflogOpen = createTabOpenReporter(telemetry, TAB_FEATURE_REFLOG);
  const reportDiffOpen = createTabOpenReporter(telemetry, TAB_FEATURE_DIFF);
  const reportBlameOpen = createTabOpenReporter(telemetry, TAB_FEATURE_BLAME);
  const reportStatisticsOpen = createTabOpenReporter(telemetry, TAB_FEATURE_STATISTICS);
  const reportDeepSearchOpen = createTabOpenReporter(telemetry, TAB_FEATURE_DEEP_SEARCH);
  const recordGitCommand: GitCommandRecorder | undefined = outputChannel
    ? (record) => {
        outputChannel.appendLine(formatGitCommandRecord(record));
        if (record.error?.stderr) outputChannel.appendLine(`  stderr: ${record.error.stderr}`);
      }
    : undefined;

  // The GGL Diff tab opening route, assembled as in `extension.ts` for
  // Source Control (D46) but from this handler's live deps; both defaults
  // read the backend live, so flipping the setting needs no reload.
  const openCommitDiffTab =
    deps.openDiffTab ??
    ((request: DiffTabRequest): void => {
      openGglDiffTab(
        request,
        createEngineDiffTabSource({
          gitPath: config.gitPath,
          backend: config.backend,
          isVerified: (repo) => deps.repoSearch?.isVerified(repo) ?? false
        }),
        {
          extensionPath,
          outputChannel: outputChannel ?? { appendLine: () => undefined },
          telemetry
        }
      );
    });
  /** Tabs outlive a switch of the graph's repository, so each reads through a Git of its own. */
  const createTabGit = (root: string) =>
    createSimpleGit({
      baseDir: root,
      binary: config.gitPath(),
      maxConcurrentProcesses: 6,
      trimmed: false
    });
  const openReflog =
    deps.openReflogTab ??
    ((repo: string): void => {
      openGglReflogTab(
        repo,
        createReflogSource({
          createGit: createTabGit,
          gitPath: config.gitPath,
          record: recordGitCommand,
          backend: config.backend,
          isVerified: (repoPath) => deps.repoSearch?.isVerified(repoPath) ?? false
        }),
        {
          extensionPath,
          outputChannel: outputChannel ?? { appendLine: () => undefined },
          telemetry,
          repoManager
        }
      );
    });
  const openDeepSearch =
    deps.openDeepSearchTab ??
    ((opening: DeepSearchOpening): void => {
      const reads = {
        createGit: createTabGit,
        gitPath: config.gitPath,
        record: recordGitCommand
      };
      openGglDeepSearchTab(
        opening,
        {
          search: (request, signal) =>
            readerFor(request.repo).deepSearch({
              ...request,
              signal,
              git: createTabGit(request.repo),
              dateType: config.dateType(),
              record: recordGitCommand
            }),
          runAction: (repo, action) => runRecoveryAction(reads, repo, action)
        },
        { extensionPath, telemetry, repoManager }
      );
    });
  const openBlame =
    deps.openBlameTab ??
    ((target: BlameOpenTarget): void => {
      openGglBlameTab(
        target,
        createBlameSource({
          createGit: createTabGit,
          gitPath: config.gitPath,
          record: recordGitCommand,
          backend: config.backend,
          isVerified: (repoPath) => deps.repoSearch?.isVerified(repoPath) ?? false
        }),
        {
          extensionPath,
          outputChannel: outputChannel ?? { appendLine: () => undefined },
          telemetry,
          // The popover's cross-links (F4-06), assembled like the commit
          // details diff route above; the avatar only what is already
          // cached and only while avatar fetching is on.
          openDiffTab: openCommitDiffTab,
          isDiffTabAvailable: () => diffTabAvailable(),
          avatarFor: (email) =>
            config.fetchAvatars() ? avatarManager.cachedAvatarImage(email) : Promise.resolve(null),
          issueLinkingFor: (repo) => repoManager.getRepos()[repo]?.issueLinking ?? null
        }
      );
    });
  const openStatistics =
    deps.openStatsTab ??
    ((repo: string): void => {
      openGglStatsTab(
        repo,
        createStatsSource({
          backend: config.backend,
          isVerified: (candidate) => deps.repoSearch?.isVerified(candidate) ?? false
        }),
        {
          extensionPath,
          outputChannel: outputChannel ?? { appendLine: () => undefined },
          telemetry
        }
      );
    });
  const diffTabAvailable =
    deps.isDiffTabAvailable ?? ((): boolean => isDiffTabAvailable({ backend: config.backend }));
  const statsTabAvailable =
    deps.isStatsTabAvailable ?? ((): boolean => isStatsTabAvailable({ backend: config.backend }));

  /**
   * Every repository read starts here. The preference is read live, so
   * flipping git-graph-libre.backend needs no reload, and the engine is
   * offered only a repository Git has confirmed it accepts (see
   * `RepoSearch.isVerified`); anything else is read by the CLI.
   */
  function readerFor(repo: string, forceCli = false) {
    return createRepoReader({
      preference: config.backend(),
      gitPath: config.gitPath(),
      forceCli,
      useMailmap: config.useMailmap(),
      unverified: !(deps.repoSearch?.isVerified(repo) ?? false)
    });
  }

  /** What lets the engine answer a worktree read: the same live gate as `readerFor`. */
  const worktreeGate = {
    backend: () => config.backend(),
    isVerified: (candidate: string) => deps.repoSearch?.isVerified(candidate) ?? false
  };
  const readWorktrees: WorktreeReader = (git, repo, record) =>
    readWorktreeList(git, repo, worktreeGate, record);

  /**
   * A failed graph read withdraws the repository's confirmation at once. Git
   * words its ownership refusal in the user's language, so the failure itself
   * is the signal rather than its text; the error screen the graph then shows
   * requests the rediscovery that re-confirms a repository that is fine.
   */
  function noteReadFailure(repo: string | null, error: GitQueryError | null) {
    if (repo !== null && error !== null) deps.repoSearch?.forgetVerification(repo);
  }

  function registerAction<T extends RequestMessage["command"]>(
    command: T,
    handler: (msg: Extract<RequestMessage, { command: T }>) => Promise<void>
  ) {
    bridge.onMessage(command, async (msg) => {
      let status: GitCommandStatus = null;
      let pushStatus: string | undefined;
      let caught: unknown;
      try {
        await handler(msg);
      } catch (e: unknown) {
        caught = e;
        if (e instanceof CreateBranchPushError) {
          pushStatus = e.message;
        } else {
          status = errorMessage(e);
        }
      }
      const failed = status !== null || pushStatus !== undefined;
      // Every mutating action funnels through here, so this one call
      // instruments the whole context-menu, dialog, and toolbar surface. Only
      // the command name and the outcome are sent — never `msg`, which carries
      // repository paths, branch names, and commit hashes.
      telemetry?.logFeature(command, !failed);
      if (failed) logApplication(command, "errorResponse");
      bridge.post(buildActionResponse(command, status, pushStatus, caught));
    });
  }

  /**
   * After a worktree is removed or pruned its folder is gone, so a repository
   * known at that path is dropped from the list. `removeRepo` closes its engine
   * handle; a path that was never a known repository still gets its handle closed.
   */
  async function forgetWorktrees(paths: string[]) {
    const canonical = new Set(await Promise.all(paths.map((p) => canonicalizePath(p))));
    const known = await Promise.all(
      Object.keys(repoManager.getRepos()).map(
        async (repo) => [repo, await canonicalizePath(repo)] as const
      )
    );
    let removed = false;
    for (const [repo, canonicalRepo] of known) {
      if (!canonical.has(canonicalRepo)) continue;
      repoManager.removeRepo(repo);
      removed = true;
    }
    for (const p of paths) closeEngineRepository(p);
    if (removed) repoManager.sendRepos();
  }

  /**
   * After a move the repository known at the old folder follows the worktree to
   * its new path, keeping its settings (W23, step 3). `removeRepo` closes
   * the old engine handle, and the new path is read as it is listed. A worktree
   * that was never a known repository only has its old handle closed.
   */
  async function followMovedWorktree(from: string, to: string) {
    const canonicalFrom = await canonicalizePath(from);
    const known = await Promise.all(
      Object.keys(repoManager.getRepos()).map(
        async (knownRepo) => [knownRepo, await canonicalizePath(knownRepo)] as const
      )
    );
    closeEngineRepository(from);
    const match = known.find(([, canonicalRepo]) => canonicalRepo === canonicalFrom);
    if (match === undefined) return;
    const [repo] = match;
    const repoState = repoManager.getRepos()[repo];
    repoManager.removeRepo(repo);
    repoManager.setRepoState(to, repoState);
    repoManager.sendRepos();
  }

  function getKnownRepoState(repo: string): GitRepoState {
    const repoState = repoManager.getRepos()[repo];
    if (repoState === undefined) throw new Error("Unknown repository.");
    return repoState;
  }

  function safeLoadExtensionSettings(): ExtensionSetting[] {
    try {
      return loadExtensionSettings(extensionPath, getLanguage?.());
    } catch {
      return [];
    }
  }

  // --- Action handlers ---

  registerAction("addRemote", (msg) => addRemote(gitClient.getInstance(), msg, recordGitCommand));
  registerAction("addTag", (msg) =>
    runAddTagAction(gitClient.getInstance(), msg, recordGitCommand)
  );
  registerAction("deleteTag", (msg) => deleteTag(gitClient.getInstance(), msg, recordGitCommand));
  registerAction("pushTag", (msg) => pushTag(gitClient.getInstance(), msg, recordGitCommand));
  registerAction("pushAllTags", (msg) =>
    pushAllTags(gitClient.getInstance(), msg, recordGitCommand)
  );
  registerAction("fetchRemotes", (msg) =>
    fetchRemotes(gitClient.getInstance(), msg, recordGitCommand)
  );
  registerAction("fetchTags", (msg) => fetchTags(gitClient.getInstance(), msg, recordGitCommand));
  registerAction("createBranch", (msg) =>
    createAndOptionallyPushBranch(gitClient.getInstance(), msg, recordGitCommand)
  );
  registerAction("createPullRequest", async (msg) => {
    if (msg.pushBeforeCreate) {
      await pushBranch(
        gitClient.getInstance(),
        {
          repo: msg.repo,
          branchName: msg.branchName,
          remotes: [msg.remoteName],
          setUpstream: true,
          mode: "normal",
          noVerify: false
        },
        recordGitCommand
      );
    }
    const url = buildPullRequestUrl({
      branchName: msg.branchName,
      remoteName: msg.remoteName,
      remoteUrl: msg.remoteUrl,
      baseBranch: msg.baseBranch,
      urlTemplate: msg.urlTemplate
    });
    if (!(await openExternalUrl(url))) throw new Error("Unable to open pull request URL.");
  });
  registerAction("deleteBranch", (msg) =>
    deleteBranch(gitClient.getInstance(), msg, recordGitCommand)
  );
  registerAction("pruneMergedBranches", async (msg) => {
    const { repo, targetBranch, branches, worktreeBranches } = msg;
    const result = await pruneMergedBranches(gitClient.getInstance(), {
      repo,
      targetBranch,
      branches,
      worktreeBranches,
      binary: config.gitPath(),
      recordGitCommand,
      readWorktrees
    });
    if (result.removedWorktrees.length > 0) await forgetWorktrees(result.removedWorktrees);
    if (result.failed.length > 0) throw new PruneMergedPartialError(result);
  });
  registerAction("addWorktree", async (msg) => {
    await addWorktree(gitClient.getInstance(), msg, recordGitCommand);
  });
  registerAction("removeWorktree", async (msg) => {
    await forgetWorktrees([await removeWorktree(gitClient.getInstance(), msg, recordGitCommand)]);
  });
  registerAction("pruneWorktrees", async (msg) => {
    await forgetWorktrees(await pruneWorktrees(gitClient.getInstance(), msg, recordGitCommand));
  });
  registerAction("repairWorktree", async (msg) => {
    const newPath = msg.newPath ?? (await pickWorktreeFolder());
    // A cancelled picker changes nothing.
    if (newPath === null) return;
    await repairWorktree(gitClient.getInstance(), { ...msg, newPath }, recordGitCommand);
  });
  registerAction("lockWorktree", (msg) =>
    lockWorktree(gitClient.getInstance(), msg, recordGitCommand)
  );
  registerAction("unlockWorktree", (msg) =>
    unlockWorktree(gitClient.getInstance(), msg, recordGitCommand)
  );
  registerAction("moveWorktree", async (msg) => {
    const { from, to } = await moveWorktree(gitClient.getInstance(), msg, recordGitCommand);
    await followMovedWorktree(from, to);
  });
  // The four open actions run as the hidden commands in commandManager, which
  // list the worktree again before acting, so a stale graph cannot open a removed path.
  registerAction("openWorktree", async (msg) => {
    await vscode.commands.executeCommand("git-graph-libre.openWorktree", msg);
  });
  registerAction("addWorktreeToWorkspace", async (msg) => {
    await vscode.commands.executeCommand("git-graph-libre.addWorktreeToWorkspace", msg);
  });
  registerAction("revealWorktree", async (msg) => {
    await vscode.commands.executeCommand("git-graph-libre.revealWorktree", msg);
  });
  registerAction("switchGraphToWorktree", async (msg) => {
    await vscode.commands.executeCommand("git-graph-libre.switchGraphToWorktree", msg);
  });
  registerAction("deleteRemote", (msg) =>
    deleteRemote(gitClient.getInstance(), msg, recordGitCommand)
  );
  registerAction("deleteRemoteBranch", (msg) =>
    deleteRemoteBranch(gitClient.getInstance(), msg, recordGitCommand)
  );
  registerAction("editRemote", (msg) => editRemote(gitClient.getInstance(), msg, recordGitCommand));
  registerAction("deleteOtherRef", (msg) =>
    deleteOtherRef(gitClient.getInstance(), msg, recordGitCommand)
  );
  registerAction("fetchIntoLocalBranch", (msg) =>
    fetchIntoLocalBranch(gitClient.getInstance(), msg, recordGitCommand)
  );
  registerAction("pullBranch", (msg) => pullBranch(gitClient.getInstance(), msg, recordGitCommand));
  registerAction("pruneRemote", (msg) =>
    pruneRemote(gitClient.getInstance(), msg, recordGitCommand)
  );
  registerAction("pushBranch", (msg) => pushBranch(gitClient.getInstance(), msg, recordGitCommand));
  registerAction("updateBranchFromUpstream", (msg) =>
    updateBranchFromUpstream(gitClient.getInstance(), msg, recordGitCommand)
  );
  registerAction("syncBranch", (msg) =>
    syncBranch(gitClient.getInstance(), {
      repo: msg.repo,
      branchName: msg.branchName,
      method: msg.method,
      localHash: msg.localHash,
      upstreamHash: msg.upstreamHash,
      binary: config.gitPath(),
      recordGitCommand,
      readWorktrees
    })
  );
  registerAction("renameBranch", (msg) =>
    renameBranch(gitClient.getInstance(), msg, recordGitCommand)
  );
  registerAction("checkoutBranch", (msg) =>
    checkoutBranch(gitClient.getInstance(), msg, recordGitCommand)
  );
  registerAction("checkoutAndFastForward", (msg) =>
    checkoutAndFastForward(gitClient.getInstance(), msg, recordGitCommand)
  );
  registerAction("checkoutCommit", (msg) =>
    checkoutCommit(gitClient.getInstance(), msg, recordGitCommand)
  );
  registerAction("cherrypickCommit", (msg) =>
    cherrypickCommit(gitClient.getInstance(), msg, recordGitCommand)
  );
  registerAction("commitFixup", (msg) =>
    commitFixup(
      gitClient.getInstance(),
      { ...msg, binary: config.gitPath(), shortHashLength: config.shortHashLength() },
      recordGitCommand
    )
  );
  registerAction("dropCommit", (msg) =>
    dropCommit(gitClient.getInstance(), { ...msg, binary: config.gitPath() }, recordGitCommand)
  );
  registerAction("dropCommitSelection", (msg) =>
    dropCommitSelection(
      gitClient.getInstance(),
      { ...msg, binary: config.gitPath() },
      recordGitCommand
    )
  );
  registerAction("editHeadCommitMessage", (msg) =>
    editHeadCommitMessage(gitClient.getInstance(), msg, recordGitCommand)
  );
  registerAction("resetFileToRevision", (msg) =>
    resetFileToRevision(gitClient.getInstance(), msg, recordGitCommand)
  );
  registerAction("revertCommit", (msg) =>
    revertCommit(gitClient.getInstance(), msg, recordGitCommand)
  );
  registerAction("resetToCommit", (msg) =>
    resetToCommit(gitClient.getInstance(), msg, recordGitCommand)
  );
  registerAction("mergeBranch", (msg) =>
    mergeBranch(gitClient.getInstance(), msg, recordGitCommand)
  );
  registerAction("mergeCommit", (msg) =>
    mergeCommit(gitClient.getInstance(), msg, recordGitCommand)
  );
  registerAction("rebaseCurrentBranch", (msg) =>
    rebaseCurrentBranch(gitClient.getInstance(), msg, recordGitCommand)
  );
  /** The person's own rebase, or one that an agent proposed and they started. */
  async function startInteractiveRebase({
    proposal,
    ...own
  }: Extract<RequestMessage, { command: "interactiveRebase" }>) {
    if (proposal === undefined) {
      return runInteractiveRebase(
        gitClient.getInstance(),
        { ...own, binary: config.gitPath() },
        recordGitCommand
      );
    }
    if (deps.proposals === undefined) throw new Error("Unknown proposal.");
    const { entries, autostash = false } = own;
    return deps.proposals.start(proposal.id, { entries, edited: proposal.edited, autostash });
  }

  bridge.onMessage("rebaseProposalState", ({ id, state }) => deps.proposals?.pageSays(id, state));
  bridge.onMessage("commitProposalState", ({ id, state }) =>
    deps.proposals?.pageSaysCommit(id, state)
  );
  registerAction("commitProposal", async (msg) => {
    if (deps.proposals === undefined) throw new Error("Unknown proposal.");
    await deps.proposals.startCommit(msg.proposal.id, {
      message: msg.message,
      edited: msg.proposal.edited
    });
  });
  registerAction("interactiveRebase", async (msg) => {
    const result = await startInteractiveRebase(msg);
    // A pause is a successful start (the in-progress surface takes over);
    // a refusal surfaces Git's own words as the action's error.
    if (result.outcome === "failed" || result.outcome === "invalid-todo") {
      throw new Error(
        result.stderr.trim() === "" ? "The interactive rebase could not be started." : result.stderr
      );
    }
  });
  registerAction("continueRebase", (msg) =>
    continueRebase(
      gitClient.getInstance(),
      { repo: msg.repo, binary: config.gitPath() },
      recordGitCommand
    )
  );
  registerAction("skipRebase", (msg) =>
    skipRebase(
      gitClient.getInstance(),
      { repo: msg.repo, binary: config.gitPath() },
      recordGitCommand
    )
  );
  registerAction("abortRebase", (msg) =>
    abortRebase(
      gitClient.getInstance(),
      { repo: msg.repo, binary: config.gitPath() },
      recordGitCommand
    )
  );
  registerAction("multiMerge", (msg) =>
    startMultiMerge(gitClient.getInstance(), { ...msg, binary: config.gitPath() }, recordGitCommand)
  );
  registerAction("continueMultiMerge", (msg) =>
    continueMultiMerge(
      gitClient.getInstance(),
      { repo: msg.repo, binary: config.gitPath() },
      recordGitCommand
    )
  );
  registerAction("abortMultiMerge", (msg) =>
    abortMultiMerge(
      gitClient.getInstance(),
      { repo: msg.repo, binary: config.gitPath() },
      recordGitCommand
    )
  );
  registerAction("squashCommitSelection", (msg) =>
    squashCommitSelection(
      gitClient.getInstance(),
      { ...msg, binary: config.gitPath() },
      recordGitCommand
    )
  );
  registerAction("undoLastCommit", (msg) =>
    undoLastCommit(gitClient.getInstance(), msg, recordGitCommand)
  );
  registerAction("applyStash", (msg) => applyStash(gitClient.getInstance(), msg, recordGitCommand));
  registerAction("branchFromStash", (msg) =>
    branchFromStash(gitClient.getInstance(), msg, recordGitCommand)
  );
  registerAction("dropStash", (msg) => dropStash(gitClient.getInstance(), msg, recordGitCommand));
  registerAction("popStash", (msg) => popStash(gitClient.getInstance(), msg, recordGitCommand));
  registerAction("pushStash", (msg) => pushStash(gitClient.getInstance(), msg, recordGitCommand));
  registerAction("resetUncommittedChanges", (msg) =>
    resetUncommittedChanges(gitClient.getInstance(), msg, recordGitCommand)
  );
  registerAction("cleanUntrackedFiles", (msg) =>
    cleanUntrackedFiles(gitClient.getInstance(), msg, recordGitCommand)
  );
  registerAction("stageFiles", (msg) => stageFiles(gitClient.getInstance(), msg, recordGitCommand));
  registerAction("unstageFiles", (msg) =>
    unstageFiles(gitClient.getInstance(), msg, recordGitCommand)
  );
  registerAction("createArchive", async (msg) => {
    const output = await chooseArchiveOutputPath(msg.repo);
    if (output.canceled) return;
    if ("error" in output) throw new Error(output.error);

    await createArchive(
      gitClient.getInstance(),
      {
        repo: msg.repo,
        ref: msg.ref,
        outputFilePath: output.outputFilePath,
        format: output.format
      },
      recordGitCommand
    );
  });
  registerAction("editUserDetails", (msg) =>
    editUserDetails(gitClient.getInstance(), msg, recordGitCommand)
  );
  registerAction("deleteUserDetails", (msg) =>
    deleteUserDetails(gitClient.getInstance(), msg, recordGitCommand)
  );
  registerAction("exportRepoConfig", async (msg) => {
    const repoState = getKnownRepoState(msg.repo);
    repoFileWatcher.mute();
    try {
      await exportRepoConfigFile(msg.repo, repoState);
    } finally {
      repoFileWatcher.unmute();
    }
  });

  // Not routed through registerAction: it is not a git action, it has no
  // outcome to report, and telemetry is by definition off while the question
  // it re-opens is unanswered.
  bridge.onMessage("showTelemetryConsent", async () => {
    await telemetryConsentPrompt?.promptIfUnset();
  });

  // The status indicator's popup asks when a hover over it begins. Outside
  // registerAction for the same reason as above: a read of the extension's
  // own state, with no git outcome to record.
  bridge.onMessage("componentStatus", async () => {
    bridge.post({
      command: "componentStatus",
      components: await buildComponentStatus({
        preference: config.backend(),
        gitPath: config.gitPath()
      })
    });
  });

  // --- Query handlers ---

  // The panel's running remote tag read, if any; `dispose` ends it.
  let remoteTagsRead: AbortController | null = null;

  bridge.onMessage("remoteTags", (msg) => {
    const tagRemotesMode = config.showTagRemotes();
    if (tagRemotesMode === "off") {
      // Off means no process and no network, even for a webview that asks.
      bridge.post({
        command: "remoteTags",
        requestId: msg.requestId,
        repo: msg.repo,
        tags: {},
        unavailableRemotes: [],
        error: null
      });
      return;
    }
    // A newer request for this panel (a repository switch, a refresh) makes
    // the running read stale.
    remoteTagsRead?.abort();
    const read = new AbortController();
    remoteTagsRead = read;
    // Not awaited: the bridge mutes the file watcher while a handler runs, and
    // a network read must not hold that. The real work is traced instead, so
    // the request log shows its duration, and a failed post is only logged.
    void traceRequest("remoteTags.read", msg.requestId, async () => {
      const result = await remoteTags({
        repo: msg.repo,
        gitPath: config.gitPath(),
        recordGitCommand,
        signal: read.signal,
        mode: tagRemotesMode
      });
      if (read.signal.aborted) return;
      await bridge.post({
        command: "remoteTags",
        requestId: msg.requestId,
        repo: msg.repo,
        ...result
      });
    }).catch((error: unknown) => {
      outputChannel?.appendLine(
        `[remoteTags] reply not delivered: ${error instanceof Error ? error.message : String(error)}`
      );
    });
  });

  const checkSubversion = createSubversionCheck({
    createGit: (repo) =>
      createSimpleGit({
        baseDir: repo,
        binary: config.gitPath(),
        maxConcurrentProcesses: 2,
        trimmed: false
      }),
    record: recordGitCommand,
    areOtherRefsShown: (repo) =>
      isRevealSettingOn(repo, "includeOtherRefs", repoManager) ||
      isRevealSettingOn(repo, "includeUnreachableCommits", repoManager),
    wasNoticeShown: (repo) => extensionState.wasSubversionNoticeShown(repo),
    markNoticeShown: (repo) => extensionState.markSubversionNoticeShown(repo),
    askToShowOtherRefs: async () => {
      const show = l10n.t("subversion.showOtherRefs");
      const answer = await vscode.window.showInformationMessage(
        l10n.t("subversion.notice"),
        show,
        l10n.t("subversion.notNow")
      );
      return answer === show;
    },
    showOtherRefs: async (repo) => {
      const state = repoManager.getRepos()[repo];
      if (state === undefined) return;
      repoManager.setRepoState(repo, { ...state, includeOtherRefs: "enabled" });
      await bridge.post({ command: "enableRepoSetting", repo, setting: "includeOtherRefs" });
    },
    reportTrace: async (repo, tracked) => {
      await bridge.post({ command: "subversionTrace", repo, tracked });
    }
  });

  bridge.onMessage("loadCommits", async (msg) => {
    // `forceCli` is the hidden menu's one-off Git CLI reload.
    const preference = config.backend();
    const reader = readerFor(msg.repo, msg.forceCli === true);
    const result = await reader.loadCommits({
      branchName: msg.branchName,
      branches: msg.branches,
      authors: msg.authors,
      tags: msg.tags,
      maxCommits: msg.maxCommits,
      showRemoteBranches: msg.showRemoteBranches,
      hiddenRemotes: msg.hiddenRemotes,
      hiddenBranches: config.hideBranches(),
      showTags: msg.showTags,
      includeReflog: msg.includeReflog,
      includeOtherRefs: msg.includeOtherRefs === true,
      includeUnreachableCommits: msg.includeUnreachableCommits,
      onlyFollowFirstParent: msg.onlyFollowFirstParent,
      commitOrdering: msg.commitOrdering,
      showStashes: msg.showStashes === true,
      hard: msg.hard,
      dateType: config.dateType(),
      showUncommittedChanges: config.showUncommittedChanges(),
      repoPath: msg.repo,
      git: gitClient.getInstance(),
      recordGitCommand,
      // The forced reload asks Git for everything, its worktree list included.
      readWorktrees: msg.forceCli === true ? undefined : readWorktrees
    });
    noteReadFailure(msg.repo, result.error);
    logReadResponse("loadCommits", describeCommitCounts(result), result.error);

    // History recovery, the signed-tag badge and submodule repositories are
    // features nobody invokes — they change what the graph contains or which
    // repositories it offers — so the action chokepoint above cannot see them.
    // Reported from here, once per session each.
    viewFeatures.recordCommitLoad({
      includeReflog: msg.includeReflog === true,
      includeOtherRefs: msg.includeOtherRefs === true,
      includeUnreachableCommits: msg.includeUnreachableCommits === true,
      // The same predicate the query uses to decide whether it looks for
      // hidden commits at all, so an enabled setting under an active filter is
      // not counted.
      showsAllRefs:
        selectedLogRefs({
          branches: msg.branches,
          legacyBranchName: msg.branchName,
          tags: msg.tags
        }) === null,
      commits: result.commits,
      // The whole repository set, because a submodule is only recognizable as
      // one against its parent. Read here rather than remembered from the
      // last `loadRepos` so a submodule discovered by a watcher tick mid-
      // session is not missed.
      repoPaths: Object.keys(repoManager.getRepos()),
      repo: msg.repo,
      // The reader's session flag: true only when the engine actually served
      // a read, so the signal means "installed and in effect", never a count.
      engineServed: didEngineServeRead(),
      // How the engine fared, for the failure signals: the reason it could
      // not start (git-cli never tries, and reads as null), and whether any
      // read so far failed outright or was handed back to the CLI.
      engineUnavailable: engineUnavailableReason(preference),
      engineFailed: didEngineFailRead(),
      engineDeclined: didEngineDeclineRead(),
      forcedCli: msg.forceCli === true
    });

    bridge.post({
      command: "loadCommits",
      requestId: msg.requestId,
      ...result
    });
  });

  // Signature status for the commits the graph shows, read after the page has
  // rendered: the graph load never verifies signatures, so it never waits on
  // GPG. Always the CLI — verification is a permanent non-goal of the engine.
  bridge.onMessage("commitSignatures", async (msg) => {
    bridge.post({
      command: "commitSignatures",
      requestId: msg.requestId,
      repo: msg.repo,
      ...(await commitSignatures(gitClient.getInstance(), {
        hashes: msg.hashes,
        repo: msg.repo,
        gitPath: config.gitPath(),
        recordGitCommand
      }))
    });
  });

  // File and folder icons from the user's active VS Code icon theme, read
  // after commit details have already rendered with default icons. Theme
  // assets travel as data URIs so theme changes never rewrite webview.options.
  let handlersDisposed = false;
  const fileIcons = createFileIconService({
    log: (line) => outputChannel?.appendLine(line)
  });
  const fileIconThemeSubscription = fileIcons.onThemeChanged(() => {
    if (handlersDisposed) return;
    void Promise.resolve(bridge.post({ command: "fileIconThemeChanged" })).catch(() => undefined);
  });

  bridge.onMessage("fileIcons", async (msg) => {
    const result = await fileIcons.resolveIcons({
      files: msg.files,
      folders: msg.folders,
      loadedFontRevision: msg.loadedFontRevision
    });
    if (handlersDisposed) return;
    bridge.post({
      command: "fileIcons",
      requestId: msg.requestId,
      ...result
    });
  });

  bridge.onMessage("loadBranches", async (msg) => {
    const result = await loadBranches(gitClient.getInstance(), {
      showRemoteBranches: msg.showRemoteBranches,
      hiddenRemotes: msg.hiddenRemotes,
      hiddenBranches: config.hideBranches(),
      hard: msg.hard,
      currentRepo: currentRepo ?? "",
      gitPath: config.gitPath(),
      recordGitCommand,
      readWorktrees
    });
    noteReadFailure(currentRepo, result.error);
    if (result.error !== null) logApplication("loadBranches", "errorResponse");
    bridge.post({ command: "loadBranches", requestId: msg.requestId, ...result });
  });

  bridge.onMessage("loadRepoInfo", async (msg) => {
    const reader = readerFor(msg.repo, msg.forceCli === true);
    const result = await reader.loadRepoInfo({
      repoPath: msg.repo,
      showStashes: msg.showStashes,
      git: gitClient.getInstance(),
      recordGitCommand
    });
    noteReadFailure(msg.repo, result.error);
    logReadResponse("loadRepoInfo", describeRepoInfoCounts(result), result.error);
    bridge.post({ command: "loadRepoInfo", requestId: msg.requestId, ...result });
    if (result.error !== null) return;
    // Not awaited: its notification waits for the user.
    checkSubversion(msg.repo).catch((error: unknown) => {
      outputChannel?.appendLine(
        `[subversion] check failed: ${error instanceof Error ? error.message : String(error)}`
      );
    });
  });

  bridge.onMessage("loadExtensionSettings", (msg) => {
    let status: string | null = null;
    let settings: ExtensionSetting[] = [];
    try {
      settings = loadExtensionSettings(extensionPath, getLanguage?.());
    } catch (error: unknown) {
      status = error instanceof Error ? error.message : String(error);
    }
    bridge.post({ command: "loadExtensionSettings", requestId: msg.requestId, settings, status });
  });

  bridge.onMessage("fileHistory", async (msg) => {
    const git =
      currentRepo !== null && currentRepo !== msg.repo
        ? createSimpleGit({
            baseDir: msg.repo,
            binary: config.gitPath(),
            maxConcurrentProcesses: 2,
            trimmed: false
          })
        : gitClient.getInstance();
    bridge.post({
      command: "fileHistory",
      requestId: msg.requestId,
      repo: msg.repo,
      ...(await loadFileHistory(
        git,
        msg.repo,
        {
          filePath: msg.filePath,
          limit: msg.maxResults,
          follow: msg.follow,
          dateType: config.dateType(),
          includeLoadCount: true
        },
        recordGitCommand
      ))
    });
  });

  bridge.onMessage("commitDetails", async (msg) => {
    const reader = readerFor(msg.repo);
    bridge.post({
      command: "commitDetails",
      ...(await reader.loadCommitDetails({
        commitHash: msg.commitHash,
        dateType: config.dateType(),
        repoPath: msg.repo,
        git: gitClient.getInstance(),
        recordGitCommand
      }))
    });
  });

  bridge.onMessage("uncommittedDetails", async (msg) => {
    const details = await uncommittedDetails(gitClient.getInstance(), {
      repo: msg.repo,
      worktree: msg.worktree,
      binary: config.gitPath(),
      recordGitCommand,
      readWorktrees
    });
    // The staging panel is a shown feature with no command behind it, so the
    // action chokepoint above cannot see it. Recorded here, after the query
    // produced the panel's data — and the fixed id only, never `msg`, which
    // carries the repository path.
    //
    // `grouped` decides the folder-tree signal, and is computed here rather
    // than in the reporter so no path ever crosses into the telemetry module:
    // tree mode selected *and* a change actually in a subdirectory, which is
    // the difference between the feature taking effect and merely being on.
    // `changes` is null when the query failed; a failed load shows no tree.
    // Only the open worktree's staging panel counts: another worktree's
    // read-only panel is a look, not the staging feature taking effect.
    if (msg.worktree === null) {
      const changePaths = [
        ...(details.changes?.staged ?? []),
        ...(details.changes?.unstaged ?? [])
      ];
      viewFeatures.recordUncommittedDetailsOpened({
        grouped:
          config.uncommittedFileViewMode() === "tree" &&
          changePaths.some((file) => file.path.includes("/"))
      });
    }
    bridge.post({
      command: "uncommittedDetails",
      requestId: msg.requestId,
      worktree: msg.worktree,
      ...details
    });
  });

  bridge.onMessage("commitComparison", async (msg) => {
    const reader = readerFor(msg.repo);
    bridge.post({
      command: "commitComparison",
      ...(await reader.loadCommitComparison({
        commitHash: msg.commitHash,
        baseRef: msg.baseRef,
        compareRef: msg.compareRef,
        dateType: config.dateType(),
        repoPath: msg.repo,
        git: gitClient.getInstance(),
        recordGitCommand
      }))
    });
  });

  bridge.onMessage("tagDetails", async (msg) => {
    bridge.post({
      command: "tagDetails",
      ...(await tagDetails(gitClient.getInstance(), {
        repo: msg.repo,
        tagName: msg.tagName,
        recordGitCommand
      }))
    });
  });

  bridge.onMessage("worktreeStatus", (msg) => {
    // Not awaited, like `remoteTags`: the bridge mutes the file watcher
    // while a handler runs and for a moment after, and one read can take
    // seconds per slow worktree — a change made in that time would go
    // unseen. The read cannot set the watcher off itself, because Git runs
    // it without taking the index lock (`GIT_OPTIONAL_LOCKS=0`).
    void traceRequest("worktreeStatus.read", msg.requestId, async () => {
      const result = await worktreeStatus(gitClient.getInstance(), {
        ...worktreeGate,
        repo: msg.repo,
        paths: msg.paths,
        binary: config.gitPath(),
        recordGitCommand,
        readWorktrees
      });
      // The rows' signal, only while they are shown: a popup read with the
      // setting off shows no row, so it must not count as one seen.
      if (config.showWorktreeChanges()) {
        viewFeatures.recordWorktreeStatus({
          hasChanges: Object.values(result.statuses).some((status) => status.state === "dirty")
        });
      }
      await bridge.post({
        command: "worktreeStatus",
        requestId: msg.requestId,
        repo: msg.repo,
        ...result
      });
    }).catch((error: unknown) => {
      outputChannel?.appendLine(
        `[worktreeStatus] reply not delivered: ${error instanceof Error ? error.message : String(error)}`
      );
    });
  });

  bridge.onMessage("worktreeChanges", async (msg) => {
    bridge.post({
      command: "worktreeChanges",
      requestId: msg.requestId,
      ...(await worktreeChanges(gitClient.getInstance(), {
        repo: msg.repo,
        path: msg.path,
        recordGitCommand
      }))
    });
  });

  bridge.onMessage("branchPushDefaults", async (msg) => {
    bridge.post({
      command: "branchPushDefaults",
      requestId: msg.requestId,
      ...(await branchPushDefaults(gitClient.getInstance(), {
        repo: msg.repo,
        branch: msg.branch,
        recordGitCommand
      }))
    });
  });

  bridge.onMessage("branchSyncState", async (msg) => {
    bridge.post({
      command: "branchSyncState",
      requestId: msg.requestId,
      repo: msg.repo,
      ...(await branchSyncState(gitClient.getInstance(), {
        repo: msg.repo,
        branch: msg.branch,
        binary: config.gitPath(),
        recordGitCommand,
        readWorktrees
      }))
    });
  });

  bridge.onMessage("nearestTag", async (msg) => {
    bridge.post({
      command: "nearestTag",
      requestId: msg.requestId,
      repo: msg.repo,
      ...(await loadNearestTag(
        gitClient.getInstance(),
        { repo: msg.repo, commitHash: msg.commitHash },
        recordGitCommand
      ))
    });
  });

  bridge.onMessage("mergedBranches", async (msg) => {
    bridge.post({
      command: "mergedBranches",
      requestId: msg.requestId,
      repo: msg.repo,
      ...(await mergedBranches(gitClient.getInstance(), {
        repo: msg.repo,
        targetBranch: msg.targetBranch,
        binary: config.gitPath(),
        recordGitCommand,
        readWorktrees,
        readMergedRefs: (repo, target) => readMergedRefs(repo, target, worktreeGate)
      }))
    });
  });

  bridge.onMessage("rebaseRange", async (msg) => {
    bridge.post({
      command: "rebaseRange",
      requestId: msg.requestId,
      repo: msg.repo,
      ...(await loadRebaseRange(gitClient.getInstance(), {
        repo: msg.repo,
        base: msg.base,
        recordGitCommand,
        readWorktrees
      }))
    });
  });

  /** For the person's own plan, or for an agent's, which starts no program before the click. */
  function predictPlan({
    repo,
    base,
    entries,
    proposalId
  }: Extract<RequestMessage, { command: "rebasePrediction" }>) {
    if (proposalId !== undefined) {
      if (deps.proposals === undefined) throw new Error("Unknown proposal.");
      return deps.proposals.predict(proposalId, entries);
    }
    const binary = config.gitPath();
    const input = { repo, base, entries, binary, recordGitCommand };
    return predictRebaseConflicts(gitClient.getInstance(), input);
  }

  bridge.onMessage("rebasePrediction", async (msg) => {
    bridge.post({
      command: "rebasePrediction",
      requestId: msg.requestId,
      repo: msg.repo,
      ...(await predictPlan(msg))
    });
  });

  bridge.onMessage("rebaseDialogPrediction", async (msg) => {
    bridge.post({
      command: "rebaseDialogPrediction",
      requestId: msg.requestId,
      repo: msg.repo,
      ...(await predictPlainRebaseConflicts(gitClient.getInstance(), {
        repo: msg.repo,
        target: msg.target,
        binary: config.gitPath(),
        recordGitCommand
      }))
    });
  });

  bridge.onMessage("operationState", async (msg) => {
    bridge.post({
      command: "operationState",
      requestId: msg.requestId,
      repo: msg.repo,
      ...(await loadOperationState(gitClient.getInstance(), {
        repo: msg.repo,
        recordGitCommand
      }))
    });
  });

  bridge.onMessage("fixupDialogInfo", async (msg) => {
    bridge.post({
      command: "fixupDialogInfo",
      requestId: msg.requestId,
      repo: msg.repo,
      ...(await loadFixupDialogInfo(gitClient.getInstance(), {
        repo: msg.repo,
        target: msg.target,
        shortHashLength: config.shortHashLength(),
        recordGitCommand
      }))
    });
  });

  // A folder field's Browse button: the folder the user picks fills its
  // field. The title names the asking dialog; the button stays "Choose
  // Folder" for both, because picking alone creates and moves nothing.
  bridge.onMessage("pickFolder", async (msg) => {
    const title =
      msg.purpose === "moveWorktree"
        ? l10n.t("dialog.moveWorktree.pickFolder")
        : l10n.t("dialog.createWorktree.pickFolder");
    bridge.post({
      command: "pickFolder",
      requestId: msg.requestId,
      path: await pickFolder(title, l10n.t("dialog.createWorktree.pickFolderLabel"))
    });
  });

  bridge.onMessage("resolveRef", async (msg) => {
    bridge.post({
      command: "resolveRef",
      requestId: msg.requestId,
      ...(await resolveRef(gitClient.getInstance(), {
        repo: msg.repo,
        ref: msg.ref,
        recordGitCommand
      }))
    });
  });

  // --- Infrastructure handlers ---

  bridge.onMessage("selectRepo", (msg) => {
    currentRepo = msg.repo;
    gitClient.setRepo(msg.repo);
    extensionState.setLastActiveRepo(msg.repo);
    repoManager.markRepoOpened(msg.repo);
    repoFileWatcher.start(msg.repo);
  });

  bridge.onMessage("loadRepos", async (msg) => {
    if (msg.check && deps.repoSearch) {
      await deps.repoSearch.searchWorkspaceForRepos();
      return;
    }
    if (!msg.check || !(await repoManager.checkReposExist())) {
      bridge.post({
        command: "loadRepos",
        repos: repoManager.getRepos(),
        lastActiveRepo: extensionState.getLastActiveRepo(),
        layout: repoManager.getLayout()
      });
    }
  });

  bridge.onMessage("importRepoConfig", async (msg) => {
    let status: string | null = null;
    let state: GitRepoState | null = null;
    try {
      state = await importRepoConfigFile(msg.repo, getKnownRepoState(msg.repo));
      repoManager.setRepoState(msg.repo, state);
    } catch (error: unknown) {
      status = error instanceof Error ? error.message : String(error);
    }
    bridge.post({ command: "importRepoConfig", repo: msg.repo, status, state });
  });

  bridge.onMessage("updateExtensionSetting", async (msg) => {
    let status: string | null = null;
    let settings: ExtensionSetting[] = [];
    let reloadRequired = false;
    try {
      settings = await updateExtensionSetting(extensionPath, msg.key, msg.value, getLanguage?.());
    } catch (error: unknown) {
      status = error instanceof Error ? error.message : String(error);
      settings = safeLoadExtensionSettings();
      reloadRequired = error instanceof SettingNotRegisteredError;
    }
    bridge.post({
      command: "updateExtensionSetting",
      key: msg.key,
      status,
      settings,
      reloadRequired
    });
  });

  bridge.onMessage("reloadWindow", async () => {
    await vscode.commands.executeCommand("workbench.action.reloadWindow");
  });

  bridge.onMessage("exportExtensionSettings", async () => {
    let status: string | null = null;
    let exportedPath: string | null = null;
    try {
      exportedPath = await exportExtensionSettingsFile(extensionPath);
    } catch (error: unknown) {
      status = error instanceof Error ? error.message : String(error);
    }
    bridge.post({ command: "exportExtensionSettings", status, exportedPath });
  });

  bridge.onMessage("importExtensionSettings", async () => {
    let status: string | null = null;
    let settings: ExtensionSetting[] = [];
    let importedKeys: string[] = [];
    let skippedKeys: string[] = [];
    let reloadRequired = false;
    try {
      const result = await importExtensionSettingsFile(extensionPath, getLanguage?.());
      settings = result.settings;
      importedKeys = result.importedKeys;
      skippedKeys = result.skippedKeys;
    } catch (error: unknown) {
      status = error instanceof Error ? error.message : String(error);
      settings = safeLoadExtensionSettings();
      reloadRequired = error instanceof SettingNotRegisteredError;
    }
    bridge.post({
      command: "importExtensionSettings",
      status,
      settings,
      importedKeys,
      skippedKeys,
      reloadRequired
    });
  });

  bridge.onMessage("fetchAvatar", (msg) => {
    avatarManager.fetchAvatarImage(msg.email, msg.repo, msg.commits);
  });

  bridge.onMessage("saveRepoState", (msg) => {
    repoManager.setRepoState(msg.repo, msg.state);
  });

  bridge.onMessage("copyToClipboard", async (msg) => {
    const success = await copyToClipboard(msg.data);
    // The Worktrees popup's Copy Path button is the one clipboard write that
    // is a worktree button (T1), and this route sits outside
    // registerAction. `type` is our own webview's fixed label for it; only
    // the outcome is sent — never `data`, which is the path itself.
    if (msg.type === "Worktree Path") telemetry?.logFeature("copyWorktreePath", success);
    bridge.post({
      command: "copyToClipboard",
      type: msg.type,
      success
    });
  });

  bridge.onMessage("viewDiff", async (msg) => {
    bridge.post({
      command: "viewDiff",
      success: await viewDiff({
        repo: msg.repo,
        commitHash: msg.commitHash,
        oldFilePath: msg.oldFilePath,
        newFilePath: msg.newFilePath,
        type: msg.type,
        shortHashLength: config.shortHashLength(),
        oldRef: msg.oldRef,
        newRef: msg.newRef
      })
    });
  });

  bridge.onMessage("viewComparisonChanges", async (msg) => {
    const result = await viewComparisonChanges({
      repo: msg.repo,
      oldRef: msg.oldRef,
      newRef: msg.newRef,
      fileChanges: msg.fileChanges,
      shortHashLength: config.shortHashLength()
    });
    // A canceled size question opened nothing, and nothing failed.
    if (!result.canceled) telemetry?.logFeature("viewComparisonChanges", result.success);
    bridge.post({
      command: "viewComparisonChanges",
      success: result.success,
      canceled: result.canceled
    });
  });

  bridge.onMessage("openDiffTab", async (msg) => {
    bridge.post({
      command: "openDiffTab",
      success: await openCommitDetailsDiffTab(
        {
          repo: msg.repo,
          commitHash: msg.commitHash,
          oldFilePath: msg.oldFilePath,
          newFilePath: msg.newFilePath,
          type: msg.type,
          shortHashLength: config.shortHashLength(),
          oldRef: msg.oldRef,
          newRef: msg.newRef
        },
        openCommitDiffTab,
        diffTabAvailable(),
        () => outputChannel?.appendLine("[diffTab] unavailable; falling back to vscode.diff"),
        () => reportDiffOpen(false)
      )
    });
  });

  // The graph toolbar's Reflog button: open the tab for the repository the
  // graph shows. Only a known repository is read — the webview names its
  // own, and anything else is refused rather than opened, which reports a
  // failed open (T1); an opened tab is reported by its panel.
  bridge.onMessage("showReflog", (msg) => {
    if (Object.hasOwn(repoManager.getRepos(), msg.repo)) openReflog(msg.repo);
    else reportReflogOpen(false);
  });

  // "Search full history": the same rule as the Reflog button above. What the
  // graph asks for crosses the webview boundary, so it is normalized here.
  bridge.onMessage("showDeepSearch", ({ repo, query, filters }) => {
    if (!Object.hasOwn(repoManager.getRepos(), repo)) {
      reportDeepSearchOpen(false);
      return;
    }
    openDeepSearch({
      repo,
      query: normalizeDeepSearchQuery(query),
      filters: normalizeDeepSearchFilters(filters)
    });
  });

  // Commit Details file context menu's "Show Blame" action (F4-07):
  // validate both the known repository and a safe repo-relative path before
  // opening the Blame tab. Refused requests report a failed open (T1b);
  // valid opens are reported by the panel itself when their first load settles.
  bridge.onMessage("showBlame", (msg) => {
    if (
      !Object.hasOwn(repoManager.getRepos(), msg.repo) ||
      typeof msg.filePath !== "string" ||
      msg.filePath.includes("\0")
    ) {
      reportBlameOpen(false);
      return;
    }
    const repoRelativePath = resolveRepoRelativeFilePath(msg.repo, msg.filePath);
    if (repoRelativePath === null) {
      reportBlameOpen(false);
      return;
    }
    const rawRev = typeof msg.rev === "string" ? msg.rev.trim() : "";
    const rev = rawRev === "" || rawRev === "*" ? null : rawRev;
    openBlame({
      repo: msg.repo,
      filePath: repoRelativePath,
      rev,
      targetLine: typeof msg.targetLine === "number" ? msg.targetLine : null
    });
  });

  // The graph toolbar's Statistics button, gated on engine availability (F3-03).
  bridge.onMessage("showStatistics", (msg) => {
    if (!statsTabAvailable()) {
      outputChannel?.appendLine("[statsTab] unavailable; refusing showStatistics");
      reportStatisticsOpen(false);
      return;
    }
    if (Object.hasOwn(repoManager.getRepos(), msg.repo)) openStatistics(msg.repo);
    else reportStatisticsOpen(false);
  });

  bridge.onMessage("viewFileAtRevision", async (msg) => {
    bridge.post({
      command: "viewFileAtRevision",
      success: await viewFileAtRevision(msg.repo, msg.commitHash, msg.filePath)
    });
  });

  bridge.onMessage("compareFileWithWorkingTree", async (msg) => {
    bridge.post({
      command: "compareFileWithWorkingTree",
      success: await compareFileWithWorkingTree(
        msg.repo,
        msg.commitHash,
        msg.filePath,
        config.shortHashLength()
      )
    });
  });

  bridge.onMessage("openFile", async (msg) => {
    bridge.post({
      command: "openFile",
      success: await openFile(msg.repo, msg.filePath)
    });
  });

  bridge.onMessage("openSourceControl", async () => {
    bridge.post({
      command: "openSourceControl",
      success: await openSourceControl()
    });
  });

  bridge.onMessage("openExternalUrl", async (msg) => {
    bridge.post({
      command: "openExternalUrl",
      success: await openExternalUrl(msg.url)
    });
  });

  bridge.onMessage("openExternalDirDiff", async (msg) => {
    let configured = true;
    let success = false;
    try {
      configured = (
        await openExternalDirDiff(gitClient.getInstance(), {
          repo: msg.repo,
          baseRef: msg.baseRef,
          compareRef: msg.compareRef,
          gitPath: config.gitPath(),
          recordGitCommand
        })
      ).configured;
      success = configured;
    } catch {
      success = false;
    }
    bridge.post({ command: "openExternalDirDiff", configured, success });
  });

  return {
    /** Ends the panel's running remote tag read and file-icon listeners; call when the panel is disposed. */
    dispose: () => {
      handlersDisposed = true;
      remoteTagsRead?.abort();
      fileIconThemeSubscription.dispose();
      fileIcons.dispose();
    },
    onPanelShown: () => {
      currentRepo = null;
    }
  };
}
