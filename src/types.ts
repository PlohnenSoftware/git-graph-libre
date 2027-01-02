// SPDX-License-Identifier: AGPL-3.0-or-later AND MIT

import type {
  ActionRequest,
  ActionResponse,
  CommitOrdering,
  GitFileChangeType,
  GitQueryError,
  GitRebaseRangeResult,
  QueryRequest,
  QueryResponse
} from "@/backend/types";
import type { DeepSearchOpening } from "@/deepSearchTabTypes";
import type { RefBadgeOverflowMode } from "@/refBadgeOverflowMode";

import type { CommitFile } from "./agent/proposal";
import type { TodoEntry } from "./backend/rebase/todo";

export type {
  GitOperationStateResult,
  GitRebaseOperation,
  GitRebaseState,
  GitRebaseStopReason
} from "@/backend/types";

export type GitRepoSet = { [repo: string]: GitRepoState };
/** How one listed repository sits among the worktrees of its Git repository. */
export type RepoWorktreeInfo = {
  /** The shared git directory: listed repositories with the same value are one repository's worktrees. */
  commonDir: string;
  /** A linked worktree, as opposed to the main worktree (or a submodule or plain repository). */
  linked: boolean;
  /** Short branch name Git lists for the worktree; null when detached or not listed yet. */
  branch: string | null;
  detached: boolean;
};
/** A worktree Git lists that is outside the workspace and not yet in the repository list. */
export type OutsideWorktree = {
  path: string;
  commonDir: string;
  /** A linked worktree, as opposed to the main worktree. */
  linked: boolean;
  branch: string | null;
  detached: boolean;
  /** A listed repository of the same Git repository, named when switching the graph to this worktree. */
  repo: string;
};
export type RepoLayout = {
  worktrees: { [repo: string]: RepoWorktreeInfo };
  outside: OutsideWorktree[];
  /**
   * Common dirs of bare repositories (read from the file system). A bare group
   * with no main worktree listed gets a header row in the dropdown, which is
   * not selectable. Absent in older states, which means none.
   */
  bareGroups?: string[];
};
export type RepositoryProbe = {
  path: string;
  state: "ready" | "untrusted" | "gitUnavailable" | "notRepository" | "error";
  repository: boolean | null;
  detectedBy: "git" | "engine" | "filesystem" | null;
  detail: string | null;
  engineDetail?: string;
};
export type StartupStatus = {
  searchDepth: number;
  roots: string[];
  repositories: RepositoryProbe[];
  components: ComponentStatus;
  error: string | null;
};
export const FAILURE_SCREENS = [
  "noWorkspace",
  "gitUntrusted",
  "gitUnavailable",
  "noRepository",
  "repositoryError",
  "graphLoadError"
] as const;
export type FailureScreen = (typeof FAILURE_SCREENS)[number];
export type RequestRepositoryRecovery =
  | { command: "repositoryStatus" }
  | { command: "trustRepository"; repo: string }
  | { command: "openGitSettings" }
  | { command: "showOutput" }
  | { command: "openLogFile" }
  | { command: "copyDiagnostics" }
  | { command: "copyRecentLog" }
  | { command: "setRepoSearchDepth"; depth: number }
  | { command: "failureScreenShown"; screen: FailureScreen | null };
export type ResponseRepositoryStatus = { command: "repositoryStatus"; startup: StartupStatus };
/** A language the webview can be switched to; label is English by design. */
export type WebviewLanguage = { id: string; label: string };
/**
 * Whether the user has answered the telemetry question, and how.
 *
 * `unset` is not a synonym for `disabled`: it means the question is still
 * open, so the extension both stays silent and keeps asking. Any state other
 * than `enabled` sends nothing.
 */
