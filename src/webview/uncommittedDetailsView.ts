// SPDX-License-Identifier: AGPL-3.0-or-later
import type {
  GitFileChangeType,
  GitUncommittedChanges,
  GitUncommittedFile
} from "@/backend/types/git.types";
import type { LocalizedStrings } from "@/extension/webviewL10n";
import { octicon } from "@/octicons";

import { renderCommitDetailsResizeHandle } from "./commitDetailsView";
import { escapeHtml } from "./utils/html";
import type { PathTreeFolder, PathTreeNode } from "./utils/pathTree";
import { buildPathTree, collectLeafPaths } from "./utils/pathTree";

export type UncommittedSection = "staged" | "unstaged";
export type StagingDropAction = "stageFiles" | "unstageFiles";

export type UncommittedDetailsSectionState = {
  stagedOpen: boolean;
  unstagedOpen: boolean;
  /**
   * Folder paths the user has collapsed, per pane. Folders default to open,
   * so only the exceptions are tracked — and they are keyed by path rather
   * than by position so a collapsed folder survives the panel's re-query
   * after every staging action.
   */
  collapsedFolders?: { staged: readonly string[]; unstaged: readonly string[] };
};

type RenderUncommittedDetailsOptions = {
  /** Visible columns the panel spans: every shown column except the graph one. */
  contentColumnCount: number;
  changes: GitUncommittedChanges;
  l10n: LocalizedStrings;
  sections: UncommittedDetailsSectionState;
  detailsHeight: number;
  /** Collapse single-child folder chains, following the commit-details setting. */
  compactFolders?: boolean;
  /** "tree" groups paths by folder; "list" is the flat path list. */
  fileViewMode?: "tree" | "list";
  /**
   * Another worktree's panel, to look at only: no staging buttons, nothing
   * draggable, and each file is a button that opens its diff or the file.
   */
  readOnly?: boolean;
};

/**
 * Decide which staging command a file drop runs. Dropping onto the section
 * the file already sits in is a no-op so a stray drop never runs git.
 */
export function getStagingDropAction(
  source: UncommittedSection,
  target: UncommittedSection
): StagingDropAction | null {
  if (source === target) return null;
  return target === "staged" ? "stageFiles" : "unstageFiles";
}

export function isUncommittedSection(value: string | undefined): value is UncommittedSection {
  return value === "staged" || value === "unstaged";
}

/** What activating one file of a read-only (other worktree's) panel opens. */
export type WorktreeFileOpenAction =
  { action: "openFile" } | { action: "viewDiff"; type: GitFileChangeType };

/**
 * Decide what a click on a read-only panel's file opens, by the status
 * letter of the pane it sits in. A new file (`A`, or untracked `?`) has no
 * committed version to diff against, so the file itself opens; an untracked
 * folder (`sub/`) opens nothing and is not offered as clickable. Everything
 * else diffs the committed version against the file on disk, a copy like
 * the rename it is shown as.
 */
export function getWorktreeFileOpenAction(
  path: string,
  kind: string | null | undefined
): WorktreeFileOpenAction | null {
  if (path.endsWith("/")) return null;
  if (kind === "A" || kind === "?") return { action: "openFile" };
  if (kind === "D") return { action: "viewDiff", type: "D" };
  if (kind === "R" || kind === "C") return { action: "viewDiff", type: "R" };
  if (kind === "T") return { action: "viewDiff", type: "T" };
  return { action: "viewDiff", type: "M" };
}

/**
 * Render the uncommitted-changes details row. The two panes reuse the commit
 * details summary/files positions and toggle styling, so the collapse
 * behavior and layout come from the existing rules; only the labels and the
 * file rows (draggable, with a stage/unstage button each, unless `readOnly`)
 * differ.
 */
export function renderUncommittedDetailsRowHtml({
  changes,
  l10n,
  sections,
  detailsHeight,
  compactFolders,
  fileViewMode,
  readOnly,
  contentColumnCount
}: RenderUncommittedDetailsOptions): string {
  const collapsed = sections.collapsedFolders ?? { staged: [], unstaged: [] };
  const tree = (section: UncommittedSection) => ({
    collapsed: new Set(collapsed[section]),
    compactFolders: compactFolders === true,
    flat: fileViewMode === "list",
    readOnly: readOnly === true
  });
  return [
    `<td></td><td colspan="${contentColumnCount}">`,
    renderUncommittedPane("staged", changes.staged, l10n, sections.stagedOpen, tree("staged")),
    renderUncommittedPane(
      "unstaged",
      changes.unstaged,
      l10n,
      sections.unstagedOpen,
      tree("unstaged")
    ),
    renderCommitDetailsResizeHandle(l10n, detailsHeight),
    "</td>"
  ].join("");
}

