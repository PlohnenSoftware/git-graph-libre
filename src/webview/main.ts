// SPDX-License-Identifier: AGPL-3.0-or-later AND MIT

import type {
  BranchSyncStateResult,
  CommitOrdering,
  DateType,
  GitCommandStatus,
  GitCommitDetails,
  GitCommitNode,
  GitCommitSignature,
  GitFileChange,
  GitFileHistoryEntry,
  GitFixupReference,
  GitMultiMergeMode,
  GitMultiMergeSource,
  GitMultiMergeState,
  GitOperationStateResult,
  GitPrunedBranches,
  GitPushBranchMode,
  GitQueryError,
  GitRebaseRangeResult,
  GitRemote,
  GitRepoConfig,
  GitRepoInfo,
  GitResetMode,
  GitStash,
  GitSyncBranchMethod,
  GitTagDetails,
  GitUncommittedChanges,
  GitWorktree,
  MergedBranchesResult,
  QueryResult,
  WorktreeChangeStatus
} from "@/backend/types";
import { COMMIT_ORDERINGS, GIT_FIXUP_REFERENCES, GIT_PUSH_BRANCH_MODES } from "@/backend/types";
import { abbrevCommit } from "@/backend/utils/string";
import { normalizeContextMenuActionsVisibility } from "@/contextMenuVisibility";
import { octicon } from "@/octicons";
import { parseRefBadgeOverflowMode } from "@/refBadgeOverflowMode";
import { branchesShownOnLoad, parseBranchNames } from "./branchesOnLoad";
import {
  alterGitFileTree,
  applyCommitDetailsFileIcons,
  buildFileIconFontCss,
  COMMIT_DETAILS_COLLAPSED_HEIGHT,
  COMMIT_DETAILS_DEFAULT_HEIGHT,
  COMMIT_DETAILS_KEYBOARD_RESIZE_STEP,
  COMMIT_DETAILS_MAX_HEIGHT,
  COMMIT_DETAILS_MIN_HEIGHT,
  type CommitComparisonDisplay,
  type CommitDetailsFileIcons,
  type CommitDetailsSection,
  clampCommitDetailsHeight,
  collectCommitDetailsIconTargets,
  generateGitFileTree,
  renderCommitDetailsRowHtml,
  updateFolderIconElement
} from "./commitDetailsView";
import { findCommitIndexes, formatFindMatchCount } from "./commitFind";
import {
  applyComponentStatus,
  closeComponentStatusPopup,
  initComponentStatus,
  renderSettingsComponentStatus
} from "./componentStatus";
import {
  bindDialogChecklistFilter,
  dialogChecklistDefaultValue,
  dialogChecklistValue,
  renderDialogChecklist
} from "./dialogChecklist";
import { createDialogFocus, isDialogConfirmKey } from "./dialogFocus";
import { Dropdown, type DropdownOption } from "./dropdown";
import { createFailureScreenReporter } from "./failureScreen";
import { Graph, parentsBeyondPage } from "./graph";
import { resolveGlobalShortcut } from "./keyboardShortcuts";
import { renderMultiMergeBanner } from "./multiMergeBanner";
import {
  branchSourcesOf,
  commitSourceOf,
  mergeableSelection,
  multiMergeBranchOptions,
  multiMergeDateInput,
  multiMergeDateOf,
  multiMergeModeOf,
  multiMergeTargetOptions,
  suggestedMergeDate
} from "./multiMergeDialog";
import {
  COMMIT_MESSAGE_ID,
  COMMIT_NOTICE_ID,
  commitProposalHtml,
  messageEdited
} from "./proposalDialog";
import {
  keptBranchesNote,
  pruneMergedInputs,
  pruneMergedReport,
  pruneMergedSelection,
  pruneMergedTitle,
  removableWorktreeBranches
} from "./pruneMergedDialog";
import { renderRebaseBanner } from "./rebaseBanner";
import {
  createProposalState,
  createRebaseEditorState,
  createRebasePredictionLine,
  distinctHashLength,
  findOtherWorktreeForBranch,
  openRebaseEditorDialog,
  proposalBaseLabel,
  type RebaseEditorController,
  type RebaseEditorState,
  type RebasePredictionLine
} from "./rebaseEditor";
import { RefBadgeLayout } from "./refBadgeLayout";
import { RefBadgePopover, refBadgePopoverCommit } from "./refBadgePopover";
import { groupCommitRefs, type ParsedRemoteBranch, parseRemoteBranchName } from "./refLabels";
import {
  buildRemoteDropdownOptions,
  parseRemotesControlMode,
  resolveRemoteSelectionChange,
  selectedRemoteDropdownValues
} from "./remoteFilter";
import { buildRepoOptions } from "./repoOptions";
import {
  applyExtensionSettingsSearchFilter,
  normalizeRepoBooleanOverride,
  type RepoBooleanSettingKey,
  renderSettingsWidget,
  resolveRepoBooleanOverride
} from "./settingsWidget";
import { getStatusStripSnapshot, setStatusStrip, statusStripShows } from "./statusStrip";
import {
  syncBranchPlan,
  syncDivergedTitle,
  syncFetchingText,
  syncInfoDialog,
  syncMenuTitle,
  syncMethodInputs,
  syncMethodOf,
  syncPushTitle
} from "./syncBranch";
import { formatToolbarPullLabel, resolveToolbarPullState } from "./toolbarPull";
import {
  getStagingDropAction,
  getWorktreeFileOpenAction,
  isUncommittedSection,
  renderUncommittedDetailsRowHtml,
  type UncommittedSection
} from "./uncommittedDetailsView";
import { formatRelativeDate, getMonth, pad2 } from "./utils/date";
import {
  addListenerToClass,
  insertAfter,
  SHORT_REVEAL_HIGHLIGHT_MS,
  startRevealHighlight
} from "./utils/dom";
import { arraysEqual, ELLIPSIS, refInvalid, worktreeFolderName } from "./utils/git";
import { escapeHtml, unescapeHtml } from "./utils/html";
import { svgIcons } from "./utils/icons";
import { extractIssueLinks } from "./utils/linkify";
import { rewritePaletteLightnessChroma, toOklch } from "./utils/oklchColor";
import { getRepoBasename } from "./utils/repoName";
import { incrementTagName } from "./utils/tagAutoName";
import { sendMessage, vscode } from "./utils/vscode";
import {
  buildWorktreeListLabels,
  lifecycleRowActions,
  statusCandidates,
  type WorktreeFooterAction,
  WorktreePopup,
  type WorktreeRowAction
} from "./worktreeList";
import { isCommitRow, withWorktreeRows } from "./worktreeRows";

const fileHistoryMaxResults = 50;
const failureScreens = createFailureScreenReporter(sendMessage);
window.addEventListener("pagehide", () => failureScreens.dispose(), { once: true });
const FILTER_SHOW_ALL_VALUE = "";
const KEPT_FOCUS_INPUT_IDS = new Set([
  "settingsExtensionSearchInput",
  "settingsBranchesOnLoadNames"
]);
const HEAD_REF_VALUE = "HEAD";
const REF_DROPDOWN_DISPLAY_CHARS = 40;
const AUTHOR_DROPDOWN_DISPLAY_CHARS = 30;
const DEFAULT_REVEAL_HIGHLIGHT_COLOR = "oklch(90% 0.25 150 / 0.42)";
// Conventional Commits type prefix for graph-row coloring (PF9). Matches only
// the six colored words at the start of the raw subject, followed by an
// optional scope in parentheses, an optional "!", and ":".
const COMMIT_TYPE_PREFIX_REGEX = /^(feat|fix|docs|test|refactor|perf)(?:\([^()\r\n]+\))?!?:/;
/**
 * The most commits a reveal reads before it asks. A commit the graph can never
 * show (hidden by `onlyFollowFirstParent`, say) would otherwise make it read a
 * whole history, which for a very large repository means drawing a table the
 * webview cannot comfortably hold. At this size the user is asked whether to
 * search further, and each yes doubles the size at which it asks again.
 */
const REVEAL_MAX_COMMITS = 50_000;

const HIDEABLE_COLUMNS = ["date", "author", "commit", "signature"] as const;
type HideableColumn = (typeof HIDEABLE_COLUMNS)[number];
const COLUMN_HIDE_CLASSES: Record<HideableColumn, string> = {
  date: "hideDateCol",
  author: "hideAuthorCol",
  commit: "hideCommitCol",
  signature: "hideSignatureCol"
};
/** The graph and description columns, which can't be hidden. */
const FIXED_COLUMN_COUNT = 2;
const COLUMN_VISIBILITY_STATE_VERSION = 1;
const SIGNATURE_COLUMN_DEFAULT_WIDTH = 64;
const SIGNATURE_COLUMN_SETTING_KEY = "git-graph-libre.columns.signature";
const USE_MAILMAP_SETTING_KEY = "git-graph-libre.repository.useMailmap";
const COMMIT_SIGNATURE_PRESENTATIONS: Record<
  NonNullable<GitCommitNode["signature"]>["status"],
  { glyph: string; tone: string; label: string }
> = {
  valid: { glyph: svgIcons.verified, tone: "valid", label: l10n.signatureValid },
  "valid-untrusted": {
    glyph: "!",
    tone: "warning",
    label: l10n.signatureValidUntrusted
  },
  bad: { glyph: "×", tone: "invalid", label: l10n.signatureBad },
  expired: { glyph: "!", tone: "warning", label: l10n.signatureExpired },
  "expired-key": {
    glyph: "!",
    tone: "warning",
    label: l10n.signatureExpiredKey
  },
  "revoked-key": {
    glyph: "×",
    tone: "invalid",
    label: l10n.signatureRevokedKey
  },
  unverifiable: { glyph: "?", tone: "unknown", label: l10n.signatureUnverifiable },
  unknown: { glyph: "?", tone: "unknown", label: l10n.signatureUnknown }
};
const REPO_BOOLEAN_SETTING_KEYS: readonly RepoBooleanSettingKey[] = [
  "includeReflog",
  "includeOtherRefs",
  "includeUnreachableCommits",
  "onlyFollowFirstParent",
  "showRemoteBranches",
  "showStashes",
  "showTags"
];

function trimRepoTrailingSeparators(repo: string) {
  const minimumLength =
    repo.length >= 3 && repo[1] === ":" && (repo[2] === "\\" || repo[2] === "/") ? 3 : 1;
  let end = repo.length;
  while (end > minimumLength && (repo[end - 1] === "/" || repo[end - 1] === "\\")) end -= 1;
  return repo.slice(0, end);
}

function isHideableColumn(value: string): value is HideableColumn {
  return (HIDEABLE_COLUMNS as readonly string[]).includes(value);
}

function isCommitOrdering(value: string): value is CommitOrdering {
  return (COMMIT_ORDERINGS as readonly string[]).includes(value);
}

function isRepoBooleanSettingKey(value: string | undefined): value is RepoBooleanSettingKey {
  return value !== undefined && (REPO_BOOLEAN_SETTING_KEYS as readonly string[]).includes(value);
}

/**
 * How close two right-clicks on the version must be to open the hidden menu.
 * Matches the platform's usual double-click window closely enough that an
 * accidental pair is unlikely and a deliberate one never misses.
 */
const HIDDEN_MENU_CLICK_WINDOW_MS = 500;

/**
 * English by design, like the menu it heads — see `buildHiddenMenu()`.
 */
const HIDDEN_MENU_HEADER: ContextMenuHeader = {
  title: "Hidden menu",
  caption: "Temporary language, one-off reload · this tab only"
};

/** The hidden menu's one-off reload; English like the rest of the menu. */
const HIDDEN_MENU_RELOAD_WITH_CLI = "Reload once with Git CLI";

/** The startup screen's "Show diagnostics", reachable from a working graph too. */
const HIDDEN_MENU_SHOW_DIAGNOSTICS = "Show diagnostics";
const HIDDEN_MENU_OPEN_LOG_FILE = "Open log file";
const HIDDEN_MENU_COPY_RECENT_LOG = "Copy recent log";

function requireElement<T extends HTMLElement = HTMLElement>(id: string): T {
  const elem = document.getElementById(id);
  if (elem === null) throw new Error(`Missing webview element #${id}`);
  return elem as T;
}

function closestHTMLElement(target: EventTarget | null, selector: string): HTMLElement | null {
  return target instanceof Element ? (target.closest(selector) as HTMLElement | null) : null;
}

function formatQueryError(error: GitQueryError | null): string | null {
  if (error === null) return null;

  const parts = [error.message];
  if (error.stderr !== null && error.stderr !== error.message) parts.push(error.stderr);
  if (error.task !== null) parts.push(`Git task: ${error.task}`);
  if (error.exitCode !== null) parts.push(`Exit code: ${error.exitCode}`);
  return parts.join("\n");
}

/**
 * The comparison-header label for a typed "Compare with…" ref: the text the
 * user picked, unless it is (a prefix of) the resolved hash — a raw hash
 * shows as its abbreviation instead.
 */
function compareWithLabel(ref: string, resolvedHash: string): string | undefined {
  const isHash =
    /^[0-9a-f]+$/i.test(ref) && resolvedHash.toLowerCase().startsWith(ref.toLowerCase());
  return isHash ? undefined : ref;
}

function createEmptyGitConfig(): GitRepoConfig {
  return {
    userName: { local: null, global: null },
    userEmail: { local: null, global: null }
  };
}

function normalizeFilterSelection(values: readonly string[] | null | undefined): string[] | null {
  if (values === null || values === undefined || values.includes(FILTER_SHOW_ALL_VALUE)) {
    return null;
  }

  const selected = values.filter((value, index) => value !== "" && values.indexOf(value) === index);
  return selected.length === 0 ? null : selected;
}

function normalizeCustomBranchGlobPattern(
  value: GGL.JsonValue
): GGL.CustomBranchGlobPattern | null {
  if (!isJsonObject(value)) return null;
  const name = value.name;
  const glob = value.glob;
  if (typeof name !== "string" || typeof glob !== "string") return null;
  const trimmedName = name.trim();
  const trimmedGlob = glob.trim();
  if (trimmedName === "" || trimmedGlob === "") return null;
  return {
    name: trimmedName,
    glob: trimmedGlob.startsWith("--glob=") ? trimmedGlob : `--glob=${trimmedGlob}`
  };
}

/** A known tag remote mode, else the default (`origin`): a stale boolean is not one. */
function parseTagRemotesMode(value: unknown): GGL.TagRemotesMode {
  return value === "off" || value === "all" || value === "origin" ? value : "origin";
}

function isJsonObject(value: GGL.JsonValue): value is { [key: string]: GGL.JsonValue } {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/**
 * Maps each branch checked out in a worktree other than the current one to the
 * paths of those worktrees. A branch checked out twice (via
 * --ignore-other-worktrees) lists both; detached and bare worktrees have no branch.
 */
export function branchWorktreeMap(worktrees: GitWorktree[]): Map<string, string[]> {
  const map = new Map<string, string[]>();
  for (const worktree of worktrees) {
    if (worktree.isCurrent || worktree.branch === null) continue;
    const paths = map.get(worktree.branch) ?? [];
    paths.push(worktree.path);
    map.set(worktree.branch, paths);
  }
  return map;
}

/**
 * Maps each commit another worktree sits on with a detached HEAD to those
 * worktrees, for the row marker (W12). The current worktree's own HEAD is
 * left out: it already carries the HEAD dot. A worktree on a branch is left
 * out too: its commit carries the branch badge. Two worktrees can share a
 * detached commit, so each hash lists every one of them.
 */
export function detachedWorktreeHeadMap(worktrees: GitWorktree[]): Map<string, GitWorktree[]> {
  const map = new Map<string, GitWorktree[]>();
  for (const worktree of worktrees) {
    if (worktree.isCurrent || !worktree.detached || worktree.head === null) continue;
    const holders = map.get(worktree.head) ?? [];
    holders.push(worktree);
    map.set(worktree.head, holders);
  }
  return map;
}

/**
 * The local branch a remote checkout would collide with, decided from the
 * branches and upstreams the webview already holds — never from Git's
 * translated "already exists" after the fact (W24, issue #45). A branch with
 * the name the checkout would create wins; otherwise the first local branch,
 * in branch-list order, that already tracks the clicked remote branch under
 * another name (the state W05's old suggested name left behind). Null when
 * the checkout can create its branch freely.
 */
export function existingLocalBranchForRemote(
  suggestedName: string,
  remoteRef: string,
  localBranches: readonly string[],
  upstreams: Record<string, string | null>
): string | null {
  if (localBranches.includes(suggestedName)) return suggestedName;
  for (const branch of localBranches) {
    if (upstreams[branch] === remoteRef) return branch;
  }
  return null;
}

/** A placeholder of the worktree folder template: `${repo}` or `${branch}`. */
const WORKTREE_PLACEHOLDER = /\$\{(repo|branch)\}/g;
const ABSOLUTE_FOLDER = /^(?:[/\\]|[A-Za-z]:[/\\])/;
/** The drive and root a path starts with; a `..` segment never climbs above them. */
const FOLDER_ROOT = /^(?:[A-Za-z]:)?[/\\]?/;

/**
 * The folder template text, trimmed (W22F). Empty means the default folder, and
 * so does anything that is not text, so a stale or hand-edited value is safe.
 * Mirrors `normalizeWorktreePathTemplate` in `src/config.ts`.
 */
export function normalizeWorktreePathTemplate(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}

/** The finish step's choices after a worktree is created (decision Y8). */
type WorktreeFinishChoice = "newWindow" | "workspace" | "switch" | "nothing";

/** A `loadBranches` response as the view applies it; saved state replays one too. */
type LoadedBranches = {
  requestId: number | null;
  branches: string[];
  head: string | null;
  hard: boolean;
  isRepo: boolean;
  worktrees: GitWorktree[];
  upstreams: Record<string, string | null>;
  errorReason?: string | null;
};

/** A saved finish choice, else the first one offered: an older saved state has none (W22F). */
function normalizeWorktreeFinish(value: unknown): WorktreeFinishChoice {
  return value === "workspace" || value === "switch" || value === "nothing" ? value : "newWindow";
}

/** The parent folder of a repository path (null when it has none) and the folder's own name. */
function splitRepoPath(repoPath: string): { parent: string | null; repoName: string } {
  let end = repoPath.length;
  while (end > 0 && (repoPath[end - 1] === "/" || repoPath[end - 1] === "\\")) end -= 1;
  const trimmed = repoPath.slice(0, end);
  const lastSeparator = Math.max(trimmed.lastIndexOf("/"), trimmed.lastIndexOf("\\"));
  if (lastSeparator === -1) return { parent: null, repoName: trimmed };
  return { parent: trimmed.slice(0, lastSeparator), repoName: trimmed.slice(lastSeparator + 1) };
}

/** The template with `${repo}` and `${branch}` filled in; any other `${...}` is left as written. */
function fillWorktreeTemplate(template: string, repoName: string, name: string): string {
  const values: Record<string, string> = { repo: repoName, branch: name };
  return template.replace(WORKTREE_PLACEHOLDER, (_match, key: string) => values[key] ?? "");
}

/**
 * Drops `.` segments and resolves `..` ones, so the dialog shows the folder Git
 * is given. A `..` at a root stays there; a relative path keeps the `..` it
 * cannot resolve.
 */
function resolveFolderSegments(folder: string, separator: string): string {
  const root = FOLDER_ROOT.exec(folder)?.[0] ?? "";
  const kept: string[] = [];
  for (const segment of folder.slice(root.length).split(/[/\\]/)) {
    if (segment === "" || segment === ".") continue;
    if (segment !== "..") kept.push(segment);
    else if (kept.length > 0 && kept.at(-1) !== "..") kept.pop();
    else if (root === "") kept.push(segment);
  }
  return root + kept.join(separator);
}

/**
 * The default folder for a new worktree (decision Y7): a `<repo>.worktrees`
 * folder beside the repository, holding one folder per checked-out name, so
 * `<parent>/<repo>.worktrees/<branch>`. A folder template (W22F) replaces that
 * folder: a relative template is taken from the repository's parent folder, an
 * absolute one is used as written. The separator follows the repository path's
 * own, and the name is used as given. The user edits the result in the dialog,
 * and the backend refuses a folder that cannot take a worktree.
 */
export function defaultWorktreePath(repoPath: string, name: string, template = ""): string {
  const separator = repoPath.includes("\\") ? "\\" : "/";
  const { parent, repoName } = splitRepoPath(repoPath);
  const folder =
    template === ""
      ? `${repoName}.worktrees${separator}${name}`
      : fillWorktreeTemplate(template, repoName, name);
  const absolute = template !== "" && ABSOLUTE_FOLDER.test(folder);
  const joined = parent === null || absolute ? folder : `${parent}${separator}${folder}`;
  return resolveFolderSegments(joined, separator);
}

/** What the Create Worktree dialog was opened from, and where it starts (W22). */
export type CreateWorktreeSource = {
  /** What the title and the checkout options name: a branch, remote branch, commit or tag. */
  label: string;
  /** The commit-ish a new branch or a detached HEAD starts from. */
  startPoint: string;
  /** The last path segment of the default folder. */
  folderName: string;
  /** An existing local branch the dialog may offer to check out, when one fits. */
  branch: string | null;
  /** The new branch name to pre-fill (a remote branch's parsed local name). */
  newBranchName: string;
  /** The checkout mode selected when the dialog opens. */
  mode: "branch" | "new" | "detach";
};

/** The worktrees other than the current one that have `branch` checked out (W11). */
export function otherWorktreesHoldingBranch(
  worktrees: readonly GitWorktree[],
  branch: string
): GitWorktree[] {
  return worktrees.filter((worktree) => !worktree.isCurrent && worktree.branch === branch);
}

/**
 * The Create Worktree source as the dialog may offer it (P1b, V11): a branch
 * another worktree has checked out cannot be checked out again, so that mode
 * drops out and the dialog opens on a new branch from it (a detached HEAD at
 * its tip stays the other mode). Every other source is returned unchanged.
 */
export function resolveCreateWorktreeSource(
  source: CreateWorktreeSource,
  worktrees: readonly GitWorktree[]
): CreateWorktreeSource {
  if (source.branch === null) return source;
  if (otherWorktreesHoldingBranch(worktrees, source.branch).length === 0) return source;
  return { ...source, branch: null, mode: "new" };
}

export type WorktreeCheckoutStrings = {
  checkedOutInWorktree: string;
  worktreeLocked: string;
  worktreeLockedNoReason: string;
  worktreeMissing: string;
};

/** A worktree named in a dialog's text by its folder; the full path shows on hover. */
function worktreeNameHtml(worktreePath: string): string {
  const name = escapeHtml(worktreeFolderName(worktreePath));
  return `<span title="${escapeHtml(worktreePath)}">${name}</span>`;
}

/**
 * "Checked out in worktree <folder> (<path>)", plus the locked or missing
 * state when Git reports one (W11). Shared by the badge tooltip and the
 * context-menu header so the two surfaces cannot drift apart.
 */
export function describeWorktreeCheckout(
  worktree: GitWorktree,
  strings: WorktreeCheckoutStrings
): string {
  const parts = [
    strings.checkedOutInWorktree
      .replace("{0}", () => worktreeFolderName(worktree.path))
      .replace("{1}", () => worktree.path)
  ];
  if (worktree.locked !== null) {
    const reason = worktree.locked.reason;
    parts.push(
      reason === ""
        ? strings.worktreeLockedNoReason
        : strings.worktreeLocked.replace("{0}", () => reason)
    );
  }
  if (worktree.prunable !== null) parts.push(strings.worktreeMissing);
  return parts.join(", ");
}

type DeleteBranchPart = {
  branchName: string;
  forceDelete: boolean;
  deleteOnRemotes?: string[];
};

type ExistingBranchDialogContext = {
  existing: string;
  suggestedName: string;
  remoteRef: string;
  worktreePath: string | null;
  checkedOutHere: boolean;
  alreadyAtRemote: boolean;
};

/**
 * The question shown when a remote checkout meets an existing local branch:
 * the branch is held by another worktree, is already checked out in this
 * worktree (possibly already at the remote ref's commit), has the proposed
 * name, or already tracks the clicked remote branch under another name.
 */
function existingBranchMessage(context: ExistingBranchDialogContext): string {
  const { existing, suggestedName, remoteRef, worktreePath, checkedOutHere, alreadyAtRemote } =
    context;
  const ref = (name: string) => `<code>${escapeHtml(name)}</code>`;
  if (worktreePath !== null) {
    // A dialog sentence names a worktree by its folder, with the full path on
    // hover: the path itself wrapped the chip over two lines.
    const folder = `<code title="${escapeHtml(worktreePath)}">${escapeHtml(worktreeFolderName(worktreePath))}</code>`;
    return l10n.dialogOpenWorktreeMessage
      .replace("{0}", () => ref(existing))
      .replace("{1}", () => folder);
  }
  if (checkedOutHere && alreadyAtRemote) {
    const template =
      existing === suggestedName
        ? l10n.dialogCheckoutRemoteCheckedOutUpToDate
        : l10n.dialogCheckoutRemoteTracksCheckedOutUpToDate;
    return template.replace("{0}", () => ref(existing)).replace("{1}", () => ref(remoteRef));
  }
  if (checkedOutHere) {
    return existing === suggestedName
      ? l10n.dialogCheckoutRemoteCheckedOut.replace("{0}", () => ref(existing))
      : l10n.dialogCheckoutRemoteTracksCheckedOut
          .replace("{0}", () => ref(existing))
          .replace("{1}", () => ref(remoteRef));
  }
  if (existing === suggestedName) {
    return l10n.dialogCheckoutRemoteExists.replace("{0}", () => ref(existing));
  }
  return l10n.dialogCheckoutRemoteTracks
    .replace("{0}", () => ref(existing))
    .replace("{1}", () => ref(remoteRef));
}

/**
 * The commit types the autosquash dialog offers. The backend also takes
 * `amend`, which has no place in the dialog.
 */
const FIXUP_DIALOG_KINDS = ["fixup", "squash", "reword"] as const;
type FixupCommitKind = (typeof FIXUP_DIALOG_KINDS)[number];

/** What the autosquash dialog needs to know about the commit it targets. */
type AutosquashTargetInfo = {
  stagedCount: number;
  targetShortHash: string;
  targetSubject: string;
  targetMessage: string;
};
/** The dialog's two selects lead its form, so their positions in its values are fixed. */
const AUTOSQUASH_TYPE_AT = 0;
const AUTOSQUASH_REFERENCE_AT = 1;
function autosquashKindOf(values: string[]): FixupCommitKind {
  return FIXUP_DIALOG_KINDS.find((kind) => kind === values[AUTOSQUASH_TYPE_AT]) ?? "fixup";
}
function autosquashReferenceOf(values: string[]): GitFixupReference {
  return (
    GIT_FIXUP_REFERENCES.find((reference) => reference === values[AUTOSQUASH_REFERENCE_AT]) ??
    "hash"
  );
}

class GitGraphView {
  private gitRepos: GGL.GitRepoSet;
  /** How the repositories group into Git repositories, and the worktrees outside the workspace. */
  private repoLayout: GGL.RepoLayout | undefined = viewState.repoLayout;
  private gitBranches: string[] = [];
  private gitBranchHead: string | null = null;
  /** Every worktree of the current repository, from the last branch read; not persisted. */
  private gitWorktrees: GitWorktree[] = [];
  /** Local branch to its upstream's short name, or null when it tracks nothing. */
  private gitUpstreams: Record<string, string | null> = {};
  /** Derived from gitWorktrees: the branches checked out elsewhere, by path. */
  private gitBranchWorktrees = new Map<string, string[]>();
  /** Derived from gitWorktrees: commits another worktree's detached HEAD sits on. */
  private gitDetachedWorktreeHeads = new Map<string, GitWorktree[]>();
  private gitAuthors: string[] = [];
  private gitTags: string[] = [];
  private gitRemotes: GitRemote[] = [];
  /** Repositories the host found to track Subversion. */
  private readonly subversionRepos = new Set<string>();
  private remoteTagsResult: QueryResult<"remoteTags"> | null = null;
  private remoteTagsRepo = "";
  private remoteTagsRequestId: number | null = null;
  /** A hard refresh keeps the shown snapshot and asks again; the reply replaces it. */
  private remoteTagsRevalidate = false;
  /** The last operation-state answer, for `operationStateRepo` only; not persisted. */
  private operationState: GitOperationStateResult | null = null;
  private operationStateRepo = "";
  private operationStateRequestId: number | null = null;
  /** The banner rendering last published, so an unchanged answer skips the DOM. */
  private rebaseBannerKey = "";
  /** A banner control is running; its buttons stay disabled until it answers. */
  private rebaseControlBusy = false;
  private gitStashes: GitStash[] = [];
  private gitConfig: GitRepoConfig = createEmptyGitConfig();
  private commits: GitCommitNode[] = [];
  private commitHead: string | null = null;
  private commitLookup: { [hash: string]: number } = {};
  /**
   * Signature status by commit hash, for `signaturesRepo` only. The graph load
   * never verifies signatures, so this is what fills the column: a commit
   * answered once keeps its status across refreshes and "Load More" pages
   * instead of going back to pending. The toolbar's refresh button empties it,
   * so newly imported or trusted keys are picked up on request.
   */
  private readonly signatures = new Map<string, GitCommitSignature | null>();
  private signaturesRepo = "";
  /** The hashes each unanswered `commitSignatures` request asked for. */
  private readonly signatureRequests = new Map<number, string[]>();
  /** Latest `fileIcons` request id for the open commit details; null when none is active. */
  private activeFileIconsRequestId: number | null = null;
  /** Theme revision whose `@font-face` rules are currently installed in `#fileIconFontStyle`. */
  private fileIconsFontRevision: number | null = null;
  /** Resolved theme icons for the open commit details pane (used on folder toggle too). */
  private commitDetailsFileIcons: CommitDetailsFileIcons | null = null;
  /** Whether the currently rendered commit details pane has theme icons painted in its DOM. */
  private commitDetailsHasThemeIcons = false;
  /**
   * Set by the hidden menu's "Reload once with Git CLI": the next repository
   * info and commit loads ask the host to use the Git CLI whatever the backend
   * setting says. Cleared once the commit load has been asked for, so exactly
   * one reload is affected.
   */
  private forceCliOnce = false;
  private avatars: AvatarImageCollection = {};
  private currentBranch: string | null = null;
  private currentBranches: string[] | null = null;
  /** The branch selection of each repository left in this window. */
  private branchChoices: Record<string, string[] | null> = {};
  private currentAuthors: string[] | null = null;
  private currentTags: string[] | null = null;
  private currentRepo: string = "";
  private readonly selectedCommitHashes: Set<string> = new Set();
  private commitSelectionAnchorHash: string | null = null;

  private readonly graph: Graph;
  private readonly config: Config;
  private moreCommitsAvailable: boolean = false;
  private showRemoteBranches: boolean = true;
  private expandedCommit: ExpandedCommit | null = null;
  /**
   * Branch/worktree/upstream metadata or repository view settings changed since
   * the table was last rendered, so the next `loadCommits` must re-render even
   * when the commit list itself is unchanged (for example, checking out another
   * branch pointing at the same commit, or adding a worktree).
   */
  private pendingTableRender = false;
  /**
   * Set by post-action in-place refreshes when the open details are a
   * comparison, whose sides can be refs or the working tree, so they are
   * re-queried after the refreshed commit list lands.
   */
  private pendingExpandedDetailsRefresh = false;
  /**
   * Suppresses the scroll-into-view jump on the next details reply, the one an
   * in-place refresh asked for, so the viewport stays put. Only a reply
   * consumes it; a new click or closing the details clears it.
   */
  private suppressNextCommitDetailsScroll = false;
  private uncommittedView: {
    srcElem: HTMLElement | null;
    stagedOpen: boolean;
    unstagedOpen: boolean;
    detailsHeight: number;
    /** Folder paths the user collapsed, per pane; folders default to open. */
    collapsedFolders: { staged: Set<string>; unstaged: Set<string> };
    /** The worktree whose changes the panel shows; null is the open one. */
    worktree: string | null;
    /** That worktree's HEAD when the panel opened, the diff's left side. */
    worktreeHead: string | null;
  } | null = null;
  /**
   * The newest `uncommittedDetails` request still out. Every request goes
   * through `requestUncommittedDetails()`, and an answer to any other
   * request is dropped, so a slow answer for one worktree can never fill
   * another worktree's panel.
   */
  private uncommittedDetailsRequestId: number | null = null;
  private maxCommits: number;
  private readonly hiddenColumns: Set<HideableColumn> = new Set();

  private readonly tableElem: HTMLElement;
  private readonly footerElem: HTMLElement;
  private readonly graphContainerElem: HTMLElement;
  private readonly repoDropdown: Dropdown;
  private readonly branchDropdown: Dropdown;
  private readonly authorDropdown: Dropdown;
  private readonly tagDropdown: Dropdown;
  private readonly remoteDropdown: Dropdown;
  private readonly showRemoteBranchesElem: HTMLInputElement;
  private readonly topBarElem: HTMLElement;
  private readonly statusStripElem: HTMLElement;
  private readonly statusVersionElem: HTMLElement;
  /** Timestamp of the last right-click on the version, for the double-click. */
  private lastVersionContextMenu = 0;
  private readonly findControlElem: HTMLElement;
  private readonly findInputElem: HTMLInputElement;
  private readonly findMatchCountElem: HTMLElement;
  private readonly findPreviousBtn: HTMLButtonElement;
  private readonly findNextBtn: HTMLButtonElement;
  private readonly findClearBtn: HTMLButtonElement;
  private readonly fetchBtn: HTMLButtonElement;
  private readonly pullBtn: HTMLButtonElement;
  private readonly syncBtn: HTMLButtonElement;
  private readonly pushTagsBtn: HTMLButtonElement;
  private readonly statisticsBtn: HTMLButtonElement | null;
  private readonly branchControlElem: HTMLElement;
  private readonly authorControlElem: HTMLElement;
  private readonly tagControlElem: HTMLElement;
  private readonly showRemoteBranchesControlElem: HTMLElement;
  private readonly remoteControlElem: HTMLElement;
  private readonly settingsBtn: HTMLButtonElement;
  private readonly settingsWidgetBackingElem: HTMLElement;
  private readonly settingsWidgetElem: HTMLElement;
  private readonly worktreePopup: WorktreePopup;
  private readonly refBadgePopover: RefBadgePopover;
  private readonly refBadgeLayout: RefBadgeLayout;
  private settingsWidgetOpen = false;
  private settingsWidgetTab: GGL.SettingsWidgetTab = "repository";
  private extensionSettings: GGL.ExtensionSetting[] | null = null;
  private extensionSettingsSearchQuery = "";
  private settingsStatusSectionVisible = false;
  private findQuery = "";
  private findMatches: number[] = [];
  private activeFindMatchIndex = -1;
  private activeFileHistoryRequestId: number | null = null;
  private activeFileHistoryTarget: { repo: string; filePath: string } | null = null;
  private pendingFocusCommitHash: string | null = null;
  /**
   * What the reveal of `pendingFocusCommitHash` has done so far: the size at
   * which it asks before reading further, and the size to go back to if the
   * user declines. Dropped when the reveal ends.
   */
  private revealProgress: { hash: string; ceiling: number; restoreMaxCommits: number } | null =
    null;
  /**
   * A commit whose details open once its reveal finishes (a clicked parent
   * hash). Cleared wherever the reveal ends, found or not, so a later reveal
   * of the same commit from search or Reflog does not open its details.
   */
  private openDetailsAfterRevealHash: string | null = null;

  private loadBranchesCallback: ((changes: boolean, isRepo: boolean) => void) | null = null;
  private loadCommitsCallback: ((changes: boolean) => void) | null = null;
  private nextRequestId = 1;
  private activeLoadRepoInfoRequestId: number | null = null;
  private activeLoadExtensionSettingsRequestId: number | null = null;
  private activeLoadBranchesRequestId: number | null = null;
  private activeLoadCommitsRequestId: number | null = null;
  /** The "Compare with…" submission still awaiting its `resolveRef` reply. */
  private pendingCompareWith: {
    requestId: number;
    sourceElem: HTMLElement;
    hash: string;
    ref: string;
    baseLabel?: string;
  } | null = null;
  /** The interactive rebase editor range request awaiting its `rebaseRange` reply. */
  private pendingRebaseRange: {
    requestId: number;
    repo: string;
    base: string | null;
    baseLabel: string;
    sourceElem: HTMLElement | null;
  } | null = null;
  /** The interactive rebase editor's latest conflict prediction request awaiting its reply. */
  /** The plain Rebase dialog's prediction, awaiting its reply while that dialog is open (OI5). */
  private pendingRebaseDialogPrediction: {
    requestId: number;
    repo: string;
    line: RebasePredictionLine;
  } | null = null;
  private pendingRebasePrediction: {
    requestId: number;
    seq: number;
    repo: string;
  } | null = null;
  /** The Create Autosquash Commit dialog awaiting staged count and target message (F2-06). */
  private pendingFixupDialog: {
    requestId: number;
    repo: string;
    target: string;
    sourceElem: HTMLElement | null;
  } | null = null;
  /** The folder of the worktree being created, for the finish step (Y8) once Git answers. */
  private pendingCreatedWorktree: string | null = null;
  /**
   * The finish step (Y8) the user last picked after creating a worktree; the
   * dialog opens on it. It is kept in the view state, so it survives a reload.
   */
  private lastWorktreeFinish: WorktreeFinishChoice = "newWindow";
  /** A worktree removal waiting for the read of the local files a forced removal would delete. */
  private pendingWorktreeRemoval: {
    requestId: number;
    request: Extract<GGL.RequestMessage, { command: "removeWorktree" }>;
  } | null = null;
  /** The Worktrees popup's read of its worktrees' uncommitted changes, awaiting its answer. */
  private pendingWorktreeStatus: { requestId: number; repo: string } | null = null;
  /**
   * The last `worktreeStatus` answer, by worktree path, for the graph's own
   * worktree rows. Kept across refreshes so a page reload can put the rows
   * back before it decides nothing changed; emptied wherever `gitWorktrees`
   * is, and never persisted — a restored page shows no row until the first
   * fresh answer, rather than an old count.
   */
  private worktreeChangeStatuses = new Map<string, WorktreeChangeStatus>();
  /**
   * The rows' own read, with a request number of its own: the popup's
   * pending read would otherwise drop this one's answer, and the other way
   * around. One read at a time; a refresh landing meanwhile only queues one
   * more.
   */
  private pendingWorktreeChangeStatus: { requestId: number; repo: string } | null = null;
  private worktreeChangeStatusQueued = false;
  /** The Push Branch dialog's submission still awaiting its `branchPushDefaults` reply. */
  private pendingPushBranchDialog: {
    requestId: number;
    refName: string;
    remoteNames: string[];
  } | null = null;
  /** The Add Tag dialog awaiting its commit's nearest ancestor tag for auto-naming. */
  /** The prune whose merged branches are being read; its `dialog` is the one that says so. */
  private pendingPruneMerged: {
    requestId: number;
    repo: string;
    targetBranch: string;
    dialog: HTMLElement | null;
  } | null = null;
  /** The sync whose branch state is being read; its `dialog` is the fetching one. */
  private pendingSync: {
    requestId: number;
    repo: string;
    branch: string;
    dialog: HTMLElement | null;
  } | null = null;
  private pendingAddTagDialog: {
    requestId: number;
    repo: string;
    hash: string;
    sourceElem: HTMLElement;
  } | null = null;

  constructor(
    repos: GGL.GitRepoSet,
    lastActiveRepo: string | null,
    config: Config,
    prevState: WebViewState | null
  ) {
    this.gitRepos = repos;
    this.config = config;
    if (!config.showSignatureColumn) this.hiddenColumns.add("signature");
    this.maxCommits = config.initialLoadCommits;
    this.graph = new Graph("commitGraph", this.config);
    this.tableElem = requireElement("commitTable");
    this.footerElem = requireElement("footer");
    this.graphContainerElem = requireElement("commitGraph");
    this.repoDropdown = new Dropdown("repoSelect", true, l10n.repo, (value) => {
      if (this.switchToOutsideWorktree(value)) return;
      this.rememberBranchChoice(this.currentRepo);
      this.currentRepo = value;
      this.maxCommits = this.config.initialLoadCommits;
      this.expandedCommit = null;
      this.recallBranchChoice();
      this.currentAuthors = null;
      this.currentTags = null;
      this.gitAuthors = [];
      this.gitTags = [];
      this.gitRemotes = [];
      this.gitStashes = [];
      this.gitConfig = createEmptyGitConfig();
      this.gitWorktrees = [];
      this.forgetWorktreeChangeStatuses();
      this.gitUpstreams = {};
      this.gitBranchWorktrees = new Map();
      this.gitDetachedWorktreeHeads = new Map();
      this.pendingPruneMerged = null;
      this.pendingSync = null;
      this.pendingAddTagDialog = null;
      this.worktreePopup.close();
      this.worktreePopup.update([]);
      this.closeSettingsWidget();
      this.syncRepoSettingsControls();
      this.updateRemoteActionsVisibility();
      this.saveState();
      sendMessage({ command: "selectRepo", repo: value });
      this.refresh(true);
    });
    this.branchDropdown = new Dropdown(
      "branchSelect",
      false,
      l10n.branches,
      (values) => {
        this.currentBranches = normalizeFilterSelection(values);
        this.currentBranch = this.currentBranches?.[0] ?? FILTER_SHOW_ALL_VALUE;
        this.maxCommits = this.config.initialLoadCommits;
        this.expandedCommit = null;
        this.saveState();
        this.renderShowLoading();
        this.requestLoadCommits(true, () => {});
      },
      true,
      { maxDisplayChars: REF_DROPDOWN_DISPLAY_CHARS, truncation: "ref" }
    );
    this.authorDropdown = new Dropdown(
      "authorSelect",
      false,
      l10n.authors,
      (values) => {
        this.currentAuthors = normalizeFilterSelection(values);
        this.maxCommits = this.config.initialLoadCommits;
        this.expandedCommit = null;
        this.saveState();
        this.renderShowLoading();
        this.requestLoadCommits(true, () => {});
      },
      true,
      { maxDisplayChars: AUTHOR_DROPDOWN_DISPLAY_CHARS, truncation: "middle" }
    );
    this.tagDropdown = new Dropdown(
      "tagSelect",
      false,
      l10n.tags,
      (values) => {
        this.currentTags = normalizeFilterSelection(values);
        this.maxCommits = this.config.initialLoadCommits;
        this.expandedCommit = null;
        this.saveState();
        this.renderShowLoading();
        this.requestLoadCommits(true, () => {});
      },
      true,
      { maxDisplayChars: REF_DROPDOWN_DISPLAY_CHARS, truncation: "ref" }
    );
    this.remoteDropdown = new Dropdown(
      "remoteSelect",
      false,
      l10n.remotes,
      (values) => {
        this.handleRemoteFilterChange(values);
      },
      true,
      { maxDisplayChars: REF_DROPDOWN_DISPLAY_CHARS, truncation: "middle" }
    );
    this.showRemoteBranchesElem = requireElement<HTMLInputElement>("showRemoteBranchesCheckbox");
    this.showRemoteBranchesElem.addEventListener("change", () => {
      this.setRepoBooleanSetting(
        "showRemoteBranches",
        this.showRemoteBranchesElem.checked ? "enabled" : "disabled"
      );
    });
    this.topBarElem = requireElement("topBar");
    this.statusStripElem = requireElement("statusStrip");
    this.statusVersionElem = requireElement("statusVersion");
    this.updateStatusStripVisibility();
    this.statusVersionElem.addEventListener("contextmenu", (e) => {
      if (!this.config.showStatusStrip || this.statusStripElem.hidden) return;
      // Always swallowed: the version is chrome, and the platform menu offers
      // nothing useful over it.
      e.preventDefault();
      const now = Date.now();
      const isSecondClick = now - this.lastVersionContextMenu < HIDDEN_MENU_CLICK_WINDOW_MS;
      this.lastVersionContextMenu = isSecondClick ? 0 : now;
      if (!isSecondClick) return;
      // Every other context menu does this too: the document-level dismisser
      // listens for contextmenu, and would close what this just opened.
      e.stopPropagation();
      showContextMenu(e, this.buildHiddenMenu(), this.statusVersionElem, HIDDEN_MENU_HEADER);
    });
    this.findControlElem = requireElement("findControl");
    this.findInputElem = requireElement<HTMLInputElement>("findInput");
    this.findMatchCountElem = requireElement("findMatchCount");
    this.findPreviousBtn = requireElement<HTMLButtonElement>("findPreviousBtn");
    this.findNextBtn = requireElement<HTMLButtonElement>("findNextBtn");
    this.findClearBtn = requireElement<HTMLButtonElement>("findClearBtn");
    this.fetchBtn = requireElement<HTMLButtonElement>("fetchBtn");
    this.pullBtn = requireElement<HTMLButtonElement>("pullBtn");
    this.syncBtn = requireElement<HTMLButtonElement>("syncBtn");
    this.pushTagsBtn = requireElement<HTMLButtonElement>("pushTagsBtn");
    this.statisticsBtn = document.getElementById("statisticsBtn") as HTMLButtonElement | null;
    this.branchControlElem = requireElement("branchControl");
    this.authorControlElem = requireElement("authorControl");
    this.tagControlElem = requireElement("tagControl");
    this.showRemoteBranchesControlElem = requireElement("showRemoteBranchesControl");
    this.remoteControlElem = requireElement("remoteControl");
    this.updateRemotesControlVisibility(false);
    this.settingsBtn = requireElement<HTMLButtonElement>("settingsBtn");
    this.settingsWidgetBackingElem = requireElement("settingsWidgetBacking");
    this.settingsWidgetElem = requireElement("settingsWidget");
    this.refBadgePopover = new RefBadgePopover((root) => {
      this.registerGitRefContextMenuListener(root);
      this.registerGitRefActivationListeners(root);
      this.registerWorktreeHeadContextMenuListener(root);
    });
    this.refBadgeLayout = new RefBadgeLayout(this.tableElem, {
      mode: () => this.config.refBadgeOverflow,
      onOpen: (marker, badges) => this.toggleRefBadgePopover(marker, badges),
      onLayoutChange: () => this.refBadgePopover.close()
    });
    this.worktreePopup = new WorktreePopup(
      requireElement("worktreesBtn"),
      () => buildWorktreeListLabels(l10n),
      () => this.config.shortHashLength,
      {
        onRowAction: (action, worktree) => this.handleWorktreeRowAction(action, worktree),
        onFooterAction: (action) => this.handleWorktreeFooterAction(action),
        onOpen: (paths) => this.requestWorktreeStatus(paths)
      }
    );
    document.getElementById("findBtn")?.addEventListener("click", () => {
      this.showFindWidget();
    });
    this.findInputElem.addEventListener("input", () => {
      this.updateFindQuery(this.findInputElem.value);
    });
    this.findInputElem.addEventListener("keydown", (event) => {
      this.handleFindInputKeydown(event);
    });
    this.findPreviousBtn.addEventListener("click", () => {
      this.navigateFind(-1);
    });
    this.findNextBtn.addEventListener("click", () => {
      this.navigateFind(1);
    });
    this.findClearBtn.addEventListener("click", () => {
      this.clearFind();
    });
    document.getElementById("findSearchHistoryBtn")?.addEventListener("click", () => {
      this.openDeepSearch();
    });
    this.fetchBtn.addEventListener("click", () => {
      this.showFetchDialog();
    });
    this.pullBtn.addEventListener("click", () => {
      this.showToolbarPullDialog();
    });
    this.syncBtn.addEventListener("click", () => {
      if (this.gitBranchHead !== null) this.requestBranchSync(this.gitBranchHead);
    });
    this.pushTagsBtn.addEventListener("click", () => {
      this.showPushAllTagsDialog();
    });
    this.settingsBtn.addEventListener("click", () => {
      this.toggleSettingsWidget();
    });
    this.settingsWidgetBackingElem.addEventListener("click", () => {
      this.closeSettingsWidget();
    });
    document.getElementById("reflogBtn")?.addEventListener("click", () => {
      if (this.currentRepo !== "") {
        sendMessage({ command: "showReflog", repo: this.currentRepo });
      }
    });
    if (this.statisticsBtn !== null) {
      const stripEngine = document.getElementById("statusStrip")?.dataset.engine;
      const available =
        !this.statisticsBtn.hidden && (stripEngine === undefined || stripEngine === "active");
      this.setStatisticsAvailable(available);
      this.statisticsBtn.addEventListener("click", () => {
        if (
          this.currentRepo !== "" &&
          !this.statisticsBtn?.hidden &&
          !this.statisticsBtn?.disabled
        ) {
          sendMessage({ command: "showStatistics", repo: this.currentRepo });
        }
      });
    }
    document.getElementById("refreshBtn")?.addEventListener("click", () => {
      this.forgetSignatures();
      this.refresh(true);
    });
    document.getElementById("blinkHeadBtn")?.addEventListener("click", () => {
      this.jumpToHead();
    });
    this.observeWindowSizeChanges();
    this.observeWebviewScroll();
    this.observeTopBarHeight();
    document.addEventListener("keydown", (event) => {
      if (this.handleSettingsKeyboardShortcut(event)) return;
      this.handleGlobalKeyboardShortcut(event);
    });
    document.addEventListener("click", (event) => {
      this.handleExternalLinkClick(event);
    });

    this.renderShowLoading();
    this.restorePreviousState(prevState);
    this.loadRepos(this.gitRepos, lastActiveRepo);
    this.renderSettingsWidget();
    this.requestLoadBranchesAndCommits(false);
  }

  private restorePreviousState(prevState: WebViewState | null) {
    if (prevState === null) return;

    this.restorePreviousFilters(prevState);
    this.showRemoteBranches = prevState.showRemoteBranches;
    this.showRemoteBranchesElem.checked = this.showRemoteBranches;
    this.updateRemoteDropdown();
    this.settingsWidgetOpen = prevState.settingsWidgetOpen === true;
    this.settingsWidgetTab = this.normalizeSettingsWidgetTab(prevState.settingsWidgetTab);
    this.lastWorktreeFinish = normalizeWorktreeFinish(prevState.worktreeFinish);
    this.restoreHiddenColumns(
      prevState.hiddenColumns ?? [],
      prevState.columnVisibilityVersion === COLUMN_VISIBILITY_STATE_VERSION
    );

    const repoState = this.gitRepos[prevState.currentRepo];
    if (repoState === undefined) return;

    this.restorePreviousRepoState(prevState, repoState);
  }

  private restorePreviousFilters(prevState: WebViewState) {
    this.currentBranch = prevState.currentBranch;
    this.currentBranches =
      prevState.currentBranches === undefined
        ? this.legacyCurrentBranchToFilter(prevState.currentBranch)
        : prevState.currentBranches;
    this.currentAuthors = prevState.currentAuthors ?? null;
    this.currentTags = prevState.currentTags ?? null;
    this.branchChoices = prevState.branchChoices ?? {};
  }

  private rememberBranchChoice(repo: string) {
    // null: nothing was loaded yet, so there is no choice to keep.
    if (repo === "" || this.currentBranch === null) return;
    this.branchChoices[repo] = this.currentBranches;
  }

  /**
   * A repository with its own "Branches shown on load" gets back what it showed
   * when it was left; any other repository starts afresh.
   */
  private recallBranchChoice() {
    const choice =
      this.getCurrentRepoState()?.branchesOnLoad === undefined
        ? undefined
        : this.branchChoices[this.currentRepo];
    this.currentBranches = choice ?? null;
    this.currentBranch = choice === undefined ? null : (choice?.[0] ?? FILTER_SHOW_ALL_VALUE);
  }

  /** The selection when there is none yet, or when the selected branches are gone. */
  private startingBranches(firstLoad: boolean): string[] | null {
    const setting = this.getCurrentRepoState()?.branchesOnLoad;
    if (setting !== undefined) {
      return firstLoad ? branchesShownOnLoad(setting, this.gitBranches, this.gitBranchHead) : null;
    }
    return this.config.showCurrentBranchByDefault && this.gitBranchHead !== null
      ? [this.gitBranchHead]
      : null;
  }

  private restoreHiddenColumns(columns: readonly string[], replaceDefaults: boolean) {
    if (replaceDefaults) this.hiddenColumns.clear();
    for (const column of columns) {
      if (isHideableColumn(column)) this.hiddenColumns.add(column);
    }
  }

  private restorePreviousRepoState(prevState: WebViewState, repoState: GGL.GitRepoState) {
    const savedOrdering = prevState.commitOrdering ?? "";
    if (isCommitOrdering(savedOrdering) && repoState.commitOrdering === undefined) {
      repoState.commitOrdering = savedOrdering;
    }

    this.currentRepo = prevState.currentRepo;
    this.maxCommits = prevState.maxCommits;
    this.restoreExpandedCommitState(prevState.expandedCommit);
    this.avatars = prevState.avatars;
    this.gitAuthors = prevState.gitAuthors ?? [];
    this.gitTags = prevState.gitTags ?? [];
    this.gitRemotes = prevState.gitRemotes ?? [];
    this.gitStashes = prevState.gitStashes ?? [];
    this.syncRepoSettingsControls();
    this.loadBranches({
      requestId: null,
      branches: prevState.gitBranches,
      head: prevState.gitBranchHead,
      hard: true,
      isRepo: true,
      worktrees: [],
      upstreams: {}
    });
    this.loadCommits(
      null,
      prevState.commits,
      prevState.commitHead,
      prevState.moreCommitsAvailable,
      true
    );
  }

  private restoreExpandedCommitState(expandedCommit: ExpandedCommit | null) {
    this.expandedCommit = expandedCommit;
    if (this.expandedCommit === null) return;

    this.expandedCommit.comparison ??= null;
    this.expandedCommit.detailsHeight = clampCommitDetailsHeight(this.expandedCommit.detailsHeight);
    this.expandedCommit.summaryOpen = this.expandedCommit.summaryOpen !== false;
    this.expandedCommit.filesOpen = this.expandedCommit.filesOpen !== false;
  }

  /* Loading Data */
  /**
   * An "outside workspace" entry is not a repository yet: choosing it asks the
   * host to add it and switch the graph, as the Worktrees popup's Switch Graph
   * does. The dropdown snaps back to the current repository until the host
   * answers with the new list.
   */
  private switchToOutsideWorktree(value: string): boolean {
    const entry = this.repoLayout?.outside.find((outside) => outside.path === value);
    if (entry === undefined || Object.hasOwn(this.gitRepos, value)) return false;
    sendMessage({ command: "switchGraphToWorktree", repo: entry.repo, path: entry.path });
    this.renderRepoDropdown();
    return true;
  }

  private renderRepoDropdown() {
    const options = buildRepoOptions(this.gitRepos, this.repoLayout, {
      detached: l10n.repoDetached,
      outsideWorkspace: l10n.repoOutsideWorkspace,
      bareRepository: l10n.repoBareRepository
    });
    const repoControl = document.getElementById("repoControl");
    if (repoControl !== null) repoControl.style.display = options.length > 1 ? "" : "none";
    this.repoDropdown.setOptions(options, this.currentRepo);
  }

  public loadRepos(
    repos: GGL.GitRepoSet,
    lastActiveRepo: string | null,
    layout: GGL.RepoLayout | undefined = this.repoLayout
  ) {
    this.gitRepos = repos;
    this.repoLayout = layout;
    this.saveState();

    const repoPaths = Object.keys(repos);
    const previousRepo = this.currentRepo;
    let changedRepo = false;
    if (lastActiveRepo !== null && repos[lastActiveRepo] !== undefined) {
      changedRepo = this.currentRepo !== lastActiveRepo;
      this.currentRepo = lastActiveRepo;
      this.saveState();
    } else if (repos[this.currentRepo] === undefined) {
      this.currentRepo = repoPaths[0] ?? "";
      this.saveState();
      changedRepo = true;
    }

    this.renderRepoDropdown();
    this.syncRepoSettingsControls();
    this.renderSettingsWidget();

    if (changedRepo) {
      this.rememberBranchChoice(previousRepo);
      this.recallBranchChoice();
      this.currentAuthors = null;
      this.currentTags = null;
      this.gitAuthors = [];
      this.gitTags = [];
      this.gitRemotes = [];
      this.gitStashes = [];
      this.gitConfig = createEmptyGitConfig();
      this.gitWorktrees = [];
      this.forgetWorktreeChangeStatuses();
      this.gitUpstreams = {};
      this.gitBranchWorktrees = new Map();
      this.gitDetachedWorktreeHeads = new Map();
      this.updateRemoteActionsVisibility();
      this.refresh(true);
    }
  }

  public loadRepoInfo(requestId: number, repoInfo: GitRepoInfo) {
    if (!this.acceptLoadRepoInfoResponse(requestId)) return;
    this.gitAuthors = repoInfo.isRepo ? repoInfo.authors : [];
    this.gitTags = repoInfo.isRepo ? repoInfo.tags : [];
    this.gitRemotes = repoInfo.isRepo ? repoInfo.remotes : [];
    this.gitStashes = repoInfo.isRepo ? repoInfo.stashes : [];
    this.gitConfig = repoInfo.isRepo ? repoInfo.config : createEmptyGitConfig();
    this.currentAuthors = this.keepAvailableSelections(this.currentAuthors, this.gitAuthors);
    this.currentTags = this.keepAvailableSelections(this.currentTags, this.gitTags);
    this.saveState();
    this.updateFilterDropdowns();
    this.updateRemoteActionsVisibility();
    this.renderSettingsWidget();
    this.renderStashSection();
    this.renderLoadMoreFooter();
  }

  private updateRemoteActionsVisibility() {
    const hasRemotes = this.currentRepo !== "" && this.gitRemotes.length > 0;
    this.fetchBtn.hidden = !hasRemotes;
    this.fetchBtn.disabled = !hasRemotes;
    this.updatePushAllTagsButtonState();
    this.updatePullButtonState();
    this.updateSyncButtonState();
  }

  private resolveCurrentPullState() {
    const hasRemotes = this.currentRepo !== "" && this.gitRemotes.length > 0;
    const isBare = this.gitWorktrees.some((worktree) => worktree.isCurrent && worktree.bare);
    return resolveToolbarPullState({
      enabled: this.config.showPullButton,
      hasRemotes,
      isBare,
      branchHead: this.gitBranchHead,
      upstreams: this.gitUpstreams,
      remoteNames: this.getRemoteNames()
    });
  }

  private updatePushAllTagsButtonState() {
    const hasRemotes = this.currentRepo !== "" && this.gitRemotes.length > 0;
    const visible = this.config.showPushAllTagsButton && hasRemotes;
    this.pushTagsBtn.hidden = !visible;
    this.pushTagsBtn.disabled = !visible;
  }

  private updatePullButtonState() {
    const state = this.resolveCurrentPullState();
    const label = formatToolbarPullLabel(state, {
      pull: l10n.pull,
      pullCurrentBranch: l10n.pullCurrentBranch,
      pullUnavailableDetached: l10n.pullUnavailableDetached,
      pullUnavailableNoUpstream: l10n.pullUnavailableNoUpstream,
      pullUnavailableBare: l10n.pullUnavailableBare
    });
    this.pullBtn.hidden = !state.visible;
    this.pullBtn.disabled = !state.visible || state.disabled;
    this.pullBtn.title = label;
    this.pullBtn.setAttribute("aria-label", label);
  }

  /** The Sync button stands or falls with the same target as Pull, on its own setting. */
  private updateSyncButtonState() {
    const hasRemotes = this.currentRepo !== "" && this.gitRemotes.length > 0;
    const isBare = this.gitWorktrees.some((worktree) => worktree.isCurrent && worktree.bare);
    const state = resolveToolbarPullState({
      enabled: this.config.showSyncBranch,
      hasRemotes,
      isBare,
      branchHead: this.gitBranchHead,
      upstreams: this.gitUpstreams,
      remoteNames: this.getRemoteNames()
    });
    const label = formatToolbarPullLabel(state, {
      pull: l10n.sync,
      pullCurrentBranch: l10n.syncCurrentBranch,
      pullUnavailableDetached: l10n.syncUnavailableDetached,
      pullUnavailableNoUpstream: l10n.syncUnavailableNoUpstream,
      pullUnavailableBare: l10n.syncUnavailableBare
    });
    this.syncBtn.hidden = !state.visible;
    this.syncBtn.disabled = !state.visible || state.disabled;
    this.syncBtn.title = label;
    this.syncBtn.setAttribute("aria-label", label);
  }

  private updateStatusStripVisibility() {
    const hidden = !this.config.showStatusStrip;
    this.statusStripElem.hidden = hidden;
    if (hidden) {
      this.lastVersionContextMenu = 0;
      closeComponentStatusPopup();
    }
  }

  public setStatisticsAvailable(available: boolean) {
    if (this.statisticsBtn === null) return;
    this.statisticsBtn.hidden = !available;
    this.statisticsBtn.disabled = !available;
  }

  private updateNoCommitsControls() {
    const hide = this.isNoCommitsRepository();
    this.branchControlElem.hidden = hide;
    this.authorControlElem.hidden = hide;
    this.tagControlElem.hidden = hide;
    this.updateRemotesControlVisibility(hide);
  }

  private updateRemotesControlVisibility(hide = this.branchControlElem.hidden) {
    const useDropdown = this.config.remotesControl === "dropdown";
    this.showRemoteBranchesControlElem.hidden = hide || useDropdown;
    this.remoteControlElem.hidden = hide || !useDropdown;
    if (hide || !useDropdown) this.remoteDropdown.close();
  }

  private acceptLoadRepoInfoResponse(requestId: number) {
    if (this.activeLoadRepoInfoRequestId !== requestId) return false;
    this.activeLoadRepoInfoRequestId = null;
    return true;
  }

  public loadBranches({
    requestId,
    branches: branchOptions,
    head: branchHead,
    hard,
    isRepo,
    worktrees,
    upstreams,
    errorReason = null
  }: LoadedBranches) {
    if (!this.acceptLoadBranchesResponse(requestId)) return;
    if (errorReason !== null) {
      this.pendingExpandedDetailsRefresh = false;
      this.renderShowError(l10n.unableToLoadGitGraph, errorReason);
      this.triggerLoadBranchesCallback(false, isRepo);
      return;
    }
    if (!isRepo) {
      // No guess at why: the error screen asks the host to rediscover, and the
      // startup screen then shows what Git and the engine actually observed.
      this.pendingExpandedDetailsRefresh = false;
      this.renderShowError(l10n.unableToLoadGitGraph, null);
      this.triggerLoadBranchesCallback(false, isRepo);
      return;
    }
    if (
      !hard &&
      arraysEqual(this.gitBranches, branchOptions, (a, b) => a === b) &&
      this.gitBranchHead === branchHead &&
      JSON.stringify(this.gitWorktrees) === JSON.stringify(worktrees) &&
      JSON.stringify(this.gitUpstreams) === JSON.stringify(upstreams)
    ) {
      this.triggerLoadBranchesCallback(false, isRepo);
      return;
    }

    this.pendingTableRender = true;
    this.gitBranches = branchOptions;
    this.gitBranchHead = branchHead;
    this.gitWorktrees = worktrees;
    this.gitUpstreams = upstreams;
    this.gitBranchWorktrees = branchWorktreeMap(worktrees);
    this.gitDetachedWorktreeHeads = detachedWorktreeHeadMap(worktrees);
    this.worktreePopup.update(worktrees);
    const firstLoad = this.currentBranch === null;
    const defaultBranchAllowed = this.currentBranch !== FILTER_SHOW_ALL_VALUE;
    this.currentBranches = this.keepAvailableSelections(
      this.currentBranches,
      this.availableBranchFilterValues()
    );
    if (this.currentBranches === null && defaultBranchAllowed) {
      this.currentBranches = this.startingBranches(firstLoad);
    }
    // With no branch listed there is nothing to choose from, and a tab that was
    // saved before its first load must still apply the setting when restored.
    this.currentBranch =
      firstLoad && this.gitBranches.length === 0
        ? null
        : (this.currentBranches?.[0] ?? FILTER_SHOW_ALL_VALUE);
    this.saveState();

    this.updateFilterDropdowns();
    this.updateNoCommitsControls();
    this.updatePushAllTagsButtonState();
    this.updatePullButtonState();
    this.updateSyncButtonState();

    this.triggerLoadBranchesCallback(true, isRepo);
  }

  private legacyCurrentBranchToFilter(branch: string | null): string[] | null {
    return branch === null || branch === FILTER_SHOW_ALL_VALUE ? null : [branch];
  }

  private keepAvailableSelections(
    selected: string[] | null,
    availableValues: readonly string[]
  ): string[] | null {
    if (selected === null) return null;
    const kept = selected.filter((value) => availableValues.includes(value));
    return kept.length === 0 ? null : kept;
  }

  private availableBranchFilterValues() {
    return this.getBranchDropdownOptions()
      .map((option) => option.value)
      .filter((value) => value !== FILTER_SHOW_ALL_VALUE);
  }

  private updateFilterDropdowns() {
    this.branchDropdown.setOptions(this.getBranchDropdownOptions(), this.currentBranches);
    this.authorDropdown.setOptions(this.getAuthorDropdownOptions(), this.currentAuthors);
    this.tagDropdown.setOptions(this.getTagDropdownOptions(), this.currentTags);
    this.updateRemoteDropdown();
  }

  private updateRemoteDropdown() {
    const remoteNames = this.getRemoteNames();
    const options = buildRemoteDropdownOptions(remoteNames, {
      showAll: l10n.showAll,
      none: l10n.remotesNone
    });
    const selected = selectedRemoteDropdownValues({
      showRemoteBranches: this.getShowRemoteBranches(),
      hiddenRemotes: this.getHiddenRemotes(),
      remoteNames
    });
    this.remoteDropdown.setOptions(options, selected);
  }

  private handleRemoteFilterChange(values: string[]) {
    const repoState = this.getCurrentRepoState();
    if (repoState === null) return;

    const beforeShow = this.getShowRemoteBranches();
    const beforeHidden = this.getHiddenRemotes();
    const next = resolveRemoteSelectionChange({
      selectedValues: values,
      remoteNames: this.getRemoteNames(),
      currentHiddenRemotes: beforeHidden
    });

    repoState.showRemoteBranches = next.showRemoteBranches;
    if (next.hiddenRemotes.length === 0) {
      delete repoState.hiddenRemotes;
    } else {
      repoState.hiddenRemotes = next.hiddenRemotes;
    }

    const afterShow = this.getShowRemoteBranches();
    const afterHidden = this.getHiddenRemotes();
    this.syncRepoSettingsControls();
    this.saveCurrentRepoState(repoState);
    this.renderSettingsWidget();

    const changed =
      beforeShow !== afterShow || !arraysEqual(beforeHidden, afterHidden, (a, b) => a === b);
    if (!changed) return;

    this.maxCommits = this.config.initialLoadCommits;
    this.expandedCommit = null;
    this.renderShowLoading();
    this.requestLoadBranchesAndCommits(true);
  }

  private getBranchDropdownOptions(): DropdownOption[] {
    const options: DropdownOption[] = [{ name: l10n.showAll, value: FILTER_SHOW_ALL_VALUE }];
    options.push({ name: l10n.head, value: HEAD_REF_VALUE });
    for (const pattern of this.config.customBranchGlobPatterns) {
      options.push({ name: l10n.globPattern.replace("{0}", pattern.name), value: pattern.glob });
    }
    for (const branch of this.gitBranches) {
      options.push({
        name: branch.startsWith("remotes/") ? branch.substring(8) : branch,
        value: branch
      });
    }
    return options;
  }

  private getAuthorDropdownOptions(): DropdownOption[] {
    return [
      { name: l10n.showAll, value: FILTER_SHOW_ALL_VALUE },
      ...this.gitAuthors.map((author) => ({ name: author, value: author }))
    ];
  }

  private getTagDropdownOptions(): DropdownOption[] {
    return [
      { name: l10n.showAll, value: FILTER_SHOW_ALL_VALUE },
      ...this.gitTags.map((tag) => ({ name: tag, value: tag }))
    ];
  }
  private triggerLoadBranchesCallback(changes: boolean, isRepo: boolean) {
    if (this.loadBranchesCallback !== null) {
      this.loadBranchesCallback(changes, isRepo);
      this.loadBranchesCallback = null;
    }
  }
  private acceptLoadBranchesResponse(requestId: number | null) {
    if (requestId === null) return true;
    if (this.activeLoadBranchesRequestId !== requestId) return false;
    this.activeLoadBranchesRequestId = null;
    return true;
  }

  public loadCommits(
    requestId: number | null,
    commits: GitCommitNode[],
    commitHead: string | null,
    moreAvailable: boolean,
    hard: boolean,
    errorReason: string | null = null
  ) {
    if (!this.acceptLoadCommitsResponse(requestId)) return;
    if (errorReason !== null) {
      this.pendingFocusCommitHash = null;
      this.openDetailsAfterRevealHash = null;
      this.revealProgress = null;
      this.pendingExpandedDetailsRefresh = false;
      this.renderShowError(l10n.unableToLoadGitGraph, errorReason);
      this.triggerLoadCommitsCallback(false);
      return;
    }
    // A reveal is waiting for a commit this page does not reach: ask for a
    // bigger page and draw nothing yet, so the table is built once, with the
    // commit in it.
    if (this.continueRevealIfNeeded(commits, moreAvailable)) return;
    failureScreens.show(null);
    // Before the comparison below, so a refresh of an unchanged page stays
    // unchanged rather than dropping every signature back to pending. The
    // worktree rows belong to the same before: the backend's page never has
    // them, so adding the remembered ones only after the comparison would
    // take them out, draw everything, and put them back on every refresh.
    const page = this.pageWithWorktreeRows(this.withKnownSignatures(commits));
    if (
      !hard &&
      !this.pendingTableRender &&
      this.isTableMounted() &&
      this.isCommitListUnchanged(page, commitHead, moreAvailable)
    ) {
      this.finishUnchangedCommitLoad(page);
      return;
    }

    const activeFindHash = this.getActiveFindHash();
    this.moreCommitsAvailable = moreAvailable;
    this.commits = page;
    this.commitHead = commitHead;
    // Before the rows are drawn: a tag the snapshot lacks then shows no status
    // while this request runs, rather than "unavailable".
    this.requestRemoteTags();
    const avatarsNeeded = this.drawCommitPage(activeFindHash);
    this.flushPendingExpandedDetailsRefresh();
    this.revealPendingFocusCommit();

    this.triggerLoadCommitsCallback(true);
    this.fetchAvatars(avatarsNeeded);
    this.requestMissingSignatures();
    this.requestWorktreeChangeStatuses();
  }
  /**
   * Draws `this.commits` as the page: indexes, graph and table, keeping the
   * selection and the open details by hash and the Find matches with them.
   * Shared by the changed-page end of `loadCommits` and a worktree-status
   * answer that adds, removes or moves a row, so both rebuild the page the
   * same way. The active Find match is kept as an index into the page, so the
   * caller must read `activeFindHash` before it replaces `this.commits`.
   */
  private drawCommitPage(activeFindHash: string | null) {
    if (this.commits.length > 0 && this.commits[0].hash === "*") {
      const updated = { ...this.commits[0] };
      this.localizeUncommittedCommitMessage(updated);
      this.commits[0] = updated;
    }
    this.commitLookup = {};
    this.saveState();

    const { expandedCommitVisible, avatarsNeeded } = this.rebuildCommitIndexes();
    this.keepVisibleCommitSelection();

    this.graph.loadCommits(
      this.commits,
      this.commitHead,
      this.commitLookup,
      parentsBeyondPage({
        moreAvailable: this.moreCommitsAvailable,
        onlyFollowFirstParent: this.getOnlyFollowFirstParent(),
        authorFiltered: this.currentAuthors !== null
      })
    );

    if (this.expandedCommit !== null && !expandedCommitVisible) {
      this.expandedCommit = null;
      this.pendingExpandedDetailsRefresh = false;
      this.suppressNextCommitDetailsScroll = false;
      this.saveState();
    }
    this.render(activeFindHash);
    return avatarsNeeded;
  }
  private finishUnchangedCommitLoad(page: GitCommitNode[]) {
    if (statusStripShows("loading", l10n.statusRefreshingGraph)) {
      setStatusStrip("ready", l10n.statusReady);
    }
    this.refreshUncommittedChangesCommit(page);
    this.flushPendingExpandedDetailsRefresh();
    this.triggerLoadCommitsCallback(false);
    this.requestMissingSignatures();
    this.requestRemoteTags();
    this.requestWorktreeChangeStatuses();
  }
  private forgetRemoteTags() {
    this.remoteTagsResult = null;
    this.remoteTagsRequestId = null;
    this.remoteTagsRevalidate = false;
  }
  /**
   * Keep the snapshot on screen and ask for a new one: a request still in
   * flight is dropped, so its late reply is ignored.
   */
  private revalidateRemoteTags() {
    this.remoteTagsRequestId = null;
    this.remoteTagsRevalidate = true;
  }
  private visibleTagRefs() {
    return this.commits.flatMap((commit) => commit.refs.filter((ref) => ref.type === "tag"));
  }
  /** Whether a tag on screen is missing from the snapshot, or points elsewhere now. */
  private isTagOutsideSnapshot(ref: GitCommitNode["refs"][number]) {
    return this.remoteTagsResult?.tags[ref.name]?.hash !== ref.hash;
  }
  private needsRemoteTags(tags: GitCommitNode["refs"]) {
    const result = this.remoteTagsResult;
    if (result === null || this.remoteTagsRevalidate) return true;
    // A failed read lists no tags at all, so it would flag every one of them.
    return result.error === null && tags.some((ref) => this.isTagOutsideSnapshot(ref));
  }
  private requestRemoteTags() {
    if (this.config.showTagRemotes === "off") return;
    if (this.remoteTagsRepo !== this.currentRepo) {
      this.remoteTagsRepo = this.currentRepo;
      this.forgetRemoteTags();
    }
    if (this.remoteTagsRequestId !== null || !this.getShowTags()) return;
    const tags = this.visibleTagRefs();
    if (tags.length === 0 || !this.needsRemoteTags(tags)) return;
    const requestId = this.createRequestId();
    this.remoteTagsRequestId = requestId;
    this.remoteTagsRevalidate = false;
    sendMessage({ command: "remoteTags", requestId, repo: this.currentRepo });
  }
  /**
   * Asks where an in-progress rebase in the shown repository stopped, on
   * every refresh: the refreshes the watcher raises for the state directory
   * itself are what shows and clears the banner for a rebase begun anywhere.
   */
  private requestOperationState() {
    if (this.operationStateRepo !== this.currentRepo) {
      this.operationStateRepo = this.currentRepo;
      this.operationState = null;
      this.operationStateRequestId = null;
      this.rebaseControlBusy = false;
      this.updateRebaseBanner();
    }
    if (this.currentRepo === "") return;
    const requestId = this.createRequestId();
    this.operationStateRequestId = requestId;
    sendMessage({ command: "operationState", requestId, repo: this.currentRepo });
  }
  public loadOperationState(msg: Extract<GGL.ResponseMessage, { command: "operationState" }>) {
    if (msg.repo !== this.currentRepo || msg.requestId !== this.operationStateRequestId) return;
    this.operationStateRequestId = null;
    this.operationState = {
      kind: msg.kind,
      rebase: msg.rebase,
      conflictFiles: msg.conflictFiles,
      ...(msg.autostashConflict === undefined ? {} : { autostashConflict: msg.autostashConflict }),
      ...(msg.multiMerge === undefined ? {} : { multiMerge: msg.multiMerge }),
      error: msg.error
    };
    this.updateRebaseBanner();
  }
  private updateRebaseBanner() {
    const slot = document.getElementById("rebaseBannerSlot");
    if (slot === null) return;
    const state = this.currentRepo === "" ? null : this.operationState;
    // An unchanged answer leaves the DOM alone, so a refresh neither moves
    // focus off a banner button nor re-announces the band.
    const key = JSON.stringify([state, this.rebaseControlBusy, this.config.shortHashLength]);
    if (key === this.rebaseBannerKey) return;
    this.rebaseBannerKey = key;
    if (state?.error === null && state.multiMerge !== undefined) {
      this.renderMultiMergeBanner(slot, { ...state, multiMerge: state.multiMerge });
      return;
    }
    renderRebaseBanner(
      slot,
      state,
      { shortHashLength: this.config.shortHashLength, busy: this.rebaseControlBusy },
      {
        onContinue: () => this.runRebaseControl("continueRebase"),
        onSkip: () => this.runRebaseControl("skipRebase"),
        onAbort: () =>
          showConfirmationDialog(
            l10n.rebaseAbortConfirm,
            () => this.runRebaseControl("abortRebase"),
            slot
          ),
        onOpenFile: (filePath) =>
          sendMessage({ command: "openFile", repo: this.currentRepo, filePath })
      }
    );
    // The slot sits inside #topBar, whose height the sticky table header
    // offsets itself by; publish it in this frame, as the stash list does.
    this.publishTopBarHeight();
  }
  /** The stopped multi-merge's banner in the rebase banner's slot, with the same busy handling. */
  private renderMultiMergeBanner(
    slot: HTMLElement,
    state: GitOperationStateResult & { multiMerge: GitMultiMergeState }
  ) {
    renderMultiMergeBanner(
      slot,
      state,
      { shortHashLength: this.config.shortHashLength, busy: this.rebaseControlBusy },
      {
        onContinue: () => this.runRebaseControl("continueMultiMerge"),
        onAbort: () =>
          showConfirmationDialog(
            l10n.multiMergeAbortConfirm,
            () => this.runRebaseControl("abortMultiMerge"),
            slot
          ),
        onOpenFile: (filePath) =>
          sendMessage({ command: "openFile", repo: this.currentRepo, filePath })
      }
    );
    this.publishTopBarHeight();
  }
  private runRebaseControl(
    command:
      | "continueRebase"
      | "skipRebase"
      | "abortRebase"
      | "continueMultiMerge"
      | "abortMultiMerge"
  ) {
    if (this.currentRepo === "" || this.rebaseControlBusy) return;
    this.rebaseControlBusy = true;
    this.updateRebaseBanner();
    sendMessage({ command, repo: this.currentRepo });
  }
  /** A banner control answered: success refreshes in place (and re-reads the state); failure re-arms the banner. */
  public finishRebaseControl(status: GitCommandStatus, errorLabel: string) {
    this.rebaseControlBusy = false;
    if (status === null) {
      this.refreshAfterAction();
      return;
    }
    setStatusStrip("error", errorLabel);
    showErrorDialog(errorLabel, status, null);
    this.updateRebaseBanner();
    this.requestOperationState();
  }
  public loadRemoteTags(msg: Extract<GGL.ResponseMessage, { command: "remoteTags" }>) {
    if (this.config.showTagRemotes === "off") return;
    if (msg.repo !== this.currentRepo || msg.requestId !== this.remoteTagsRequestId) return;
    this.remoteTagsRequestId = null;
    this.remoteTagsResult = msg;
    if (this.isTableMounted()) this.patchTagCells();
  }
  /**
   * Redraw the ref badges of the rows that carry a tag, in place, as
   * `loadCommitSignatures` fills its cells: the rest of the table and the
   * graph are untouched by a remote tag reply.
   */
  private patchTagCells() {
    const patchedCells: HTMLElement[] = [];
    this.commits.forEach((commit, index) => {
      if (commit.stash !== undefined || !commit.refs.some((ref) => ref.type === "tag")) return;
      const cell = this.tableElem.querySelector(`tr.commit[data-id="${index}"] > td:nth-child(2)`);
      const message = cell?.querySelector(":scope > .commitMessage");
      if (!(cell instanceof HTMLElement) || !message) return;
      for (const node of Array.from(cell.children)) {
        if (node === message) break;
        if (!node.classList.contains("commitHeadDot")) node.remove();
      }
      message.insertAdjacentHTML(
        "beforebegin",
        this.renderCommitRefs(commit) + this.renderWorktreeHeadRefs(commit)
      );
      this.registerGitRefContextMenuListener(cell);
      this.registerGitRefActivationListeners(cell);
      this.registerWorktreeHeadContextMenuListener(cell);
      patchedCells.push(cell);
    });
    if (patchedCells.length === 0) return;
    this.refBadgePopover.close();
    this.refBadgeLayout.refreshCells(patchedCells);
  }
  /**
   * A freshly loaded page with the signatures already read for this
   * repository filled in. A copy: the message the page arrived in is not
   * this view's to change.
   */
  private withKnownSignatures(commits: GitCommitNode[]): GitCommitNode[] {
    this.syncSignaturesRepo();
    return commits.map((commit) => {
      if (commit.hash === "*" || commit.signature !== undefined) return commit;
      const known = this.signatures.get(commit.hash);
      return known === undefined ? commit : { ...commit, signature: known };
    });
  }
  private syncSignaturesRepo() {
    if (this.signaturesRepo === this.currentRepo) return;
    this.signaturesRepo = this.currentRepo;
    this.forgetSignatures();
  }
  private forgetSignatures() {
    this.signatures.clear();
    this.signatureRequests.clear();
  }
  /**
   * Ask for the signatures of the shown commits that have none yet. The page is
   * already on screen with those cells pending; verification is the slow part,
   * so it is the only part that waits. Nothing is asked while the column is
   * hidden, or for a commit an unanswered request already covers.
   */
  private requestMissingSignatures() {
    if (this.hiddenColumns.has("signature")) return;
    this.syncSignaturesRepo();
    const requested = new Set([...this.signatureRequests.values()].flat());
    const hashes = this.commits
      .filter(
        (commit) =>
          commit.hash !== "*" && commit.signature === undefined && !requested.has(commit.hash)
      )
      .map((commit) => commit.hash);
    if (hashes.length === 0) return;
    const requestId = this.createRequestId();
    this.signatureRequests.set(requestId, hashes);
    setStatusStrip("loading", l10n.signatureLoading);
    sendMessage({ command: "commitSignatures", requestId, repo: this.currentRepo, hashes });
  }
  /** Take a `commitSignatures` answer: record it, and fill the cells it covers in place. */
  public loadCommitSignatures(
    requestId: number,
    repo: string,
    signatures: Record<string, GitCommitSignature | null>,
    errorReason: string | null
  ) {
    const hashes = this.signatureRequests.get(requestId);
    // An answer for a repository no longer shown, or from before a refresh
    // emptied the cache, describes nothing on screen.
    if (hashes === undefined || repo !== this.signaturesRepo) return;
    this.signatureRequests.delete(requestId);
    const settled = this.signatureRequests.size === 0;
    if (errorReason !== null) {
      if (statusStripShows("loading", l10n.signatureLoading)) {
        setStatusStrip("error", l10n.unableToLoadSignatures);
      }
      return;
    }
    for (const hash of hashes) {
      const signature = signatures[hash];
      if (signature === undefined) continue;
      this.signatures.set(hash, signature);
      const index = this.commitLookup[hash];
      const commit = index === undefined ? undefined : this.commits[index];
      if (commit?.hash !== hash) continue;
      commit.signature = signature;
      const cell = this.tableElem.querySelector(`tr[data-id="${index}"] > td.signatureCol`);
      if (cell !== null) cell.innerHTML = this.renderCommitSignature(signature);
    }
    this.saveState();
    if (settled && statusStripShows("loading", l10n.signatureLoading)) {
      setStatusStrip("ready", l10n.statusReady);
    }
  }
  /**
   * Whether the commit table is on screen. The loading and error placeholders
   * replace it, so an unchanged list arriving after either must still render.
   */
  private isTableMounted() {
    return this.tableElem.firstElementChild instanceof HTMLTableElement;
  }
  private isCommitListUnchanged(
    commits: GitCommitNode[],
    commitHead: string | null,
    moreAvailable: boolean
  ) {
    return (
      this.moreCommitsAvailable === moreAvailable &&
      this.commitHead === commitHead &&
      arraysEqual(this.commits, commits, (a, b) => this.isSameCommitNode(a, b))
    );
  }
  private isSameCommitNode(a: GitCommitNode, b: GitCommitNode) {
    return (
      a.hash === b.hash &&
      arraysEqual(a.refs, b.refs, (ra, rb) => ra.name === rb.name && ra.type === rb.type) &&
      arraysEqual(a.parentHashes, b.parentHashes, (pa, pb) => pa === pb) &&
      this.isSameCommitSignature(a.signature, b.signature)
    );
  }
  private isSameCommitSignature(a: GitCommitNode["signature"], b: GitCommitNode["signature"]) {
    if (a === b) return true;
    if (a === null || a === undefined || b === null || b === undefined) return false;
    return a.status === b.status && a.signer === b.signer && a.key === b.key;
  }
  private localizeUncommittedCommitMessage(commit: GitCommitNode) {
    if (commit.hash !== "*") return;
    const match = /\((\d+)\)$/.exec(commit.message);
    const count = match ? match[1] : "?";
    commit.message = l10n.uncommittedChanges.replace("{0}", count);
  }
  private refreshUncommittedChangesCommit(commits: GitCommitNode[]) {
    if (this.commits.length === 0 || this.commits[0].hash !== "*") return;

    const updated = { ...commits[0] };
    this.localizeUncommittedCommitMessage(updated);
    this.commits[0] = updated;
    this.saveState();
    this.renderUncommitedChanges();
    this.restoreUncommittedDetails();
  }
  private rebuildCommitIndexes() {
    let expandedCommitVisible = false;
    const avatarsNeeded: { [email: string]: string[] } = {};

    for (let i = 0; i < this.commits.length; i++) {
      const commit = this.commits[i];
      this.commitLookup[commit.hash] = i;
      if (this.expandedCommit !== null && this.expandedCommit.hash === commit.hash) {
        expandedCommitVisible = true;
      }
      this.queueAvatarIfNeeded(commit, avatarsNeeded);
    }

    return { expandedCommitVisible, avatarsNeeded };
  }
  private queueAvatarIfNeeded(commit: GitCommitNode, avatarsNeeded: { [email: string]: string[] }) {
    if (
      !this.config.fetchAvatars ||
      typeof this.avatars[commit.email] === "string" ||
      commit.email === ""
    ) {
      return;
    }

    avatarsNeeded[commit.email] ??= [];
    avatarsNeeded[commit.email].push(commit.hash);
  }
  private triggerLoadCommitsCallback(changes: boolean) {
    if (this.loadCommitsCallback !== null) {
      this.loadCommitsCallback(changes);
      this.loadCommitsCallback = null;
    }
  }
  private acceptLoadCommitsResponse(requestId: number | null) {
    if (requestId === null) return true;
    if (this.activeLoadCommitsRequestId !== requestId) return false;
    this.activeLoadCommitsRequestId = null;
    return true;
  }

  public loadAvatar(email: string, image: string) {
    this.avatars[email] = image;
    this.saveState();
    const avatarsElems = document.getElementsByClassName("avatar") as HTMLCollectionOf<HTMLElement>,
      escapedEmail = escapeHtml(email);
    for (const avatarElem of avatarsElems) {
      if (avatarElem.dataset.email === escapedEmail) {
        avatarElem.innerHTML = `<img class="avatarImg" src="${image}">`;
      }
    }
  }

  /**
   * Re-reads only the other worktrees' statuses, when the window is focused
   * again: a file saved there trips no watcher in this window. The graph
   * itself is not loaded again.
   */
  public refreshWorktreeChanges() {
    this.requestWorktreeChangeStatuses();
  }

  /* Refresh */
  public refresh(hard: boolean) {
    this.requestOperationState();
    if (hard) {
      this.pendingExpandedDetailsRefresh = false;
      this.suppressNextCommitDetailsScroll = false;
      this.revalidateRemoteTags();
      if (this.expandedCommit !== null) {
        this.expandedCommit = null;
        this.saveState();
      }
      this.renderShowLoading(l10n.statusRefreshingGraph);
    }
    this.requestLoadBranchesAndCommits(hard);
  }
  /**
   * Non-destructive refresh after a successful mutating action (issue #81):
   * dismisses the action-running dialog and any context menu, as the hard
   * refresh did, pulses the status strip, and reloads branches, commits, and
   * repo metadata in place without wiping the mounted table, graph, stash
   * list, footer, scroll position, or still-visible expanded commit. Falls
   * back to a hard refresh when the table is not mounted (such as recovering
   * from an error screen). Remote tags are asked again only when the caller
   * says the action can have changed them.
   */
  public refreshAfterAction(options: { revalidateRemoteTags?: boolean } = {}) {
    if (!this.isTableMounted()) {
      this.refresh(true);
      return;
    }
    hideDialogAndContextMenu();
    this.requestOperationState();
    if (options.revalidateRemoteTags === true) this.revalidateRemoteTags();
    this.pendingExpandedDetailsRefresh = this.isExpandedComparisonOpen();
    setStatusStrip("loading", l10n.statusRefreshingGraph);
    this.requestLoadBranchesAndCommits(false, false);
  }
  /**
   * A commit's own details never change, but a comparison's sides can be
   * refs (`HEAD`) or the working tree (`*`), so an open comparison is asked
   * again after an action. The uncommitted-changes panel is not an
   * `expandedCommit`; it re-queries itself whenever its row is refreshed.
   */
  private isExpandedComparisonOpen() {
    return this.expandedCommit !== null && this.expandedCommit.comparison !== null;
  }
  private flushPendingExpandedDetailsRefresh() {
    if (!this.pendingExpandedDetailsRefresh) return;
    this.pendingExpandedDetailsRefresh = false;
    if (this.expandedCommit === null) return;
    this.suppressNextCommitDetailsScroll = true;
    this.requestExpandedCommitDetails(this.expandedCommit);
  }
  private requestExpandedCommitDetails(expanded: ExpandedCommit) {
    if (expanded.comparison !== null) {
      sendMessage({
        command: "commitComparison",
        repo: this.currentRepo,
        commitHash: expanded.hash,
        baseRef: expanded.comparison.baseRef,
        compareRef: expanded.comparison.compareRef
      });
      return;
    }
    sendMessage({
      command: "commitDetails",
      repo: this.currentRepo,
      commitHash: expanded.hash
    });
  }

  /* Requests */
  private requestLoadRepoInfo() {
    if (this.currentRepo === "") {
      this.gitRemotes = [];
      this.gitStashes = [];
      this.gitConfig = createEmptyGitConfig();
      this.updateRemoteActionsVisibility();
      this.renderSettingsWidget();
      this.renderStashSection();
      this.renderLoadMoreFooter();
      this.activeLoadRepoInfoRequestId = null;
      return;
    }

    const requestId = this.createRequestId();
    this.activeLoadRepoInfoRequestId = requestId;
    sendMessage({
      command: "loadRepoInfo",
      requestId,
      repo: this.currentRepo,
      showStashes: this.getShowStashes(),
      ...(this.forceCliOnce ? { forceCli: true } : {})
    });
  }
  private requestLoadExtensionSettings() {
    if (this.extensionSettings !== null || this.activeLoadExtensionSettingsRequestId !== null) {
      return;
    }

    const requestId = this.createRequestId();
    this.activeLoadExtensionSettingsRequestId = requestId;
    sendMessage({ command: "loadExtensionSettings", requestId });
  }
  public loadExtensionSettings(
    requestId: number,
    settings: GGL.ExtensionSetting[],
    status: string | null
  ) {
    if (this.activeLoadExtensionSettingsRequestId !== requestId) return;
    this.activeLoadExtensionSettingsRequestId = null;
    if (status !== null) {
      showErrorDialog(l10n.unableToLoadExtensionSettings, status, this.settingsWidgetElem);
      return;
    }

    this.extensionSettings = settings;
    this.renderSettingsWidget();
  }
  public acceptExtensionSettingsUpdate(
    settings: GGL.ExtensionSetting[],
    status: string | null,
    errorLabel: string,
    changedKeys: readonly string[],
    reloadRequired = false
  ) {
    if (status !== null) {
      setStatusStrip("error", errorLabel);
      if (reloadRequired) {
        // Nothing was saved, so the control goes back to the stored value.
        this.renderSettingsWidget();
        showReloadWindowDialog(errorLabel, this.settingsWidgetElem);
        return;
      }
      showErrorDialog(errorLabel, status, this.settingsWidgetElem);
      return;
    }

    hideDialog();
    setStatusStrip("ready", l10n.statusReady);
    this.extensionSettings = settings;
    this.applyExtensionSettings(settings, changedKeys);
    this.renderSettingsWidget();
  }
  private requestLoadBranches(
    hard: boolean,
    loadedCallback: (changes: boolean, isRepo: boolean) => void
  ) {
    const requestId = this.createRequestId();
    this.activeLoadBranchesRequestId = requestId;
    this.activeLoadCommitsRequestId = null;
    this.loadBranchesCallback = loadedCallback;
    this.loadCommitsCallback = null;
    sendMessage({ command: "selectRepo", repo: this.currentRepo });
    sendMessage({
      command: "loadBranches",
      requestId,
      showRemoteBranches: this.getShowRemoteBranches(),
      hiddenRemotes: this.getHiddenRemotes(),
      hard: hard
    });
  }
  private requestLoadCommits(hard: boolean, loadedCallback: (changes: boolean) => void) {
    const requestId = this.createRequestId();
    this.activeLoadCommitsRequestId = requestId;
    this.loadCommitsCallback = loadedCallback;
    sendMessage({
      command: "loadCommits",
      requestId,
      repo: this.currentRepo,
      branchName: this.currentBranch ?? "",
      branches: this.currentBranches,
      authors: this.currentAuthors,
      tags: this.currentTags,
      maxCommits: this.maxCommits,
      showRemoteBranches: this.getShowRemoteBranches(),
      hiddenRemotes: this.getHiddenRemotes(),
      showTags: this.getShowTags(),
      includeReflog: this.getIncludeReflog(),
      includeOtherRefs: this.getIncludeOtherRefs(),
      includeUnreachableCommits: this.getIncludeUnreachableCommits(),
      onlyFollowFirstParent: this.getOnlyFollowFirstParent(),
      commitOrdering: this.getCommitOrdering(),
      showStashes: this.getShowStashes() && this.config.stashDisplay !== "table",
      hard: hard,
      ...(this.forceCliOnce ? { forceCli: true } : {})
    });
    this.forceCliOnce = false;
  }
  private requestLoadBranchesAndCommits(hard: boolean, dismissDialogOnChange = !hard) {
    this.requestLoadRepoInfo();
    this.requestLoadBranches(hard, (branchChanges: boolean, isRepo: boolean) => {
      if (isRepo) {
        this.requestLoadCommits(hard, (commitChanges: boolean) => {
          if (dismissDialogOnChange && (branchChanges || commitChanges)) {
            hideDialogAndContextMenu();
          }
        });
      }
    });
  }
  private createRequestId() {
    const requestId = this.nextRequestId;
    this.nextRequestId += 1;
    return requestId;
  }
  private fetchAvatars(avatars: { [email: string]: string[] }) {
    const emails = Object.keys(avatars);
    for (const email of emails) {
      sendMessage({
        command: "fetchAvatar",
        repo: this.currentRepo,
        email,
        commits: avatars[email]
      });
    }
  }

  /* Find */
  private showFindWidget() {
    this.findControlElem.hidden = false;
    this.publishTopBarHeight();
    this.updateFindUi();
    this.findInputElem.focus();
    this.findInputElem.select();
  }
  /**
   * "Search full history": opens the Deep Search tab on what the Find box holds,
   * with the graph's filters. The tab includes hidden commits from the start
   * when the graph shows any kind of them.
   */
  public openDeepSearch() {
    if (this.currentRepo === "") return;
    sendMessage({
      command: "showDeepSearch",
      repo: this.currentRepo,
      query: {
        text: this.findQuery.trim(),
        includeUnreachable:
          this.getIncludeReflog() ||
          this.getIncludeOtherRefs() ||
          this.getIncludeUnreachableCommits(),
        onlyUnreachable: false
      },
      filters: {
        showRemoteBranches: this.getShowRemoteBranches(),
        hiddenRemotes: this.getHiddenRemotes(),
        showTags: this.getShowTags(),
        branches: this.currentBranches,
        authors: this.currentAuthors,
        tags: this.currentTags
      }
    });
  }

  private clearFind() {
    this.findInputElem.value = "";
    this.findQuery = "";
    this.findMatches = [];
    this.activeFindMatchIndex = -1;
    this.findControlElem.hidden = true;
    this.publishTopBarHeight();
    this.updateFindUi();
    this.markFindMatches();
  }
  private updateFindQuery(query: string) {
    this.findQuery = query;
    this.activeFindMatchIndex = -1;
    this.recomputeFindMatches(null);
    this.updateFindUi();
    this.markFindMatches();
    this.revealActiveFindMatch();
  }
  private recomputeFindMatches(preferredHash: string | null) {
    if (this.findQuery.trim() === "") {
      this.findMatches = [];
      this.activeFindMatchIndex = -1;
      return;
    }

    const previousActiveHash =
      preferredHash ??
      (this.activeFindMatchIndex >= 0
        ? this.commits[this.findMatches[this.activeFindMatchIndex]]?.hash
        : null);
    this.findMatches = findCommitIndexes(this.commits, this.findQuery, this.config.shortHashLength);
    if (this.findMatches.length === 0) {
      this.activeFindMatchIndex = -1;
      return;
    }

    const preferredIndex = this.findMatches.findIndex(
      (commitIndex) => this.commits[commitIndex].hash === previousActiveHash
    );
    if (preferredIndex >= 0) {
      this.activeFindMatchIndex = preferredIndex;
    } else if (this.activeFindMatchIndex >= 0) {
      this.activeFindMatchIndex = Math.min(this.activeFindMatchIndex, this.findMatches.length - 1);
    } else {
      this.activeFindMatchIndex = 0;
    }
  }
  private getActiveFindHash() {
    if (this.activeFindMatchIndex < 0) return null;
    return this.commits[this.findMatches[this.activeFindMatchIndex]]?.hash ?? null;
  }
  private navigateFind(delta: number) {
    if (this.findMatches.length === 0) return;
    this.activeFindMatchIndex =
      (this.activeFindMatchIndex + delta + this.findMatches.length) % this.findMatches.length;
    this.updateFindUi();
    this.markFindMatches();
    this.revealActiveFindMatch();
  }
  /** Shows the matches on the rows that are there; drawing them again isn't needed. */
  private markFindMatches() {
    const matches = new Set(this.findMatches);
    const active = this.findMatches[this.activeFindMatchIndex] ?? -1;
    const rows = this.tableElem.querySelectorAll<HTMLElement>("tr.commit, tr.stashGraphRow");
    for (const row of rows) {
      const index = Number(row.dataset.id);
      row.classList.toggle("findMatch", matches.has(index));
      row.classList.toggle("findMatchActive", index === active);
    }
  }
  private updateFindUi() {
    const hasQuery = this.findQuery.trim() !== "";
    const hasMatches = this.findMatches.length > 0;
    this.findPreviousBtn.disabled = !hasMatches;
    this.findNextBtn.disabled = !hasMatches;
    this.findControlElem.classList.toggle("findNoResults", hasQuery && !hasMatches);
    if (hasQuery && hasMatches) {
      this.findMatchCountElem.textContent = formatFindMatchCount(
        l10n.findMatchCount,
        this.activeFindMatchIndex,
        this.findMatches.length
      );
    } else if (hasQuery) {
      this.findMatchCountElem.textContent = l10n.findNoResults;
    } else {
      this.findMatchCountElem.textContent = "";
    }
  }
  private revealActiveFindMatch() {
    const activeCommitIndex = this.findMatches[this.activeFindMatchIndex];
    if (activeCommitIndex === undefined) return;
    const id = activeCommitIndex.toString();
    const row = this.tableElem.querySelector<HTMLTableRowElement>(
      `tr.commit[data-id="${id}"],tr.stashGraphRow[data-id="${id}"]`
    );
    if (typeof row?.scrollIntoView === "function") {
      row.scrollIntoView({ block: "center" });
    }
  }
  public showFileHistory(repo: string, filePath: string) {
    const trimmedPath = filePath.trim();
    const targetRepo = repo !== "" ? repo : this.currentRepo;
    if (trimmedPath === "" || targetRepo === "") return;
    if (
      this.activeFileHistoryRequestId !== null &&
      this.activeFileHistoryTarget?.repo === targetRepo &&
      this.activeFileHistoryTarget.filePath === trimmedPath
    ) {
      return;
    }

    if (this.currentRepo !== targetRepo && Object.hasOwn(this.gitRepos, targetRepo)) {
      this.currentRepo = targetRepo;
      this.saveState();
      this.renderRepoDropdown();
      sendMessage({ command: "selectRepo", repo: targetRepo });
    }

    const requestId = this.createRequestId();
    this.activeFileHistoryRequestId = requestId;
    this.activeFileHistoryTarget = { repo: targetRepo, filePath: trimmedPath };
    setStatusStrip("loading", l10n.historyLoading);
    sendMessage({
      command: "fileHistory",
      requestId,
      repo: targetRepo,
      filePath: trimmedPath,
      maxResults: fileHistoryMaxResults
    });
  }
  public loadFileHistoryResults(
    requestId: number,
    repo: string,
    filePath: string | null,
    commits: GitFileHistoryEntry[],
    hasMore: boolean,
    errorReason: string | null
  ) {
    if (this.activeFileHistoryRequestId !== requestId) return;
    const target = this.activeFileHistoryTarget;
    this.activeFileHistoryRequestId = null;
    this.activeFileHistoryTarget = null;
    if (repo !== "" && this.currentRepo !== "" && repo !== this.currentRepo) return;

    setStatusStrip("ready", l10n.statusReady);
    const displayPath = filePath ?? target?.filePath ?? "";
    if (errorReason !== null) {
      showErrorDialog(l10n.historyUnableToLoad, errorReason, null);
      return;
    }
    if (commits.length === 0) {
      showErrorDialog(
        l10n.historyNoResults.replace("{0}", `<b>${escapeHtml(displayPath)}</b>`),
        null,
        null
      );
      return;
    }

    const escapedPath = `<b>${escapeHtml(displayPath)}</b>`;
    const heading = hasMore
      ? l10n.historyResultsLimited
          .replace("{0}", escapedPath)
          .replace("{1}", String(commits.length))
      : l10n.historyResults.replace("{0}", escapedPath);
    this.showCommitResultsDialog(heading, commits);
  }
  private showCommitResultsDialog(
    headingHtml: string,
    results: ReadonlyArray<{
      hash: string;
      message: string;
      author: string;
      loadCount: number | null;
    }>
  ) {
    showSelectDialog(
      headingHtml,
      results[0].hash,
      results.map((result) => ({
        name: `${this.displayHash(result.hash)} - ${result.message} (${result.author})`,
        value: result.hash
      })),
      l10n.dialogSearchHistoryOpen,
      (hash) => {
        const selected = results.find((result) => result.hash === hash);
        if (selected !== undefined) {
          this.revealSearchResult(selected.hash, selected.loadCount);
        }
      },
      null
    );
  }
  private revealSearchResult(hash: string, loadCount: number | null) {
    if (this.revealCommit(hash)) return;

    this.pendingFocusCommitHash = hash;
    this.currentBranch = FILTER_SHOW_ALL_VALUE;
    this.currentBranches = null;
    this.currentAuthors = null;
    this.currentTags = null;
    this.updateFilterDropdowns();
    if (loadCount !== null) {
      this.maxCommits = Math.max(this.maxCommits, loadCount);
    }
    this.hideCommitDetails();
    this.saveState();
    this.renderShowLoading();
    this.requestLoadCommits(true, () => {});
  }
  /**
   * "Show in Graph" from the Reflog and Deep Search tabs (F1-06): reveals the
   * commit when the graph already has it, turns on `enable` and reloads when
   * the user confirmed that in the tab, or clears active filters and reloads to
   * reveal a reachable commit without ever turning a setting on silently.
   */
  public showCommit(repo: string, commitHash: string, enable: GGL.GraphRevealSetting | null) {
    const repoChanged =
      repo !== "" && repo !== this.currentRepo && Object.hasOwn(this.gitRepos, repo);
    if (repoChanged) {
      this.rememberBranchChoice(this.currentRepo);
      this.currentRepo = repo;
      this.renderRepoDropdown();
      this.syncRepoSettingsControls();
    }
    if (enable !== null) {
      this.pendingFocusCommitHash = commitHash;
      // These settings only apply to unfiltered loads (`refs === null`), so
      // clear any active branch/author/tag filter before reloading.
      this.clearFiltersForCommitReveal();
      if (!this.getRepoBooleanSetting(enable)) {
        this.setRepoBooleanSetting(enable, "enabled");
        return;
      }
      if (!repoChanged && this.revealCommit(commitHash)) {
        this.pendingFocusCommitHash = null;
        return;
      }
      this.reloadToRevealCommit(commitHash, repoChanged);
      return;
    }
    if (!repoChanged && this.revealCommit(commitHash)) return;
    this.reloadToRevealCommit(commitHash, repoChanged);
  }
  private clearFiltersForCommitReveal() {
    this.currentBranch = FILTER_SHOW_ALL_VALUE;
    this.currentBranches = null;
    this.currentAuthors = null;
    this.currentTags = null;
    this.updateFilterDropdowns();
    this.hideCommitDetails();
  }
  private reloadToRevealCommit(commitHash: string, reloadBranches = false) {
    this.pendingFocusCommitHash = commitHash;
    this.clearFiltersForCommitReveal();
    this.saveState();
    this.renderShowLoading();
    if (reloadBranches) {
      this.requestLoadBranchesAndCommits(true);
    } else {
      this.requestLoadCommits(true, () => {});
    }
  }
  /**
   * Keeps a pending reveal (`pendingFocusCommitHash`) going when the page just
   * loaded lacks its commit and the repository has more. Under the reveal's
   * ceiling it asks for a bigger page and returns true, so the caller draws
   * nothing; at the ceiling it asks the user before reading further, which
   * also returns true. Returns false when there is nothing to continue.
   */
  private continueRevealIfNeeded(page: GitCommitNode[], moreAvailable: boolean) {
    const hash = this.pendingFocusCommitHash;
    if (hash === null || !moreAvailable || page.some((commit) => commit.hash === hash)) {
      return false;
    }
    if (this.revealProgress?.hash !== hash) {
      this.revealProgress = {
        hash,
        ceiling: REVEAL_MAX_COMMITS,
        restoreMaxCommits: this.maxCommits
      };
    }
    if (this.maxCommits < this.revealProgress.ceiling) {
      this.requestBiggerPageToReveal(this.revealProgress.ceiling);
    } else {
      this.askToSearchFurther(hash);
    }
    return true;
  }
  /**
   * Asks for the same view with a bigger page, never past `ceiling`. How far
   * back the commit sits is unknown, so the page at least doubles each time: an
   * old commit takes a few reads instead of one per `loadMoreCommits` step.
   * Reading is cheap and drawing is not (`renderTable` rebuilds the whole
   * table), which is why the pages in between are never drawn.
   */
  private requestBiggerPageToReveal(ceiling: number) {
    const bigger = Math.max(this.maxCommits * 2, this.maxCommits + this.config.loadMoreCommits);
    this.maxCommits = Math.min(bigger, ceiling);
    this.requestLoadCommits(true, this.loadCommitsCallback ?? (() => {}));
  }
  /**
   * The reveal has read as far as it will on its own. Says so, and asks whether
   * to read further. Nothing is drawn meanwhile, so declining by any route (the
   * button, Escape, another dialog taking over) goes back to the size the graph
   * had before the reveal, instead of leaving it on its loading screen. A yes
   * doubles the ceiling, so a commit deeper still asks again.
   */
  private askToSearchFurther(hash: string) {
    const progress = this.revealProgress;
    if (progress === null || dialogDismissCallback !== null) return;
    showDialog(
      dialogTitleHtml(
        escapeHtml(l10n.dialogRevealSearchFurther.replace("{0}", this.maxCommits.toLocaleString()))
      ),
      l10n.dialogYes,
      l10n.dialogCancel,
      () => {
        dialogDismissCallback = null;
        hideDialog();
        while (progress.ceiling <= this.maxCommits) progress.ceiling *= 2;
        this.requestBiggerPageToReveal(progress.ceiling);
      },
      null
    );
    dialogDismissCallback = () => this.abandonReveal(hash);
  }
  /** The user declined to search further: drop the reveal and show the graph as it was. */
  private abandonReveal(hash: string) {
    // Another reveal may have started while the question was open.
    if (this.pendingFocusCommitHash !== hash) return;
    this.maxCommits = this.revealProgress?.restoreMaxCommits ?? this.config.initialLoadCommits;
    this.pendingFocusCommitHash = null;
    this.openDetailsAfterRevealHash = null;
    this.revealProgress = null;
    this.requestLoadCommits(true, this.loadCommitsCallback ?? (() => {}));
  }
  private revealPendingFocusCommit() {
    if (this.pendingFocusCommitHash === null) return;
    const hash = this.pendingFocusCommitHash;
    const openDetails = this.openDetailsAfterRevealHash === hash;
    this.pendingFocusCommitHash = null;
    this.revealProgress = null;
    this.openDetailsAfterRevealHash = null;
    const row = openDetails ? this.findAnyRowByHash(hash) : null;
    if (row !== null) {
      this.openParentCommitDetails(row);
    } else if (!this.revealCommit(hash)) {
      showErrorDialog(l10n.unableToShowSearchResult, null, null);
    }
  }
  /**
   * A parent hash in the commit details was clicked: open that commit's
   * details, reading further or clearing filters first when it is not shown.
   */
  private showParentCommit(hash: string) {
    const row = this.findAnyRowByHash(hash);
    if (row !== null) {
      this.openParentCommitDetails(row);
      return;
    }
    this.openDetailsAfterRevealHash = hash;
    this.reloadToRevealCommit(hash);
  }
  /**
   * Opens a parent's details with a single scroll, the one the details reply
   * makes to bring them into view; a smooth reveal here would be cut short by
   * that jump. The open pane stays until the reply replaces it, so the view
   * never shows the gap between the two (`showCommitDetails`).
   */
  private openParentCommitDetails(row: HTMLElement) {
    this.loadCommitDetails(row, true);
    row.focus({ preventScroll: true });
    // The details opening under the row already point it out; a short blink
    // is enough, where a search result blinks until the user reaches it.
    startRevealHighlight(row, SHORT_REVEAL_HIGHLIGHT_MS);
  }
  private revealCommit(hash: string) {
    const row = this.findAnyRowByHash(hash);
    if (row === null) return false;
    if (typeof row.scrollIntoView === "function") {
      row.scrollIntoView({ block: "center", behavior: "smooth" });
    }
    row.focus({ preventScroll: true });
    startRevealHighlight(row);
    return true;
  }
  private findCommitRow(hash: string) {
    const elems = document.getElementsByClassName("commit") as HTMLCollectionOf<HTMLElement>;
    for (const elem of Array.from(elems)) {
      if (elem.dataset.hash === hash) return elem;
    }
    return null;
  }
  private handleFindInputKeydown(event: KeyboardEvent) {
    if (event.key === "Enter") {
      event.preventDefault();
      this.navigateFind(event.shiftKey ? -1 : 1);
    } else if (event.key === "Escape") {
      event.preventDefault();
      event.stopPropagation();
      this.clearFind();
    }
  }
  public handleGlobalKeyboardShortcut(event: KeyboardEvent) {
    // A menu or dialog opened from the list is on top of it and closes first.
    if (
      event.key === "Escape" &&
      this.refBadgePopover.isOpen() &&
      !isDialogActive() &&
      !isContextMenuActive()
    ) {
      event.preventDefault();
      this.refBadgePopover.close(true);
      return true;
    }
    if (
      event.key === "Escape" &&
      this.worktreePopup.isOpen() &&
      !isEditableTarget(event.target) &&
      !isDialogActive() &&
      !isContextMenuActive()
    ) {
      event.preventDefault();
      this.worktreePopup.close();
      return true;
    }
    if (
      event.key === "Escape" &&
      this.settingsWidgetOpen &&
      !isEditableTarget(event.target) &&
      !isDialogActive() &&
      !isContextMenuActive()
    ) {
      event.preventDefault();
      this.closeSettingsWidget();
      return true;
    }

    const action = resolveGlobalShortcut(event, {
      isEditableTarget: isEditableTarget(event.target),
      isDialogActive: isDialogActive(),
      isContextMenuActive: isContextMenuActive(),
      isFindWidgetVisible: !this.findControlElem.hidden,
      hasFindQuery: this.findQuery.trim() !== "",
      isCommitDetailsOpen: this.expandedCommit !== null
    });
    if (action === null) return false;

    event.preventDefault();
    switch (action.type) {
      case "closeCommitDetails":
        this.hideCommitDetails();
        break;
      case "closeFind":
        this.clearFind();
        break;
      case "commitDetailsNavigate":
        this.navigateCommitDetails(action.delta);
        break;
      case "findNavigate":
        this.navigateFind(action.delta);
        break;
      case "jumpToHead":
        this.jumpToHead();
        break;
      case "refresh":
        this.refresh(true);
        break;
      case "showFind":
        this.showFindWidget();
        break;
    }
    return true;
  }
  private jumpToHead() {
    if (this.commitHead === null) return;
    if (this.revealCommit(this.commitHead)) return;

    // The HEAD row is not rendered (excluded by the active filters), so clear
    // the filters and reveal it once the reloaded commits have been rendered.
    this.pendingFocusCommitHash = this.commitHead;
    this.currentBranch = FILTER_SHOW_ALL_VALUE;
    this.currentBranches = null;
    this.currentAuthors = null;
    this.currentTags = null;
    this.updateFilterDropdowns();
    this.hideCommitDetails();
    this.saveState();
    this.renderShowLoading();
    this.requestLoadCommits(true, () => {});
  }
  private showFetchDialog() {
    if (this.currentRepo === "" || this.gitRemotes.length === 0) return;

    showFormDialog(
      l10n.dialogFetchConfirm,
      [
        { type: "checkbox" as const, name: l10n.dialogFetchPrune, value: false },
        { type: "checkbox" as const, name: l10n.dialogFetchPruneTags, value: false },
        {
          type: "checkbox" as const,
          name: l10n.dialogFetchTags,
          value: this.config.fetchTagsByDefault
        }
      ],
      l10n.dialogFetchSubmit,
      (values) => {
        const prune = values[0] === "checked";
        const pruneTags = values[1] === "checked";
        const fetchTags = values[2] === "checked";
        if (pruneTags && !prune) {
          showErrorDialog(l10n.dialogFetchPruneTagsRequiresPrune, null, this.fetchBtn);
          return;
        }
        sendMessage({
          command: "fetchRemotes",
          repo: this.currentRepo,
          prune,
          pruneTags
        });
        if (fetchTags) {
          sendMessage({
            command: "fetchTags",
            repo: this.currentRepo,
            remotes: this.getRemoteNames(),
            pruneTags
          });
        }
        showActionRunningDialog(l10n.statusFetchingRemotes);
      },
      this.fetchBtn
    );
  }
  private showToolbarPullDialog() {
    const state = this.resolveCurrentPullState();
    if (!state.visible || state.disabled) return;
    const { remote, remoteBranch, upstreamRef } = state.target;
    this.showPullBranchDialog(remote, remoteBranch, upstreamRef, this.pullBtn);
  }

  private navigateCommitDetails(delta: number) {
    if (this.expandedCommit === null) return;
    // A worktree change row opens no details, so stepping lands on the
    // commit or stash beyond it instead of stopping at it.
    let id = this.expandedCommit.id + delta;
    while (this.commits[id]?.worktreeChanges !== undefined) id += delta;
    const targetId = id.toString();
    const targetRow = document.querySelector<HTMLElement>(
      `tr.commit[data-id="${targetId}"],tr.stashGraphRow[data-id="${targetId}"]`
    );
    const hash = targetRow?.dataset.hash;
    if (targetRow === null || hash === undefined || hash === this.expandedCommit.hash) return;
    this.loadCommitDetails(targetRow);
    targetRow.focus();
  }

  /* State */
  /** The other worktrees that have `branch` checked out; W11 and W12 read their markers from here. */
  public worktreePathsFor(branch: string): string[] {
    return this.gitBranchWorktrees.get(branch) ?? [];
  }

  private saveState() {
    vscode.setState({
      gitRepos: this.gitRepos,
      gitBranches: this.gitBranches,
      gitBranchHead: this.gitBranchHead,
      gitRemotes: this.gitRemotes,
      gitStashes: this.gitStashes,
      gitAuthors: this.gitAuthors,
      gitTags: this.gitTags,
      commits: this.commits,
      commitHead: this.commitHead,
      avatars: this.avatars,
      currentBranch: this.currentBranch,
      currentBranches: this.currentBranches,
      branchChoices: this.branchChoices,
      currentAuthors: this.currentAuthors,
      currentTags: this.currentTags,
      currentRepo: this.currentRepo,
      moreCommitsAvailable: this.moreCommitsAvailable,
      maxCommits: this.maxCommits,
      showRemoteBranches: this.showRemoteBranches,
      expandedCommit: this.expandedCommit,
      hiddenColumns: [...this.hiddenColumns],
      columnVisibilityVersion: COLUMN_VISIBILITY_STATE_VERSION,
      settingsWidgetOpen: this.settingsWidgetOpen,
      settingsWidgetTab: this.settingsWidgetTab,
      worktreeFinish: this.lastWorktreeFinish
    });
  }

  private normalizeSettingsWidgetTab(
    tab: GGL.SettingsWidgetTab | undefined
  ): GGL.SettingsWidgetTab {
    if (tab === "extension" || tab === "contributors") return tab;
    return "repository";
  }

  private getCurrentRepoState(): GGL.GitRepoState | null {
    return this.gitRepos[this.currentRepo] ?? null;
  }

  private getHiddenRemotes() {
    const hiddenRemotes = this.getCurrentRepoState()?.hiddenRemotes ?? [];
    return [
      ...new Set(hiddenRemotes.map((remote) => remote.trim()).filter((remote) => remote !== ""))
    ];
  }

  private getRepoBooleanDefaults(): Record<RepoBooleanSettingKey, boolean> {
    return {
      includeReflog: this.config.includeReflog,
      includeOtherRefs: this.config.includeOtherRefs,
      includeUnreachableCommits: this.config.includeUnreachableCommits,
      onlyFollowFirstParent: this.config.onlyFollowFirstParent,
      showRemoteBranches: this.config.showRemoteBranches,
      showStashes: this.config.showStashes,
      showTags: this.config.showTags
    };
  }

  private getRepoBooleanSetting(key: RepoBooleanSettingKey) {
    const repoState = this.getCurrentRepoState();
    return resolveRepoBooleanOverride(repoState?.[key], this.getRepoBooleanDefaults()[key]);
  }

  private getShowRemoteBranches() {
    return this.getRepoBooleanSetting("showRemoteBranches");
  }

  private getShowStashes() {
    return this.getRepoBooleanSetting("showStashes");
  }

  private getShowTags() {
    return this.getRepoBooleanSetting("showTags");
  }

  private getIncludeReflog() {
    return this.getRepoBooleanSetting("includeReflog");
  }

  private getIncludeOtherRefs() {
    return this.getRepoBooleanSetting("includeOtherRefs");
  }

  private getIncludeUnreachableCommits() {
    return this.getRepoBooleanSetting("includeUnreachableCommits");
  }

  private getOnlyFollowFirstParent() {
    return this.getRepoBooleanSetting("onlyFollowFirstParent");
  }

  private syncRepoSettingsControls() {
    this.showRemoteBranches = this.getShowRemoteBranches();
    this.showRemoteBranchesElem.checked = this.showRemoteBranches;
    this.updateRemoteDropdown();
  }

  private captureRepoFilterDefaults() {
    return {
      remoteBranches: this.getShowRemoteBranches(),
      stashes: this.getShowStashes(),
      stashDisplay: this.config.stashDisplay,
      tags: this.getShowTags(),
      includeReflog: this.getIncludeReflog(),
      includeOtherRefs: this.getIncludeOtherRefs(),
      includeUnreachable: this.getIncludeUnreachableCommits(),
      firstParent: this.getOnlyFollowFirstParent()
    };
  }

  private hasRepoFilterDefaultsChanged(
    before: ReturnType<GitGraphView["captureRepoFilterDefaults"]>
  ) {
    return (
      before.remoteBranches !== this.getShowRemoteBranches() ||
      before.stashes !== this.getShowStashes() ||
      before.stashDisplay !== this.config.stashDisplay ||
      before.tags !== this.getShowTags() ||
      before.includeReflog !== this.getIncludeReflog() ||
      before.includeOtherRefs !== this.getIncludeOtherRefs() ||
      before.includeUnreachable !== this.getIncludeUnreachableCommits() ||
      before.firstParent !== this.getOnlyFollowFirstParent()
    );
  }

  private syncSignatureColumnVisibility(changedKeys: readonly string[]) {
    if (!changedKeys.includes(SIGNATURE_COLUMN_SETTING_KEY)) return false;
    const wasHidden = this.hiddenColumns.has("signature");
    if (this.config.showSignatureColumn) {
      this.hiddenColumns.delete("signature");
    } else {
      this.hiddenColumns.add("signature");
    }
    const isHidden = this.hiddenColumns.has("signature");
    if (wasHidden !== isHidden) this.saveState();
    return wasHidden && !isHidden;
  }

  private applyWorktreeChangesToggle() {
    if (!this.config.showWorktreeChanges) {
      this.pendingWorktreeChangeStatus = null;
      this.worktreeChangeStatusQueued = false;
    }
    if (this.isTableMounted()) {
      this.replaceCommitPage(this.pageWithWorktreeRows(this.commits));
    } else {
      this.commits = this.pageWithWorktreeRows(this.commits);
    }
  }

  private applyExtensionSettings(settings: GGL.ExtensionSetting[], changedKeys: readonly string[]) {
    const beforeDefaults = this.captureRepoFilterDefaults();
    const beforeTagRemotes = this.config.showTagRemotes;
    const beforeWorktreeChanges = this.config.showWorktreeChanges;
    let reloadHistory = false;

    for (const setting of settings) {
      reloadHistory = this.applyExtensionSetting(setting) || reloadHistory;
    }

    if (this.syncSignatureColumnVisibility(changedKeys)) reloadHistory = true;
    // The mailmap renames authors, so the names the author filter holds are gone.
    if (changedKeys.includes(USE_MAILMAP_SETTING_KEY)) {
      this.currentAuthors = null;
      reloadHistory = true;
    }

    this.syncGraphColorStyles();
    this.syncRepoSettingsControls();
    this.updateFilterDropdowns();
    this.updateRemotesControlVisibility();
    this.updatePushAllTagsButtonState();
    this.updatePullButtonState();
    this.updateSyncButtonState();
    this.updateStatusStripVisibility();

    reloadHistory = reloadHistory || this.hasRepoFilterDefaultsChanged(beforeDefaults);

    // Off drops what is shown, so the next render is the plain badge; on asks
    // as an explicit Refresh would, once the rows are drawn.
    const tagRemotesChanged = beforeTagRemotes !== this.config.showTagRemotes;
    if (tagRemotesChanged) this.forgetRemoteTags();
    // Turning the worktree rows on or off changes the page itself: on puts
    // the rows the remembered statuses call for in at once (and asks below),
    // off takes them out at once and drops any read still out for them.
    const worktreeChangesToggled = beforeWorktreeChanges !== this.config.showWorktreeChanges;
    if (worktreeChangesToggled) this.applyWorktreeChangesToggle();
    this.renderTable();
    this.renderGraph();
    if (worktreeChangesToggled && this.config.showWorktreeChanges) {
      this.requestWorktreeChangeStatuses();
    }
    if (tagRemotesChanged && this.config.showTagRemotes !== "off") this.revalidateRemoteTags();
    if (reloadHistory) {
      this.maxCommits = this.config.initialLoadCommits;
      this.renderShowLoading();
      this.requestLoadBranchesAndCommits(true);
    } else {
      this.requestRemoteTags();
    }
  }

  private applyExtensionSetting(setting: GGL.ExtensionSetting) {
    const value = setting.value;
    if (setting.configKey === "dateType") return true;
    if (setting.configKey === "showUncommittedChanges") return typeof value === "boolean";
    if (setting.configKey === "repository.worktreePathTemplate") {
      // Raw echo: text is trimmed, anything else is the default folder.
      this.config.worktreePathTemplate = normalizeWorktreePathTemplate(value);
      return false;
    }
    if (setting.configKey === "repository.showTagRemotes") {
      // Raw echo: anything but a known mode, a stale boolean included, is the default.
      this.config.showTagRemotes = parseTagRemotesMode(value);
      return false;
    }
    if (setting.configKey === "repository.refBadgeOverflow") {
      // Raw echo: anything but a known mode is the default.
      this.config.refBadgeOverflow = parseRefBadgeOverflowMode(value);
      return false;
    }
    if (setting.configKey === "remotesControl") {
      // Raw echo: anything but a known mode falls back to the checkbox default.
      this.config.remotesControl = parseRemotesControlMode(value);
      return false;
    }
    if (this.applyBooleanExtensionSetting(setting.configKey, value)) return false;
    if (this.applyNumberExtensionSetting(setting.configKey, value)) return false;
    if (this.applyStringExtensionSetting(setting.configKey, value)) return false;
    this.applyStructuredExtensionSetting(setting.configKey, value);
    return false;
  }

  private applyBooleanExtensionSetting(configKey: string, value: GGL.JsonValue) {
    if (typeof value !== "boolean") return false;
    switch (configKey) {
      case "autoCenterCommitDetailsView":
        this.config.autoCenterCommitDetailsView = value;
        return true;
      case "commitDetails.compactFolders":
        this.config.commitDetailsCompactFolders = value;
        viewState.commitDetailsCompactFolders = value;
        return true;
      case "commitDetails.formatMessage":
        this.config.commitDetailsFormatMessage = value;
        return true;
      case "fetchAvatars":
        this.config.fetchAvatars = value;
        return true;
      case "columns.signature":
        this.config.showSignatureColumn = value;
        viewState.showSignatureColumn = value;
        return true;
      case "repository.includeReflog":
        this.config.includeReflog = value;
        return true;
      case "repository.includeOtherRefs":
        this.config.includeOtherRefs = value;
        return true;
      case "repository.includeUnreachableCommits":
        this.config.includeUnreachableCommits = value;
        return true;
      case "repository.muteCommitsNotAncestorsOfHead":
        this.config.muteCommitsNotAncestorsOfHead = value;
        return true;
      case "repository.muteMergeCommits":
        this.config.muteMergeCommits = value;
        return true;
      case "repository.boldCheckedOutCommit":
        this.config.boldCheckedOutCommit = value;
        return true;
      case "repository.showWorktreeChanges":
        this.config.showWorktreeChanges = value;
        return true;
      case "repository.colorCommitTypes":
        this.config.colorCommitTypes = value;
        return true;
      case "repository.fetchTagsByDefault":
        this.config.fetchTagsByDefault = value;
        return true;
      case "dialog.addTag.autoIncrementName":
        this.config.addTagAutoIncrementName = value;
        return true;
      case "dialog.addTag.showPushTargets":
        this.config.addTagShowPushTargets = value;
        return true;
      case "dialog.merge.noFastForward":
        this.config.mergeNoFastForward = value;
        return true;
      case "dialog.pullBranch.noFastForward":
        this.config.pullBranchNoFastForward = value;
        return true;
      case "dialog.createBranch.checkout":
        this.config.createBranchCheckout = value;
        return true;
      case "dialog.createBranch.showPushTargets":
        this.config.createBranchShowPushTargets = value;
        return true;
      case "dialog.multiMerge.showLaneMode":
        this.config.multiMergeShowLaneMode = value;
        return true;
      case "repository.onlyFollowFirstParent":
        this.config.onlyFollowFirstParent = value;
        return true;
      case "repository.showRemoteBranches":
        this.config.showRemoteBranches = value;
        return true;
      case "repository.showStashes":
        this.config.showStashes = value;
        return true;
      case "repository.showTags":
        this.config.showTags = value;
        return true;
      case "showCurrentBranchByDefault":
        this.config.showCurrentBranchByDefault = value;
        return true;
      case "showPushAllTagsButton":
        this.config.showPushAllTagsButton = value;
        return true;
      case "showPullButton":
        this.config.showPullButton = value;
        return true;
      case "showSyncBranch":
        this.config.showSyncBranch = value;
        return true;
      case "showStatusStrip":
        this.config.showStatusStrip = value;
        return true;
    }
    return false;
  }

  private applyNumberExtensionSetting(configKey: string, value: GGL.JsonValue) {
    if (typeof value !== "number") return false;
    switch (configKey) {
      case "graph.fontSize":
        this.applyGraphFontSize(value);
        return true;
      case "graph.rowHeight":
        this.applyGraphRowHeight(value);
        return true;
      case "initialLoadCommits":
        this.config.initialLoadCommits = value;
        return true;
      case "loadMoreCommits":
        this.config.loadMoreCommits = value;
        return true;
      case "shortHashLength":
        this.config.shortHashLength = value;
        return true;
    }
    return false;
  }

  private applyStringExtensionSetting(configKey: string, value: GGL.JsonValue) {
    if (typeof value !== "string") return false;
    switch (configKey) {
      case "uncommittedChanges.fileViewMode":
        if (value === "tree" || value === "list") this.config.uncommittedFileViewMode = value;
        break;
      case "commitDetails.fileViewMode":
        if (value === "tree" || value === "list") this.config.commitDetailsFileViewMode = value;
        return true;
      case "repository.stashDisplay":
        if (value === "table" || value === "graph" || value === "both") {
          this.config.stashDisplay = value;
        }
        return true;
      case "dateFormat":
        if (value === "Date & Time" || value === "Date Only" || value === "Relative") {
          viewState.dateFormat = value;
        }
        return true;
      case "graphStyle":
        if (value === "rounded" || value === "angular") this.config.graphStyle = value;
        return true;
      case "revealHighlightColor":
        this.applyRevealHighlightColor(value);
        return true;
    }
    return false;
  }

  private applyStructuredExtensionSetting(configKey: string, value: GGL.JsonValue) {
    if (configKey === "contextMenuActionsVisibility" && isJsonObject(value)) {
      // Normalize, exactly as `config.contextMenuActionsVisibility()` does for
      // the value baked into the boot view state. The host echoes back what is
      // *stored*, which is the manifest default `{}` until the user sets
      // something and can be partial after that; assigning it straight through
      // left `this.config.contextMenuActionsVisibility[group]` undefined, and
      // `isContextMenuActionVisible()` then threw for every group — one
      // settings-hub change killed every context menu in the graph until the
      // view was reloaded.
      this.config.contextMenuActionsVisibility = normalizeContextMenuActionsVisibility(value);
    } else if (configKey === "customBranchGlobPatterns" && Array.isArray(value)) {
      this.config.customBranchGlobPatterns = value
        .map(normalizeCustomBranchGlobPattern)
        .filter((pattern): pattern is GGL.CustomBranchGlobPattern => pattern !== null);
    } else if (configKey === "graphColors" && Array.isArray(value)) {
      this.config.graphColors = value.filter((color): color is string => typeof color === "string");
    }
  }

  private applyGraphFontSize(value: number) {
    this.config.graphFontSize = value;
    document.body.style.setProperty("--git-graph-font-size", `${value}px`);
  }

  private applyGraphRowHeight(value: number) {
    this.config.graphRowHeight = value;
    this.config.grid.y = value;
    document.body.style.setProperty("--git-graph-row-height", `${value}px`);
  }

  private applyRevealHighlightColor(value: string) {
    const color = toOklch(value) === null ? DEFAULT_REVEAL_HIGHLIGHT_COLOR : value;
    this.config.revealHighlightColor = color;
    document.body.style.setProperty("--ngg-reveal-highlight", color);
  }

  private syncGraphColorStyles() {
    for (let i = 0; i < this.config.graphColors.length; i++) {
      document.body.style.setProperty(`--git-graph-color${i}`, this.config.graphColors[i]);
    }

    let style = document.getElementById("graphColorStyle");
    if (style === null) {
      style = document.createElement("style");
      style.id = "graphColorStyle";
      document.head.appendChild(style);
    }
    style.textContent = this.config.graphColors
      .map(
        (_color, index) =>
          `[data-color="${index}"]{--git-graph-color:var(--git-graph-color${index});}`
      )
      .join(" ");
  }

  /**
   * Changes the settings of the repository a dialog was opened for. The state
   * is looked up now, not when the dialog opened: `loadRepos` replaces every
   * state object, and a change to a replaced one is not shown and is lost at
   * the next save.
   */
  private updateRepoState(repo: string, update: (repoState: GGL.GitRepoState) => void) {
    const repoState = this.gitRepos[repo];
    if (repoState === undefined) return;
    update(repoState);
    this.saveState();
    sendMessage({ command: "saveRepoState", repo, state: repoState });
  }

  private saveCurrentRepoState(repoState: GGL.GitRepoState) {
    this.saveState();
    sendMessage({
      command: "saveRepoState",
      repo: this.currentRepo,
      state: repoState
    });
  }

  private setRepoBooleanSetting(key: RepoBooleanSettingKey, value: GGL.RepoBooleanOverride) {
    const repoState = this.getCurrentRepoState();
    if (repoState === null) return;

    if (value === "default") {
      delete repoState[key];
    } else {
      repoState[key] = value;
    }
    this.maxCommits = this.config.initialLoadCommits;
    this.expandedCommit = null;
    this.syncRepoSettingsControls();
    this.saveCurrentRepoState(repoState);
    this.renderSettingsWidget();
    this.renderShowLoading();
    this.requestLoadBranchesAndCommits(true);
  }

  /**
   * Stored for the next time the repository is opened; the graph on screen keeps
   * what it shows. Typed names are kept while switching between the two choices.
   */
  private updateBranchesOnLoad(change: Partial<GGL.BranchesOnLoad>) {
    const repoState = this.getCurrentRepoState();
    if (repoState === null) return;

    repoState.branchesOnLoad = {
      mode: "selected",
      names: [],
      includeCheckedOut: false,
      ...repoState.branchesOnLoad,
      ...change
    };
    this.saveCurrentRepoState(repoState);
  }

  private setBranchesOnLoadMode(mode: string) {
    if (mode === "all" || mode === "selected") {
      this.updateBranchesOnLoad({ mode });
    } else {
      const repoState = this.getCurrentRepoState();
      if (repoState === null) return;
      delete repoState.branchesOnLoad;
      this.saveCurrentRepoState(repoState);
    }
    this.renderSettingsWidget();
  }

  private bindBranchesOnLoad() {
    const mode =
      this.settingsWidgetElem.querySelector<HTMLSelectElement>("#settingsBranchesOnLoad");
    mode?.addEventListener("change", () => this.setBranchesOnLoadMode(mode.value));
    const names = this.settingsWidgetElem.querySelector<HTMLInputElement>(
      "#settingsBranchesOnLoadNames"
    );
    // Saved on every keystroke and without a re-render, which would take the focus.
    names?.addEventListener("input", () => {
      this.updateBranchesOnLoad({ names: parseBranchNames(names.value) });
    });
    const head = this.settingsWidgetElem.querySelector<HTMLInputElement>(
      "#settingsBranchesOnLoadHead"
    );
    head?.addEventListener("change", () => {
      this.updateBranchesOnLoad({ includeCheckedOut: head.checked });
    });
  }

  private toggleSettingsWidget() {
    if (this.settingsWidgetOpen) {
      this.closeSettingsWidget();
    } else {
      this.openSettingsWidget();
    }
  }

  private openSettingsWidget() {
    this.settingsWidgetOpen = true;
    this.saveState();
    this.renderSettingsWidget();
  }

  private closeSettingsWidget() {
    if (!this.settingsWidgetOpen) return;
    this.settingsWidgetOpen = false;
    this.extensionSettingsSearchQuery = "";
    this.saveState();
    this.renderSettingsWidget();
  }

  private handleSettingsKeyboardShortcut(event: KeyboardEvent): boolean {
    if (!this.settingsWidgetOpen || isDialogActive() || isContextMenuActive()) {
      return false;
    }

    if (
      event.key === "Escape" &&
      event.target instanceof HTMLInputElement &&
      event.target.id === "settingsExtensionSearchInput" &&
      event.target.value === ""
    ) {
      event.preventDefault();
      this.closeSettingsWidget();
      return true;
    }

    if ((event.ctrlKey || event.metaKey) && !event.altKey && event.key.toLowerCase() === "f") {
      event.preventDefault();
      if (this.settingsWidgetTab !== "extension") {
        this.selectSettingsTab("extension");
      }
      this.focusExtensionSettingsSearch();
      return true;
    }

    return false;
  }

  private focusExtensionSettingsSearch() {
    this.settingsWidgetElem.scrollTop = 0;
    const input = this.settingsWidgetElem.querySelector<HTMLInputElement>(
      "#settingsExtensionSearchInput"
    );
    if (input === null) return;
    input.focus({ preventScroll: true });
    input.select();
  }

  private renderSettingsWidget() {
    const repoState = this.getCurrentRepoState();
    const shouldShow = this.settingsWidgetOpen && this.currentRepo !== "" && repoState !== null;
    this.settingsBtn.classList.toggle("active", shouldShow);
    this.settingsBtn.setAttribute("aria-pressed", shouldShow.toString());

    if (!shouldShow || repoState === null) {
      this.settingsStatusSectionVisible = false;
      this.settingsWidgetBackingElem.hidden = true;
      this.settingsWidgetElem.hidden = true;
      this.settingsWidgetElem.classList.remove("active");
      this.settingsWidgetElem.innerHTML = "";
      return;
    }

    // A re-render replaces the text fields, so the one being typed in gets the
    // focus and the caret back.
    const activeTextInput =
      document.activeElement instanceof HTMLInputElement &&
      KEPT_FOCUS_INPUT_IDS.has(document.activeElement.id)
        ? document.activeElement
        : null;
    const inputSelectionStart = activeTextInput?.selectionStart ?? null;
    const inputSelectionEnd = activeTextInput?.selectionEnd ?? null;

    this.settingsWidgetBackingElem.hidden = false;
    this.settingsWidgetElem.hidden = false;
    this.settingsWidgetElem.classList.add("active");
    this.settingsWidgetElem.innerHTML = renderSettingsWidget({
      repo: this.currentRepo,
      repoState,
      config: this.gitConfig,
      remotes: this.gitRemotes,
      hasLinkedWorktrees: this.gitWorktrees.length > 1,
      defaults: this.getRepoBooleanDefaults(),
      activeTab: this.settingsWidgetTab,
      extensionSettings: this.extensionSettings,
      extensionSearchQuery: this.extensionSettingsSearchQuery,
      statusStrip: this.config.showStatusStrip ? undefined : getStatusStripSnapshot(),
      labels: {
        title: l10n.settings,
        close: l10n.settingsClose,
        repositoryTab: l10n.settingsRepositoryTab,
        extensionTab: l10n.settingsExtensionTab,
        contributorsTab: l10n.settingsContributorsTab,
        contributorsThanks: l10n.settingsContributorsThanks,
        contributorsEraLibre: l10n.settingsContributorsEraLibre,
        contributorsEraFork: l10n.settingsContributorsEraFork,
        contributorsEraOriginal: l10n.settingsContributorsEraOriginal,
        contributorsEraEngine: l10n.settingsContributorsEraEngine,
        contributorsEraLibreLicense: l10n.settingsContributorsEraLibreLicense,
        contributorsEraForkLicense: l10n.settingsContributorsEraForkLicense,
        contributorsEraOriginalLicense: l10n.settingsContributorsEraOriginalLicense,
        contributorsEraEngineLicense: l10n.settingsContributorsEraEngineLicense,
        contributorsMitNote: l10n.settingsContributorsMitNote,
        contributorsAgents: l10n.settingsContributorsAgents,
        contributorsAgentsNote: l10n.settingsContributorsAgentsNote,
        general: l10n.settingsGeneral,
        repositoryName: l10n.settingsRepositoryName,
        repositoryWorktreesNote: l10n.settingsRepositoryWorktreesNote,
        edit: l10n.settingsEdit,
        clear: l10n.settingsClear,
        showRemoteBranches: l10n.settingsShowRemoteBranches,
        showStashes: l10n.settingsShowStashes,
        showTags: l10n.settingsShowTags,
        branchesOnLoad: l10n.settingsBranchesOnLoad,
        branchesOnLoadDefault: l10n.settingsBranchesOnLoadDefault,
        branchesOnLoadAll: l10n.settingsBranchesOnLoadAll,
        branchesOnLoadSelected: l10n.settingsBranchesOnLoadSelected,
        branchesOnLoadNames: l10n.settingsBranchesOnLoadNames,
        branchesOnLoadHead: l10n.settingsBranchesOnLoadHead,
        includeReflog: l10n.settingsIncludeReflog,
        includeOtherRefs: l10n.settingsIncludeOtherRefs,
        includeUnreachableCommits: l10n.settingsIncludeUnreachableCommits,
        onlyFollowFirstParent: l10n.settingsOnlyFollowFirstParent,
        defaultOn: l10n.settingsDefaultOn,
        defaultOff: l10n.settingsDefaultOff,
        enabled: l10n.settingsEnabled,
        disabled: l10n.settingsDisabled,
        userDetails: l10n.settingsUserDetails,
        userName: l10n.settingsUserName,
        userEmail: l10n.settingsUserEmail,
        local: l10n.settingsLocal,
        global: l10n.settingsGlobal,
        notSet: l10n.settingsNotSet,
        addUserDetails: l10n.settingsAddUserDetails,
        editUserDetails: l10n.settingsEditUserDetails,
        removeUserDetails: l10n.settingsRemoveUserDetails,
        remoteConfiguration: l10n.settingsRemoteConfiguration,
        remoteFetchUrl: l10n.settingsRemoteFetchUrl,
        remotePushUrl: l10n.settingsRemotePushUrl,
        remoteHidden: l10n.settingsRemoteHidden,
        remoteVisible: l10n.settingsRemoteVisible,
        addRemote: l10n.settingsAddRemote,
        editRemote: l10n.settingsEditRemote,
        deleteRemote: l10n.settingsDeleteRemote,
        fetchRemote: l10n.settingsFetchRemote,
        pruneRemote: l10n.settingsPruneRemote,
        hideRemote: l10n.settingsHideRemote,
        showRemote: l10n.settingsShowRemote,
        noRemotes: l10n.settingsNoRemotes,
        issueLinking: l10n.settingsIssueLinking,
        issuePattern: l10n.settingsIssuePattern,
        issueUrlTemplate: l10n.settingsIssueUrlTemplate,
        noIssueLinking: l10n.settingsNoIssueLinking,
        addIssueLinking: l10n.settingsAddIssueLinking,
        removeIssueLinking: l10n.settingsRemoveIssueLinking,
        pullRequestCreation: l10n.settingsPullRequestCreation,
        pullRequestRemote: l10n.settingsPullRequestRemote,
        pullRequestBaseBranch: l10n.settingsPullRequestBaseBranch,
        pullRequestUrlTemplate: l10n.settingsPullRequestUrlTemplate,
        pullRequestPushBeforeCreate: l10n.settingsPullRequestPushBeforeCreate,
        noPullRequestCreation: l10n.settingsNoPullRequestCreation,
        configurePullRequest: l10n.settingsConfigurePullRequest,
        removePullRequest: l10n.settingsRemovePullRequest,
        repositoryConfiguration: l10n.settingsRepositoryConfiguration,
        exportRepositoryConfiguration: l10n.settingsExportRepositoryConfiguration,
        importRepositoryConfiguration: l10n.settingsImportRepositoryConfiguration,
        extensionSettings: l10n.settingsExtensionSettings,
        extensionSettingsLoading: l10n.settingsExtensionSettingsLoading,
        extensionSearchPlaceholder: l10n.settingsExtensionSearchPlaceholder,
        extensionSearchClear: l10n.settingsExtensionSearchClear,
        extensionSearchCount: l10n.settingsExtensionSearchCount,
        extensionSearchNoResults: l10n.settingsExtensionSearchNoResults,
        extensionScopeDefault: l10n.settingsExtensionScopeDefault,
        extensionScopeGlobal: l10n.settingsExtensionScopeGlobal,
        extensionScopeWorkspace: l10n.settingsExtensionScopeWorkspace,
        extensionScopeWorkspaceFolder: l10n.settingsExtensionScopeWorkspaceFolder,
        extensionJsonEdit: l10n.settingsExtensionJsonEdit,
        extensionGraphColors: l10n.settingsExtensionGraphColors,
        extensionGraphColorsPreview: l10n.settingsExtensionGraphColorsPreview,
        extensionGraphColorsLightness: l10n.settingsExtensionGraphColorsLightness,
        extensionGraphColorsChroma: l10n.settingsExtensionGraphColorsChroma,
        exportExtensionSettings: l10n.settingsExportExtensionSettings,
        importExtensionSettings: l10n.settingsImportExtensionSettings,
        extensionGroupGraphAppearance: l10n.settingsExtensionGroupGraphAppearance,
        extensionGroupCommitsStagingDiff: l10n.settingsExtensionGroupCommitsStagingDiff,
        extensionGroupRepositoryBranchesWorktrees:
          l10n.settingsExtensionGroupRepositoryBranchesWorktrees,
        extensionGroupDialogs: l10n.settingsExtensionGroupDialogs,
        extensionGroupBlame: l10n.settingsExtensionGroupBlame,
        extensionGroupWorkflowShortcuts: l10n.settingsExtensionGroupWorkflowShortcuts,
        extensionGroupWorkflowShortcutsDescription:
          l10n.settingsExtensionGroupWorkflowShortcutsDescription,
        extensionGroupEngineTelemetryAdvanced: l10n.settingsExtensionGroupEngineTelemetryAdvanced,
        statusStrip: l10n.statusStrip,
        statusEngineUnavailable: l10n.statusEngineUnavailable,
        statusEngineOff: l10n.statusEngineOff
      }
    });
    this.syncSettingsStatusSection();
    const restoredTextInput =
      activeTextInput === null
        ? null
        : this.settingsWidgetElem.querySelector<HTMLInputElement>(`#${activeTextInput.id}`);
    if (restoredTextInput !== null) {
      restoredTextInput.focus({ preventScroll: true });
      if (inputSelectionStart !== null && inputSelectionEnd !== null) {
        restoredTextInput.setSelectionRange(inputSelectionStart, inputSelectionEnd);
      }
    } else if (!isDialogActive()) {
      // An open dialog lies over the popup and keeps the focus.
      this.settingsWidgetElem.focus({ preventScroll: true });
    }
    this.bindSettingsWidget();
    if (this.settingsWidgetTab === "extension") this.requestLoadExtensionSettings();
  }

  private syncSettingsStatusSection() {
    const statusSectionVisible =
      this.settingsWidgetTab === "extension" && !this.config.showStatusStrip;
    if (!this.config.showStatusStrip) {
      renderSettingsComponentStatus();
    }
    if (statusSectionVisible && !this.settingsStatusSectionVisible) {
      sendMessage({ command: "componentStatus" });
    }
    this.settingsStatusSectionVisible = statusSectionVisible;
  }

  private bindSettingsWidget() {
    document.getElementById("settingsCloseBtn")?.addEventListener("click", () => {
      this.closeSettingsWidget();
    });
    this.bindSettingsTabs();
    this.bindBranchesOnLoad();
    document.getElementById("settingsEditRepoName")?.addEventListener("click", () => {
      this.showRepoNameDialog();
    });
    document.getElementById("settingsClearRepoName")?.addEventListener("click", () => {
      this.clearRepoName();
    });
    document.getElementById("settingsEditUserDetails")?.addEventListener("click", () => {
      this.showUserDetailsDialog();
    });
    document.getElementById("settingsRemoveUserDetails")?.addEventListener("click", () => {
      this.showRemoveUserDetailsDialog();
    });
    document.getElementById("settingsAddRemote")?.addEventListener("click", () => {
      this.showAddRemoteDialog();
    });
    document.getElementById("settingsEditIssueLinking")?.addEventListener("click", () => {
      this.showIssueLinkingDialog();
    });
    document.getElementById("settingsRemoveIssueLinking")?.addEventListener("click", () => {
      this.removeIssueLinking();
    });
    document.getElementById("settingsEditPullRequest")?.addEventListener("click", () => {
      this.showPullRequestSettingsDialog();
    });
    document.getElementById("settingsRemovePullRequest")?.addEventListener("click", () => {
      this.removePullRequestSettings();
    });
    document.getElementById("settingsExportRepoConfig")?.addEventListener("click", () => {
      this.showExportRepoConfigDialog();
    });
    document.getElementById("settingsImportRepoConfig")?.addEventListener("click", () => {
      this.showImportRepoConfigDialog();
    });
    document.getElementById("settingsExportExtensionSettings")?.addEventListener("click", () => {
      this.exportExtensionSettings();
    });
    document.getElementById("settingsImportExtensionSettings")?.addEventListener("click", () => {
      this.importExtensionSettings();
    });
    this.bindExtensionSettingsSearch();
    this.bindExtensionSettingEditors();
    this.settingsWidgetElem
      .querySelectorAll<HTMLButtonElement>(".settingsToggleRemoteVisibility")
      .forEach((button) => {
        button.addEventListener("click", () => {
          this.toggleRemoteVisibility(button.dataset.remote);
        });
      });
    this.settingsWidgetElem
      .querySelectorAll<HTMLButtonElement>(".settingsFetchRemote")
      .forEach((button) => {
        button.addEventListener("click", () => {
          this.showFetchRemoteDialog(button.dataset.remote, button);
        });
      });
    this.settingsWidgetElem
      .querySelectorAll<HTMLButtonElement>(".settingsPruneRemote")
      .forEach((button) => {
        button.addEventListener("click", () => {
          this.showPruneRemoteDialog(button.dataset.remote, button);
        });
      });
    this.settingsWidgetElem
      .querySelectorAll<HTMLButtonElement>(".settingsEditRemote")
      .forEach((button) => {
        button.addEventListener("click", () => {
          this.showEditRemoteDialog(button.dataset.remote, button);
        });
      });
    this.settingsWidgetElem
      .querySelectorAll<HTMLButtonElement>(".settingsDeleteRemote")
      .forEach((button) => {
        button.addEventListener("click", () => {
          this.showDeleteRemoteDialog(button.dataset.remote, button);
        });
      });
    this.settingsWidgetElem
      .querySelectorAll<HTMLSelectElement>(".settingsOverrideSelect")
      .forEach((select) => {
        select.addEventListener("change", () => {
          if (!isRepoBooleanSettingKey(select.dataset.setting)) return;
          this.setRepoBooleanSetting(
            select.dataset.setting,
            normalizeRepoBooleanOverride(select.value)
          );
        });
      });
  }

  private bindSettingsTabs() {
    const tabs = Array.from(
      this.settingsWidgetElem.querySelectorAll<HTMLButtonElement>(".settingsTab")
    );
    for (const tab of tabs) {
      tab.addEventListener("click", () => {
        this.selectSettingsTab(
          this.normalizeSettingsWidgetTab(
            tab.dataset.settingsTab as GGL.SettingsWidgetTab | undefined
          )
        );
      });
      tab.addEventListener("keydown", (event: KeyboardEvent) => {
        this.handleSettingsTabKeydown(event, tabs, tab);
      });
    }
  }

  private handleSettingsTabKeydown(
    event: KeyboardEvent,
    tabs: HTMLButtonElement[],
    tab: HTMLButtonElement
  ) {
    const index = tabs.indexOf(tab);
    let nextIndex: number | null = null;
    if (event.key === "ArrowRight") nextIndex = (index + 1) % tabs.length;
    if (event.key === "ArrowLeft") nextIndex = (index - 1 + tabs.length) % tabs.length;
    if (event.key === "Home") nextIndex = 0;
    if (event.key === "End") nextIndex = tabs.length - 1;
    if (nextIndex === null) return;

    event.preventDefault();
    const nextTab = tabs[nextIndex];
    this.selectSettingsTab(
      this.normalizeSettingsWidgetTab(
        nextTab.dataset.settingsTab as GGL.SettingsWidgetTab | undefined
      )
    );
    nextTab.focus();
  }

  private selectSettingsTab(tab: GGL.SettingsWidgetTab) {
    if (this.settingsWidgetTab === tab) return;
    this.settingsWidgetTab = tab;
    this.saveState();
    this.renderSettingsWidget();
  }

  private bindExtensionSettingsSearch() {
    const input = this.settingsWidgetElem.querySelector<HTMLInputElement>(
      "#settingsExtensionSearchInput"
    );
    if (input === null) return;

    const applyFilter = (query: string) => {
      this.extensionSettingsSearchQuery = query;
      applyExtensionSettingsSearchFilter(
        this.settingsWidgetElem,
        query,
        l10n.settingsExtensionSearchCount
      );
    };

    input.addEventListener("input", () => {
      applyFilter(input.value);
    });
    input.addEventListener("keydown", (event: KeyboardEvent) => {
      if (event.key !== "Escape" || input.value === "") return;
      event.preventDefault();
      event.stopPropagation();
      input.value = "";
      applyFilter("");
      input.focus({ preventScroll: true });
    });

    const clearBtn = this.settingsWidgetElem.querySelector<HTMLButtonElement>(
      "#settingsExtensionSearchClear"
    );
    clearBtn?.addEventListener("click", () => {
      input.value = "";
      applyFilter("");
      input.focus({ preventScroll: true });
    });
  }

  private bindExtensionSettingEditors() {
    this.settingsWidgetElem
      .querySelectorAll<HTMLInputElement | HTMLSelectElement>(".settingsExtensionInput")
      .forEach((input) => {
        input.addEventListener("change", () => {
          this.updateExtensionSetting(input.dataset.settingKey, this.extensionInputValue(input));
        });
      });
    this.settingsWidgetElem
      .querySelectorAll<HTMLButtonElement>(".settingsEditJsonSetting")
      .forEach((button) => {
        button.addEventListener("click", () => {
          this.showJsonSettingDialog(button.dataset.settingKey, button);
        });
      });
    this.settingsWidgetElem
      .querySelectorAll<HTMLInputElement>(".settingsPaletteSlider")
      .forEach((slider) => {
        slider.addEventListener("input", () => {
          this.updateGraphColorPalette(slider);
        });
      });
  }

  private extensionInputValue(input: HTMLInputElement | HTMLSelectElement): GGL.JsonValue {
    const type = input.dataset.settingType;
    if (type === "boolean") return input instanceof HTMLInputElement && input.checked;
    if (type === "number") return Number(input.value);
    return input.value;
  }

  private updateExtensionSetting(key: string | undefined, value: GGL.JsonValue) {
    if (key === undefined) return;
    sendMessage({ command: "updateExtensionSetting", key, value, global: true });
    setStatusStrip("action", `${l10n.statusUpdatingExtensionSetting}...`);
  }

  private showJsonSettingDialog(key: string | undefined, sourceElem: HTMLElement) {
    const setting = this.findExtensionSetting(key);
    if (setting === null) return;

    showFormDialog(
      setting.title,
      [
        {
          type: "textarea",
          name: "",
          default: JSON.stringify(setting.value, null, 2),
          placeholder: null
        }
      ],
      l10n.settingsExtensionJsonEdit,
      (values) => {
        try {
          this.updateExtensionSetting(setting.key, JSON.parse(values[0]) as GGL.JsonValue);
        } catch (error) {
          showErrorDialog(
            l10n.settingsExtensionJsonInvalid,
            error instanceof Error ? error.message : String(error),
            sourceElem
          );
        }
      },
      sourceElem
    );
  }

  private updateGraphColorPalette(slider: HTMLInputElement) {
    const setting = this.findExtensionSetting(slider.dataset.settingKey);
    if (setting === null || !Array.isArray(setting.value)) return;

    const colors = setting.value.filter((value): value is string => typeof value === "string");
    const lightnessSlider = this.settingsWidgetElem.querySelector<HTMLInputElement>(
      '.settingsPaletteSlider[data-channel="lightness"]'
    );
    const chromaSlider = this.settingsWidgetElem.querySelector<HTMLInputElement>(
      '.settingsPaletteSlider[data-channel="chroma"]'
    );
    const lightness = Number(lightnessSlider?.value ?? 63);
    const chroma = Number(chromaSlider?.value ?? 0.2);
    this.updateExtensionSetting(
      setting.key,
      rewritePaletteLightnessChroma(colors, lightness, chroma)
    );
  }

  private findExtensionSetting(key: string | undefined) {
    if (key === undefined || this.extensionSettings === null) return null;
    return this.extensionSettings.find((setting) => setting.key === key) ?? null;
  }

  private exportExtensionSettings() {
    sendMessage({ command: "exportExtensionSettings" });
    showActionRunningDialog(l10n.statusExportingExtensionSettings);
  }

  private importExtensionSettings() {
    sendMessage({ command: "importExtensionSettings" });
    showActionRunningDialog(l10n.statusImportingExtensionSettings);
  }

  private handleExternalLinkClick(event: MouseEvent) {
    const link = closestHTMLElement(event.target, "a.externalLink");
    const url = link?.getAttribute("href");
    if (url === null || url === undefined || url === "") return;

    event.preventDefault();
    event.stopPropagation();
    sendMessage({ command: "openExternalUrl", url });
  }

  private showRepoNameDialog() {
    const repoState = this.getCurrentRepoState();
    if (repoState === null) return;
    const repo = this.currentRepo;

    showFormDialog(
      l10n.dialogRepoNameTitle,
      [
        {
          type: "text",
          name: l10n.dialogRepoNameName,
          default: repoState.displayName ?? "",
          placeholder: getRepoBasename(this.currentRepo)
        }
      ],
      l10n.dialogRepoNameSubmit,
      (values) => {
        this.updateRepoState(repo, (state) => {
          state.displayName = values[0].trim() || null;
        });
        this.loadRepos(this.gitRepos, this.currentRepo);
      },
      this.settingsWidgetElem
    );
  }

  private clearRepoName() {
    const repoState = this.getCurrentRepoState();
    if (repoState === null) return;

    repoState.displayName = null;
    this.saveCurrentRepoState(repoState);
    this.loadRepos(this.gitRepos, this.currentRepo);
  }

  private showUserDetailsDialog() {
    const defaultName = this.gitConfig.userName.local ?? this.gitConfig.userName.global ?? "";
    const defaultEmail = this.gitConfig.userEmail.local ?? this.gitConfig.userEmail.global ?? "";
    const useGlobal =
      this.gitConfig.userName.local === null &&
      this.gitConfig.userEmail.local === null &&
      (this.gitConfig.userName.global !== null || this.gitConfig.userEmail.global !== null);

    showFormDialog(
      l10n.dialogUserDetailsTitle,
      [
        {
          type: "text",
          name: l10n.dialogUserDetailsName,
          default: defaultName,
          placeholder: null
        },
        {
          type: "text",
          name: l10n.dialogUserDetailsEmail,
          default: defaultEmail,
          placeholder: null
        },
        { type: "checkbox", name: l10n.dialogUserDetailsUseGlobal, value: useGlobal }
      ],
      l10n.dialogUserDetailsSubmit,
      (values) => {
        const name = values[0].trim();
        const email = values[1].trim();
        if (name === "" || email === "") {
          showErrorDialog(l10n.dialogUserDetailsEmpty, null, this.settingsWidgetElem);
          return;
        }

        const scope = values[2] === "checked" ? "global" : "local";
        sendMessage({
          command: "editUserDetails",
          repo: this.currentRepo,
          name,
          email,
          scope,
          clearLocalName: scope === "global" && this.gitConfig.userName.local !== null,
          clearLocalEmail: scope === "global" && this.gitConfig.userEmail.local !== null
        });
        showActionRunningDialog(l10n.statusUpdatingUserDetails);
      },
      this.settingsWidgetElem
    );
  }

  private showRemoveUserDetailsDialog() {
    const scopeOptions: { name: string; value: "local" | "global" }[] = [];
    const hasLocal =
      this.gitConfig.userName.local !== null || this.gitConfig.userEmail.local !== null;
    const hasGlobal =
      this.gitConfig.userName.global !== null || this.gitConfig.userEmail.global !== null;
    if (hasLocal) scopeOptions.push({ name: l10n.settingsLocal, value: "local" });
    if (hasGlobal) scopeOptions.push({ name: l10n.settingsGlobal, value: "global" });
    if (scopeOptions.length === 0) return;

    showFormDialog(
      l10n.dialogUserDetailsRemoveConfirm,
      [
        {
          type: "select",
          name: "",
          options: scopeOptions,
          default: scopeOptions[0].value
        }
      ],
      l10n.settingsRemoveUserDetails,
      (values) => {
        const scope = values[0] === "global" ? "global" : "local";
        sendMessage({
          command: "deleteUserDetails",
          repo: this.currentRepo,
          scope,
          unsetName:
            scope === "local"
              ? this.gitConfig.userName.local !== null
              : this.gitConfig.userName.global !== null,
          unsetEmail:
            scope === "local"
              ? this.gitConfig.userEmail.local !== null
              : this.gitConfig.userEmail.global !== null
        });
        showActionRunningDialog(l10n.statusRemovingUserDetails);
      },
      this.settingsWidgetElem
    );
  }

  private getRemoteByName(remoteName: string | undefined) {
    if (remoteName === undefined) return null;
    return this.gitRemotes.find((remote) => remote.name === remoteName) ?? null;
  }

  private firstRemoteUrl(urls: string[]) {
    return urls[0] ?? "";
  }

  private toggleRemoteVisibility(remoteName: string | undefined) {
    const remote = this.getRemoteByName(remoteName);
    const repoState = this.getCurrentRepoState();
    if (remote === null || repoState === null) return;

    const hiddenRemotes = new Set(this.getHiddenRemotes());
    if (hiddenRemotes.has(remote.name)) {
      hiddenRemotes.delete(remote.name);
    } else {
      hiddenRemotes.add(remote.name);
    }

    const nextHiddenRemotes = [...hiddenRemotes];
    if (nextHiddenRemotes.length === 0) {
      delete repoState.hiddenRemotes;
    } else {
      repoState.hiddenRemotes = nextHiddenRemotes;
    }

    this.maxCommits = this.config.initialLoadCommits;
    this.expandedCommit = null;
    this.saveCurrentRepoState(repoState);
    this.updateRemoteDropdown();
    this.renderSettingsWidget();
    this.renderShowLoading();
    this.requestLoadBranchesAndCommits(true);
  }

  private showAddRemoteDialog() {
    showFormDialog(
      l10n.dialogAddRemoteTitle,
      [
        { type: "text-ref", name: l10n.dialogRemoteName, default: "" },
        {
          type: "text",
          name: l10n.dialogRemoteFetchUrl,
          default: "",
          placeholder: null
        },
        {
          type: "text",
          name: l10n.dialogRemotePushUrl,
          default: "",
          placeholder: l10n.dialogAddTagOptional
        },
        { type: "checkbox", name: l10n.dialogAddRemoteFetch, value: false }
      ],
      l10n.dialogAddRemoteSubmit,
      (values) => {
        const name = values[0].trim();
        const fetchUrl = values[1].trim();
        if (name === "" || fetchUrl === "") {
          showErrorDialog(l10n.dialogRemoteRequired, null, this.settingsWidgetElem);
          return;
        }
        sendMessage({
          command: "addRemote",
          repo: this.currentRepo,
          name,
          fetchUrl,
          pushUrl: values[2].trim() || null,
          fetch: values[3] === "checked"
        });
        showActionRunningDialog(l10n.statusAddingRemote);
      },
      this.settingsWidgetElem
    );
  }

  private showEditRemoteDialog(remoteName: string | undefined, sourceElem: HTMLElement) {
    const remote = this.getRemoteByName(remoteName);
    if (remote === null) return;

    showFormDialog(
      l10n.dialogEditRemoteTitle.replace("{0}", remote.name),
      [
        { type: "text-ref", name: l10n.dialogRemoteName, default: remote.name },
        {
          type: "text",
          name: l10n.dialogRemoteFetchUrl,
          default: this.firstRemoteUrl(remote.fetchUrls),
          placeholder: null
        },
        {
          type: "text",
          name: l10n.dialogRemotePushUrl,
          default: this.firstRemoteUrl(remote.pushUrls),
          placeholder: l10n.dialogAddTagOptional
        }
      ],
      l10n.dialogEditRemoteSubmit,
      (values) => {
        const name = values[0].trim();
        const fetchUrl = values[1].trim();
        if (name === "" || fetchUrl === "") {
          showErrorDialog(l10n.dialogRemoteRequired, null, sourceElem);
          return;
        }
        sendMessage({
          command: "editRemote",
          repo: this.currentRepo,
          oldName: remote.name,
          name,
          fetchUrl,
          pushUrl: values[2].trim() || null
        });
        showActionRunningDialog(l10n.statusEditingRemote);
      },
      sourceElem
    );
  }

  private showDeleteRemoteDialog(remoteName: string | undefined, sourceElem: HTMLElement) {
    const remote = this.getRemoteByName(remoteName);
    if (remote === null) return;

    showConfirmationDialog(
      l10n.dialogDeleteRemoteConfirm.replace("{0}", remote.name),
      () => {
        sendMessage({
          command: "deleteRemote",
          repo: this.currentRepo,
          name: remote.name
        });
        showActionRunningDialog(l10n.statusDeletingRemote);
      },
      sourceElem
    );
  }

  private showPruneRemoteDialog(remoteName: string | undefined, sourceElem: HTMLElement) {
    const remote = this.getRemoteByName(remoteName);
    if (remote === null) return;

    showConfirmationDialog(
      l10n.dialogPruneRemoteConfirm.replace("{0}", remote.name),
      () => {
        sendMessage({
          command: "pruneRemote",
          repo: this.currentRepo,
          name: remote.name
        });
        showActionRunningDialog(l10n.statusPruningRemote);
      },
      sourceElem
    );
  }

  private showFetchRemoteDialog(remoteName: string | undefined, sourceElem: HTMLElement) {
    const remote = this.getRemoteByName(remoteName);
    if (remote === null) return;

    showFormDialog(
      l10n.dialogFetchRemoteConfirm.replace("{0}", remote.name),
      [
        { type: "checkbox" as const, name: l10n.dialogFetchPrune, value: false },
        { type: "checkbox" as const, name: l10n.dialogFetchPruneTags, value: false }
      ],
      l10n.dialogFetchSubmit,
      (values) => {
        const prune = values[0] === "checked";
        const pruneTags = values[1] === "checked";
        if (pruneTags && !prune) {
          showErrorDialog(l10n.dialogFetchPruneTagsRequiresPrune, null, sourceElem);
          return;
        }
        sendMessage({
          command: "fetchRemotes",
          repo: this.currentRepo,
          remote: remote.name,
          prune,
          pruneTags
        });
        showActionRunningDialog(l10n.statusFetchingRemotes);
      },
      sourceElem
    );
  }

  private showFetchTagsDialog() {
    const remoteNames = this.getRemoteNames();
    if (remoteNames.length === 0) return;

    // Fetching is read-only, so every remote is offered preselected: unlike
    // branches, `refs/tags` has no per-remote tracking refs, so the webview
    // cannot know which remotes carry which tags.
    const remoteInputs: DialogInput[] = remoteNames.map((remote) => ({
      type: "checkbox" as const,
      name: l10n.dialogFetchTagsRemote.replace("{0}", remote),
      value: true
    }));
    const inputs: DialogInput[] = [
      ...remoteInputs,
      { type: "checkbox", name: l10n.dialogFetchPruneTags, value: false }
    ];

    showFormDialog(
      l10n.dialogFetchTagsConfirm,
      inputs,
      l10n.dialogFetchTagsSubmit,
      (values) => {
        const selectedRemotes = remoteNames.filter((_, index) => values[index] === "checked");
        if (selectedRemotes.length === 0) {
          showErrorDialog(l10n.dialogPushBranchNoRemoteSelected, null, null);
          return;
        }

        sendMessage({
          command: "fetchTags",
          repo: this.currentRepo,
          remotes: selectedRemotes,
          pruneTags: values[remoteNames.length] === "checked"
        });
        showActionRunningDialog(l10n.statusFetchingTags);
      },
      null
    );
  }

  private showIssueLinkingDialog() {
    const repoState = this.getCurrentRepoState();
    if (repoState === null) return;
    const repo = this.currentRepo;
    const current = repoState.issueLinking ?? null;

    showFormDialog(
      l10n.dialogIssueLinkingTitle,
      [
        {
          type: "text",
          name: l10n.dialogIssueLinkingPattern,
          default: current?.pattern ?? String.raw`#(\d+)`,
          placeholder: null
        },
        {
          type: "text",
          name: l10n.dialogIssueLinkingUrlTemplate,
          default: current?.urlTemplate ?? "https://example.test/issues/$1",
          placeholder: null
        },
        {
          type: "note",
          live: (values) => this.issueLinkingNote(values[0].trim(), values[1].trim())
        }
      ],
      l10n.dialogIssueLinkingSubmit,
      (values) => {
        const pattern = values[0].trim();
        const urlTemplate = values[1].trim();
        this.updateRepoState(repo, (state) => {
          state.issueLinking = { pattern, urlTemplate };
        });
        this.renderSettingsWidget();
        this.renderTable();
        this.renderGraph();
      },
      this.settingsWidgetElem
    );
  }

  private issueLinkingNote(pattern: string, urlTemplate: string): DialogLiveNoteState {
    const error = this.validateIssueLinking(pattern, urlTemplate);
    return error === null ? { text: l10n.dialogIssueLinkingHint } : { text: error, error: true };
  }

  private validateIssueLinking(pattern: string, urlTemplate: string) {
    if (pattern === "" || urlTemplate === "") return l10n.dialogIssueLinkingRequired;
    if (!/\$[1-9]\d*/.test(urlTemplate)) return l10n.dialogIssueLinkingMissingPlaceholder;
    try {
      const regexp = new RegExp(pattern);
      const sampleMatch = regexp.exec("#123");
      const sampleUrl = urlTemplate.replace(/\$[1-9]\d*/g, sampleMatch?.[1] ?? "123");
      this.assertHttpUrl(sampleUrl);
      return null;
    } catch (error) {
      return error instanceof Error ? error.message : String(error);
    }
  }

  private removeIssueLinking() {
    const repoState = this.getCurrentRepoState();
    if (repoState === null) return;

    repoState.issueLinking = null;
    this.saveCurrentRepoState(repoState);
    this.renderSettingsWidget();
    this.renderTable();
    this.renderGraph();
  }

  private showPullRequestSettingsDialog() {
    const repoState = this.getCurrentRepoState();
    if (repoState === null) return;
    const remoteNames = this.getRemoteNames();
    if (remoteNames.length === 0) {
      showErrorDialog(l10n.dialogPullRequestNoRemotes, null, this.settingsWidgetElem);
      return;
    }

    const repo = this.currentRepo;
    const current = repoState.pullRequest;
    const defaultRemote = current?.remoteName ?? this.defaultPushRemoteName(remoteNames);
    const remoteDefault = remoteNames.includes(defaultRemote) ? defaultRemote : remoteNames[0];
    showFormDialog(
      l10n.dialogPullRequestTitle,
      [
        {
          type: "select",
          name: l10n.dialogPullRequestRemote,
          default: remoteDefault,
          options: remoteNames.map((remote) => ({ name: remote, value: remote }))
        },
        {
          type: "text",
          name: l10n.dialogPullRequestBaseBranch,
          default: current?.baseBranch ?? "main",
          placeholder: null
        },
        {
          type: "text",
          name: l10n.dialogPullRequestUrlTemplate,
          default:
            current?.urlTemplate ??
            "https://{host}/{owner}/{repo}/compare/{baseBranch}...{sourceBranch}?expand=1",
          placeholder: null
        },
        {
          type: "checkbox",
          name: l10n.dialogPullRequestPushBeforeCreate,
          value: current?.pushBeforeCreate ?? true
        },
        {
          type: "note",
          live: (values) => {
            const error = this.validatePullRequestSettings(
              values[0],
              values[1].trim(),
              values[2].trim()
            );
            return error === null
              ? { text: l10n.dialogPullRequestHint }
              : { text: error, error: true };
          }
        }
      ],
      l10n.dialogPullRequestSubmit,
      (values) => {
        const remoteName = values[0];
        const baseBranch = values[1].trim();
        const urlTemplate = values[2].trim();
        this.updateRepoState(repo, (state) => {
          state.pullRequest = {
            remoteName,
            baseBranch,
            urlTemplate,
            pushBeforeCreate: values[3] === "checked"
          };
        });
        this.renderSettingsWidget();
        this.renderTable();
        this.renderGraph();
      },
      this.settingsWidgetElem
    );
  }

  private validatePullRequestSettings(remoteName: string, baseBranch: string, urlTemplate: string) {
    if (remoteName === "" || baseBranch === "" || urlTemplate === "") {
      return l10n.dialogPullRequestRequired;
    }
    try {
      this.assertHttpUrl(this.previewPullRequestUrl(urlTemplate, "feature/topic", baseBranch));
      return null;
    } catch (error) {
      return error instanceof Error ? error.message : String(error);
    }
  }

  private previewPullRequestUrl(urlTemplate: string, branchName: string, baseBranch: string) {
    const replacements: Record<string, string> = {
      base: baseBranch,
      baseBranch,
      branch: branchName,
      host: "example.test",
      owner: "owner",
      remoteName: "origin",
      remoteUrl: "https://example.test/owner/repo.git",
      repo: "repo",
      repository: "repo",
      sourceBranch: branchName
    };
    return urlTemplate.replace(/\{([A-Za-z][A-Za-z0-9]*)\}/g, (match, key: string) =>
      encodeURIComponent(replacements[key] ?? match)
    );
  }

  private assertHttpUrl(value: string) {
    const protocol = URL.canParse(value) ? new URL(value).protocol : null;
    if (protocol !== "http:" && protocol !== "https:") {
      throw new Error(l10n.dialogUrlMustBeHttp);
    }
  }

  private removePullRequestSettings() {
    const repoState = this.getCurrentRepoState();
    if (repoState === null) return;

    repoState.pullRequest = null;
    this.saveCurrentRepoState(repoState);
    this.renderSettingsWidget();
    this.renderTable();
    this.renderGraph();
  }

  private showExportRepoConfigDialog() {
    showConfirmationDialog(
      l10n.dialogExportRepoConfigConfirm,
      () => {
        sendMessage({ command: "exportRepoConfig", repo: this.currentRepo });
        showActionRunningDialog(l10n.statusExportingRepoConfig);
      },
      this.settingsWidgetElem
    );
  }

  private showImportRepoConfigDialog() {
    showConfirmationDialog(
      l10n.dialogImportRepoConfigConfirm,
      () => {
        sendMessage({ command: "importRepoConfig", repo: this.currentRepo });
        showActionRunningDialog(l10n.statusImportingRepoConfig);
      },
      this.settingsWidgetElem
    );
  }

  /** Turns a repository's setting on, as accepted in a notification, and reloads if it is shown. */
  public enableRepoSetting(repo: string, setting: GGL.GraphRevealSetting) {
    const repoState = this.gitRepos[repo];
    if (repoState === undefined) return;
    if (repo === this.currentRepo) {
      this.setRepoBooleanSetting(setting, "enabled");
      return;
    }
    repoState[setting] = "enabled";
    this.saveState();
  }

  public loadSubversionTrace(msg: Extract<GGL.ResponseMessage, { command: "subversionTrace" }>) {
    if (msg.tracked) this.subversionRepos.add(msg.repo);
    else this.subversionRepos.delete(msg.repo);
  }

  public replaceRepoState(repo: string, state: GGL.GitRepoState) {
    this.gitRepos[repo] = state;
    if (repo === this.currentRepo) this.pendingTableRender = true;
    this.syncRepoSettingsControls();
    this.saveState();
    this.renderSettingsWidget();
  }

  /* Renderers */
  private render(preferredFindHash: string | null = null) {
    const preserveScroll = this.isTableMounted() && this.pendingFocusCommitHash === null;
    const scrollX = preserveScroll ? window.scrollX : 0;
    const scrollY = preserveScroll ? window.scrollY : 0;
    document.body.classList.remove("unableToLoad");
    setStatusStrip("ready", l10n.statusReady);
    this.recomputeFindMatches(preferredFindHash);
    this.updateFindUi();
    this.updateNoCommitsControls();
    this.renderTable();
    this.renderGraph();
    if (preserveScroll && (scrollX !== 0 || scrollY !== 0)) {
      window.scrollTo(scrollX, scrollY);
    }
  }
  private renderGraph() {
    // The stash section (when present) sits in normal flow above the table
    // and pushes its rows down while the overlay canvas stays pinned at the
    // content top. Re-pin the canvas to the table's top edge on every render
    // so dots stay on their rows across show/hide and count changes.
    this.graphContainerElem.style.top = `${this.tableElem.offsetTop}px`;
    const colHeadersElem = document.getElementById("tableColHeaders");
    if (colHeadersElem === null) return;
    const headerHeight = colHeadersElem.clientHeight + 1;
    const detailsElem = document.getElementById("commitDetails");
    const expandAt = this.expandedRowId(detailsElem);
    const tableHeight = this.tableElem.children[0]?.clientHeight ?? 0;
    this.config.grid.expandY =
      detailsElem !== null
        ? detailsElem.getBoundingClientRect().height || this.getCommitDetailsRenderedHeight()
        : this.config.grid.expandY;
    const expandedHeight = expandAt === null ? 0 : this.config.grid.expandY;
    const renderedRowHeight =
      this.commits.length > 0
        ? (tableHeight - headerHeight - expandedHeight) / this.commits.length
        : this.config.graphRowHeight;
    this.config.grid.y = renderedRowHeight > 0 ? renderedRowHeight : this.config.graphRowHeight;
    this.config.grid.offsetY = headerHeight + this.config.grid.y / 2;
    this.graph.render(expandAt);
  }
  /**
   * Row index the graph must open its gap after: the row `#commitDetails` is
   * attached to, which is always the row directly above it.
   *
   * Read from the DOM rather than from `expandedCommit`, because the
   * uncommitted staging panel is the same `#commitDetails` row hung off the
   * uncommitted row and has no `ExpandedCommit` of its own. Keying off
   * `expandedCommit` alone meant the panel's height stayed in the measured
   * table height while no gap was inserted, so every row height was inflated
   * by a share of it and the dots drifted off their rows.
   */
  private expandedRowId(detailsElem: HTMLElement | null): number | null {
    const sourceRow = detailsElem?.previousElementSibling;
    const id = sourceRow instanceof HTMLElement ? sourceRow.dataset.id : undefined;
    if (id === undefined) return null;
    const parsed = Number.parseInt(id, 10);
    return Number.isNaN(parsed) ? null : parsed;
  }
  private displayHash(hash: string) {
    return abbrevCommit(hash, this.config.shortHashLength);
  }
  private trimTrailingLineFeeds(message: string) {
    let end = message.length;
    while (end > 0 && message.codePointAt(end - 1) === 10) end -= 1;
    return message.slice(0, end);
  }
  private normalizeCommitMessage(message: string) {
    // Commit messages are user-controlled, so keep normalization regex-free and
    // avoid regex backtracking hotspots over unbounded text.
    return this.trimTrailingLineFeeds(message.replaceAll("\r\n", "\n"));
  }
  private isNoCommitsRepository() {
    // A repository genuinely has no commits only when nothing is loaded, HEAD
    // resolved to no commit, and no branch refs exist. Filters can empty the
    // commit list but never the HEAD hash or the branch list, so a
    // filtered-to-nothing view keeps the generic emptyGraph row; the one other
    // null-HEAD case (an unborn orphan branch in a repo with other branches)
    // is excluded by the branch list being non-empty.
    return this.commits.length === 0 && this.commitHead === null && this.gitBranches.length === 0;
  }
  private renderNoCommitsRow() {
    return (
      `<tr class="noCommitsRow"><td colspan="${this.visibleColumnCount()}"><div class="noCommitsView">${svgIcons.noCommits}` +
      `<div class="noCommitsHeading">${l10n.noCommits}</div>` +
      `<div class="noCommitsHint">${l10n.createFirstCommit}</div>` +
      `</div></td></tr>`
    );
  }
  private renderTable() {
    this.pendingTableRender = false;
    let html = this.renderTableHeader();
    const currentHash = this.getCurrentDisplayHash();
    const findMatchIndexes = new Set(this.findMatches);
    const activeFindCommitIndex = this.findMatches[this.activeFindMatchIndex] ?? -1;
    const mutedHeadNonAncestors = this.mutedCommitHashesNotInHeadAncestry();
    for (let i = 0; i < this.commits.length; i++) {
      html += this.renderCommitRow(
        i,
        currentHash,
        findMatchIndexes,
        activeFindCommitIndex,
        mutedHeadNonAncestors
      );
    }
    if (this.commits.length === 0) {
      // The uncommitted-changes row is part of the commit list, so whenever it
      // exists the loop above renders it and this empty-table branch is
      // skipped; the dedicated view never replaces a rendered row.
      html += this.isNoCommitsRepository()
        ? this.renderNoCommitsRow()
        : `<tr class="emptyGraphRow"><td colspan="${this.visibleColumnCount()}">${l10n.emptyGraph}</td></tr>`;
    }
    this.tableElem.innerHTML = `<table>${html}</table>`;
    this.renderStashSection();
    this.renderLoadMoreFooter();
    this.makeTableResizable();
    this.refBadgeLayout.refresh();
    this.restoreExpandedCommit();
    this.restoreUncommittedDetails();

    this.registerCommitContextMenuListener();
    this.registerUncommittedChangesContextMenuListener();
    this.registerStashGraphRowListeners();
    this.registerWorktreeChangesRowListeners();
    this.registerCommitActivationListeners();
    this.registerUncommittedActivationListeners();
    this.registerGitRefContextMenuListener();
    this.registerGitRefActivationListeners();
    this.registerWorktreeHeadContextMenuListener();
    this.registerColumnHeaderMenuListener();
  }
  private registerCommitContextMenuListener() {
    addListenerToClass("commit", "contextmenu", (e: Event) => {
      e.stopPropagation();
      const sourceElem = closestHTMLElement(e.target, ".commit");
      const hash = sourceElem?.dataset.hash;
      if (sourceElem === null || hash === undefined) return;
      this.prepareCommitContextSelection(hash);
      showContextMenu(e as MouseEvent, this.buildCommitContextMenu(hash, sourceElem), sourceElem);
    });
  }
  private registerUncommittedChangesContextMenuListener() {
    addListenerToClass("unsavedChanges", "contextmenu", (e: Event) => {
      e.stopPropagation();
      const sourceElem = closestHTMLElement(e.target, ".unsavedChanges");
      if (sourceElem === null) return;
      showContextMenu(
        e as MouseEvent,
        this.buildUncommittedChangesContextMenu(sourceElem),
        sourceElem
      );
    });
  }
  private isContextMenuActionVisible(
    group: keyof GGL.ContextMenuActionsVisibility,
    action: string
  ) {
    return (
      (this.config.contextMenuActionsVisibility[group] as Record<string, boolean>)[action] !== false
    );
  }
  private visibleContextMenuItem(
    group: keyof GGL.ContextMenuActionsVisibility,
    action: string,
    item: ContextMenuItem
  ): ContextMenuElement {
    // Hidden is `undefined`, which the menu leaves out; `null` is a divider,
    // and a hidden item written as one drew a divider in its place.
    return this.isContextMenuActionVisible(group, action) ? item : undefined;
  }
  private buildUncommittedChangesContextMenu(sourceElem: HTMLElement): ContextMenuElement[] {
    return [
      {
        // View option rather than a git action, so it sits with the other
        // checked view toggles and is not gated on action visibility.
        title: l10n.detailViewAsTree,
        checked: this.config.uncommittedFileViewMode === "tree",
        onClick: () => this.toggleUncommittedFileViewMode()
      },
      null,
      this.visibleContextMenuItem("uncommittedChanges", "stash", {
        title: l10n.stashUncommittedChanges + ELLIPSIS,
        onClick: () => this.showStashUncommittedChangesDialog(sourceElem)
      }),
      null,
      this.visibleContextMenuItem("uncommittedChanges", "reset", {
        title: l10n.resetUncommittedChanges + ELLIPSIS,
        onClick: () => this.showResetUncommittedChangesDialog(sourceElem)
      }),
      this.visibleContextMenuItem("uncommittedChanges", "clean", {
        title: l10n.cleanUntrackedFiles + ELLIPSIS,
        onClick: () => this.showCleanUntrackedFilesDialog(sourceElem)
      }),
      null,
      this.visibleContextMenuItem("uncommittedChanges", "openSourceControlView", {
        title: l10n.openSourceControl,
        onClick: () => {
          sendMessage({ command: "openSourceControl" });
        }
      })
    ];
  }
  private showStashUncommittedChangesDialog(sourceElem: HTMLElement) {
    showFormDialog(
      l10n.dialogStashChangesConfirm,
      [
        {
          type: "text",
          name: l10n.dialogStashChangesMessage,
          default: "",
          placeholder: l10n.dialogAddTagOptional
        },
        { type: "checkbox", name: l10n.dialogStashChangesIncludeUntracked, value: true }
      ],
      l10n.dialogStashChangesSubmit,
      (values) => {
        sendMessage({
          command: "pushStash",
          repo: this.currentRepo,
          message: values[0],
          includeUntracked: values[1] === "checked"
        });
        showActionRunningDialog(l10n.statusStashingChanges);
      },
      sourceElem
    );
  }
  private showResetUncommittedChangesDialog(sourceElem: HTMLElement) {
    showSelectDialog(
      l10n.dialogResetUncommittedConfirm,
      "mixed",
      [
        { name: l10n.dialogResetMixed, value: "mixed" },
        { name: l10n.dialogResetHard, value: "hard" }
      ],
      l10n.dialogResetUncommittedSubmit,
      (mode) => {
        sendMessage({
          command: "resetUncommittedChanges",
          repo: this.currentRepo,
          resetMode: mode as "mixed" | "hard"
        });
        showActionRunningDialog(l10n.statusResettingChanges);
      },
      sourceElem
    );
  }
  private showCleanUntrackedFilesDialog(sourceElem: HTMLElement) {
    showCheckboxDialog(
      l10n.dialogCleanUntrackedConfirm,
      l10n.dialogCleanUntrackedDirectories,
      false,
      l10n.dialogCleanUntrackedSubmit,
      (includeDirectories) => {
        sendMessage({
          command: "cleanUntrackedFiles",
          repo: this.currentRepo,
          includeDirectories
        });
        showActionRunningDialog(l10n.statusCleaningUntracked);
      },
      sourceElem
    );
  }
  /**
   * The language switcher behind a double right-click on the version.
   *
   * English regardless of the active language, by design: its whole purpose is
   * to be usable when the interface is in a language the reader cannot
   * navigate — translating it would put the escape hatch behind the same door
   * it exists to open.
   */
  private buildHiddenMenu(): ContextMenuElement[] {
    const languages: ContextMenuElement[] = viewState.languages.map((language) => ({
      title: language.label,
      checked: language.id === viewState.language,
      onClick: () => {
        sendMessage({ command: "setTemporaryLanguage", language: language.id });
      }
    }));
    return [
      ...languages,
      null,
      {
        // One full reload — repository info, branches, commits — served by
        // the Git CLI whatever the backend setting says, for when the engine's
        // answer is in doubt. The setting itself is left alone.
        title: HIDDEN_MENU_RELOAD_WITH_CLI,
        onClick: () => {
          this.forceCliOnce = true;
          this.refresh(true);
        }
      },
      {
        // Opens the extension's output channel — Git commands, engine calls
        // and routing per request — exactly as the startup screen's button.
        title: HIDDEN_MENU_SHOW_DIAGNOSTICS,
        onClick: () => sendMessage({ command: "showOutput" })
      },
      {
        title: HIDDEN_MENU_OPEN_LOG_FILE,
        onClick: () => sendMessage({ command: "openLogFile" })
      },
      {
        title: HIDDEN_MENU_COPY_RECENT_LOG,
        onClick: () => sendMessage({ command: "copyRecentLog" })
      }
    ];
  }
  private buildCommitContextMenu(hash: string, sourceElem: HTMLElement): ContextMenuElement[] {
    if (this.shouldShowSelectedCommitContextMenu(hash)) {
      return this.buildSelectedCommitContextMenu(hash, sourceElem);
    }

    const commitIndex = this.commitLookup[hash];
    const commit = typeof commitIndex === "number" ? this.commits[commitIndex] : null;
    const isHeadCommit = hash === this.commitHead;
    // Drop runs one interactive rebase with a `drop` line for this commit
    // (F2-10). Root commits stay excluded, because the rebase needs a parent
    // to start after, and merges stay excluded rather than being flattened
    // without the editor's notice.
    const canDropCommit = commit !== null && commit.parentHashes.length === 1;
    const menu = this.buildCommitCreateMenuItems(hash, sourceElem);
    const compareWithHeadItem = this.buildCompareWithHeadMenuItem(hash, sourceElem);
    if (compareWithHeadItem !== null) menu.push(compareWithHeadItem);
    const compareWithItem = this.buildCompareWithMenuItem(hash, sourceElem);
    if (compareWithItem !== null) menu.push(compareWithItem);
    const compareWithWorkingTreeItem = this.buildCompareWithWorkingTreeMenuItem(hash, sourceElem);
    if (compareWithWorkingTreeItem !== null) menu.push(compareWithWorkingTreeItem);
    menu.push(...this.buildCommitChangeMenuItems(hash, sourceElem));
    this.appendHeadCommitMenuItems(menu, hash, sourceElem, { isHeadCommit, canDropCommit });
    menu.push(...this.buildCommitIntegrationMenuItems(hash, sourceElem));
    this.appendCommitSubjectMenuItem(menu, commit);
    return menu;
  }
  private buildCommitCreateMenuItems(hash: string, sourceElem: HTMLElement): ContextMenuElement[] {
    return [
      this.visibleContextMenuItem("commit", "addTag", {
        title: l10n.addTag + ELLIPSIS,
        onClick: () => this.showAddTagDialog(hash, sourceElem)
      }),
      this.visibleContextMenuItem("commit", "createBranch", {
        title: l10n.createBranch + ELLIPSIS,
        onClick: () => this.showCreateBranchDialog(hash, sourceElem)
      }),
      this.visibleContextMenuItem("commit", "createWorktree", {
        title: l10n.createWorktree + ELLIPSIS,
        onClick: () =>
          this.showCreateWorktreeDialog(
            {
              label: this.displayHash(hash),
              startPoint: hash,
              folderName: this.displayHash(hash),
              branch: null,
              newBranchName: "",
              mode: "detach"
            },
            sourceElem
          )
      })
    ];
  }
  private buildCommitChangeMenuItems(hash: string, sourceElem: HTMLElement): ContextMenuElement[] {
    return [
      null,
      this.visibleContextMenuItem("commit", "checkout", {
        title: l10n.checkout + ELLIPSIS,
        onClick: () => this.showCheckoutCommitDialog(hash, sourceElem)
      }),
      this.visibleContextMenuItem("commit", "cherryPick", {
        title: l10n.cherryPick + ELLIPSIS,
        onClick: () =>
          this.showNoCommitParentDialog(
            hash,
            sourceElem,
            "cherrypickCommit",
            l10n.dialogCherryPickConfirm,
            l10n.dialogYesCherryPick,
            l10n.dialogCherryPickNoCommit
          )
      }),
      this.visibleContextMenuItem("commit", "revert", {
        title: l10n.revert + ELLIPSIS,
        onClick: () =>
          this.showNoCommitParentDialog(
            hash,
            sourceElem,
            "revertCommit",
            l10n.dialogRevertConfirm,
            l10n.dialogYesRevert,
            l10n.dialogRevertNoCommit
          )
      })
    ];
  }
  private appendHeadCommitMenuItems(
    menu: ContextMenuElement[],
    hash: string,
    sourceElem: HTMLElement,
    state: { isHeadCommit: boolean; canDropCommit: boolean }
  ) {
    const items: ContextMenuItem[] = [];
    if (state.isHeadCommit && this.isContextMenuActionVisible("commit", "undoLastCommit")) {
      items.push({
        title: l10n.undoLastCommit + ELLIPSIS,
        onClick: () => this.showUndoLastCommitDialog(sourceElem)
      });
    }
    if (state.isHeadCommit && this.isContextMenuActionVisible("commit", "editMessage")) {
      items.push({
        title: l10n.editMessage + ELLIPSIS,
        onClick: () => this.showEditHeadCommitMessageDialog(hash, sourceElem)
      });
    }
    if (state.canDropCommit && this.isContextMenuActionVisible("commit", "drop")) {
      items.push({
        title: l10n.dropCommit + ELLIPSIS,
        onClick: () => this.showDropCommitDialog(hash, sourceElem)
      });
    }
    if (items.length > 0) menu.push(null, ...items);
  }
  private buildCommitAutosquashMenuItems(
    hash: string,
    sourceElem: HTMLElement
  ): ContextMenuElement[] {
    if (!this.isHeadAncestor(hash)) return [];
    // One entry for the three kinds of commit `rebase --autosquash` folds in.
    // Which kind it is, and how it names this commit, are chosen in its dialog.
    return [
      this.visibleContextMenuItem("commit", "createAutosquash", {
        title: l10n.rebaseCreateAutosquash + ELLIPSIS,
        onClick: () => this.requestAutosquashDialog(hash, sourceElem)
      })
    ];
  }
  private buildCommitIntegrationMenuItems(
    hash: string,
    sourceElem: HTMLElement
  ): ContextMenuElement[] {
    return [
      null,
      this.visibleContextMenuItem("commit", "merge", {
        title: l10n.merge + ELLIPSIS,
        onClick: () => this.showMergeCommitDialog(hash, sourceElem)
      }),
      this.visibleContextMenuItem("commit", "rebase", {
        title: l10n.rebase + ELLIPSIS,
        onClick: () => this.showRebaseDialog(hash, this.displayHash(hash), "commit", sourceElem)
      }),
      ...this.buildCommitAutosquashMenuItems(hash, sourceElem),
      this.visibleContextMenuItem("commit", "reset", {
        title: l10n.reset + ELLIPSIS,
        onClick: () => this.showResetCommitDialog(hash, sourceElem)
      }),
      null,
      this.visibleContextMenuItem("commit", "copyHash", {
        title: l10n.copyCommitHash,
        onClick: () => {
          sendMessage({ command: "copyToClipboard", type: "Commit Hash", data: hash });
        }
      })
    ];
  }
  private appendCommitSubjectMenuItem(menu: ContextMenuElement[], commit: GitCommitNode | null) {
    if (commit === null || !this.isContextMenuActionVisible("commit", "copySubject")) return;
    menu.push({
      title: l10n.copyCommitSubject,
      onClick: () => {
        sendMessage({ command: "copyToClipboard", type: "Commit Subject", data: commit.message });
      }
    });
  }
  private buildSelectedCommitContextMenu(
    hash: string,
    sourceElem: HTMLElement
  ): ContextMenuElement[] {
    const menu: ContextMenuElement[] = [];
    // getSelectedCommits orders by graph row, newest first, regardless of
    // which row was selected first or which branch the commits belong to.
    const selectedCommits = this.getSelectedCommits();
    if (selectedCommits.length === 2 && !selectedCommits.includes("*")) {
      const [compareRef, baseRef] = selectedCommits;
      menu.push(
        this.visibleContextMenuItem("commit", "compareSelection", {
          title: l10n.compareSelection,
          onClick: () => this.loadCommitComparison(sourceElem, hash, baseRef, compareRef)
        })
      );
    }
    if (selectedCommits.length < 2) {
      return menu;
    }

    // Drop and squash run through the interactive todo (F2-10), so the
    // selection no longer has to end at HEAD: dropping works for any
    // HEAD-history selection, squashing for one unbroken chain in it. The
    // backend checks both again against the real range before Git runs.
    const headAncestors = this.loadedHeadAncestors();
    if (
      this.selectedCommitsAreLoadedChain(selectedCommits, headAncestors) &&
      this.isContextMenuActionVisible("commit", "squashSelection")
    ) {
      menu.push({
        title: l10n.squashSelection + ELLIPSIS,
        onClick: () => this.showSquashSelectedCommitsDialog(selectedCommits, sourceElem)
      });
    }
    if (
      this.selectedCommitsCanDrop(selectedCommits, headAncestors) &&
      this.isContextMenuActionVisible("commit", "dropSelection")
    ) {
      menu.push({
        title: l10n.dropSelection + ELLIPSIS,
        onClick: () => this.showDropSelectedCommitsDialog(selectedCommits, sourceElem)
      });
    }
    // Multi-merge takes every selected commit as a source (MM4); a target
    // must exist for it to fast-forward.
    const mergeable = mergeableSelection(
      selectedCommits.map((selected) => this.commits[this.commitLookup[selected]])
    );
    if (
      mergeable.length >= 2 &&
      this.isContextMenuActionVisible("commit", "multiMergeSelection") &&
      this.multiMergeTargets().length > 0
    ) {
      menu.push(null, {
        title: l10n.multiMergeSelection + ELLIPSIS,
        onClick: () => this.showMultiMergeCommitsDialog(mergeable, sourceElem)
      });
    }
    return menu;
  }
  private shouldShowSelectedCommitContextMenu(hash: string) {
    return this.selectedCommitHashes.size > 1 && this.selectedCommitHashes.has(hash);
  }
  private prepareCommitContextSelection(hash: string) {
    if (this.selectedCommitHashes.has(hash)) return;
    this.clearCommitSelection();
    // Keep the Shift-click range anchor without adding a persistent single-row
    // `.commitSelected` highlight; `showContextMenu` marks the active row with
    // `.contextMenuActive` while the menu is open.
    this.commitSelectionAnchorHash = hash;
  }
  private getSelectedCommits() {
    return [...this.selectedCommitHashes].sort(
      (a, b) =>
        (this.commitLookup[a] ?? Number.MAX_SAFE_INTEGER) -
        (this.commitLookup[b] ?? Number.MAX_SAFE_INTEGER)
    );
  }
  /**
   * Whether the selection is one unbroken first-parent chain in HEAD's
   * loaded history, wherever in that history it sits: the squash gate
   * since F2-10. Every link needs exactly one parent, because a merge in
   * the run cannot meld as a `fixup`; the backend refuses it too.
   */
  private selectedCommitsAreLoadedChain(
    selectedCommits: readonly string[],
    headAncestors: ReadonlySet<string>
  ) {
    if (selectedCommits.length < 2 || !headAncestors.has(selectedCommits[0])) return false;
    for (let i = 0; i < selectedCommits.length; i++) {
      const currentCommit = this.commits[this.commitLookup[selectedCommits[i]]];
      if (currentCommit?.parentHashes.length !== 1) return false;
      if (
        i < selectedCommits.length - 1 &&
        currentCommit.parentHashes[0] !== selectedCommits[i + 1]
      ) {
        return false;
      }
    }
    return true;
  }
  /**
   * Whether every selected commit can be dropped: loaded, in HEAD's
   * history, and — the single Drop menu's standing exclusion — with
   * exactly one parent, so roots and merges stay excluded (F2-10).
   */
  private selectedCommitsCanDrop(
    selectedCommits: readonly string[],
    headAncestors: ReadonlySet<string>
  ) {
    return selectedCommits.every((hash) => {
      if (!headAncestors.has(hash)) return false;
      return this.commits[this.commitLookup[hash]]?.parentHashes.length === 1;
    });
  }
  private setCommitSelected(hash: string, selected: boolean, row?: HTMLElement | null) {
    const rowElem = row ?? this.findCommitRow(hash);
    if (selected) {
      this.selectedCommitHashes.add(hash);
      rowElem?.classList.add("commitSelected");
      rowElem?.setAttribute("aria-selected", "true");
    } else {
      this.selectedCommitHashes.delete(hash);
      rowElem?.classList.remove("commitSelected");
      rowElem?.setAttribute("aria-selected", "false");
    }
  }
  private clearCommitSelection() {
    for (const hash of this.selectedCommitHashes) {
      this.setCommitSelected(hash, false);
    }
    this.selectedCommitHashes.clear();
  }
  private keepVisibleCommitSelection() {
    for (const hash of this.selectedCommitHashes) {
      if (typeof this.commitLookup[hash] !== "number") this.selectedCommitHashes.delete(hash);
    }
    if (
      this.commitSelectionAnchorHash !== null &&
      typeof this.commitLookup[this.commitSelectionAnchorHash] !== "number"
    ) {
      this.commitSelectionAnchorHash = null;
    }
  }
  private toggleCommitSelection(hash: string, sourceElem: HTMLElement) {
    this.setCommitSelected(hash, !this.selectedCommitHashes.has(hash), sourceElem);
    this.commitSelectionAnchorHash = hash;
  }
  private selectCommitRange(anchorHash: string, targetHash: string) {
    const anchorIndex = this.commitLookup[anchorHash];
    const targetIndex = this.commitLookup[targetHash];
    if (typeof anchorIndex !== "number" || typeof targetIndex !== "number") return;

    this.clearCommitSelection();
    const first = Math.min(anchorIndex, targetIndex);
    const last = Math.max(anchorIndex, targetIndex);
    for (let index = first; index <= last; index++) {
      const commit = this.commits[index];
      // Stash rows and other worktrees' change rows between the endpoints
      // stay out of the selection: they have their own menus and no compare
      // semantics, and a worktree row's "hash" names no commit at all.
      if (isCommitRow(commit)) {
        this.setCommitSelected(commit.hash, true);
      }
    }
  }
  private selectedCommitListHtml(selectedCommits: readonly string[]) {
    return selectedCommits
      .map((hash) => {
        const commit = this.commits[this.commitLookup[hash]];
        const message = commit === undefined ? "" : ` - ${escapeHtml(commit.message)}`;
        return `<b>${this.displayHash(hash)}</b>${message}`;
      })
      .join("<br>");
  }
  private showAddTagDialog(hash: string, sourceElem: HTMLElement) {
    if (!this.config.addTagAutoIncrementName) {
      this.pendingAddTagDialog = null;
      this.openAddTagDialog(hash, sourceElem, "");
      return;
    }

    // The suggested name depends on the commit's nearest reachable ancestor tag,
    // so the dialog opens when that answer arrives (see loadNearestTag).
    const requestId = this.createRequestId();
    this.pendingAddTagDialog = { requestId, repo: this.currentRepo, hash, sourceElem };
    sendMessage({
      command: "nearestTag",
      requestId,
      repo: this.currentRepo,
      commitHash: hash
    });
  }
  /**
   * Opens the Add Tag dialog with an incremented tag name derived from the
   * commit's nearest ancestor tag, skipping any tag name that already exists.
   */
  public loadNearestTag(msg: Extract<GGL.ResponseMessage, { command: "nearestTag" }>) {
    const pending = this.pendingAddTagDialog;
    if (
      pending?.requestId !== msg.requestId ||
      pending.repo !== msg.repo ||
      this.currentRepo !== msg.repo
    ) {
      return;
    }
    this.pendingAddTagDialog = null;
    const suggestedName =
      msg.tagName === null ? "" : incrementTagName(msg.tagName, new Set(this.gitTags));
    this.openAddTagDialog(pending.hash, pending.sourceElem, suggestedName);
  }
  private openAddTagDialog(hash: string, sourceElem: HTMLElement, defaultName: string) {
    // Push targets are an opt-in Workflow Shortcut (`dialog.addTag.showPushTargets`):
    // off, or in a repository without remotes, the dialog stays strictly local.
    const remoteNames = this.config.addTagShowPushTargets ? this.getRemoteNames() : [];
    const inputs: DialogInput[] = [
      {
        type: "text-ref" as const,
        name: l10n.dialogAddTagName,
        default: defaultName,
        select: defaultName !== ""
      },
      {
        type: "select" as const,
        name: l10n.dialogAddTagType,
        default: "annotated",
        options: [
          { name: l10n.dialogAddTagTypeAnnotated, value: "annotated" },
          { name: l10n.dialogAddTagTypeLightweight, value: "lightweight" }
        ]
      },
      {
        type: "text" as const,
        name: `${l10n.dialogAddTagMessage} (${l10n.dialogAddTagOptional})`,
        default: "",
        placeholder: null,
        dependsOn: { input: 1, value: "annotated" }
      },
      {
        type: "note" as const,
        text: l10n.dialogAddTagLightweightNote,
        dependsOn: { input: 1, value: "lightweight" }
      },
      // Every remote starts unchecked: pushing is an explicit choice per tag.
      ...(remoteNames.length > 0 ? this.remoteCheckboxInputs(remoteNames, null) : [])
    ];
    showFormDialog(
      l10n.dialogAddTagTitle.replace("{0}", `<b><i>${this.displayHash(hash)}</i></b>`),
      inputs,
      l10n.dialogAddTagSubmit,
      (values) => {
        // Each field is read by its input type, never by a hand-counted
        // position, so the heading and remote rows cannot shift what is read.
        const fieldValue = (type: DialogInput["type"]) =>
          values[inputs.findIndex((input) => input.type === type)];
        const pushToRemotes = this.checkedRemoteNames(remoteNames, inputs, values);
        const tag = {
          command: "addTag",
          repo: this.currentRepo,
          tagName: fieldValue("text-ref"),
          commitHash: hash,
          ...(pushToRemotes.length > 0 ? { pushToRemotes } : {})
        } as const;
        if (fieldValue("select") === "lightweight") sendMessage({ ...tag, lightweight: true });
        else sendMessage({ ...tag, lightweight: false, message: fieldValue("text") });
        // A push goes over the network, so it shows progress as Push Tag does;
        // a local-only tag keeps the dialog's usual behavior.
        if (pushToRemotes.length > 0) showActionRunningDialog(l10n.pushingTag);
      },
      sourceElem
    );
  }
  private createBranchDialogInputs(remoteNames: readonly string[]): DialogInput[] {
    const inputs: DialogInput[] = [
      { type: "text-ref", name: "", default: "" },
      {
        type: "checkbox",
        name: l10n.dialogCreateBranchCheckout,
        value: this.config.createBranchCheckout
      }
    ];
    if (remoteNames.length === 0) return inputs;
    return [
      ...inputs,
      ...this.remoteCheckboxInputs([...remoteNames], null),
      {
        type: "checkbox",
        name: l10n.dialogPushBranchSetUpstream,
        value: true
      }
    ];
  }
  private parseCreateBranchDialogValues(
    remoteNames: readonly string[],
    inputs: readonly DialogInput[],
    values: readonly string[]
  ) {
    const refIndex = inputs.findIndex((input) => input.type === "text-ref");
    const groupedCheckboxes = inputs.flatMap((input, index) =>
      input.type === "checkbox" && input.grouped === true ? [index] : []
    );
    const plainCheckboxes = inputs.flatMap((input, index) =>
      input.type === "checkbox" && input.grouped !== true ? [index] : []
    );
    const pushToRemotes = remoteNames.filter(
      (_, index) => values[groupedCheckboxes[index] ?? -1] === "checked"
    );
    const setUpstreamIndex = plainCheckboxes[1];
    return {
      branchName: values[refIndex] ?? "",
      checkout: values[plainCheckboxes[0] ?? -1] === "checked",
      pushToRemotes,
      setUpstream: setUpstreamIndex !== undefined && values[setUpstreamIndex] === "checked"
    };
  }
  private showCreateBranchDialog(hash: string, sourceElem: HTMLElement) {
    const remoteNames = this.config.createBranchShowPushTargets ? this.getRemoteNames() : [];
    const inputs = this.createBranchDialogInputs(remoteNames);
    showFormDialog(
      l10n.dialogCreateBranchTitle.replace("{0}", `<b><i>${this.displayHash(hash)}</i></b>`),
      inputs,
      l10n.dialogCreateBranchSubmit,
      (values) => {
        const { branchName, checkout, pushToRemotes, setUpstream } =
          this.parseCreateBranchDialogValues(remoteNames, inputs, values);
        const request: Extract<GGL.RequestMessage, { command: "createBranch" }> = {
          command: "createBranch",
          repo: this.currentRepo,
          branchName,
          commitHash: hash,
          checkout
        };
        if (pushToRemotes.length > 0) {
          request.pushToRemotes = pushToRemotes;
          request.setUpstream = setUpstream;
        }
        sendMessage(request);
        if (pushToRemotes.length > 0) showActionRunningDialog(l10n.statusCreatingBranch);
      },
      sourceElem
    );
  }
  private showCheckoutCommitDialog(hash: string, sourceElem: HTMLElement) {
    showConfirmationDialog(
      l10n.dialogCheckoutConfirm.replace("{0}", `<b><i>${this.displayHash(hash)}</i></b>`),
      () => {
        sendMessage({
          command: "checkoutCommit",
          repo: this.currentRepo,
          commitHash: hash
        });
      },
      sourceElem
    );
  }
  private showNoCommitParentDialog(
    hash: string,
    sourceElem: HTMLElement,
    command: "cherrypickCommit" | "revertCommit",
    titleTemplate: string,
    actionName: string,
    noCommitLabel: string
  ) {
    const title = titleTemplate.replace("{0}", `<b><i>${this.displayHash(hash)}</i></b>`);
    const parentHashes = this.commits[this.commitLookup[hash]].parentHashes;
    const noCommit = { type: "checkbox" as const, name: noCommitLabel, value: false };
    // Root commits (zero parents) take the same path as single-parent commits:
    // parentIndex 0 sends no `-m` mainline flag. Only merges need the parent list.
    if (parentHashes.length < 2) {
      showFormDialog(
        title,
        [noCommit],
        actionName,
        (values) => this.sendNoCommitParentAction(command, hash, 0, values[0] === "checked"),
        sourceElem
      );
      return;
    }

    showFormDialog(
      title,
      [
        {
          type: "select",
          name: "",
          options: this.buildParentCommitOptions(parentHashes),
          default: "1"
        },
        noCommit
      ],
      actionName,
      (values) =>
        this.sendNoCommitParentAction(
          command,
          hash,
          Number.parseInt(values[0], 10),
          values[1] === "checked"
        ),
      sourceElem
    );
  }
  private sendNoCommitParentAction(
    command: "cherrypickCommit" | "revertCommit",
    hash: string,
    parentIndex: number,
    noCommit: boolean
  ) {
    sendMessage({
      command,
      repo: this.currentRepo,
      commitHash: hash,
      parentIndex,
      noCommit
    });
  }
  private buildParentCommitOptions(parentHashes: string[]) {
    return parentHashes.map((parentHash, index) => ({
      name:
        this.displayHash(parentHash) +
        (typeof this.commitLookup[parentHash] === "number"
          ? `: ${this.commits[this.commitLookup[parentHash]].message}`
          : ""),
      value: (index + 1).toString()
    }));
  }
  private showMergeCommitDialog(hash: string, sourceElem: HTMLElement) {
    showFormDialog(
      l10n.dialogMergeConfirm
        .replace("{0}", `<b><i>${this.displayHash(hash)}</i></b>`)
        .replace("{1}", `<b>${l10n.labelCurrentBranch}</b>`),
      [
        {
          type: "checkbox",
          name: l10n.dialogMergeNoFastForward,
          value: this.config.mergeNoFastForward
        },
        { type: "checkbox", name: l10n.dialogMergeSquash, value: false },
        { type: "checkbox", name: l10n.dialogMergeNoCommit, value: false },
        { type: "checkbox", name: l10n.dialogBypassGitHooks, value: false }
      ],
      l10n.dialogYesMerge,
      (values) => {
        sendMessage({
          command: "mergeCommit",
          repo: this.currentRepo,
          commitHash: hash,
          createNewCommit: values[0] === "checked",
          squash: values[1] === "checked",
          noCommit: values[2] === "checked",
          noVerify: values[3] === "checked"
        });
        showActionRunningDialog(l10n.statusMergingCommit);
      },
      sourceElem
    );
  }
  private showRebaseDialog(
    target: string,
    targetLabel: string,
    targetType: "branch" | "commit",
    sourceElem: HTMLElement,
    interactiveBase: string | null = null
  ) {
    showFormDialog(
      l10n.dialogRebaseConfirm
        .replace("{0}", `<b>${l10n.labelCurrentBranch}</b>`)
        .replace("{1}", `<b><i>${escapeHtml(targetLabel)}</i></b>`),
      [
        { type: "checkbox", name: l10n.dialogRebaseInteractive, value: false },
        { type: "checkbox", name: l10n.dialogRebaseIgnoreDate, value: true }
      ],
      l10n.dialogRebaseSubmit,
      (values) => {
        if (values[0] === "checked") {
          this.requestInteractiveRebaseRange(interactiveBase ?? target, targetLabel, sourceElem);
          return;
        }
        sendMessage({
          command: "rebaseCurrentBranch",
          repo: this.currentRepo,
          target,
          targetType,
          ignoreDate: values[1] === "checked"
        });
        showActionRunningDialog(l10n.statusRebasing);
      },
      sourceElem
    );
    this.addRebaseDialogPrediction(target);
  }
  /**
   * Puts the conflict prediction line into the open Rebase dialog and asks
   * the host for it. The line only informs: the dialog's action never waits.
   */
  private addRebaseDialogPrediction(target: string) {
    const content = dialog.querySelector(".dialogContent");
    const interactive = document.getElementById("dialogInput0") as HTMLInputElement | null;
    if (content === null || interactive === null || this.currentRepo === "") return;
    const slot = document.createElement("div");
    slot.className = "rebaseDialogPrediction";
    content.appendChild(slot);
    const line = createRebasePredictionLine(slot, this.config.shortHashLength);
    line.show({ kind: "checking" });
    // The editor that opens shows its own line. Hidden rather than removed,
    // so that no button moves under the mouse.
    interactive.addEventListener("change", () => {
      line.closePopover();
      slot.style.visibility = interactive.checked ? "hidden" : "";
    });
    const requestId = this.createRequestId();
    this.pendingRebaseDialogPrediction = { requestId, repo: this.currentRepo, line };
    dialogDismissCallback = () => {
      line.destroy();
      if (this.pendingRebaseDialogPrediction?.requestId === requestId) {
        this.pendingRebaseDialogPrediction = null;
      }
    };
    sendMessage({
      command: "rebaseDialogPrediction",
      requestId,
      repo: this.currentRepo,
      target
    });
  }
  public loadRebaseDialogPrediction(
    msg: Extract<GGL.ResponseMessage, { command: "rebaseDialogPrediction" }>
  ) {
    const pending = this.pendingRebaseDialogPrediction;
    if (pending?.requestId !== msg.requestId || pending.repo !== msg.repo) {
      return;
    }
    this.pendingRebaseDialogPrediction = null;
    pending.line.show({ kind: "result", result: msg });
  }
  private requestInteractiveRebaseRange(
    base: string | null,
    baseLabel: string,
    sourceElem: HTMLElement | null
  ) {
    if (this.currentRepo === "") return;
    const requestId = this.createRequestId();
    this.pendingRebaseRange = {
      requestId,
      repo: this.currentRepo,
      base,
      baseLabel,
      sourceElem
    };
    sendMessage({
      command: "rebaseRange",
      requestId,
      repo: this.currentRepo,
      base
    });
    showActionRunningDialog(l10n.statusLoadingRebaseRange);
  }
  public loadRebaseRange(msg: Extract<GGL.ResponseMessage, { command: "rebaseRange" }>) {
    const pending = this.pendingRebaseRange;
    if (pending?.requestId !== msg.requestId || pending.repo !== msg.repo) {
      return;
    }
    this.pendingRebaseRange = null;
    if (msg.error !== null) {
      setStatusStrip("error", l10n.unableToLoadRebaseRange);
      showErrorDialog(
        l10n.unableToLoadRebaseRange,
        formatQueryError(msg.error),
        pending.sourceElem
      );
      return;
    }
    setStatusStrip("ready", l10n.statusReady);
    this.showRebaseEditorDialog(msg, pending.base, pending.baseLabel, pending.sourceElem);
  }
  public loadRebasePrediction(msg: Extract<GGL.ResponseMessage, { command: "rebasePrediction" }>) {
    const pending = this.pendingRebasePrediction;
    if (pending?.requestId !== msg.requestId || pending.repo !== msg.repo) {
      return;
    }
    this.pendingRebasePrediction = null;
    activeRebaseEditor?.applyPrediction(pending.seq, msg);
  }
  private requestAutosquashDialog(target: string, sourceElem: HTMLElement | null) {
    if (this.currentRepo === "") return;
    const requestId = this.createRequestId();
    this.pendingFixupDialog = { requestId, repo: this.currentRepo, target, sourceElem };
    sendMessage({
      command: "fixupDialogInfo",
      requestId,
      repo: this.currentRepo,
      target
    });
    showActionRunningDialog(l10n.statusLoadingFixupInfo);
  }
  public loadFixupDialogInfo(msg: Extract<GGL.ResponseMessage, { command: "fixupDialogInfo" }>) {
    const pending = this.pendingFixupDialog;
    if (pending?.requestId !== msg.requestId || pending.repo !== msg.repo) {
      return;
    }
    this.pendingFixupDialog = null;
    if (msg.error !== null) {
      setStatusStrip("error", l10n.unableToLoadFixupInfo);
      showErrorDialog(l10n.unableToLoadFixupInfo, formatQueryError(msg.error), pending.sourceElem);
      return;
    }
    setStatusStrip("ready", l10n.statusReady);
    this.showCreateFixupDialog(pending.target, msg, pending.sourceElem);
  }
  private fixupStagedCountNote(kind: FixupCommitKind, stagedCount: number): string {
    if (kind === "reword") {
      if (stagedCount === 0) return l10n.rebaseRewordEmptyNote;
      if (stagedCount === 1) return l10n.rebaseRewordStagedUntouchedOne;
      return l10n.rebaseRewordStagedUntouchedMany.replace("{0}", String(stagedCount));
    }
    if (stagedCount === 0) return l10n.rebaseFixupNoStagedChanges;
    if (stagedCount === 1) return l10n.rebaseFixupStagedCountOne;
    return l10n.rebaseFixupStagedCountMany.replace("{0}", String(stagedCount));
  }
  private fixupRunningLabel(kind: FixupCommitKind): string {
    if (kind === "squash") return l10n.statusCreatingSquashCommit;
    if (kind === "reword") return l10n.statusCreatingRewordCommit;
    return l10n.statusCreatingFixupCommit;
  }
  /** What a commit of this kind starts its subject with, for Git's autosquash to find. */
  private fixupMarker(kind: FixupCommitKind): string {
    if (kind === "squash") return "squash! ";
    if (kind === "reword") return "amend! ";
    return "fixup! ";
  }
  /**
   * The autosquash dialog's rows: two selects, two live notes and the two
   * message boxes, each box shown only for its own type. Its two selects lead
   * the form (`AUTOSQUASH_TYPE_AT`, `AUTOSQUASH_REFERENCE_AT`); the rows after
   * them are found by identity rather than counted.
   */
  private autosquashDialogInputs(info: AutosquashTargetInfo) {
    const typeInput: DialogInput = {
      type: "select",
      name: l10n.rebaseAutosquashType,
      default: "fixup",
      options: [
        { name: l10n.rebaseActionFixup, value: "fixup" },
        { name: l10n.rebaseActionSquash, value: "squash" },
        { name: l10n.rebaseActionReword, value: "reword" }
      ]
    };
    const referenceInput: DialogInput = {
      type: "select",
      name: l10n.rebaseAutosquashReference,
      // The hash is the default: it names the commit however its subject changes.
      default: "hash",
      options: [
        { name: l10n.rebaseAutosquashReferenceHash, value: "hash" },
        { name: l10n.rebaseAutosquashReferenceSubject, value: "subject" }
      ]
    };
    const stagedNote: DialogInput = {
      type: "note",
      live: (values) => {
        const kind = autosquashKindOf(values);
        return {
          text: this.fixupStagedCountNote(kind, info.stagedCount),
          // A fixup or squash with nothing staged would be an empty commit.
          blocking: kind !== "reword" && info.stagedCount === 0
        };
      }
    };
    const previewNote: DialogInput = {
      type: "note",
      live: (values) => {
        const marker = this.fixupMarker(autosquashKindOf(values));
        const named =
          autosquashReferenceOf(values) === "hash" ? "targetShortHash" : "targetSubject";
        return {
          text: l10n.rebaseFixupMessagePreview.replace("{0}", () => `${marker}${info[named]}`)
        };
      }
    };
    const squashMessage: DialogInput = {
      type: "textarea",
      name: l10n.rebaseFixupExtraMessage,
      default: "",
      placeholder: null,
      dependsOn: { input: AUTOSQUASH_TYPE_AT, value: "squash" }
    };
    const rewordMessage: DialogInput = {
      type: "textarea",
      name: l10n.rebaseRewordNewMessage,
      default: info.targetMessage,
      placeholder: null,
      required: true,
      dependsOn: { input: AUTOSQUASH_TYPE_AT, value: "reword" }
    };
    const inputs: DialogInput[] = [
      typeInput,
      referenceInput,
      stagedNote,
      previewNote,
      squashMessage,
      rewordMessage
    ];
    const messageInputs: Record<FixupCommitKind, DialogInput | null> = {
      fixup: null,
      squash: squashMessage,
      reword: rewordMessage
    };
    return { inputs, messageInputs };
  }
  private showCreateFixupDialog(
    target: string,
    info: AutosquashTargetInfo,
    sourceElem: HTMLElement | null
  ) {
    const { inputs, messageInputs } = this.autosquashDialogInputs(info);
    showFormDialog(
      l10n.rebaseAutosquashDialogTitle.replace(
        "{0}",
        () => `<b><i>${this.displayHash(target)}</i></b>`
      ),
      inputs,
      l10n.rebaseAutosquashSubmit,
      (values) => {
        const kind = autosquashKindOf(values);
        const messageInput = messageInputs[kind];
        const rawMessage =
          messageInput === null ? "" : (values[inputs.indexOf(messageInput)] ?? "");
        const message = this.normalizeCommitMessage(rawMessage);
        if (kind === "reword" && message.trim() === "") {
          showErrorDialog(l10n.rebaseRewordEmptyMessage, null, sourceElem);
          return;
        }
        sendMessage({
          command: "commitFixup",
          repo: this.currentRepo,
          target,
          kind,
          reference: autosquashReferenceOf(values),
          ...(message.trim() === "" ? {} : { message })
        });
        showActionRunningDialog(this.fixupRunningLabel(kind));
      },
      sourceElem
    );
  }
  /**
   * Shows a rebase that an agent proposed (AT18), in the editor the person
   * knows. It never takes the place of a dialog or menu that is open.
   */
  public showRebaseProposal(proposal: GGL.ProposedRebase) {
    const { id, repo } = proposal;
    const isBusy = [dialog, contextMenu].some((elem) => elem.classList.contains("active"));
    if (isBusy) {
      sendMessage({ command: "rebaseProposalState", id, state: "busy" });
      return;
    }
    const initialState = createProposalState(proposal, proposalBaseLabel(proposal));
    this.openRebaseEditor(initialState, null, repo, id);
    shownProposalId = id;
    sendMessage({ command: "rebaseProposalState", id, state: "shown" });
  }
  /** Ends a proposal that the extension took back, and says why if it gives a reason. */
  public closeRebaseProposal(id: string, reason: string) {
    if (shownProposalId !== id) return;
    shownProposalId = null;
    hideDialog();
    if (reason === "") return;
    showDialog(dialogTitleHtml(escapeHtml(reason)), null, l10n.dialogDismiss, null, null);
  }
  /**
   * Shows a commit that an agent proposed (AT19). It never takes the place
   * of a dialog or menu that is open, and Commit is off for the first
   * second, for a click or key that was meant for something else.
   */
  public showCommitProposal(proposal: GGL.ProposedCommit) {
    const { id, repo } = proposal;
    const isBusy = [dialog, contextMenu].some((elem) => elem.classList.contains("active"));
    if (isBusy) {
      sendMessage({ command: "commitProposalState", id, state: "busy" });
      return;
    }
    showDialog(
      dialogTitleHtml(escapeHtml(l10n.commitProposalTitle)) + commitProposalHtml(proposal),
      l10n.commitProposalCommit,
      l10n.dialogCancel,
      () => {
        const box = document.getElementById(COMMIT_MESSAGE_ID) as HTMLTextAreaElement | null;
        const message = box?.value ?? proposal.message;
        const edited = messageEdited(proposal.message, message);
        // Committed, not closed: nothing to report but the commit itself.
        shownCommitProposalId = null;
        dialogDismissCallback = null;
        clearCommitProposalTimer();
        this.clearCommitSelection();
        sendMessage({
          command: "commitProposal",
          repo,
          proposal: { id, edited },
          message
        });
        showActionRunningDialog(l10n.statusCommittingProposal);
      },
      null
    );
    dialog.classList.add("commitProposalDialog");
    shownCommitProposalId = id;
    dialogDismissCallback = () => {
      if (shownCommitProposalId !== id) return;
      shownCommitProposalId = null;
      clearCommitProposalTimer();
      sendMessage({ command: "commitProposalState", id, state: "closed" });
    };
    const action = document.getElementById("dialogAction");
    action?.classList.add("commitProposalArmedOff");
    commitProposalTimer = setTimeout(() => {
      commitProposalTimer = null;
      action?.classList.remove("commitProposalArmedOff");
    }, 1000);
    document.getElementById(COMMIT_NOTICE_ID)?.focus();
    sendMessage({ command: "commitProposalState", id, state: "shown" });
  }
  /** Ends a commit proposal that the extension took back, as for a rebase. */
  public closeCommitProposal(id: string, reason: string) {
    if (shownCommitProposalId !== id) return;
    shownCommitProposalId = null;
    dialogDismissCallback = null;
    clearCommitProposalTimer();
    hideDialog();
    if (reason === "") return;
    showDialog(dialogTitleHtml(escapeHtml(reason)), null, l10n.dialogDismiss, null, null);
  }
  private showRebaseEditorDialog(
    range: GitRebaseRangeResult,
    base: string | null,
    baseLabel: string,
    sourceElem: HTMLElement | null
  ) {
    const otherWorktree = findOtherWorktreeForBranch(this.gitWorktrees, range.branch);
    const initialState = createRebaseEditorState(range, {
      base,
      baseLabel,
      otherWorktreePath: otherWorktree?.path ?? null
    });
    this.openRebaseEditor(initialState, sourceElem, this.currentRepo);
  }
  private openRebaseEditor(
    initialState: RebaseEditorState,
    sourceElem: HTMLElement | null,
    repo: string,
    proposalId?: string
  ) {
    destroyActiveRebaseEditor();
    this.pendingRebasePrediction = null;
    const { branch } = initialState;
    const { shortHashLength } = this.config;
    dialogMenuSource = sourceElem;
    if (dialogMenuSource !== null) dialogMenuSource.classList.add("dialogActive");
    activeRebaseEditor = openRebaseEditorDialog(
      dialog,
      dialogBacking,
      initialState,
      {
        shortHashLength:
          proposalId === undefined
            ? shortHashLength
            : distinctHashLength(initialState.initialHashes, shortHashLength)
      },
      {
        onStart: (payload, edited) => {
          // Started, not closed: nothing to report but the start itself.
          shownProposalId = null;
          destroyActiveRebaseEditor();
          this.pendingRebasePrediction = null;
          this.clearCommitSelection();
          sendMessage({
            command: "interactiveRebase",
            repo,
            base: payload.base,
            entries: payload.entries,
            rangeHashes: payload.rangeHashes,
            ...(payload.autostash === undefined ? {} : { autostash: payload.autostash }),
            ...(proposalId === undefined ? {} : { proposal: { id: proposalId, edited } })
          });
          showActionRunningDialog(l10n.statusStartingInteractiveRebase);
        },
        onCancel: () => {
          this.pendingRebasePrediction = null;
          hideDialog();
        },
        onOpenWorktree: (worktreePath) => {
          destroyActiveRebaseEditor();
          this.pendingRebasePrediction = null;
          hideDialog();
          if (branch !== null && this.otherWorktreePath(branch) !== null) {
            this.openWorktreeAction(branch);
            return;
          }
          sendMessage({
            command: "openWorktree",
            repo: this.currentRepo,
            path: worktreePath,
            newWindow: true
          });
        },
        onPredict: (request) => {
          if (repo === "") return;
          const requestId = this.createRequestId();
          this.pendingRebasePrediction = { requestId, seq: request.seq, repo };
          sendMessage({
            command: "rebasePrediction",
            requestId,
            repo,
            base: request.base,
            entries: request.entries,
            ...(proposalId === undefined ? {} : { proposalId })
          });
        }
      }
    );
  }
  private showDropCommitDialog(hash: string, sourceElem: HTMLElement) {
    showConfirmationDialog(
      l10n.dialogDropCommitConfirm.replace("{0}", `<b><i>${this.displayHash(hash)}</i></b>`),
      () => {
        sendMessage({
          command: "dropCommit",
          repo: this.currentRepo,
          commitHash: hash
        });
        showActionRunningDialog(l10n.statusDroppingCommit);
      },
      sourceElem
    );
  }
  private showSquashSelectedCommitsDialog(
    selectedCommits: readonly string[],
    sourceElem: HTMLElement
  ) {
    const newestCommit = this.commits[this.commitLookup[selectedCommits[0]]];
    showFormDialog(
      l10n.dialogSquashSelectionConfirm
        .replace("{0}", String(selectedCommits.length))
        .replace("{1}", this.selectedCommitListHtml(selectedCommits)),
      // No "bypass hooks" checkbox: the squash runs as a real rebase
      // (F2-10), which runs hooks like the editor's runs do (F2-05's rule).
      [
        {
          type: "textarea",
          name: l10n.dialogSquashSelectionMessage,
          default: newestCommit?.message ?? "",
          placeholder: null
        }
      ],
      l10n.dialogSquashSelectionSubmit,
      (values) => {
        const message = this.normalizeCommitMessage(values[0]);
        if (message.trim() === "") {
          showErrorDialog(l10n.dialogSquashSelectionEmpty, null, sourceElem);
          return;
        }
        sendMessage({
          command: "squashCommitSelection",
          repo: this.currentRepo,
          commitHashes: [...selectedCommits],
          message
        });
        this.clearCommitSelection();
        showActionRunningDialog(l10n.statusSquashingSelection);
      },
      sourceElem
    );
  }
  private showDropSelectedCommitsDialog(
    selectedCommits: readonly string[],
    sourceElem: HTMLElement
  ) {
    showConfirmationDialog(
      l10n.dialogDropSelectionConfirm
        .replace("{0}", String(selectedCommits.length))
        .replace("{1}", this.selectedCommitListHtml(selectedCommits)),
      () => {
        sendMessage({
          command: "dropCommitSelection",
          repo: this.currentRepo,
          commitHashes: [...selectedCommits]
        });
        this.clearCommitSelection();
        showActionRunningDialog(l10n.statusDroppingSelection);
      },
      sourceElem
    );
  }
  private showUndoLastCommitDialog(sourceElem: HTMLElement) {
    showConfirmationDialog(
      l10n.dialogUndoLastCommitConfirm,
      () => {
        sendMessage({
          command: "undoLastCommit",
          repo: this.currentRepo
        });
        showActionRunningDialog(l10n.statusUndoingLastCommit);
      },
      sourceElem
    );
  }
  private showEditHeadCommitMessageDialog(hash: string, sourceElem: HTMLElement) {
    const commit = this.commits[this.commitLookup[hash]];
    showFormDialog(
      l10n.dialogEditMessageTitle.replace("{0}", `<b><i>${this.displayHash(hash)}</i></b>`),
      [
        {
          type: "textarea",
          name: l10n.dialogEditMessageMessage,
          default: commit?.message ?? "",
          placeholder: null
        }
      ],
      l10n.dialogEditMessageSubmit,
      (values) => {
        const message = this.normalizeCommitMessage(values[0]);
        if (message.trim() === "") {
          showErrorDialog(l10n.dialogEditMessageEmpty, null, sourceElem);
          return;
        }
        if (commit !== undefined && message === this.normalizeCommitMessage(commit.message)) return;

        sendMessage({
          command: "editHeadCommitMessage",
          repo: this.currentRepo,
          commitHash: hash,
          message
        });
        showActionRunningDialog(l10n.statusEditingMessage);
      },
      sourceElem
    );
  }
  private showResetCommitDialog(hash: string, sourceElem: HTMLElement) {
    showSelectDialog(
      l10n.dialogResetConfirm
        .replace("{0}", `<b>${l10n.labelCurrentBranch}</b>`)
        .replace("{1}", `<b><i>${this.displayHash(hash)}</i></b>`),
      "mixed",
      [
        { name: l10n.dialogResetSoft, value: "soft" },
        { name: l10n.dialogResetMixed, value: "mixed" },
        { name: l10n.dialogResetKeep, value: "keep" },
        { name: l10n.dialogResetHard, value: "hard" }
      ],
      l10n.dialogYesReset,
      (mode) => {
        sendMessage({
          command: "resetToCommit",
          repo: this.currentRepo,
          commitHash: hash,
          resetMode: mode as GitResetMode
        });
      },
      sourceElem
    );
  }
  private registerCommitActivationListeners() {
    addListenerToClass("commit", "click", (e: Event) => {
      const mouseEvent = e as MouseEvent;
      const sourceElem = closestHTMLElement(e.target, ".commit");
      const hash = sourceElem?.dataset.hash;
      if (sourceElem === null || hash === undefined) return;
      if (mouseEvent.shiftKey && this.commitSelectionAnchorHash !== null) {
        mouseEvent.preventDefault();
        this.selectCommitRange(this.commitSelectionAnchorHash, hash);
        return;
      }
      if (mouseEvent.ctrlKey || mouseEvent.metaKey) {
        mouseEvent.preventDefault();
        this.toggleCommitSelection(hash, sourceElem);
        return;
      }
      this.clearCommitSelection();
      this.commitSelectionAnchorHash = hash;
      this.toggleCommitDetails(sourceElem, hash);
    });
    addListenerToClass("commit", "keydown", (e: Event) => {
      const keyboardEvent = e as KeyboardEvent;
      if (keyboardEvent.key !== "Enter" && keyboardEvent.key !== " ") return;
      const sourceElem = closestHTMLElement(e.target, ".commit");
      const hash = sourceElem?.dataset.hash;
      if (sourceElem === null || hash === undefined) return;
      keyboardEvent.preventDefault();
      this.toggleCommitDetails(sourceElem, hash);
    });
  }
  private registerGitRefContextMenuListener(root: Document | Element = document) {
    addListenerToClass(
      "gitRef",
      "contextmenu",
      (e: Event) => {
        e.stopPropagation();
        const sourceElem = closestHTMLElement(e.target, ".gitRef");
        const rawRefName = sourceElem?.dataset.name;
        if (sourceElem === null || rawRefName === undefined) return;

        const refName = unescapeHtml(rawRefName);
        showContextMenu(
          e as MouseEvent,
          this.buildGitRefContextMenu(sourceElem, refName),
          sourceElem,
          this.branchWorktreeMenuHeader(sourceElem, refName)
        );
      },
      root
    );
  }
  private registerWorktreeHeadContextMenuListener(root: Document | Element = document) {
    addListenerToClass(
      "worktreeHeadRef",
      "contextmenu",
      (e: Event) => {
        e.preventDefault();
        e.stopPropagation();
        const sourceElem = closestHTMLElement(e.target, ".worktreeHeadRef");
        const worktreePath = sourceElem?.dataset.worktreePath;
        if (sourceElem === null || worktreePath === undefined) return;
        const worktree = this.worktreeAtPath(worktreePath);
        if (worktree === null) return;
        showContextMenu(e as MouseEvent, this.buildWorktreeHeadContextMenu(worktree), sourceElem, {
          title: l10n.worktreeHead.replace("{0}", () => worktreeFolderName(worktree.path))
        });
      },
      root
    );
  }
  private buildGitRefContextMenu(sourceElem: HTMLElement, refName: string) {
    if (sourceElem.classList.contains("stash")) {
      const row = closestHTMLElement(sourceElem, ".stashGraphRow");
      const hash = row?.dataset.hash;
      return hash === undefined ? [] : this.buildStashContextMenu(refName, hash, sourceElem);
    }
    if (sourceElem.classList.contains("other")) {
      return this.buildOtherRefContextMenu(sourceElem, refName);
    }
    const isTag = sourceElem.classList.contains("tag");
    const menu = isTag
      ? this.buildTagContextMenu(refName)
      : this.buildBranchContextMenu(sourceElem, refName);
    const refCommitHash = this.getCommitHashForElement(sourceElem);
    const compareWithHeadItem =
      refCommitHash === null
        ? null
        : this.buildCompareWithHeadMenuItem(refCommitHash, sourceElem, refName);
    if (compareWithHeadItem !== null) menu.push(compareWithHeadItem);
    const compareWithItem =
      refCommitHash === null
        ? null
        : this.buildCompareWithMenuItem(refCommitHash, sourceElem, refName);
    if (compareWithItem !== null) menu.push(compareWithItem);
    const copyType = isTag ? "Tag Name" : "Branch Name";
    const copyTitle = isTag ? l10n.copyTagName : l10n.copyBranchName;
    const copyGroup = this.contextMenuCopyGroupForRef(sourceElem, isTag);
    if (this.isContextMenuActionVisible(copyGroup, "copyName")) {
      menu.push(null, {
        title: copyTitle,
        onClick: () => {
          sendMessage({ command: "copyToClipboard", type: copyType, data: refName });
        }
      });
    }
    return menu;
  }
  /**
   * A ref outside heads, tags and the configured remotes is no branch and no
   * tag, whatever its name: it cannot be checked out, pushed or merged from
   * here. What stays is recovering its commit onto a branch, comparing it,
   * copying its full name, and deleting it, in this repository only.
   */
  private buildOtherRefContextMenu(sourceElem: HTMLElement, refName: string) {
    const menu: ContextMenuElement[] = [];
    const refCommitHash = this.getCommitHashForElement(sourceElem);
    if (refCommitHash !== null) {
      menu.push(
        this.visibleContextMenuItem("otherRef", "createBranch", {
          title: l10n.createBranch + ELLIPSIS,
          onClick: () => this.showCreateBranchDialog(refCommitHash, sourceElem)
        })
      );
    }
    menu.push(
      this.visibleContextMenuItem("otherRef", "delete", {
        title: l10n.deleteRef + ELLIPSIS,
        onClick: () => this.showDeleteOtherRefDialog(refName)
      })
    );
    if (refCommitHash !== null) {
      const compareWithHeadItem = this.buildCompareWithHeadMenuItem(
        refCommitHash,
        sourceElem,
        refName
      );
      if (compareWithHeadItem !== null) menu.push(compareWithHeadItem);
      const compareWithItem = this.buildCompareWithMenuItem(refCommitHash, sourceElem, refName);
      if (compareWithItem !== null) menu.push(compareWithItem);
    }
    if (this.isContextMenuActionVisible("otherRef", "copyName")) {
      menu.push(null, {
        title: l10n.copyRefName,
        onClick: () => {
          sendMessage({ command: "copyToClipboard", type: "Ref Name", data: `refs/${refName}` });
        }
      });
    }
    return menu;
  }
  private buildCompareWithHeadMenuItem(
    hash: string,
    sourceElem: HTMLElement,
    refName?: string
  ): ContextMenuElement {
    if (!this.canCompareWithHead(hash)) return null;
    const group = this.contextMenuGroupForRef(sourceElem);
    if (!this.isContextMenuActionVisible(group, "compareWithHead")) return null;
    return {
      title: l10n.compareWithHead,
      onClick: () => this.loadCommitComparisonWithHead(sourceElem, hash, refName)
    };
  }
  private canCompareWithHead(hash: string) {
    return this.commitHead !== null && hash !== "*" && hash !== this.commitHead;
  }
  private buildCompareWithWorkingTreeMenuItem(
    hash: string,
    sourceElem: HTMLElement
  ): ContextMenuElement {
    if (hash === "*") return null;
    if (!this.isContextMenuActionVisible("commit", "compareWithWorkingTree")) return null;
    return {
      title: l10n.compareWithWorkingTree,
      onClick: () => this.loadCommitComparisonWithWorkingTree(sourceElem, hash)
    };
  }
  private buildCompareWithMenuItem(
    hash: string,
    sourceElem: HTMLElement,
    refName?: string
  ): ContextMenuElement {
    if (hash === "*") return null;
    const group = this.contextMenuGroupForRef(sourceElem);
    if (!this.isContextMenuActionVisible(group, "compareWith")) return null;
    return {
      title: l10n.compareWith + ELLIPSIS,
      onClick: () => this.showCompareWithDialog(hash, sourceElem, refName)
    };
  }
  private showCompareWithDialog(hash: string, sourceElem: HTMLElement, baseLabel?: string) {
    const base = escapeHtml(baseLabel ?? this.displayHash(hash));
    showFormDialog(
      l10n.dialogCompareWithTitle.replace("{0}", `<b><i>${base}</i></b>`),
      [
        {
          type: "text",
          name: "",
          default: "",
          placeholder: l10n.dialogCompareWithPlaceholder,
          required: true
        }
      ],
      l10n.compareWith,
      (values) => this.requestCompareWithResolution(hash, sourceElem, values[0], baseLabel),
      sourceElem
    );
    this.attachCompareWithSuggestions();
  }
  // No DialogInput type offers suggestions, so the dialog's plain text input
  // gains a native <datalist> once it is in the DOM: HEAD first, then the
  // loaded local branches, remote branches and tags. Free text (a SHA or an
  // expression like HEAD~2) stays typeable beside the suggestions.
  private attachCompareWithSuggestions() {
    const input = document.getElementById("dialogInput0") as HTMLInputElement | null;
    if (input === null) return;
    const list = document.createElement("datalist");
    list.id = "compareWithSuggestions";
    for (const suggestion of this.compareWithSuggestions()) {
      const option = document.createElement("option");
      option.value = suggestion;
      list.append(option);
    }
    input.setAttribute("list", list.id);
    input.after(list);
    input.focus();
  }
  private compareWithSuggestions(): string[] {
    const localBranches = this.gitBranches.filter((branch) => !branch.startsWith("remotes/"));
    const remoteBranches = this.gitBranches
      .filter((branch) => branch.startsWith("remotes/"))
      .map((branch) => branch.substring(8));
    return [...new Set(["HEAD", ...localBranches, ...remoteBranches, ...this.gitTags])];
  }
  private requestCompareWithResolution(
    hash: string,
    sourceElem: HTMLElement,
    enteredRef: string,
    baseLabel?: string
  ) {
    const ref = enteredRef.trim();
    if (ref === "") return;
    const requestId = this.createRequestId();
    this.pendingCompareWith = { requestId, sourceElem, hash, ref, baseLabel };
    sendMessage({ command: "resolveRef", repo: this.currentRepo, ref, requestId });
  }
  public loadResolvedComparison(
    requestId: number,
    resolvedHash: string | null,
    errorReason: string | null
  ) {
    const pending = this.pendingCompareWith;
    if (pending?.requestId !== requestId) return;
    this.pendingCompareWith = null;
    if (resolvedHash === null) {
      showErrorDialog(l10n.unableToResolveRef, errorReason, null);
      return;
    }
    // The graph may have re-rendered while Git resolved the ref; prefer the
    // live row for the clicked commit over the element captured at submit.
    const sourceElem =
      document.querySelector<HTMLElement>(`tr.commit[data-hash="${pending.hash}"]`) ??
      pending.sourceElem;
    this.loadCommitComparison(sourceElem, pending.hash, pending.hash, resolvedHash, {
      baseLabel: pending.baseLabel,
      compareLabel: compareWithLabel(pending.ref, resolvedHash)
    });
  }
  private contextMenuCopyGroupForRef(
    sourceElem: HTMLElement,
    isTag: boolean
  ): keyof GGL.ContextMenuActionsVisibility {
    if (isTag) return "tag";
    if (sourceElem.classList.contains("other")) return "otherRef";
    if (sourceElem.classList.contains("remote")) return "remoteBranch";
    return "branch";
  }
  private contextMenuGroupForRef(sourceElem: HTMLElement): keyof GGL.ContextMenuActionsVisibility {
    if (sourceElem.classList.contains("other")) return "otherRef";
    if (sourceElem.classList.contains("tag")) return "tag";
    if (sourceElem.classList.contains("remote")) return "remoteBranch";
    if (sourceElem.classList.contains("head")) return "branch";
    return "commit";
  }
  private getCommitHashForElement(sourceElem: HTMLElement): string | null {
    return this.getCommitRowForElement(sourceElem)?.dataset.hash ?? null;
  }
  private toggleRefBadgePopover(marker: HTMLElement, badges: readonly HTMLElement[]) {
    hideDialogAndContextMenu();
    const row = this.getCommitRowForElement(marker);
    if (row === null) return;
    this.refBadgePopover.toggle(marker, {
      badges,
      commitHash: row.dataset.hash ?? "",
      color: row.dataset.color ?? ""
    });
  }
  private getCommitRowForElement(sourceElem: HTMLElement): HTMLTableRowElement | null {
    // A badge in the "+N" list is outside the table, but belongs to its commit's row.
    const listedCommit = refBadgePopoverCommit(sourceElem);
    const row =
      listedCommit === null
        ? closestHTMLElement(sourceElem, "tr.commit")
        : this.findCommitRow(listedCommit);
    return row as HTMLTableRowElement | null;
  }
  private buildTagContextMenu(refName: string): ContextMenuElement[] {
    return [
      this.isContextMenuActionVisible("tag", "viewDetails")
        ? {
            title: l10n.viewTagDetails + ELLIPSIS,
            onClick: () => this.loadTagDetails(refName)
          }
        : undefined,
      this.isContextMenuActionVisible("tag", "delete")
        ? {
            title: l10n.deleteTag + ELLIPSIS,
            onClick: () => this.showDeleteTagDialog(refName)
          }
        : undefined,
      this.isContextMenuActionVisible("tag", "push")
        ? {
            title: l10n.pushTag + ELLIPSIS,
            onClick: () => this.showPushTagDialog(refName)
          }
        : undefined,
      this.isContextMenuActionVisible("tag", "fetchTags")
        ? {
            title: l10n.fetchTags + ELLIPSIS,
            onClick: () => this.showFetchTagsDialog()
          }
        : undefined,
      this.isContextMenuActionVisible("tag", "createArchive")
        ? {
            title: l10n.createArchive,
            onClick: () => this.createArchiveAction(refName)
          }
        : undefined,
      this.isContextMenuActionVisible("tag", "createWorktree")
        ? {
            title: l10n.createWorktree + ELLIPSIS,
            onClick: () =>
              this.showCreateWorktreeDialog(
                {
                  label: refName,
                  startPoint: refName,
                  folderName: refName,
                  branch: null,
                  newBranchName: "",
                  mode: "detach"
                },
                null
              )
          }
        : undefined
    ];
  }
  private loadTagDetails(refName: string) {
    sendMessage({ command: "tagDetails", repo: this.currentRepo, tagName: refName });
    showActionRunningDialog(l10n.statusLoadingTagDetails);
  }
  private buildBranchContextMenu(sourceElem: HTMLElement, refName: string): ContextMenuElement[] {
    if (sourceElem.classList.contains("remote")) {
      return this.buildRemoteBranchContextMenu(sourceElem, refName);
    }

    if (!sourceElem.classList.contains("head")) {
      return this.buildDetachedBranchContextMenu(sourceElem, refName);
    }

    // A branch another worktree has checked out opens with that worktree's own
    // actions, grouped under the header that says so; the branch's follow.
    const worktreeItems = this.branchWorktreeItems(refName);
    const menu: ContextMenuElement[] = worktreeItems.length > 0 ? [...worktreeItems, null] : [];
    this.appendBranchCheckoutItem(menu, sourceElem, refName);
    menu.push(
      this.visibleContextMenuItem("branch", "createWorktree", {
        title: l10n.createWorktree + ELLIPSIS,
        onClick: () =>
          this.showCreateWorktreeDialog(
            {
              label: refName,
              startPoint: refName,
              folderName: refName,
              // The current branch is checked out here, so only a new branch
              // or a detached HEAD can start from it in another worktree.
              branch: this.gitBranchHead === refName ? null : refName,
              newBranchName: "",
              mode: this.gitBranchHead === refName ? "new" : "branch"
            },
            sourceElem
          )
      }),
      ...this.buildBranchMetadataItems(refName, sourceElem)
    );
    this.appendBranchRemoteItems(menu, refName);
    this.appendBranchMutationItems(menu, sourceElem, refName);
    this.appendBranchMultiMergeItem(menu, refName);
    menu.push(
      this.visibleContextMenuItem("branch", "pruneMerged", {
        title: l10n.pruneMergedBranches + ELLIPSIS,
        onClick: () => this.requestMergedBranches(refName)
      })
    );
    // Prune Stale Worktrees is repository-wide, so any branch offers it; the
    // worktree group above already carries it when it is shown. It is a group
    // of its own: without the closing divider it headed the archive and
    // compare items, which have nothing to do with worktrees.
    const maintenance = worktreeItems.length > 0 ? [] : this.worktreeMaintenanceItems(refName);
    if (maintenance.length > 0) menu.push(null, ...maintenance, null);
    this.appendBranchArchiveItem(menu, refName);
    this.appendBranchPullRequestItem(menu, refName, sourceElem);
    return menu;
  }
  private buildDetachedBranchContextMenu(
    sourceElem: HTMLElement,
    refName: string
  ): ContextMenuElement[] {
    return [
      this.visibleContextMenuItem("branch", "checkout", {
        title: l10n.checkoutBranch + ELLIPSIS,
        onClick: () => this.checkoutBranchAction(sourceElem, refName)
      })
    ];
  }
  private appendBranchCheckoutItem(
    menu: ContextMenuElement[],
    sourceElem: HTMLElement,
    refName: string
  ) {
    if (this.gitBranchHead === refName) return;
    if (!this.isContextMenuActionVisible("branch", "checkout")) return;
    // Git refuses to switch to a branch another worktree has checked out; the
    // worktree group (`branchWorktreeItems`) offers Open Worktree instead.
    if (this.otherWorktreePath(refName) !== null) return;

    menu.push({
      title: l10n.checkoutBranch,
      onClick: () => this.checkoutBranchAction(sourceElem, refName)
    });
  }
  /**
   * The actions of the worktree that has this branch checked out, one group at
   * the top of the menu: open it; lock, unlock or move it, or remove or repair
   * it when its folder is gone; and prune stale entries. Empty when no other
   * worktree has the branch.
   */
  private branchWorktreeItems(refName: string): ContextMenuItem[] {
    if (this.otherWorktreePath(refName) === null) return [];
    const open = this.isContextMenuActionVisible("branch", "checkout")
      ? [this.buildOpenWorktreeMenuItem(refName)]
      : [];
    return [
      ...open,
      ...this.worktreeLifecycleItems(refName),
      ...this.worktreeMaintenanceItems(refName)
    ];
  }
  /** The branch's other worktree, or null when no other worktree has it checked out. */
  private otherWorktreePath(branchName: string): string | null {
    return this.worktreePathsFor(branchName)[0] ?? null;
  }
  private buildOpenWorktreeMenuItem(branchName: string): ContextMenuItem {
    return {
      title: l10n.openWorktree + ELLIPSIS,
      onClick: () => this.openWorktreeAction(branchName)
    };
  }
  /**
   * The one place "Open Worktree…" goes through (W31). The branch cannot be
   * checked out here, so the worktree that has it opens in a new window. The
   * extension lists the worktrees again before acting, so a worktree removed
   * since this graph loaded is refused instead of opened.
   */
  private openWorktreeAction(branchName: string) {
    const worktreePath = this.otherWorktreePath(branchName);
    if (worktreePath === null) return;
    this.openWorktreeAtPathAction(worktreePath, branchName);
  }
  private openWorktreeAtPathAction(worktreePath: string, branchName?: string) {
    const escapedPath = `<b><i>${escapeHtml(worktreePath)}</i></b>`;
    const message =
      branchName !== undefined
        ? l10n.dialogOpenWorktreeMessage
            .replace("{0}", () => `<b><i>${escapeHtml(branchName)}</i></b>`)
            .replace("{1}", () => escapedPath)
        : l10n.dialogOpenWorktreePathMessage.replace("{0}", () => escapedPath);
    showFormDialog(
      message,
      [],
      l10n.dialogOpenWorktreeSubmit,
      () =>
        sendMessage({
          command: "openWorktree",
          repo: this.currentRepo,
          path: worktreePath,
          newWindow: true
        }),
      null
    );
  }
  /**
   * "Create Worktree…" (W22), one dialog for every entry point. On a branch
   * another worktree already has checked out, the dialog offers only the two
   * modes Git allows there — a new branch from it and a detached HEAD at its
   * tip (P1b, V11) — and opens on the new branch; "Open Worktree…" in the
   * same menu still goes to that worktree. The backend repeats every
   * refusal before Git runs.
   */
  private showCreateWorktreeDialog(source: CreateWorktreeSource, sourceElem: HTMLElement | null) {
    const resolved = resolveCreateWorktreeSource(source, this.gitWorktrees);

    const options: { name: string; value: string }[] = [];
    if (resolved.branch !== null) {
      const branch = resolved.branch;
      options.push({
        name: l10n.dialogCreateWorktreeCheckoutBranch.replace("{0}", () => branch),
        value: "branch"
      });
    }
    options.push(
      {
        name: l10n.dialogCreateWorktreeNewBranchFrom.replace("{0}", () => resolved.label),
        value: "new"
      },
      {
        name: l10n.dialogCreateWorktreeDetachedAt.replace("{0}", () => resolved.label),
        value: "detach"
      }
    );
    const mode = resolved.branch === null && resolved.mode === "branch" ? "new" : resolved.mode;

    showFormDialog(
      l10n.dialogCreateWorktreeTitle.replace(
        "{0}",
        () => `<b><i>${escapeHtml(resolved.label)}</i></b>`
      ),
      [
        {
          type: "folder",
          name: l10n.dialogCreateWorktreeFolder,
          default: defaultWorktreePath(
            this.currentRepo,
            resolved.folderName,
            this.config.worktreePathTemplate
          ),
          required: true
        },
        { type: "select", name: l10n.dialogCreateWorktreeCheckout, options, default: mode },
        {
          type: "text-ref",
          name: l10n.dialogCreateWorktreeNewBranch,
          default: resolved.newBranchName,
          dependsOn: { input: 1, value: "new" }
        },
        { type: "checkbox", name: l10n.dialogCreateWorktreeLock, value: false },
        {
          type: "text",
          name: l10n.dialogCreateWorktreeLockReason,
          default: "",
          placeholder: l10n.dialogAddTagOptional,
          dependsOn: { input: 3, value: "checked" }
        }
      ],
      l10n.dialogCreateWorktreeSubmit,
      (values) => this.submitCreateWorktree(resolved, values),
      sourceElem
    );
  }
  private submitCreateWorktree(source: CreateWorktreeSource, values: string[]) {
    const path = values[0].trim();
    const mode = values[1];
    this.pendingCreatedWorktree = path;
    sendMessage({
      command: "addWorktree",
      repo: this.currentRepo,
      path,
      branch: mode === "branch" ? source.branch : null,
      newBranch: mode === "new" ? values[2].trim() : null,
      startPoint: mode === "branch" ? null : source.startPoint,
      detach: mode === "detach",
      lockReason: values[3] === "checked" ? values[4].trim() : null
    });
    showActionRunningDialog(l10n.statusCreatingWorktree);
  }
  /**
   * The `addWorktree` reply: on success the graph refreshes and the finish
   * step (decision Y8) asks what happens with the new worktree, opening on
   * the choice made last time.
   */
  public finishCreateWorktree(status: GitCommandStatus) {
    const path = this.pendingCreatedWorktree;
    this.pendingCreatedWorktree = null;
    if (status !== null || path === null) {
      refreshGraphOrDisplayError(status, l10n.unableToCreateWorktree);
      return;
    }

    this.refreshAfterAction();
    // One-click choices, like every short list of actions (the styling
    // guide's rule, written after this dialog's first select form). Doing
    // nothing is the dialog's Cancel, so it is not a choice of its own; a
    // stored "nothing" from the select form opens on the first choice.
    const finish = (choice: WorktreeFinishChoice) => {
      this.lastWorktreeFinish = choice;
      this.saveState();
      this.applyWorktreeFinish(path, choice);
    };
    const primaryFor = (choice: WorktreeFinishChoice) =>
      this.lastWorktreeFinish === choice ||
      (this.lastWorktreeFinish === "nothing" && choice === "newWindow");
    showChoiceDialog(
      l10n.dialogWorktreeCreatedTitle,
      l10n.dialogWorktreeCreatedMessage.replace("{0}", () => `<b><i>${escapeHtml(path)}</i></b>`),
      [
        {
          label: l10n.dialogWorktreeCreatedOpenNewWindow,
          description: l10n.dialogWorktreeCreatedOpenNewWindowDescription,
          icon: "link-external",
          primary: primaryFor("newWindow"),
          onClick: () => finish("newWindow")
        },
        {
          label: l10n.dialogWorktreeCreatedAddToWorkspace,
          description: l10n.dialogWorktreeCreatedAddToWorkspaceDescription,
          icon: "file-directory",
          primary: primaryFor("workspace"),
          onClick: () => finish("workspace")
        },
        {
          label: l10n.dialogWorktreeCreatedSwitchGraph,
          description: l10n.dialogWorktreeCreatedSwitchGraphDescription,
          icon: "arrow-switch",
          primary: primaryFor("switch"),
          onClick: () => finish("switch")
        }
      ],
      null
    );
  }
  private applyWorktreeFinish(path: string, choice: WorktreeFinishChoice) {
    if (choice === "newWindow") {
      sendMessage({ command: "openWorktree", repo: this.currentRepo, path, newWindow: true });
    } else if (choice === "workspace") {
      sendMessage({ command: "addWorktreeToWorkspace", repo: this.currentRepo, path });
    } else if (choice === "switch") {
      sendMessage({ command: "switchGraphToWorktree", repo: this.currentRepo, path });
    }
  }
  /**
   * Locked menu items are not supported, so the actions Git refuses for a branch
   * another worktree has checked out are left out, and this header's title says
   * why. It names no worktree: where the branch is checked out is on its badge's
   * tooltip and in the Worktrees list (maintainer, 2026-11-08).
   */
  private branchWorktreeMenuHeader(
    sourceElem: HTMLElement,
    refName: string
  ): ContextMenuHeader | undefined {
    const branchName = this.localBranchOfRef(sourceElem, refName);
    if (branchName === null) return undefined;
    return otherWorktreesHoldingBranch(this.gitWorktrees, branchName).length > 0
      ? { title: l10n.branchInWorktreeTitle }
      : undefined;
  }
  /** The local branch a branch or remote-branch label stands for; null for tags, stashes and detached labels. */
  private localBranchOfRef(sourceElem: HTMLElement, refName: string): string | null {
    if (sourceElem.classList.contains("head")) return refName;
    if (!sourceElem.classList.contains("remote")) return null;

    const remoteBranch = parseRemoteBranchName(refName, this.getRemoteNames());
    return remoteBranch !== null && this.hasLocalBranch(remoteBranch.branchName)
      ? remoteBranch.branchName
      : null;
  }
  private buildBranchMetadataItems(refName: string, sourceElem: HTMLElement): ContextMenuElement[] {
    return [
      ...this.buildIssueContextMenuItems(refName, sourceElem),
      this.visibleContextMenuItem("branch", "rename", {
        title: l10n.renameBranch + ELLIPSIS,
        onClick: () => this.showRenameBranchDialog(refName)
      })
    ];
  }
  private appendBranchRemoteItems(menu: ContextMenuElement[], refName: string) {
    if (this.gitRemotes.length === 0) return;

    menu.push(
      this.visibleContextMenuItem("branch", "push", {
        title: l10n.pushBranch + ELLIPSIS,
        onClick: () => this.showPushBranchDialog(refName)
      })
    );
    // Updating from upstream fetches into the branch, which Git refuses while
    // another worktree has it checked out. It is left out, not pushed as null,
    // which would draw a divider in its place.
    if (this.otherWorktreePath(refName) === null) {
      menu.push(
        this.visibleContextMenuItem("branch", "pull", {
          title: l10n.pullBranch + ELLIPSIS,
          onClick: () => this.showUpdateBranchFromUpstreamDialog(refName)
        })
      );
    }
    // Opt-in (showSyncBranch), and unlike Pull it also serves a branch in
    // another worktree, because it runs there. Its upstream may be unset
    // meanwhile: the read, not this menu, has the last word.
    const upstream = this.gitUpstreams[refName];
    if (this.config.showSyncBranch && upstream !== undefined && upstream !== null) {
      menu.push({
        title: syncMenuTitle(upstream) + ELLIPSIS,
        onClick: () => this.requestBranchSync(refName)
      });
    }
  }
  private appendBranchMutationItems(
    menu: ContextMenuElement[],
    sourceElem: HTMLElement,
    refName: string
  ) {
    if (this.gitBranchHead === refName) return;

    const branchHash = this.getCommitHashForElement(sourceElem);
    menu.push(
      this.visibleContextMenuItem("branch", "delete", {
        title: l10n.deleteBranch + ELLIPSIS,
        onClick: () => this.showDeleteBranchDialog(refName)
      }),
      this.visibleContextMenuItem("branch", "merge", {
        title: l10n.merge + ELLIPSIS,
        onClick: () => this.showMergeBranchDialog(refName)
      }),
      this.visibleContextMenuItem("branch", "rebase", {
        title: l10n.rebase + ELLIPSIS,
        onClick: () =>
          // Pin the interactive rebase base to the branch tip hash when known,
          // so the visual range stays stable even if the branch later moves.
          this.showRebaseDialog(refName, refName, "branch", sourceElem, branchHash)
      })
    );
  }
  /**
   * Multi-merge into this branch (MM3): offered on every local branch, the
   * checked-out one included, except one another worktree holds, since the
   * final fast-forward would have to happen there.
   */
  private appendBranchMultiMergeItem(menu: ContextMenuElement[], refName: string) {
    if (this.otherWorktreePath(refName) !== null) return;
    menu.push(
      this.visibleContextMenuItem("branch", "multiMerge", {
        title: l10n.multiMergeIntoBranch + ELLIPSIS,
        onClick: () => this.showMultiMergeBranchesDialog(refName)
      })
    );
  }
  /** Reads the branches merged into `targetBranch`; the answer opens the dialog that lists them. */
  private requestMergedBranches(targetBranch: string) {
    const requestId = this.createRequestId();
    const repo = this.currentRepo;
    sendMessage({ command: "mergedBranches", requestId, repo, targetBranch });
    showActionRunningDialog(l10n.statusFindingMergedBranches);
    this.pendingPruneMerged = {
      requestId,
      repo,
      targetBranch,
      dialog: document.getElementById("actionRunning")
    };
  }
  public loadMergedBranches(msg: Extract<GGL.ResponseMessage, { command: "mergedBranches" }>) {
    const pending = this.pendingPruneMerged;
    if (pending?.requestId !== msg.requestId || this.currentRepo !== msg.repo) return;
    this.pendingPruneMerged = null;
    // Dismissed meanwhile, or another dialog took over: the answer opens nothing.
    if (pending.dialog?.isConnected !== true) {
      if (document.getElementById("actionRunning") === null) {
        setStatusStrip("ready", l10n.statusReady);
      }
      return;
    }
    if (msg.error !== null) {
      setStatusStrip("error", l10n.unableToPruneMergedBranches);
      showErrorDialog(l10n.unableToPruneMergedBranches, formatQueryError(msg.error), null);
      return;
    }
    setStatusStrip("ready", l10n.statusReady);
    this.showPruneMergedDialog(pending.targetBranch, msg);
  }
  private showPruneMergedDialog(targetBranch: string, result: MergedBranchesResult) {
    const kept = keptBranchesNote(result, (branch) => {
      const path = this.otherWorktreePath(branch);
      return path === null ? null : worktreeFolderName(path);
    });
    if (result.branches.length === 0 && removableWorktreeBranches(result).length === 0) {
      const title = pruneMergedTitle(l10n.dialogPruneMergedNone, targetBranch);
      showInfoDialog(dialogTitleHtml(title), kept);
      return;
    }
    const targetIsCheckedOut = this.gitBranchHead === targetBranch;
    showFormDialog(
      pruneMergedTitle(l10n.dialogPruneMergedTitle, targetBranch),
      pruneMergedInputs(result, { targetIsCheckedOut, kept }),
      l10n.dialogPruneMergedSubmit,
      (values) => {
        const { branches, worktreeBranches } = pruneMergedSelection(result, values);
        sendMessage({
          command: "pruneMergedBranches",
          repo: this.currentRepo,
          targetBranch,
          branches,
          ...(worktreeBranches.length > 0 ? { worktreeBranches } : {})
        });
        showActionRunningDialog(l10n.statusPruningMergedBranches);
      },
      null
    );
  }
  /** Reads where `branch` stands against its upstream, fetching that one branch. */
  private requestBranchSync(branch: string) {
    const requestId = this.createRequestId();
    const repo = this.currentRepo;
    sendMessage({ command: "branchSyncState", requestId, repo, branch });
    showActionRunningDialog(syncFetchingText(this.gitUpstreams[branch] ?? branch));
    this.pendingSync = {
      requestId,
      repo,
      branch,
      dialog: document.getElementById("actionRunning")
    };
  }
  public loadBranchSyncState(msg: Extract<GGL.ResponseMessage, { command: "branchSyncState" }>) {
    const pending = this.pendingSync;
    if (pending?.requestId !== msg.requestId || this.currentRepo !== msg.repo) return;
    this.pendingSync = null;
    // Dismissed meanwhile, or another dialog took over: the answer opens nothing.
    if (pending.dialog?.isConnected !== true) {
      if (document.getElementById("actionRunning") === null) {
        setStatusStrip("ready", l10n.statusReady);
      }
      return;
    }
    if (msg.error !== null) {
      setStatusStrip("error", l10n.unableToSyncBranch);
      showErrorDialog(l10n.unableToSyncBranch, formatQueryError(msg.error), null);
      return;
    }
    setStatusStrip("ready", l10n.statusReady);
    this.showSyncBranchDialog(pending.branch, msg);
  }
  private showSyncBranchDialog(branch: string, result: BranchSyncStateResult) {
    const plan = syncBranchPlan(result);
    if (plan.kind === "info") {
      const { title, inputs } = syncInfoDialog(result, branch, plan.reason);
      showInfoDialog(dialogTitleHtml(title), inputs);
      return;
    }
    if (plan.kind === "fastForward") {
      this.sendSyncBranch(branch, "fastForward", result);
      return;
    }
    if (plan.kind === "askPush") {
      showFormDialog(
        syncPushTitle(result),
        [],
        l10n.dialogSyncPushSubmit,
        () => this.sendSyncBranch(branch, "push", result),
        null
      );
      return;
    }
    showFormDialog(
      syncDivergedTitle(result, branch),
      syncMethodInputs(result),
      l10n.dialogSyncSubmit,
      (values) => this.sendSyncBranch(branch, syncMethodOf(values), result),
      null
    );
  }
  private sendSyncBranch(
    branch: string,
    method: GitSyncBranchMethod,
    result: BranchSyncStateResult
  ) {
    if (result.localHash === null || result.upstreamHash === null) return;
    sendMessage({
      command: "syncBranch",
      repo: this.currentRepo,
      branchName: branch,
      method,
      localHash: result.localHash,
      upstreamHash: result.upstreamHash
    });
    showActionRunningDialog(l10n.statusSyncingBranch);
  }
  /** The branches a multi-merge can fast-forward: local, and held by no other worktree. */
  private multiMergeTargets() {
    return multiMergeTargetOptions(
      this.gitBranches,
      (branch) => this.otherWorktreePath(branch) !== null
    );
  }
  /**
   * Both dialogs' "Merge as" select: a chain of merges by default, one octopus
   * merge (MM5), and the opt-in single-lane mode when `dialog.multiMerge.showLaneMode`
   * is enabled.
   */
  private multiMergeModeInput(): DialogSelectInput {
    const options = [
      { name: l10n.dialogMultiMergeModeChain, value: "chain" },
      { name: l10n.dialogMultiMergeModeOctopus, value: "octopus" }
    ];
    if (this.config.multiMergeShowLaneMode) {
      options.push({ name: l10n.dialogMultiMergeModeLane, value: "lane" });
    }
    return {
      type: "select",
      name: l10n.dialogMultiMergeMode,
      options,
      default: "chain"
    };
  }
  /** Reverse parent order (newest first), shown only when octopus mode is selected. */
  private multiMergeOctopusReverseInput(modeInputIndex: number): DialogInput {
    return {
      type: "checkbox",
      name: l10n.dialogMultiMergeOctopusReverse,
      value: false,
      dependsOn: { input: modeInputIndex, value: "octopus" }
    };
  }
  private multiMergeBranchesNote(mode: GitMultiMergeMode, reverseOctopus: boolean): string {
    if (mode === "octopus") {
      return reverseOctopus
        ? l10n.dialogMultiMergeBranchesOctopusReverseNote
        : l10n.dialogMultiMergeBranchesOctopusNote;
    }
    return mode === "lane"
      ? l10n.dialogMultiMergeBranchesLaneNote
      : l10n.dialogMultiMergeBranchesNote;
  }
  private multiMergeCommitsNote(mode: GitMultiMergeMode, reverseOctopus: boolean): string {
    if (mode === "octopus") {
      return reverseOctopus
        ? l10n.dialogMultiMergeCommitsOctopusReverseNote
        : l10n.dialogMultiMergeCommitsOctopusNote;
    }
    return mode === "lane"
      ? l10n.dialogMultiMergeCommitsLaneNote
      : l10n.dialogMultiMergeCommitsNote;
  }
  /** The branch menu's multi-merge (MM3): a checklist of the branches to merge into `target`. */
  private showMultiMergeBranchesDialog(target: string) {
    const ordering = this.getCommitOrdering();
    showFormDialog(
      l10n.dialogMultiMergeBranchesTitle.replace(
        "{0}",
        () => `<b><i>${escapeHtml(target)}</i></b>`
      ),
      [
        {
          type: "checklist",
          name: l10n.dialogMultiMergeBranches,
          options: multiMergeBranchOptions(this.gitBranches, target),
          filterPlaceholder: l10n.dialogMultiMergeFilter
        },
        this.multiMergeModeInput(),
        this.multiMergeOctopusReverseInput(1),
        multiMergeDateInput(ordering),
        {
          type: "note",
          live: (values) => {
            const count = branchSourcesOf(values[0] ?? "").length;
            if (count < 2) return { text: l10n.dialogMultiMergePickTwo, blocking: true };
            const mode = multiMergeModeOf(values[1]);
            const note = this.multiMergeBranchesNote(mode, values[2] === "checked");
            return { text: note.replace("{0}", String(count)).replace("{1}", () => target) };
          }
        }
      ],
      l10n.dialogMultiMergeSubmit,
      (values) => {
        const mode = multiMergeModeOf(values[1]);
        this.startMultiMerge(
          target,
          branchSourcesOf(values[0] ?? ""),
          mode,
          multiMergeDateOf(values[3], suggestedMergeDate(ordering)),
          mode === "octopus" && values[2] === "checked"
        );
      },
      null
    );
  }
  /**
   * The multi-selection's multi-merge (MM4): the selected commits are the
   * sources, and the target is picked here, the checked-out branch first.
   * Which of them another already contains is Git's to say, on the host.
   */
  private showMultiMergeCommitsDialog(commits: GitCommitNode[], sourceElem: HTMLElement) {
    const targets = this.multiMergeTargets();
    if (targets.length === 0) return;
    const ordering = this.getCommitOrdering();
    const defaultTarget =
      targets.find((target) => target.value === this.gitBranchHead)?.value ?? targets[0].value;
    showFormDialog(
      l10n.dialogMultiMergeCommitsTitle.replace("{0}", String(commits.length)),
      [
        { type: "list", items: commits.map((commit) => this.multiMergeCommitLabel(commit)) },
        {
          type: "select",
          name: l10n.dialogMultiMergeInto,
          options: targets,
          default: defaultTarget
        },
        this.multiMergeModeInput(),
        this.multiMergeOctopusReverseInput(2),
        multiMergeDateInput(ordering),
        {
          type: "note",
          live: (values) => {
            const mode = multiMergeModeOf(values[2]);
            const note = this.multiMergeCommitsNote(mode, values[3] === "checked");
            return { text: note.replace("{0}", () => values[1] ?? defaultTarget) };
          }
        }
      ],
      l10n.dialogMultiMergeSubmit,
      (values) => {
        const mode = multiMergeModeOf(values[2]);
        this.startMultiMerge(
          values[1] ?? defaultTarget,
          commits.map(commitSourceOf),
          mode,
          multiMergeDateOf(values[4], suggestedMergeDate(ordering)),
          mode === "octopus" && values[3] === "checked"
        );
      },
      sourceElem
    );
  }
  /** One selected commit in the dialog's list: its hash, its branch if any, and its subject. */
  private multiMergeCommitLabel(commit: GitCommitNode): string {
    const source = commitSourceOf(commit);
    const branch =
      source.kind === "commit" && source.branch !== null ? ` (${source.branch.name})` : "";
    return `${this.displayHash(commit.hash)}${branch} ${commit.message}`;
  }
  private startMultiMerge(
    target: string,
    sources: GitMultiMergeSource[],
    mode: GitMultiMergeMode,
    dateType: DateType,
    reverseOctopus: boolean
  ) {
    sendMessage({
      command: "multiMerge",
      repo: this.currentRepo,
      target,
      sources,
      mode,
      dateType,
      ...(mode === "octopus" && reverseOctopus ? { reverseOctopus: true } : {})
    });
    showActionRunningDialog(l10n.statusMultiMerging);
  }
  private appendBranchArchiveItem(menu: ContextMenuElement[], refName: string) {
    if (!this.isContextMenuActionVisible("branch", "createArchive")) return;

    menu.push({
      title: l10n.createArchive,
      onClick: () => this.createArchiveAction(refName)
    });
  }
  private appendBranchPullRequestItem(
    menu: ContextMenuElement[],
    refName: string,
    sourceElem: HTMLElement
  ) {
    const pullRequestItem = this.buildCreatePullRequestMenuItem(refName, null, sourceElem);
    if (pullRequestItem !== null) menu.push(null, pullRequestItem);
  }
  private buildRemoteBranchContextMenu(
    sourceElem: HTMLElement,
    refName: string
  ): ContextMenuElement[] {
    // Null when the page knows no such remote, because it was removed or the
    // list is missing: the ref then gets nothing that contacts a server.
    const remoteBranch = parseRemoteBranchName(refName, this.getRemoteNames());
    const menu: ContextMenuElement[] = [
      this.buildRemoteCheckoutItem(sourceElem, refName, remoteBranch?.branchName ?? null)
    ];
    const branchName = remoteBranch?.branchName ?? refName;
    // Under the worktree header, the holding worktree's action is a group of
    // its own, as in the local branch's menu; the remote branch's follow.
    if (remoteBranch !== null && this.otherWorktreePath(branchName) !== null) menu.push(null);
    const remoteActions: ContextMenuElement[] = [
      ...this.buildIssueContextMenuItems(refName, sourceElem),
      this.buildRemoteDeleteItem(refName, remoteBranch),
      this.isContextMenuActionVisible("remoteBranch", "merge")
        ? {
            title: l10n.merge + ELLIPSIS,
            onClick: () => this.showMergeBranchDialog(refName)
          }
        : undefined,
      ...this.buildRemoteUpdateItems(refName, remoteBranch),
      this.isContextMenuActionVisible("remoteBranch", "createArchive")
        ? {
            title: l10n.createArchive,
            onClick: () => this.createArchiveAction(refName)
          }
        : undefined,
      this.isContextMenuActionVisible("remoteBranch", "createWorktree")
        ? {
            title: l10n.createWorktree + ELLIPSIS,
            onClick: () =>
              this.showCreateWorktreeDialog(
                {
                  label: refName,
                  startPoint: refName,
                  folderName: branchName,
                  branch:
                    this.hasLocalBranch(branchName) && this.gitBranchHead !== branchName
                      ? branchName
                      : null,
                  newBranchName: branchName,
                  mode:
                    this.hasLocalBranch(branchName) && this.gitBranchHead !== branchName
                      ? "branch"
                      : "new"
                },
                sourceElem
              )
          }
        : undefined
    ];
    menu.push(...remoteActions);
    const pullRequestItem =
      remoteBranch === null
        ? null
        : this.buildCreatePullRequestMenuItem(branchName, remoteBranch.remote, sourceElem);
    if (pullRequestItem !== null) {
      menu.push(null, pullRequestItem);
    }
    return menu;
  }
  private buildRemoteDeleteItem(
    refName: string,
    remoteBranch: ParsedRemoteBranch | null
  ): ContextMenuElement {
    if (remoteBranch === null) return undefined;
    if (!this.isContextMenuActionVisible("remoteBranch", "delete")) return undefined;
    const { remote, branchName } = remoteBranch;
    return {
      title: l10n.deleteRemoteBranch + ELLIPSIS,
      onClick: () => this.showDeleteRemoteBranchDialog(remote, branchName, refName)
    };
  }
  /** Fetch into Local Branch and Pull, which both need a remote to talk to. */
  private buildRemoteUpdateItems(
    refName: string,
    remoteBranch: ParsedRemoteBranch | null
  ): ContextMenuElement[] {
    if (remoteBranch === null) return [];
    const { remote, branchName } = remoteBranch;
    const items: ContextMenuElement[] = [];
    if (
      this.hasLocalBranch(branchName) &&
      this.gitBranchHead !== branchName &&
      this.otherWorktreePath(branchName) === null &&
      this.isContextMenuActionVisible("remoteBranch", "fetchIntoLocalBranch")
    ) {
      items.push({
        title: l10n.fetchIntoLocalBranch + ELLIPSIS,
        onClick: () => this.showFetchIntoLocalBranchDialog(remote, branchName, refName)
      });
    }
    if (this.isContextMenuActionVisible("remoteBranch", "pull")) {
      items.push({
        title: l10n.pullBranch + ELLIPSIS,
        onClick: () => this.showPullBranchDialog(remote, branchName, refName)
      });
    }
    return items;
  }
  /** Checkout of a remote branch, or "Open Worktree…" when its local branch is held by another worktree. */
  private buildRemoteCheckoutItem(
    sourceElem: HTMLElement,
    refName: string,
    localName: string | null
  ): ContextMenuElement {
    if (!this.isContextMenuActionVisible("remoteBranch", "checkout")) return undefined;
    if (localName !== null && this.otherWorktreePath(localName) !== null) {
      return this.buildOpenWorktreeMenuItem(localName);
    }
    return {
      title: l10n.checkoutBranch + ELLIPSIS,
      onClick: () => this.checkoutBranchAction(sourceElem, refName)
    };
  }
  private buildIssueContextMenuItems(
    refName: string,
    sourceElem: HTMLElement
  ): ContextMenuElement[] {
    const issueLinks = extractIssueLinks(refName, this.getCurrentRepoState()?.issueLinking ?? null);
    if (issueLinks.length === 0) return [];
    const group = sourceElem.classList.contains("remote") ? "remoteBranch" : "branch";
    if (!this.isContextMenuActionVisible(group, "viewIssue")) return [];

    return [
      null,
      {
        title: issueLinks.length > 1 ? l10n.viewIssue + ELLIPSIS : l10n.viewIssue,
        onClick: () => {
          if (issueLinks.length === 1) {
            sendMessage({ command: "openExternalUrl", url: issueLinks[0].url });
            return;
          }

          showSelectDialog(
            l10n.dialogViewIssueSelect,
            "0",
            issueLinks.map((link, index) => ({ name: link.displayText, value: String(index) })),
            l10n.viewIssue,
            (value) => {
              const link = issueLinks[Number.parseInt(value, 10)];
              if (link !== undefined) sendMessage({ command: "openExternalUrl", url: link.url });
            },
            sourceElem
          );
        }
      }
    ];
  }
  private buildCreatePullRequestMenuItem(
    branchName: string,
    remoteName: string | null,
    sourceElem: HTMLElement
  ): ContextMenuElement | null {
    const repoState = this.getCurrentRepoState();
    const config = repoState?.pullRequest ?? null;
    if (config === null) return null;
    const group = remoteName === null ? "branch" : "remoteBranch";
    if (!this.isContextMenuActionVisible(group, "createPullRequest")) return null;
    const remote = this.getRemoteByName(remoteName ?? config.remoteName);
    if (remote === null) return null;

    return {
      title: l10n.createPullRequest + ELLIPSIS,
      onClick: () => {
        showCheckboxDialog(
          l10n.dialogCreatePullRequestConfirm.replace(
            "{0}",
            `<b><i>${escapeHtml(branchName)}</i></b>`
          ),
          l10n.dialogCreatePullRequestPush,
          remoteName === null && config.pushBeforeCreate,
          l10n.dialogCreatePullRequestSubmit,
          (pushBeforeCreate) => {
            this.sendCreatePullRequest(branchName, remote.name, pushBeforeCreate, sourceElem);
          },
          sourceElem
        );
      }
    };
  }
  private sendCreatePullRequest(
    branchName: string,
    remoteName: string,
    pushBeforeCreate: boolean,
    sourceElem: HTMLElement
  ) {
    const repoState = this.getCurrentRepoState();
    const config = repoState?.pullRequest ?? null;
    const remote = this.getRemoteByName(remoteName);
    if (config === null || remote === null) return;

    const remoteUrl = this.firstRemoteUrl(remote.fetchUrls) || this.firstRemoteUrl(remote.pushUrls);
    if (remoteUrl === "") {
      showErrorDialog(l10n.dialogPullRequestRemoteUrlRequired, null, sourceElem);
      return;
    }

    sendMessage({
      command: "createPullRequest",
      repo: this.currentRepo,
      branchName,
      remoteName: remote.name,
      remoteUrl,
      baseBranch: config.baseBranch,
      urlTemplate: config.urlTemplate,
      pushBeforeCreate
    });
    showActionRunningDialog(l10n.statusCreatingPullRequest);
  }
  private showDeleteTagDialog(refName: string) {
    const remoteNames = this.getRemoteNames();
    const message = l10n.dialogDeleteConfirm
      .replace("{0}", l10n.labelTag)
      .replace("{1}", `<b><i>${escapeHtml(refName)}</i></b>`);
    if (remoteNames.length === 0) {
      showConfirmationDialog(
        message,
        () => {
          sendMessage({ command: "deleteTag", repo: this.currentRepo, tagName: refName });
          showActionRunningDialog(l10n.statusDeletingTag);
        },
        null
      );
      return;
    }

    // `refs/tags` has no per-remote tracking refs, so the webview cannot know
    // which remotes hold the tag. Offer every remote, default to none, and let
    // the backend treat an already-absent remote tag as success.
    const inputs: DialogInput[] = remoteNames.map((remote) => ({
      type: "checkbox" as const,
      name: l10n.dialogDeleteTagOnRemote.replace("{0}", remote),
      value: false
    }));

    showFormDialog(
      message,
      inputs,
      l10n.deleteTag,
      (values) => {
        const request: Extract<GGL.RequestMessage, { command: "deleteTag" }> = {
          command: "deleteTag",
          repo: this.currentRepo,
          tagName: refName
        };
        const selectedRemotes = remoteNames.filter((_, index) => values[index] === "checked");
        if (selectedRemotes.length > 0) request.deleteOnRemotes = selectedRemotes;
        sendMessage(request);
        showActionRunningDialog(l10n.statusDeletingTag);
      },
      null
    );
  }
  private showPushTagDialog(refName: string) {
    const remoteNames = this.getRemoteNames();
    if (remoteNames.length === 0) return;

    const pushTagInputs: DialogInput[] = [
      ...this.remoteCheckboxInputs(remoteNames),
      ...this.pushOptionInputs()
    ];
    showFormDialog(
      l10n.dialogPushTagConfirm.replace("{0}", `<b><i>${escapeHtml(refName)}</i></b>`),
      pushTagInputs,
      l10n.pushTag,
      (values) => {
        const { remotes, noVerify, mode } = this.parsePushDialogValues(
          remoteNames,
          pushTagInputs,
          values
        );
        if (remotes.length === 0) {
          showErrorDialog(l10n.dialogPushBranchNoRemoteSelected, null, null);
          return;
        }

        sendMessage({
          command: "pushTag",
          repo: this.currentRepo,
          tagName: refName,
          remotes,
          noVerify,
          mode
        });
        showActionRunningDialog(l10n.pushingTag);
      },
      null
    );
  }
  private showPushAllTagsDialog() {
    const remoteNames = this.getRemoteNames();
    if (remoteNames.length === 0) return;

    const pushAllTagsInputs: DialogInput[] = [
      ...this.remoteCheckboxInputs(remoteNames),
      ...this.pushOptionInputs()
    ];
    showFormDialog(
      l10n.dialogPushAllTagsConfirm,
      pushAllTagsInputs,
      l10n.dialogPushAllTagsSubmit,
      (values) => {
        const { remotes, noVerify, mode } = this.parsePushDialogValues(
          remoteNames,
          pushAllTagsInputs,
          values
        );
        if (remotes.length === 0) {
          showErrorDialog(l10n.dialogPushBranchNoRemoteSelected, null, null);
          return;
        }

        sendMessage({
          command: "pushAllTags",
          repo: this.currentRepo,
          remotes,
          noVerify,
          mode
        });
        showActionRunningDialog(l10n.statusPushingAllTags);
      },
      this.pushTagsBtn
    );
  }
  /**
   * One remote checkbox per remote, followed by the shared bypass-hooks and
   * push-mode options — the same construction for branch, tag, and all-tags
   * pushes.
   */
  /**
   * The remote checkboxes for a push or fetch dialog, under a "Remotes"
   * heading.
   *
   * The heading is not decoration. Cloning a fork with the `gh` CLI creates a
   * remote literally named `upstream`, so a bare "Push to upstream" row sits
   * next to "Set upstream" — which is `git push -u`, a different concept
   * pointing at a different repository. Labelling the group is what tells the
   * two apart.
   */
  private remoteCheckboxInputs(
    remoteNames: string[],
    /** The remote that starts checked; `null` starts every remote unchecked. */
    defaultRemote: string | null = this.defaultPushRemoteName(remoteNames)
  ): DialogInput[] {
    if (remoteNames.length === 0) return [];
    return [
      { type: "group" as const, name: l10n.dialogRemotes },
      ...remoteNames.map((remote) => ({
        type: "checkbox" as const,
        // A checkbox's name is rendered as HTML, and a remote name may hold
        // `<`, `&` or `$&`: escape it, through a replacer so `$` stays literal.
        name: l10n.dialogPushBranchRemote.replace("{0}", () => escapeHtml(remote)),
        value: defaultRemote !== null && remote === defaultRemote,
        grouped: true
      }))
    ];
  }
  /**
   * The remotes checked in a form carrying `remoteCheckboxInputs()`. Positions
   * come from the input types, never counted by hand: the remote checkboxes
   * are the form's first checkboxes, whatever fields, headings or notes come
   * before them.
   */
  private checkedRemoteNames(
    remoteNames: readonly string[],
    inputs: readonly DialogInput[],
    values: readonly string[]
  ): string[] {
    const checkboxes = inputs.flatMap((input, index) => (input.type === "checkbox" ? [index] : []));
    return remoteNames.filter((_, i) => values[checkboxes[i] ?? -1] === "checked");
  }
  private pushOptionInputs(): DialogInput[] {
    return [
      { type: "checkbox", name: l10n.dialogBypassGitHooks, value: false },
      {
        type: "select",
        name: l10n.dialogPushBranchMode,
        default: "normal",
        options: GIT_PUSH_BRANCH_MODES.map((mode) => ({
          name: this.pushBranchModeLabel(mode),
          value: mode
        }))
      }
    ];
  }
  /** `optionsOffset` is the bypass-hooks input index within `values`. */
  /**
   * Read a push dialog's values back.
   *
   * Positions are derived from the input *types*, never counted by hand: the
   * forms carry value-less rows (a "Remotes" heading, and notes elsewhere),
   * and an off-by-one here would silently push to the wrong remote. The two
   * stable facts are that the remote checkboxes come first and that
   * `pushOptionInputs()` is appended last, so bypass-hooks is the final
   * checkbox and the mode is the only select.
   */
  private parsePushDialogValues(
    remoteNames: string[],
    inputs: readonly DialogInput[],
    values: string[]
  ) {
    const indicesOfType = (type: DialogInput["type"]) =>
      inputs.flatMap((input, index) => (input.type === type ? [index] : []));
    const checkboxes = indicesOfType("checkbox");
    const selects = indicesOfType("select");
    return {
      remotes: this.checkedRemoteNames(remoteNames, inputs, values),
      noVerify: values[checkboxes.at(-1) ?? -1] === "checked",
      mode: values[selects[0] ?? -1] as GitPushBranchMode,
      /** The checkbox directly after the remotes, where a dialog has one. */
      afterRemotes: values[checkboxes[remoteNames.length] ?? -1] === "checked"
    };
  }
  public showTagDetails(details: GitTagDetails) {
    const tagType =
      details.type === "annotated" ? l10n.tagDetailsTypeAnnotated : l10n.tagDetailsTypeLightweight;
    const target = `${details.targetType} ${abbrevCommit(
      details.targetHash,
      this.config.shortHashLength
    )}`;
    const tagger = this.formatTagger(details);
    const date =
      details.taggerDate === null
        ? l10n.tagDetailsNotAvailable
        : getCommitDate(details.taggerDate).title;
    const message = [details.subject, details.body]
      .filter((part) => part.trim() !== "")
      .join("\n\n");
    const signature = this.formatTagSignature(details);
    const messageHtml = message === "" ? null : escapeHtml(message).replaceAll("\n", "<br>");

    const html = [
      `<div class="dialogTitle tagDetailsTitle"><b>${l10n.tagDetailsTitle.replace("{0}", escapeHtml(details.tagName))}</b></div>`,
      `<dl class="tagDetailsFields">`,
      this.tagDetailRow(l10n.tagDetailsType, escapeHtml(tagType)),
      this.tagDetailRow(
        l10n.tagDetailsObject,
        escapeHtml(abbrevCommit(details.objectHash, this.config.shortHashLength))
      ),
      this.tagDetailRow(l10n.tagDetailsTarget, escapeHtml(target)),
      this.tagDetailRow(l10n.tagDetailsTagger, tagger),
      this.tagDetailRow(l10n.tagDetailsDate, escapeHtml(date)),
      this.tagDetailRow(l10n.tagDetailsSignature, signature),
      `<dt class="tagDetailsMessageLabel">${l10n.tagDetailsMessage}</dt>`,
      `<dd class="tagDetailsMessage">${messageHtml ?? escapeHtml(l10n.tagDetailsNoMessage)}</dd>`,
      `</dl>`,
      `<div class="tagDetailsActions">`,
      this.tagDetailsCopyButton("tagDetailsCopyName", svgIcons.copy, l10n.copyTagName),
      this.tagDetailsCopyButton("tagDetailsCopyHash", svgIcons.copy, l10n.copyTagHash),
      this.tagDetailsCopyButton("tagDetailsCopyMessage", svgIcons.copy, l10n.copyTagMessage),
      `</div>`
    ].join("");

    showDialog(html, null, l10n.dialogDismiss, null, null);
    dialog.classList.add("tagDetails");
    this.bindTagDetailsActions(details.tagName, details.objectHash, message);
    setStatusStrip("ready", l10n.statusReady);
  }

  private tagDetailRow(label: string, valueHtml: string): string {
    return `<dt>${escapeHtml(label)}</dt><dd>${valueHtml}</dd>`;
  }

  private tagDetailsCopyButton(id: string, icon: string, label: string): string {
    return `<div id="${id}" class="dialogBtn tagDetailsAction" role="button" tabindex="0">${icon}${escapeHtml(label)}</div>`;
  }

  private bindTagDetailsActions(tagName: string, objectHash: string, message: string): void {
    const bind = (id: string, type: string, data: string) => {
      const btn = document.getElementById(id);
      if (btn === null) return;
      const handler = () => {
        hideDialog();
        sendMessage({ command: "copyToClipboard", type, data });
      };
      btn.addEventListener("click", handler);
    };
    bind("tagDetailsCopyName", "Tag Name", tagName);
    bind("tagDetailsCopyHash", "Tag Hash", objectHash);
    bind("tagDetailsCopyMessage", "Tag Message", message);
  }
  private formatTagger(details: GitTagDetails) {
    if (details.taggerName === null && details.taggerEmail === null) {
      return escapeHtml(l10n.tagDetailsNotAvailable);
    }
    const name = escapeHtml(details.taggerName ?? l10n.tagDetailsNotAvailable);
    if (details.taggerEmail === null) return name;
    const email = escapeHtml(details.taggerEmail);
    return `${name} &lt;<a href="mailto:${email}" tabindex="-1">${email}</a>&gt;`;
  }
  /** Returns escaped HTML: the status word carries the same color family as the signed-tag badge. */
  private formatTagSignature(details: GitTagDetails) {
    if (details.signature === null) {
      return `<span class="tagSignature-unsigned">${escapeHtml(l10n.tagDetailsSignatureUnsigned)}</span>`;
    }
    const statusLabels: Record<NonNullable<GitTagDetails["signature"]>["status"], string> = {
      valid: l10n.tagDetailsSignatureValid,
      bad: l10n.tagDetailsSignatureBad,
      failed: l10n.tagDetailsSignatureFailed,
      unknown: l10n.tagDetailsSignatureUnknown
    };
    const { status, signer, key } = details.signature;
    const parts = [
      `<span class="tagSignature-${status}">${escapeHtml(statusLabels[status])}</span>`
    ];
    if (signer !== null) parts.push(escapeHtml(signer));
    if (key !== null) parts.push(escapeHtml(key));
    return parts.join(" · ");
  }
  private showRenameBranchDialog(refName: string) {
    // Git allows the rename and moves the other worktree's HEAD along; say so.
    const worktreePath = this.otherWorktreePath(refName);
    const inputs: DialogInput[] = [{ type: "text-ref", name: "", default: refName }];
    if (worktreePath !== null) {
      inputs.push({
        type: "note",
        text: l10n.dialogRenameBranchWorktreeNote.replace("{0}", worktreePath)
      });
    }
    showFormDialog(
      l10n.dialogRenameBranchTitle.replace("{0}", `<b><i>${escapeHtml(refName)}</i></b>`),
      inputs,
      l10n.dialogRenameBranchSubmit,
      ([newName]) => {
        sendMessage({
          command: "renameBranch",
          repo: this.currentRepo,
          oldName: refName,
          newName
        });
      },
      null
    );
  }
  private showDeleteBranchDialog(refName: string) {
    const worktreePath = this.otherWorktreePath(refName);
    const holder = worktreePath === null ? null : this.worktreeAtPath(worktreePath);
    if (worktreePath !== null && (holder === null || holder.isMain)) {
      // The main worktree cannot be removed, so the branch stays until it
      // switches to another one.
      showErrorDialog(
        l10n.dialogDeleteBranchInWorktree
          .replace("{0}", () => escapeHtml(refName))
          .replace("{1}", () => worktreeNameHtml(worktreePath)),
        null,
        null
      );
      return;
    }
    const deleteOnRemotes = this.getRemotesWithBranch(refName);
    const confirm = l10n.dialogDeleteConfirm
      .replace("{0}", l10n.labelBranch)
      .replace("{1}", `<b><i>${escapeHtml(refName)}</i></b>`);
    const inputs = this.deleteBranchInputs(refName, holder, deleteOnRemotes);
    showFormDialog(
      confirm,
      inputs,
      l10n.deleteBranch,
      (values) => this.submitDeleteBranch(refName, holder, deleteOnRemotes, inputs, values),
      null
    );
  }
  /**
   * The dialog's rows: why Git keeps the branch as a note when a worktree
   * holds it, then the checkboxes, the worktree removal first. The question
   * stays the title on its own, as Rename Branch does for its worktree remark.
   */
  private deleteBranchInputs(
    refName: string,
    holder: GitWorktree | null,
    deleteOnRemotes: string[]
  ): DialogInput[] {
    const inputs: DialogInput[] = [];
    if (holder !== null) {
      inputs.push(
        { type: "note", html: this.worktreeHoldsBranchMessage(refName, holder) },
        {
          type: "checkbox",
          name: l10n.dialogDeleteBranchRemoveWorktree.replace("{0}", escapeHtml(holder.path)),
          value: false,
          // Until this is ticked there is nothing the action can do, so it
          // stays blocked like a required field left empty instead of closing
          // the dialog and sending nothing.
          required: true
        }
      );
    }
    inputs.push({ type: "checkbox", name: l10n.dialogDeleteForceDelete, value: false });
    if (deleteOnRemotes.length > 0) {
      inputs.push({
        type: "checkbox",
        name: l10n.dialogDeleteOnRemotes.replace("{0}", deleteOnRemotes.join(", ")),
        value: false
      });
    }
    return inputs;
  }
  private submitDeleteBranch(
    refName: string,
    holder: GitWorktree | null,
    deleteOnRemotes: string[],
    inputs: DialogInput[],
    values: string[]
  ) {
    // Read the checkboxes by type, in their order among themselves: the
    // value-less note row shifts every absolute position, as a group heading
    // would, and a position counted by hand would read the wrong box.
    const checked = inputs.flatMap((input, index) =>
      input.type === "checkbox" ? [values[index] === "checked"] : []
    );
    const offset = holder === null ? 0 : 1;
    const deleteBranch: DeleteBranchPart = {
      branchName: refName,
      forceDelete: checked[offset] === true
    };
    if (deleteOnRemotes.length > 0 && checked[offset + 1] === true) {
      deleteBranch.deleteOnRemotes = deleteOnRemotes;
    }
    if (holder === null) {
      sendMessage({ command: "deleteBranch", repo: this.currentRepo, ...deleteBranch });
      showActionRunningDialog(l10n.statusDeletingBranch);
    } else if (checked[0] === true) {
      // The required checkbox keeps the action blocked until it is ticked,
      // so reaching here unticked sends nothing, as before.
      this.removeWorktreeAction(holder, deleteBranch);
    }
  }
  private worktreeAtPath(path: string): GitWorktree | null {
    return this.gitWorktrees.find((worktree) => worktree.path === path) ?? null;
  }
  /**
   * Why Git keeps the branch, and what removing the worktree does, for each
   * kind of worktree. Pre-escaped HTML for the dialog's note row: the
   * sentence names the worktree by its folder with the full path on hover,
   * and the full path stays visible in the option that removes it.
   */
  private worktreeHoldsBranchMessage(refName: string, holder: GitWorktree): string {
    const notes = [
      l10n.dialogDeleteBranchRemovable
        .replace("{0}", () => escapeHtml(refName))
        .replace("{1}", () => worktreeNameHtml(holder.path))
    ];
    if (holder.prunable !== null) notes.push(l10n.dialogDeleteBranchStaleNote);
    if (holder.locked !== null) {
      const reason = escapeHtml(holder.locked.reason);
      notes.push(l10n.dialogDeleteBranchLockedNote.replace("{0}", () => reason));
    }
    return notes.join(" ");
  }
  /**
   * Removes a worktree. A worktree with files on disk is read first: Git's own
   * refusal is the last guard, but only a second confirmation that lists what
   * would be lost sends `--force`. A stale entry has nothing on disk to lose.
   */
  private removeWorktreeAction(holder: GitWorktree, deleteBranch?: DeleteBranchPart) {
    const request: Extract<GGL.RequestMessage, { command: "removeWorktree" }> = {
      command: "removeWorktree",
      repo: this.currentRepo,
      path: holder.path,
      force: false,
      unlock: holder.locked !== null
    };
    if (deleteBranch !== undefined) request.deleteBranch = deleteBranch;
    if (holder.prunable !== null) {
      this.sendRemoveWorktree(request);
      return;
    }
    const requestId = this.createRequestId();
    this.pendingWorktreeRemoval = { requestId, request };
    sendMessage({
      command: "worktreeChanges",
      repo: this.currentRepo,
      path: holder.path,
      requestId
    });
    showActionRunningDialog(l10n.statusCheckingWorktree);
  }
  private sendRemoveWorktree(request: Extract<GGL.RequestMessage, { command: "removeWorktree" }>) {
    sendMessage(request);
    showActionRunningDialog(l10n.statusRemovingWorktree);
  }
  /** Asks for the uncommitted changes of the popup's worktrees, when it opens. */
  private requestWorktreeStatus(paths: string[]) {
    const requestId = this.createRequestId();
    this.pendingWorktreeStatus = { requestId, repo: this.currentRepo };
    sendMessage({ command: "worktreeStatus", repo: this.currentRepo, paths, requestId });
  }
  private forgetWorktreeChangeStatuses() {
    this.worktreeChangeStatuses.clear();
    this.pendingWorktreeChangeStatus = null;
    this.worktreeChangeStatusQueued = false;
  }
  /**
   * A page with the remembered statuses' rows in it. With the setting off
   * the rows are taken out and nothing is asked, so an ordinary refresh
   * stays exactly as before.
   */
  private pageWithWorktreeRows(commits: GitCommitNode[]): GitCommitNode[] {
    if (!this.config.showWorktreeChanges) {
      return commits.filter((commit) => commit.worktreeChanges === undefined);
    }
    return withWorktreeRows(
      commits,
      this.gitWorktrees,
      this.worktreeChangeStatuses,
      l10n.uncommittedChanges
    );
  }
  /**
   * Asks for the other worktrees' statuses after the graph is on the
   * screen, so the graph never waits for a `git status` per worktree. One
   * read at a time: a refresh landing meanwhile queues exactly one more,
   * however many arrive.
   */
  private requestWorktreeChangeStatuses() {
    if (!this.config.showWorktreeChanges || this.currentRepo === "") return;
    if (this.pendingWorktreeChangeStatus !== null) {
      this.worktreeChangeStatusQueued = true;
      return;
    }
    const paths = statusCandidates(this.gitWorktrees).map((worktree) => worktree.path);
    if (paths.length === 0) {
      if (this.worktreeChangeStatuses.size > 0) this.applyWorktreeChangeStatuses({});
      return;
    }
    const requestId = this.createRequestId();
    this.pendingWorktreeChangeStatus = { requestId, repo: this.currentRepo };
    sendMessage({ command: "worktreeStatus", repo: this.currentRepo, paths, requestId });
  }
  public loadWorktreeStatus(msg: Extract<GGL.ResponseMessage, { command: "worktreeStatus" }>) {
    const popupPending = this.pendingWorktreeStatus;
    const rowsPending = this.pendingWorktreeChangeStatus;
    const fromPopup = popupPending?.requestId === msg.requestId && popupPending.repo === msg.repo;
    const fromRows = rowsPending?.requestId === msg.requestId && rowsPending.repo === msg.repo;
    if (!fromPopup && !fromRows) return;
    if (fromPopup) {
      this.pendingWorktreeStatus = null;
      this.worktreePopup.setChanges(msg.statuses);
    }
    if (fromRows) this.pendingWorktreeChangeStatus = null;
    // The popup's answer is the same data, so it fills the rows too. An
    // answer for a repository that is no longer shown fills nothing.
    if (msg.repo === this.currentRepo) this.applyWorktreeChangeStatuses(msg.statuses);
    if (fromRows && this.worktreeChangeStatusQueued) {
      this.worktreeChangeStatusQueued = false;
      this.requestWorktreeChangeStatuses();
    }
  }
  /**
   * Takes a status answer into the page as quietly as it can: the same rows
   * with the same counts draw nothing, changed counts rewrite only those
   * rows' text, and only a row arriving, leaving or moving redraws.
   * `isSameCommitNode` never looks at the message, so the counts are
   * compared here.
   */
  private applyWorktreeChangeStatuses(statuses: Record<string, WorktreeChangeStatus>) {
    this.worktreeChangeStatuses = new Map(Object.entries(statuses));
    if (!this.config.showWorktreeChanges || this.commits.length === 0 || !this.isTableMounted()) {
      return;
    }
    const nextPage = this.pageWithWorktreeRows(this.commits);
    const sameRows =
      nextPage.length === this.commits.length &&
      nextPage.every((commit, index) => commit.hash === this.commits[index].hash);
    if (!sameRows) {
      this.replaceCommitPage(nextPage);
      return;
    }
    let changed = false;
    for (let index = 0; index < nextPage.length; index++) {
      const next = nextPage[index];
      const current = this.commits[index];
      if (next.worktreeChanges === undefined) continue;
      if (
        next.message === current.message &&
        next.worktreeChanges.count === current.worktreeChanges?.count &&
        next.worktreeChanges.truncated === current.worktreeChanges?.truncated
      ) {
        continue;
      }
      this.commits[index] = next;
      changed = true;
      const text = this.findWorktreeChangesRow(next.worktreeChanges.path)?.querySelector(
        ".worktreeChangesMessage"
      );
      if (text) text.textContent = next.message;
    }
    if (changed) this.saveState();
  }
  /**
   * Swaps the shown page for `nextPage` and keeps the view still: a row that
   * appears above the visible part pushes everything down by its height, so
   * the first visible row is remembered before the draw and scrolled back
   * to where it was after it.
   */
  private replaceCommitPage(nextPage: GitCommitNode[]) {
    const anchor = this.firstVisibleRowAnchor();
    const activeFindHash = this.getActiveFindHash();
    this.commits = nextPage;
    this.drawCommitPage(activeFindHash);
    this.restoreRowAnchor(anchor);
  }
  private firstVisibleRowAnchor(): { hash: string; top: number } | null {
    const rows = this.tableElem.querySelectorAll<HTMLElement>("tr[data-hash]");
    for (const row of rows) {
      const rect = row.getBoundingClientRect();
      if (rect.bottom <= 0) continue;
      const hash = row.dataset.hash;
      return hash === undefined ? null : { hash, top: rect.top };
    }
    return null;
  }
  private restoreRowAnchor(anchor: { hash: string; top: number } | null) {
    if (anchor === null) return;
    const rows = this.tableElem.querySelectorAll<HTMLElement>("tr[data-hash]");
    for (const row of rows) {
      if (row.dataset.hash !== anchor.hash) continue;
      const delta = row.getBoundingClientRect().top - anchor.top;
      if (delta !== 0) window.scrollBy(0, delta);
      return;
    }
  }
  /** The rendered row of one worktree's changes, by the path its row carries. */
  private findWorktreeChangesRow(worktreePath: string): HTMLElement | null {
    const rows = document.getElementsByClassName(
      "worktreeChangesRow"
    ) as HTMLCollectionOf<HTMLElement>;
    for (const row of rows) {
      if (row.dataset.worktreePath === worktreePath) return row;
    }
    return null;
  }
  public loadWorktreeChanges(msg: Extract<GGL.ResponseMessage, { command: "worktreeChanges" }>) {
    const pending = this.pendingWorktreeRemoval;
    if (pending?.requestId !== msg.requestId) return;
    this.pendingWorktreeRemoval = null;
    // A failed read still removes without force: Git refuses a worktree with
    // local changes, so nothing is deleted unconfirmed.
    if (msg.error !== null || msg.files.length === 0) {
      this.sendRemoveWorktree(pending.request);
      return;
    }
    hideDialog();
    const target = `<b><i>${escapeHtml(msg.path)}</i></b>`;
    const question = l10n.dialogRemoveWorktreeForce.replace("{0}", () => target);
    const list: DialogInput = msg.truncated
      ? { type: "list", items: msg.files, note: l10n.dialogRemoveWorktreeMoreFiles }
      : { type: "list", items: msg.files };
    showFormDialog(
      question,
      [list],
      l10n.dialogRemoveWorktreeForceSubmit,
      () => this.sendRemoveWorktree({ ...pending.request, force: true }),
      null
    );
  }
  /** A button of the Worktrees popup's row (W30): each goes through the flow that owns it. */
  private handleWorktreeRowAction(action: WorktreeRowAction, worktree: GitWorktree) {
    const base = { repo: this.currentRepo, path: worktree.path };
    switch (action) {
      case "openNewWindow":
        sendMessage({ command: "openWorktree", ...base, newWindow: true });
        break;
      case "openHere":
        sendMessage({ command: "openWorktree", ...base, newWindow: false });
        break;
      case "switchGraph":
        sendMessage({ command: "switchGraphToWorktree", ...base });
        break;
      case "copyPath":
        sendMessage({ command: "copyToClipboard", type: "Worktree Path", data: worktree.path });
        break;
      case "lock":
        this.lockWorktreeAction(worktree);
        break;
      case "unlock":
        sendMessage({ command: "unlockWorktree", ...base });
        break;
      case "move":
        this.moveWorktreeAction(worktree);
        break;
      case "repair":
        this.repairWorktreeAction(worktree);
        break;
      case "removeStale":
        this.removeWorktreeAction(worktree);
        break;
      case "remove":
        this.confirmRemoveWorktree(worktree);
        break;
    }
  }
  /** Removing a worktree with files asks first; W21's flow then reads its local changes. */
  private confirmRemoveWorktree(worktree: GitWorktree) {
    const message = l10n.dialogRemoveWorktreeConfirm.replace(
      "{0}",
      () => `<b><i>${escapeHtml(worktree.path)}</i></b>`
    );
    // A form dialog without inputs, so the button names its action like
    // every other worktree dialog instead of a bare "Yes".
    showFormDialog(
      `${message} ${this.removeLockedNote(worktree)}`.trim(),
      [],
      l10n.worktreeRemove,
      () => this.removeWorktreeAction(worktree),
      null
    );
  }
  /** What the removal says about a lock: it is lifted first, never forced. */
  private removeLockedNote(worktree: GitWorktree): string {
    if (worktree.locked === null) return "";
    const reason = worktree.locked.reason;
    if (reason === "") return l10n.dialogRemoveWorktreeLockedNote;
    return l10n.dialogDeleteBranchLockedNote.replace("{0}", () => escapeHtml(reason));
  }
  /**
   * Lock Worktree… (W23): an optional reason, which Git records and the list
   * shows. An empty reason locks without one.
   */
  private lockWorktreeAction(worktree: GitWorktree) {
    showFormDialog(
      l10n.dialogLockWorktreeMessage.replace(
        "{0}",
        () => `<b><i>${escapeHtml(worktree.path)}</i></b>`
      ),
      [
        {
          type: "text",
          name: l10n.dialogCreateWorktreeLockReason,
          default: "",
          placeholder: l10n.dialogAddTagOptional
        }
      ],
      l10n.dialogLockWorktreeSubmit,
      (values) => {
        sendMessage({
          command: "lockWorktree",
          repo: this.currentRepo,
          path: worktree.path,
          reason: values[0].trim()
        });
      },
      null
    );
  }
  /**
   * Move Worktree… (W23): the new folder must not exist yet, and Git moves the
   * folder and its record. A locked worktree is never moved from here: the
   * dialog says why and offers the Unlock that comes first.
   */
  private moveWorktreeAction(worktree: GitWorktree) {
    if (worktree.locked !== null) {
      this.offerUnlockBeforeMove(worktree);
      return;
    }
    showFormDialog(
      l10n.dialogMoveWorktreeMessage.replace(
        "{0}",
        () => `<b><i>${escapeHtml(worktree.path)}</i></b>`
      ),
      [
        {
          // Browse picks the folder to move into and keeps this folder's
          // name, because the move target must not exist yet; the field
          // stays editable, so a move can still rename.
          type: "folder",
          name: l10n.dialogMoveWorktreeFolder,
          default: "",
          required: true,
          pickPurpose: "moveWorktree",
          keepFolderName: worktreeFolderName(worktree.path)
        }
      ],
      l10n.dialogMoveWorktreeSubmit,
      (values) => {
        sendMessage({
          command: "moveWorktree",
          repo: this.currentRepo,
          path: worktree.path,
          newPath: values[0].trim()
        });
      },
      null
    );
  }
  private offerUnlockBeforeMove(worktree: GitWorktree) {
    const reason = worktree.locked?.reason ?? "";
    const target = `<b><i>${escapeHtml(worktree.path)}</i></b>`;
    const message =
      reason === ""
        ? l10n.dialogMoveWorktreeLockedNoReason.replace("{0}", () => target)
        : l10n.dialogMoveWorktreeLocked
            .replace("{1}", () => escapeHtml(reason))
            .replace("{0}", () => target);
    showFormDialog(
      message,
      [],
      l10n.worktreeUnlock,
      () => sendMessage({ command: "unlockWorktree", repo: this.currentRepo, path: worktree.path }),
      null
    );
  }
  private repairWorktreeAction(worktree: GitWorktree) {
    sendMessage({
      command: "repairWorktree",
      repo: this.currentRepo,
      path: worktree.path,
      newPath: null
    });
  }
  /** The branch's worktree gets the Lock, Unlock, Move and Remove items the popup's row offers (W23, #83). */
  /** Lock or Unlock, Move and Remove for the worktree that has the branch, when its folder exists. */
  private worktreeLifecycleItems(refName: string): ContextMenuItem[] {
    const holder = this.worktreePathsFor(refName)
      .map((path) => this.worktreeAtPath(path))
      .find((worktree): worktree is GitWorktree => worktree !== null && worktree.prunable === null);
    if (holder === undefined) return [];
    return this.liveWorktreeLifecycleItems(holder);
  }
  private liveWorktreeLifecycleItems(worktree: GitWorktree): ContextMenuItem[] {
    const items: ContextMenuItem[] = lifecycleRowActions(worktree).map((action) => ({
      title: this.worktreeLifecycleTitle(action),
      onClick: () => this.handleWorktreeRowAction(action, worktree)
    }));
    if (!worktree.isMain && !worktree.isCurrent) {
      items.push({
        title: l10n.removeWorktree + ELLIPSIS,
        onClick: () => this.confirmRemoveWorktree(worktree)
      });
    }
    return items;
  }
  private buildWorktreeHeadContextMenu(worktree: GitWorktree): ContextMenuElement[] {
    const items: ContextMenuElement[] =
      worktree.prunable !== null
        ? [
            {
              title: l10n.removeStaleWorktree,
              onClick: () => this.removeWorktreeAction(worktree)
            },
            {
              title: l10n.repairWorktree + ELLIPSIS,
              onClick: () => this.repairWorktreeAction(worktree)
            }
          ]
        : [
            ...(worktree.isCurrent
              ? []
              : [
                  {
                    title: l10n.openWorktree + ELLIPSIS,
                    onClick: () => this.openWorktreeAtPathAction(worktree.path)
                  }
                ]),
            ...this.liveWorktreeLifecycleItems(worktree)
          ];
    if (this.staleWorktrees().length > 0) {
      items.push(null, {
        title: l10n.pruneWorktrees + ELLIPSIS,
        onClick: () => this.showPruneWorktreesDialog()
      });
    }
    return items;
  }
  private worktreeLifecycleTitle(action: WorktreeRowAction): string {
    if (action === "lock") return l10n.worktreeLock + ELLIPSIS;
    if (action === "move") return l10n.worktreeMove + ELLIPSIS;
    return l10n.worktreeUnlock;
  }
  /** The popup's footer: Create Worktree… from HEAD (W22) and Prune Stale Worktrees… (W21). */
  private handleWorktreeFooterAction(action: WorktreeFooterAction) {
    if (action === "prune") {
      this.showPruneWorktreesDialog();
      return;
    }
    const onBranch = this.gitBranchHead !== null;
    this.showCreateWorktreeDialog(
      {
        label: "HEAD",
        startPoint: "HEAD",
        folderName: this.gitBranchHead ?? "head",
        branch: null,
        newBranchName: "",
        mode: onBranch ? "new" : "detach"
      },
      null
    );
  }
  /** The entries `git worktree prune` removes: folder gone, not locked. */
  private staleWorktrees(): GitWorktree[] {
    return this.gitWorktrees.filter(
      (worktree) => worktree.prunable !== null && worktree.locked === null
    );
  }
  /**
   * The Command Palette's Prune Stale Worktrees (W31) opens the same preview
   * as the branch menu, but says so when there is nothing stale: the menu
   * only offers the item when a stale entry exists, the palette cannot know.
   */
  public showPruneWorktrees() {
    if (this.staleWorktrees().length === 0) {
      showErrorDialog(l10n.dialogPruneWorktreesNone, null, null);
      return;
    }
    this.showPruneWorktreesDialog();
  }
  private showPruneWorktreesDialog() {
    const stale = this.staleWorktrees();
    if (stale.length === 0) return;

    showFormDialog(
      l10n.dialogPruneWorktreesMessage,
      [{ type: "list", items: stale.map((worktree) => worktree.path) }],
      l10n.dialogPruneWorktreesSubmit,
      () => {
        sendMessage({ command: "pruneWorktrees", repo: this.currentRepo });
        showActionRunningDialog(l10n.statusPruningWorktrees);
      },
      null
    );
  }
  /** Stale worktree actions for a branch, and Prune Stale Worktrees when any entry is stale. */
  private worktreeMaintenanceItems(refName: string): ContextMenuItem[] {
    const holder = this.worktreePathsFor(refName)
      .map((path) => this.worktreeAtPath(path))
      .find((worktree) => worktree?.prunable != null);
    const items: ContextMenuItem[] = [];
    if (holder !== undefined && holder !== null) {
      items.push(
        {
          title: l10n.removeStaleWorktree,
          onClick: () => this.removeWorktreeAction(holder)
        },
        {
          title: l10n.repairWorktree + ELLIPSIS,
          onClick: () => this.repairWorktreeAction(holder)
        }
      );
    }
    if (this.staleWorktrees().length > 0) {
      items.push({
        title: l10n.pruneWorktrees + ELLIPSIS,
        onClick: () => this.showPruneWorktreesDialog()
      });
    }
    return items;
  }
  private showPushBranchDialog(refName: string) {
    const remoteNames = this.getRemoteNames();
    if (remoteNames.length === 0) return;

    // The defaults depend on what Git knows about the branch, so the dialog opens
    // when that answer arrives (see loadBranchPushDefaults).
    const requestId = this.createRequestId();
    this.pendingPushBranchDialog = { requestId, refName, remoteNames };
    sendMessage({
      command: "branchPushDefaults",
      repo: this.currentRepo,
      branch: refName,
      requestId
    });
  }
  /**
   * Opens the Push Branch dialog from the branch's upstream and push remote. A
   * failed read arrives as two nulls, which keeps today's defaults: the
   * `origin` remote, and Set upstream checked.
   */
  public loadBranchPushDefaults(
    requestId: number,
    defaults: { upstreamRemote: string | null; pushRemote: string | null }
  ) {
    const pending = this.pendingPushBranchDialog;
    if (pending?.requestId !== requestId) return;
    this.pendingPushBranchDialog = null;
    this.openPushBranchDialog(pending.refName, pending.remoteNames, defaults);
  }
  private openPushBranchDialog(
    refName: string,
    remoteNames: string[],
    defaults: { upstreamRemote: string | null; pushRemote: string | null }
  ) {
    const defaultRemote = this.pushBranchDefaultRemote(remoteNames, defaults);
    const inputs: DialogInput[] = [
      ...this.remoteCheckboxInputs(remoteNames, defaultRemote),
      // Git's `-u` changes tracking, so it is pre-checked only for a branch that
      // has no upstream yet: a first push is when tracking is usually wanted.
      {
        type: "checkbox",
        name: l10n.dialogPushBranchSetUpstream,
        value: defaults.upstreamRemote === null
      },
      ...this.pushOptionInputs()
    ];

    showFormDialog(
      l10n.dialogPushBranchConfirm.replace("{0}", `<b><i>${escapeHtml(refName)}</i></b>`),
      inputs,
      l10n.dialogPushBranchSubmit,
      (values) => {
        const { remotes, noVerify, mode, afterRemotes } = this.parsePushDialogValues(
          remoteNames,
          inputs,
          values
        );
        if (remotes.length === 0) {
          showErrorDialog(l10n.dialogPushBranchNoRemoteSelected, null, null);
          return;
        }

        sendMessage({
          command: "pushBranch",
          repo: this.currentRepo,
          branchName: refName,
          // The backend sets upstream on the first remote only.
          remotes: afterRemotes ? this.remotesUpstreamFirst(remotes, defaultRemote) : remotes,
          setUpstream: afterRemotes,
          noVerify,
          mode
        });
        showActionRunningDialog(l10n.statusPushingBranch);
      },
      null
    );
  }
  private showUpdateBranchFromUpstreamDialog(refName: string) {
    if (this.otherWorktreePath(refName) !== null) {
      this.openWorktreeAction(refName);
      return;
    }
    showFormDialog(
      l10n.dialogUpdateBranchFromUpstreamConfirm.replace(
        "{0}",
        `<b><i>${escapeHtml(refName)}</i></b>`
      ),
      [{ type: "checkbox", name: l10n.dialogUpdateBranchForce, value: false }],
      l10n.dialogUpdateBranchSubmit,
      (values) => {
        sendMessage({
          command: "updateBranchFromUpstream",
          repo: this.currentRepo,
          branchName: refName,
          force: values[0] === "checked"
        });
        showActionRunningDialog(l10n.statusUpdatingBranch);
      },
      null
    );
  }
  private showDeleteRemoteBranchDialog(remote: string, branchName: string, refName: string) {
    showConfirmationDialog(
      l10n.dialogDeleteRemoteBranchConfirm.replace("{0}", `<b><i>${escapeHtml(refName)}</i></b>`),
      () => {
        sendMessage({
          command: "deleteRemoteBranch",
          repo: this.currentRepo,
          branchName,
          remote
        });
        showActionRunningDialog(l10n.statusDeletingRemoteBranch);
      },
      null
    );
  }
  /** `refName` comes without its `refs/`, as on the badge. `git svn` writes below `remotes/`. */
  private showDeleteOtherRefDialog(refName: string) {
    const warning =
      refName.startsWith("remotes/") && this.subversionRepos.has(this.currentRepo)
        ? `<br><br>${escapeHtml(l10n.dialogDeleteRefSubversion)}`
        : "";
    showConfirmationDialog(
      l10n.dialogDeleteRefConfirm.replace("{0}", () => `<b><i>${escapeHtml(refName)}</i></b>`) +
        warning,
      () => {
        sendMessage({
          command: "deleteOtherRef",
          repo: this.currentRepo,
          refName: `refs/${refName}`
        });
        showActionRunningDialog(l10n.statusDeletingRef);
      },
      null
    );
  }
  private showFetchIntoLocalBranchDialog(remote: string, branchName: string, refName: string) {
    if (!this.hasLocalBranch(branchName) || this.gitBranchHead === branchName) {
      showErrorDialog(l10n.dialogFetchIntoLocalBranchUnavailable, null, null);
      return;
    }
    if (this.otherWorktreePath(branchName) !== null) {
      this.openWorktreeAction(branchName);
      return;
    }

    showFormDialog(
      l10n.dialogFetchIntoLocalBranchConfirm
        .replace("{0}", `<b><i>${escapeHtml(refName)}</i></b>`)
        .replace("{1}", `<b><i>${escapeHtml(branchName)}</i></b>`),
      [{ type: "checkbox", name: l10n.dialogFetchIntoLocalBranchForce, value: false }],
      l10n.dialogFetchIntoLocalBranchSubmit,
      (values) => {
        sendMessage({
          command: "fetchIntoLocalBranch",
          repo: this.currentRepo,
          remote,
          remoteBranch: branchName,
          localBranch: branchName,
          force: values[0] === "checked"
        });
        showActionRunningDialog(l10n.statusFetchingBranch);
      },
      null
    );
  }
  private showPullBranchDialog(
    remote: string,
    branchName: string,
    refName: string,
    sourceElem: HTMLElement | null = null
  ) {
    showFormDialog(
      l10n.dialogPullBranchConfirm.replace("{0}", `<b><i>${escapeHtml(refName)}</i></b>`),
      [
        {
          type: "checkbox",
          name: l10n.dialogPullBranchNoFastForward,
          value: this.config.pullBranchNoFastForward
        },
        { type: "checkbox", name: l10n.dialogPullBranchSquash, value: false },
        { type: "checkbox", name: l10n.dialogPullBranchNoCommit, value: false },
        { type: "checkbox", name: l10n.dialogBypassGitHooks, value: false }
      ],
      l10n.dialogPullBranchSubmit,
      (values) => {
        sendMessage({
          command: "pullBranch",
          repo: this.currentRepo,
          remote,
          branchName,
          createNewCommit: values[0] === "checked",
          squash: values[1] === "checked",
          noCommit: values[2] === "checked",
          noVerify: values[3] === "checked"
        });
        showActionRunningDialog(l10n.statusPullingBranch);
      },
      sourceElem
    );
  }
  private getRemoteNames() {
    return this.gitRemotes.map((remote) => remote.name);
  }
  private defaultPushRemoteName(remoteNames: string[]) {
    return remoteNames.includes("origin") ? "origin" : remoteNames[0];
  }
  /**
   * The remote a Push Branch dialog pre-checks: Git's push remote, then the
   * upstream's remote, when each is one of the repository's remotes, then the
   * usual `origin`-or-first.
   */
  private pushBranchDefaultRemote(
    remoteNames: string[],
    defaults: { upstreamRemote: string | null; pushRemote: string | null }
  ) {
    const known = [defaults.pushRemote, defaults.upstreamRemote].find(
      (remote) => remote !== null && remoteNames.includes(remote)
    );
    return known ?? this.defaultPushRemoteName(remoteNames);
  }
  /**
   * Lists the checked remotes with the one that takes `--set-upstream` first:
   * the pre-checked remote while it stays checked, otherwise the first checked.
   */
  private remotesUpstreamFirst(remotes: string[], defaultRemote: string) {
    const target = remotes.includes(defaultRemote) ? defaultRemote : remotes[0];
    return [target, ...remotes.filter((remote) => remote !== target)];
  }
  private pushBranchModeLabel(mode: GitPushBranchMode) {
    if (mode === "force-with-lease") return l10n.dialogPushBranchModeForceWithLease;
    if (mode === "force") return l10n.dialogPushBranchModeForce;
    return l10n.dialogPushBranchModeNormal;
  }
  private hasLocalBranch(branchName: string) {
    return this.gitBranches.includes(branchName);
  }
  private getRemotesWithBranch(branchName: string) {
    return this.getRemoteNames().filter((remote) =>
      this.gitBranches.includes(`remotes/${remote}/${branchName}`)
    );
  }
  private showMergeBranchDialog(refName: string) {
    showFormDialog(
      l10n.dialogMergeConfirm
        .replace("{0}", `<b><i>${escapeHtml(refName)}</i></b>`)
        .replace("{1}", l10n.labelCurrentBranch),
      [
        {
          type: "checkbox",
          name: l10n.dialogMergeNoFastForward,
          value: this.config.mergeNoFastForward
        },
        { type: "checkbox", name: l10n.dialogMergeSquash, value: false },
        { type: "checkbox", name: l10n.dialogMergeNoCommit, value: false },
        { type: "checkbox", name: l10n.dialogBypassGitHooks, value: false }
      ],
      l10n.dialogYesMerge,
      (values) => {
        sendMessage({
          command: "mergeBranch",
          repo: this.currentRepo,
          branchName: refName,
          createNewCommit: values[0] === "checked",
          squash: values[1] === "checked",
          noCommit: values[2] === "checked",
          noVerify: values[3] === "checked"
        });
        showActionRunningDialog(l10n.statusMergingBranch);
      },
      null
    );
  }
  private registerGitRefActivationListeners(root: Document | Element = document) {
    addListenerToClass(
      "gitRef",
      "click",
      (e: Event) => {
        if (closestHTMLElement(e.target, ".gitRef")?.classList.contains("stash")) return;
        e.stopPropagation();
      },
      root
    );
    addListenerToClass(
      "gitRef",
      "dblclick",
      (e: Event) => {
        e.stopPropagation();
        hideDialogAndContextMenu();
        const sourceElem = closestHTMLElement(e.target, ".gitRef");
        const refName = sourceElem?.dataset.name;
        if (sourceElem === null || refName === undefined) return;
        if (sourceElem.classList.contains("stash")) return;
        // An other ref is no branch to switch to; its menu creates one instead.
        if (sourceElem.classList.contains("other")) return;
        this.checkoutBranchAction(sourceElem, unescapeHtml(refName));
      },
      root
    );
  }
  private renderTableHeader() {
    return `<tr id="tableColHeaders"><th id="tableHeaderGraphCol" class="tableColHeader">${l10n.graph}</th><th class="tableColHeader">${l10n.description}</th><th class="tableColHeader">${l10n.date}</th><th class="tableColHeader">${l10n.author}</th><th class="tableColHeader">${l10n.commit}</th><th class="tableColHeader signatureCol">${l10n.signature}</th></tr>`;
  }
  private getCurrentDisplayHash() {
    return this.commits.length > 0 && this.commits[0].hash === "*" ? "*" : this.commitHead;
  }
  private renderCommitRow(
    index: number,
    currentHash: string | null,
    findMatchIndexes: Set<number>,
    activeFindCommitIndex: number,
    mutedHeadNonAncestors: Set<string>
  ) {
    const commit = this.commits[index];
    if (commit.worktreeChanges !== undefined) {
      return this.renderWorktreeChangesRow(index, commit);
    }
    if (commit.stash !== undefined) {
      return this.renderStashGraphRow(
        index,
        commit,
        findMatchIndexes,
        activeFindCommitIndex,
        mutedHeadNonAncestors.has(commit.hash)
      );
    }
    const date = getCommitDate(commit.date);
    const isHeadCommit = commit.hash === this.commitHead;
    const mutedByHeadAncestry = mutedHeadNonAncestors.has(commit.hash);
    const isMuted =
      commit.hash !== "*" &&
      ((commit.parentHashes.length > 1 && this.config.muteMergeCommits) || mutedByHeadAncestry);
    const message = this.renderCommitMessage(commit, isMuted);
    const rowAttributes = this.renderCommitRowAttributes(
      commit,
      index,
      isHeadCommit,
      findMatchIndexes,
      activeFindCommitIndex,
      mutedByHeadAncestry
    );
    // The wrapper span is unconditional — the mute styling keys off it. Only the
    // bold weight is opt-in, and it is scoped to the commit message: ref labels
    // keep regular weight whatever this setting says.
    const boldMessage = this.config.boldCheckedOutCommit && commit.hash === currentHash;
    const commitMessage = `<span class="commitMessage">${
      boldMessage ? `<b>${message}</b>` : message
    }</span>`;
    const authorTitle = escapeHtml(`${commit.author} <${commit.email}>`);
    const headDot = isHeadCommit ? '<span class="commitHeadDot"></span>' : "";

    return (
      `<tr ${rowAttributes}` +
      ` data-id="${index}" data-color="${this.graph.getVertexColor(index)}"><td></td><td>` +
      `${headDot}${this.renderCommitRefs(commit)}${this.renderWorktreeHeadRefs(commit)}${commitMessage}` +
      `</td><td title="${date.title}">${date.value}` +
      `</td><td title="${authorTitle}">${this.renderCommitAvatar(commit)}${escapeHtml(commit.author)}` +
      `</td><td title="${escapeHtml(commit.hash)}">${this.displayHash(commit.hash)}` +
      `</td>${this.renderCommitSignatureCell(commit)}</tr>`
    );
  }
  private renderCommitMessage(commit: GitCommitNode, isMuted: boolean) {
    if (!this.config.colorCommitTypes || isMuted || commit.hash === "*") {
      return escapeHtml(commit.message);
    }
    const match = COMMIT_TYPE_PREFIX_REGEX.exec(commit.message);
    if (match === null) return escapeHtml(commit.message);
    const type = match[1];
    return `<span class="commitType commitType-${type}">${type}</span>${escapeHtml(
      commit.message.slice(type.length)
    )}`;
  }
  private renderStashGraphRow(
    index: number,
    commit: GitCommitNode,
    findMatchIndexes: Set<number>,
    activeFindCommitIndex: number,
    mutedByHeadAncestry: boolean
  ) {
    // Stash rows are ordinary table rows for layout and find, but they stay
    // out of the commit selection entirely: no "commit" class (so the commit
    // context menu, ctrl+click selection, and compare never attach), a
    // read-only details open on click, and the shared stash menu on
    // right-click. The durable identity is the stash hash; the selector in
    // data-stash-ref is re-resolved by every load, never cached.
    const selector = commit.stash?.ref ?? "";
    const rowClasses = ["stashGraphRow"];
    if (mutedByHeadAncestry) rowClasses.push("mutedCommit");
    if (findMatchIndexes.has(index)) rowClasses.push("findMatch");
    if (activeFindCommitIndex === index) rowClasses.push("findMatchActive");
    const date = getCommitDate(commit.date);
    const escapedHash = escapeHtml(commit.hash);
    const escapedSelector = escapeHtml(selector);
    return (
      `<tr class="${rowClasses.join(" ")}" tabindex="0" aria-selected="false"` +
      ` data-id="${index}" data-hash="${escapedHash}"` +
      ` data-stash-ref="${escapedSelector}" data-stash-hash="${escapedHash}"` +
      ` data-color="${this.graph.getVertexColor(index)}"><td></td><td>` +
      `<span class="gitRef stash" data-name="${escapedSelector}" title="${escapedSelector}" aria-label="${escapedSelector}">${svgIcons.stash}${escapeHtml(selector.replace(/^stash/, ""))}</span>` +
      `<span class="commitMessage">${escapeHtml(commit.message)}</span>` +
      `</td><td title="${date.title}">${date.value}` +
      `</td><td></td><td title="${escapedHash}">${this.displayHash(commit.hash)}` +
      `</td>${this.renderCommitSignatureCell(commit)}</tr>`
    );
  }
  private renderWorktreeChangesRow(index: number, commit: GitCommitNode) {
    // The class is `worktreeChangesRow`, never `unsavedChanges`: the staging
    // panel and the Stash, Reset and Clean menu take the first
    // `unsavedChanges` row they find, and those commands run in the open
    // worktree — from this row, Clean would delete the open worktree's files.
    // It is not a `commit` row either, so no commit menu, selection or
    // comparison attaches. The pill names the worktree's folder, with its
    // full path as the tooltip, beside the count text.
    const changes = commit.worktreeChanges;
    if (changes === undefined) return "";
    const path = escapeHtml(changes.path);
    const name = escapeHtml(worktreeFolderName(changes.path));
    return (
      `<tr class="worktreeChangesRow" tabindex="0" aria-selected="false"` +
      ` data-id="${index}" data-hash="${escapeHtml(commit.hash)}"` +
      ` data-worktree-path="${path}" data-color="${this.graph.getVertexColor(index)}"><td></td><td>` +
      `<span class="worktreeChangesRef" title="${path}">${svgIcons.closedFolder}${name}</span>` +
      `<span class="commitMessage worktreeChangesMessage">${escapeHtml(commit.message)}</span>` +
      `</td><td></td><td></td><td></td>${this.renderCommitSignatureCell(commit)}</tr>`
    );
  }
  private renderCommitSignatureCell(commit: GitCommitNode) {
    const signature = commit.hash === "*" ? null : commit.signature;
    return `<td class="signatureCol">${this.renderCommitSignature(signature)}</td>`;
  }
  private renderCommitSignature(signature: GitCommitNode["signature"]) {
    if (signature === undefined) {
      return this.renderCommitSignatureStatus("…", "pending", l10n.signatureLoading);
    }
    if (signature === null) {
      return this.renderCommitSignatureStatus("—", "unsigned", l10n.signatureUnsigned);
    }

    const status = COMMIT_SIGNATURE_PRESENTATIONS[signature.status];
    const details = [status.label];
    if (signature.signer !== null) {
      details.push(l10n.signatureSigner.replace("{0}", signature.signer));
    }
    if (signature.key !== null) details.push(l10n.signatureKey.replace("{0}", signature.key));
    return this.renderCommitSignatureStatus(
      status.glyph,
      status.tone,
      details.join("\n"),
      details.join(". ")
    );
  }
  private renderCommitSignatureStatus(
    glyph: string,
    tone: string,
    title: string,
    ariaLabel = title
  ) {
    return `<span class="commitSignature commitSignature-${tone}" role="img" aria-label="${escapeHtml(ariaLabel)}" title="${escapeHtml(title)}">${glyph}</span>`;
  }
  private renderCommitRowAttributes(
    commit: GitCommitNode,
    index: number,
    isHeadCommit: boolean,
    findMatchIndexes: Set<number>,
    activeFindCommitIndex: number,
    mutedByHeadAncestry: boolean
  ) {
    if (commit.hash === "*") {
      return 'class="unsavedChanges" tabindex="0" aria-selected="false" data-hash="*"';
    }

    const currentAttribute = isHeadCommit ? ' aria-current="true"' : "";
    const selectedAttribute = this.selectedCommitHashes.has(commit.hash) ? "true" : "false";
    const rowClasses = ["commit"];
    const isMergeCommit = commit.parentHashes.length > 1;
    if (isMergeCommit) rowClasses.push("mergeCommit");
    if ((isMergeCommit && this.config.muteMergeCommits) || mutedByHeadAncestry) {
      rowClasses.push("mutedCommit");
    }
    if (this.selectedCommitHashes.has(commit.hash)) rowClasses.push("commitSelected");
    if (findMatchIndexes.has(index)) rowClasses.push("findMatch");
    if (activeFindCommitIndex === index) rowClasses.push("findMatchActive");
    return `class="${rowClasses.join(" ")}" tabindex="0" aria-selected="${selectedAttribute}"${currentAttribute} data-hash="${commit.hash}"`;
  }
  private loadedHeadAncestors(): Set<string> {
    const ancestors = new Set<string>();
    if (this.commitHead === null) return ancestors;
    if (typeof this.commitLookup[this.commitHead] !== "number") return ancestors;

    const stack = [this.commitHead];
    while (stack.length > 0) {
      const hash = stack.pop();
      if (hash === undefined || ancestors.has(hash)) continue;
      const commit = this.commits[this.commitLookup[hash]];
      if (commit === undefined) continue;
      ancestors.add(hash);
      stack.push(
        ...commit.parentHashes.filter(
          (parentHash) => typeof this.commitLookup[parentHash] === "number"
        )
      );
    }
    return ancestors;
  }
  private isHeadAncestor(hash: string): boolean {
    if (hash === "*" || this.commitHead === null) return false;
    return this.loadedHeadAncestors().has(hash);
  }
  private mutedCommitHashesNotInHeadAncestry() {
    const muted = new Set<string>();
    if (!this.config.muteCommitsNotAncestorsOfHead || this.commitHead === null) return muted;
    if (typeof this.commitLookup[this.commitHead] !== "number") return muted;

    const ancestors = this.loadedHeadAncestors();
    for (const commit of this.commits) {
      // A worktree change row is no ancestor of HEAD by construction, so
      // counting it here would leave it muted in every graph.
      if (
        commit.hash !== "*" &&
        commit.worktreeChanges === undefined &&
        !ancestors.has(commit.hash)
      ) {
        muted.add(commit.hash);
      }
    }
    return muted;
  }
  private renderCommitRefs(commit: GitCommitNode) {
    const items = groupCommitRefs(commit.refs, this.getRemoteNames());
    const activeIndex = items.findIndex((item) => {
      const ref = item.kind === "branch-group" ? item.local : item.ref;
      return ref.type === "head" && ref.name === this.gitBranchHead;
    });
    if (activeIndex > 0) items.unshift(items.splice(activeIndex, 1)[0]);

    return items
      .map((item) => {
        if (item.kind === "ref") return this.renderCommitRef(item.ref, item.ref.name, "");
        const active = item.local.name === this.gitBranchHead;
        const label = [item.local.name, ...item.remotes.map(({ ref }) => ref.name)].join(", ");
        const primary = this.renderCommitRef(item.local, item.local.name, " gitRefPrimary");
        const aliases = item.remotes
          .map(({ ref, remote }) => this.renderCommitRef(ref, remote, " gitRefAlias"))
          .join("");
        return (
          `<span class="gitRefGroup${active ? " active" : ""}" role="group" aria-label="${escapeHtml(label)}">` +
          `${primary}${aliases}</span>`
        );
      })
      .join("");
  }
  /**
   * The "HEAD of worktree <folder>" marker (W12) for every other worktree
   * sitting on this commit with a detached HEAD. Deliberately not a
   * `.gitRef`: no ref context menu or double-click checkout may attach to
   * it. The tooltip names the worktree's full path.
   */
  private renderWorktreeHeadRefs(commit: GitCommitNode) {
    const holders = this.gitDetachedWorktreeHeads.get(commit.hash) ?? [];
    return holders
      .map((worktree) => {
        const label = l10n.worktreeHead.replace("{0}", () => worktreeFolderName(worktree.path));
        return (
          `<span class="worktreeHeadRef" data-worktree-path="${escapeHtml(worktree.path)}" title="${escapeHtml(worktree.path)}">` +
          `${svgIcons.closedFolder}${escapeHtml(label)}</span>`
        );
      })
      .join("");
  }
  private renderCommitRef(ref: GitCommitNode["refs"][number], label: string, extraClass: string) {
    const refName = escapeHtml(ref.name);
    const refActive = ref.type === "head" && ref.name === this.gitBranchHead;
    const signed = ref.type === "tag" && ref.signed === true;
    const remoteTag = ref.type === "tag" ? this.getTagRemoteStatus(ref) : null;
    const holders =
      ref.type === "head" ? otherWorktreesHoldingBranch(this.gitWorktrees, ref.name) : [];
    const worktreeText = holders
      .map((worktree) => describeWorktreeCheckout(worktree, l10n))
      .join("; ");
    // An other ref's name drops its `refs/`; the tooltip keeps the full name.
    const titleName = ref.type === "other" ? `refs/${ref.name}` : ref.name;
    const title = escapeHtml(
      [titleName, signed ? l10n.signedTagTooltip : "", worktreeText, remoteTag?.status]
        .filter(Boolean)
        .join(" — ")
    );
    const badge = signed ? `<span class="gitRefSignedBadge">${svgIcons.verified}</span>` : "";
    const worktreeBadge =
      holders.length > 0
        ? `<span class="gitRefWorktreeBadge">${octicon("file-directory", "worktreeIcon")}</span>`
        : "";
    const primary =
      `<span class="gitRef ${ref.type}${refActive ? " active" : ""}${signed ? " signed" : ""}${holders.length > 0 ? " inWorktree" : ""}${extraClass}" data-name="${refName}" title="${title}">` +
      `${this.refIcon(ref.type)}${badge}${worktreeBadge}${escapeHtml(label)}</span>`;
    if (!remoteTag?.remotes.length) return primary;
    const aliases = remoteTag.remotes
      .map(
        (remote) =>
          `<span class="gitRef tag gitRefAlias" data-name="${refName}" title="${title}">${escapeHtml(remote)}</span>`
      )
      .join("");
    return `<span class="gitRefGroup" role="group" aria-label="${title}">${primary}${aliases}</span>`;
  }
  private getTagRemoteStatus(ref: GitCommitNode["refs"][number]) {
    // No remotes, nothing to be "not found on": show no status at all.
    const mode = this.config.showTagRemotes;
    if (mode === "off" || this.gitRemotes.length === 0) return null;
    if (mode === "origin") return this.getOriginTagStatus(ref);
    const result = this.remoteTagsRepo === this.currentRepo ? this.remoteTagsResult : null;
    if (result === null) return null;
    const tag = result.tags[ref.name];
    const known = tag?.hash === ref.hash;
    // A tag the snapshot predates waits for the reply already on its way.
    if (!known && result.error === null && this.remoteTagsRequestId !== null) return null;
    const remotes = known ? tag.remotes : [];
    const unavailable = result.error !== null || result.unavailableRemotes.length > 0 || !known;
    let status = unavailable ? l10n.tagRemotesUnavailable : l10n.tagNotOnRemotes;
    if (remotes.length > 0) {
      // A replacer function: `$&` and friends in a remote's name stay literal.
      status = l10n.tagOnRemotes.replace("{0}", () => remotes.join(", "));
      if (unavailable) status += `. ${l10n.tagRemotesUnavailable}`;
    }
    return { remotes, status };
  }
  /** The single-segment status of the `origin` mode; none without an `origin` remote. */
  private getOriginTagStatus(ref: GitCommitNode["refs"][number]) {
    if (!this.gitRemotes.some((remote) => remote.name === "origin")) return null;
    const result = this.remoteTagsRepo === this.currentRepo ? this.remoteTagsResult : null;
    if (result === null) return null;
    const tag = result.tags[ref.name];
    const known = tag?.hash === ref.hash;
    if (!known && result.error === null && this.remoteTagsRequestId !== null) return null;
    const onOrigin = known && tag.remotes.includes("origin");
    const unavailable = result.error !== null || result.unavailableRemotes.length > 0 || !known;
    if (onOrigin) return { remotes: ["origin"], status: l10n.tagOnOrigin };
    return { remotes: [], status: unavailable ? l10n.tagOriginUnavailable : l10n.tagNotOnOrigin };
  }
  private refIcon(type: GitCommitNode["refs"][number]["type"]) {
    if (type === "tag") return svgIcons.tag;
    return type === "other" ? svgIcons.bookmark : svgIcons.branch;
  }
  private renderCommitAvatar(commit: GitCommitNode) {
    if (!this.config.fetchAvatars) return "";

    const avatarImage = this.avatars[commit.email];
    const imageHtml =
      typeof avatarImage === "string" ? `<img class="avatarImg" src="${avatarImage}">` : "";
    return `<span class="avatar" data-email="${escapeHtml(commit.email)}">${imageHtml}</span>`;
  }
  private renderLoadMoreFooter() {
    const loadMoreHtml = this.moreCommitsAvailable
      ? `<div id="loadMoreCommitsBtn" class="roundedBtn">${l10n.loadMore}</div>`
      : "";
    this.footerElem.innerHTML = loadMoreHtml;

    const loadMoreCommitsBtn = document.getElementById("loadMoreCommitsBtn");
    loadMoreCommitsBtn?.addEventListener("click", () => this.loadMoreCommits(loadMoreCommitsBtn));
  }
  private renderStashSection() {
    // The stash list mounts inside #topBar, between the status strip and the
    // toolbar. It scrolls out of view under #topBar's negative sticky top, so
    // the toolbar and the table's column headers keep that space without
    // changing the page height.
    //
    // #topBar's sticky offset and --ngg-sticky-top are computed from its
    // height and #controls's offsetTop. A list that appears, disappears, or
    // changes height therefore changes that offset, and the ResizeObserver on
    // #topBar only reacts on a later frame — long enough for the header to
    // visibly detach. Every path through here publishes the offset
    // synchronously instead, the same fix the find widget needed (Phase 12).
    const slot = document.getElementById("stashListSlot");
    if (slot === null) return;
    const stashHtml = this.renderStashList();
    if (slot.innerHTML === stashHtml) return;

    slot.innerHTML = stashHtml;
    this.publishTopBarHeight();
    if (stashHtml === "") return;

    this.registerStashContextMenuListener();
    this.registerStashActivationListeners();
  }
  private clearStashSection() {
    const slot = document.getElementById("stashListSlot");
    if (slot === null || slot.innerHTML === "") return;
    slot.innerHTML = "";
    this.publishTopBarHeight();
  }
  private renderStashList() {
    if (
      !this.getShowStashes() ||
      this.config.stashDisplay === "graph" ||
      this.gitStashes.length === 0
    )
      return "";

    const rows = this.gitStashes
      .map((stash) => {
        const date = stash.date === null ? null : getCommitDate(stash.date);
        const dateHtml =
          date === null ? "" : `<span class="stashDate" title="${date.title}">${date.value}</span>`;
        return (
          `<div class="stashRow" tabindex="0" data-stash-ref="${escapeHtml(
            stash.ref
          )}" data-stash-hash="${escapeHtml(stash.hash)}">` +
          `<span class="stashRef">${escapeHtml(stash.ref)}</span>` +
          `<span class="stashMessage">${escapeHtml(stash.message)}</span>` +
          `${dateHtml}</div>`
        );
      })
      .join("");

    return `<section id="stashList" aria-label="${l10n.labelStashes}"><div class="stashListHeader">${l10n.labelStashes}</div>${rows}</section>`;
  }
  private registerStashContextMenuListener() {
    addListenerToClass("stashRow", "contextmenu", (e: Event) => {
      e.stopPropagation();
      const sourceElem = closestHTMLElement(e.target, ".stashRow");
      const selector = sourceElem?.dataset.stashRef;
      const hash = sourceElem?.dataset.stashHash;
      if (sourceElem === null || selector === undefined || hash === undefined) return;
      showContextMenu(
        e as MouseEvent,
        this.buildStashContextMenu(unescapeHtml(selector), unescapeHtml(hash), sourceElem),
        sourceElem
      );
    });
  }
  private registerStashActivationListeners() {
    addListenerToClass("stashRow", "keydown", (e: Event) => {
      const keyboardEvent = e as KeyboardEvent;
      if (keyboardEvent.key !== "Enter" && keyboardEvent.key !== " ") return;
      keyboardEvent.preventDefault();
      const sourceElem = closestHTMLElement(e.target, ".stashRow");
      sourceElem?.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true }));
    });
  }
  private buildStashContextMenu(
    selector: string,
    hash: string,
    sourceElem: HTMLElement
  ): ContextMenuElement[] {
    return [
      this.isContextMenuActionVisible("stash", "apply")
        ? {
            title: l10n.applyStash + ELLIPSIS,
            onClick: () => this.showApplyStashDialog(selector, sourceElem)
          }
        : undefined,
      this.isContextMenuActionVisible("stash", "createBranch")
        ? {
            title: l10n.branchFromStash + ELLIPSIS,
            onClick: () => this.showBranchFromStashDialog(selector, sourceElem)
          }
        : undefined,
      this.isContextMenuActionVisible("stash", "pop")
        ? {
            title: l10n.popStash + ELLIPSIS,
            onClick: () => this.showPopStashDialog(selector, sourceElem)
          }
        : undefined,
      this.isContextMenuActionVisible("stash", "drop")
        ? {
            title: l10n.dropStash + ELLIPSIS,
            onClick: () => this.showDropStashDialog(selector, sourceElem)
          }
        : undefined,
      null,
      this.isContextMenuActionVisible("stash", "copyName")
        ? {
            title: l10n.copyStashName,
            onClick: () => {
              sendMessage({ command: "copyToClipboard", type: "Stash Name", data: selector });
            }
          }
        : undefined,
      this.isContextMenuActionVisible("stash", "copyHash")
        ? {
            title: l10n.copyStashHash,
            onClick: () => {
              sendMessage({ command: "copyToClipboard", type: "Stash Hash", data: hash });
            }
          }
        : undefined
    ];
  }
  private showApplyStashDialog(selector: string, sourceElem: HTMLElement) {
    this.showStashIndexDialog(
      l10n.dialogApplyStashConfirm,
      selector,
      l10n.dialogApplyStashSubmit,
      "applyStash",
      l10n.statusApplyingStash,
      sourceElem
    );
  }
  private showPopStashDialog(selector: string, sourceElem: HTMLElement) {
    this.showStashIndexDialog(
      l10n.dialogPopStashConfirm,
      selector,
      l10n.dialogPopStashSubmit,
      "popStash",
      l10n.statusPoppingStash,
      sourceElem
    );
  }
  private showStashIndexDialog(
    titleTemplate: string,
    selector: string,
    actionName: string,
    command: "applyStash" | "popStash",
    statusText: string,
    sourceElem: HTMLElement
  ) {
    showFormDialog(
      titleTemplate.replace("{0}", `<b><i>${escapeHtml(selector)}</i></b>`),
      [{ type: "checkbox", name: l10n.dialogStashReinstateIndex, value: false }],
      actionName,
      (values) => {
        sendMessage({
          command,
          repo: this.currentRepo,
          selector,
          reinstateIndex: values[0] === "checked"
        });
        showActionRunningDialog(statusText);
      },
      sourceElem
    );
  }
  /**
   * Branch from a stash. This carries the same "Check out" checkbox as the
   * other create-branch dialogs, locked on: `git stash branch` creates *and*
   * checks out the new branch with no way to opt out (verified against git
   * 2.55). Showing the real control in its forced state, with the reason on
   * hover, beats both a silently missing checkbox and a paragraph of prose —
   * the user sees the same row in the same place and learns why it will not
   * move. This is the standing pattern for any forced setting; see the
   * locked-control rule in the styling guide.
   */
  private showBranchFromStashDialog(selector: string, sourceElem: HTMLElement) {
    showFormDialog(
      l10n.dialogBranchFromStashTitle.replace("{0}", `<b><i>${escapeHtml(selector)}</i></b>`),
      [
        { type: "text-ref", name: "", default: "" },
        {
          type: "checkbox" as const,
          name: l10n.dialogCreateBranchCheckout,
          value: true,
          lock: { reason: l10n.dialogBranchFromStashCheckoutLocked }
        }
      ],
      l10n.dialogBranchFromStashSubmit,
      (values) => {
        sendMessage({
          command: "branchFromStash",
          repo: this.currentRepo,
          selector,
          branchName: values[0]
        });
        showActionRunningDialog(l10n.statusCreatingBranch);
      },
      sourceElem
    );
  }
  private showDropStashDialog(selector: string, sourceElem: HTMLElement) {
    showConfirmationDialog(
      l10n.dialogDropStashConfirm.replace("{0}", `<b><i>${escapeHtml(selector)}</i></b>`),
      () => {
        sendMessage({
          command: "dropStash",
          repo: this.currentRepo,
          selector
        });
        showActionRunningDialog(l10n.statusDroppingStash);
      },
      sourceElem
    );
  }
  private loadMoreCommits(loadMoreCommitsBtn: HTMLElement, keepCommitDetails = false) {
    if (loadMoreCommitsBtn.parentElement === null) return;

    loadMoreCommitsBtn.parentElement.innerHTML = `<h2 id="loadingHeader">${svgIcons.loading}${l10n.loading}</h2>`;
    setStatusStrip("loading", l10n.statusLoadingMore);
    this.maxCommits += this.config.loadMoreCommits;
    if (!keepCommitDetails) this.hideCommitDetails();
    this.saveState();
    this.requestLoadCommits(true, () => {});
  }
  private restoreExpandedCommit() {
    if (this.expandedCommit === null) return;

    const elem = this.findExpandedCommitElement(this.expandedCommit.hash);
    if (elem === null) {
      this.expandedCommit = null;
      this.saveState();
      return;
    }

    const id = elem.dataset.id;
    if (id === undefined) return;
    this.expandedCommit.id = Number.parseInt(id, 10);
    this.expandedCommit.srcElem = elem;
    this.saveState();
    // Redrawing details that are already open never moves the viewport; only
    // the reply to the click that opened them scrolls them into view.
    if (this.expandedCommit.commitDetails !== null && this.expandedCommit.fileTree !== null) {
      this.showCommitDetails(
        this.expandedCommit.commitDetails,
        this.expandedCommit.fileTree,
        false
      );
      return;
    }
    // Still waiting for that reply: ask again with the same kind of request,
    // keeping a comparison a comparison, and let the reply scroll as it would.
    this.pendingExpandedDetailsRefresh = false;
    this.requestExpandedCommitDetails(this.expandedCommit);
  }
  private registerStashGraphRowListeners() {
    addListenerToClass("stashGraphRow", "click", (e: Event) => {
      const row = closestHTMLElement(e.target, ".stashGraphRow");
      const hash = row?.dataset.hash;
      if (row === null || hash === undefined) return;
      this.clearCommitSelection();
      this.toggleCommitDetails(row, hash);
    });
    addListenerToClass("stashGraphRow", "keydown", (e: Event) => {
      if (!(e instanceof KeyboardEvent) || (e.key !== "Enter" && e.key !== " ")) return;
      const row = closestHTMLElement(e.target, ".stashGraphRow");
      const hash = row?.dataset.hash;
      if (row === null || hash === undefined) return;
      e.preventDefault();
      this.clearCommitSelection();
      this.toggleCommitDetails(row, hash);
    });
    addListenerToClass("stashGraphRow", "contextmenu", (e: Event) => {
      e.stopPropagation();
      const row = closestHTMLElement(e.target, ".stashGraphRow");
      const selector = row?.dataset.stashRef;
      const hash = row?.dataset.hash;
      if (row === null || selector === undefined || hash === undefined) return;
      showContextMenu(e as MouseEvent, this.buildStashContextMenu(selector, hash, row), row);
    });
  }
  /**
   * A worktree change row's menu: only ways to go to that worktree. Nothing
   * here stages, stashes, resets or cleans — those stay with the open
   * worktree's own row, and "Switch Graph" is how this one becomes it.
   * A plain click and Enter or Space show the row's files instead (WT3),
   * still without staging anything; a modified click does nothing, so the
   * row can never enter a commit selection.
   */
  private registerWorktreeChangesRowListeners() {
    addListenerToClass("worktreeChangesRow", "contextmenu", (e: Event) => {
      e.stopPropagation();
      const row = closestHTMLElement(e.target, ".worktreeChangesRow");
      if (row === null) return;
      this.showWorktreeChangesRowMenu(e as MouseEvent, row);
    });
    addListenerToClass("worktreeChangesRow", "click", (e: Event) => {
      e.stopPropagation();
      const mouseEvent = e as MouseEvent;
      if (mouseEvent.ctrlKey || mouseEvent.metaKey || mouseEvent.shiftKey) return;
      const row = closestHTMLElement(e.target, ".worktreeChangesRow");
      if (row === null) return;
      this.toggleWorktreeChangesRow(row);
    });
    addListenerToClass("worktreeChangesRow", "keydown", (e: Event) => {
      if (!(e instanceof KeyboardEvent) || (e.key !== "Enter" && e.key !== " ")) return;
      const row = closestHTMLElement(e.target, ".worktreeChangesRow");
      if (row === null) return;
      e.preventDefault();
      this.toggleWorktreeChangesRow(row);
    });
  }
  /** A worktree row's click opens its files, to look at only (WT3). */
  private toggleWorktreeChangesRow(row: HTMLElement) {
    const worktreePath = row.dataset.worktreePath;
    if (worktreePath === undefined) return;
    this.toggleUncommittedDetails(row, worktreePath);
  }
  private showWorktreeChangesRowMenu(event: MouseEvent, row: HTMLElement) {
    const worktreePath = row.dataset.worktreePath;
    if (worktreePath === undefined) return;
    const worktree = this.worktreeAtPath(worktreePath);
    if (worktree === null) return;
    showContextMenu(event, this.buildWorktreeChangesRowMenu(worktree), row);
  }
  private buildWorktreeChangesRowMenu(worktree: GitWorktree): ContextMenuElement[] {
    const items: [WorktreeRowAction, string][] = [
      ["openNewWindow", l10n.worktreeOpenNewWindow],
      ["openHere", l10n.worktreeOpenHere],
      ["switchGraph", l10n.worktreeSwitchGraph],
      ["copyPath", l10n.worktreeCopyPath]
    ];
    return items.map(([action, title]) => ({
      title,
      onClick: () => this.handleWorktreeRowAction(action, worktree)
    }));
  }
  /**
   * Finds a rendered row by commit hash, including stash graph rows. Commit
   * selection and compare keep using the commit-only lookup; only reveal,
   * find navigation, details keyboard stepping, and details restore reach
   * stash rows through here.
   */
  private findAnyRowByHash(hash: string): HTMLElement | null {
    const commitRow = this.findCommitRow(hash);
    if (commitRow !== null) return commitRow;
    const stashRows = document.getElementsByClassName(
      "stashGraphRow"
    ) as HTMLCollectionOf<HTMLElement>;
    for (const row of stashRows) {
      if (hash === row.dataset.hash) return row;
    }
    return null;
  }
  private findExpandedCommitElement(hash: string) {
    return this.findAnyRowByHash(hash);
  }
  private renderUncommitedChanges() {
    const row = document.getElementsByClassName("unsavedChanges")[0];
    if (row === undefined) return;
    const date = getCommitDate(this.commits[0].date);
    row.innerHTML =
      `<td></td><td><b>${escapeHtml(this.commits[0].message)}</b></td>` +
      `<td title="${date.title}">${date.value}</td><td title="* <>">*</td><td title="*">*</td>` +
      `<td class="signatureCol">${this.renderCommitSignature(null)}</td>`;
  }
  private renderShowLoading(message = l10n.statusLoadingGraph) {
    this.pendingTableRender = false;
    hideDialogAndContextMenu();
    this.refBadgePopover.close();
    document.body.classList.remove("unableToLoad");
    this.graph.clear();
    setStatusStrip("loading", message);
    this.tableElem.innerHTML = `<h2 id="loadingHeader">${svgIcons.loading}${l10n.loading}</h2>`;
    this.footerElem.innerHTML = "";
    // The stash list lives in #topBar, so clearing the table or footer does
    // not remove it; clear its slot and republish the sticky offset.
    this.clearStashSection();
  }
  private renderShowError(message: string, reason: string | null) {
    this.pendingTableRender = false;
    hideDialogAndContextMenu();
    this.refBadgePopover.close();
    document.body.classList.add("unableToLoad");
    this.graph.clear();
    setStatusStrip("error", l10n.statusError);
    this.tableElem.innerHTML =
      `<h2>${escapeHtml(message)}</h2>` +
      (reason !== null
        ? `<p class="errorReason">${escapeHtml(reason).replaceAll("\n", "<br>")}</p>`
        : "");
    this.footerElem.innerHTML = "";
    // Same as the loading path: the list is outside the table and footer.
    this.clearStashSection();
    failureScreens.show("graphLoadError");
    // Trust, the Git binary or the repository may have changed since the
    // graph opened. Reclassify the failure so startup recovery can take over.
    sendMessage({ command: "loadRepos", check: true });
  }
  private checkoutBranchAction(sourceElem: HTMLElement, refName: string) {
    if (sourceElem.classList.contains("head")) {
      this.clearCommitSelection();
      this.commitSelectionAnchorHash = null;
      sendMessage({
        command: "checkoutBranch",
        repo: this.currentRepo,
        branchName: refName,
        remoteBranch: null
      });
    } else if (sourceElem.classList.contains("remote")) {
      this.clearCommitSelection();
      this.commitSelectionAnchorHash = null;
      const suggestedName =
        parseRemoteBranchName(refName, this.getRemoteNames())?.branchName ?? refName;
      // Before `git checkout -b` can fail with "already exists", an existing
      // local branch — the suggested name, or one tracking this remote branch
      // under another name — gets the choice dialog instead (W24).
      const existing = existingLocalBranchForRemote(
        suggestedName,
        refName,
        this.gitBranches,
        this.gitUpstreams
      );
      if (existing !== null) {
        this.showExistingLocalBranchDialog(existing, refName, suggestedName, null);
        return;
      }
      const sourceName = sourceElem.dataset.name ?? refName;
      showRefInputDialog(
        l10n.dialogCreateBranchTitle.replace("{0}", `<b><i>${escapeHtml(sourceName)}</i></b>`),
        suggestedName,
        l10n.checkoutBranch,
        (newBranch) => {
          // A name edited to one that exists never reaches Git either: it
          // gets the same choices as a collision found up front.
          if (this.hasLocalBranch(newBranch)) {
            this.showExistingLocalBranchDialog(newBranch, refName, suggestedName, null);
            return;
          }
          sendMessage({
            command: "checkoutBranch",
            repo: this.currentRepo,
            branchName: newBranch,
            remoteBranch: refName
          });
        },
        null
      );
      this.bindTakenBranchNameValidation(0);
    }
  }
  /**
   * The choices for checking out a remote branch whose local branch already
   * exists (W24, decision Y14; issue #68): switch to it, switch and
   * fast-forward it to the clicked remote-tracking ref (`--ff-only`, never a
   * merge), or create a branch with another name. When the branch is already
   * checked out in this worktree, omit the no-op switch choice and promote
   * fast-forward to primary — or offer only another name when HEAD is already
   * at the clicked remote ref's commit. A branch another worktree has checked
   * out cannot be switched to here, so its choices are that worktree (W31) or
   * another name. Decided from the branch, commit, upstream and worktree data
   * already in the webview, never from Git's translated messages.
   */
  private showExistingLocalBranchDialog(
    existing: string,
    remoteRef: string,
    suggestedName: string,
    sourceElem: HTMLElement | null
  ) {
    const worktreePath = this.otherWorktreePath(existing);
    const checkedOutHere = worktreePath === null && existing === this.gitBranchHead;
    const alreadyAtRemote = checkedOutHere && this.isRemoteRefAtCommitHead(remoteRef);
    const context: ExistingBranchDialogContext = {
      existing,
      suggestedName,
      remoteRef,
      worktreePath,
      checkedOutHere,
      alreadyAtRemote
    };
    const message = existingBranchMessage(context);
    const createOther: DialogChoice = {
      label: l10n.dialogCheckoutRemoteCreateOther,
      description: l10n.dialogCheckoutRemoteCreateOtherDescription,
      icon: "git-branch",
      onClick: () =>
        this.showCheckoutRemoteOtherNameDialog(existing, remoteRef, suggestedName, sourceElem)
    };
    const choices = this.buildExistingLocalBranchChoices(context, createOther);
    showChoiceDialog(l10n.dialogCheckoutRemoteTitle, message, choices, sourceElem);
  }
  /**
   * Whether the loaded HEAD commit already carries `remoteRef`. Returns false
   * whenever HEAD or `remoteRef` is absent from the loaded commit list so the
   * dialog still offers fast-forward rather than assuming the two match.
   */
  private isRemoteRefAtCommitHead(remoteRef: string): boolean {
    if (this.commitHead === null) return false;
    const headIndex = this.commitLookup[this.commitHead];
    if (typeof headIndex !== "number") return false;
    const headCommit = this.commits[headIndex];
    if (headCommit === undefined || headCommit.stash !== undefined) return false;
    return headCommit.refs.some((ref) => ref.type === "remote" && ref.name === remoteRef);
  }
  private buildExistingLocalBranchChoices(
    context: ExistingBranchDialogContext,
    createOther: DialogChoice
  ): DialogChoice[] {
    const { existing, remoteRef, worktreePath, checkedOutHere, alreadyAtRemote } = context;
    if (worktreePath !== null) {
      return [
        {
          label: l10n.dialogOpenWorktreeSubmit,
          description: l10n.dialogCheckoutRemoteOpenWorktreeDescription,
          icon: "link-external",
          primary: true,
          onClick: () => {
            sendMessage({
              command: "openWorktree",
              repo: this.currentRepo,
              path: worktreePath,
              newWindow: true
            });
          }
        },
        createOther
      ];
    }
    if (checkedOutHere) {
      if (alreadyAtRemote) return [{ ...createOther, primary: true }];
      return [
        {
          label: l10n.dialogCheckoutRemoteFastForward,
          description: l10n.dialogCheckoutRemoteFastForwardDescription.replace(
            "{0}",
            () => remoteRef
          ),
          icon: "arrow-down",
          primary: true,
          onClick: () => {
            sendMessage({
              command: "checkoutAndFastForward",
              repo: this.currentRepo,
              branchName: existing,
              target: remoteRef,
              skipCheckout: true
            });
          }
        },
        createOther
      ];
    }
    return [
      {
        label: l10n.dialogCheckoutRemoteSwitch,
        description: l10n.dialogCheckoutRemoteSwitchDescription,
        icon: "arrow-switch",
        primary: true,
        onClick: () => {
          sendMessage({
            command: "checkoutBranch",
            repo: this.currentRepo,
            branchName: existing,
            remoteBranch: null
          });
        }
      },
      {
        label: l10n.dialogCheckoutRemoteSwitchAndFastForward,
        description: l10n.dialogCheckoutRemoteFastForwardDescription.replace(
          "{0}",
          () => remoteRef
        ),
        icon: "arrow-down",
        onClick: () => {
          sendMessage({
            command: "checkoutAndFastForward",
            repo: this.currentRepo,
            branchName: existing,
            target: remoteRef
          });
        }
      },
      createOther
    ];
  }
  /**
   * "Create a branch with another name" from the choice dialog above: the
   * same name prompt as a collision-free remote checkout, with the same
   * inline block on a taken name. The suggested name is the collision
   * itself in the same-name case, so only a tracking branch leaves it free
   * to offer as the default.
   */
  private showCheckoutRemoteOtherNameDialog(
    existing: string,
    remoteRef: string,
    suggestedName: string,
    sourceElem: HTMLElement | null
  ) {
    showRefInputDialog(
      l10n.dialogCreateBranchTitle.replace("{0}", `<b><i>${escapeHtml(remoteRef)}</i></b>`),
      existing === suggestedName ? "" : suggestedName,
      l10n.checkoutBranch,
      (newBranch) => {
        if (this.hasLocalBranch(newBranch)) {
          this.showExistingLocalBranchDialog(newBranch, remoteRef, suggestedName, sourceElem);
          return;
        }
        sendMessage({
          command: "checkoutBranch",
          repo: this.currentRepo,
          branchName: newBranch,
          remoteBranch: remoteRef
        });
      },
      sourceElem
    );
    this.bindTakenBranchNameValidation(0);
  }
  /**
   * Inline validation that a name about to be created is free: a taken name
   * puts the dialog in the same `inputInvalid` state as invalid characters,
   * which is what blocks its submit button, with the reason as the button's
   * title. Runs after the form's own state refresh on the same events, so a
   * free name keeps whatever state that refresh chose.
   */
  private bindTakenBranchNameValidation(inputIndex: number) {
    const input = document.getElementById(`dialogInput${inputIndex}`) as HTMLInputElement | null;
    if (input === null) return;
    const validate = () => {
      const name = input.value;
      const action = document.getElementById("dialogAction");
      if (name !== "" && this.hasLocalBranch(name)) {
        dialog.className = "active inputInvalid";
        const taken = l10n.branchNameTaken.replace("{0}", () => name);
        if (action !== null) action.title = taken;
        setDialogInputError(inputIndex, taken);
        return;
      }
      // Pasted or picked input fires no keyup, so the form's own refresh may
      // not have run: recompute the same three states it would.
      if (name === "") {
        dialog.className = "active noInput";
        setDialogInputError(inputIndex, null);
      } else if (refInvalid.exec(name) !== null) {
        dialog.className = "active inputInvalid";
        const invalid = l10n.invalidCharacters.replace("{0}", l10n.checkoutBranch);
        if (action !== null) action.title = invalid;
        setDialogInputError(inputIndex, invalid);
      } else {
        dialog.className = "active";
        if (action !== null) action.title = "";
        setDialogInputError(inputIndex, null);
      }
    };
    input.addEventListener("keyup", validate);
    input.addEventListener("input", validate);
    validate();
  }
  private createArchiveAction(refName: string) {
    sendMessage({
      command: "createArchive",
      repo: this.currentRepo,
      ref: refName
    });
    showActionRunningDialog(l10n.statusCreatingArchive);
  }
  private setTableLayout(layout: "fixedLayout" | "autoLayout") {
    const classes: string[] = [layout];
    for (const column of HIDEABLE_COLUMNS) {
      if (this.hiddenColumns.has(column)) classes.push(COLUMN_HIDE_CLASSES[column]);
    }
    this.tableElem.className = classes.join(" ");
  }
  /**
   * Hidden columns are `display: none` and take no slot in the table, so a row
   * that spans them too adds an empty column, which takes width from the
   * description column in the fixed layout.
   */
  private visibleColumnCount() {
    return FIXED_COLUMN_COUNT + HIDEABLE_COLUMNS.length - this.hiddenColumns.size;
  }
  private toggleColumnVisibility(column: HideableColumn) {
    const wasHidden = this.hiddenColumns.has(column);
    if (wasHidden) {
      this.hiddenColumns.delete(column);
    } else {
      this.hiddenColumns.add(column);
    }
    this.saveState();
    this.renderTable();
    this.renderGraph();
    // Showing the column reads just the missing signatures; the page itself
    // is already loaded and stays on screen while they arrive.
    if (column === "signature" && wasHidden) this.requestMissingSignatures();
  }
  private buildColumnVisibilityMenu(): ContextMenuElement[] {
    const commitOrdering = this.getCommitOrdering();
    const labels: Record<HideableColumn, string> = {
      date: l10n.date,
      author: l10n.author,
      commit: l10n.commit,
      signature: l10n.signature
    };
    const orderingLabels: Record<CommitOrdering, string> = {
      date: l10n.orderCommitDate,
      "author-date": l10n.orderAuthorDate,
      topo: l10n.orderTopological
    };
    // Checked items, not a "✓ " typed into the title: the menu's check slot
    // keeps a shown column, a hidden one and the toggle below in one text
    // column, where a typed mark indented only the checked titles.
    const columnItems: ContextMenuElement[] = HIDEABLE_COLUMNS.map((column) => ({
      title: labels[column],
      checked: !this.hiddenColumns.has(column),
      onClick: () => this.toggleColumnVisibility(column)
    }));
    const orderingItems: ContextMenuElement[] = COMMIT_ORDERINGS.map((ordering) => ({
      title: orderingLabels[ordering],
      checked: commitOrdering === ordering,
      onClick: () => this.setCommitOrdering(ordering)
    }));
    return [
      ...columnItems,
      null,
      ...orderingItems,
      null,
      {
        title: l10n.settingsIncludeUnreachableCommits,
        checked: this.getIncludeUnreachableCommits(),
        onClick: () => this.toggleIncludeUnreachableCommits()
      }
    ];
  }
  private toggleIncludeUnreachableCommits() {
    const nextEnabled = !this.getIncludeUnreachableCommits();
    let nextValue: GGL.RepoBooleanOverride = "default";
    if (nextEnabled !== this.config.includeUnreachableCommits) {
      nextValue = nextEnabled ? "enabled" : "disabled";
    }
    this.setRepoBooleanSetting("includeUnreachableCommits", nextValue);
  }
  private getCommitOrdering(): CommitOrdering {
    return this.gitRepos[this.currentRepo]?.commitOrdering ?? "date";
  }
  private setCommitOrdering(ordering: CommitOrdering) {
    const repoState = this.gitRepos[this.currentRepo];
    if (repoState === undefined || this.getCommitOrdering() === ordering) return;
    repoState.commitOrdering = ordering;
    this.maxCommits = this.config.initialLoadCommits;
    this.saveState();
    sendMessage({
      command: "saveRepoState",
      repo: this.currentRepo,
      state: repoState
    });
    this.renderShowLoading();
    this.requestLoadCommits(true, () => {});
  }
  private registerColumnHeaderMenuListener() {
    addListenerToClass("tableColHeader", "contextmenu", (e: Event) => {
      e.stopPropagation();
      const sourceElem = closestHTMLElement(e.target, ".tableColHeader");
      if (sourceElem === null) return;
      showContextMenu(e as MouseEvent, this.buildColumnVisibilityMenu(), sourceElem);
    });
  }
  private makeTableResizable() {
    const colHeadersElem = requireElement("tableColHeaders"),
      cols = document.getElementsByClassName("tableColHeader") as HTMLCollectionOf<HTMLElement>;
    let columnWidths = this.gitRepos[this.currentRepo].columnWidths,
      mouseX = -1,
      col = -1;

    if (columnWidths !== null && columnWidths.length !== 5) {
      const fallbackWidths = [64, 120, 124, 72, SIGNATURE_COLUMN_DEFAULT_WIDTH];
      columnWidths = fallbackWidths.map((fallback, index) =>
        Math.max(columnWidths?.[index] ?? fallback, 40)
      );
      this.gitRepos[this.currentRepo].columnWidths = columnWidths;
    }

    const makeTableFixedLayout = () => {
      if (columnWidths !== null) {
        cols[0].style.width = `${columnWidths[0]}px`;
        cols[0].style.padding = "";
        cols[2].style.width = `${columnWidths[1]}px`;
        cols[3].style.width = `${columnWidths[2]}px`;
        cols[4].style.width = `${columnWidths[3]}px`;
        cols[5].style.width = `${columnWidths[4]}px`;
        this.setTableLayout("fixedLayout");
        this.graph.limitMaxWidth(columnWidths[0] + 16);
      }
    };
    const stopResizing = () => {
      if (col > -1 && columnWidths !== null) {
        col = -1;
        mouseX = -1;
        colHeadersElem.classList.remove("resizing");
        this.gitRepos[this.currentRepo].columnWidths = columnWidths;
        sendMessage({
          command: "saveRepoState",
          repo: this.currentRepo,
          state: this.gitRepos[this.currentRepo]
        });
      }
    };

    for (let i = 0; i < cols.length; i++) {
      cols[i].innerHTML +=
        (i > 0 ? `<span class="resizeCol left" data-col="${i - 1}"></span>` : "") +
        (i < cols.length - 1 ? `<span class="resizeCol right" data-col="${i}"></span>` : "");
    }
    if (columnWidths !== null) {
      makeTableFixedLayout();
    } else {
      this.setTableLayout("autoLayout");
      this.graph.limitMaxWidth(-1);
      const padding = Math.round(
        (Math.max(this.graph.getWidth() + 16, 64) - (cols[0].offsetWidth - 24)) / 2
      );
      cols[0].style.padding = `0 ${padding}px`;
    }

    addListenerToClass("resizeCol", "mousedown", (e) => {
      if (!(e.target instanceof HTMLElement) || e.target.dataset.col === undefined) return;
      col = Number.parseInt(e.target.dataset.col, 10);
      mouseX = (e as MouseEvent).clientX;
      if (columnWidths === null) {
        columnWidths = [
          cols[0].clientWidth - 24,
          cols[2].clientWidth - 24,
          cols[3].clientWidth - 24,
          cols[4].clientWidth - 24,
          Math.max(cols[5].clientWidth - 24, SIGNATURE_COLUMN_DEFAULT_WIDTH)
        ];
        makeTableFixedLayout();
      }
      colHeadersElem.classList.add("resizing");
    });
    colHeadersElem.addEventListener("mousemove", (e) => {
      if (col > -1 && columnWidths !== null) {
        this.resizeTableColumn(col, e.clientX - mouseX, columnWidths, cols);
        mouseX = e.clientX;
      }
    });
    colHeadersElem.addEventListener("mouseup", stopResizing);
    colHeadersElem.addEventListener("mouseleave", stopResizing);
  }
  private resizeTableColumn(
    col: number,
    requestedDelta: number,
    columnWidths: number[],
    cols: HTMLCollectionOf<HTMLElement>
  ) {
    const mouseDeltaX = this.clampTableResizeDelta(col, requestedDelta, columnWidths, cols);
    if (col === 0) {
      columnWidths[0] += mouseDeltaX;
      cols[0].style.width = `${columnWidths[0]}px`;
      this.graph.limitMaxWidth(columnWidths[0] + 16);
      return;
    }
    if (col === 1) {
      columnWidths[1] -= mouseDeltaX;
      cols[2].style.width = `${columnWidths[1]}px`;
      return;
    }

    columnWidths[col - 1] += mouseDeltaX;
    columnWidths[col] -= mouseDeltaX;
    cols[col].style.width = `${columnWidths[col - 1]}px`;
    cols[col + 1].style.width = `${columnWidths[col]}px`;
  }
  private clampTableResizeDelta(
    col: number,
    requestedDelta: number,
    columnWidths: number[],
    cols: HTMLCollectionOf<HTMLElement>
  ) {
    let mouseDeltaX = requestedDelta;
    if (col === 0) {
      if (columnWidths[0] + mouseDeltaX < 40) mouseDeltaX = -columnWidths[0] + 40;
      if (cols[1].clientWidth - mouseDeltaX < 64) mouseDeltaX = cols[1].clientWidth - 64;
      return mouseDeltaX;
    }
    if (col === 1) {
      if (cols[1].clientWidth + mouseDeltaX < 64) mouseDeltaX = -cols[1].clientWidth + 64;
      if (columnWidths[1] - mouseDeltaX < 40) mouseDeltaX = columnWidths[1] - 40;
      return mouseDeltaX;
    }

    if (columnWidths[col - 1] + mouseDeltaX < 40) mouseDeltaX = -columnWidths[col - 1] + 40;
    if (columnWidths[col] - mouseDeltaX < 40) mouseDeltaX = columnWidths[col] - 40;
    return mouseDeltaX;
  }

  /* Observers */
  private observeWindowSizeChanges() {
    let windowWidth = window.outerWidth,
      windowHeight = window.outerHeight;
    window.addEventListener("resize", () => {
      if (windowWidth === window.outerWidth && windowHeight === window.outerHeight) {
        this.renderGraph();
      } else {
        windowWidth = window.outerWidth;
        windowHeight = window.outerHeight;
      }
    });
  }
  private observeWebviewScroll() {
    document.addEventListener("scroll", () => {
      this.autoLoadMoreCommitsOnScroll();
    });
  }
  // Heights come from getBoundingClientRect(), not offsetHeight/offsetTop: at a
  // zoom such as 150% borders have fractional heights, and rounding them up
  // leaves a gap between the bar and the column headers where the rows show.
  private getTopBarFold() {
    const strip = document.getElementById("statusStrip");
    const pinnedStrip =
      strip === null || strip.hidden || strip.dataset.state === "ready"
        ? 0
        : strip.getBoundingClientRect().height;
    const controlsTop =
      requireElement("controls").getBoundingClientRect().top -
      this.topBarElem.getBoundingClientRect().top;
    return Math.max(0, controlsTop - pinnedStrip);
  }
  private getPinnedTopBarHeight(fold = this.getTopBarFold()) {
    return Math.max(0, this.topBarElem.getBoundingClientRect().height - fold);
  }
  private publishTopBarHeight() {
    const fold = this.getTopBarFold();
    const pinned = this.getPinnedTopBarHeight(fold);
    this.topBarElem.style.top = `${-fold}px`;
    document.documentElement.style.setProperty("--ngg-sticky-top", `${pinned}px`);
  }
  private observeTopBarHeight() {
    this.publishTopBarHeight();
    // Covers toolbar wrap/unwrap on window resizes and font-size changes.
    if (typeof ResizeObserver === "function") {
      new ResizeObserver(() => this.publishTopBarHeight()).observe(this.topBarElem);
    } else {
      window.addEventListener("resize", () => this.publishTopBarHeight());
    }
    // Pinning/unpinning the status strip does not change #topBar's height, so
    // ResizeObserver will not fire when data-state changes.
    const strip = document.getElementById("statusStrip");
    if (strip !== null && typeof MutationObserver === "function") {
      new MutationObserver(() => this.publishTopBarHeight()).observe(strip, {
        attributes: true,
        attributeFilter: ["data-state", "hidden"]
      });
    }
  }
  private getStickyOverlayHeight() {
    const colHeadersElem = document.getElementById("tableColHeaders");
    return this.getPinnedTopBarHeight() + (colHeadersElem?.clientHeight ?? 0);
  }
  private autoLoadMoreCommitsOnScroll() {
    if (!this.moreCommitsAvailable) return;
    const loadMoreCommitsBtn = document.getElementById("loadMoreCommitsBtn");
    if (loadMoreCommitsBtn === null) return;
    if (window.innerHeight + window.scrollY < document.body.scrollHeight - 96) return;
    this.loadMoreCommits(loadMoreCommitsBtn, true);
  }

  /* Commit Details */
  private toggleCommitDetails(sourceElem: HTMLElement, hash: string) {
    if (this.expandedCommit !== null && this.expandedCommit.hash === hash) {
      this.hideCommitDetails();
    } else {
      this.loadCommitDetails(sourceElem);
    }
  }
  private loadCommitDetails(sourceElem: HTMLElement, keepOpenPane = false) {
    const id = sourceElem.dataset.id;
    const hash = sourceElem.dataset.hash;
    if (id === undefined || hash === undefined) return;

    this.hideCommitDetails(keepOpenPane);
    this.hideUncommittedDetails();
    this.suppressNextCommitDetailsScroll = false;
    this.expandedCommit = {
      id: Number.parseInt(id, 10),
      hash: hash,
      srcElem: sourceElem,
      commitDetails: null,
      fileTree: null,
      comparison: null,
      detailsHeight: COMMIT_DETAILS_DEFAULT_HEIGHT,
      summaryOpen: true,
      filesOpen: true
    };
    this.saveState();
    sendMessage({
      command: "commitDetails",
      repo: this.currentRepo,
      commitHash: hash
    });
  }
  private loadCommitComparisonWithHead(sourceElem: HTMLElement, hash: string, baseLabel?: string) {
    if (this.canCompareWithHead(hash)) {
      this.loadCommitComparison(sourceElem, hash, hash, "HEAD", {
        baseLabel,
        compareLabel: "HEAD"
      });
    }
  }
  private loadCommitComparisonWithWorkingTree(sourceElem: HTMLElement, hash: string) {
    // "*" is the uncommitted sentinel; as a compare ref it names the
    // working tree, whose header label the comparison then shows.
    this.loadCommitComparison(sourceElem, hash, hash, "*", {
      compareLabel: l10n.workingTree
    });
  }
  private loadCommitComparison(
    sourceElem: HTMLElement,
    hash: string,
    baseRef: string,
    compareRef: string,
    labels: Pick<CommitComparison, "baseLabel" | "compareLabel"> = {}
  ) {
    const row = this.getCommitRowForElement(sourceElem);
    const id = row?.dataset.id;
    if (row === null || id === undefined) return;

    this.hideCommitDetails();
    this.hideUncommittedDetails();
    this.suppressNextCommitDetailsScroll = false;
    this.expandedCommit = {
      id: Number.parseInt(id, 10),
      hash,
      srcElem: row,
      commitDetails: null,
      fileTree: null,
      comparison: { baseRef, compareRef, ...labels },
      detailsHeight: COMMIT_DETAILS_DEFAULT_HEIGHT,
      summaryOpen: true,
      filesOpen: true
    };
    this.saveState();
    sendMessage({
      command: "commitComparison",
      repo: this.currentRepo,
      commitHash: hash,
      baseRef,
      compareRef
    });
  }
  /**
   * `keepPane` leaves the details row on the page for the next commit's
   * details to replace; the graph reads its gap from that row, so it stays
   * drawn as it is.
   */
  public hideCommitDetails(keepPane = false) {
    if (this.expandedCommit !== null) {
      const elem = document.getElementById("commitDetails");
      if (!keepPane && elem !== null) elem.remove();
      if (typeof this.expandedCommit.srcElem === "object" && this.expandedCommit.srcElem !== null) {
        this.expandedCommit.srcElem.classList.remove("commitDetailsOpen");
        this.expandedCommit.srcElem.setAttribute("aria-selected", "false");
      }
      this.expandedCommit = null;
      this.activeFileIconsRequestId = null;
      this.commitDetailsFileIcons = null;
      this.commitDetailsHasThemeIcons = false;
      this.pendingExpandedDetailsRefresh = false;
      this.suppressNextCommitDetailsScroll = false;
      this.saveState();
      this.renderGraph();
    }
  }
  /* Uncommitted Details */
  /*
   * The staging panel is the commit details row wearing a different face: it
   * is inserted as the same `#commitDetails` element with an extra
   * `uncommittedDetails` class, and its two panes take the summary and files
   * pane ids. That reuse is deliberate — collapse styling, the resize handle,
   * the height clamp and the graph's row-height math all key off those ids,
   * so the panel inherits them instead of duplicating them. The consequence
   * to respect: only one of the two panels can be open at a time, which is
   * why every entry point hides the other one first.
   */
  private registerUncommittedActivationListeners() {
    addListenerToClass("unsavedChanges", "click", (e: Event) => {
      const sourceElem = closestHTMLElement(e.target, ".unsavedChanges");
      if (sourceElem === null) return;
      this.toggleUncommittedDetails(sourceElem, null);
    });
    addListenerToClass("unsavedChanges", "keydown", (e: Event) => {
      const keyboardEvent = e as KeyboardEvent;
      if (keyboardEvent.key !== "Enter" && keyboardEvent.key !== " ") return;
      const sourceElem = closestHTMLElement(e.target, ".unsavedChanges");
      if (sourceElem === null) return;
      keyboardEvent.preventDefault();
      this.toggleUncommittedDetails(sourceElem, null);
    });
  }
  /**
   * Opens the panel under the clicked row, or closes it when that row's
   * panel is already open. A click on another worktree's row while a panel
   * is open closes the old one and opens the new one (the load hides
   * first), so the one panel always belongs to the row it stands under.
   */
  private toggleUncommittedDetails(sourceElem: HTMLElement, worktree: string | null) {
    if (this.uncommittedView !== null && this.uncommittedView.worktree === worktree) {
      this.hideUncommittedDetails();
    } else {
      this.loadUncommittedDetails(sourceElem, worktree);
    }
  }
  private loadUncommittedDetails(sourceElem: HTMLElement, worktree: string | null) {
    this.hideCommitDetails();
    this.hideUncommittedDetails();
    this.uncommittedView = {
      srcElem: sourceElem,
      stagedOpen: true,
      unstagedOpen: true,
      detailsHeight: COMMIT_DETAILS_DEFAULT_HEIGHT,
      collapsedFolders: { staged: new Set(), unstaged: new Set() },
      worktree,
      worktreeHead: worktree === null ? null : this.worktreeRowHead(worktree)
    };
    this.requestUncommittedDetails();
  }
  /** The HEAD another worktree's row stands above, from the row or the list. */
  private worktreeRowHead(worktreePath: string): string | null {
    const listed = this.worktreeAtPath(worktreePath)?.head;
    if (listed !== null && listed !== undefined) return listed;
    const row = this.commits.find((commit) => commit.worktreeChanges?.path === worktreePath);
    return row?.parentHashes[0] ?? null;
  }
  /**
   * The one place that asks for the panel's files. Each ask takes a fresh
   * request number, and only its answer is shown: with several worktree
   * rows, answers can arrive in another order than the clicks.
   */
  private requestUncommittedDetails() {
    if (this.uncommittedView === null) return;
    const requestId = this.createRequestId();
    this.uncommittedDetailsRequestId = requestId;
    sendMessage({
      command: "uncommittedDetails",
      requestId,
      repo: this.currentRepo,
      worktree: this.uncommittedView.worktree
    });
  }
  /**
   * Shows one answer, unless a newer request has replaced it or the panel
   * it belongs to is closed. A dropped answer shows no error either: the
   * panel it would have filled is no longer the one on screen.
   */
  public handleUncommittedDetailsResponse(
    msg: Extract<GGL.ResponseMessage, { command: "uncommittedDetails" }>
  ) {
    if (msg.requestId !== this.uncommittedDetailsRequestId) return;
    if (msg.changes === null) {
      this.hideUncommittedDetails();
      showErrorDialog(l10n.unableToLoadUncommittedDetails, formatQueryError(msg.error), null);
      return;
    }
    this.showUncommittedDetails(msg.changes);
  }
  public hideUncommittedDetails() {
    if (this.uncommittedView === null) return;
    const elem = document.getElementById("commitDetails");
    if (typeof elem === "object" && elem !== null) elem.remove();
    if (typeof this.uncommittedView.srcElem === "object" && this.uncommittedView.srcElem !== null) {
      this.uncommittedView.srcElem.classList.remove("commitDetailsOpen");
      this.uncommittedView.srcElem.setAttribute("aria-selected", "false");
    }
    this.uncommittedView = null;
    this.uncommittedDetailsRequestId = null;
    this.renderGraph();
  }
  /**
   * The rendered row the open panel belongs to: the open worktree's
   * `unsavedChanges` row, or the row of the view's worktree. That one is
   * found by comparing `dataset` paths in a loop, never by putting the
   * path in a CSS selector, where a quote or a backslash in it would break
   * the selector.
   */
  private uncommittedDetailsRow(): HTMLElement | null {
    const view = this.uncommittedView;
    if (view === null) return null;
    return view.worktree === null
      ? (document.querySelector("tr.unsavedChanges") as HTMLElement | null)
      : this.findWorktreeChangesRow(view.worktree);
  }
  public showUncommittedDetails(changes: GitUncommittedChanges) {
    const view = this.uncommittedView;
    if (view === null) return;
    const row = this.uncommittedDetailsRow();
    if (row === null) {
      // The open worktree's row can be missing only while the table is
      // being rebuilt, so its view is kept for the restore that follows.
      // Another worktree's row is gone because that worktree is clean or
      // removed: its panel closes with it.
      if (view.worktree === null) {
        view.srcElem = null;
      } else {
        this.hideUncommittedDetails();
      }
      return;
    }
    view.srcElem = row;
    const elem = document.getElementById("commitDetails");
    if (typeof elem === "object" && elem !== null) elem.remove();

    row.classList.add("commitDetailsOpen");
    row.setAttribute("aria-selected", "true");

    const newElem = document.createElement("tr");
    newElem.id = "commitDetails";
    newElem.classList.add("uncommittedDetails");
    newElem.classList.toggle("summaryCollapsed", !view.stagedOpen);
    newElem.classList.toggle("filesCollapsed", !view.unstagedOpen);
    newElem.innerHTML = renderUncommittedDetailsRowHtml({
      contentColumnCount: this.visibleColumnCount() - 1,
      changes,
      l10n,
      sections: {
        stagedOpen: view.stagedOpen,
        unstagedOpen: view.unstagedOpen,
        collapsedFolders: {
          staged: [...view.collapsedFolders.staged],
          unstaged: [...view.collapsedFolders.unstaged]
        }
      },
      detailsHeight: view.detailsHeight,
      compactFolders: this.config.commitDetailsCompactFolders,
      fileViewMode: this.config.uncommittedFileViewMode,
      readOnly: view.worktree !== null
    });
    insertAfter(newElem, row);
    this.applyCommitDetailsHeight(newElem);
    this.registerUncommittedPanelListeners(newElem);
    this.renderGraph();
    document
      .getElementById("commitDetailsResizeHandle")
      ?.addEventListener("mousedown", (e) => this.startCommitDetailsResize(e));
    document
      .getElementById("commitDetailsResizeHandle")
      ?.addEventListener("keydown", (e) => this.resizeCommitDetailsFromKeyboard(e));
  }
  /**
   * Re-open the panel after the table was rebuilt, keeping its pane and height
   * state. Every render replaces the rows, and a staging action is followed by
   * a refresh, so this is also what makes the panes show the result of the
   * `git add`/`git reset` that was just run: the data is re-queried rather
   * than patched in place. The row can be gone entirely (the working tree came
   * out clean), and then the panel is simply closed.
   */
  private restoreUncommittedDetails() {
    if (this.uncommittedView === null) return;
    if (this.uncommittedDetailsRow() === null) {
      this.uncommittedView = null;
      this.uncommittedDetailsRequestId = null;
      return;
    }
    this.requestUncommittedDetails();
  }
  private registerUncommittedPanelListeners(panel: HTMLElement) {
    // Another worktree's panel registers no drag, no drop and no staging
    // buttons at all: its files only open. `moveUncommittedPaths()` stops
    // there too, so even a drop faked onto a pane stages nothing anywhere.
    const readOnly = this.uncommittedView !== null && this.uncommittedView.worktree !== null;
    this.registerUncommittedFolderListeners(panel);
    panel.querySelectorAll(".uncommittedToggle").forEach((toggle) => {
      toggle.addEventListener("click", (e) => {
        const section = (e.currentTarget as HTMLElement).dataset.section;
        if (!isUncommittedSection(section) || this.uncommittedView === null) return;
        const open =
          section === "staged"
            ? this.uncommittedView.stagedOpen
            : this.uncommittedView.unstagedOpen;
        this.setUncommittedSectionOpen(section, !open);
      });
    });
    if (readOnly) {
      panel.querySelectorAll(".uncommittedFileClickable").forEach((item) => {
        item.addEventListener("click", (e) => {
          this.openWorktreePanelFile(e.currentTarget as HTMLElement);
        });
        item.addEventListener("keydown", (e) => {
          const key = (e as KeyboardEvent).key;
          if (key !== "Enter" && key !== " ") return;
          e.preventDefault();
          this.openWorktreePanelFile(e.currentTarget as HTMLElement);
        });
      });
    }
    panel.querySelectorAll(".uncommittedFile").forEach((item) => {
      if (readOnly) return;
      item.addEventListener("dragstart", (e) => this.startUncommittedFileDrag(e));
    });
    panel.querySelectorAll(".uncommittedMoveFile").forEach((button) => {
      button.addEventListener("click", (e) => {
        const target = e.currentTarget as HTMLElement;
        const section = target.dataset.section;
        const filePath = target.dataset.filepath;
        if (!isUncommittedSection(section) || filePath === undefined) return;
        this.moveUncommittedPaths(section, section === "staged" ? "unstaged" : "staged", [
          filePath
        ]);
      });
    });
    panel.querySelectorAll(".uncommittedPane").forEach((zone) => {
      // A read-only pane never offers itself as a drop target (no dragover,
      // so no drop can land), but the drop handler stays registered so a
      // faked drop still reaches the guard in `moveUncommittedPaths()`.
      if (!readOnly) {
        zone.addEventListener("dragover", (e) => this.allowUncommittedFileDrop(e));
        zone.addEventListener("dragleave", (e) => {
          const zoneElem = e.currentTarget as HTMLElement;
          const next = (e as DragEvent).relatedTarget;
          if (next instanceof Node && zoneElem.contains(next)) return;
          zoneElem.classList.remove("dropTarget");
        });
      }
      zone.addEventListener("drop", (e) => this.dropUncommittedFile(e));
    });
  }
  private setUncommittedSectionOpen(section: UncommittedSection, open: boolean) {
    if (this.uncommittedView === null) return;
    if (section === "staged") {
      this.uncommittedView.stagedOpen = open;
    } else {
      this.uncommittedView.unstagedOpen = open;
    }
    const elem = document.getElementById("commitDetails");
    if (elem === null) return;
    elem.classList.toggle("summaryCollapsed", !this.uncommittedView.stagedOpen);
    elem.classList.toggle("filesCollapsed", !this.uncommittedView.unstagedOpen);
    this.updateUncommittedToggle("staged", this.uncommittedView.stagedOpen);
    this.updateUncommittedToggle("unstaged", this.uncommittedView.unstagedOpen);
    this.renderGraph();
  }
  private updateUncommittedToggle(section: UncommittedSection, open: boolean) {
    const toggle = document.getElementById(
      section === "staged" ? "uncommittedStagedToggle" : "uncommittedUnstagedToggle"
    ) as HTMLButtonElement | null;
    const body = document.getElementById(
      section === "staged" ? "commitDetailsSummaryBody" : "commitDetailsFilesBody"
    );
    if (toggle === null || body === null) return;
    const label = getSectionToggleLabel(
      open,
      section === "staged" ? l10n.detailCollapseStaged : l10n.detailCollapseUnstaged,
      section === "staged" ? l10n.detailExpandStaged : l10n.detailExpandUnstaged
    );
    toggle.setAttribute("aria-expanded", open.toString());
    toggle.setAttribute("aria-label", label);
    toggle.querySelector(".commitDetailsToggleGlyph")?.replaceChildren(open ? "-" : "+");
    body.classList.toggle("hidden", !open);
  }
  /**
   * Folder rows in the staging panes: draggable as a whole subtree, and
   * collapsible. Collapse state is keyed by folder path in the view state
   * rather than held in the DOM, because every staging action re-queries and
   * re-renders the panel — DOM-held state would reopen every folder on each
   * drop.
   */
  private registerUncommittedFolderListeners(panel: HTMLElement) {
    // A read-only folder is only collapsible; it is never a drag source.
    const readOnly = this.uncommittedView !== null && this.uncommittedView.worktree !== null;
    panel.querySelectorAll(".uncommittedFolder").forEach((folder) => {
      if (readOnly) return;
      folder.addEventListener("dragstart", (e) => {
        // A file row inside this folder is also draggable; let its own
        // handler win rather than dragging the whole subtree.
        if (e.target !== e.currentTarget) return;
        this.startUncommittedFileDrag(e);
      });
    });
    panel.querySelectorAll(".uncommittedFolderHeader").forEach((header) => {
      header.addEventListener("click", (e) => this.toggleUncommittedFolder(e));
      header.addEventListener("keydown", (e) => {
        const key = (e as KeyboardEvent).key;
        if (key !== "Enter" && key !== " ") return;
        e.preventDefault();
        this.toggleUncommittedFolder(e);
      });
    });
  }
  /**
   * Flip the staging panel between the folder tree and the flat path list.
   * The choice is a global setting rather than view state, so it survives a
   * reload and shows up in the settings hub; the echo back through
   * `applyExtensionSettings()` is what re-renders the open panel.
   */
  private toggleUncommittedFileViewMode() {
    const next = this.config.uncommittedFileViewMode === "tree" ? "list" : "tree";
    this.config.uncommittedFileViewMode = next;
    this.updateExtensionSetting("uncommittedChanges.fileViewMode", next);
    if (this.uncommittedView !== null) {
      this.requestUncommittedDetails();
    }
  }
  private toggleUncommittedFolder(e: Event) {
    e.stopPropagation();
    const row = closestHTMLElement(e.target, ".uncommittedFolder");
    const view = this.uncommittedView;
    if (row === null || view === null) return;
    const section = row.dataset.section;
    const encoded = row.dataset.folderpath;
    if (!isUncommittedSection(section) || encoded === undefined) return;

    const path = decodeURIComponent(encoded);
    const collapsed = view.collapsedFolders[section];
    const open = !collapsed.has(path);
    if (open) collapsed.add(path);
    else collapsed.delete(path);

    // Toggle in place: re-rendering the panel would need another round trip
    // for the change list, and the row heights feed the graph's expansion.
    row.classList.toggle("closed", open);
    row.querySelector(".uncommittedFolderHeader")?.setAttribute("aria-expanded", String(!open));
    const glyph = row.querySelector(".uncommittedFolderGlyph");
    if (glyph !== null) glyph.textContent = open ? "+" : "-";
    row.querySelector(".gitFolderContents")?.classList.toggle("hidden", open);
    this.renderGraph();
  }
  /**
   * Start a file drag, carrying `"<section> <uri-encoded path>"` as the drag
   * payload. The space separator is safe only because the path is
   * percent-encoded by the renderer — a real worktree path may contain spaces
   * (or a newline), and `dropUncommittedFile()` splits on a space. Encode both
   * ends together if this payload ever changes shape.
   */
  private startUncommittedFileDrag(e: Event) {
    const item = e.currentTarget as HTMLElement;
    const transfer = (e as DragEvent).dataTransfer;
    if (transfer === null) return;
    if (item.dataset.filepath === undefined && item.dataset.paths === undefined) return;
    transfer.effectAllowed = "move";
    // A folder row carries its whole subtree; a file row carries one path.
    const paths = item.dataset.paths ?? item.dataset.filepath ?? "";
    transfer.setData("text/plain", `${item.dataset.section ?? ""} ${paths}`);
    item.classList.add("dragging");
    item.addEventListener(
      "dragend",
      () => {
        item.classList.remove("dragging");
        item
          .closest("#commitDetails")
          ?.querySelectorAll(".dropTarget")
          .forEach((zone) => {
            zone.classList.remove("dropTarget");
          });
      },
      { once: true }
    );
  }
  private allowUncommittedFileDrop(e: Event) {
    e.preventDefault();
    const transfer = (e as DragEvent).dataTransfer;
    if (transfer !== null) transfer.dropEffect = "move";
    (e.currentTarget as HTMLElement).classList.add("dropTarget");
  }
  /**
   * Handle a drop on a pane. The dragged payload decides the source section,
   * so a drag that started outside the panel (or any text dropped in from
   * elsewhere) fails the two-field check and is ignored rather than turned
   * into a git command.
   */
  private dropUncommittedFile(e: Event) {
    e.preventDefault();
    const zone = e.currentTarget as HTMLElement;
    zone.classList.remove("dropTarget");
    const transfer = (e as DragEvent).dataTransfer;
    const target = zone.dataset.section;
    if (transfer === null || !isUncommittedSection(target)) return;
    const payload = transfer.getData("text/plain").split(" ");
    // `<section> <path>...`: one path for a file, every descendant for a
    // folder. Anything shorter than two fields, or with an unknown section,
    // is text dropped in from outside the panel and is ignored.
    if (payload.length < 2 || !isUncommittedSection(payload[0])) return;
    this.moveUncommittedPaths(payload[0], target, payload.slice(1));
  }
  /**
   * Opens one file of another worktree's read-only panel. The diff's
   * `repo` is that worktree, not the open one, so the committed side is
   * read from its folder and the working-tree side is its file on disk,
   * which stays editable and saves there.
   */
  private openWorktreePanelFile(item: HTMLElement) {
    const view = this.uncommittedView;
    if (!view?.worktree) return;
    const encodedPath = item.dataset.filepath;
    if (encodedPath === undefined) return;
    const filePath = decodeURIComponent(encodedPath);
    const open = getWorktreeFileOpenAction(filePath, item.dataset.kind);
    if (open === null) return;
    if (open.action === "openFile") {
      sendMessage({ command: "openFile", repo: view.worktree, filePath });
      return;
    }
    const head = this.worktreeAtPath(view.worktree)?.head ?? view.worktreeHead;
    if (head === null) return;
    const oldPath = decodeURIComponent(item.dataset.oldfilepath ?? "");
    sendMessage({
      command: "viewDiff",
      repo: view.worktree,
      commitHash: head,
      oldRef: head,
      newRef: "*",
      oldFilePath: oldPath === "" ? filePath : oldPath,
      newFilePath: filePath,
      type: open.type
    });
  }
  private moveUncommittedPaths(
    source: UncommittedSection,
    target: UncommittedSection,
    encodedPaths: readonly string[]
  ) {
    // Staging sends the open worktree as `repo`, so a drop onto another
    // worktree's panel would stage those paths in the wrong worktree.
    // While that panel is open, nothing stages or unstages anywhere.
    if (this.uncommittedView?.worktree) return;
    const action = getStagingDropAction(source, target);
    if (action === null) return;
    const filePaths = encodedPaths
      .filter((encoded) => encoded !== "")
      .map((encoded) => decodeURIComponent(encoded));
    if (filePaths.length === 0) return;
    sendMessage({
      command: action,
      repo: this.currentRepo,
      filePaths
    });
    showActionRunningDialog(
      action === "stageFiles" ? l10n.statusStagingFiles : l10n.statusUnstagingFiles
    );
  }
  public showCommitDetails(
    commitDetails: GitCommitDetails,
    fileTree: GitFolder,
    scrollIntoView = true
  ) {
    const expandedCommit = this.expandedCommit;
    const expandedRow = expandedCommit?.srcElem;
    if (
      expandedRow === null ||
      expandedRow === undefined ||
      expandedCommit?.hash !== commitDetails.hash
    )
      return;
    const elem = document.getElementById("commitDetails");
    // A pane kept open for this reply (a parent link) sits above the row;
    // removing it lifts the row by its height, which the scroll below undoes.
    const keptAbove =
      elem !== null &&
      elem.previousElementSibling !== expandedRow &&
      (elem.compareDocumentPosition(expandedRow) & Node.DOCUMENT_POSITION_FOLLOWING) !== 0
        ? elem.offsetHeight
        : 0;
    elem?.remove();

    expandedCommit.commitDetails = commitDetails;
    expandedCommit.fileTree = fileTree;
    this.commitDetailsFileIcons = null;
    this.commitDetailsHasThemeIcons = false;
    expandedRow.classList.add("commitDetailsOpen");
    expandedRow.setAttribute("aria-selected", "true");
    this.saveState();

    const newElem = document.createElement("tr");
    newElem.id = "commitDetails";
    const rowColor = expandedRow.dataset.color;
    if (rowColor !== undefined) newElem.dataset.color = rowColor;
    this.applyCommitDetailsSectionClasses(newElem);
    this.applyCommitDetailsHeight(newElem);
    newElem.innerHTML = renderCommitDetailsRowHtml({
      contentColumnCount: this.visibleColumnCount() - 1,
      commitDetails,
      fileTree,
      avatars: this.avatars,
      fileView: {
        mode: this.config.commitDetailsFileViewMode
      },
      l10n,
      sections: expandedCommit,
      issueLinking: this.getCurrentRepoState()?.issueLinking ?? null,
      formatMessage: this.config.commitDetailsFormatMessage,
      comparison: this.comparisonDisplayLabels(expandedCommit.comparison),
      isStash: expandedRow.classList.contains("stashGraphRow")
    });
    insertAfter(newElem, expandedRow);
    this.updateCommitDetailsResizeHandle();
    if (keptAbove > 0) window.scrollBy(0, -keptAbove);

    this.renderGraph();

    // Only a reply consumes the suppression: a table rebuild that redraws the
    // cached details in between must leave it for the reply it was set for.
    if (scrollIntoView) {
      const suppressed = this.suppressNextCommitDetailsScroll;
      this.suppressNextCommitDetailsScroll = false;
      if (!suppressed) this.scrollCommitDetailsIntoView(newElem);
    }

    document
      .getElementById("commitDetailsResizeHandle")
      ?.addEventListener("mousedown", (e) => this.startCommitDetailsResize(e));
    document
      .getElementById("commitDetailsResizeHandle")
      ?.addEventListener("keydown", (e) => this.resizeCommitDetailsFromKeyboard(e));
    addListenerToClass("commitDetailsToggle", "click", (e) => {
      const sourceElem = closestHTMLElement(e.target, ".commitDetailsToggle");
      const section = sourceElem?.dataset.section;
      if (sourceElem === null || this.expandedCommit === null || !isCommitDetailsSection(section)) {
        return;
      }

      const open = sourceElem.getAttribute("aria-expanded") !== "true";
      this.setCommitDetailsSectionOpen(section, open);
    });
    addListenerToClass("commitDetailsComparisonSwapButton", "click", () => {
      this.swapCommitComparison();
    });
    addListenerToClass("commitDetailsComparisonExternalDiff", "click", () => {
      this.openComparisonInExternalDiffTool();
    });
    addListenerToClass("commitDetailsComparisonOpenAllChanges", "click", () => {
      this.openAllComparisonChanges();
    });
    addListenerToClass("commitDetailsParent", "click", (e) => {
      const hash = closestHTMLElement(e.target, ".commitDetailsParent")?.dataset.hash;
      if (hash !== undefined) this.showParentCommit(hash);
    });
    addListenerToClass("gitFolder", "click", (e) => {
      const sourceElem = closestHTMLElement(e.target, ".gitFolder");
      const parent = sourceElem?.parentElement;
      const folderPath = sourceElem?.dataset.folderpath;
      if (
        sourceElem === null ||
        parent === null ||
        parent === undefined ||
        folderPath === undefined ||
        this.expandedCommit?.fileTree === null ||
        this.expandedCommit === null
      ) {
        return;
      }
      parent.classList.toggle("closed");
      const isOpen = !parent.classList.contains("closed");
      const decodedFolderPath = decodeURIComponent(folderPath);
      const folderIconElem = sourceElem.querySelector<HTMLElement>(".gitFolderIcon");
      if (folderIconElem !== null) {
        updateFolderIconElement(
          folderIconElem,
          decodedFolderPath,
          isOpen,
          this.commitDetailsFileIcons
        );
      }
      parent.children[1].classList.toggle("hidden");
      alterGitFileTree(this.expandedCommit.fileTree, decodedFolderPath, isOpen);
      this.saveState();
    });
    addListenerToClass("gitFileCopyPath", "click", (e) => {
      e.stopPropagation();
      const sourceElem = closestHTMLElement(e.target, ".gitFileCopyPath");
      const filePath = sourceElem?.dataset.filepath;
      if (filePath === undefined) return;
      sendMessage({
        command: "copyToClipboard",
        type: "File Path",
        data: decodeURIComponent(filePath)
      });
    });
    addListenerToClass("gitFileOpenFile", "click", (e) => {
      e.stopPropagation();
      const sourceElem = closestHTMLElement(e.target, ".gitFileOpenFile");
      const filePath = sourceElem?.dataset.filepath;
      if (filePath === undefined) return;
      sendMessage({
        command: "openFile",
        repo: this.currentRepo,
        filePath: decodeURIComponent(filePath)
      });
    });
    addListenerToClass("gitFile", "click", (e) => {
      const sourceElem = closestHTMLElement(e.target, ".gitFile");
      if (this.expandedCommit === null || !sourceElem?.classList.contains("gitDiffPossible")) {
        return;
      }
      const fileChange = this.getExpandedCommitFileChange(sourceElem.dataset.fileindex);
      if (fileChange !== null) this.viewGitFileDiff(fileChange);
    });
    addListenerToClass("gitFile", "contextmenu", (e) => {
      e.stopPropagation();
      const sourceElem = closestHTMLElement(e.target, ".gitFile");
      const fileChange = this.getExpandedCommitFileChange(sourceElem?.dataset.fileindex);
      if (sourceElem === null || fileChange === null) return;
      showContextMenu(
        e as MouseEvent,
        this.buildGitFileContextMenu(fileChange, sourceElem),
        sourceElem
      );
    });

    this.requestCommitDetailsFileIcons(commitDetails, fileTree);
  }
  private requestCommitDetailsFileIcons(commitDetails: GitCommitDetails, fileTree: GitFolder) {
    const { files, folders } = collectCommitDetailsIconTargets(
      fileTree,
      commitDetails.fileChanges,
      this.config.commitDetailsFileViewMode
    );
    if (files.length === 0 && folders.length === 0) {
      this.activeFileIconsRequestId = null;
      return;
    }
    const requestId = this.createRequestId();
    this.activeFileIconsRequestId = requestId;
    sendMessage({
      command: "fileIcons",
      requestId,
      files,
      folders,
      ...(this.fileIconsFontRevision === null
        ? {}
        : { loadedFontRevision: this.fileIconsFontRevision })
    });
  }
  private syncFileIconFontStyle(fonts: readonly GGL.FileIconFontFace[]) {
    const css = buildFileIconFontCss(fonts);
    const existing = document.getElementById("fileIconFontStyle");
    if (css === "") {
      existing?.remove();
      return;
    }
    const style = existing ?? document.createElement("style");
    style.id = "fileIconFontStyle";
    style.textContent = css;
    if (existing === null) document.head.appendChild(style);
  }
  /** Apply a `fileIcons` reply in place once commit details have already rendered. */
  public loadFileIcons(msg: Extract<GGL.ResponseMessage, { command: "fileIcons" }>) {
    if (this.activeFileIconsRequestId === null || msg.requestId !== this.activeFileIconsRequestId) {
      return;
    }
    if (this.expandedCommit === null) return;
    const detailsRow = document.getElementById("commitDetails");
    if (detailsRow === null || detailsRow.classList.contains("uncommittedDetails")) return;
    const filesBody = document.getElementById("commitDetailsFilesBody");
    if (filesBody === null) return;

    if (!msg.active) {
      this.syncFileIconFontStyle([]);
      this.fileIconsFontRevision = null;
      this.commitDetailsFileIcons = null;
      if (this.commitDetailsHasThemeIcons) {
        applyCommitDetailsFileIcons(filesBody, null);
        this.commitDetailsHasThemeIcons = false;
      }
      return;
    }

    if (msg.themeRevision !== this.fileIconsFontRevision) {
      this.syncFileIconFontStyle(msg.fonts);
      this.fileIconsFontRevision = msg.themeRevision;
    }
    this.commitDetailsFileIcons = {
      active: true,
      definitions: msg.definitions,
      files: msg.files,
      folders: msg.folders
    };
    applyCommitDetailsFileIcons(filesBody, this.commitDetailsFileIcons);
    this.commitDetailsHasThemeIcons = true;
  }
  /** Re-request icons when the user changes icon theme, color theme, or extensions. */
  public handleFileIconThemeChanged() {
    this.fileIconsFontRevision = null;
    const commitDetails = this.expandedCommit?.commitDetails ?? null;
    const fileTree = this.expandedCommit?.fileTree ?? null;
    if (
      commitDetails !== null &&
      fileTree !== null &&
      document.getElementById("commitDetailsFilesBody") !== null
    ) {
      this.requestCommitDetailsFileIcons(commitDetails, fileTree);
      return;
    }
    this.syncFileIconFontStyle([]);
    this.commitDetailsFileIcons = null;
    this.commitDetailsHasThemeIcons = false;
  }
  private scrollCommitDetailsIntoView(detailsRow: HTMLElement) {
    const detailsHeight = this.getCommitDetailsRenderedHeight();
    // The top bar and column headers overlay the top of the viewport, so the
    // usable region starts below the sticky overlay.
    const stickyOverlay = this.getStickyOverlayHeight();
    // detailsRow.offsetTop is measured from the table, while the constants
    // below assume #topBar folded down to its 40px toolbar. #topBar now keeps
    // its full height, so add the scrollable fold to reach the row's position.
    const detailsTop = detailsRow.offsetTop + this.getTopBarFold();
    if (this.config.autoCenterCommitDetailsView) {
      window.scrollTo(
        0,
        detailsTop +
          40 +
          (detailsHeight + this.config.graphRowHeight) / 2 -
          (window.innerHeight + stickyOverlay) / 2
      );
    } else if (detailsTop - stickyOverlay - 8 < window.pageYOffset) {
      window.scrollTo(0, detailsTop - stickyOverlay - 8);
    } else if (detailsTop + detailsHeight - window.innerHeight + 48 > window.pageYOffset) {
      window.scrollTo(0, detailsTop + detailsHeight - window.innerHeight + 48);
    }
  }

  private getExpandedCommitFileChange(index: string | undefined): GitFileChange | null {
    const commitDetails = this.expandedCommit?.commitDetails;
    if (commitDetails === null || commitDetails === undefined || index === undefined) return null;
    const fileIndex = Number.parseInt(index, 10);
    if (!Number.isInteger(fileIndex)) return null;
    return commitDetails.fileChanges[fileIndex] ?? null;
  }

  // Null counts mean a binary file: no diff of either kind, as for a plain
  // click (`gitDiffPossible` in the details view).
  private pushFileDiffItems(menu: ContextMenuElement[], fileChange: GitFileChange) {
    if (fileChange.additions === null || fileChange.deletions === null) return;
    if (this.isContextMenuActionVisible("commitDetailsViewFile", "viewDiff")) {
      menu.push({
        title: l10n.viewFileDiff,
        onClick: () => this.viewGitFileDiff(fileChange)
      });
    }
    if (this.isContextMenuActionVisible("commitDetailsViewFile", "openDiffTab")) {
      menu.push({
        title: l10n.openInGglDiff,
        onClick: () => this.openGitFileInDiffTab(fileChange)
      });
    }
  }

  private resolveGitFileBlameTarget(
    fileChange: GitFileChange
  ): { rev: string | null; filePath: string; title: string } | null {
    if (fileChange.additions === null || fileChange.deletions === null) return null;
    const expanded = this.expandedCommit;
    if (expanded === null) return null;
    if (expanded.comparison !== null) {
      if (fileChange.type === "D") {
        return {
          rev: expanded.comparison.baseRef === "*" ? null : expanded.comparison.baseRef,
          filePath: fileChange.oldFilePath,
          title: l10n.showBlameBeforeDeletion
        };
      }
      return {
        rev: expanded.comparison.compareRef === "*" ? null : expanded.comparison.compareRef,
        filePath: fileChange.newFilePath,
        title: l10n.showBlameAtCommit
      };
    }
    if (fileChange.type === "D") {
      const firstParent = expanded.commitDetails?.parents[0];
      if (firstParent === undefined || firstParent === "") return null;
      return {
        rev: firstParent,
        filePath: fileChange.oldFilePath,
        title: l10n.showBlameBeforeDeletion
      };
    }
    let rev: string | null = expanded.hash === "*" ? null : expanded.hash;
    if (fileChange.untracked === true) rev = `${expanded.hash}^3`;
    return {
      rev,
      filePath: fileChange.newFilePath,
      title: l10n.showBlameAtCommit
    };
  }

  private buildGitFileBlameMenuItem(fileChange: GitFileChange): ContextMenuItem | undefined {
    if (!this.isContextMenuActionVisible("commitDetailsViewFile", "showBlame")) return undefined;
    const target = this.resolveGitFileBlameTarget(fileChange);
    if (target === null) return undefined;
    return {
      title: target.title,
      onClick: () =>
        sendMessage({
          command: "showBlame",
          repo: this.currentRepo,
          filePath: target.filePath,
          rev: target.rev
        })
    };
  }

  private buildGitFileContextMenu(
    fileChange: GitFileChange,
    sourceElem: HTMLElement
  ): ContextMenuElement[] {
    const menu: ContextMenuElement[] = [];
    const revisionFileExists = this.gitFileExistsAtRevision(fileChange);

    this.pushFileDiffItems(menu, fileChange);
    menu.push(this.buildGitFileBlameMenuItem(fileChange));

    if (revisionFileExists) {
      menu.push(
        this.isContextMenuActionVisible("commitDetailsViewFile", "viewFileAtRevision")
          ? {
              title: l10n.viewFileAtRevision,
              onClick: () => this.viewGitFileAtRevision(fileChange)
            }
          : undefined,
        this.isContextMenuActionVisible("commitDetailsViewFile", "compareWithWorkingTree")
          ? {
              title: l10n.compareFileWithWorkingTree,
              onClick: () => this.compareGitFileWithWorkingTree(fileChange)
            }
          : undefined
      );
    }

    if (
      fileChange.type !== "D" &&
      this.isContextMenuActionVisible("commitDetailsViewFile", "openFile")
    ) {
      menu.push({
        title: l10n.openFile,
        onClick: () => this.openWorkingFile(fileChange.newFilePath)
      });
    }

    if (
      revisionFileExists &&
      this.isContextMenuActionVisible("commitDetailsViewFile", "resetFileToRevision")
    ) {
      menu.push(null, {
        title: l10n.resetFileToRevision + ELLIPSIS,
        onClick: () => this.showResetFileToRevisionDialog(fileChange, sourceElem)
      });
    }

    if (menu.length > 0) menu.push(null);
    menu.push(
      this.isContextMenuActionVisible("commitDetailsViewFile", "copyAbsoluteFilePath")
        ? {
            title: l10n.copyAbsoluteFilePath,
            onClick: () =>
              this.copyFilePathToClipboard(this.absoluteFilePathForRepo(fileChange.newFilePath))
          }
        : undefined,
      this.isContextMenuActionVisible("commitDetailsViewFile", "copyRelativeFilePath")
        ? {
            title: l10n.copyRelativeFilePath,
            onClick: () => this.copyFilePathToClipboard(fileChange.newFilePath)
          }
        : undefined
    );

    return menu;
  }

  private gitFileExistsAtRevision(fileChange: GitFileChange) {
    if (this.expandedCommit?.comparison !== null && this.expandedCommit?.comparison !== undefined) {
      return this.expandedCommit.hash !== "*";
    }
    return (
      this.expandedCommit !== null && this.expandedCommit.hash !== "*" && fileChange.type !== "D"
    );
  }

  private swapCommitComparison() {
    const expanded = this.expandedCommit;
    const comparison = expanded?.comparison;
    const srcElem = expanded?.srcElem;
    if (
      expanded === null ||
      comparison === null ||
      comparison === undefined ||
      srcElem === null ||
      srcElem === undefined
    ) {
      return;
    }
    const {
      baseRef: swappedCompareRef,
      compareRef: swappedBaseRef,
      baseLabel: swappedCompareLabel,
      compareLabel: swappedBaseLabel
    } = comparison;
    this.loadCommitComparison(srcElem, expanded.hash, swappedBaseRef, swappedCompareRef, {
      baseLabel: swappedBaseLabel,
      compareLabel: swappedCompareLabel
    });
  }

  private openComparisonInExternalDiffTool() {
    const comparison = this.expandedCommit?.comparison;
    if (comparison === null || comparison === undefined) return;
    // The refs, never their labels: a label is display text (a picked name
    // or "Working Tree"), while the backend resolves refs to hashes.
    sendMessage({
      command: "openExternalDirDiff",
      repo: this.currentRepo,
      baseRef: comparison.baseRef,
      compareRef: comparison.compareRef
    });
  }

  private openAllComparisonChanges() {
    const comparison = this.expandedCommit?.comparison;
    const commitDetails = this.expandedCommit?.commitDetails;
    if (
      comparison === null ||
      comparison === undefined ||
      commitDetails === null ||
      commitDetails === undefined
    ) {
      return;
    }
    // The refs, never their labels, as the external diff tool takes them:
    // every opened version then belongs to the points this comparison
    // lists, even if a picked name has moved since. The files travel in
    // the comparison's own order, each as `viewDiff` sends one file.
    sendMessage({
      command: "viewComparisonChanges",
      repo: this.currentRepo,
      oldRef: comparison.baseRef,
      newRef: comparison.compareRef,
      fileChanges: commitDetails.fileChanges.map((fileChange) => ({
        oldFilePath: fileChange.oldFilePath,
        newFilePath: fileChange.newFilePath,
        type: fileChange.type
      }))
    });
  }

  private comparisonDisplayLabels(
    comparison: CommitComparison | null
  ): CommitComparisonDisplay | null {
    if (comparison === null) return null;
    return {
      base: comparison.baseLabel ?? this.displayHash(comparison.baseRef),
      compare: comparison.compareLabel ?? this.displayHash(comparison.compareRef)
    };
  }

  private getExpandedFileRevision(fileChange: GitFileChange): string | null {
    if (this.expandedCommit === null) return null;
    if (this.expandedCommit.comparison === null) return this.expandedCommit.hash;
    return fileChange.type === "D"
      ? this.expandedCommit.comparison.baseRef
      : this.expandedCommit.comparison.compareRef;
  }

  private viewGitFileDiff(fileChange: GitFileChange) {
    this.sendFileDiffMessage("viewDiff", fileChange);
  }

  private openGitFileInDiffTab(fileChange: GitFileChange) {
    this.sendFileDiffMessage("openDiffTab", fileChange);
  }

  // One builder for both diff surfaces, so "Open in GGL Diff" always opens
  // the same two revisions "View Diff" would (comparison labels as refs,
  // "*" for the working tree, "<hash>^3" for a stashed untracked file).
  private sendFileDiffMessage(command: "viewDiff" | "openDiffTab", fileChange: GitFileChange) {
    if (this.expandedCommit === null) return;
    const comparison = this.expandedCommit.comparison;
    const hash = this.expandedCommit.hash;
    // A stashed untracked file lives only in the stash's third parent, so
    // its new side reads from there instead of the stash commit itself.
    const untrackedRefs =
      comparison === null && fileChange.untracked === true
        ? { oldRef: `${hash}^`, newRef: `${hash}^3` }
        : null;
    sendMessage({
      command,
      repo: this.currentRepo,
      commitHash: hash,
      ...(comparison === null
        ? (untrackedRefs ?? {})
        : {
            // A label is the ref name the user picked, so it resolves to the
            // same side (as `HEAD` already does) and names the diff title.
            // The working tree's label is display text, not a ref, so its
            // "*" side travels as itself and the handler titles it.
            oldRef: comparison.baseRef === "*" ? "*" : (comparison.baseLabel ?? comparison.baseRef),
            newRef:
              comparison.compareRef === "*"
                ? "*"
                : (comparison.compareLabel ?? comparison.compareRef)
          }),
      oldFilePath: fileChange.oldFilePath,
      newFilePath: fileChange.newFilePath,
      type: fileChange.type
    });
  }

  private viewGitFileAtRevision(fileChange: GitFileChange) {
    const revision = this.getExpandedFileRevision(fileChange);
    if (revision === null || this.expandedCommit === null) return;
    const commitHash =
      fileChange.untracked === true && this.expandedCommit.comparison === null
        ? `${this.expandedCommit.hash}^3`
        : revision;
    sendMessage({
      command: "viewFileAtRevision",
      repo: this.currentRepo,
      commitHash,
      filePath: fileChange.newFilePath
    });
  }

  private compareGitFileWithWorkingTree(fileChange: GitFileChange) {
    const commitHash = this.getExpandedFileRevision(fileChange);
    if (commitHash === null) return;
    sendMessage({
      command: "compareFileWithWorkingTree",
      repo: this.currentRepo,
      commitHash,
      filePath: fileChange.newFilePath
    });
  }

  private openWorkingFile(filePath: string) {
    sendMessage({
      command: "openFile",
      repo: this.currentRepo,
      filePath
    });
  }

  private showResetFileToRevisionDialog(fileChange: GitFileChange, sourceElem: HTMLElement) {
    const commitHash = this.getExpandedFileRevision(fileChange);
    if (commitHash === null) return;
    const filePath = fileChange.newFilePath;
    showConfirmationDialog(
      l10n.dialogResetFileToRevisionConfirm
        .replace("{0}", escapeHtml(filePath))
        .replace("{1}", abbrevCommit(commitHash, this.config.shortHashLength)),
      () => {
        sendMessage({
          command: "resetFileToRevision",
          repo: this.currentRepo,
          commitHash,
          filePath
        });
        showActionRunningDialog(l10n.statusResettingFileToRevision);
      },
      sourceElem
    );
  }

  private copyFilePathToClipboard(filePath: string) {
    sendMessage({
      command: "copyToClipboard",
      type: "File Path",
      data: filePath
    });
  }

  private absoluteFilePathForRepo(filePath: string) {
    const separator =
      this.currentRepo.includes("\\") && !this.currentRepo.includes("/") ? "\\" : "/";
    return `${trimRepoTrailingSeparators(this.currentRepo)}${separator}${filePath
      .split("/")
      .join(separator)}`;
  }

  private setCommitDetailsSectionOpen(section: CommitDetailsSection, open: boolean) {
    if (this.expandedCommit === null) return;
    if (section === "summary") {
      this.expandedCommit.summaryOpen = open;
    } else {
      this.expandedCommit.filesOpen = open;
    }

    const elem = document.getElementById("commitDetails");
    if (elem !== null) {
      this.applyCommitDetailsSectionClasses(elem);
      this.applyCommitDetailsHeight(elem);
      this.updateCommitDetailsToggle("summary", this.expandedCommit.summaryOpen);
      this.updateCommitDetailsToggle("files", this.expandedCommit.filesOpen);
    }
    this.saveState();
    this.renderGraph();
  }

  private applyCommitDetailsSectionClasses(elem: HTMLElement) {
    if (this.expandedCommit === null) return;
    elem.classList.toggle("summaryCollapsed", !this.expandedCommit.summaryOpen);
    elem.classList.toggle("filesCollapsed", !this.expandedCommit.filesOpen);
  }

  /**
   * Whichever details panel is open owns the shared height, so the resize
   * handle drives one of them without caring which. At most one is ever open
   * (see the uncommitted-details note above), so the `??` is a selection, not
   * a precedence rule.
   */
  private detailsHeightOwner(): { detailsHeight: number } | null {
    return this.expandedCommit ?? this.uncommittedView;
  }

  private getCommitDetailsRenderedHeight() {
    const owner = this.detailsHeightOwner();
    if (owner === null) return COMMIT_DETAILS_DEFAULT_HEIGHT;
    if (this.expandedCommit !== null) {
      if (!this.expandedCommit.summaryOpen && !this.expandedCommit.filesOpen) {
        return COMMIT_DETAILS_COLLAPSED_HEIGHT;
      }
    } else if (
      this.uncommittedView !== null &&
      !this.uncommittedView.stagedOpen &&
      !this.uncommittedView.unstagedOpen
    ) {
      return COMMIT_DETAILS_COLLAPSED_HEIGHT;
    }
    return clampCommitDetailsHeight(owner.detailsHeight);
  }

  private applyCommitDetailsHeight(elem: HTMLElement) {
    elem.style.height = `${this.getCommitDetailsRenderedHeight()}px`;
    this.updateCommitDetailsResizeHandle();
  }

  private updateCommitDetailsResizeHandle() {
    const owner = this.detailsHeightOwner();
    if (owner === null) return;
    document
      .getElementById("commitDetailsResizeHandle")
      ?.setAttribute("aria-valuenow", clampCommitDetailsHeight(owner.detailsHeight).toString());
  }

  private setCommitDetailsHeight(height: number, save = true) {
    const owner = this.detailsHeightOwner();
    if (owner === null) return;
    owner.detailsHeight = clampCommitDetailsHeight(height);
    const elem = document.getElementById("commitDetails");
    if (elem !== null) this.applyCommitDetailsHeight(elem);
    if (save) this.saveState();
    this.renderGraph();
  }

  private startCommitDetailsResize(event: MouseEvent) {
    const owner = this.detailsHeightOwner();
    if (event.button !== 0 || owner === null) return;
    const startY = event.clientY;
    const startHeight = clampCommitDetailsHeight(owner.detailsHeight);
    const resize = (moveEvent: MouseEvent) => {
      moveEvent.preventDefault();
      this.setCommitDetailsHeight(startHeight + moveEvent.clientY - startY, false);
    };
    const stop = () => {
      document.body.classList.remove("commitDetailsResizing");
      document.removeEventListener("mousemove", resize);
      if (this.detailsHeightOwner() !== null) this.saveState();
    };

    event.preventDefault();
    document.body.classList.add("commitDetailsResizing");
    document.addEventListener("mousemove", resize);
    document.addEventListener("mouseup", stop, { once: true });
  }

  private resizeCommitDetailsFromKeyboard(event: KeyboardEvent) {
    const owner = this.detailsHeightOwner();
    if (owner === null) return;
    const currentHeight = clampCommitDetailsHeight(owner.detailsHeight);
    let nextHeight: number;
    switch (event.key) {
      case "ArrowDown":
        nextHeight = currentHeight + COMMIT_DETAILS_KEYBOARD_RESIZE_STEP;
        break;
      case "ArrowUp":
        nextHeight = currentHeight - COMMIT_DETAILS_KEYBOARD_RESIZE_STEP;
        break;
      case "PageDown":
        nextHeight = currentHeight + COMMIT_DETAILS_KEYBOARD_RESIZE_STEP * 5;
        break;
      case "PageUp":
        nextHeight = currentHeight - COMMIT_DETAILS_KEYBOARD_RESIZE_STEP * 5;
        break;
      case "End":
        nextHeight = COMMIT_DETAILS_MAX_HEIGHT;
        break;
      case "Home":
        nextHeight = COMMIT_DETAILS_MIN_HEIGHT;
        break;
      default:
        return;
    }

    event.preventDefault();
    this.setCommitDetailsHeight(nextHeight);
  }

  private updateCommitDetailsToggle(section: CommitDetailsSection, open: boolean) {
    const capitalizedSection = section === "summary" ? "Summary" : "Files";
    const toggle = document.getElementById(
      `commitDetails${capitalizedSection}Toggle`
    ) as HTMLButtonElement | null;
    const body = document.getElementById(`commitDetails${capitalizedSection}Body`);
    if (toggle === null || body === null) return;

    const label =
      section === "summary"
        ? getSectionToggleLabel(open, l10n.detailCollapseSummary, l10n.detailExpandSummary)
        : getSectionToggleLabel(open, l10n.detailCollapseFiles, l10n.detailExpandFiles);
    toggle.setAttribute("aria-expanded", open.toString());
    toggle.setAttribute("aria-label", label);
    toggle.querySelector(".commitDetailsToggleGlyph")?.replaceChildren(open ? "-" : "+");
    body.classList.toggle("hidden", !open);
  }
}

function isCommitDetailsSection(section: string | undefined): section is CommitDetailsSection {
  return section === "summary" || section === "files";
}

function getSectionToggleLabel(open: boolean, collapseLabel: string, expandLabel: string): string {
  return open ? collapseLabel : expandLabel;
}

function isEditableTarget(target: EventTarget | null): boolean {
  return (
    target instanceof HTMLInputElement ||
    target instanceof HTMLTextAreaElement ||
    target instanceof HTMLSelectElement ||
    (target instanceof HTMLElement && target.isContentEditable)
  );
}

function isDialogActive(): boolean {
  return dialog.classList.contains("active");
}

function isContextMenuActive(): boolean {
  return contextMenu.classList.contains("active");
}

const contextMenu = requireElement("contextMenu");
let contextMenuSource: HTMLElement | null = null;
const dialog = requireElement("dialog");
const dialogBacking = requireElement("dialogBacking");
const dialogFocus = createDialogFocus(dialog);
let dialogMenuSource: HTMLElement | null = null;
/** The agent's proposal that the rebase editor shows, until it is started or closed. */
let shownProposalId: string | null = null;
/** The agent's commit that the dialog shows, until it is committed or closed. */
let shownCommitProposalId: string | null = null;
let commitProposalTimer: ReturnType<typeof setTimeout> | null = null;

function clearCommitProposalTimer(): void {
  if (commitProposalTimer === null) return;
  clearTimeout(commitProposalTimer);
  commitProposalTimer = null;
}
/**
 * Runs once when the dialog is dismissed without taking its action: the button,
 * Escape, or another dialog replacing it. For a dialog that holds the page in a
 * state only its answer can leave, such as a reveal waiting on its loading
 * screen. The action clears it first.
 */
let dialogDismissCallback: (() => void) | null = null;
const restoredState = vscode.getState();
const gitGraph = new GitGraphView(
  viewState.repos,
  viewState.lastActiveRepo,
  {
    autoCenterCommitDetailsView: viewState.autoCenterCommitDetailsView,
    commitDetailsCompactFolders: viewState.commitDetailsCompactFolders,
    commitDetailsFormatMessage: viewState.commitDetailsFormatMessage,
    commitDetailsFileViewMode: viewState.commitDetailsFileViewMode,
    uncommittedFileViewMode: viewState.uncommittedFileViewMode,
    contextMenuActionsVisibility: viewState.contextMenuActionsVisibility,
    fetchAvatars: viewState.fetchAvatars,
    showSignatureColumn: viewState.showSignatureColumn,
    graphColors: viewState.graphColors,
    customBranchGlobPatterns: viewState.customBranchGlobPatterns,
    graphFontSize: viewState.graphFontSize,
    graphRowHeight: viewState.graphRowHeight,
    graphStyle: viewState.graphStyle,
    revealHighlightColor: viewState.revealHighlightColor,
    grid: { x: 16, y: viewState.graphRowHeight, offsetX: 8, offsetY: 12, expandY: 250 },
    includeReflog: viewState.includeReflog,
    includeOtherRefs: viewState.includeOtherRefs,
    includeUnreachableCommits: viewState.includeUnreachableCommits,
    initialLoadCommits: viewState.initialLoadCommits,
    loadMoreCommits: viewState.loadMoreCommits,
    muteCommitsNotAncestorsOfHead: viewState.muteCommitsNotAncestorsOfHead,
    muteMergeCommits: viewState.muteMergeCommits,
    boldCheckedOutCommit: viewState.boldCheckedOutCommit,
    showWorktreeChanges: viewState.showWorktreeChanges,
    colorCommitTypes: viewState.colorCommitTypes ?? false,
    fetchTagsByDefault: viewState.fetchTagsByDefault,
    showTagRemotes: parseTagRemotesMode(viewState.showTagRemotes),
    refBadgeOverflow: parseRefBadgeOverflowMode(viewState.refBadgeOverflow),
    worktreePathTemplate: normalizeWorktreePathTemplate(viewState.worktreePathTemplate),
    addTagAutoIncrementName: viewState.addTagAutoIncrementName ?? false,
    addTagShowPushTargets: viewState.addTagShowPushTargets ?? false,
    mergeNoFastForward: viewState.mergeNoFastForward,
    pullBranchNoFastForward: viewState.pullBranchNoFastForward,
    createBranchCheckout: viewState.createBranchCheckout,
    createBranchShowPushTargets: viewState.createBranchShowPushTargets ?? false,
    multiMergeShowLaneMode: viewState.multiMergeShowLaneMode ?? false,
    onlyFollowFirstParent: viewState.onlyFollowFirstParent,
    showCurrentBranchByDefault: viewState.showCurrentBranchByDefault,
    showRemoteBranches: viewState.showRemoteBranches,
    remotesControl: parseRemotesControlMode(viewState.remotesControl),
    showStashes: viewState.showStashes,
    stashDisplay: viewState.stashDisplay ?? "both",
    showTags: viewState.showTags,
    showPushAllTagsButton: viewState.showPushAllTagsButton ?? false,
    showPullButton: viewState.showPullButton ?? false,
    showSyncBranch: viewState.showSyncBranch ?? false,
    showStatusStrip: viewState.showStatusStrip ?? true,
    shortHashLength: viewState.shortHashLength
  },
  restoredState && "gitRepos" in restoredState ? restoredState : null
);
const actionErrorLabels = {
  addRemote: l10n.unableToAddRemote,
  addTag: l10n.unableToAddTag,
  applyStash: l10n.unableToApplyStash,
  branchFromStash: l10n.unableToBranchFromStash,
  checkoutBranch: l10n.unableToCheckoutBranch,
  checkoutAndFastForward: l10n.unableToCheckoutAndFastForward,
  checkoutCommit: l10n.unableToCheckoutCommit,
  cherrypickCommit: l10n.unableToCherryPick,
  cleanUntrackedFiles: l10n.unableToCleanUntracked,
  createPullRequest: l10n.unableToCreatePullRequest,
  deleteBranch: l10n.unableToDeleteBranch,
  pruneMergedBranches: l10n.unableToPruneMergedBranches,
  syncBranch: l10n.unableToSyncBranch,
  pruneWorktrees: l10n.unableToPruneWorktrees,
  lockWorktree: l10n.unableToLockWorktree,
  unlockWorktree: l10n.unableToUnlockWorktree,
  moveWorktree: l10n.unableToMoveWorktree,
  removeWorktree: l10n.unableToRemoveWorktree,
  repairWorktree: l10n.unableToRepairWorktree,
  openWorktree: l10n.unableToOpenWorktree,
  addWorktreeToWorkspace: l10n.unableToAddWorktreeToWorkspace,
  revealWorktree: l10n.unableToRevealWorktree,
  switchGraphToWorktree: l10n.unableToSwitchGraphToWorktree,
  deleteRemote: l10n.unableToDeleteRemote,
  deleteRemoteBranch: l10n.unableToDeleteRemoteBranch,
  deleteOtherRef: l10n.unableToDeleteRef,
  deleteTag: l10n.unableToDeleteTag,
  deleteUserDetails: l10n.unableToDeleteUserDetails,
  dropCommit: l10n.unableToDropCommit,
  dropCommitSelection: l10n.unableToDropSelection,
  dropStash: l10n.unableToDropStash,
  editHeadCommitMessage: l10n.unableToEditMessage,
  editRemote: l10n.unableToEditRemote,
  editUserDetails: l10n.unableToEditUserDetails,
  exportRepoConfig: l10n.unableToExportRepoConfig,
  fetchIntoLocalBranch: l10n.unableToFetchBranch,
  fetchRemotes: l10n.unableToFetch,
  fetchTags: l10n.unableToFetchTags,
  mergeBranch: l10n.unableToMergeBranch,
  mergeCommit: l10n.unableToMergeCommit,
  multiMerge: l10n.unableToMultiMerge,
  popStash: l10n.unableToPopStash,
  pullBranch: l10n.unableToPullBranch,
  pruneRemote: l10n.unableToPruneRemote,
  pushBranch: l10n.unableToPushBranch,
  pushStash: l10n.unableToPushStash,
  pushTag: l10n.unableToPushTag,
  pushAllTags: l10n.unableToPushAllTags,
  renameBranch: l10n.unableToRenameBranch,
  resetFileToRevision: l10n.unableToResetFileToRevision,
  resetUncommittedChanges: l10n.unableToResetUncommitted,
  stageFiles: l10n.unableToStageFiles,
  resetToCommit: l10n.unableToReset,
  rebaseCurrentBranch: l10n.unableToRebase,
  interactiveRebase: l10n.unableToStartInteractiveRebase,
  commitProposal: l10n.unableToCommitProposal,
  commitFixup: l10n.unableToCreateAutosquash,
  revertCommit: l10n.unableToRevert,
  squashCommitSelection: l10n.unableToSquashSelection,
  undoLastCommit: l10n.unableToUndoLastCommit,
  unstageFiles: l10n.unableToUnstageFiles,
  updateBranchFromUpstream: l10n.unableToUpdateBranch
} satisfies Partial<Record<GGL.ResponseMessage["command"], string>>;

/**
 * The actions that can create, delete, fetch, or push tags, or change the
 * remotes: the only ones whose in-place refresh asks the remotes for their
 * tags again (`git ls-remote` in the background). After any other action
 * the snapshot stays, and only a shown tag it lacks or that moved is asked
 * for, as on every refresh.
 */
const REMOTE_TAG_REVALIDATING_ACTIONS: ReadonlySet<GGL.ResponseMessage["command"]> = new Set([
  "addTag",
  "deleteTag",
  "pushTag",
  "pushAllTags",
  "fetchRemotes",
  "fetchTags",
  "addRemote",
  "editRemote",
  "deleteRemote",
  "pruneRemote"
]);

function handleCreateBranchResponse(
  msg: Extract<GGL.ResponseMessage, { command: "createBranch" }>
) {
  if (msg.status !== null) {
    refreshGraphOrDisplayError(msg.status, l10n.unableToCreateBranch);
    return;
  }
  gitGraph.refreshAfterAction();
  if (msg.pushStatus !== undefined && msg.pushStatus !== null) {
    setStatusStrip("error", l10n.unableToPushBranch);
    showErrorDialog(l10n.unableToPushBranch, msg.pushStatus, null);
  }
}

/** Some branches can be gone although others were kept, so this refreshes, then reports both. */
function reportPrunedBranches(result: GitPrunedBranches) {
  if (result.deleted.length > 0 || result.removedWorktrees.length > 0) {
    gitGraph.refreshAfterAction();
  }
  setStatusStrip("error", l10n.someBranchesNotDeleted);
  showInfoDialog(errorDialogHtml(l10n.someBranchesNotDeleted, null), pruneMergedReport(result));
}

function handleActionResponse(msg: GGL.ResponseMessage) {
  if (msg.command === "addTag" && msg.pushFailed) {
    // The tag was created and only the push failed: refresh so the new tag
    // shows, then report the push. Refresh first, as a hard refresh closes
    // every open dialog, the error included.
    gitGraph.refresh(true);
    setStatusStrip("error", l10n.unableToPushTag);
    showErrorDialog(l10n.unableToPushTag, msg.status, null);
    return true;
  }
  if (msg.command === "pruneMergedBranches" && msg.failed !== undefined) {
    reportPrunedBranches({
      deleted: msg.deleted ?? [],
      failed: msg.failed,
      removedWorktrees: msg.removedWorktrees ?? []
    });
    return true;
  }
  if (msg.command === "addWorktree") {
    gitGraph.finishCreateWorktree(msg.status);
    return true;
  }
  if (msg.command === "createBranch") {
    handleCreateBranchResponse(msg);
    return true;
  }
  if (msg.command === "importRepoConfig") {
    if (msg.status === null && msg.state !== null) gitGraph.replaceRepoState(msg.repo, msg.state);
    refreshGraphOrDisplayError(msg.status, l10n.unableToImportRepoConfig);
    return true;
  }
  if (msg.command === "updateExtensionSetting") {
    gitGraph.acceptExtensionSettingsUpdate(
      msg.settings,
      msg.status,
      l10n.unableToUpdateExtensionSetting,
      [msg.key],
      msg.reloadRequired
    );
    return true;
  }
  if (msg.command === "exportExtensionSettings") {
    handleExtensionSettingsFileResponse(msg.status, l10n.unableToExportExtensionSettings);
    return true;
  }
  if (msg.command === "importExtensionSettings") {
    gitGraph.acceptExtensionSettingsUpdate(
      msg.settings,
      msg.status,
      l10n.unableToImportExtensionSettings,
      msg.importedKeys,
      msg.reloadRequired
    );
    return true;
  }

  if (
    (msg.command === "deleteUserDetails" || msg.command === "editUserDetails") &&
    msg.status !== null
  ) {
    // One value can be changed although the other one could not be. Refresh
    // first, as a hard refresh closes every open dialog, the error included.
    gitGraph.refreshAfterAction();
  }

  const errorLabel = actionErrorLabels[msg.command as keyof typeof actionErrorLabels];
  if (errorLabel === undefined || !("status" in msg)) return false;
  refreshGraphOrDisplayError(
    msg.status,
    errorLabel,
    REMOTE_TAG_REVALIDATING_ACTIONS.has(msg.command)
  );
  return true;
}

/* Command Processing */
type ResponseHandlerMap = {
  [Command in GGL.ResponseMessage["command"]]?: (
    msg: Extract<GGL.ResponseMessage, { command: Command }>
  ) => void;
};

const responseHandlers: ResponseHandlerMap = {
  operationState: (msg) => gitGraph.loadOperationState(msg),
  rebaseRange: (msg) => gitGraph.loadRebaseRange(msg),
  rebasePrediction: (msg) => gitGraph.loadRebasePrediction(msg),
  rebaseDialogPrediction: (msg) => gitGraph.loadRebaseDialogPrediction(msg),
  fixupDialogInfo: (msg) => gitGraph.loadFixupDialogInfo(msg),
  continueRebase: (msg) => gitGraph.finishRebaseControl(msg.status, l10n.unableToContinueRebase),
  continueMultiMerge: (msg) =>
    gitGraph.finishRebaseControl(msg.status, l10n.unableToContinueMultiMerge),
  abortMultiMerge: (msg) => gitGraph.finishRebaseControl(msg.status, l10n.unableToAbortMultiMerge),
  skipRebase: (msg) => gitGraph.finishRebaseControl(msg.status, l10n.unableToSkipRebase),
  abortRebase: (msg) => gitGraph.finishRebaseControl(msg.status, l10n.unableToAbortRebase),
  remoteTags: (msg) => gitGraph.loadRemoteTags(msg),
  worktreeChanges: (msg) => gitGraph.loadWorktreeChanges(msg),
  worktreeStatus: (msg) => gitGraph.loadWorktreeStatus(msg),
  branchPushDefaults: (msg) =>
    gitGraph.loadBranchPushDefaults(msg.requestId, {
      upstreamRemote: msg.upstreamRemote,
      pushRemote: msg.pushRemote
    }),
  mergedBranches: (msg) => gitGraph.loadMergedBranches(msg),
  branchSyncState: (msg) => gitGraph.loadBranchSyncState(msg),
  nearestTag: (msg) => gitGraph.loadNearestTag(msg),
  commitComparison: handleCommitComparisonResponse,
  commitDetails: handleCommitDetailsResponse,
  commitSignatures: (msg) =>
    gitGraph.loadCommitSignatures(
      msg.requestId,
      msg.repo,
      msg.signatures,
      msg.error === null ? null : formatQueryError(msg.error)
    ),
  componentStatus: (msg) => {
    applyComponentStatus(msg.components);
    gitGraph.setStatisticsAvailable(msg.components.engine.state === "active");
  },
  copyToClipboard: handleCopyToClipboardResponse,
  createArchive: handleCreateArchiveResponse,
  enableRepoSetting: (msg) => gitGraph.enableRepoSetting(msg.repo, msg.setting),
  fetchAvatar: (msg) => gitGraph.loadAvatar(msg.email, msg.image),
  fileIcons: (msg) => gitGraph.loadFileIcons(msg),
  fileIconThemeChanged: () => gitGraph.handleFileIconThemeChanged(),
  loadBranches: (msg) =>
    gitGraph.loadBranches({
      requestId: msg.requestId,
      branches: msg.branches,
      head: msg.head,
      hard: msg.hard,
      isRepo: msg.isRepo,
      worktrees: msg.worktrees,
      upstreams: msg.upstreams,
      errorReason: formatQueryError(msg.error)
    }),
  loadCommits: (msg) =>
    gitGraph.loadCommits(
      msg.requestId,
      msg.commits,
      msg.head,
      msg.moreCommitsAvailable,
      msg.hard,
      formatQueryError(msg.error)
    ),
  loadRepoInfo: (msg) => gitGraph.loadRepoInfo(msg.requestId, msg.repoInfo),
  loadExtensionSettings: (msg) =>
    gitGraph.loadExtensionSettings(msg.requestId, msg.settings, msg.status),
  loadRepos: (msg) => gitGraph.loadRepos(msg.repos, msg.lastActiveRepo, msg.layout),
  compareFileWithWorkingTree: (msg) =>
    handleSuccessFlagResponse(msg, l10n.unableToCompareFileWithWorkingTree),
  openExternalDirDiff: handleExternalDirDiffResponse,
  openExternalUrl: (msg) => handleSuccessFlagResponse(msg, l10n.unableToOpenExternalUrl),
  openFile: (msg) => handleSuccessFlagResponse(msg, l10n.unableToOpenFile),
  openSourceControl: (msg) => handleSuccessFlagResponse(msg, l10n.unableToOpenSourceControl),
  refresh: () => gitGraph.refresh(false),
  refreshWorktreeChanges: () => gitGraph.refreshWorktreeChanges(),
  pickFolder: (msg) => finishFolderPick(msg),
  resolveRef: (msg) =>
    gitGraph.loadResolvedComparison(msg.requestId, msg.hash, formatQueryError(msg.error)),
  fileHistory: (msg) =>
    gitGraph.loadFileHistoryResults(
      msg.requestId,
      msg.repo,
      msg.filePath,
      msg.commits,
      msg.hasMore,
      formatQueryError(msg.error)
    ),
  showFileHistory: (msg) => gitGraph.showFileHistory(msg.repo, msg.filePath),
  startHistorySearch: () => gitGraph.openDeepSearch(),
  subversionTrace: (msg) => gitGraph.loadSubversionTrace(msg),
  showPruneWorktrees: () => gitGraph.showPruneWorktrees(),
  showRebaseProposal: (msg) => gitGraph.showRebaseProposal(msg.proposal),
  closeRebaseProposal: (msg) => gitGraph.closeRebaseProposal(msg.id, msg.reason),
  showCommitProposal: (msg) => gitGraph.showCommitProposal(msg.proposal),
  closeCommitProposal: (msg) => gitGraph.closeCommitProposal(msg.id, msg.reason),
  showCommit: (msg) => gitGraph.showCommit(msg.repo, msg.commitHash, msg.enable),
  tagDetails: handleTagDetailsResponse,
  uncommittedDetails: handleUncommittedDetailsResponse,
  openDiffTab: (msg) => handleSuccessFlagResponse(msg, l10n.unableToViewDiff),
  viewDiff: (msg) => handleSuccessFlagResponse(msg, l10n.unableToViewDiff),
  viewComparisonChanges: handleViewComparisonChangesResponse,
  viewFileAtRevision: (msg) => handleSuccessFlagResponse(msg, l10n.unableToViewFileAtRevision)
};

window.addEventListener("message", handleMessageEvent);
initComponentStatus(() => sendMessage({ command: "componentStatus" }));
sendMessage({ command: "graphReady" });

function handleMessageEvent(event: MessageEvent) {
  if (event.origin !== globalThis.location.origin) return;
  handleResponseMessage(event.data as GGL.ResponseMessage);
}

function handleResponseMessage(msg: GGL.ResponseMessage) {
  if (handleActionResponse(msg)) return;
  const handler = responseHandlers[msg.command] as ((msg: GGL.ResponseMessage) => void) | undefined;
  handler?.(msg);
}

function handleCommitDetailsResponse(
  msg: Extract<GGL.ResponseMessage, { command: "commitDetails" }>
) {
  if (msg.commitDetails === null) {
    gitGraph.hideCommitDetails();
    showErrorDialog(l10n.unableToLoadCommitDetails, formatQueryError(msg.error), null);
    return;
  }

  gitGraph.showCommitDetails(
    msg.commitDetails,
    generateGitFileTree(msg.commitDetails.fileChanges, {
      compactFolders: viewState.commitDetailsCompactFolders
    })
  );
}

function handleUncommittedDetailsResponse(
  msg: Extract<GGL.ResponseMessage, { command: "uncommittedDetails" }>
) {
  gitGraph.handleUncommittedDetailsResponse(msg);
}

function handleCommitComparisonResponse(
  msg: Extract<GGL.ResponseMessage, { command: "commitComparison" }>
) {
  if (msg.commitDetails === null) {
    gitGraph.hideCommitDetails();
    showErrorDialog(l10n.unableToLoadCommitComparison, formatQueryError(msg.error), null);
    return;
  }

  gitGraph.showCommitDetails(
    msg.commitDetails,
    generateGitFileTree(msg.commitDetails.fileChanges, {
      compactFolders: viewState.commitDetailsCompactFolders
    })
  );
}

function handleTagDetailsResponse(msg: Extract<GGL.ResponseMessage, { command: "tagDetails" }>) {
  if (msg.tagDetails === null) {
    showErrorDialog(l10n.unableToLoadTagDetails, formatQueryError(msg.error), null);
    setStatusStrip("error", l10n.unableToLoadTagDetails);
    return;
  }

  gitGraph.showTagDetails(msg.tagDetails);
}

function handleCopyToClipboardResponse(
  msg: Extract<GGL.ResponseMessage, { command: "copyToClipboard" }>
) {
  if (msg.success !== false) return;
  const typeLabel: Record<string, string> = {
    "Commit Hash": l10n.typeCommitHash,
    "Commit Subject": l10n.typeCommitSubject,
    "Tag Name": l10n.typeTagName,
    "Tag Hash": l10n.typeTagHash,
    "Tag Message": l10n.typeTagMessage,
    "Branch Name": l10n.typeBranchName,
    "Stash Name": l10n.typeStashName,
    "Stash Hash": l10n.typeStashHash,
    "File Path": l10n.typeFilePath
  };
  showErrorDialog(
    l10n.unableToCopyToClipboard.replace("{0}", typeLabel[msg.type] ?? msg.type),
    null,
    null
  );
}

function handleCreateArchiveResponse(
  msg: Extract<GGL.ResponseMessage, { command: "createArchive" }>
) {
  if (msg.status === null) {
    hideDialog();
    setStatusStrip("ready", l10n.statusReady);
    return;
  }

  showErrorDialog(l10n.unableToCreateArchive, msg.status, null);
  setStatusStrip("error", l10n.unableToCreateArchive);
}

function handleExternalDirDiffResponse(
  msg: Extract<GGL.ResponseMessage, { command: "openExternalDirDiff" }>
) {
  if (!msg.configured) {
    showDialog(
      dialogTitleHtml(escapeHtml(l10n.externalDiffToolNotConfigured)),
      null,
      l10n.dialogDismiss,
      null,
      null
    );
  } else if (msg.success === false) {
    showErrorDialog(l10n.unableToOpenExternalDiffTool, null, null);
  }
}
function handleViewComparisonChangesResponse(
  msg: Extract<GGL.ResponseMessage, { command: "viewComparisonChanges" }>
) {
  // Turning down the large-comparison question is an answer, not a failure.
  if (msg.canceled) return;
  if (msg.success === false) showErrorDialog(l10n.unableToOpenAllChanges, null, null);
}
function handleSuccessFlagResponse(msg: { success: boolean }, errorMessage: string) {
  if (msg.success === false) showErrorDialog(errorMessage, null, null);
}
function handleExtensionSettingsFileResponse(status: string | null, errorMessage: string) {
  if (status === null) {
    hideDialog();
    setStatusStrip("ready", l10n.statusReady);
    return;
  }

  setStatusStrip("error", errorMessage);
  showErrorDialog(errorMessage, status, null);
}

function refreshGraphOrDisplayError(
  status: GitCommandStatus,
  errorMessage: string,
  revalidateRemoteTags = false
) {
  if (status === null) {
    gitGraph.refreshAfterAction({ revalidateRemoteTags });
  } else {
    setStatusStrip("error", errorMessage);
    showErrorDialog(errorMessage, status, null);
  }
}

/* Dates */
function getCommitDate(dateVal: number) {
  const date = new Date(dateVal * 1000);
  let value: string;

  const dateStr = l10n.timeDateFormat
    .replace("DD", String(date.getDate()))
    .replace(
      "MM",
      l10n.timeNeedFormatMonth === "true"
        ? getMonth()[date.getMonth()]
        : String(date.getMonth() + 1)
    )
    .replace("YYYY", String(date.getFullYear()));
  const timeStr = `${pad2(date.getHours())}:${pad2(date.getMinutes())}`;

  switch (viewState.dateFormat) {
    case "Date Only":
      value = dateStr;
      break;
    case "Relative":
      value = formatRelativeDate(date, new Date(), l10n.locale);
      break;
    default:
      value = `${dateStr} ${timeStr}`;
  }
  return { title: `${dateStr} ${timeStr}`, value: value };
}

/* Context Menu */

/**
 * Presentational only: the header carries no `data-index`, so the click
 * handler in `showContextMenu()` can never match it.
 */
function renderContextMenuHeader(header: ContextMenuHeader | undefined): string {
  if (header === undefined) return "";
  const caption =
    header.caption === undefined
      ? ""
      : `<span class="contextMenuHeaderCaption">${escapeHtml(header.caption)}</span>`;
  return (
    `<li class="contextMenuHeader" role="presentation">` +
    `<span class="contextMenuHeaderTitle">${escapeHtml(header.title)}</span>${caption}</li>`
  );
}

function renderContextMenuItem(item: ContextMenuItem, index: number): string {
  const isCheckbox = item.checked !== undefined;
  const isDisabled = item.disabled === true;
  const checkboxClass = isCheckbox ? " contextMenuItemCheckbox" : "";
  const disabledClass = isDisabled ? " contextMenuItemDisabled" : "";
  const checkboxAttributes = isCheckbox
    ? ` role="menuitemcheckbox" aria-checked="${item.checked === true}"`
    : ' role="menuitem"';
  const disabledAttributes = isDisabled ? ' aria-disabled="true"' : "";
  const indexAttribute = isDisabled ? "" : ` data-index="${index}"`;
  const titleAttribute = item.reason === undefined ? "" : ` title="${escapeHtml(item.reason)}"`;
  const checkmark = item.checked === true ? "✓" : "";
  const checkbox = isCheckbox
    ? `<span class="contextMenuCheck" aria-hidden="true">${checkmark}</span>`
    : "";
  const reasonHtml =
    item.reason === undefined
      ? ""
      : `<span class="contextMenuItemReason">${escapeHtml(item.reason)}</span>`;
  return `<li class="contextMenuItem${checkboxClass}${disabledClass}"${indexAttribute}${checkboxAttributes}${disabledAttributes}${titleAttribute}>${checkbox}${item.title}${reasonHtml}</li>`;
}

function renderContextMenuItems(visibleItems: ContextMenuRow[]): string {
  return visibleItems
    .map((item, index) =>
      item === null
        ? '<li class="contextMenuDivider" role="separator"></li>'
        : renderContextMenuItem(item, index)
    )
    .join("");
}

function showContextMenu(
  event: MouseEvent,
  items: ContextMenuElement[],
  sourceElem: HTMLElement,
  header?: ContextMenuHeader
) {
  event.preventDefault();
  const visibleItems = normalizeContextMenuItems(items);
  if (visibleItems.length === 0) {
    hideContextMenu();
    return;
  }

  const html = renderContextMenuHeader(header) + renderContextMenuItems(visibleItems);

  hideContextMenuListener();
  contextMenu.style.opacity = "0";
  contextMenu.className = "active";
  contextMenu.style.maxHeight = `${window.innerHeight}px`;
  contextMenu.innerHTML = html;
  const bounds = contextMenu.getBoundingClientRect();
  contextMenu.style.left = `${
    event.pageX - window.pageXOffset + bounds.width < window.innerWidth
      ? event.pageX - 2
      : event.pageX - bounds.width + 2
  }px`;
  const clientY = event.pageY - window.pageYOffset;
  const preferredTop =
    clientY - 2 + bounds.height < window.innerHeight ? clientY - 2 : clientY - bounds.height + 2;
  contextMenu.style.top = `${Math.max(0, preferredTop) + window.pageYOffset}px`;
  contextMenu.style.opacity = "1";

  addListenerToClass("contextMenuItem", "click", (ev) => {
    ev.stopPropagation();
    if (
      !(ev.currentTarget instanceof HTMLElement) ||
      ev.currentTarget.dataset.index === undefined
    ) {
      return;
    }
    hideContextMenu();
    visibleItems[Number.parseInt(ev.currentTarget.dataset.index, 10)]?.onClick();
  });

  contextMenuSource = sourceElem;
  contextMenuSource.classList.add("contextMenuActive");
}
/**
 * The rows a menu draws from the entries its builder wrote: hidden entries
 * (`undefined`) are left out, and dividers (`null`) are kept only between
 * two items, so a group that ends up empty leaves no stray line.
 */
function normalizeContextMenuItems(items: ContextMenuElement[]): ContextMenuRow[] {
  const visibleItems: ContextMenuRow[] = [];
  let dividerPending = false;

  for (const item of items) {
    if (item === undefined) continue;
    if (item === null) {
      dividerPending = visibleItems.length > 0;
      continue;
    }

    if (dividerPending) {
      visibleItems.push(null);
      dividerPending = false;
    }
    visibleItems.push(item);
  }

  return visibleItems;
}
function hideContextMenu() {
  contextMenu.className = "";
  contextMenu.innerHTML = "";
  contextMenu.style.left = "0px";
  contextMenu.style.top = "0px";
  contextMenu.style.maxHeight = "";
  if (contextMenuSource !== null) {
    contextMenuSource.classList.remove("contextMenuActive");
    contextMenuSource = null;
  }
}

/* Dialogs */
/**
 * Wrap a dialog's opening line as its title.
 *
 * Every popup goes through this, so the step in size and the space below it
 * are identical in all of them. The bottom margin is applied by CSS only when
 * something follows, so a message-only dialog does not carry a trailing gap.
 */
function dialogTitleHtml(inner: string): string {
  return `<div class="dialogTitle">${inner}</div>`;
}
function showConfirmationDialog(
  message: string,
  confirmed: () => void,
  sourceElem: HTMLElement | null
) {
  showDialog(
    dialogTitleHtml(message),
    l10n.dialogYes,
    l10n.dialogCancel,
    () => {
      hideDialog();
      confirmed();
    },
    sourceElem
  );
}
function showRefInputDialog(
  message: string,
  defaultValue: string,
  actionName: string,
  actioned: (value: string) => void,
  sourceElem: HTMLElement | null
) {
  showFormDialog(
    message,
    [{ type: "text-ref", name: "", default: defaultValue }],
    actionName,
    (values) => actioned(values[0]),
    sourceElem
  );
}
function showCheckboxDialog(
  message: string,
  checkboxLabel: string,
  checkboxValue: boolean,
  actionName: string,
  actioned: (value: boolean) => void,
  sourceElem: HTMLElement | null
) {
  showFormDialog(
    message,
    [{ type: "checkbox", name: checkboxLabel, value: checkboxValue }],
    actionName,
    (values) => actioned(values[0] === "checked"),
    sourceElem
  );
}
function showSelectDialog(
  message: string,
  defaultValue: string,
  options: { name: string; value: string }[],
  actionName: string,
  actioned: (value: string) => void,
  sourceElem: HTMLElement | null
) {
  showFormDialog(
    message,
    [{ type: "select", name: "", options: options, default: defaultValue }],
    actionName,
    (values) => actioned(values[0]),
    sourceElem
  );
}
/**
 * A dialog whose whole content is a short list of actions, one button each.
 *
 * Each action gets a full-width row with a short label and its explanation
 * underneath. Branch names belong in the context and descriptions, so long
 * refs never determine the width or alignment of the action labels.
 */
function showChoiceDialog(
  title: string,
  message: string,
  choices: DialogChoice[],
  sourceElem: HTMLElement | null
) {
  const buttons = choices
    .map(
      (choice, index) =>
        `<div id="dialogChoice${index}" class="dialogBtn dialogChoice${
          choice.primary === true ? " dialogBtnPrimary" : ""
        }" role="button" tabindex="0" aria-labelledby="dialogChoiceLabel${index}" aria-describedby="dialogChoiceDescription${index}">
          <span class="dialogChoiceIcon" aria-hidden="true">${octicon(choice.icon)}</span>
          <span class="dialogChoiceText">
            <span class="dialogChoiceLabel" id="dialogChoiceLabel${index}">${escapeHtml(choice.label)}</span>
            <span class="dialogChoiceDescription" id="dialogChoiceDescription${index}">${escapeHtml(choice.description)}</span>
          </span>
        </div>`
    )
    .join("");
  showDialog(
    `${dialogTitleHtml(escapeHtml(title))}<div class="dialogChoiceBody"><p class="dialogChoiceMessage">${message}</p><div class="dialogChoices">${buttons}</div></div>`,
    null,
    l10n.dialogCancel,
    null,
    sourceElem
  );
  dialog.classList.add("choiceDialog");
  // A dismiss-only dialog promotes its dismiss button to primary; here the
  // choices are the actions, so Cancel stays a secondary button.
  const dismiss = document.getElementById("dialogDismiss");
  if (dismiss !== null) {
    dismiss.classList.remove("dialogBtnPrimary");
    dismiss.setAttribute("role", "button");
    dismiss.tabIndex = 0;
    bindDialogChoiceKeyboard(dismiss, hideDialog);
  }
  for (const [index, choice] of choices.entries()) {
    const button = document.getElementById(`dialogChoice${index}`);
    if (button === null) continue;
    const run = () => {
      hideDialog();
      choice.onClick();
    };
    button.addEventListener("click", run);
    bindDialogChoiceKeyboard(button, run);
  }
  document.getElementById("dialogChoice0")?.focus();
}
function bindDialogChoiceKeyboard(button: HTMLElement, run: () => void) {
  button.addEventListener("keydown", (e) => {
    if (e.key !== "Enter" && e.key !== " ") return;
    e.preventDefault();
    // A choice can open a name prompt. The same keypress must not submit it
    // through the document-level Enter handler.
    e.stopPropagation();
    run();
  });
}
function showFormDialog(
  message: string,
  inputs: DialogInput[],
  actionName: string,
  actioned: (values: string[]) => void,
  sourceElem: HTMLElement | null
) {
  const { html, textRefInput } = renderDialogForm(dialogTitleHtml(message), inputs);
  showDialog(
    html,
    actionName,
    l10n.dialogCancel,
    () => {
      if (dialog.className === "active noInput" || dialog.className === "active inputInvalid")
        return;
      const values = getDialogFormValues(inputs);
      hideDialog();
      actioned(values);
    },
    sourceElem
  );

  if (
    textRefInput > -1 ||
    inputs.some(
      (input) =>
        input.dependsOn !== undefined || isRequiredDialogInput(input) || isLiveDialogNote(input)
    )
  ) {
    bindFormDialogInputs(inputs, textRefInput, actionName);
  }
  bindLockedDialogInputs(inputs);
  bindFolderDialogInputs(inputs);
  for (const [index, input] of inputs.entries()) {
    const container = document.getElementById(`dialogInput${index}`);
    if (input.type === "checklist" && container !== null) bindDialogChecklistFilter(container);
  }
  if (textRefInput === -1) focusLeadingTextField(inputs);
}
/** Puts the caret in a form that starts with a text field, so typing works at once. */
function focusLeadingTextField(inputs: DialogInput[]) {
  if (inputs[0]?.type !== "text") return;
  const field = document.getElementById("dialogInput0") as HTMLInputElement | null;
  if (field === null) return;
  field.focus();
  field.setSelectionRange(field.value.length, field.value.length);
}
/** The folder field a Browse click is filling, until the picker answers (W22F). */
let pendingFolderPick: {
  requestId: number;
  field: HTMLInputElement;
  keepFolderName: string | null;
} | null = null;
let folderPickRequests = 0;
/** Shows a folder field's end and keeps its full value as its title. */
function showFolderFieldEnd(field: HTMLInputElement) {
  field.title = field.value;
  field.scrollLeft = field.scrollWidth;
}
/** Wires each folder field's Browse button to the folder picker (W22F). */
function bindFolderDialogInputs(inputs: DialogInput[]) {
  for (const [index, input] of inputs.entries()) {
    if (input.type !== "folder") continue;
    document
      .getElementById(`dialogBrowse${index}`)
      ?.addEventListener("click", () => requestFolderPick(index, input));
    const field = document.getElementById(`dialogInput${index}`) as HTMLInputElement | null;
    if (field !== null) {
      showFolderFieldEnd(field);
      field.addEventListener("input", () => showFolderFieldEnd(field));
    }
  }
}
function requestFolderPick(index: number, input: Extract<DialogInput, { type: "folder" }>) {
  const field = document.getElementById(`dialogInput${index}`) as HTMLInputElement | null;
  if (field === null) return;
  folderPickRequests += 1;
  pendingFolderPick = {
    requestId: folderPickRequests,
    field,
    keepFolderName: input.keepFolderName ?? null
  };
  sendMessage({
    command: "pickFolder",
    requestId: folderPickRequests,
    purpose: input.pickPurpose ?? "createWorktree"
  });
}
/**
 * The value a picked folder gives its field: the folder itself, or, for a
 * field that keeps a folder name, that name inside the picked folder. The
 * separator follows the picked path's own, as `defaultWorktreePath` does.
 */
function folderPickValue(picked: string, keepFolderName: string | null): string {
  if (keepFolderName === null) return picked;
  const separator = picked.includes("\\") ? "\\" : "/";
  // No trailing-separator regex: a quantifier before the anchor is the
  // super-linear shape S8786 bans, so trim as worktreeFolderName does.
  let end = picked.length;
  while (end > 0 && (picked[end - 1] === "/" || picked[end - 1] === "\\")) end -= 1;
  return `${picked.slice(0, end)}${separator}${keepFolderName}`;
}
/** The picker's answer: a picked folder fills the field, and a cancelled picker changes nothing. */
function finishFolderPick(msg: Extract<GGL.ResponseMessage, { command: "pickFolder" }>) {
  const pending = pendingFolderPick;
  if (pending?.requestId !== msg.requestId) return;
  pendingFolderPick = null;
  if (msg.path === null || !pending.field.isConnected) return;
  pending.field.value = folderPickValue(msg.path, pending.keepFolderName);
  // An input event re-runs the dialog's own check, which unblocks the action.
  pending.field.dispatchEvent(new Event("input"));
}
/**
 * Hold locked checkboxes at their forced value.
 *
 * `disabled` would be the obvious way and is the wrong one: it drops the
 * control out of the tab order and greys it, so the value it is reporting
 * becomes hard to read and impossible to reach — exactly when the user most
 * wants to know why it cannot move. The control stays enabled and the change
 * is refused instead, which keeps it focusable, full-contrast, and able to
 * surface its own explanation on focus.
 */
function bindLockedDialogInputs(inputs: DialogInput[]) {
  for (const [index, input] of inputs.entries()) {
    if (input.type !== "checkbox" || input.lock === undefined) continue;
    const elem = document.getElementById(`dialogInput${index}`) as HTMLInputElement | null;
    if (elem === null) continue;
    const forced = input.value;
    // `preventDefault()` is what refuses the toggle, and in a browser it is
    // enough on its own. The re-assert is not redundant belt-and-braces: a
    // checkbox is flipped by the pre-click activation steps *before* any
    // listener runs, and the revert that undoes it runs *after* them — so
    // assigning `checked` inside the handler is overwritten by that revert.
    // Restoring on a microtask lands after the activation steps finish, which
    // holds the control whatever an engine does in between (jsdom, for one,
    // reverts to the post-toggle value rather than the original).
    elem.addEventListener("click", (e) => {
      e.preventDefault();
      queueMicrotask(() => {
        elem.checked = forced;
      });
    });
    elem.addEventListener("keydown", (e) => {
      if (e.key === " " || e.key === "Enter") e.preventDefault();
    });
  }
}
function renderDialogForm(titleHtml: string, inputs: DialogInput[]) {
  // No inputs, no table: an empty form still counted as content after the
  // title, so `.dialogTitle:not(:last-child)` added its gap and the buttons
  // sat well below the text of a message-only form dialog.
  if (inputs.length === 0) return { html: titleHtml, textRefInput: -1 };
  const multiElementForm = inputs.length > 1;
  let textRefInput = -1;
  let html = `${titleHtml}<table class="dialogForm ${multiElementForm ? "multi" : "single"}">`;
  for (let i = 0; i < inputs.length; i++) {
    if (inputs[i].type === "text-ref") textRefInput = i;
    html += renderDialogInputRow(inputs[i], i, multiElementForm, inputs);
  }
  return { html: `${html}</table>`, textRefInput };
}
function renderDialogInputRow(
  input: DialogInput,
  index: number,
  multiElementForm: boolean,
  inputs: DialogInput[]
) {
  const hidden = isDialogInputVisible(inputs, input) ? "" : " hidden";
  if (input.type === "note") {
    const content = dialogNoteContent(input, inputs);
    return `<tr id="dialogInputRow${index}"${hidden}><td colspan="2" class="dialogFormNoteCell"><span class="dialogFormNote">${content}</span></td></tr>`;
  }
  if (input.type === "group") {
    return `<tr id="dialogInputRow${index}"${hidden}><td colspan="2" class="dialogFormGroupCell"><span class="dialogFormGroup">${escapeHtml(input.name)}</span></td></tr>`;
  }
  if (input.type === "list") {
    const items = input.items.map((item) => `<li>${escapeHtml(item)}</li>`).join("");
    const note =
      input.note === undefined
        ? ""
        : `<span class="dialogListNote">${escapeHtml(input.note)}</span>`;
    return `<tr id="dialogInputRow${index}"${hidden}><td colspan="2" class="dialogFormListCell"><ul class="dialogList">${items}</ul>${note}</td></tr>`;
  }
  // A checkbox names itself: its text belongs in the <label> beside the box,
  // never in the form's label column. Splitting them puts the words far from
  // the control and leaves the label column to be squeezed by the input
  // column beside it, which wraps the text one word per line.
  if (input.type === "checkbox") {
    return `<tr id="dialogInputRow${index}"${hidden}><td colspan="2">${renderDialogInput(input, index, false)}</td></tr>`;
  }
  const labelCell = multiElementForm ? `<td>${input.name}</td>` : "";
  return `<tr id="dialogInputRow${index}"${hidden}>${labelCell}<td>${renderDialogInput(input, index, multiElementForm)}</td></tr>`;
}
function renderDialogInput(
  // Value-less rows are rendered by renderDialogInputRow and never reach here.
  input: Exclude<DialogInput, { type: "note" | "group" | "list" }>,
  index: number,
  multiElementForm: boolean
) {
  if (input.type === "select") return renderDialogSelectInput(input, index);
  if (input.type === "checklist") return renderDialogChecklist(input, index);
  if (input.type === "checkbox") return renderDialogCheckboxInput(input, index, multiElementForm);
  if (input.type === "textarea") return renderDialogTextareaInput(input, index);
  if (input.type === "folder") return renderDialogFolderInput(input, index);
  return renderDialogTextInput(input, index);
}
/** A folder field with its Browse button beside it; the picker's answer fills the field (W22F). */
function renderDialogFolderInput(input: Extract<DialogInput, { type: "folder" }>, index: number) {
  // The full path is the field's title: a default longer than the field hides
  // the folder being created, and the end of the path is the part that matters.
  const value = escapeHtml(input.default);
  return `<span class="dialogFormFolder"><input id="dialogInput${index}" type="text" value="${value}" title="${value}"/><button id="dialogBrowse${index}" class="dialogBtn" type="button">${escapeHtml(l10n.dialogCreateWorktreeBrowse)}</button></span>`;
}
function renderDialogSelectInput(input: Extract<DialogInput, { type: "select" }>, index: number) {
  let html = `<select id="dialogInput${index}">`;
  for (const option of input.options) {
    const selected = option.value === input.default ? " selected" : "";
    html += `<option value="${option.value}"${selected}>${escapeHtml(option.name)}</option>`;
  }
  return `${html}</select>`;
}
function renderDialogCheckboxInput(
  input: Extract<DialogInput, { type: "checkbox" }>,
  index: number,
  multiElementForm: boolean
) {
  const checked = input.value ? " checked" : "";
  const label = multiElementForm ? "" : input.name;
  if (input.lock === undefined) {
    return `<span class="dialogFormCheckbox${input.grouped === true ? " grouped" : ""}"><label class="checkRow"><input id="dialogInput${index}" type="checkbox"${checked}/>${label}</label></span>`;
  }
  // Locked: the same control in its forced state. It keeps `checked` (so the
  // submitted value is the real one), stays focusable and full-contrast rather
  // than `disabled`, and is described by the hint so assistive tech gets the
  // reason a sighted user gets from the bubble.
  const hintId = `dialogInputLock${index}`;
  return [
    '<span class="dialogFormCheckbox locked">',
    `<label class="checkRow locked"><input id="dialogInput${index}" type="checkbox"${checked}`,
    ` aria-disabled="true" aria-describedby="${hintId}"/>`,
    `${label}<span class="dialogLockGlyph" aria-hidden="true">?</span></label>`,
    `<span class="dialogLockHint" id="${hintId}" role="tooltip">`,
    `${escapeHtml(input.lock.reason)}</span>`,
    "</span>"
  ].join("");
}
function renderDialogTextInput(
  input: Extract<DialogInput, { type: "text" | "text-ref" }>,
  index: number
) {
  let placeholder = "";
  if (input.type === "text" && input.placeholder !== null) {
    placeholder = ` placeholder="${escapeHtml(input.placeholder)}"`;
  }
  if (input.type !== "text-ref") {
    return `<input id="dialogInput${index}" type="text" value="${escapeHtml(input.default)}"${placeholder}/>`;
  }
  // A refused ref name says why in a line under the field, not only in the
  // blocked button's title, which nobody hovers while the field is red.
  return (
    `<input id="dialogInput${index}" type="text" value="${escapeHtml(input.default)}"${placeholder}` +
    ` aria-describedby="dialogInputError${index}"/>` +
    `<span class="dialogInputError" id="dialogInputError${index}" role="alert"></span>`
  );
}
/** The reason a ref name is refused, in its line under the field; null clears it. */
function setDialogInputError(index: number, message: string | null) {
  const error = document.getElementById(`dialogInputError${index}`);
  if (error !== null) error.textContent = message ?? "";
  const field = document.getElementById(`dialogInput${index}`);
  if (field !== null) {
    if (message === null) field.removeAttribute("aria-invalid");
    else field.setAttribute("aria-invalid", "true");
  }
}
function renderDialogTextareaInput(
  input: Extract<DialogInput, { type: "textarea" }>,
  index: number
) {
  const placeholder =
    input.placeholder === null ? "" : ` placeholder="${escapeHtml(input.placeholder)}"`;
  return `<textarea id="dialogInput${index}"${placeholder}>${escapeHtml(input.default)}</textarea>`;
}
function getDialogFormValues(inputs: DialogInput[]) {
  const values: string[] = [];
  for (let i = 0; i < inputs.length; i++) {
    values.push(getDialogInputValue(inputs[i], i));
  }
  return values;
}
function getDialogInputValue(input: DialogInput, index: number) {
  const elem = document.getElementById(`dialogInput${index}`);
  if (elem === null) return getDialogInputFallbackValue(input);
  if (input.type === "select") return (elem as HTMLSelectElement).value;
  if (input.type === "checklist") return dialogChecklistValue(elem);
  if (input.type === "checkbox")
    return (elem as HTMLInputElement).checked ? "checked" : "unchecked";
  if (input.type === "textarea") return (elem as HTMLTextAreaElement).value;
  return (elem as HTMLInputElement).value;
}
function getDialogInputFallbackValue(input: DialogInput) {
  // Inputs are addressable by id only once the dialog markup is in the DOM,
  // so pre-render checks (e.g. initial dependent-row visibility) read the
  // configured default instead of a live element.
  if (input.type === "checkbox") return input.value ? "checked" : "unchecked";
  if (input.type === "checklist") return dialogChecklistDefaultValue(input);
  if (input.type === "note" || input.type === "group" || input.type === "list") return "";
  return input.default;
}
function isDialogInputVisible(inputs: DialogInput[], input: DialogInput) {
  if (input.dependsOn === undefined) return true;
  const controller = inputs[input.dependsOn.input];
  // A select controls by its option value, a checkbox by "checked": both are
  // what getDialogInputValue already reports for them.
  if (controller?.type !== "select" && controller?.type !== "checkbox") return true;
  return getDialogInputValue(controller, input.dependsOn.input) === input.dependsOn.value;
}
function isRequiredDialogInput(input: DialogInput) {
  return (
    (input.type === "text" ||
      input.type === "textarea" ||
      input.type === "folder" ||
      input.type === "checkbox") &&
    input.required === true
  );
}
type LiveDialogNote = Extract<DialogInput, { type: "note"; live: unknown }>;
function isLiveDialogNote(input: DialogInput): input is LiveDialogNote {
  return input.type === "note" && "live" in input;
}
/** A note's markup: its own HTML, its text, or what a live note says for the form's defaults. */
function dialogNoteContent(input: DialogNoteInput, inputs: DialogInput[]): string {
  if ("html" in input) return input.html;
  if ("live" in input) return escapeHtml(input.live(inputs.map(getDialogInputFallbackValue)).text);
  return escapeHtml(input.text);
}
function isBlockingNoteState(state: DialogLiveNoteState): boolean {
  return state.blocking === true || state.error === true;
}
/** Whether a shown live note holds the action back, like an unfilled required field. */
function hasBlockingLiveNote(inputs: DialogInput[]): boolean {
  const values = getDialogFormValues(inputs);
  return inputs.some(
    (input) =>
      isLiveDialogNote(input) &&
      isDialogInputVisible(inputs, input) &&
      isBlockingNoteState(input.live(values))
  );
}
function getFormDialogInputState(inputs: DialogInput[]) {
  let noInput = hasBlockingLiveNote(inputs);
  let invalidInput = false;
  for (let i = 0; i < inputs.length; i++) {
    const input = inputs[i];
    if (!isDialogInputVisible(inputs, input)) continue;
    const value = getDialogInputValue(input, i);
    if (input.type === "text-ref") {
      if (value === "") noInput = true;
      else if (refInvalid.exec(value) !== null) invalidInput = true;
    } else if (
      isRequiredDialogInput(input) &&
      (input.type === "checkbox" ? value !== "checked" : value.trim() === "")
    ) {
      noInput = true;
    }
  }
  return { noInput, invalidInput };
}
function bindFormDialogInputs(inputs: DialogInput[], textRefInput: number, actionName: string) {
  const dialogAction = requireElement("dialogAction");
  const refreshActionState = () => {
    const { noInput, invalidInput } = getFormDialogInputState(inputs);
    if (textRefInput > -1) {
      setDialogInputError(
        textRefInput,
        invalidInput ? l10n.invalidCharacters.replace("{0}", actionName) : null
      );
    }
    const newClassName = getTextRefDialogClassName(noInput, invalidInput);
    if (dialog.className === newClassName) return;
    dialog.className = newClassName;
    dialogAction.title = invalidInput ? l10n.invalidCharacters.replace("{0}", actionName) : "";
  };

  if (textRefInput > -1) {
    const dialogInput = document.getElementById(
      `dialogInput${textRefInput}`
    ) as HTMLInputElement | null;
    if (dialogInput !== null) {
      if (dialogInput.value === "") dialog.className = "active noInput";
      dialogInput.focus();
      const refInput = inputs[textRefInput];
      if (refInput?.type === "text-ref" && refInput.select === true && dialogInput.value !== "") {
        dialogInput.select();
      }
      dialogInput.addEventListener("keyup", refreshActionState);
    }
  }
  bindDialogInputDependencies(inputs, refreshActionState);
  bindLiveDialogNotes(inputs, refreshActionState);
  for (let i = 0; i < inputs.length; i++) {
    if (!isRequiredDialogInput(inputs[i])) continue;
    const elem = document.getElementById(`dialogInput${i}`);
    elem?.addEventListener("keyup", refreshActionState);
    // Picking a <datalist> suggestion or pasting with the mouse fires
    // `input` without any key, and must unblock the action the same way.
    elem?.addEventListener("input", refreshActionState);
    // A required checkbox unblocks on its change, as a field does on input.
    elem?.addEventListener("change", refreshActionState);
  }
  refreshActionState();
}
function bindDialogInputDependencies(inputs: DialogInput[], refreshActionState: () => void) {
  const controllerIndexes = new Set<number>();
  for (const input of inputs) {
    if (input.dependsOn !== undefined) controllerIndexes.add(input.dependsOn.input);
  }
  for (const index of controllerIndexes) {
    document.getElementById(`dialogInput${index}`)?.addEventListener("change", () => {
      updateDependentDialogInputRows(inputs);
      refreshActionState();
    });
  }
}
function updateDependentDialogInputRows(inputs: DialogInput[]) {
  for (let i = 0; i < inputs.length; i++) {
    const input = inputs[i];
    if (input.dependsOn === undefined) continue;
    const row = document.getElementById(`dialogInputRow${i}`);
    if (row !== null) row.hidden = !isDialogInputVisible(inputs, input);
  }
}
/**
 * Keeps each live note's words in step with its form. Any input changing asks
 * every live note again, and the action's blocked state is derived afresh,
 * since a live note can hold the action back.
 */
function bindLiveDialogNotes(inputs: DialogInput[], refreshActionState: () => void) {
  if (!inputs.some(isLiveDialogNote)) return;
  const refresh = () => {
    updateLiveDialogNotes(inputs);
    refreshActionState();
  };
  for (const [index, input] of inputs.entries()) {
    if (input.type === "note" || input.type === "group" || input.type === "list") continue;
    const elem = document.getElementById(`dialogInput${index}`);
    elem?.addEventListener("change", refresh);
    elem?.addEventListener("input", refresh);
  }
  // The first render is text only; this adds an error's look.
  updateLiveDialogNotes(inputs);
}
function updateLiveDialogNotes(inputs: DialogInput[]) {
  const values = getDialogFormValues(inputs);
  for (const [index, input] of inputs.entries()) {
    if (!isLiveDialogNote(input)) continue;
    const note = document.querySelector(`#dialogInputRow${index} .dialogFormNote`);
    if (note !== null) renderLiveDialogNote(note, input.live(values));
  }
}
function renderLiveDialogNote(note: Element, state: DialogLiveNoteState) {
  note.classList.toggle("error", state.error === true);
  if (state.error === true) note.setAttribute("role", "alert");
  else note.removeAttribute("role");
  note.textContent = state.text;
}
function getTextRefDialogClassName(noInput: boolean, invalidInput: boolean) {
  if (noInput) return "active noInput";
  if (invalidInput) return "active inputInvalid";
  return "active";
}
function errorDialogHtml(message: string, reason: string | null) {
  // The icon gets its own column: inline in the title, a second line of the
  // message continued underneath it. The message is wrapped in one element
  // first, or the flex title would turn each of its inline elements into a
  // column of its own.
  return (
    `<div class="dialogTitle dialogErrorTitle"><span class="dialogErrorIcon">${svgIcons.alert}</span><span class="dialogErrorText">${message}</span></div>` +
    (reason !== null
      ? `<span class="errorReason">${escapeHtml(reason).replaceAll("\n", "<br>")}</span>`
      : "")
  );
}
function showErrorDialog(message: string, reason: string | null, sourceElem: HTMLElement | null) {
  showDialog(errorDialogHtml(message, reason), null, l10n.dialogDismiss, null, sourceElem);
}
/** Rows that only inform, under a ready title: nothing to confirm, only to dismiss. */
function showInfoDialog(titleHtml: string, inputs: DialogInput[]) {
  showDialog(renderDialogForm(titleHtml, inputs).html, null, l10n.dialogDismiss, null, null);
}
/** For a setting that VS Code only accepts once the window has been reloaded. */
function showReloadWindowDialog(message: string, sourceElem: HTMLElement | null) {
  showDialog(
    errorDialogHtml(message, l10n.settingNeedsWindowReload),
    l10n.reloadWindow,
    l10n.dialogDismiss,
    () => {
      hideDialog();
      sendMessage({ command: "reloadWindow" });
    },
    sourceElem
  );
}
function showActionRunningDialog(command: string) {
  setStatusStrip("action", `${command}...`);
  showDialog(
    dialogTitleHtml(`<span id="actionRunning">${svgIcons.loading}${command} ...</span>`),
    null,
    l10n.dialogDismiss,
    null,
    null
  );
}
let activeRebaseEditor: RebaseEditorController | null = null;
function destroyActiveRebaseEditor() {
  if (activeRebaseEditor === null) return;
  activeRebaseEditor.destroy();
  activeRebaseEditor = null;
  if (shownProposalId === null) return;
  sendMessage({ command: "rebaseProposalState", id: shownProposalId, state: "closed" });
  shownProposalId = null;
}

function showDialog(
  html: string,
  actionName: string | null,
  dismissName: string,
  actioned: (() => void) | null,
  sourceElem: HTMLElement | null
) {
  destroyActiveRebaseEditor();
  const replaced = dialogDismissCallback;
  dialogDismissCallback = null;
  replaced?.();
  settleDialogFocus();
  dialogBacking.className = "active";
  dialog.className = "active";
  const dismissClass = actionName === null ? "dialogBtn dialogBtnPrimary" : "dialogBtn";
  const actionButton =
    actionName === null
      ? ""
      : `<div id="dialogAction" class="dialogBtn dialogBtnPrimary">${actionName}</div>`;
  dialog.innerHTML =
    `<div class="dialogContent">${html}</div>` +
    `<div class="dialogActions">${actionButton}` +
    `<div id="dialogDismiss" class="${dismissClass}">${dismissName}</div></div>`;
  if (actionName !== null && actioned !== null)
    document.getElementById("dialogAction")?.addEventListener("click", actioned);
  document.getElementById("dialogDismiss")?.addEventListener("click", hideDialog);
  dialogFocus.take();

  dialogMenuSource = sourceElem;
  if (dialogMenuSource !== null) dialogMenuSource.classList.add("dialogActive");
}
/**
 * Takes the focus out of the dialog before its content is removed. Removing a
 * focused field that was edited makes Chromium fire its `change` right then,
 * and the form's handler would mark the emptied dialog as open again.
 */
function settleDialogFocus() {
  const active = document.activeElement;
  if (active instanceof HTMLElement && dialog.contains(active)) active.blur();
}
function hideDialog() {
  destroyActiveRebaseEditor();
  settleDialogFocus();
  dialogFocus.restore();
  dialogBacking.className = "";
  dialog.className = "";
  dialog.innerHTML = "";
  if (dialogMenuSource !== null) {
    dialogMenuSource.classList.remove("dialogActive");
    dialogMenuSource = null;
  }
  const dismissed = dialogDismissCallback;
  dialogDismissCallback = null;
  dismissed?.();
}

/** Also runs when the graph refreshes itself, which must not close a proposal unseen. */
function hideDialogAndContextMenu(byPerson = false) {
  const mayClose = byPerson || (shownProposalId === null && shownCommitProposalId === null);
  if (dialog.classList.contains("active") && mayClose) hideDialog();
  if (contextMenu.classList.contains("active")) hideContextMenu();
}
function confirmDialog() {
  document.getElementById("dialogAction")?.click();
}

/* Global Listeners */
document.addEventListener("keyup", (e) => {
  if (e.key === "Escape") hideDialogAndContextMenu(true);
});
document.addEventListener("keydown", (e) => {
  if (
    dialog.classList.contains("rebaseEditorDialog") ||
    dialog.classList.contains("commitProposalDialog") ||
    !isDialogConfirmKey(e, dialog)
  )
    return;
  // Closing the dialog returns the focus to the button that opened it, and
  // the rest of this keypress would click that button again.
  e.preventDefault();
  confirmDialog();
});
document.addEventListener("click", hideContextMenuListener);
document.addEventListener("contextmenu", hideContextMenuListener);
document.addEventListener("mouseleave", hideContextMenuListener);
function hideContextMenuListener() {
  if (contextMenu.classList.contains("active")) hideContextMenu();
}
