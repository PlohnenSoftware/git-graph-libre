// SPDX-License-Identifier: AGPL-3.0-or-later AND MIT
import type { GitCommitDetails, GitFileChange } from "@/backend/types";
import type { LocalizedStrings } from "@/extension/webviewL10n";
import { octicon } from "@/octicons";
import type {
  CommitDetailsFileViewMode,
  FileIconDefinition,
  FileIconFontFace,
  FolderIconIds,
  IssueLinkingConfig
} from "@/types";

import { formatCommitMessage } from "./utils/commitMessage";
import { escapeHtml } from "./utils/html";
import { svgIcons } from "./utils/icons";
import { linkifyText } from "./utils/linkify";

/** Active icon-theme lookup table resolved for the open commit details pane. */
export type CommitDetailsFileIcons = {
  active: boolean;
  definitions: Record<string, FileIconDefinition>;
  files: Record<string, string>;
  folders: Record<string, FolderIconIds>;
};

const SAFE_FONT_FAMILY = /^[a-zA-Z0-9_-]+$/;
const SAFE_FONT_DATA_URI = /^data:[a-z0-9.+-]+\/[a-z0-9.+-]+;base64,[a-z0-9+/=]+$/i;
const SAFE_IMAGE_DATA_URI = /^data:image\/[a-z0-9.+-]+;base64,[a-z0-9+/=]+$/i;
const ALLOWED_FONT_FORMATS = new Set([
  "woff2",
  "woff",
  "truetype",
  "opentype",
  "embedded-opentype",
  "svg"
]);
const SAFE_FONT_WEIGHT = /^(?:normal|bold|[1-9]00|[1-9]\d{1,2}|1000)$/i;
const SAFE_FONT_STYLE = /^(?:normal|italic|oblique)$/i;
const SAFE_FONT_SIZE = /^\d+(?:\.\d+)?(?:%|px|em|rem)$/i;
const SAFE_HEX_COLOR = /^#(?:[0-9a-f]{3,4}|[0-9a-f]{6}|[0-9a-f]{8})$/i;
const SAFE_NAMED_COLOR = /^[a-z]{1,30}$/i;
const SAFE_FUNC_COLOR = /^(?:rgba?|hsla?|oklch|oklab)\([\d\s.,/%+-]+\)$/i;

function isSafeColor(value: string): boolean {
  return SAFE_HEX_COLOR.test(value) || SAFE_NAMED_COLOR.test(value) || SAFE_FUNC_COLOR.test(value);
}

type RenderCommitDetailsOptions = {
  /** Visible columns the panel spans: every shown column except the graph one. */
  contentColumnCount: number;
  commitDetails: GitCommitDetails;
  fileTree: GitFolder;
  fileView?: CommitDetailsFileViewOptions;
  fileIcons?: CommitDetailsFileIcons | null;
  avatars: AvatarImageCollection;
  l10n: LocalizedStrings;
  sections: CommitDetailsSectionState;
  issueLinking?: IssueLinkingConfig | null;
  formatMessage?: boolean;
  comparison?: CommitComparisonDisplay | null;
  /** The details belong to a stash row, whose later parents are not graph rows. */
  isStash?: boolean;
};

/** The two sides of a comparison as the header names them. */
export type CommitComparisonDisplay = {
  base: string;
  compare: string;
};

type GenerateGitFileTreeOptions = {
  compactFolders?: boolean;
};

export type CommitDetailsFileViewOptions = {
  mode: CommitDetailsFileViewMode;
};

const defaultCommitDetailsFileView: CommitDetailsFileViewOptions = { mode: "tree" };
export const COMMIT_DETAILS_COLLAPSED_HEIGHT = 44;
export const COMMIT_DETAILS_DEFAULT_HEIGHT = 250;
export const COMMIT_DETAILS_KEYBOARD_RESIZE_STEP = 24;
export const COMMIT_DETAILS_MAX_HEIGHT = 900;
export const COMMIT_DETAILS_MIN_HEIGHT = 160;

