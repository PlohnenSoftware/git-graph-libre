// SPDX-License-Identifier: AGPL-3.0-or-later

import * as vscode from "vscode";

import { DEFAULT_FILE_HISTORY_LIMIT, MAX_FILE_HISTORY_LIMIT } from "@/backend/queries/fileHistory";
import type { DateType } from "@/backend/types";
import { isDirectory } from "@/backend/utils/path";
import { abbrevCommit } from "@/backend/utils/string";
import { encodeDiffDocUri } from "@/diffDocProvider";
import * as l10n from "@/l10n";

import {
  normalizeComparablePath,
  type ResolvedTimelineFile,
  resolveTimelineFileTarget,
  type TimelineHistoryEntry,
  type TimelineHistoryReader
} from "./fileHistorySource";
import type {
  Timeline,
  TimelineIconPath,
  TimelineItem,
  TimelineItemConstructor,
  TimelineOptions,
  TimelineProvider,
  TimelineVscodeRuntime
} from "./types";

/** Provider id registered with `vscode.workspace.registerTimelineProvider`. */
export const TIMELINE_PROVIDER_ID = "git-graph-libre.timeline";

/** Internal command invoked when a user opens a Git Graph Libre timeline item. */
export const TIMELINE_OPEN_COMMIT_COMMAND = "git-graph-libre.timeline.openCommit";

/** `contextValue` carried on every commit item for `timeline/item/context` menus. */
export const TIMELINE_ITEM_CONTEXT = "git-graph-libre.commit";

/** Maximum shown file URIs tracked for repository-scoped change notifications. */
const MAX_TRACKED_URIS = 32;

const POSITIVE_INTEGER_CURSOR = /^[1-9]\d*$/;

const MONTH_KEYS = [
  "month.jan",
  "month.feb",
  "month.mar",
  "month.apr",
  "month.may",
  "month.jun",
  "month.jul",
  "month.aug",
  "month.sep",
  "month.oct",
  "month.nov",
  "month.dec"
] as const;

export type TimelineChangeEmitter = {
  readonly event: vscode.Event<vscode.Uri | vscode.Uri[] | undefined>;
  fire(data: vscode.Uri | vscode.Uri[] | undefined): void;
  dispose(): void;
};

export type MapCommitToTimelineItemInput = {
  commit: TimelineHistoryEntry;
  repo: string;
  /** Current path, used only when `commit.historicalPath` is `undefined`; `null` shows no `resourceUri`. */
  filePath: string | null;
  diskUri: vscode.Uri;
  shortHashLength: number;
  translate?: (key: string) => string;
  timelineItemCtor?: TimelineItemConstructor;
  createIcon?: (id: string) => TimelineIconPath | undefined;
};

export type GitTimelineProviderDeps = {
  /** Known workspace repositories (`repoManager.getRepos`). */
  getKnownRepos: () => Record<string, unknown>;
  /** Resolved Git executable path (`config.gitPath`). */
  gitPath: () => string;
  /** User date-type preference (`config.dateType`). */
  dateType: () => DateType;
  /** User short-hash length preference (`config.shortHashLength`). */
  shortHashLength: () => number;
  /** Reads one page of per-file history. */
  readHistory: TimelineHistoryReader;
  /** Resolves a file's repository root and relative path via Git; defaults to `resolveTimelineFileTarget`. */
  resolveFileTarget?: (
    fileFsPath: string,
    signal?: AbortSignal
  ) => Promise<ResolvedTimelineFile | null>;
  /** Checks whether a filesystem path is a directory; defaults to `isDirectory`. */
  isDirectoryPath?: (filePath: string) => Promise<boolean>;
  /** Translation lookup; defaults to `l10n.t`. */
  translate?: (key: string) => string;
  /** Optional log sink for history load failures. */
  log?: (message: string) => void;
  /** Injectable `vscode.TimelineItem` constructor; probed from runtime `vscode` by default. */
  timelineItemCtor?: TimelineItemConstructor;
  /** Injectable icon factory; defaults to `new vscode.ThemeIcon(id)` when available. */
  createIcon?: (id: string) => TimelineIconPath | undefined;
  /** Injectable event emitter factory; defaults to `new vscode.EventEmitter()`. */
  createEmitter?: () => TimelineChangeEmitter;
};