export type TelemetryConsent = "unset" | "enabled" | "disabled";
export type RepoBooleanOverride = "default" | "enabled" | "disabled";
export type JsonPrimitive = string | number | boolean | null;
export type JsonValue = JsonPrimitive | JsonValue[] | { [key: string]: JsonValue };
export type IssueLinkingConfig = {
  pattern: string;
  urlTemplate: string;
};
export type PullRequestCreationConfig = {
  remoteName: string;
  baseBranch: string;
  urlTemplate: string;
  pushBeforeCreate: boolean;
};
export type CommitDetailsViewFileContextMenuActionsVisibility = {
  viewDiff: boolean;
  openDiffTab: boolean;
  showBlame: boolean;
  viewFileAtRevision: boolean;
  compareWithWorkingTree: boolean;
  openFile: boolean;
  resetFileToRevision: boolean;
  copyAbsoluteFilePath: boolean;
  copyRelativeFilePath: boolean;
};

export type ContextMenuActionsVisibility = {
  branch: {
    checkout: boolean;
    rename: boolean;
    delete: boolean;
    merge: boolean;
    multiMerge: boolean;
    pruneMerged: boolean;
    rebase: boolean;
    push: boolean;
    pull: boolean;
    viewIssue: boolean;
    createPullRequest: boolean;
    createArchive: boolean;
    createWorktree: boolean;
    compareWithHead: boolean;
    compareWith: boolean;
    copyName: boolean;
  };
  commit: {
    addTag: boolean;
    createBranch: boolean;
    createWorktree: boolean;
    compareWithHead: boolean;
    compareWith: boolean;
    compareSelection: boolean;
    compareWithWorkingTree: boolean;
    checkout: boolean;
    cherryPick: boolean;
    revert: boolean;
    undoLastCommit: boolean;
    editMessage: boolean;
    drop: boolean;
    merge: boolean;
    rebase: boolean;
    createAutosquash: boolean;
    reset: boolean;
    copyHash: boolean;
    copySubject: boolean;
    squashSelection: boolean;
    dropSelection: boolean;
    multiMergeSelection: boolean;
  };
  commitDetailsViewFile: CommitDetailsViewFileContextMenuActionsVisibility;
  otherRef: {
    createBranch: boolean;
    delete: boolean;
    compareWithHead: boolean;
    compareWith: boolean;
    copyName: boolean;
  };
  remoteBranch: {
    checkout: boolean;
    delete: boolean;
    merge: boolean;
    fetchIntoLocalBranch: boolean;
    pull: boolean;
    viewIssue: boolean;
    createPullRequest: boolean;
    createArchive: boolean;
    createWorktree: boolean;
    compareWithHead: boolean;
    compareWith: boolean;
    copyName: boolean;
  };
  stash: {
    apply: boolean;
    createBranch: boolean;
    pop: boolean;
    drop: boolean;
    copyName: boolean;
    copyHash: boolean;
  };
  tag: {
    viewDetails: boolean;
    delete: boolean;
    push: boolean;
    fetchTags: boolean;
    createArchive: boolean;
    createWorktree: boolean;
    compareWithHead: boolean;
    compareWith: boolean;
    copyName: boolean;
  };
  uncommittedChanges: {
    stash: boolean;
    reset: boolean;
    clean: boolean;
    openSourceControlView: boolean;
  };
};
/** What a repository starts with in the Branches dropdown; absent means the extension's setting. */
export type BranchesOnLoad = {
  mode: "all" | "selected";
  /** Branch names as Git writes them (`main`, `origin/main`); used by `selected`. */
  names: string[];
  includeCheckedOut: boolean;
};
export type GitRepoState = {
  branchesOnLoad?: BranchesOnLoad;
  columnWidths: number[] | null;
  commitOrdering?: CommitOrdering;
  displayName?: string | null;
  hiddenRemotes?: string[];
  includeReflog?: RepoBooleanOverride;
  includeOtherRefs?: RepoBooleanOverride;
  includeUnreachableCommits?: RepoBooleanOverride;
  issueLinking?: IssueLinkingConfig | null;
  lastConfigImportAt?: number;
  onlyFollowFirstParent?: RepoBooleanOverride;
  pullRequest?: PullRequestCreationConfig | null;
  showRemoteBranches?: RepoBooleanOverride;
  showStashes?: RepoBooleanOverride;
  showTags?: RepoBooleanOverride;
};