export type CommitDetailsSection = "summary" | "files";

export type CommitDetailsSectionState = {
  detailsHeight: number;
  summaryOpen: boolean;
  filesOpen: boolean;
};

export function clampCommitDetailsHeight(height: number): number {
  if (typeof height !== "number" || !Number.isFinite(height)) return COMMIT_DETAILS_DEFAULT_HEIGHT;
  return Math.min(
    COMMIT_DETAILS_MAX_HEIGHT,
    Math.max(COMMIT_DETAILS_MIN_HEIGHT, Math.round(height))
  );
}

export function renderCommitDetailsRowHtml({
  commitDetails,
  fileTree,
  fileView,
  fileIcons,
  avatars,
  l10n,
  sections,
  issueLinking,
  formatMessage,
  comparison,
  contentColumnCount,
  isStash
}: RenderCommitDetailsOptions): string {
  const resolvedFileView = fileView ?? defaultCommitDetailsFileView;
  const resolvedComparison = comparison ?? null;
  return [
    `<td></td><td colspan="${contentColumnCount}">`,
    renderCommitDetailsSummary(commitDetails, avatars, l10n, sections.summaryOpen, {
      issueLinking,
      comparison: resolvedComparison,
      isStash,
      formatMessage
    }),
    renderCommitDetailsFiles(
      fileTree,
      commitDetails.fileChanges,
      l10n,
      sections.filesOpen,
      resolvedFileView,
      // A comparison lists the files between its two points, whatever the
      // attached commit's parents are.
      resolvedComparison === null && commitDetails.parents.length > 1,
      fileIcons ?? null
    ),
    renderCommitDetailsResizeHandle(l10n, sections.detailsHeight),
    "</td>"
  ].join("");
}

export function renderCommitDetailsSummary(
  commitDetails: GitCommitDetails,
  avatars: AvatarImageCollection,
  l10n: LocalizedStrings,
  open = true,
  {
    issueLinking = null,
    comparison = null,
    isStash,
    formatMessage
  }: Pick<
    RenderCommitDetailsOptions,
    "issueLinking" | "comparison" | "isStash" | "formatMessage"
  > = {}
): string {
  const avatar = avatars[commitDetails.email];
  const topClass = `commitDetailsSummaryTop${typeof avatar === "string" ? " withAvatar" : ""}`;
  const body = formatMessage
    ? formatCommitMessage(commitDetails.body, issueLinking)
    : linkifyText(commitDetails.body, issueLinking);
  const bodyClass = `commitDetailsPaneBody${open ? "" : " hidden"}`;
  const authorIdentity = renderCommitIdentity(commitDetails.author, commitDetails.email);
  const committerIdentity = renderCommitIdentity(
    commitDetails.committer,
    commitDetails.committerEmail
  );
  const sameIdentity =
    commitDetails.author === commitDetails.committer &&
    commitDetails.email === commitDetails.committerEmail;
  const sameDate = commitDetails.authorDate === commitDetails.committerDate;
  const identityAndDateRows =
    sameIdentity && sameDate
      ? [
          `<b>${l10n.detailAuthor}</b>${authorIdentity}<br>`,
          `<b>${l10n.detailCommitter}</b>${committerIdentity}<br>`,
          `<b>${l10n.detailDate}</b>${new Date(commitDetails.authorDate * 1000).toString()}`
        ].join("")
      : [
          `<b>${l10n.detailAuthor}</b>${authorIdentity}<br>`,
          `<b>${l10n.detailAuthorDate}</b>${new Date(commitDetails.authorDate * 1000).toString()}<br>`,
          `<b>${l10n.detailCommitter}</b>${committerIdentity}<br>`,
          `<b>${l10n.detailCommitterDate}</b>${new Date(commitDetails.committerDate * 1000).toString()}`
        ].join("");

  return [
    '<div id="commitDetailsSummary">',
    renderCommitDetailsSectionToggle("summary", l10n.detailSummary, open, {
      expanded: l10n.detailCollapseSummary,
      collapsed: l10n.detailExpandSummary
    }),
    `<div id="commitDetailsSummaryBody" class="${bodyClass}">`,
    renderComparisonHeader(comparison, l10n),
    `<span class="${topClass}">`,
    '<span class="commitDetailsSummaryTopRow">',
    '<span class="commitDetailsSummaryKeyValues">',
    `<b>${l10n.detailCommit}</b>${escapeHtml(commitDetails.hash)}<br>`,
    `<b>${l10n.detailParents}</b>${renderParentLinks(commitDetails.parents, l10n, isStash ?? false)}<br>`,
    identityAndDateRows,
    "</span>",
    typeof avatar === "string"
      ? `<span class="commitDetailsSummaryAvatar"><img src="${escapeHtml(avatar)}"></span>`
      : "",
    "</span></span><br><br>",
    body,
    "</div></div>"
  ].join("");
}

