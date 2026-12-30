// SPDX-License-Identifier: AGPL-3.0-or-later

import type { DeepSearchArgs } from "@/backend/engine/index";
import { createSimpleGit } from "@/backend/gitClient";
import { type DeepSearchFilters, normalizeDeepSearchFilters } from "@/deepSearchTabTypes";

/** A search of all branches for `text`, hidden commits left out, first page. */
export function deepSearchInput(
  repo: string,
  text: string,
  overrides: Partial<Omit<DeepSearchArgs, "filters">> & {
    filters?: Partial<DeepSearchFilters>;
  } = {}
): DeepSearchArgs {
  return {
    repo,
    git: createSimpleGit(repo),
    query: { text, includeUnreachable: false, onlyUnreachable: false },
    offset: 0,
    pageSize: 50,
    dateType: "Commit Date",
    signal: new AbortController().signal,
    ...overrides,
    filters: normalizeDeepSearchFilters(overrides.filters ?? {})
  };
}