export type CustomBranchGlobPattern = {
  name: string;
  glob: string;
};

export type SettingsWidgetTab = "repository" | "extension" | "contributors";
export type ExtensionSettingType = "boolean" | "number" | "string" | "array" | "object";
export type ExtensionSettingScope = "default" | "global" | "workspace" | "workspaceFolder";
export type ExtensionSetting = {
  key: string;
  configKey: string;
  title: string;
  description: string;
  type: ExtensionSettingType;
  value: JsonValue;
  defaultValue: JsonValue;
  scope: ExtensionSettingScope;
  enum?: string[];
  enumDescriptions?: string[];
  minimum?: number;
  maximum?: number;
};

export type StashDisplay = "table" | "graph" | "both";

/** The order of the repository list: by path, by the shown name, or the last opened first. */
export type RepoOrder = "path" | "name" | "lastUsed";

/** Which remotes tag badges are checked against: none, `origin` only, or every remote. */
export type TagRemotesMode = "off" | "origin" | "all";

/**
 * Which backend serves repository reads. `auto` tries the built-in Rust
 * engine first and falls back to the Git command line; `git-cli` never loads
 * the engine at all.
 */
export type EngineBackend = "auto" | "git-cli";

/**
 * Why the Rust engine is not serving reads although the backend setting
 * allows it. Every one of these leaves the extension fully working on the Git
 * command line:
 *
 * - `unsupportedPlatform`: this build ships no engine for the platform;
 * - `missing`: the install carries no binary for it (a build without Rust);
 * - `loadFailed`: the binary is there, and the operating system refused it;
 * - `versionMismatch`: the binary is from a different build than the extension;
 * - `incompatible`: the binary lacks a function the extension calls.
 */
export type EngineUnavailableReason =
  "unsupportedPlatform" | "missing" | "loadFailed" | "versionMismatch" | "incompatible";

/**
 * The Rust engine as the status strip reports it. `platform` names the build
 * target (`linux-x64`), or the raw `platform-arch` pair when no target
 * exists; `detail` is the loader's own explanation, shown verbatim.
 */
export type EngineComponentStatus =
  | { state: "active"; version: string; platform: string }
  | { state: "off" }
  | {
      state: "unavailable";
      reason: EngineUnavailableReason;
      platform: string;
      detail: string | null;
    };

/** `git --version` through the configured binary: the version line, or why it failed. */
export type GitComponentStatus =
  | { state: "ok"; path: string; version: string }
  | { state: "failed"; path: string; detail: string };

/**
 * The pre-call declines: graph loads whose shape the engine cannot serve, so
 * they go straight to the Git command line by design.
 */
export type GraphLoadDecline = "globPattern";

/**
 * Which backend answered the most recent graph load, and why the command line
 * did when it did: `setting` is the `git-cli` backend preference, `forced`
 * the one-off "Reload once with Git CLI" from the hidden menu,
 * `unavailable` an engine that could not be loaded, `unverified` a
 * repository Git has not yet confirmed it accepts (see `RepoReaderDeps`), and
 * `handedBack` a load the engine passed back at run time (an unborn branch,
 * HEAD beyond the page, a shape it declined).
 */
export type GraphLoadRoute =
  "engine" | "setting" | "forced" | "unverified" | "unavailable" | "handedBack" | GraphLoadDecline;

/**
 * What the status indicator's popup lists. `git` is null when the binary was
 * not probed; `graphLoad` is null until the first graph load of the session.
 */
export type ComponentStatus = {
  git: GitComponentStatus | null;
  engine: EngineComponentStatus;
  graphLoad: GraphLoadRoute | null;
};