export type GitTimelineProviderHandle = {
  readonly provider: TimelineProvider;
  /**
   * Notifies VS Code that timelines for files shown from `repo` may have
   * changed. Does nothing when no shown file belongs to `repo` or after dispose.
   */
  notifyRepoChanged(repo: string): void;
  dispose(): void;
};

function pad2(value: number): string {
  return value > 9 ? String(value) : `0${value}`;
}

/**
 * Formats a Unix timestamp (seconds) in the graph's own date-and-time shape
 * (`time.dateformat`, `time.needFormatMonth`, `month.*`), matching the graph,
 * Blame tab, and Reflog tab tooltips.
 */
export function formatCommitTimestamp(
  timestampSeconds: number,
  translate: (key: string) => string = l10n.t
): string {
  const date = new Date(timestampSeconds * 1000);
  const pattern = translate("time.dateformat");
  const needMonthName = translate("time.needFormatMonth") === "true";
  const monthKey = MONTH_KEYS[date.getMonth()];
  const monthText =
    needMonthName && monthKey !== undefined ? translate(monthKey) : String(date.getMonth() + 1);
  const hasPlaceholders =
    pattern.includes("YYYY") && pattern.includes("MM") && pattern.includes("DD");
  const dateStr = hasPlaceholders
    ? pattern
        .replace("DD", String(date.getDate()))
        .replace("MM", monthText)
        .replace("YYYY", String(date.getFullYear()))
    : `${date.getFullYear()}-${pad2(date.getMonth() + 1)}-${pad2(date.getDate())}`;
  return `${dateStr} ${pad2(date.getHours())}:${pad2(date.getMinutes())}`;
}

/**
 * Parses a provider cursor into a non-negative commit offset, or `null` when
 * the cursor is malformed. `undefined` requests the first page (`0`).
 */
export function parseTimelineCursor(cursor: string | undefined): number | null {
  if (cursor === undefined) return 0;
  if (!POSITIVE_INTEGER_CURSOR.test(cursor)) return null;
  const offset = Number(cursor);
  return Number.isSafeInteger(offset) && offset > 0 ? offset : null;
}

/**
 * Resolves the requested page size: `undefined` uses F3-07's default limit,
 * positive values are truncated and capped at `MAX_FILE_HISTORY_LIMIT`, and
 * values below `1` yield `0` (empty page without running Git).
 */
export function resolveTimelinePageLimit(limit: number | undefined): number {
  if (limit === undefined || typeof limit !== "number" || !Number.isFinite(limit)) {
    return DEFAULT_FILE_HISTORY_LIMIT;
  }
  if (limit < 1) return 0;
  return Math.min(Math.trunc(limit), MAX_FILE_HISTORY_LIMIT);
}

function defaultTimelineItemCtor(): TimelineItemConstructor | undefined {
  try {
    const runtime = vscode as unknown as TimelineVscodeRuntime;
    return typeof runtime.TimelineItem === "function" ? runtime.TimelineItem : undefined;
  } catch {
    return undefined;
  }
}

function defaultCreateIcon(id: string): TimelineIconPath | undefined {
  try {
    const runtime = vscode as unknown as TimelineVscodeRuntime;
    return typeof runtime.ThemeIcon === "function" ? new runtime.ThemeIcon(id) : undefined;
  } catch {
    return undefined;
  }
}

function hasAbsoluteUriPath(uri: vscode.Uri): boolean {
  return typeof uri.path === "string" && uri.path.startsWith("/");
}

/**
 * Maps one F3-07 file-history commit into a VS Code 1.145 `TimelineItem`.
 *
 * Uses `commit.date * 1000` (milliseconds), sets a unique `id` so commits in
 * the same second do not collide, attaches a PF3 `git-graph-libre:`
 * `resourceUri` so two items can be compared with the user's `files.encoding`,
 * and wires clicking the item to reveal the commit in Git Graph Libre.
 */