function sectionIds(section: UncommittedSection): { pane: string; body: string; toggle: string } {
  return section === "staged"
    ? {
        pane: "commitDetailsSummary",
        body: "commitDetailsSummaryBody",
        toggle: "uncommittedStagedToggle"
      }
    : {
        pane: "commitDetailsFiles",
        body: "commitDetailsFilesBody",
        toggle: "uncommittedUnstagedToggle"
      };
}

type TreeOptions = {
  collapsed: Set<string>;
  compactFolders: boolean;
  flat: boolean;
  readOnly: boolean;
};

function renderUncommittedPane(
  section: UncommittedSection,
  files: GitUncommittedFile[],
  l10n: LocalizedStrings,
  open: boolean,
  tree: TreeOptions
): string {
  const ids = sectionIds(section);
  const label = section === "staged" ? l10n.detailStaged : l10n.detailUnstaged;
  const expandedLabel =
    section === "staged" ? l10n.detailCollapseStaged : l10n.detailCollapseUnstaged;
  const collapsedLabel = section === "staged" ? l10n.detailExpandStaged : l10n.detailExpandUnstaged;
  const bodyClass = `commitDetailsPaneBody uncommittedPaneBody${open ? "" : " hidden"}`;
  return [
    `<div id="${ids.pane}" class="uncommittedPane" data-section="${section}">`,
    `<button id="${ids.toggle}" class="commitDetailsToggle uncommittedToggle" type="button"`,
    ` data-section="${section}" aria-controls="${ids.body}"`,
    ` aria-expanded="${open}" aria-label="${open ? expandedLabel : collapsedLabel}">`,
    `<span class="commitDetailsToggleGlyph" aria-hidden="true">${open ? "-" : "+"}</span>`,
    `<span class="commitDetailsToggleLabel">${escapeHtml(label)}</span>`,
    "</button>",
    `<div id="${ids.body}" class="${bodyClass}" data-section="${section}">`,
    renderUncommittedFileList(section, files, l10n, tree),
    "</div></div>"
  ].join("");
}

function renderUncommittedFileList(
  section: UncommittedSection,
  files: GitUncommittedFile[],
  l10n: LocalizedStrings,
  tree: TreeOptions
): string {
  if (files.length === 0) {
    const empty = section === "staged" ? l10n.detailNoStagedFiles : l10n.detailNoUnstagedFiles;
    return `<ul class="gitFileList"><li class="uncommittedEmpty">${escapeHtml(empty)}</li></ul>`;
  }
  // Flat mode is the pre-tree presentation: one row per change, showing the
  // whole path. Folder grouping is skipped entirely rather than rendered and
  // flattened, so a flat list has no folder rows to drag.
  if (tree.flat) {
    return `<ul class="gitFileList">${files
      .map((file) => renderUncommittedFileItem(section, file, l10n, tree.readOnly))
      .join("")}</ul>`;
  }
  const root = buildPathTree(
    files.map((file) => ({ path: file.path, value: file })),
    { compactFolders: tree.compactFolders }
  );
  return `<ul class="gitFileList">${root.children
    .map((node) => renderUncommittedNode(section, node, l10n, tree))
    .join("")}</ul>`;
}

function renderUncommittedNode(
  section: UncommittedSection,
  node: PathTreeNode<GitUncommittedFile>,
  l10n: LocalizedStrings,
  tree: TreeOptions
): string {
  return node.type === "folder"
    ? renderUncommittedFolder(section, node, l10n, tree)
    : renderUncommittedFileItem(section, node.value, l10n, tree.readOnly);
}

/**
 * A folder row. It is draggable in its own right and carries every descendant
 * path on offer in this pane, so dropping it stages or unstages the whole
 * subtree in one git call. The paths are listed rather than the folder's own
 * path because `git add -- <dir>` would also sweep in changes the pane is not
 * showing (a different section's changes to the same folder, for one).
 */