export type GitGraphViewState = {
  autoCenterCommitDetailsView: boolean;
  commitDetailsCompactFolders: boolean;
  commitDetailsFormatMessage: boolean;
  commitDetailsFileViewMode: CommitDetailsFileViewMode;
  uncommittedFileViewMode: CommitDetailsFileViewMode;
  contextMenuActionsVisibility: ContextMenuActionsVisibility;
  dateFormat: DateFormat;
  fetchAvatars: boolean;
  showSignatureColumn: boolean;
  graphColors: string[];
  graphFontSize: number;
  graphRowHeight: number;
  graphStyle: GraphStyle;
  revealHighlightColor: string;
  customBranchGlobPatterns: CustomBranchGlobPattern[];
  initialLoadCommits: number;
  lastActiveRepo: string | null;
  loadMoreCommits: number;
  muteCommitsNotAncestorsOfHead: boolean;
  muteMergeCommits: boolean;
  boldCheckedOutCommit: boolean;
  showWorktreeChanges: boolean;
  colorCommitTypes?: boolean;
  fetchTagsByDefault: boolean;
  showTagRemotes: TagRemotesMode;
  refBadgeOverflow?: RefBadgeOverflowMode;
  addTagAutoIncrementName?: boolean;
  addTagShowPushTargets?: boolean;
  mergeNoFastForward: boolean;
  pullBranchNoFastForward: boolean;
  createBranchCheckout: boolean;
  createBranchShowPushTargets?: boolean;
  multiMergeShowLaneMode?: boolean;
  onlyFollowFirstParent: boolean;
  repos: GitRepoSet;
  repoLayout?: RepoLayout;
  showCurrentBranchByDefault: boolean;
  showRemoteBranches: boolean;
  remotesControl?: RemotesControlMode;
  showStashes: boolean;
  stashDisplay?: StashDisplay;
  /** The folder template for a new worktree; empty, or missing in older saved states, is the default. */
  worktreePathTemplate?: string;
  showPushAllTagsButton?: boolean;
  showPullButton?: boolean;
  showSyncBranch?: boolean;
  showStatusStrip?: boolean;
  showTags: boolean;
  includeReflog: boolean;
  includeOtherRefs: boolean;
  includeUnreachableCommits: boolean;
  settingsWidgetTab?: SettingsWidgetTab;
  shortHashLength: number;
  /** Locale the webview's strings were built in. */
  language: string;
  /** Locales the language switcher offers. */
  languages: WebviewLanguage[];
};

export type Avatar = {
  image: string;
  timestamp: number;
  identicon: boolean;
};
export type AvatarCache = { [email: string]: Avatar };

export type DateFormat = "Date & Time" | "Date Only" | "Relative";
export type CommitDetailsFileViewMode = "tree" | "list";
export type RemotesControlMode = "checkbox" | "dropdown";
export type GraphStyle = "rounded" | "angular";

/* Infrastructure Request / Response Messages */

export type RequestFetchAvatar = {
  command: "fetchAvatar";
  repo: string;
  email: string;
  commits: string[];
};
export type ResponseFetchAvatar = {
  command: "fetchAvatar";
  email: string;
  image: string;
};

export type RequestSelectRepo = {
  command: "selectRepo";
  repo: string;
};

export type RequestLoadRepos = {
  command: "loadRepos";
  check: boolean;
};
export type ResponseLoadRepos = {
  command: "loadRepos";
  repos: GitRepoSet;
  lastActiveRepo: string | null;
  layout?: RepoLayout;
};

export type RequestSaveRepoState = {
  command: "saveRepoState";
  repo: string;
  state: GitRepoState;
};

export type RequestCopyToClipboard = {
  command: "copyToClipboard";
  type: string;
  data: string;
};
export type ResponseCopyToClipboard = {
  command: "copyToClipboard";
  type: string;
  success: boolean;
};

export type RequestViewDiff = {
  command: "viewDiff";
  repo: string;
  commitHash: string;
  oldRef?: string;
  newRef?: string;
  oldFilePath: string;
  newFilePath: string;
  type: GitFileChangeType;
};
export type ResponseViewDiff = {
  command: "viewDiff";
  success: boolean;
};

