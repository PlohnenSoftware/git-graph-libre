// SPDX-License-Identifier: AGPL-3.0-or-later

import * as fs from "node:fs";
import * as path from "node:path";

import * as vscode from "vscode";

import type {
  FileIconDefinition,
  FileIconFontFace,
  FolderIconIds,
  ResponseFileIcons
} from "@/types";

export type FileIconColorThemeKind = "light" | "dark" | "highContrast" | "highContrastLight";

export type FileIconExtensionEntry = {
  extensionPath: string;
  packageJSON: unknown;
};

export type FileIconHost = {
  getIconThemeId: () => string | null;
  getColorThemeKind: () => FileIconColorThemeKind;
  getExtensions: () => readonly FileIconExtensionEntry[];
  onDidChange?: (listener: () => void) => { dispose: () => void };
};

export type ResolveFileIconsInput = {
  files: readonly string[];
  folders: readonly string[];
  loadedFontRevision?: number;
};

export type ResolveFileIconsOutput = Omit<ResponseFileIcons, "command" | "requestId">;

export type FileIconService = {
  resolveIcons: (input: ResolveFileIconsInput) => Promise<ResolveFileIconsOutput>;
  invalidate: () => void;
  onThemeChanged: (listener: () => void) => { dispose: () => void };
  dispose: () => void;
};

type RawThemeAssociations = {
  file?: unknown;
  folder?: unknown;
  folderExpanded?: unknown;
  fileExtensions?: unknown;
  fileNames?: unknown;
  folderNames?: unknown;
  folderNamesExpanded?: unknown;
  languageIds?: unknown;
};

type RawIconDefinition = {
  iconPath?: unknown;
  fontCharacter?: unknown;
  fontColor?: unknown;
  fontSize?: unknown;
  fontId?: unknown;
};

type RawFontSource = {
  path?: unknown;
  format?: unknown;
};

type RawFontDefinition = {
  id?: unknown;
  src?: unknown;
  weight?: unknown;
  style?: unknown;
  size?: unknown;
};

type RawIconThemeDocument = RawThemeAssociations & {
  fonts?: unknown;
  iconDefinitions?: unknown;
  light?: unknown;
  highContrast?: unknown;
};

type MergedAssociations = {
  file: string | undefined;
  folder: string | undefined;
  folderExpanded: string | undefined;
  fileNames: Map<string, string>;
  fileExtensions: Map<string, string>;
  folderNames: Map<string, string>;
  folderNamesExpanded: Map<string, string>;
  languageIds: Map<string, string>;
};

type LanguagePatternEntry = {
  regex: RegExp;
  matchFullPath: boolean;
  languageId: string;
};

type LanguageIndex = {
  byFilename: Map<string, string[]>;
  byDotfile: Map<string, string[]>;
  byExtension: Map<string, string[]>;
  patterns: LanguagePatternEntry[];
};

type LoadedFont = {
  face: FileIconFontFace;
};

type LoadedTheme = {
  active: true;
  revision: number;
  extensionRoot: string;
  extensionRealRoot: string;
  themeDir: string;
  associations: MergedAssociations;
  languages: LanguageIndex;
  rawDefinitions: Map<string, RawIconDefinition>;
  fonts: FileIconFontFace[];
  fontsById: Map<string, LoadedFont>;
  defaultFont: LoadedFont | null;
  definitionCache: Map<string, FileIconDefinition | null>;
};

type InactiveTheme = {
  active: false;
  revision: number;
};

type CachedThemeState = LoadedTheme | InactiveTheme;

const MAX_IMAGE_BYTES = 512 * 1024;
const MAX_FONT_BYTES = 5 * 1024 * 1024;

const IMAGE_MIME_BY_EXT = new Map<string, string>([
  [".svg", "image/svg+xml"],
  [".png", "image/png"],
  [".jpg", "image/jpeg"],
  [".jpeg", "image/jpeg"],
  [".gif", "image/gif"],
  [".webp", "image/webp"],
  [".ico", "image/x-icon"],
  [".avif", "image/avif"]
]);

type FontFormatSpec = {
  mime: string;
  cssFormat: string;
  priority: number;
};

const FONT_FORMAT_SPECS = new Map<string, FontFormatSpec>([
  ["woff2", { mime: "font/woff2", cssFormat: "woff2", priority: 0 }],
  ["woff", { mime: "font/woff", cssFormat: "woff", priority: 1 }],
  ["truetype", { mime: "font/ttf", cssFormat: "truetype", priority: 2 }],
  ["ttf", { mime: "font/ttf", cssFormat: "truetype", priority: 2 }],
  ["opentype", { mime: "font/otf", cssFormat: "opentype", priority: 3 }],
  ["otf", { mime: "font/otf", cssFormat: "opentype", priority: 3 }],
  ["svg", { mime: "image/svg+xml", cssFormat: "svg", priority: 4 }]
]);

const FONT_EXT_TO_FORMAT = new Map<string, string>([
  [".woff2", "woff2"],
  [".woff", "woff"],
  [".ttf", "truetype"],
  [".otf", "opentype"],
  [".svg", "svg"]
]);

