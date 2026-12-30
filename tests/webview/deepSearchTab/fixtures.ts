// SPDX-License-Identifier: AGPL-3.0-or-later

import { LABELS as REFLOG_LABELS } from "@tests/webview/reflogTab/fixtures";
import {
  type DeepSearchCommit,
  type DeepSearchLabels,
  type DeepSearchQuery,
  type DeepSearchResult,
  type DeepSearchStateMessage,
  emptyDeepSearchResult,
  normalizeDeepSearchFilters
} from "@/deepSearchTabTypes";

/** Shared Deep Search fixtures for the tab's test files. */
export const LABELS: DeepSearchLabels = {
  ...REFLOG_LABELS,
  searchPlaceholder: "Search messages, authors and hashes…",
  search: "Search",
  cancel: "Cancel",
  includeHidden: "Include hidden commits",
  onlyHidden: "Only hidden",
  graphFilters: "Filters taken from the graph: {0}",
  branches: "Branches",
  authors: "Authors",
  tags: "Tags",
  searching: "Searching history",
  prompt: 'Enter a text. To list every hidden commit, select "{0}".',
  noResults: "No commits found for {0}.",
  noHidden: "No hidden commits found.",
  canceled: "Search canceled.",
  timedOut: "The scan took too long.",
  cappedAt: "The search stopped after {0} matches.",
  error: "Unable to search the history: {0}",
  loadMore: "Load More Commits",
  hiddenNote: "A normal graph does not show the highlighted commits.",
  unreachable: "Unreachable",
  otherRefs: "Other refs",
  settingReflog: "Show reflog commits",
  settingOtherRefs: "Show commits held only by other refs",
  settingAllHidden: "Show all hidden commits",
  onlyInReflog: "Only in the reflog",
  columnCommit: "Commit",
  columnDate: "Date",
  columnMessage: "Message",
  columnAuthor: "Author",
  columnState: "State",
  showInGraphConfirm: "Commit {0} is hidden, so it is not shown in the graph.",
  showInGraphNote: 'Turn on "{0}".',
  showInGraphSubmit: "Turn On and Show"
};

export function query(overrides: Partial<DeepSearchQuery> = {}): DeepSearchQuery {
  return { text: "fix", includeUnreachable: true, onlyUnreachable: false, ...overrides };
}

export function commit(overrides: Partial<DeepSearchCommit> = {}): DeepSearchCommit {
  return {
    hash: "a".repeat(40),
    parentHashes: [],
    author: "Tess",
    email: "tess@example.com",
    date: 1_700_000_000,
    message: "fix typo",
    unreachable: false,
    inReflog: null,
    refs: [],
    ...overrides
  };
}

export function lostCommit(overrides: Partial<DeepSearchCommit> = {}): DeepSearchCommit {
  return commit({
    hash: "b".repeat(40),
    message: "fix, abandoned",
    unreachable: true,
    inReflog: false,
    ...overrides
  });
}

export function result(overrides: Partial<DeepSearchResult> = {}): DeepSearchResult {
  return { ...emptyDeepSearchResult(), commits: [commit()], ...overrides };
}

export function stateMessage(
  overrides: Partial<DeepSearchStateMessage> = {}
): DeepSearchStateMessage {
  return {
    command: "deepSearchState",
    openId: 1,
    repo: "/repos/one",
    query: query(),
    filters: normalizeDeepSearchFilters({}),
    status: "done",
    result: result(),
    locale: "en",
    labels: LABELS,
    display: {
      shortHashLength: 8,
      dateFormat: "Date & Time",
      datePattern: "DD MM YYYY",
      needMonthName: true,
      months: ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"],
      includeReflog: false,
      includeOtherRefs: false,
      includeUnreachableCommits: false
    },
    ...overrides
  };
}