// One pass over the template, so a ref named like a placeholder ("{1}")
// is never substituted again, and a "$" in a ref name stays literal.
function renderComparisonHeader(
  comparison: CommitComparisonDisplay | null,
  l10n: LocalizedStrings
): string {
  if (comparison === null) return "";
  const sides = [comparison.base, comparison.compare].map(
    (label) => `<span class="commitDetailsComparisonRef">${escapeHtml(label)}</span>`
  );
  const text = escapeHtml(l10n.comparing).replaceAll(
    /\{([01])\}/g,
    (_placeholder, index: string) => sides[Number(index)]
  );
  const swapTitle = escapeHtml(l10n.swapComparison);
  const swapButton =
    `<button type="button" class="commitDetailsComparisonSwap commitDetailsComparisonSwapButton" ` +
    `title="${swapTitle}" aria-label="${swapTitle}">` +
    `${octicon("arrow-switch", "commitDetailsComparisonSwapIcon")}</button>`;
  const externalTitle = escapeHtml(l10n.openInExternalDiffTool);
  const externalButton =
    `<button type="button" class="commitDetailsComparisonSwap commitDetailsComparisonExternalDiff" ` +
    `title="${externalTitle}" aria-label="${externalTitle}">` +
    `${octicon("link-external", "commitDetailsComparisonSwapIcon")}</button>`;
  const openAllTitle = escapeHtml(l10n.openAllChanges);
  const openAllButton =
    `<button type="button" class="commitDetailsComparisonSwap commitDetailsComparisonOpenAllChanges" ` +
    `title="${openAllTitle}" aria-label="${openAllTitle}">` +
    `${octicon("versions", "commitDetailsComparisonSwapIcon")}</button>`;
  return `<div class="commitDetailsComparison"><span class="commitDetailsComparisonText">${text}</span>${swapButton}${externalButton}${openAllButton}</div>`;
}

// Each parent hash is a button that opens that commit's details; main.ts
// handles the click, and a button gives Enter and Space for free. Not an
// <a href="#">: VS Code's webview host scrolls to the top on any click of
// such a link, preventDefault or not. A stash's second and third parents
// hold its index and untracked files, never a graph row, so only its first
// parent, the commit it was taken from, is a button. The list may wrap
// between hashes, so a merge's second parent is never cut off unreachable.
function renderParentLinks(parents: string[], l10n: LocalizedStrings, isStash: boolean): string {
  const title = escapeHtml(l10n.detailShowParent);
  const items = parents
    .map((parent, index) => {
      const hash = escapeHtml(parent);
      if (isStash && index > 0) return hash;
      return `<button type="button" class="commitDetailsParent" data-hash="${hash}" title="${title}">${hash}</button>`;
    })
    .join(", ");
  return `<span class="commitDetailsParents">${items}</span>`;
}

function renderCommitIdentity(name: string, email: string): string {
  return `${escapeHtml(name)} &lt;<a href="mailto:${encodeURIComponent(email)}">${escapeHtml(
    email
  )}</a>&gt;`;
}