function renderUncommittedFolder(
  section: UncommittedSection,
  folder: PathTreeFolder<GitUncommittedFile>,
  l10n: LocalizedStrings,
  tree: TreeOptions
): string {
  const open = !tree.collapsed.has(folder.path);
  const encodedPaths = collectLeafPaths(folder).map(encodeURIComponent).join(" ");
  const moveLabel = section === "staged" ? l10n.actionUnstageFile : l10n.actionStageFile;
  // A read-only folder keeps only its collapse header: no drag of the whole
  // subtree, and no staging label on hover.
  const drag = tree.readOnly
    ? ` data-section="${section}" data-folderpath="${encodeURIComponent(folder.path)}">`
    : [
        ` draggable="true" data-section="${section}"`,
        ` data-folderpath="${encodeURIComponent(folder.path)}"`,
        ` data-paths="${encodedPaths}" title="${escapeHtml(moveLabel)}">`
      ].join("");
  return [
    `<li class="gitFolder uncommittedFolder${open ? "" : " closed"}${
      tree.readOnly ? " uncommittedFolderStatic" : ""
    }"`,
    drag,
    `<span class="gitFolderHeader uncommittedFolderHeader" role="button" tabindex="0"`,
    ` aria-expanded="${open}">`,
    `<span class="uncommittedFolderGlyph" aria-hidden="true">${open ? "-" : "+"}</span>`,
    `<span class="gitFolderName">${escapeHtml(folder.name)}</span>`,
    "</span>",
    `<ul class="gitFolderContents${open ? "" : " hidden"}">`,
    folder.children.map((child) => renderUncommittedNode(section, child, l10n, tree)).join(""),
    "</ul></li>"
  ].join("");
}

function renderUncommittedFileItem(
  section: UncommittedSection,
  file: GitUncommittedFile,
  l10n: LocalizedStrings,
  readOnly = false
): string {
  const kind = section === "staged" ? file.stagedKind : file.unstagedKind;
  const moveLabel = section === "staged" ? l10n.actionUnstageFile : l10n.actionStageFile;
  // Point at the pane the file moves to: Staged is on the left, Unstaged on the right.
  const icon = section === "staged" ? octicon("arrow-right") : octicon("arrow-left");
  const encodedPath = encodeURIComponent(file.path);
  const title =
    file.oldPath === null
      ? ""
      : ` title="${escapeHtml(file.oldPath + l10n.tooltipRenamedTo + file.path)}"`;
  const main = [
    '<span class="gitFileMain"><span class="uncommittedStatus" aria-hidden="true">',
    escapeHtml(kind ?? "?"),
    '</span><span class="gitFileName">',
    escapeHtml(file.path),
    "</span></span>"
  ].join("");
  if (readOnly) {
    // No button and nothing to drag. A file is itself the button that opens
    // it (see `getWorktreeFileOpenAction`); an untracked folder is plain
    // text, because there is no one file behind it to open. The status
    // letter and any old path ride on the row, percent-encoded like every
    // other path in this panel, so the page need not keep the change list.
    const openable = getWorktreeFileOpenAction(file.path, kind) !== null;
    const button = openable
      ? ` class="gitFile uncommittedFile uncommittedFileClickable" role="button" tabindex="0"` +
        ` data-kind="${escapeHtml(kind ?? "?")}"` +
        ` data-oldfilepath="${encodeURIComponent(file.oldPath ?? "")}"`
      : ' class="gitFile uncommittedFile uncommittedFileStatic"';
    return `<li${button} data-filepath="${encodedPath}" data-section="${section}"${title}>${main}</li>`;
  }
  return [
    `<li class="gitFile uncommittedFile" draggable="true" data-filepath="${encodedPath}"`,
    ` data-section="${section}"${title}>`,
    main,
    '<span class="gitFileActions">',
    `<button class="gitFileAction uncommittedMoveFile" type="button" data-filepath="${encodedPath}"`,
    ` data-section="${section}" title="${escapeHtml(moveLabel)}" aria-label="${escapeHtml(moveLabel)}">`,
    icon,
    "</button></span></li>"
  ].join("");
}
