// SPDX-License-Identifier: AGPL-3.0-or-later AND MIT
import type { GitCommitDetails, GitCommitNode, GitRemote, GitStash } from "@/backend/types";
import type { RefBadgeOverflowMode } from "@/refBadgeOverflowMode";
import * as GGL from "@/types";

declare global {
  function acquireVsCodeApi(): {
    getState(): WebViewState | { startup: true } | null | undefined;
    postMessage(message: GGL.RequestMessage): void;
    setState(state: WebViewState | { startup: true }): void;
  };

  const viewState: GGL.GitGraphViewState;

  interface Config {
    autoCenterCommitDetailsView: boolean;
    commitDetailsCompactFolders: boolean;
    commitDetailsFormatMessage: boolean;
    commitDetailsFileViewMode: GGL.CommitDetailsFileViewMode;
    uncommittedFileViewMode: GGL.CommitDetailsFileViewMode;
    contextMenuActionsVisibility: GGL.ContextMenuActionsVisibility;
    fetchAvatars: boolean;
    showSignatureColumn: boolean;
    graphColors: string[];
    graphFontSize: number;
    graphRowHeight: number;
    graphStyle: "rounded" | "angular";
    revealHighlightColor: string;
    customBranchGlobPatterns: GGL.CustomBranchGlobPattern[];
    grid: { x: number; y: number; offsetX: number; offsetY: number; expandY: number };
    includeReflog: boolean;
    includeOtherRefs: boolean;
    includeUnreachableCommits: boolean;
    initialLoadCommits: number;
    loadMoreCommits: number;
    muteCommitsNotAncestorsOfHead: boolean;
    muteMergeCommits: boolean;
    boldCheckedOutCommit: boolean;
    showWorktreeChanges: boolean;
    colorCommitTypes: boolean;
    fetchTagsByDefault: boolean;
    showTagRemotes: GGL.TagRemotesMode;
    refBadgeOverflow: RefBadgeOverflowMode;
    worktreePathTemplate: string;
    addTagAutoIncrementName: boolean;
    addTagShowPushTargets: boolean;
    mergeNoFastForward: boolean;
    pullBranchNoFastForward: boolean;
    createBranchCheckout: boolean;
    createBranchShowPushTargets: boolean;
    multiMergeShowLaneMode: boolean;
    onlyFollowFirstParent: boolean;
    showCurrentBranchByDefault: boolean;
    showRemoteBranches: boolean;
    remotesControl: GGL.RemotesControlMode;
    showStashes: boolean;
    stashDisplay: GGL.StashDisplay;
    showTags: boolean;
    showPushAllTagsButton: boolean;
    showPullButton: boolean;
    showSyncBranch: boolean;
    showStatusStrip: boolean;
    shortHashLength: number;
  }

  /** Presentational heading for a context menu; carries no action. */
  interface ContextMenuHeader {
    title: string;
    caption?: string;
  }

  interface ContextMenuItem {
    title: string;
    checked?: boolean;
    disabled?: boolean;
    reason?: string;
    onClick: () => void;
  }

  /** A context menu as it is drawn: its items, with `null` for a divider. */
  type ContextMenuRow = ContextMenuItem | null;
  /**
   * An entry of a menu's item list as its builder writes it: an item, `null`
   * for a divider, or `undefined` for an item that is hidden and so left
   * out. A hidden item written as `null` drew a divider in its place.
   */
  type ContextMenuElement = ContextMenuRow | undefined;

  interface DialogTextInput {
    type: "text";
    name: string;
    default: string;
    placeholder: string | null;
  }
  interface DialogTextRefInput {
    type: "text-ref";
    name: string;
    default: string;
    /** Select the pre-filled value when the dialog opens so typing replaces it immediately. */
    select?: boolean;
  }
  /** A folder path typed or picked: a text field with a Browse button beside it (W22F). */
  interface DialogFolderInput {
    type: "folder";
    name: string;
    default: string;
    /** The dialog the host picker is titled for; the Create Worktree picker when omitted. */
    pickPurpose?: "createWorktree" | "moveWorktree";
    /**
     * The folder name a Browse pick keeps: the picker then chooses the
     * parent folder and the field becomes `<picked>/<this name>`. Move
     * Worktree needs it, because its target must not exist yet, so the
     * picked folder itself can never be the answer. When omitted, the
     * picked folder fills the field as picked.
     */
    keepFolderName?: string;
  }
  interface DialogTextareaInput {
    type: "textarea";
    name: string;
    default: string;
    placeholder: string | null;
  }
  interface DialogSelectInput {
    type: "select";
    name: string;
    options: { name: string; value: string }[];
    default: string;
  }
  /**
   * Why a forced value cannot be changed, in one sentence.
   *
   * A setting the underlying git command does not let the user choose renders
   * as the ordinary control in its forced state — focusable, full-contrast,
   * explaining itself on hover or focus. It is never replaced by prose and
   * never omitted. See the locked-control rule in the Webview UI Styling
   * Guide.
   */
  interface DialogInputLock {
    reason: string;
  }
  interface DialogCheckboxInput {
    type: "checkbox";
    name: string;
    value: boolean;
    /** Present when the value is forced; see DialogInputLock. */
    lock?: DialogInputLock;
    /**
     * Belongs to the preceding `group` heading. A heading alone marks only
     * where a group starts; without marking the members the rows after the
     * group still read as part of it.
     */
    grouped?: boolean;
  }
  /** What a live note says for the form's current values (see `DialogNoteInput`). */
  interface DialogLiveNoteState {
    text: string;
    /**
     * Holds the action back while the note shows, like a required field left
     * empty: the confirm button is blocked and says why through this text.
     */
    blocking?: boolean;
    /** The values are wrong: blocks the action and draws the note as an error. */
    error?: boolean;
  }
  type DialogNoteInput =
    | {
        type: "note";
        text: string;
      }
    | {
        type: "note";
        /**
         * Pre-escaped HTML for notes that carry inline semantics (such as a
         * worktree folder span with its full path in `title`). Callers escape
         * every dynamic value before passing it here.
         */
        html: string;
      }
    | {
        type: "note";
        /**
         * A note whose words depend on other inputs of the same form, such as
         * a preview of what a choice will write. It is asked again whenever
         * any input changes, with every input's current value (the same
         * positions the confirm callback receives), so it never needs one
         * hand-written note per combination of choices.
         */
        live: (values: string[]) => DialogLiveNoteState;
      };
  /**
   * A heading over the rows that follow, carrying no value. It exists so a
   * run of related checkboxes reads as one thing — the push dialogs use it to
   * label the remote checkboxes "Remotes", which is what distinguishes a
   * remote *named* `upstream` from the upstream *branch* set by `-u`.
   */
  interface DialogGroupInput {
    type: "group";
    name: string;
  }
  /**
   * A plain list shown under the dialog's title, carrying no value: the
   * entries prune removes, the files a forced removal deletes. It renders
   * at body size in its own capped, scrolling block rather than as markup
   * inside the title, where it took the title's size and scrolled the
   * whole dialog, buttons included.
   */
  interface DialogListInput {
    type: "list";
    items: string[];
    /** A quiet line under the list, for example that more files are not shown. */
    note?: string;
  }
  /**
   * A filterable list of checkboxes, for picking several of many (the
   * multi-merge's branches). It renders in its own capped, scrolling block
   * with a filter field above it, and reports the values of the ticked
   * options joined by newlines, which no ref name can contain.
   */
  interface DialogChecklistInput {
    type: "checklist";
    name: string;
    options: { name: string; value: string; checked: boolean }[];
    /** The filter field's placeholder, which also labels it. */
    filterPlaceholder: string;
  }
  interface DialogInputDependency {
    /** Index of the `select` or `checkbox` input that controls this input's visibility. */
    input: number;
    /**
     * This input is visible only while the controlling input holds this
     * value: a select's option value, or `"checked"` for a checkbox.
     */
    value: string;
  }
  type DialogInput = (
    | DialogTextInput
    | DialogTextRefInput
    | DialogFolderInput
    | DialogTextareaInput
    | DialogSelectInput
    | DialogCheckboxInput
    | DialogNoteInput
    | DialogGroupInput
    | DialogListInput
    | DialogChecklistInput
  ) & {
    /** Hides this input's row while the controlling input holds another value. */
    dependsOn?: DialogInputDependency;
    /**
     * Rejects submission while this input is unfilled (and visible): a
     * text, textarea or folder input left empty, or a checkbox left
     * unticked. The blocked action is drawn like a required field left
     * empty.
     */
    required?: boolean;
  };
  type DialogInputValue = string | boolean;

  /**
   * One button of a choice dialog: a short list of mutually exclusive
   * actions, each taken by clicking its own button. A native `<select>`
   * plus a generic submit button hides the options behind an OS dropdown
   * and makes every choice two clicks, so a handful of actions is shown
   * as buttons instead. See `showChoiceDialog`.
   */
  interface DialogChoice {
    label: string;
    description: string;
    icon: import("@/octicons").OcticonName;
    /** The default choice, drawn as the dialog's primary button. */
    primary?: boolean;
    onClick: () => void;
  }

  /**
   * The two points a comparison shows. A label is what the user picked for
   * that side (a branch or tag name, or `HEAD`); a side picked as a commit
   * has none and shows its abbreviated hash.
   */
  interface CommitComparison {
    baseRef: string;
    compareRef: string;
    baseLabel?: string;
    compareLabel?: string;
  }

  interface ExpandedCommit {
    id: number;
    hash: string;
    srcElem: HTMLElement | null;
    commitDetails: GitCommitDetails | null;
    fileTree: GitFolder | null;
    comparison: CommitComparison | null;
    detailsHeight: number;
    summaryOpen: boolean;
    filesOpen: boolean;
  }

  interface GitFile {
    type: "file";
    name: string;
    index: number;
  }

  interface GitFolder {
    type: "folder";
    name: string;
    folderPath: string;
    contents: GitFolderContents;
    open: boolean;
  }

  type GitFolderOrFile = GitFolder | GitFile;
  type GitFolderContents = { [name: string]: GitFolderOrFile };

  interface Point {
    x: number;
    y: number;
  }
  interface Line {
    p1: Point;
    p2: Point;
    lockedFirst: boolean; // TRUE => The line is locked to p1, FALSE => The line is locked to p2
  }

  interface Pixel {
    x: number;
    y: number;
  }
  interface PlacedLine {
    p1: Pixel;
    p2: Pixel;
    isCommitted: boolean;
    lockedFirst: boolean; // TRUE => The line is locked to p1, FALSE => The line is locked to p2
  }

  type AvatarImageCollection = { [email: string]: string };

  interface WebViewState {
    gitRepos: GGL.GitRepoSet;
    gitBranches: string[];
    gitBranchHead: string | null;
    gitAuthors?: string[];
    gitTags?: string[];
    gitRemotes?: GitRemote[];
    gitStashes?: GitStash[];
    settingsWidgetOpen?: boolean;
    settingsWidgetTab?: GGL.SettingsWidgetTab;
    /** The finish step's last choice after creating a worktree (W22F); absent in older saved states. */
    worktreeFinish?: "newWindow" | "workspace" | "switch" | "nothing";
    commits: GitCommitNode[];
    commitHead: string | null;
    avatars: AvatarImageCollection;
    currentBranch: string | null;
    currentBranches?: string[] | null;
    currentAuthors?: string[] | null;
    currentTags?: string[] | null;
    /** The branch selection of each repository left in this window; absent in older saved states. */
    branchChoices?: Record<string, string[] | null>;
    currentRepo: string;
    moreCommitsAvailable: boolean;
    maxCommits: number;
    showRemoteBranches: boolean;
    expandedCommit: ExpandedCommit | null;
    hiddenColumns?: string[];
    columnVisibilityVersion?: number;
    commitOrdering?: string;
  }
}

export as namespace GGL;
export = GGL;