export function renderCommitDetailsFiles(
  fileTree: GitFolder,
  fileChanges: GitFileChange[],
  l10n: LocalizedStrings,
  open = true,
  fileView?: CommitDetailsFileViewOptions,
  comparedWithFirstParent = false,
  fileIcons: CommitDetailsFileIcons | null = null
): string {
  const fileViewMode = fileView?.mode ?? "tree";
  const bodyClass = `commitDetailsPaneBody${open ? "" : " hidden"}`;
  // A merge's files are diffed against its first parent on both
  // backends; the note says so where the files are listed.
  const firstParentNote = comparedWithFirstParent
    ? `<div class="commitDetailsFirstParentNote">${escapeHtml(l10n.comparedWithFirstParent)}</div>`
    : "";
  return [
    '<div id="commitDetailsFiles">',
    renderCommitDetailsSectionToggle("files", l10n.detailFiles, open, {
      expanded: l10n.detailCollapseFiles,
      collapsed: l10n.detailExpandFiles
    }),
    `<div id="commitDetailsFilesBody" class="${bodyClass}">`,
    firstParentNote,
    fileViewMode === "list"
      ? renderGitFileListHtml(fileChanges, l10n, fileIcons)
      : renderGitFileTreeHtml(fileTree, fileChanges, l10n, fileIcons),
    "</div></div>"
  ].join("");
}

export function generateGitFileTree(
  gitFiles: GitFileChange[],
  options: GenerateGitFileTreeOptions = {}
): GitFolder {
  const files: GitFolder = {
    type: "folder",
    name: "",
    folderPath: "",
    contents: {},
    open: true
  };

  for (let i = 0; i < gitFiles.length; i++) {
    let cur = files;
    const path = gitFiles[i].newFilePath.split("/");
    for (let j = 0; j < path.length; j++) {
      if (j < path.length - 1) {
        const folderName = path[j];
        cur.contents[folderName] ??= {
          type: "folder",
          name: folderName,
          folderPath: path.slice(0, j + 1).join("/"),
          contents: {},
          open: true
        };
        cur = cur.contents[folderName] as GitFolder;
      } else {
        cur.contents[path[j]] = { type: "file", name: path[j], index: i };
      }
    }
  }

  if (options.compactFolders === true) compactFolderContents(files);

  return files;
}

export function renderGitFileTreeHtml(
  folder: GitFolder,
  gitFiles: GitFileChange[],
  l10n: LocalizedStrings,
  fileIcons: CommitDetailsFileIcons | null = null
): string {
  const folderOpenClass = folder.open ? "" : " hidden";
  let html = `${renderGitFolderHeader(folder, fileIcons)}<ul class="gitFolderContents${folderOpenClass}">`;
  const keys = Object.keys(folder.contents);
  keys.sort((a, b) => compareGitFolderEntries(folder.contents[a], folder.contents[b]));

  for (const key of keys) {
    const entry = folder.contents[key];
    if (entry.type === "folder") {
      const closedClass = entry.open ? "" : ' class="closed"';
      html += `<li${closedClass}>${renderGitFileTreeHtml(entry, gitFiles, l10n, fileIcons)}</li>`;
    } else {
      html += renderGitFileListItem(entry, gitFiles[entry.index], l10n, fileIcons);
    }
  }

  return `${html}</ul>`;
}

export function alterGitFileTree(folder: GitFolder, folderPath: string, open: boolean): void {
  const match = findGitFolderByPath(folder, folderPath);
  if (match !== null) match.open = open;
}

export function renderGitFileListHtml(
  gitFiles: GitFileChange[],
  l10n: LocalizedStrings,
  fileIcons: CommitDetailsFileIcons | null = null
): string {
  const files = gitFiles
    .map((fileChange, index) => ({
      gitFile: { type: "file" as const, name: fileChange.newFilePath, index },
      fileChange
    }))
    .sort((a, b) => a.fileChange.newFilePath.localeCompare(b.fileChange.newFilePath));

  return `<ul class="gitFileList">${files
    .map(({ gitFile, fileChange }) => renderGitFileListItem(gitFile, fileChange, l10n, fileIcons))
    .join("")}</ul>`;
}