const SAFE_FONT_WEIGHT = /^(?:normal|bold|[1-9]00|[1-9]\d{1,2}|1000)$/i;
const SAFE_FONT_STYLE = /^(?:normal|italic|oblique)$/i;
const SAFE_FONT_SIZE = /^\d+(?:\.\d+)?(?:%|px|em|rem)$/i;
const SAFE_COLOR =
  /^(?:#[0-9a-f]{3,4}|#[0-9a-f]{6}|#[0-9a-f]{8}|[a-z]{1,30}|(?:rgb|rgba|hsl|hsla|oklch|oklab)\([\d\s.,/%+-]+\))$/i;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/**
 * Returns the index immediately after a JSON double-quoted string literal
 * starting at `startIndex` (or `input.length` if unterminated).
 */
function findJsonStringEnd(input: string, startIndex: number): number {
  let i = startIndex + 1;
  while (i < input.length) {
    const ch = input[i];
    if (ch === "\\") {
      i += 2;
      continue;
    }
    if (ch === '"') return i + 1;
    i += 1;
  }
  return input.length;
}

function findNextNonWhitespace(input: string, startIndex: number): string {
  let i = startIndex;
  while (i < input.length) {
    const ch = input[i];
    if (ch !== " " && ch !== "\t" && ch !== "\r" && ch !== "\n") {
      return ch;
    }
    i += 1;
  }
  return "";
}

/**
 * Strips `//` line comments and block comments outside JSON string literals.
 * Throws a `SyntaxError` on an unterminated block comment so broken theme
 * files are never silently truncated.
 */
function stripJsoncComments(input: string): string {
  const out: string[] = [];
  let i = 0;

  while (i < input.length) {
    const ch = input[i];
    if (ch === '"') {
      const end = findJsonStringEnd(input, i);
      out.push(input.slice(i, end));
      i = end;
      continue;
    }
    if (ch === "/" && input[i + 1] === "/") {
      i = skipLineComment(input, i + 2);
      continue;
    }
    if (ch === "/" && input[i + 1] === "*") {
      const closeIndex = input.indexOf("*/", i + 2);
      if (closeIndex === -1) {
        throw new SyntaxError("Unterminated block comment in JSONC");
      }
      out.push(" ");
      i = closeIndex + 2;
      continue;
    }
    out.push(ch);
    i += 1;
  }

  return out.join("");
}

function skipLineComment(input: string, startIndex: number): number {
  let i = startIndex;
  while (i < input.length && input[i] !== "\n" && input[i] !== "\r") {
    i += 1;
  }
  return i;
}

/**
 * Removes trailing commas immediately before `}` or `]` outside JSON string
 * literals. Double commas (`[1,,2]`) remain untouched and fail `JSON.parse`.
 */
function stripTrailingCommas(input: string): string {
  const out: string[] = [];
  let i = 0;

  while (i < input.length) {
    const ch = input[i];
    if (ch === '"') {
      const end = findJsonStringEnd(input, i);
      out.push(input.slice(i, end));
      i = end;
      continue;
    }
    if (ch === ",") {
      const next = findNextNonWhitespace(input, i + 1);
      if (next === "}" || next === "]") {
        i += 1;
        continue;
      }
    }
    out.push(ch);
    i += 1;
  }

  return out.join("");
}

/** Parses JSON with comments and trailing commas (VS Code icon theme format). */
export function parseJsonc(raw: string): unknown {
  const withoutBom = raw.startsWith("\uFEFF") ? raw.slice(1) : raw;
  const withoutComments = stripJsoncComments(withoutBom);
  const cleaned = stripTrailingCommas(withoutComments);
  return JSON.parse(cleaned) as unknown;
}

function isInsideDirectory(rootDir: string, targetPath: string): boolean {
  const resolvedRoot = path.resolve(rootDir);
  const resolvedTarget = path.resolve(targetPath);
  const relative = path.relative(resolvedRoot, resolvedTarget);
  if (relative === "") return false;
  if (relative === ".." || relative.startsWith(`..${path.sep}`) || path.isAbsolute(relative)) {
    return false;
  }
  return true;
}

type ContainedFileResult =
  { ok: true; filePath: string } | { ok: false; reason: "outside" | "unreadable"; detail: string };

async function resolveContainedFile(
  extensionRoot: string,
  extensionRealRoot: string,
  baseDir: string,
  relativePath: string
): Promise<ContainedFileResult> {
  if (relativePath.trim() === "" || relativePath.includes("\0")) {
    return { ok: false, reason: "outside", detail: "empty or invalid path" };
  }
  const candidate = path.resolve(baseDir, relativePath);
  if (!isInsideDirectory(extensionRoot, candidate)) {
    return { ok: false, reason: "outside", detail: `path "${relativePath}" escapes extension` };
  }
  try {
    const realCandidate = await fs.promises.realpath(candidate);
    if (!isInsideDirectory(extensionRealRoot, realCandidate)) {
      return {
        ok: false,
        reason: "outside",
        detail: `resolved path "${relativePath}" escapes extension`
      };
    }
    return { ok: true, filePath: realCandidate };
  } catch (error: unknown) {
    const detail = error instanceof Error ? error.message : String(error);
    return { ok: false, reason: "unreadable", detail };
  }
}

function normalizeLookupKey(raw: string): string {
  return raw.trim().replaceAll("\\", "/").replace(/^\/+/, "").toLowerCase();
}

function normalizeRelativePath(raw: string): string {
  return raw.replaceAll("\\", "/").replace(/^\/+/, "").replace(/\/+$/, "");
}

function splitParentAndBase(normalizedPath: string): {
  parent: string | null;
  base: string;
} {
  if (normalizedPath === "") return { parent: null, base: "" };
  const slashIndex = normalizedPath.lastIndexOf("/");
  if (slashIndex === -1) {
    return { parent: null, base: normalizedPath.toLowerCase() };
  }
  const base = normalizedPath.slice(slashIndex + 1).toLowerCase();
  const dirPart = normalizedPath.slice(0, slashIndex);
  const parentSlash = dirPart.lastIndexOf("/");
  const parent = (parentSlash === -1 ? dirPart : dirPart.slice(parentSlash + 1)).toLowerCase();
  return { parent: parent === "" ? null : parent, base };
}

/**
 * Extracts file extensions longest-first (`d.ts` before `ts`), matching VS Code's
 * rule that a leading dot alone (`.gitignore`) names a hidden file rather than
 * an extension while `.eslintrc.json` still has extension `json`.
 */
export function extractFileExtensions(lowerFileName: string): string[] {
  const parts = lowerFileName.split(".");
  if (parts.length < 2) return [];
  const start = parts[0] === "" ? 2 : 1;
  const extensions: string[] = [];
  for (let i = start; i < parts.length; i++) {
    const ext = parts.slice(i).join(".");
    if (ext !== "") extensions.push(ext);
  }
  return extensions;
}

function applyStringMapOverlay(target: Map<string, string>, rawMap: unknown): void {
  if (!isRecord(rawMap)) return;
  for (const [key, value] of Object.entries(rawMap)) {
    if (typeof value !== "string") continue;
    const normalizedKey = normalizeLookupKey(key);
    if (normalizedKey === "") continue;
    if (value === "") {
      target.delete(normalizedKey);
    } else {
      target.set(normalizedKey, value);
    }
  }
}

function applyAssociationOverlay(target: MergedAssociations, raw: unknown): void {
  if (!isRecord(raw)) return;
  const source = raw as RawThemeAssociations;
  if (typeof source.file === "string") {
    target.file = source.file === "" ? undefined : source.file;
  }
  if (typeof source.folder === "string") {
    target.folder = source.folder === "" ? undefined : source.folder;
  }
  if (typeof source.folderExpanded === "string") {
    target.folderExpanded = source.folderExpanded === "" ? undefined : source.folderExpanded;
  }
  applyStringMapOverlay(target.fileNames, source.fileNames);
  applyStringMapOverlay(target.fileExtensions, source.fileExtensions);
  applyStringMapOverlay(target.folderNames, source.folderNames);
  applyStringMapOverlay(target.folderNamesExpanded, source.folderNamesExpanded);
  applyStringMapOverlay(target.languageIds, source.languageIds);
}

function buildMergedAssociations(
  doc: RawIconThemeDocument,
  colorThemeKind: FileIconColorThemeKind
): MergedAssociations {
  const merged: MergedAssociations = {
    file: undefined,
    folder: undefined,
    folderExpanded: undefined,
    fileNames: new Map(),
    fileExtensions: new Map(),
    folderNames: new Map(),
    folderNamesExpanded: new Map(),
    languageIds: new Map()
  };

  applyAssociationOverlay(merged, doc);

  // VS Code's `highContrast` section targets dark high-contrast (`.hc-black`);
  // light high-contrast (`.hc-light`) uses the `light` section so dark icons
  // remain legible on light backgrounds.
  if (colorThemeKind === "light" || colorThemeKind === "highContrastLight") {
    applyAssociationOverlay(merged, doc.light);
  } else if (colorThemeKind === "highContrast") {
    applyAssociationOverlay(merged, doc.highContrast);
  }

  return merged;
}

function addLanguageCandidate(map: Map<string, string[]>, key: string, langId: string): void {
  const existing = map.get(key);
  if (existing === undefined) {
    map.set(key, [langId]);
  } else if (!existing.includes(langId)) {
    existing.push(langId);
  }
}

const REGEX_META_CHARS = new Set([".", "+", "^", "$", "{", "}", "(", ")", "|", "[", "]", "\\"]);

function compileLanguageGlob(pattern: string): RegExp | null {
  const normalized = pattern.trim().replaceAll("\\", "/");
  if (normalized === "" || normalized.length > 200) return null;
  let source = "^";
  let i = 0;
  while (i < normalized.length) {
    const ch = normalized[i];
    if (ch === "*") {
      const nextIsStar = normalized[i + 1] === "*";
      if (nextIsStar && normalized[i + 2] === "/") {
        source += "(?:.*/)?";
        i += 3;
      } else if (nextIsStar) {
        source += ".*";
        i += 2;
      } else {
        source += "[^/]*";
        i += 1;
      }
      continue;
    }
    if (ch === "?") {
      source += "[^/]";
    } else {
      source += REGEX_META_CHARS.has(ch) ? `\\${ch}` : ch;
    }
    i += 1;
  }
  source += "$";
  return new RegExp(source, "i");
}

function registerLanguageFilenames(index: LanguageIndex, raw: unknown, langId: string): void {
  if (!Array.isArray(raw)) return;
  for (const rawName of raw) {
    if (typeof rawName === "string" && rawName.trim() !== "") {
      addLanguageCandidate(index.byFilename, rawName.trim().toLowerCase(), langId);
    }
  }
}

function registerLanguageExtensions(index: LanguageIndex, raw: unknown, langId: string): void {
  if (!Array.isArray(raw)) return;
  for (const rawExt of raw) {
    if (typeof rawExt !== "string") continue;
    const trimmed = rawExt.trim().toLowerCase();
    if (trimmed === "" || trimmed === ".") continue;
    if (trimmed.startsWith(".")) {
      const bare = trimmed.slice(1);
      addLanguageCandidate(index.byExtension, bare, langId);
      if (!bare.includes(".")) {
        addLanguageCandidate(index.byDotfile, trimmed, langId);
      }
    } else {
      addLanguageCandidate(index.byExtension, trimmed, langId);
    }
  }
}

function registerLanguagePatterns(index: LanguageIndex, raw: unknown, langId: string): void {
  if (!Array.isArray(raw)) return;
  for (const rawPattern of raw) {
    if (typeof rawPattern !== "string") continue;
    const regex = compileLanguageGlob(rawPattern);
    if (regex !== null) {
      index.patterns.push({
        regex,
        matchFullPath: rawPattern.includes("/") || rawPattern.includes("\\"),
        languageId: langId
      });
    }
  }
}

function registerLanguageEntry(index: LanguageIndex, entry: Record<string, unknown>): void {
  if (typeof entry.id !== "string" || entry.id.trim() === "") return;
  const langId = entry.id.trim().toLowerCase();
  registerLanguageFilenames(index, entry.filenames, langId);
  registerLanguageExtensions(index, entry.extensions, langId);
  registerLanguagePatterns(index, entry.filenamePatterns, langId);
}

function buildLanguageIndex(extensions: readonly FileIconExtensionEntry[]): LanguageIndex {
  const index: LanguageIndex = {
    byFilename: new Map(),
    byDotfile: new Map(),
    byExtension: new Map(),
    patterns: []
  };

  for (const ext of extensions) {
    if (!isRecord(ext.packageJSON)) continue;
    const contributes = ext.packageJSON.contributes;
    if (!isRecord(contributes) || !Array.isArray(contributes.languages)) continue;
    for (const entry of contributes.languages) {
      if (isRecord(entry)) registerLanguageEntry(index, entry);
    }
  }

  return index;
}

function firstMappedLanguageIcon(
  candidates: readonly string[] | undefined,
  themeLanguageIds: ReadonlyMap<string, string>,
  rawDefinitions: ReadonlyMap<string, RawIconDefinition>
): string | undefined {
  if (candidates === undefined) return undefined;
  for (const langId of candidates) {
    const iconId = themeLanguageIds.get(langId);
    if (iconId !== undefined && rawDefinitions.has(iconId)) return iconId;
  }
  return undefined;
}

function lookupLanguageIconId(
  normalizedPath: string,
  fileName: string,
  extensions: readonly string[],
  languages: LanguageIndex,
  themeLanguageIds: ReadonlyMap<string, string>,
  rawDefinitions: ReadonlyMap<string, RawIconDefinition>
): string | undefined {
  const byName = firstMappedLanguageIcon(
    languages.byFilename.get(fileName),
    themeLanguageIds,
    rawDefinitions
  );
  if (byName !== undefined) return byName;

  const byDotfile = firstMappedLanguageIcon(
    languages.byDotfile.get(fileName),
    themeLanguageIds,
    rawDefinitions
  );
  if (byDotfile !== undefined) return byDotfile;

  for (const ext of extensions) {
    const byExt = firstMappedLanguageIcon(
      languages.byExtension.get(ext),
      themeLanguageIds,
      rawDefinitions
    );
    if (byExt !== undefined) return byExt;
  }

  for (const pattern of languages.patterns) {
    const target = pattern.matchFullPath ? normalizedPath : fileName;
    if (!pattern.regex.test(target)) continue;
    const iconId = themeLanguageIds.get(pattern.languageId);
    if (iconId !== undefined && rawDefinitions.has(iconId)) return iconId;
  }

  return undefined;
}

function pickDefinedIconId(
  iconId: string | undefined,
  rawDefinitions: ReadonlyMap<string, RawIconDefinition>
): string | undefined {
  if (iconId === undefined || !rawDefinitions.has(iconId)) return undefined;
  return iconId;
}

function lookupExtensionIconId(
  extensions: readonly string[],
  parent: string | null,
  fileExtensions: ReadonlyMap<string, string>,
  rawDefinitions: ReadonlyMap<string, RawIconDefinition>
): string | undefined {
  if (parent !== null) {
    for (const ext of extensions) {
      const withParent = pickDefinedIconId(fileExtensions.get(`${parent}/${ext}`), rawDefinitions);
      if (withParent !== undefined) return withParent;
    }
  }
  for (const ext of extensions) {
    const matched = pickDefinedIconId(fileExtensions.get(ext), rawDefinitions);
    if (matched !== undefined) return matched;
  }
  return undefined;
}

function lookupFileIconId(theme: LoadedTheme, rawPath: string): string | undefined {
  const normalizedPath = normalizeRelativePath(rawPath);
  const { parent, base: fileName } = splitParentAndBase(normalizedPath);
  if (fileName === "") return undefined;

  const { associations, rawDefinitions } = theme;

  if (parent !== null) {
    const withParent = pickDefinedIconId(
      associations.fileNames.get(`${parent}/${fileName}`),
      rawDefinitions
    );
    if (withParent !== undefined) return withParent;
  }

  const byFileName = pickDefinedIconId(associations.fileNames.get(fileName), rawDefinitions);
  if (byFileName !== undefined) return byFileName;

  const extensions = extractFileExtensions(fileName);
  const byExt = lookupExtensionIconId(
    extensions,
    parent,
    associations.fileExtensions,
    rawDefinitions
  );
  if (byExt !== undefined) return byExt;

  const byLanguage = lookupLanguageIconId(
    normalizedPath,
    fileName,
    extensions,
    theme.languages,
    associations.languageIds,
    rawDefinitions
  );
  if (byLanguage !== undefined) return byLanguage;

  return pickDefinedIconId(associations.file, rawDefinitions);
}

function lookupFolderIconIds(
  theme: LoadedTheme,
  rawFolderPath: string
): { closed?: string; open?: string } {
  const normalizedPath = normalizeRelativePath(rawFolderPath);
  const { parent, base: folderName } = splitParentAndBase(normalizedPath);
  if (folderName === "") return {};

  const { associations, rawDefinitions } = theme;
  const scopedName = parent === null ? null : `${parent}/${folderName}`;

  const namedClosed =
    (scopedName === null
      ? undefined
      : pickDefinedIconId(associations.folderNames.get(scopedName), rawDefinitions)) ??
    pickDefinedIconId(associations.folderNames.get(folderName), rawDefinitions);

  const namedOpen =
    (scopedName === null
      ? undefined
      : pickDefinedIconId(associations.folderNamesExpanded.get(scopedName), rawDefinitions)) ??
    pickDefinedIconId(associations.folderNamesExpanded.get(folderName), rawDefinitions);

  const defaultClosed = pickDefinedIconId(associations.folder, rawDefinitions);
  const defaultOpen =
    pickDefinedIconId(associations.folderExpanded, rawDefinitions) ?? defaultClosed;

  const closed = namedClosed ?? defaultClosed;
  // A folder with a custom collapsed icon keeps that icon when expanded if the
  // theme omitted a separate expanded variant, matching VS Code's CSS cascade.
  const open = namedOpen ?? namedClosed ?? defaultOpen;

  return { closed, open };
}

function decodeFontCharacter(raw: string): string | null {
  if (raw.length === 0) return null;
  if (!raw.includes("\\")) return raw;
  const decoded = raw.replaceAll(/\\([0-9a-fA-F]{1,6}) ?/g, (_match, hex: string) => {
    const codePoint = Number.parseInt(hex, 16);
    if (!Number.isFinite(codePoint) || codePoint <= 0 || codePoint > 0x10ffff) return "";
    return String.fromCodePoint(codePoint);
  });
  return decoded.length > 0 ? decoded : null;
}

function sanitizeFontWeight(raw: unknown): string | undefined {
  if (typeof raw !== "string") return undefined;
  const trimmed = raw.trim();
  return SAFE_FONT_WEIGHT.test(trimmed) ? trimmed : undefined;
}

function sanitizeFontStyle(raw: unknown): string | undefined {
  if (typeof raw !== "string") return undefined;
  const trimmed = raw.trim();
  return SAFE_FONT_STYLE.test(trimmed) ? trimmed : undefined;
}

function sanitizeFontSize(raw: unknown): string | undefined {
  if (typeof raw !== "string") return undefined;
  const trimmed = raw.trim();
  return SAFE_FONT_SIZE.test(trimmed) ? trimmed : undefined;
}

function sanitizeFontColor(raw: unknown): string | undefined {
  if (typeof raw !== "string") return undefined;
  const trimmed = raw.trim();
  return SAFE_COLOR.test(trimmed) ? trimmed : undefined;
}

function resolveFontFormatSpec(rawPath: string, rawFormat: unknown): FontFormatSpec | null {
  if (typeof rawFormat === "string") {
    const spec = FONT_FORMAT_SPECS.get(rawFormat.trim().toLowerCase());
    if (spec !== undefined) return spec;
  }
  const ext = path.extname(rawPath).toLowerCase();
  const inferred = FONT_EXT_TO_FORMAT.get(ext);
  if (inferred === undefined) return null;
  return FONT_FORMAT_SPECS.get(inferred) ?? null;
}

function collectSortedFontCandidates(
  rawSrc: unknown
): Array<{ path: string; spec: FontFormatSpec }> {
  if (!Array.isArray(rawSrc)) return [];
  const candidates: Array<{ path: string; spec: FontFormatSpec }> = [];
  for (const item of rawSrc) {
    if (!isRecord(item)) continue;
    const src = item as RawFontSource;
    if (typeof src.path !== "string") continue;
    const spec = resolveFontFormatSpec(src.path, src.format);
    if (spec !== null) candidates.push({ path: src.path, spec });
  }
  candidates.sort((a, b) => a.spec.priority - b.spec.priority);
  return candidates;
}

async function readBoundedFile(filePath: string, maxBytes: number): Promise<Buffer | null> {
  const stats = await fs.promises.stat(filePath);
  if (!stats.isFile() || stats.size > maxBytes) return null;
  return fs.promises.readFile(filePath);
}

async function loadFontFace(opts: {
  rawFont: RawFontDefinition;
  family: string;
  extensionRoot: string;
  extensionRealRoot: string;
  themeDir: string;
  log: (line: string) => void;
}): Promise<LoadedFont | null> {
  const { rawFont, family, extensionRoot, extensionRealRoot, themeDir, log } = opts;
  const candidates = collectSortedFontCandidates(rawFont.src);

  let lastFailure: string | null = null;
  for (const candidate of candidates) {
    const resolved = await resolveContainedFile(
      extensionRoot,
      extensionRealRoot,
      themeDir,
      candidate.path
    );
    if (!resolved.ok) {
      lastFailure = resolved.detail;
      continue;
    }
    try {
      const bytes = await readBoundedFile(resolved.filePath, MAX_FONT_BYTES);
      if (bytes === null) {
        lastFailure = `font "${candidate.path}" is not a regular file or exceeds size limit`;
        continue;
      }
      const dataUri = `data:${candidate.spec.mime};base64,${bytes.toString("base64")}`;
      const weight = sanitizeFontWeight(rawFont.weight);
      const style = sanitizeFontStyle(rawFont.style);
      const size = sanitizeFontSize(rawFont.size);
      const face: FileIconFontFace = {
        family,
        src: [{ dataUri, format: candidate.spec.cssFormat }],
        ...(weight === undefined ? {} : { weight }),
        ...(style === undefined ? {} : { style }),
        ...(size === undefined ? {} : { size })
      };
      return { face };
    } catch (error: unknown) {
      lastFailure = error instanceof Error ? error.message : String(error);
    }
  }

  if (lastFailure !== null) {
    log(`[fileIcons] skipping unusable icon font: ${lastFailure}`);
  }
  return null;
}

async function loadAllThemeFonts(opts: {
  rawFonts: unknown;
  revision: number;
  extensionRoot: string;
  extensionRealRoot: string;
  themeDir: string;
  log: (line: string) => void;
}): Promise<{
  fonts: FileIconFontFace[];
  fontsById: Map<string, LoadedFont>;
  defaultFont: LoadedFont | null;
}> {
  const fonts: FileIconFontFace[] = [];
  const fontsById = new Map<string, LoadedFont>();
  let defaultFont: LoadedFont | null = null;

  if (!Array.isArray(opts.rawFonts)) {
    return { fonts, fontsById, defaultFont };
  }

  for (let index = 0; index < opts.rawFonts.length; index++) {
    const entry = opts.rawFonts[index];
    if (!isRecord(entry)) continue;
    const rawFont = entry as RawFontDefinition;
    const family = `ggl-file-icon-${opts.revision}-${index}`;
    const loaded = await loadFontFace({
      rawFont,
      family,
      extensionRoot: opts.extensionRoot,
      extensionRealRoot: opts.extensionRealRoot,
      themeDir: opts.themeDir,
      log: opts.log
    });
    if (index === 0) defaultFont = loaded;
    if (loaded === null) continue;
    fonts.push(loaded.face);
    if (typeof rawFont.id === "string" && rawFont.id.trim() !== "") {
      fontsById.set(rawFont.id.trim(), loaded);
    }
  }

  return { fonts, fontsById, defaultFont };
}

function findThemeInExtension(
  ext: FileIconExtensionEntry,
  themeId: string
): { extensionPath: string; themePath: string } | null {
  if (typeof ext.extensionPath !== "string" || ext.extensionPath === "") return null;
  if (!isRecord(ext.packageJSON)) return null;
  const contributes = ext.packageJSON.contributes;
  if (!isRecord(contributes) || !Array.isArray(contributes.iconThemes)) return null;
  for (const item of contributes.iconThemes) {
    if (!isRecord(item)) continue;
    if (item.id === themeId && typeof item.path === "string" && item.path.trim() !== "") {
      return { extensionPath: ext.extensionPath, themePath: item.path };
    }
  }
  return null;
}

function findThemeContribution(
  extensions: readonly FileIconExtensionEntry[],
  themeId: string
): { extensionPath: string; themePath: string } | null {
  for (const ext of extensions) {
    const match = findThemeInExtension(ext, themeId);
    if (match !== null) return match;
  }
  return null;
}

async function resolveDefinitionAsset(
  theme: LoadedTheme,
  defId: string,
  log: (line: string) => void
): Promise<FileIconDefinition | null> {
  if (theme.definitionCache.has(defId)) {
    return theme.definitionCache.get(defId) ?? null;
  }

  const rawDef = theme.rawDefinitions.get(defId);
  if (rawDef === undefined) {
    theme.definitionCache.set(defId, null);
    return null;
  }

  let resolvedDef: FileIconDefinition | null = null;
  if (typeof rawDef.iconPath === "string" && rawDef.iconPath.trim() !== "") {
    resolvedDef = await resolveImageDefinition(theme, defId, rawDef.iconPath, log);
  } else if (typeof rawDef.fontCharacter === "string" && rawDef.fontCharacter !== "") {
    resolvedDef = resolveFontDefinition(theme, defId, rawDef, log);
  }

  theme.definitionCache.set(defId, resolvedDef);
  return resolvedDef;
}

async function resolveImageDefinition(
  theme: LoadedTheme,
  defId: string,
  iconPath: string,
  log: (line: string) => void
): Promise<FileIconDefinition | null> {
  const mime = IMAGE_MIME_BY_EXT.get(path.extname(iconPath).toLowerCase());
  if (mime === undefined) {
    log(`[fileIcons] skipping icon "${defId}": unsupported image extension`);
    return null;
  }

  const resolved = await resolveContainedFile(
    theme.extensionRoot,
    theme.extensionRealRoot,
    theme.themeDir,
    iconPath
  );
  if (!resolved.ok) {
    log(`[fileIcons] skipping icon "${defId}": ${resolved.detail}`);
    return null;
  }

  try {
    const bytes = await readBoundedFile(resolved.filePath, MAX_IMAGE_BYTES);
    if (bytes === null) {
      log(`[fileIcons] skipping icon "${defId}": image unreadable or exceeds size limit`);
      return null;
    }
    return {
      kind: "image",
      dataUri: `data:${mime};base64,${bytes.toString("base64")}`
    };
  } catch (error: unknown) {
    const detail = error instanceof Error ? error.message : String(error);
    log(`[fileIcons] skipping icon "${defId}": ${detail}`);
    return null;
  }
}

function resolveFontDefinition(
  theme: LoadedTheme,
  defId: string,
  rawDef: RawIconDefinition,
  log: (line: string) => void
): FileIconDefinition | null {
  const character = decodeFontCharacter(rawDef.fontCharacter as string);
  if (character === null) {
    log(`[fileIcons] skipping icon "${defId}": invalid fontCharacter`);
    return null;
  }

  const font =
    typeof rawDef.fontId === "string" && rawDef.fontId.trim() !== ""
      ? (theme.fontsById.get(rawDef.fontId.trim()) ?? null)
      : theme.defaultFont;
  if (font === null) {
    log(`[fileIcons] skipping icon "${defId}": referenced font unavailable`);
    return null;
  }

  const color = sanitizeFontColor(rawDef.fontColor);
  const size = sanitizeFontSize(rawDef.fontSize) ?? font.face.size;
  return {
    kind: "font",
    fontFamily: font.face.family,
    character,
    ...(color === undefined ? {} : { color }),
    ...(size === undefined ? {} : { size })
  };
}

function parseRawDefinitions(raw: unknown): Map<string, RawIconDefinition> {
  const definitions = new Map<string, RawIconDefinition>();
  if (!isRecord(raw)) return definitions;
  for (const [id, value] of Object.entries(raw)) {
    if (id !== "" && isRecord(value)) {
      definitions.set(id, value as RawIconDefinition);
    }
  }
  return definitions;
}

async function loadThemeState(
  host: FileIconHost,
  revision: number,
  log: (line: string) => void
): Promise<CachedThemeState> {
  const themeId = host.getIconThemeId();
  if (themeId === null || themeId.trim() === "") {
    return { active: false, revision };
  }

  const extensions = host.getExtensions();
  const match = findThemeContribution(extensions, themeId);
  if (match === null) {
    log(
      `[fileIcons] icon theme "${themeId}" not found in installed extensions; using default icons`
    );
    return { active: false, revision };
  }

  let extensionRealRoot: string;
  try {
    extensionRealRoot = await fs.promises.realpath(match.extensionPath);
  } catch (error: unknown) {
    const detail = error instanceof Error ? error.message : String(error);
    log(`[fileIcons] failed to access icon theme "${themeId}": ${detail}; using default icons`);
    return { active: false, revision };
  }

  const resolvedThemeFile = await resolveContainedFile(
    match.extensionPath,
    extensionRealRoot,
    match.extensionPath,
    match.themePath
  );
  if (!resolvedThemeFile.ok) {
    log(
      `[fileIcons] failed to load icon theme "${themeId}": ${resolvedThemeFile.detail}; using default icons`
    );
    return { active: false, revision };
  }

  let parsed: unknown;
  try {
    const rawText = await fs.promises.readFile(resolvedThemeFile.filePath, "utf8");
    parsed = parseJsonc(rawText);
  } catch (error: unknown) {
    const detail = error instanceof Error ? error.message : String(error);
    log(`[fileIcons] failed to load icon theme "${themeId}": ${detail}; using default icons`);
    return { active: false, revision };
  }

  if (!isRecord(parsed)) {
    log(`[fileIcons] icon theme "${themeId}" JSON root is not an object; using default icons`);
    return { active: false, revision };
  }

  const doc = parsed as RawIconThemeDocument;
  // `themeDir` is a real path, so from here on the folder it must stay in is the
  // real one too: an extension can be installed as a link to another folder.
  const themeDir = path.dirname(resolvedThemeFile.filePath);
  const loadedFonts = await loadAllThemeFonts({
    rawFonts: doc.fonts,
    revision,
    extensionRoot: extensionRealRoot,
    extensionRealRoot,
    themeDir,
    log
  });

  return {
    active: true,
    revision,
    extensionRoot: extensionRealRoot,
    extensionRealRoot,
    themeDir,
    associations: buildMergedAssociations(doc, host.getColorThemeKind()),
    languages: buildLanguageIndex(extensions),
    rawDefinitions: parseRawDefinitions(doc.iconDefinitions),
    fonts: loadedFonts.fonts,
    fontsById: loadedFonts.fontsById,
    defaultFont: loadedFonts.defaultFont,
    definitionCache: new Map()
  };
}

function readVscodeExport<T>(getter: () => T): T | undefined {
  try {
    return getter();
  } catch {
    return undefined;
  }
}

function mapColorThemeKind(kind: vscode.ColorThemeKind | undefined): FileIconColorThemeKind {
  const kinds = readVscodeExport(() => vscode.ColorThemeKind);
  if (kinds === undefined || kind === undefined) return "dark";
  switch (kind) {
    case kinds.Light:
      return "light";
    case kinds.HighContrast:
      return "highContrast";
    case kinds.HighContrastLight:
      return "highContrastLight";
    default:
      return "dark";
  }
}

/**
 * Default VS Code host adapter. Guards optional VS Code surfaces so tests with
 * partial `vscode` mocks remain functional without subscribing to live events.
 */
export function createVscodeFileIconHost(): FileIconHost {
  return {
    getIconThemeId: () => {
      const workspaceApi = readVscodeExport(() => vscode.workspace);
      const value = workspaceApi?.getConfiguration?.("workbench")?.get<string | null>("iconTheme");
      return typeof value === "string" && value.trim() !== "" ? value : null;
    },
    getColorThemeKind: () => {
      const windowApi = readVscodeExport(() => vscode.window);
      return mapColorThemeKind(windowApi?.activeColorTheme?.kind);
    },
    getExtensions: () => readVscodeExport(() => vscode.extensions)?.all ?? [],
    onDidChange: (listener) => {
      const subscriptions: Array<{ dispose: () => void }> = [];
      const workspaceApi = readVscodeExport(() => vscode.workspace);
      const windowApi = readVscodeExport(() => vscode.window);
      const extensionsApi = readVscodeExport(() => vscode.extensions);
      if (typeof workspaceApi?.onDidChangeConfiguration === "function") {
        subscriptions.push(
          workspaceApi.onDidChangeConfiguration((event) => {
            if (event.affectsConfiguration("workbench.iconTheme")) {
              listener();
            }
          })
        );
      }
      if (typeof windowApi?.onDidChangeActiveColorTheme === "function") {
        subscriptions.push(windowApi.onDidChangeActiveColorTheme(() => listener()));
      }
      if (typeof extensionsApi?.onDidChange === "function") {
        subscriptions.push(extensionsApi.onDidChange(() => listener()));
      }
      return {
        dispose: () => {
          while (subscriptions.length > 0) {
            subscriptions.pop()?.dispose();
          }
        }
      };
    }
  };
}

async function ensureResolvedDefinition(
  state: LoadedTheme,
  defId: string | undefined,
  definitionMap: Map<string, FileIconDefinition>,
  log: (line: string) => void
): Promise<string | undefined> {
  if (defId === undefined) return undefined;
  if (definitionMap.has(defId)) return defId;
  const asset = await resolveDefinitionAsset(state, defId, log);
  if (asset === null) return undefined;
  definitionMap.set(defId, asset);
  return defId;
}

async function resolveThemeIconEntries(
  state: LoadedTheme,
  input: ResolveFileIconsInput,
  log: (line: string) => void
): Promise<ResolveFileIconsOutput> {
  const definitionMap = new Map<string, FileIconDefinition>();
  const fileMap = new Map<string, string>();
  const folderMap = new Map<string, FolderIconIds>();

  for (const filePath of new Set(input.files)) {
    const matchedId = lookupFileIconId(state, filePath);
    const resolvedId = await ensureResolvedDefinition(state, matchedId, definitionMap, log);
    if (resolvedId !== undefined) {
      fileMap.set(filePath, resolvedId);
    }
  }

  for (const folderPath of new Set(input.folders)) {
    const matched = lookupFolderIconIds(state, folderPath);
    const closed = await ensureResolvedDefinition(state, matched.closed, definitionMap, log);
    const open = await ensureResolvedDefinition(state, matched.open, definitionMap, log);
    if (closed !== undefined || open !== undefined) {
      folderMap.set(folderPath, {
        ...(closed === undefined ? {} : { closed }),
        ...(open === undefined ? {} : { open })
      });
    }
  }

  const fonts = input.loadedFontRevision === state.revision ? [] : state.fonts;
  return {
    themeRevision: state.revision,
    active: true,
    fonts,
    definitions: Object.fromEntries(definitionMap),
    files: Object.fromEntries(fileMap),
    folders: Object.fromEntries(folderMap)
  };
}

/**
 * Creates a stateful icon-theme resolver that parses and caches the active
 * VS Code file icon theme until the icon theme, color theme, or installed
 * extensions change.
 */
export function createFileIconService(
  opts: { host?: FileIconHost; log?: (line: string) => void } = {}
): FileIconService {
  const host = opts.host ?? createVscodeFileIconHost();
  const log = opts.log ?? (() => undefined);

  let revision = 1;
  let cachedState: CachedThemeState | null = null;
  let inFlightLoad: { revision: number; promise: Promise<CachedThemeState> } | null = null;
  let disposed = false;
  const listeners = new Set<() => void>();

  function invalidate() {
    revision += 1;
    cachedState = null;
    inFlightLoad = null;
    for (const listener of listeners) {
      listener();
    }
  }

  const hostSubscription = host.onDidChange?.(() => {
    if (!disposed) invalidate();
  });

  async function getThemeState(): Promise<CachedThemeState> {
    if (cachedState !== null && cachedState.revision === revision) {
      return cachedState;
    }
    if (inFlightLoad !== null && inFlightLoad.revision === revision) {
      return inFlightLoad.promise;
    }

    const loadRevision = revision;
    const promise = loadThemeState(host, loadRevision, log).then((state) => {
      if (revision === loadRevision) {
        cachedState = state;
      }
      if (inFlightLoad?.revision === loadRevision) {
        inFlightLoad = null;
      }
      return state;
    });
    inFlightLoad = { revision: loadRevision, promise };
    return promise;
  }

  async function resolveIcons(input: ResolveFileIconsInput): Promise<ResolveFileIconsOutput> {
    const state = await getThemeState();
    if (!state.active) {
      return {
        themeRevision: state.revision,
        active: false,
        fonts: [],
        definitions: {},
        files: {},
        folders: {}
      };
    }
    return resolveThemeIconEntries(state, input, log);
  }

  return {
    resolveIcons,
    invalidate,
    onThemeChanged: (listener) => {
      listeners.add(listener);
      return {
        dispose: () => {
          listeners.delete(listener);
        }
      };
    },
    dispose: () => {
      disposed = true;
      hostSubscription?.dispose();
      listeners.clear();
      cachedState = null;
      inFlightLoad = null;
    }
  };
}