/** One changed file of a comparison, the two paths and the kind `viewDiff` sends for one file. */
export type ComparisonFileChange = {
  oldFilePath: string;
  newFilePath: string;
  type: GitFileChangeType;
};
export type RequestViewComparisonChanges = {
  command: "viewComparisonChanges";
  repo: string;
  /** The two compared points as refs (`"*"`, the working tree), never their display labels. */
  oldRef: string;
  newRef: string;
  fileChanges: ComparisonFileChange[];
};
export type ResponseViewComparisonChanges = {
  command: "viewComparisonChanges";
  success: boolean;
  /** The user turned down the large-comparison question, so nothing opened. */
  canceled: boolean;
};

export type RequestOpenDiffTab = {
  command: "openDiffTab";
  repo: string;
  commitHash: string;
  oldRef?: string;
  newRef?: string;
  oldFilePath: string;
  newFilePath: string;
  type: GitFileChangeType;
};
export type ResponseOpenDiffTab = {
  command: "openDiffTab";
  success: boolean;
};

export type RequestShowReflog = {
  command: "showReflog";
  repo: string;
};

/** Opens the Deep Search tab on what the graph's Find box holds and its filters say. */
export type RequestShowDeepSearch = { command: "showDeepSearch" } & DeepSearchOpening;

export type RequestShowStatistics = {
  command: "showStatistics";
  repo: string;
};

export type RequestShowBlame = {
  command: "showBlame";
  repo: string;
  filePath: string;
  rev?: string | null;
  targetLine?: number | null;
};

export type RequestViewFileAtRevision = {
  command: "viewFileAtRevision";
  repo: string;
  commitHash: string;
  filePath: string;
};
export type ResponseViewFileAtRevision = {
  command: "viewFileAtRevision";
  success: boolean;
};

export type RequestCompareFileWithWorkingTree = {
  command: "compareFileWithWorkingTree";
  repo: string;
  commitHash: string;
  filePath: string;
};
export type ResponseCompareFileWithWorkingTree = {
  command: "compareFileWithWorkingTree";
  success: boolean;
};

export type RequestOpenFile = {
  command: "openFile";
  repo: string;
  filePath: string;
};
export type ResponseOpenFile = {
  command: "openFile";
  success: boolean;
};

export type RequestOpenSourceControl = {
  command: "openSourceControl";
};
export type ResponseOpenSourceControl = {
  command: "openSourceControl";
  success: boolean;
};

export type RequestOpenExternalUrl = {
  command: "openExternalUrl";
  url: string;
};
export type ResponseOpenExternalUrl = {
  command: "openExternalUrl";
  success: boolean;
};

export type ResponseCreateArchive = {
  command: "createArchive";
  status: string | null;
};

export type RequestImportRepoConfig = {
  command: "importRepoConfig";
  repo: string;
};
export type ResponseImportRepoConfig = {
  command: "importRepoConfig";
  repo: string;
  status: string | null;
  state: GitRepoState | null;
};

export type RequestLoadExtensionSettings = {
  command: "loadExtensionSettings";
  requestId: number;
};
export type ResponseLoadExtensionSettings = {
  command: "loadExtensionSettings";
  requestId: number;
  settings: ExtensionSetting[];
  status: string | null;
};

export type RequestUpdateExtensionSetting = {
  command: "updateExtensionSetting";
  key: string;
  value: JsonValue;
  global: true;
};
export type ResponseUpdateExtensionSetting = {
  command: "updateExtensionSetting";
  key: string;
  status: string | null;
  settings: ExtensionSetting[];
  /** The window has to be reloaded before VS Code accepts the setting. */
  reloadRequired?: boolean;
};

export type RequestReloadWindow = {
  command: "reloadWindow";
};