function renderGitFolderHeader(
  folder: GitFolder,
  fileIcons: CommitDetailsFileIcons | null = null
): string {
  if (folder.name === "") return "";
  const iconDef = resolveFolderIconDefinition(folder.folderPath, folder.open, fileIcons);
  const iconHtml =
    renderThemeIconHtml(iconDef) ?? (folder.open ? svgIcons.openFolder : svgIcons.closedFolder);
  return [
    `<span class="gitFolder" data-folderpath="${encodeURIComponent(folder.folderPath)}">`,
    '<span class="gitFolderIcon">',
    iconHtml,
    '</span><span class="gitFolderName">',
    escapeHtml(folder.name),
    "</span></span>"
  ].join("");
}

export function renderCommitDetailsResizeHandle(
  l10n: LocalizedStrings,
  detailsHeight: number
): string {
  return [
    '<div id="commitDetailsResizeHandle" role="separator" tabindex="0"',
    ' aria-orientation="horizontal"',
    ` aria-label="${escapeHtml(l10n.detailResize)}"`,
    ` aria-valuemin="${COMMIT_DETAILS_MIN_HEIGHT}"`,
    ` aria-valuemax="${COMMIT_DETAILS_MAX_HEIGHT}"`,
    ` aria-valuenow="${clampCommitDetailsHeight(detailsHeight)}">`,
    "</div>"
  ].join("");
}

function compactFolderContents(folder: GitFolder): void {
  const compactedContents: GitFolderContents = {};
  for (const entry of Object.values(folder.contents)) {
    if (entry.type === "file") {
      compactedContents[entry.name] = entry;
      continue;
    }

    const compactedFolder = compactFolderChain(entry);
    compactedContents[compactedFolder.name] = compactedFolder;
  }
  folder.contents = compactedContents;
}

function compactFolderChain(folder: GitFolder): GitFolder {
  let current = folder;
  while (true) {
    const entries = Object.values(current.contents);
    const childFolders = entries.filter((entry): entry is GitFolder => entry.type === "folder");
    const childFiles = entries.filter((entry) => entry.type === "file");
    if (childFolders.length !== 1 || childFiles.length !== 0) break;

    const child = childFolders[0];
    current = {
      type: "folder",
      name: `${current.name}/${child.name}`,
      folderPath: child.folderPath,
      contents: child.contents,
      open: current.open && child.open
    };
  }

  compactFolderContents(current);
  return current;
}

function findGitFolderByPath(folder: GitFolder, folderPath: string): GitFolder | null {
  if (folder.folderPath === folderPath) return folder;
  for (const entry of Object.values(folder.contents)) {
    if (entry.type !== "folder") continue;
    const match = findGitFolderByPath(entry, folderPath);
    if (match !== null) return match;
  }
  return null;
}

function renderCommitDetailsSectionToggle(
  section: CommitDetailsSection,
  label: string,
  expanded: boolean,
  ariaLabel: { expanded: string; collapsed: string }
): string {
  const glyph = expanded ? "-" : "+";
  return [
    `<button id="commitDetails${capitalizeSection(
      section
    )}Toggle" class="commitDetailsToggle" type="button" data-section="${section}"`,
    ` aria-controls="commitDetails${capitalizeSection(section)}Body"`,
    ` aria-expanded="${expanded}" aria-label="${expanded ? ariaLabel.expanded : ariaLabel.collapsed}">`,
    `<span class="commitDetailsToggleGlyph" aria-hidden="true">${glyph}</span>`,
    `<span class="commitDetailsToggleLabel">${escapeHtml(label)}</span>`,
    "</button>"
  ].join("");
}

function capitalizeSection(section: CommitDetailsSection): "Summary" | "Files" {
  return section === "summary" ? "Summary" : "Files";
}

