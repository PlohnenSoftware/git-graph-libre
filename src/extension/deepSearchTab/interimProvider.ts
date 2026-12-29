// SPDX-License-Identifier: AGPL-3.0-or-later

import type { SimpleGit } from "simple-git";

import { createRepoReader } from "@/backend/engine/index";
import { type GitLostCommit, loadLostCommits } from "@/backend/queries/lostCommits";
import { loadReflogHeldCommits } from "@/backend/queries/reflogHeld";
import { normalizeMaxResults } from "@/backend/queries/searchCommits";
import { loadStashes } from "@/backend/queries/stashes";
import type { DateType } from "@/backend/types";
import type { GitCommandRecorder } from "@/backend/utils/gitRunner";
import type {
  DeepSearchCommit,
  DeepSearchOpening,
  DeepSearchProvider,
  DeepSearchResult
} from "@/deepSearchTabTypes";
import type { EngineBackend } from "@/types";

/**
 * The first {@link DeepSearchProvider}, put together from the two searches the
 * extension already had: the graph's full history search for the commits on
 * branches and tags, and the lost-commit scan for the unreachable ones. A
 * search of the whole history in one read replaces this file; until then:
 *
 * - The history search stops at 200 matches (`cappedAt` says so) and cannot be
 *   aborted; the scan can, and it stops after 30 seconds (`timedOut`).
 * - A commit held only by a detached `HEAD` or by a ref outside heads, tags and
 *   remotes is not found: neither search looks there.
 * - Stashes are left out, and `refs` is always empty.
 *
 * Both read everything they will return at once, so a further page is cut from
 * the answer to the first instead of scanning the repository again.
 */

export type InterimProviderDeps = {
  /** A Git instance rooted at the repository being searched. */
  createGit: (repo: string) => SimpleGit;
  gitPath: () => string;
  backend: () => EngineBackend;
  /** Whether Git confirmed it accepts the repository: the engine reads no other. */
  isVerified: (repo: string) => boolean;
  useMailmap: () => boolean;
  dateType: () => DateType;
  record?: GitCommandRecorder;
  /** Wall-clock limit of the scan for unreachable commits; tests set it small. */
  scanTimeoutMs?: number;
};

type Found = Omit<DeepSearchResult, "hasMore">;

const NOTHING: Found = { commits: [], cappedAt: null, timedOut: false, error: null };

const HASH_LIKE = /^[0-9a-f]{4,64}$/i;

/** The same match as the history search: message, "Name <email>" or hash, literal, any case. */
function matchesText(commit: GitLostCommit, text: string): boolean {
  const needle = text.toLowerCase();
  if (HASH_LIKE.test(text) && commit.hash.toLowerCase().startsWith(needle)) return true;
  return [`${commit.message}\n${commit.body}`, `${commit.author} <${commit.email}>`].some((field) =>
    field.toLowerCase().includes(needle)
  );
}

/** The author filter names authors as the graph's dropdown lists them. */
function matchesAuthors(commit: GitLostCommit, authors: string[] | null): boolean {
  if (authors === null) return true;
  const identity = `${commit.author} <${commit.email}>`;
  return authors.some((author) => identity.includes(author));
}

/** Two newest-first lists as one, each keeping its own order. */
function mergeByDate(left: DeepSearchCommit[], right: DeepSearchCommit[]): DeepSearchCommit[] {
  const merged: DeepSearchCommit[] = [];
  let l = 0;
  let r = 0;
  while (l < left.length && r < right.length) {
    merged.push(right[r].date > left[l].date ? right[r++] : left[l++]);
  }
  return [...merged, ...left.slice(l), ...right.slice(r)];
}

export function createInterimDeepSearchProvider(deps: InterimProviderDeps): DeepSearchProvider {
  /** The newest answer, for the pages after its first. */
  let answered: { key: string; found: Found } | null = null;

  async function findReachable({ repo, query, filters }: DeepSearchOpening): Promise<Found> {
    if (query.onlyUnreachable || query.text === "") return NOTHING;
    const maxResults = normalizeMaxResults(Number.MAX_SAFE_INTEGER);
    const { results, error } = await createRepoReader({
      preference: deps.backend(),
      gitPath: deps.gitPath(),
      useMailmap: deps.useMailmap(),
      unverified: !deps.isVerified(repo)
    }).searchCommits({
      repoPath: repo,
      git: deps.createGit(repo),
      query: query.text,
      maxResults,
      ...filters,
      dateType: deps.dateType(),
      recordGitCommand: deps.record
    });
    return {
      commits: results.map(({ loadCount: _loadCount, ...commit }) => ({
        ...commit,
        unreachable: false,
        inReflog: null,
        refs: []
      })),
      cappedAt: results.length >= maxResults ? maxResults : null,
      timedOut: false,
      error: error?.message ?? null
    };
  }

  async function findUnreachable(
    { repo, query, filters }: DeepSearchOpening,
    signal: AbortSignal
  ): Promise<Found> {
    if (!query.includeUnreachable && !query.onlyUnreachable) return NOTHING;
    const git = deps.createGit(repo);
    const [scan, stashes, reflogHeld] = await Promise.all([
      loadLostCommits({
        repo,
        gitPath: deps.gitPath(),
        dateType: deps.dateType(),
        useMailmap: deps.useMailmap(),
        record: deps.record,
        signal,
        timeoutMs: deps.scanTimeoutMs
      }),
      loadStashes(git, { repo, record: deps.record }, "deepSearch.stashes"),
      loadReflogHeldCommits(git, repo, deps.record)
    ]);
    // Git keeps every stash but the newest in a reflog alone, so the scan
    // reports them although they are not lost.
    const stashed = new Set(stashes.behind);
    return {
      commits: scan.commits
        .filter(
          (commit) =>
            !stashed.has(commit.hash) &&
            matchesAuthors(commit, filters.authors) &&
            matchesText(commit, query.text)
        )
        .map(({ body: _body, ...commit }) => ({
          ...commit,
          unreachable: true,
          inReflog: reflogHeld?.has(commit.hash) ?? null,
          refs: []
        })),
      cappedAt: null,
      timedOut: scan.timedOut,
      error: scan.timedOut ? null : (scan.error?.message ?? null)
    };
  }

  async function findAll(asked: DeepSearchOpening, signal: AbortSignal): Promise<Found> {
    const [reachable, unreachable] = await Promise.all([
      findReachable(asked),
      findUnreachable(asked, signal)
    ]);
    return {
      commits: mergeByDate(reachable.commits, unreachable.commits),
      cappedAt: reachable.cappedAt,
      timedOut: unreachable.timedOut,
      error: reachable.error ?? unreachable.error
    };
  }

  return {
    async search({ offset, pageSize, ...asked }, signal) {
      const key = JSON.stringify(asked);
      const known = offset > 0 && answered?.key === key ? answered.found : null;
      const found = known ?? (await findAll(asked, signal));
      // A canceled scan found nothing, which must not pass for the answer.
      if (!signal.aborted) answered = { key, found };
      const end = offset + pageSize;
      return {
        ...found,
        commits: found.commits.slice(offset, end),
        hasMore: found.commits.length > end
      };
    }
  };
}