export type RequestExportExtensionSettings = {
  command: "exportExtensionSettings";
};
export type ResponseExportExtensionSettings = {
  command: "exportExtensionSettings";
  status: string | null;
  exportedPath: string | null;
};

export type RequestImportExtensionSettings = {
  command: "importExtensionSettings";
};
export type ResponseImportExtensionSettings = {
  command: "importExtensionSettings";
  status: string | null;
  settings: ExtensionSetting[];
  importedKeys: string[];
  skippedKeys: string[];
  /** The window has to be reloaded before VS Code accepts the setting. */
  reloadRequired?: boolean;
};

export type ResponseRefresh = {
  command: "refresh";
};

/**
 * Posted when the VS Code window regains focus: re-read only the other
 * worktrees' statuses for the graph's rows, without loading the graph again.
 */
export type ResponseRefreshWorktreeChanges = {
  command: "refreshWorktreeChanges";
};

export type ResponseStartHistorySearch = {
  command: "startHistorySearch";
};

/**
 * Sent once by the graph webview after its message listener is attached so the
 * host can flush any action queued while a freshly opened panel was booting.
 */
export type RequestGraphReady = {
  command: "graphReady";
};

/**
 * Posted when the user invokes Show File History from the Explorer, Editor or
 * Command Palette. The webview queries the file's history and opens the
 * commits in the existing search results dialog.
 */
export type ResponseShowFileHistory = {
  command: "showFileHistory";
  repo: string;
  filePath: string;
};

/**
 * Posted when the Command Palette runs Prune Stale Worktrees. The graph opens
 * the same preview its branch menu opens, for the repository it is showing.
 */
export type ResponseShowPruneWorktrees = {
  command: "showPruneWorktrees";
};

/** A repository setting that a commit off every branch needs before the graph draws it. */
export type GraphRevealSetting = "includeReflog" | "includeOtherRefs" | "includeUnreachableCommits";

/** Whether `repo` tracks Subversion, which the delete of a ref under `refs/remotes/` warns about. */
export type ResponseSubversionTrace = {
  command: "subversionTrace";
  repo: string;
  tracked: boolean;
};

/** The user accepted turning `setting` on for `repo` in a notification. */
export type ResponseEnableRepoSetting = {
  command: "enableRepoSetting";
  repo: string;
  setting: GraphRevealSetting;
};

/**
 * A rebase that an agent proposes (AT18). Only `entries` comes from the agent;
 * the window has read everything else itself.
 */
export type ProposedRebase = {
  id: string;
  /** The worktree as this window names it, and its real folder. */
  repo: string;
  worktree: string;
  /** Null for the whole history. */
  base: string | null;
  /** The full ref that named the base, if one did. */
  baseRef: string | null;
  entries: TodoEntry[];
  range: GitRebaseRangeResult;
};
/** Opens the rebase editor with a proposal, unless a dialog is open. */
export type ResponseShowRebaseProposal = {
  command: "showRebaseProposal";
  proposal: ProposedRebase;
};
/** Takes a proposal off the screen. An empty reason closes it without a word. */
export type ResponseCloseRebaseProposal = {
  command: "closeRebaseProposal";
  id: string;
  reason: string;
};
/** What became of a proposal on the page, apart from its start. */
export type RequestRebaseProposalState = {
  command: "rebaseProposalState";
  id: string;
  state: "shown" | "busy" | "closed";
};

/**
 * A commit that an agent proposes (AT19). The hunks are shown in full; at
 * the click they come from the extension's own record, never from the page.
 */
export type ProposedCommit = {
  id: string;
  /** The worktree as this window names it, and its real folder. */
  repo: string;
  worktree: string;
  /** Null before the first commit. */
  head: string | null;
  /** The full name of the checked-out branch, or null for a detached HEAD. */
  branch: string | null;
  message: string;
  files: CommitFile[];
};
/** Opens the commit dialog with a proposal, unless a dialog is open. */
export type ResponseShowCommitProposal = {
  command: "showCommitProposal";
  proposal: ProposedCommit;
};
/** Takes a commit proposal off the screen. An empty reason closes it without a word. */
export type ResponseCloseCommitProposal = {
  command: "closeCommitProposal";
  id: string;
  reason: string;
};
/** What became of a commit proposal on the page, apart from its commit. */
export type RequestCommitProposalState = {
  command: "commitProposalState";
  id: string;
  state: "shown" | "busy" | "closed";
};