function compareGitFolderEntries(a: GitFolderOrFile, b: GitFolderOrFile): number {
  if (a.type === "folder" && b.type === "file") return -1;
  if (a.type === "file" && b.type === "folder") return 1;
  return a.name.localeCompare(b.name);
}

function renderGitFileListItem(
  gitFile: GitFile,
  fileChange: GitFileChange,
  l10n: LocalizedStrings,
  fileIcons: CommitDetailsFileIcons | null = null
): string {
  const iconDef = resolveFileIconDefinition(fileChange.newFilePath, fileIcons);
  const iconHtml = renderThemeIconHtml(iconDef) ?? svgIcons.file;
  return [
    '<li class="gitFile ',
    fileChange.type,
    fileChange.additions !== null && fileChange.deletions !== null ? " gitDiffPossible" : "",
    `" data-oldfilepath="${encodeURIComponent(fileChange.oldFilePath)}"`,
    ` data-newfilepath="${encodeURIComponent(fileChange.newFilePath)}"`,
    ` data-fileindex="${gitFile.index}"`,
    ` data-type="${fileChange.type}"`,
    fileChange.additions === null || fileChange.deletions === null
      ? ` title="${l10n.tooltipBinaryFile}"`
      : "",
    '><span class="gitFileMain"><span class="gitFileIcon">',
    iconHtml,
    '</span><span class="gitFileName">',
    escapeHtml(gitFile.name),
    "</span>",
    renderRenameBadge(fileChange, l10n),
    renderTypeChangeBadge(fileChange, l10n),
    renderAddDelSummary(fileChange, l10n),
    "</span>",
    renderGitFileActions(fileChange, l10n),
    "</li>"
  ].join("");
}

function renderGitFileActions(fileChange: GitFileChange, l10n: LocalizedStrings): string {
  const encodedFilePath = encodeURIComponent(fileChange.newFilePath);
  const copyLabel = escapeHtml(l10n.copyFilePath);
  const openLabel = escapeHtml(l10n.openFile);
  const openButton =
    fileChange.type === "D"
      ? ""
      : [
          `<button class="gitFileAction gitFileOpenFile" type="button" data-filepath="${encodedFilePath}"`,
          ` title="${openLabel}" aria-label="${openLabel}">`,
          svgIcons.openFile,
          "</button>"
        ].join("");

  return [
    '<span class="gitFileActions">',
    `<button class="gitFileAction gitFileCopyPath" type="button" data-filepath="${encodedFilePath}"`,
    ` title="${copyLabel}" aria-label="${copyLabel}">`,
    svgIcons.copy,
    "</button>",
    openButton,
    "</span>"
  ].join("");
}

function renderRenameBadge(fileChange: GitFileChange, l10n: LocalizedStrings): string {
  if (fileChange.type !== "R") return "";
  return ` <span class="gitFileRename" title="${escapeHtml(
    fileChange.oldFilePath + l10n.tooltipRenamedTo + fileChange.newFilePath
  )}">R</span>`;
}

// A type change (file, symlink and submodule trading places) keeps both of
// its sides, so it carries its own badge beside the rename one: the switch
// icon, the T status and the localized description.
function renderTypeChangeBadge(fileChange: GitFileChange, l10n: LocalizedStrings): string {
  if (fileChange.type !== "T") return "";
  const description = escapeHtml(l10n.tooltipTypeChanged);
  return [
    ` <span class="gitFileTypeChange" title="${description}">`,
    svgIcons.typeChange,
    '<span class="gitFileTypeChangeStatus">T</span>',
    `<span class="gitFileTypeChangeText">${description}</span>`,
    "</span>"
  ].join("");
}

function renderAddDelSummary(fileChange: GitFileChange, l10n: LocalizedStrings): string {
  if (
    fileChange.type === "A" ||
    fileChange.type === "D" ||
    fileChange.additions === null ||
    fileChange.deletions === null
  ) {
    return "";
  }

  const additionLabel = fileChange.additions === 1 ? l10n.tooltipAddition : l10n.tooltipAdditions;
  const deletionLabel = fileChange.deletions === 1 ? l10n.tooltipDeletion : l10n.tooltipDeletions;
  return [
    '<span class="gitFileAddDel">(<span class="gitFileAdditions" title="',
    fileChange.additions,
    additionLabel,
    '">+',
    fileChange.additions,
    '</span>|<span class="gitFileDeletions" title="',
    fileChange.deletions,
    deletionLabel,
    '">-',
    fileChange.deletions,
    "</span>)</span>"
  ].join("");
}

