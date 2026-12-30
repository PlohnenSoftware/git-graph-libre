// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * The Deep Search tab's search through the engine: the options it takes and the
 * page it answers with (`engine/native/core/src/deep_search.rs`). `git log`
 * patterns for branches (`--glob=`) are the one thing it leaves to the CLI.
 */

import {
  type DeepSearchInput,
  deepSearchRefs,
  searchesHiddenCommits
} from "@/backend/queries/deepSearch";
import { uniqueNonEmpty } from "@/backend/utils/logFilters";
import { normalizeHiddenRemotes } from "@/backend/utils/remoteRefs";
import {
  type DeepSearchCommit,
  type DeepSearchResult,
  emptyDeepSearchResult
} from "@/deepSearchTabTypes";
import { type EngineCommit, engineCommitRefs, isEngineCommit } from "./commits";

/** Whether the engine may serve this search. A false is a decline, not a bug. */
export function shouldServeDeepSearchFromEngine(input: DeepSearchInput): boolean {
  return !deepSearchRefs(input)?.some((ref) => ref.startsWith("--glob="));
}

/** The engine's `DeepSearchOptions` as JSON. */
export function buildDeepSearchOptions(input: DeepSearchInput): string {
  const { query, filters, offset, pageSize } = input;
  return JSON.stringify({
    query: query.text,
    includeHidden: searchesHiddenCommits(input),
    onlyHidden: query.onlyUnreachable,
    offset,
    pageSize,
    branches: deepSearchRefs(input),
    authors: uniqueNonEmpty(filters.authors),
    showTags: filters.showTags,
    showRemoteBranches: filters.showRemoteBranches,
    hideRemotes: normalizeHiddenRemotes(filters.hiddenRemotes),
    useAuthorDate: input.dateType === "Author Date",
    useMailmap: input.useMailmap === true
  });
}

/** What the engine says of a hidden commit, in the tab's own fields. */
const KINDS: Record<
  string,
  Pick<DeepSearchCommit, "unreachable" | "inReflog" | "heldByOtherRefs">
> = {
  otherRef: { unreachable: false, inReflog: null, heldByOtherRefs: true },
  reflog: { unreachable: true, inReflog: true },
  unreachable: { unreachable: true, inReflog: false }
};

type EngineDeepSearchCommit = EngineCommit & { hidden?: string };

function isEngineDeepSearchCommit(value: unknown): value is EngineDeepSearchCommit {
  if (!isEngineCommit(value)) return false;
  const { hidden } = value as { hidden?: unknown };
  return hidden === undefined || (typeof hidden === "string" && Object.hasOwn(KINDS, hidden));
}

/** The page, or null when it is not the shape this version expects. */
export function parseEngineDeepSearchPage(payload: string): DeepSearchResult | null {
  let decoded: unknown;
  try {
    decoded = JSON.parse(payload);
  } catch {
    return null;
  }
  if (typeof decoded !== "object" || decoded === null) return null;
  const { commits, hasMore } = decoded as Record<string, unknown>;
  if (!Array.isArray(commits) || !commits.every(isEngineDeepSearchCommit)) return null;
  if (typeof hasMore !== "boolean") return null;
  return {
    ...emptyDeepSearchResult(),
    commits: commits.map((commit) => ({
      hash: commit.hash,
      parentHashes: commit.parents,
      author: commit.author,
      email: commit.email,
      date: commit.date,
      message: commit.message,
      ...(commit.hidden === undefined
        ? { unreachable: false, inReflog: null }
        : KINDS[commit.hidden]),
      refs: engineCommitRefs(commit)
    })),
    hasMore
  };
}