export function mapCommitToTimelineItem(input: MapCommitToTimelineItemInput): TimelineItem {
  const translate = input.translate ?? l10n.t;
  const shortHash = abbrevCommit(input.commit.hash, input.shortHashLength);
  const label = input.commit.message.trim() === "" ? shortHash : input.commit.message;
  const timestamp = input.commit.date * 1000;
  const ctor = input.timelineItemCtor ?? defaultTimelineItemCtor();
  const item: TimelineItem = ctor !== undefined ? new ctor(label, timestamp) : { label, timestamp };

  const authorText = input.commit.author.trim();
  const emailText = input.commit.email.trim();
  const authorLine =
    authorText !== "" && emailText !== ""
      ? `${authorText} <${emailText}>`
      : authorText || emailText;
  const header = authorLine !== "" ? `${shortHash} — ${authorLine}` : shortHash;
  const tooltipLines = [header, formatCommitTimestamp(input.commit.date, translate)];
  if (input.commit.message !== "") tooltipLines.push("", input.commit.message);

  item.id = input.commit.hash;
  item.description = authorText !== "" ? authorText : shortHash;
  item.tooltip = tooltipLines.join("\n");
  const icon = (input.createIcon ?? defaultCreateIcon)("git-commit");
  if (icon !== undefined) item.iconPath = icon;
  // The entry's own historical path wins, so comparing a pre-rename entry
  // reads the path that commit holds; a deletion has no content to compare.
  const resourcePath =
    input.commit.historicalPath !== undefined ? input.commit.historicalPath : input.filePath;
  if (resourcePath !== null) {
    item.resourceUri = encodeDiffDocUri(
      input.repo,
      resourcePath,
      input.commit.hash,
      hasAbsoluteUriPath(input.diskUri) ? input.diskUri : undefined
    );
  }
  item.contextValue = TIMELINE_ITEM_CONTEXT;
  item.command = {
    command: TIMELINE_OPEN_COMMIT_COMMAND,
    title: translate("blame.showCommitInGraph"),
    arguments: [input.repo, input.commit.hash]
  };
  return item;
}

type RaceResult<T> = { canceled: true } | { canceled: false; value: T };

/**
 * Awaits `promise` while honoring `token` promptly. Cleans up the cancellation
 * listener in every path and suppresses rejections on abandoned promises.
 */
function raceWithCancellation<T>(
  promise: Promise<T>,
  token: vscode.CancellationToken
): Promise<RaceResult<T>> {
  if (token.isCancellationRequested) {
    void promise.catch(() => undefined);
    return Promise.resolve({ canceled: true });
  }
  if (typeof token.onCancellationRequested !== "function") {
    return promise.then((value) =>
      token.isCancellationRequested ? { canceled: true } : { canceled: false, value }
    );
  }
  return new Promise<RaceResult<T>>((resolve, reject) => {
    let settled = false;
    const subscription = token.onCancellationRequested(() => {
      if (settled) return;
      settled = true;
      subscription.dispose();
      void promise.catch(() => undefined);
      resolve({ canceled: true });
    });
    promise.then(
      (value) => {
        if (settled) return;
        settled = true;
        subscription.dispose();
        resolve(token.isCancellationRequested ? { canceled: true } : { canceled: false, value });
      },
      (error: unknown) => {
        if (settled) return;
        settled = true;
        subscription.dispose();
        reject(error);
      }
    );
  });
}

function defaultCreateEmitter(): TimelineChangeEmitter {
  return new vscode.EventEmitter<vscode.Uri | vscode.Uri[] | undefined>();
}

type TrackedUriEntry = { repoKey: string; uri: vscode.Uri };

type ProviderState = {
  readonly deps: GitTimelineProviderDeps;
  readonly checkDirectory: (filePath: string) => Promise<boolean>;
  readonly resolveTarget: (
    fileFsPath: string,
    signal?: AbortSignal
  ) => Promise<ResolvedTimelineFile | null>;
  readonly translate: (key: string) => string;
  readonly trackedUris: Map<string, TrackedUriEntry>;
  disposed: boolean;
};

function trackShownUri(
  trackedUris: Map<string, TrackedUriEntry>,
  repo: string,
  uri: vscode.Uri
): void {
  const uriKey = uri.toString();
  const repoKey = normalizeComparablePath(repo);
  trackedUris.delete(uriKey);
  trackedUris.set(uriKey, { repoKey, uri });
  while (trackedUris.size > MAX_TRACKED_URIS) {
    const oldest = trackedUris.keys().next().value;
    if (oldest === undefined) break;
    trackedUris.delete(oldest);
  }
}

function collectRepoUris(trackedUris: Map<string, TrackedUriEntry>, repo: string): vscode.Uri[] {
  const targetKey = normalizeComparablePath(repo);
  const matching: vscode.Uri[] = [];
  for (const entry of trackedUris.values()) {
    if (entry.repoKey === targetKey) matching.push(entry.uri);
  }
  return matching;
}