function collectFolderPaths(folder: GitFolder, out: Set<string>): void {
  if (folder.folderPath !== "") out.add(folder.folderPath);
  for (const entry of Object.values(folder.contents)) {
    if (entry.type === "folder") collectFolderPaths(entry, out);
  }
}

/** Collects the unique file and folder paths rendered in commit details. */
export function collectCommitDetailsIconTargets(
  fileTree: GitFolder,
  fileChanges: readonly GitFileChange[],
  mode: CommitDetailsFileViewMode
): { files: string[]; folders: string[] } {
  const files = new Set<string>();
  for (const change of fileChanges) {
    if (change.newFilePath !== "") files.add(change.newFilePath);
  }
  const folders = new Set<string>();
  if (mode === "tree") collectFolderPaths(fileTree, folders);
  return { files: [...files], folders: [...folders] };
}

function buildFontFaceSrcRule(src: FileIconFontFace["src"]): string | null {
  const parts: string[] = [];
  for (const entry of src) {
    if (!SAFE_FONT_DATA_URI.test(entry.dataUri)) continue;
    const format =
      entry.format !== undefined && ALLOWED_FONT_FORMATS.has(entry.format)
        ? ` format("${entry.format}")`
        : "";
    parts.push(`url("${entry.dataUri}")${format}`);
  }
  return parts.length > 0 ? parts.join(", ") : null;
}

/** Builds validated `@font-face` rules for a font-based icon theme. */
export function buildFileIconFontCss(fonts: readonly FileIconFontFace[]): string {
  const rules: string[] = [];
  for (const font of fonts) {
    if (!SAFE_FONT_FAMILY.test(font.family)) continue;
    const srcRule = buildFontFaceSrcRule(font.src);
    if (srcRule === null) continue;
    const declarations = [
      `font-family: "${font.family}"`,
      `src: ${srcRule}`,
      "font-display: block"
    ];
    if (font.weight !== undefined && SAFE_FONT_WEIGHT.test(font.weight)) {
      declarations.push(`font-weight: ${font.weight}`);
    }
    if (font.style !== undefined && SAFE_FONT_STYLE.test(font.style)) {
      declarations.push(`font-style: ${font.style}`);
    }
    rules.push(`@font-face { ${declarations.join("; ")}; }`);
  }
  return rules.join("\n");
}

function resolveFileIconDefinition(
  filePath: string,
  fileIcons: CommitDetailsFileIcons | null | undefined
): FileIconDefinition | undefined {
  if (!fileIcons?.active || !Object.hasOwn(fileIcons.files, filePath)) return undefined;
  const defId = fileIcons.files[filePath];
  return Object.hasOwn(fileIcons.definitions, defId) ? fileIcons.definitions[defId] : undefined;
}

function resolveFolderIconDefinition(
  folderPath: string,
  open: boolean,
  fileIcons: CommitDetailsFileIcons | null | undefined
): FileIconDefinition | undefined {
  if (!fileIcons?.active || !Object.hasOwn(fileIcons.folders, folderPath)) return undefined;
  const entry = fileIcons.folders[folderPath];
  const defId = open ? entry.open : entry.closed;
  if (defId === undefined || !Object.hasOwn(fileIcons.definitions, defId)) return undefined;
  return fileIcons.definitions[defId];
}

