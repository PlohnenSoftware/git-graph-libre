// SPDX-License-Identifier: AGPL-3.0-or-later AND MIT

import { existsSync } from "node:fs";
import * as vscode from "vscode";
import type { DateType } from "./backend/types";
import { normalizeHiddenBranches } from "./backend/utils/hiddenBranches";
import {
  clampShortHashLength,
  DEFAULT_SHORT_HASH_LENGTH,
  MAX_SHORT_HASH_LENGTH,
  MIN_SHORT_HASH_LENGTH
} from "./backend/utils/string";
import {
  BLAME_HEAT_SCHEME_IDS,
  type BlameHeatScheme,
  DEFAULT_HEAT_SCHEME
} from "./blameHeatSchemes";
import { normalizeContextMenuActionsVisibility } from "./contextMenuVisibility";
import { parseRefBadgeOverflowMode, type RefBadgeOverflowMode } from "./refBadgeOverflowMode";
import type {
  CommitDetailsFileViewMode,
  ContextMenuActionsVisibility,
  CustomBranchGlobPattern,
  DateFormat,
  EngineBackend,
  GraphStyle,
  RemotesControlMode,
  RepoOrder,
  StashDisplay,
  TagRemotesMode,
  TelemetryConsent
} from "./types";

type TabIconColorTheme = "color" | "grey";
const commitDetailsFileViewModes = ["tree", "list"] as const;
const hexGraphColorRegex = /^\s*#[\da-fA-F]{6}([\da-fA-F]{2})?\s*$/;
const rgbGraphColorRegex = /^\s*rgba?\s*\(\d{1,3},\s*\d{1,3},\s*\d{1,3}\)\s*$/;
const oklchGraphColorRegex = /^\s*oklch\(\s*[\d.]+%\s+[\d.]+\s+[\d.]+(\s*\/\s*[\d.]+)?\s*\)\s*$/;

const DEFAULT_GRAPH_COLORS = [
  "oklch(59% 0.21 245)",
  "oklch(59% 0.21 350)",
  "oklch(59% 0.21 145)",
  "oklch(59% 0.21 70)",
  "oklch(59% 0.21 305)",
  "oklch(59% 0.21 27)",
  "oklch(59% 0.21 190)",
  "oklch(59% 0.21 325)",
  "oklch(59% 0.21 130)",
  "oklch(59% 0.21 45)",
  "oklch(59% 0.21 295)",
  "oklch(59% 0.21 95)"
];
const DEFAULT_REVEAL_HIGHLIGHT_COLOR = "oklch(90% 0.25 150 / 0.42)";

/**
 * Maps whatever is stored for `telemetry.enabled` onto the three states.
 *
 * Anything unrecognized becomes `unset`, never `enabled`: an unreadable
 * setting must leave the question open rather than answer it for the user.
 *
 * The boolean cases read a settings file written against the pre-consent
 * build of this branch, where the key was a plain `true`/`false`. They are
 * honored rather than ignored because someone who wrote `false` has already
 * refused, and treating that as "not asked yet" would resume sending.
 * Removable at any time: the boolean shape never reached a release.
 */
function normalizeTelemetryConsent(raw: unknown): TelemetryConsent {
  if (raw === true) return "enabled";
  if (raw === false) return "disabled";
  if (raw === "enabled" || raw === "disabled" || raw === "unset") return raw;
  return "unset";
}

function getConfig<T>(key: string, defaultValue: T): T {
  return vscode.workspace.getConfiguration("git-graph-libre").get(key, defaultValue);
}

function getExplicitConfig<T>(key: string): T | undefined {
  const info = vscode.workspace.getConfiguration("git-graph-libre").inspect<T>(key);
  if (info === undefined) return undefined;
  return info.workspaceFolderValue ?? info.workspaceValue ?? info.globalValue;
}

/**
 * Reads a renamed setting while honoring values users still have stored under
 * the legacy British-spelled key. Remove once the legacy keys have been
 * migrated for a few releases.
 */
function getConfigWithLegacy<T>(key: string, legacyKey: string, defaultValue: T): T {
  const value = getExplicitConfig<T>(key);
  if (value !== undefined) return value;
  return getExplicitConfig<T>(legacyKey) ?? defaultValue;
}

function getNumberConfig(key: string, defaultValue: number, min: number, max: number): number {
  const value = getConfig(key, defaultValue);
  if (typeof value !== "number" || !Number.isFinite(value)) return defaultValue;
  return Math.min(max, Math.max(min, value));
}

function getStringUnionConfig<T extends string>(
  key: string,
  defaultValue: T,
  allowedValues: readonly T[]
): T {
  const value = getConfig<string>(key, defaultValue);
  return allowedValues.includes(value as T) ? (value as T) : defaultValue;
}

/**
 * The folder template for a new worktree (W22F): the trimmed text, or empty for
 * the default folder. Anything that is not text is empty too, so a stale or
 * hand-edited value falls back to the default.
 */
export function normalizeWorktreePathTemplate(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}