/**
 * Sent to the graph when the Reflog or Deep Search tab runs "Show in Graph"
 * (F1-06): reveals `commitHash` in `repo`. `enable` names the setting the user
 * agreed to turn on for `repo` first, or is null when none is needed.
 */
export type ResponseShowCommit = {
  command: "showCommit";
  repo: string;
  commitHash: string;
  enable: GraphRevealSetting | null;
};

/**
 * Posted by the consent screen's **Set now** button. The screen replaces the
 * graph while the telemetry question is open, and this is what re-opens the
 * notification after it has been dismissed — without it, dismissing would
 * leave the user stuck on a screen with no way forward.
 */
export type RequestShowTelemetryConsent = {
  command: "showTelemetryConsent";
};

/**
 * Rebuilds the graph document in another language for this panel only.
 *
 * Deliberately not persisted anywhere: the override lives in the panel object,
 * so closing the graph tab is what ends it. Someone helping at another
 * person's keyboard should not be able to leave their editor changed.
 */
export type RequestSetTemporaryLanguage = {
  command: "setTemporaryLanguage";
  language: string;
};

/**
 * Asked by the status indicator when a hover over it begins, so the popup
 * opens on fresh answers. The host also pushes the response unasked when the
 * backend setting or `git.path` changes, which keeps the indicator's color
 * honest without a reload.
 */
export type RequestComponentStatus = {
  command: "componentStatus";
};
export type ResponseComponentStatus = {
  command: "componentStatus";
  /** Not `status`: on a response, that name means a git action's outcome. */
  components: ComponentStatus;
};

export type RequestResolveRef = {
  command: "resolveRef";
  repo: string;
  ref: string;
  requestId: number;
};
export type ResponseResolveRef = {
  command: "resolveRef";
  requestId: number;
  hash: string | null;
  error: GitQueryError | null;
};

/**
 * Asks the extension for a folder with VS Code's folder picker: the Browse
 * button of the Create Worktree dialog (W22F) and of the Move Worktree
 * dialog. The purpose titles the picker for the dialog that asked.
 */
export type RequestPickFolder = {
  command: "pickFolder";
  requestId: number;
  purpose: "createWorktree" | "moveWorktree";
};
export type ResponsePickFolder = {
  command: "pickFolder";
  requestId: number;
  /** The folder the user picked, or null when the picker was cancelled. */
  path: string | null;
};

export type RequestOpenExternalDirDiff = {
  command: "openExternalDirDiff";
  repo: string;
  baseRef: string;
  compareRef: string;
};
export type ResponseOpenExternalDirDiff = {
  command: "openExternalDirDiff";
  configured: boolean;
  success: boolean;
};

/** A `@font-face` rule for a font-based VS Code file icon theme, sent as `data:` URIs. */
export type FileIconFontFace = {
  /** Unique CSS `font-family` name scoped to the resolved theme revision. */
  family: string;
  /** Font file `data:` URI sources with optional validated CSS `format(...)` token. */
  src: Array<{ dataUri: string; format?: string }>;
  weight?: string;
  style?: string;
  size?: string;
};

/** One deduplicated icon definition from the user's active file icon theme. */
export type FileIconDefinition =
  | {
      kind: "image";
      dataUri: string;
    }
  | {
      kind: "font";
      fontFamily: string;
      /** Decoded Unicode glyph character(s) to render. */
      character: string;
      color?: string;
      size?: string;
    };

/** Closed and open icon definition ids resolved for a folder path. */
export type FolderIconIds = {
  closed?: string;
  open?: string;
};

