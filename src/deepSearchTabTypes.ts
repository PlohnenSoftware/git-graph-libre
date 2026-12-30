// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * Types shared by the extension host and the Deep Search tab webview, and the
 * contract between the tab and whatever searches the history for it.
 *
 * The contract is {@link DeepSearchProvider}: the tab builds one
 * {@link DeepSearchRequest} per page and draws the {@link DeepSearchResult}
 * it gets back. Everything else in this file is the tab's own.
 */

import type { GitLogEntry, GitRef } from "./backend/types";
import { hasControlCharacter } from "./backend/utils/string";
import type {
  CommitMenuLabels,
  ReflogActionResultMessage,
  ReflogDisplay,
  ReflogRecoveryAction,
  ReflogRecoveryResult
} from "./reflogTabTypes";
import type { GraphRevealSetting } from "./types";

/** How many commits one page asks for. */
export const DEEP_SEARCH_PAGE_SIZE = 200;
/** The most commits one request may ask for, when a repeated search keeps the pages already shown. */
export const MAX_DEEP_SEARCH_PAGE_SIZE = 1000;

/**
 * What the user asks for in the tab's top bar.
 *
 * Hidden commits are those a normal graph does not show: unreachable ones (no
 * ref reaches them; a reflog is not a ref) and those only another ref holds,
 * one outside heads, tags and the remote-tracking refs of a configured remote.
 * The two switches always mean all of them, whatever their names say.
 */
export type DeepSearchQuery = {
  /**
   * The text to look for in commit messages, authors and hashes: literal, any
   * case. Empty matches every commit the two switches allow.
   */
  text: string;
  /** Also find hidden commits. */
  includeUnreachable: boolean;
  /** Find nothing but hidden commits. Implies `includeUnreachable`. */
  onlyUnreachable: boolean;
};

/**
 * The graph's filters when the search was opened. The branch, remote and tag
 * ones choose which refs are walked, so they say nothing about an unreachable
 * commit; the author one applies to every commit.
 */
export type DeepSearchFilters = {
  showRemoteBranches: boolean;
  hiddenRemotes: string[];
  showTags: boolean;
  /** Branch names or `--glob=` patterns; null is all branches. */
  branches: string[] | null;
  authors: string[] | null;
  tags: string[] | null;
};

/** One search as the graph hands it over: where, what, and with which filters. */
export type DeepSearchOpening = {
  repo: string;
  query: DeepSearchQuery;
  filters: DeepSearchFilters;
};

/** One page of a search. */
export type DeepSearchRequest = DeepSearchOpening & {
  /** How many of the search's commits to skip. */
  offset: number;
  pageSize: number;
};

export type DeepSearchCommit = GitLogEntry & {
  /** No ref reaches the commit. False for a stash, which has its own list. */
  unreachable: boolean;
  /**
   * Whether a reflog still holds an unreachable commit, directly or through a
   * later one, so that it survives until the entry expires. Null when that is
   * unknown, and for a reachable commit.
   */
  inReflog: boolean | null;
  /** The refs that point at the commit. */
  refs: GitRef[];
  /** Only other refs reach the commit, so a normal graph hides it. Never set with `unreachable`. */
  heldByOtherRefs?: boolean;
};

/** One page, newest first. A part that failed leaves the commits of the others in place. */
export type DeepSearchResult = {
  commits: DeepSearchCommit[];
  /** True when the next page has commits. */
  hasMore: boolean;
  /**
   * How many matching commits the search reads before it stops, when it
   * stopped there and older ones may be missing; null when it saw them all.
   */
  cappedAt: number | null;
  /** The search for unreachable commits ran out of time, so they are missing. */
  timedOut: boolean;
  /** Why the search, or a part of it, failed; null when nothing did. */
  error: string | null;
};

/**
 * Searches a repository's whole history for the tab. This is the one seam
 * between the two: the panel knows no other way to get a commit.
 */
export type DeepSearchProvider = {
  /**
   * Finds one page. Aborting `signal` cancels the search: the tab has stopped
   * waiting by then and drops the answer, so it may be anything.
   */
  search(request: DeepSearchRequest, signal: AbortSignal): Promise<DeepSearchResult>;
};

/** What the tab needs from the extension host: the search, and the commit menu's writes. */
export type DeepSearchSource = DeepSearchProvider & {
  runAction(repo: string, action: ReflogRecoveryAction): Promise<ReflogRecoveryResult>;
};

/** A page with nothing in it, before the first search and in place of a failed one. */
export function emptyDeepSearchResult(error: string | null = null): DeepSearchResult {
  return { commits: [], hasMore: false, cappedAt: null, timedOut: false, error };
}