function isUsableGitPath(candidate: unknown): candidate is string {
  return typeof candidate === "string" && candidate.trim() !== "";
}

function isBareCommandName(candidate: string): boolean {
  return !/[\\/]/.test(candidate);
}

/**
 * Picks the Git program from the raw value of VS Code's `git.path`, the way
 * VS Code's own Git extension reads it: a string is used as written, a list
 * yields its first entry that exists, and anything else means `git` on the
 * `PATH`.
 *
 * A string is returned even when no such file exists, so that the startup
 * screen can name the wrong path instead of this extension failing to start.
 * In a list, a bare name (no folder part, such as `git`) counts as existing
 * because only the `PATH` can say whether it does. A list with no usable entry
 * falls back to `git`, never to its first entry: that entry is known to be
 * missing, and handing a list to the Git client makes the second entry Git's
 * first argument.
 */
export function pickGitPath(raw: unknown, exists: (candidate: string) => boolean): string {
  if (typeof raw === "string") return isUsableGitPath(raw) ? raw : "git";
  if (!Array.isArray(raw)) return "git";
  const found = raw.find(
    (candidate): candidate is string =>
      isUsableGitPath(candidate) && (isBareCommandName(candidate) || exists(candidate))
  );
  return found ?? "git";
}

function isGraphColor(value: string): boolean {
  return (
    hexGraphColorRegex.exec(value) !== null ||
    rgbGraphColorRegex.exec(value) !== null ||
    oklchGraphColorRegex.exec(value) !== null
  );
}

function getColorConfig(key: string, defaultValue: string): string {
  const value = getConfig<unknown>(key, defaultValue);
  return typeof value === "string" && isGraphColor(value) ? value : defaultValue;
}

function hideBranches(): string[] {
  const patterns = getConfig<unknown[]>("repository.hideBranches", []);
  if (!Array.isArray(patterns)) return [];
  return normalizeHiddenBranches(
    patterns.filter((pattern): pattern is string => typeof pattern === "string")
  );
}

function customBranchGlobPatterns(): CustomBranchGlobPattern[] {
  const patterns = getConfig<unknown[]>("customBranchGlobPatterns", []);
  if (!Array.isArray(patterns)) return [];

  const validPatterns: CustomBranchGlobPattern[] = [];
  for (const pattern of patterns) {
    if (typeof pattern !== "object" || pattern === null) continue;
    const { name, glob } = pattern as Record<string, unknown>;
    if (typeof name !== "string" || typeof glob !== "string") continue;
    const trimmedName = name.trim();
    const trimmedGlob = glob.trim();
    if (trimmedName === "" || trimmedGlob === "") continue;
    validPatterns.push({ name: trimmedName, glob: `--glob=${trimmedGlob}` });
  }
  return validPatterns;
}