/**
 * Asks the host for file and folder icons from the user's active VS Code icon
 * theme after commit details have already rendered with default icons.
 */
export type RequestFileIcons = {
  command: "fileIcons";
  requestId: number;
  files: string[];
  folders: string[];
  /** Theme revision whose `@font-face` rules the webview already installed. */
  loadedFontRevision?: number;
};

export type ResponseFileIcons = {
  command: "fileIcons";
  requestId: number;
  /** Monotonic revision of the active theme state; changes on invalidation. */
  themeRevision: number;
  /** False when no icon theme is active or the active theme could not be loaded. */
  active: boolean;
  /** Font faces to install for this revision (empty if already loaded or image-only). */
  fonts: FileIconFontFace[];
  /** Deduplicated icon definitions keyed by opaque id. */
  definitions: Record<string, FileIconDefinition>;
  /** Requested file path -> key in `definitions`. */
  files: Record<string, string>;
  /** Requested folder path -> closed/open keys in `definitions`. */
  folders: Record<string, FolderIconIds>;
};

/**
 * Pushed when `workbench.iconTheme`, the active color theme, or installed
 * extensions change so an open details view re-requests icons without a reload.
 */
export type ResponseFileIconThemeChanged = {
  command: "fileIconThemeChanged";
};

export type RequestMessage =
  | RequestRepositoryRecovery
  | ActionRequest
  | QueryRequest
  | RequestFetchAvatar
  | RequestSelectRepo
  | RequestLoadRepos
  | RequestSaveRepoState
  | RequestCopyToClipboard
  | RequestViewDiff
  | RequestViewComparisonChanges
  | RequestOpenDiffTab
  | RequestShowReflog
  | RequestShowDeepSearch
  | RequestShowStatistics
  | RequestShowBlame
  | RequestViewFileAtRevision
  | RequestCompareFileWithWorkingTree
  | RequestOpenFile
  | RequestOpenSourceControl
  | RequestOpenExternalUrl
  | RequestImportRepoConfig
  | RequestLoadExtensionSettings
  | RequestUpdateExtensionSetting
  | RequestReloadWindow
  | RequestExportExtensionSettings
  | RequestImportExtensionSettings
  | RequestComponentStatus
  | RequestOpenExternalDirDiff
  | RequestResolveRef
  | RequestSetTemporaryLanguage
  | RequestShowTelemetryConsent
  | RequestPickFolder
  | RequestGraphReady
  | RequestRebaseProposalState
  | RequestCommitProposalState
  | RequestFileIcons;

export type ResponseMessage =
  | ResponseRepositoryStatus
  | ActionResponse
  | QueryResponse
  | ResponseFetchAvatar
  | ResponseLoadRepos
  | ResponseCopyToClipboard
  | ResponseViewDiff
  | ResponseViewComparisonChanges
  | ResponseOpenDiffTab
  | ResponseViewFileAtRevision
  | ResponseCompareFileWithWorkingTree
  | ResponseOpenFile
  | ResponseOpenSourceControl
  | ResponseOpenExternalUrl
  | ResponseCreateArchive
  | ResponseImportRepoConfig
  | ResponseLoadExtensionSettings
  | ResponseUpdateExtensionSetting
  | ResponseExportExtensionSettings
  | ResponseImportExtensionSettings
  | ResponseComponentStatus
  | ResponseOpenExternalDirDiff
  | ResponseRefresh
  | ResponseRefreshWorktreeChanges
  | ResponseResolveRef
  | ResponseStartHistorySearch
  | ResponseShowFileHistory
  | ResponseShowPruneWorktrees
  | ResponseShowCommit
  | ResponseShowRebaseProposal
  | ResponseCloseRebaseProposal
  | ResponseSubversionTrace
  | ResponseEnableRepoSetting
  | ResponseShowCommitProposal
  | ResponseCloseCommitProposal
  | ResponsePickFolder
  | ResponseFileIcons
  | ResponseFileIconThemeChanged;
