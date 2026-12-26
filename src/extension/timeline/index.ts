// SPDX-License-Identifier: AGPL-3.0-or-later

export {
  MAX_TIMELINE_DEPTH,
  normalizeComparablePath,
  parseTimelineHistoryRecords,
  type ResolvedTimelineFile,
  type ResolveTimelineFileDeps,
  readTimelineFileHistory,
  resolveTimelineFileTarget,
  type TimelineFileHistoryResult,
  type TimelineFileHistorySourceDeps,
  type TimelineHistoryEntry,
  type TimelineHistoryReader,
  type TimelineHistoryRequest
} from "./fileHistorySource";
export {
  createTimelineRegistration,
  type TimelineRegistration,
  type TimelineRegistrationDeps
} from "./registration";
export {
  createGitTimelineProvider,
  formatCommitTimestamp,
  type GitTimelineProviderDeps,
  type GitTimelineProviderHandle,
  type MapCommitToTimelineItemInput,
  mapCommitToTimelineItem,
  parseTimelineCursor,
  resolveTimelinePageLimit,
  TIMELINE_ITEM_CONTEXT,
  TIMELINE_OPEN_COMMIT_COMMAND,
  TIMELINE_PROVIDER_ID,
  type TimelineChangeEmitter
} from "./timelineProvider";
export {
  type Timeline,
  type TimelineIconPath,
  type TimelineItem,
  type TimelineItemConstructor,
  type TimelineOptions,
  type TimelineProvider,
  TimelineTriggerKind,
  type TimelineVscodeRuntime,
  type TimelineWorkspaceApi
} from "./types";