export const config = {
  autoCenterCommitDetailsView: (): boolean => getConfig("autoCenterCommitDetailsView", true),
  blameHeatScheme: (): BlameHeatScheme =>
    getStringUnionConfig("blame.heatScheme", DEFAULT_HEAT_SCHEME, BLAME_HEAT_SCHEME_IDS),
  commitDetailsCompactFolders: (): boolean => getConfig("commitDetails.compactFolders", false),
  commitDetailsFormatMessage: (): boolean => getConfig("commitDetails.formatMessage", false),
  commitDetailsFileViewMode: (): CommitDetailsFileViewMode =>
    getStringUnionConfig("commitDetails.fileViewMode", "tree", commitDetailsFileViewModes),
  uncommittedFileViewMode: (): CommitDetailsFileViewMode =>
    getStringUnionConfig("uncommittedChanges.fileViewMode", "tree", commitDetailsFileViewModes),
  contextMenuActionsVisibility: (): ContextMenuActionsVisibility =>
    normalizeContextMenuActionsVisibility(getConfig("contextMenuActionsVisibility", {})),
  dateFormat: (): DateFormat => getConfig("dateFormat", "Date & Time"),
  dateType: (): DateType => getConfig("dateType", "Author Date"),
  explorerAddToGitignore: (): boolean => getConfig("explorer.addToGitignore", true),
  showSignatureColumn: (): boolean => getConfig("columns.signature", false),
  fetchAvatars: (): boolean => getConfig("fetchAvatars", false),
  graphColors: (): string[] =>
    getConfigWithLegacy("graphColors", "graphColours", DEFAULT_GRAPH_COLORS).filter(isGraphColor),
  customBranchGlobPatterns,
  hideBranches,
  graphStyle: (): GraphStyle => getConfig("graphStyle", "rounded"),
  graphFontSize: (): number => getNumberConfig("graph.fontSize", 13, 8, 24),
  graphRowHeight: (): number => getNumberConfig("graph.rowHeight", 24, 18, 48),
  revealHighlightColor: (): string =>
    getColorConfig("revealHighlightColor", DEFAULT_REVEAL_HIGHLIGHT_COLOR),
  shortHashLength: (): number =>
    clampShortHashLength(
      getNumberConfig(
        "shortHashLength",
        DEFAULT_SHORT_HASH_LENGTH,
        MIN_SHORT_HASH_LENGTH,
        MAX_SHORT_HASH_LENGTH
      )
    ),
  initialLoadCommits: (): number => getConfig("initialLoadCommits", 250),
  includeReflog: (): boolean => getConfig("repository.includeReflog", false),
  includeOtherRefs: (): boolean => getConfig("repository.includeOtherRefs", false),
  includeUnreachableCommits: (): boolean =>
    getConfig("repository.includeUnreachableCommits", false),
  loadMoreCommits: (): number => getConfig("loadMoreCommits", 750),
  maxDepthOfRepoSearch: (): number => getConfig("maxDepthOfRepoSearch", 1),
  muteCommitsNotAncestorsOfHead: (): boolean =>
    getConfig("repository.muteCommitsNotAncestorsOfHead", false),
  muteMergeCommits: (): boolean => getConfig("repository.muteMergeCommits", false),
  useMailmap: (): boolean => getConfig("repository.useMailmap", false),
  boldCheckedOutCommit: (): boolean => getConfig("repository.boldCheckedOutCommit", false),
  showWorktreeChanges: (): boolean => getConfig("repository.showWorktreeChanges", false),
  colorCommitTypes: (): boolean => getConfig("repository.colorCommitTypes", false),
  fetchTagsByDefault: (): boolean => getConfig("repository.fetchTagsByDefault", true),
  showTagRemotes: (): TagRemotesMode =>
    getStringUnionConfig("repository.showTagRemotes", "origin", ["off", "origin", "all"]),
  refBadgeOverflow: (): RefBadgeOverflowMode =>
    parseRefBadgeOverflowMode(getConfig<unknown>("repository.refBadgeOverflow", null)),
  worktreePathTemplate: (): string =>
    normalizeWorktreePathTemplate(getConfig<unknown>("repository.worktreePathTemplate", "")),
  worktreesOutsideWorkspace: (): boolean => getConfig("repository.worktreesOutsideWorkspace", true),
  addTagAutoIncrementName: (): boolean => getConfig("dialog.addTag.autoIncrementName", false),
  addTagShowPushTargets: (): boolean => getConfig("dialog.addTag.showPushTargets", false),
  mergeNoFastForward: (): boolean => getConfig("dialog.merge.noFastForward", true),
  pullBranchNoFastForward: (): boolean => getConfig("dialog.pullBranch.noFastForward", false),
  createBranchCheckout: (): boolean => getConfig("dialog.createBranch.checkout", true),
  createBranchShowPushTargets: (): boolean =>
    getConfig("dialog.createBranch.showPushTargets", false),
  multiMergeShowLaneMode: (): boolean => getConfig("dialog.multiMerge.showLaneMode", false),
  onlyFollowFirstParent: (): boolean => getConfig("repository.onlyFollowFirstParent", false),
  showCurrentBranchByDefault: (): boolean => getConfig("showCurrentBranchByDefault", false),
  showRemoteBranches: (): boolean => getConfig("repository.showRemoteBranches", true),
  remotesControl: (): RemotesControlMode =>
    getStringUnionConfig("remotesControl", "checkbox", ["checkbox", "dropdown"]),
  showStatusBarItem: (): boolean => getConfig("showStatusBarItem", true),
  showStatusStrip: (): boolean => getConfig("showStatusStrip", true),
  restoreTabOnStartup: (): boolean => getConfig("restoreTabOnStartup", true),
  repositoryOrder: (): RepoOrder =>
    getStringUnionConfig("repository.order", "path", ["path", "name", "lastUsed"]),
  showStashes: (): boolean => getConfig("repository.showStashes", true),
  stashDisplay: (): StashDisplay =>
    getStringUnionConfig("repository.stashDisplay", "both", ["table", "graph", "both"]),
  showTags: (): boolean => getConfig("repository.showTags", true),
  showUncommittedChanges: (): boolean => getConfig("showUncommittedChanges", true),
  telemetryConsent: (): TelemetryConsent =>
    normalizeTelemetryConsent(getConfig<unknown>("telemetry.enabled", "unset")),
  tabIconColorTheme: (): TabIconColorTheme => {
    const value = getConfigWithLegacy<string>("tabIconColorTheme", "tabIconColourTheme", "color");
    return value === "grey" ? "grey" : "color";
  },
  showPushAllTagsButton: (): boolean => getConfig("showPushAllTagsButton", false),
  showPullButton: (): boolean => getConfig("showPullButton", false),
  showSyncBranch: (): boolean => getConfig("showSyncBranch", false),
  agentToolsEnabled: (): boolean => getConfig<unknown>("agentTools.enabled", false) === true,
  backend: (): EngineBackend => getStringUnionConfig("backend", "auto", ["auto", "git-cli"]),
  gitPath: (): string =>
    pickGitPath(vscode.workspace.getConfiguration("git").get<unknown>("path", null), existsSync)
};

export type Config = typeof config;
