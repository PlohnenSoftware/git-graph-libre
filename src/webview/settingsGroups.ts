// SPDX-License-Identifier: AGPL-3.0-or-later

import type { ExtensionSetting } from "@/types";

export type ExtensionSettingGroupId =
  | "graphAppearance"
  | "commitsStagingDiff"
  | "repositoryBranchesWorktrees"
  | "dialogs"
  | "blame"
  | "workflowShortcuts"
  | "engineTelemetryAdvanced";

export type ExtensionSettingGroup = {
  id: ExtensionSettingGroupId;
  settings: ExtensionSetting[];
};

export const EXTENSION_SETTING_GROUP_ORDER: readonly ExtensionSettingGroupId[] = [
  "graphAppearance",
  "commitsStagingDiff",
  "repositoryBranchesWorktrees",
  "dialogs",
  "blame",
  "workflowShortcuts",
  "engineTelemetryAdvanced"
];

/**
 * Curated opt-in click-saving shortcuts (`default: false`, explicit when
 * enabled). Pre-registered keys are picked up automatically when their
 * manifest settings arrive.
 */
export const WORKFLOW_SHORTCUT_CONFIG_KEYS: readonly string[] = [
  "showPushAllTagsButton",
  "showPullButton",
  "showSyncBranch",
  "dialog.createBranch.showPushTargets",
  "dialog.addTag.showPushTargets",
  "dialog.addTag.autoIncrementName"
];

const WORKFLOW_SHORTCUT_KEY_SET = new Set<string>(WORKFLOW_SHORTCUT_CONFIG_KEYS);

const EXACT_GROUP_BY_CONFIG_KEY: Readonly<Record<string, ExtensionSettingGroupId>> = {
  graphColors: "graphAppearance",
  graphStyle: "graphAppearance",
  "graph.fontSize": "graphAppearance",
  "graph.rowHeight": "graphAppearance",
  dateFormat: "graphAppearance",
  dateType: "graphAppearance",
  shortHashLength: "graphAppearance",
  revealHighlightColor: "graphAppearance",
  tabIconColorTheme: "graphAppearance",
  "repository.muteCommitsNotAncestorsOfHead": "graphAppearance",
  "repository.muteMergeCommits": "graphAppearance",
  "repository.boldCheckedOutCommit": "graphAppearance",
  "repository.useMailmap": "graphAppearance",
  "repository.colorCommitTypes": "graphAppearance",
  "repository.onlyFollowFirstParent": "graphAppearance",
  showStatusBarItem: "graphAppearance",
  showStatusStrip: "graphAppearance",
  restoreTabOnStartup: "graphAppearance",
  showUncommittedChanges: "graphAppearance",
  fetchAvatars: "graphAppearance",
  initialLoadCommits: "graphAppearance",
  loadMoreCommits: "graphAppearance",

  autoCenterCommitDetailsView: "commitsStagingDiff",
  "commitDetails.fileViewMode": "commitsStagingDiff",
  "commitDetails.compactFolders": "commitsStagingDiff",
  "commitDetails.formatMessage": "commitsStagingDiff",
  "uncommittedChanges.fileViewMode": "commitsStagingDiff",
  "columns.signature": "commitsStagingDiff",
  contextMenuActionsVisibility: "commitsStagingDiff",
  "explorer.addToGitignore": "commitsStagingDiff",

  maxDepthOfRepoSearch: "repositoryBranchesWorktrees",
  "repository.order": "repositoryBranchesWorktrees",
  showCurrentBranchByDefault: "repositoryBranchesWorktrees",
  "repository.showRemoteBranches": "repositoryBranchesWorktrees",
  "repository.hideBranches": "repositoryBranchesWorktrees",
  remotesControl: "repositoryBranchesWorktrees",
  "repository.showStashes": "repositoryBranchesWorktrees",
  "repository.stashDisplay": "repositoryBranchesWorktrees",
  "repository.showTags": "repositoryBranchesWorktrees",
  "repository.includeReflog": "repositoryBranchesWorktrees",
  "repository.includeOtherRefs": "repositoryBranchesWorktrees",
  "repository.includeUnreachableCommits": "repositoryBranchesWorktrees",
  "repository.fetchTagsByDefault": "repositoryBranchesWorktrees",
  "repository.showTagRemotes": "repositoryBranchesWorktrees",
  "repository.refBadgeOverflow": "repositoryBranchesWorktrees",
  "repository.worktreePathTemplate": "repositoryBranchesWorktrees",
  "repository.worktreesOutsideWorkspace": "repositoryBranchesWorktrees",
  customBranchGlobPatterns: "repositoryBranchesWorktrees",

  "dialog.createBranch.checkout": "dialogs",
  "dialog.merge.noFastForward": "dialogs",
  "dialog.pullBranch.noFastForward": "dialogs",
  "dialog.multiMerge.showLaneMode": "dialogs",

  "blame.heatScheme": "blame",

  backend: "engineTelemetryAdvanced",
  "telemetry.enabled": "engineTelemetryAdvanced"
};

const PREFIX_GROUP_RULES: readonly (readonly [string, ExtensionSettingGroupId])[] = [
  ["graph.", "graphAppearance"],
  ["commitDetails.", "commitsStagingDiff"],
  ["uncommittedChanges.", "commitsStagingDiff"],
  ["columns.", "commitsStagingDiff"],
  ["explorer.", "commitsStagingDiff"],
  ["repository.", "repositoryBranchesWorktrees"],
  ["dialog.", "dialogs"],
  ["blame.", "blame"],
  ["telemetry.", "engineTelemetryAdvanced"]
];

/**
 * Classifies a `git-graph-libre.<configKey>` setting into its Extension tab
 * group. Unrecognized keys fall back to `engineTelemetryAdvanced` so no setting
 * can ever be dropped.
 */
export function classifyExtensionSetting(configKey: string): ExtensionSettingGroupId {
  if (WORKFLOW_SHORTCUT_KEY_SET.has(configKey)) {
    return "workflowShortcuts";
  }
  if (Object.hasOwn(EXACT_GROUP_BY_CONFIG_KEY, configKey)) {
    return EXACT_GROUP_BY_CONFIG_KEY[configKey];
  }
  for (const [prefix, groupId] of PREFIX_GROUP_RULES) {
    if (configKey.startsWith(prefix)) {
      return groupId;
    }
  }
  return "engineTelemetryAdvanced";
}

/**
 * Groups extension settings in display order, omitting empty groups.
 */
export function groupExtensionSettings(
  settings: readonly ExtensionSetting[]
): ExtensionSettingGroup[] {
  const buckets = new Map<ExtensionSettingGroupId, ExtensionSetting[]>();
  for (const groupId of EXTENSION_SETTING_GROUP_ORDER) {
    buckets.set(groupId, []);
  }
  for (const setting of settings) {
    buckets.get(classifyExtensionSetting(setting.configKey))?.push(setting);
  }
  return EXTENSION_SETTING_GROUP_ORDER.flatMap((id) => {
    const groupSettings = buckets.get(id) ?? [];
    return groupSettings.length === 0 ? [] : [{ id, settings: groupSettings }];
  });
}