function buildFontGlyphStyle(def: Extract<FileIconDefinition, { kind: "font" }>): string | null {
  if (!SAFE_FONT_FAMILY.test(def.fontFamily)) return null;
  const parts = [`font-family: "${def.fontFamily}"`];
  if (def.color !== undefined && isSafeColor(def.color)) {
    parts.push(`color: ${def.color}`);
  }
  if (def.size !== undefined && SAFE_FONT_SIZE.test(def.size)) {
    parts.push(`font-size: ${def.size}`);
  }
  return parts.join("; ");
}

function renderThemeIconHtml(definition: FileIconDefinition | undefined): string | null {
  if (definition === undefined) return null;
  if (definition.kind === "image") {
    if (!SAFE_IMAGE_DATA_URI.test(definition.dataUri)) return null;
    // Always render SVGs and rasters via `<img>`, never inline SVG markup.
    return `<img class="gitFileThemeIcon" src="${escapeHtml(definition.dataUri)}" alt="" aria-hidden="true" draggable="false">`;
  }
  const style = buildFontGlyphStyle(definition);
  if (style === null) return null;
  return `<span class="gitFileThemeGlyph" aria-hidden="true" style="${escapeHtml(style)}">${escapeHtml(definition.character)}</span>`;
}

function createThemeIconElement(definition: FileIconDefinition | undefined): HTMLElement | null {
  if (definition === undefined) return null;
  if (definition.kind === "image") {
    if (!SAFE_IMAGE_DATA_URI.test(definition.dataUri)) return null;
    const img = document.createElement("img");
    img.className = "gitFileThemeIcon";
    img.src = definition.dataUri;
    img.alt = "";
    img.setAttribute("aria-hidden", "true");
    img.draggable = false;
    return img;
  }
  if (!SAFE_FONT_FAMILY.test(definition.fontFamily)) return null;
  const glyph = document.createElement("span");
  glyph.className = "gitFileThemeGlyph";
  glyph.setAttribute("aria-hidden", "true");
  glyph.style.fontFamily = `"${definition.fontFamily}"`;
  if (definition.color !== undefined && isSafeColor(definition.color)) {
    glyph.style.color = definition.color;
  }
  if (definition.size !== undefined && SAFE_FONT_SIZE.test(definition.size)) {
    glyph.style.fontSize = definition.size;
  }
  glyph.textContent = definition.character;
  return glyph;
}

/** Updates one folder header's icon element for open/closed state with fallback. */
export function updateFolderIconElement(
  iconElem: HTMLElement,
  folderPath: string,
  open: boolean,
  fileIcons: CommitDetailsFileIcons | null
): void {
  const def = resolveFolderIconDefinition(folderPath, open, fileIcons);
  const el = createThemeIconElement(def);
  if (el !== null) {
    iconElem.replaceChildren(el);
  } else {
    iconElem.innerHTML = open ? svgIcons.openFolder : svgIcons.closedFolder;
  }
}

/** Swaps rendered file and folder icons in place after the theme reply arrives. */
export function applyCommitDetailsFileIcons(
  container: ParentNode,
  fileIcons: CommitDetailsFileIcons | null
): void {
  const fileItems = container.querySelectorAll<HTMLElement>(".gitFile");
  for (const item of fileItems) {
    const encodedPath = item.dataset.newfilepath;
    const iconElem = item.querySelector<HTMLElement>(".gitFileIcon");
    if (encodedPath === undefined || iconElem === null) continue;
    const def = resolveFileIconDefinition(decodeURIComponent(encodedPath), fileIcons);
    const el = createThemeIconElement(def);
    if (el !== null) {
      iconElem.replaceChildren(el);
    } else {
      iconElem.innerHTML = svgIcons.file;
    }
  }

  const folderItems = container.querySelectorAll<HTMLElement>(".gitFolder");
  for (const folder of folderItems) {
    const encodedPath = folder.dataset.folderpath;
    const iconElem = folder.querySelector<HTMLElement>(".gitFolderIcon");
    if (encodedPath === undefined || iconElem === null) continue;
    const isOpen = !folder.parentElement?.classList.contains("closed");
    updateFolderIconElement(iconElem, decodeURIComponent(encodedPath), isOpen, fileIcons);
  }
}