async function resolveTimelineTarget(
  state: ProviderState,
  uri: vscode.Uri,
  token: vscode.CancellationToken,
  signal: AbortSignal
): Promise<ResolvedTimelineFile | null> {
  if (uri.scheme !== "file" || typeof uri.fsPath !== "string" || uri.fsPath === "") {
    return null;
  }
  const dirCheck = await raceWithCancellation(state.checkDirectory(uri.fsPath), token);
  if (dirCheck.canceled || dirCheck.value) return null;

  const resolved = await raceWithCancellation(state.resolveTarget(uri.fsPath, signal), token);
  if (resolved.canceled) return null;
  return resolved.value;
}

async function loadTimelinePage(
  state: ProviderState,
  uri: vscode.Uri,
  options: TimelineOptions,
  token: vscode.CancellationToken
): Promise<Timeline | undefined> {
  if (state.disposed || token.isCancellationRequested) return undefined;

  const controller = new AbortController();
  const cancelSub =
    typeof token.onCancellationRequested === "function"
      ? token.onCancellationRequested(() => controller.abort())
      : undefined;
  try {
    const target = await resolveTimelineTarget(state, uri, token, controller.signal);
    if (state.disposed || token.isCancellationRequested || target === null) return undefined;

    trackShownUri(state.trackedUris, target.repo, uri);

    const skip = parseTimelineCursor(options.cursor);
    const limit = resolveTimelinePageLimit(options.limit);
    if (skip === null || limit === 0) return { items: [] };

    const historyCall = await raceWithCancellation(
      state.deps.readHistory({
        repo: target.repo,
        filePath: target.filePath,
        skip,
        limit,
        dateType: state.deps.dateType(),
        signal: controller.signal
      }),
      token
    );
    if (state.disposed || historyCall.canceled) return undefined;

    const result = historyCall.value;
    if (result.error !== null) {
      state.deps.log?.(
        `[timeline] unable to load file history for ${target.filePath}: ${result.error.message}`
      );
      return undefined;
    }
    if (result.commits.length === 0) return { items: [] };

    const shortHashLength = state.deps.shortHashLength();
    const mappedPath = result.filePath ?? target.filePath;
    const items = result.commits.map((commit) =>
      mapCommitToTimelineItem({
        commit,
        repo: target.repo,
        filePath: mappedPath,
        diskUri: uri,
        shortHashLength,
        translate: state.translate,
        timelineItemCtor: state.deps.timelineItemCtor,
        createIcon: state.deps.createIcon
      })
    );

    return result.hasMore ? { items, cursor: String(skip + result.commits.length) } : { items };
  } finally {
    cancelSub?.dispose();
  }
}

/**
 * Creates the Git Graph Libre `TimelineProvider` backed by F3-07's per-file
 * history, with cursor pagination, cancellation handling, and repo-scoped
 * change notifications.
 */
export function createGitTimelineProvider(
  deps: GitTimelineProviderDeps
): GitTimelineProviderHandle {
  const emitter = (deps.createEmitter ?? defaultCreateEmitter)();
  const resolveTarget =
    deps.resolveFileTarget ??
    ((fileFsPath: string, signal?: AbortSignal) =>
      resolveTimelineFileTarget(fileFsPath, {
        gitPath: deps.gitPath(),
        knownRepos: deps.getKnownRepos(),
        signal
      }));
  const state: ProviderState = {
    deps,
    checkDirectory: deps.isDirectoryPath ?? isDirectory,
    resolveTarget,
    translate: deps.translate ?? l10n.t,
    trackedUris: new Map(),
    disposed: false
  };

  const provider: TimelineProvider = {
    onDidChangeTimeline: emitter.event,
    provideTimeline: (uri, options, token) => loadTimelinePage(state, uri, options, token)
  };

  return {
    provider,
    notifyRepoChanged(repo: string): void {
      if (state.disposed) return;
      const matching = collectRepoUris(state.trackedUris, repo);
      if (matching.length === 0) return;
      emitter.fire(matching.length === 1 ? matching[0] : matching);
    },
    dispose(): void {
      if (state.disposed) return;
      state.disposed = true;
      state.trackedUris.clear();
      emitter.dispose();
    }
  };
}