/**
 * Whether the tab runs a query at all. Empty text would list the whole
 * history, which the graph already does, so it needs the unreachable filter.
 */
export function isDeepSearchable(query: DeepSearchQuery): boolean {
  return query.text !== "" || query.onlyUnreachable;
}

function asRecord(value: unknown): Record<string, unknown> {
  return typeof value === "object" && value !== null ? (value as Record<string, unknown>) : {};
}

/** A query the host may run, whatever arrived over the webview boundary. */
export function normalizeDeepSearchQuery(value: unknown): DeepSearchQuery {
  const { text, includeUnreachable, onlyUnreachable } = asRecord(value);
  const only = onlyUnreachable === true;
  return {
    text: typeof text === "string" && !hasControlCharacter(text) ? text.trim() : "",
    includeUnreachable: only || includeUnreachable === true,
    onlyUnreachable: only
  };
}

/** The usable names in a list, or none. */
function names(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  return value.filter(
    (name): name is string =>
      typeof name === "string" && name.trim() !== "" && !hasControlCharacter(name)
  );
}

/** Branches go to Git as bare arguments, so only the graph's own patterns may look like an option. */
function isSafeBranch(name: string): boolean {
  return !name.startsWith("-") || name.startsWith("--glob=");
}

/** A filter's selection: null, everything, when it names nothing usable. */
function selection(list: string[]): string[] | null {
  return list.length === 0 ? null : list;
}

/** Filters the host may apply, whatever arrived over the webview boundary. */
export function normalizeDeepSearchFilters(value: unknown): DeepSearchFilters {
  const raw = asRecord(value);
  return {
    showRemoteBranches: raw.showRemoteBranches !== false,
    hiddenRemotes: names(raw.hiddenRemotes),
    showTags: raw.showTags !== false,
    branches: selection(names(raw.branches).filter(isSafeBranch)),
    authors: selection(names(raw.authors)),
    tags: selection(names(raw.tags))
  };
}

/** The tab's localized text; those with a `{0}` keep it. */
export type DeepSearchLabels = CommitMenuLabels & {
  searchPlaceholder: string;
  search: string;
  cancel: string;
  includeHidden: string;
  onlyHidden: string;
  /** "Filters taken from the graph: {0}", and the graph's own names for them. */
  graphFilters: string;
  branches: string;
  authors: string;
  tags: string;
  searching: string;
  prompt: string;
  noResults: string;
  noHidden: string;
  canceled: string;
  timedOut: string;
  cappedAt: string;
  error: string;
  loadMore: string;
  hiddenNote: string;
  unreachable: string;
  otherRefs: string;
  /** The settings' names, for "Show in Graph" to say which one it turns on. */
  settingReflog: string;
  settingOtherRefs: string;
  settingAllHidden: string;
  onlyInReflog: string;
  columnCommit: string;
  columnDate: string;
  columnMessage: string;
  columnAuthor: string;
  columnState: string;
  /** "Show in Graph" on a commit the graph hides until a setting is on. */
  showInGraphConfirm: string;
  showInGraphNote: string;
  showInGraphSubmit: string;
};

/** The graph's display settings, and which hidden commits its repository shows. */
export type DeepSearchDisplay = Omit<ReflogDisplay, "includeReflog"> &
  Record<GraphRevealSetting, boolean>;

/**
 * Where the search stands: nothing asked for yet, the first page running, a
 * further page running, answered, or stopped by the user.
 */
export type DeepSearchStatus = "idle" | "searching" | "loadingMore" | "done" | "canceled";

/**
 * Extension host to webview: everything the tab shows. The host keeps the
 * commits of every page, so each message replaces the one before it and the
 * webview never puts pages together.
 */
export type DeepSearchStateMessage = {
  command: "deepSearchState";
  /** Counts the searches opened from the graph: a new one replaces what is typed in the tab. */
  openId: number;
  repo: string;
  query: DeepSearchQuery;
  filters: DeepSearchFilters;
  status: DeepSearchStatus;
  result: DeepSearchResult;
  /** The VS Code display language, for relative times. */
  locale: string;
  labels: DeepSearchLabels;
  display: DeepSearchDisplay;
};

/** Every message the extension host posts to the Deep Search tab. */
export type DeepSearchHostMessage = DeepSearchStateMessage | ReflogActionResultMessage;

/** Webview to extension host. */
export type DeepSearchWebviewMessage =
  | { command: "ready" }
  | { command: "search"; query: DeepSearchQuery }
  | { command: "cancel" }
  | { command: "loadMore" }
  | { command: "action"; action: ReflogRecoveryAction }
  | { command: "copyHash"; hash: string }
  | { command: "showInGraph"; hash: string; enable: GraphRevealSetting | null };
