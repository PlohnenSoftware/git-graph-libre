// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * The Deep Search tab's search through the Git CLI, for what the engine does
 * not serve. Both answer alike (`engine/native/core/src/deep_search.rs`): two
 * lists of matching commits, merged by commit date.
 *
 * - The history the graph's filters show, in the order of `git log`. It is read
 *   as Git writes it, and Git is ended once the page is full.
 * - What `git log` does not lead to: the stashes, and on request the hidden
 *   commits, which only a reflog, another ref or nothing at all still holds.
 *
 * Git answers a hidden commit's kind in several reads. The expensive one, which
 * lists the whole object database, is kept while nothing changes.
 */

import type { SimpleGit } from "simple-git";

import {
  detachedHeadsElsewhere,
  parseRefLines,
  REF_LINE_FORMAT
} from "@/backend/queries/loadCommits";
import { loadStashes } from "@/backend/queries/stashes";
import {
  discoverUnreachableCommitHashes,
  type FsckRunner
} from "@/backend/queries/unreachableCommits";
import { loadWorktrees, type WorktreeListResult } from "@/backend/queries/worktrees";
import type { DateType, GitLogEntry, GitRef, GitStash } from "@/backend/types";
import { type GitCommandRecorder, runGitRaw } from "@/backend/utils/gitRunner";
import { runGitStream, streamGit } from "@/backend/utils/gitStream";
import { hiddenBranchMatcher } from "@/backend/utils/hiddenBranches";
import { authorFormatFields, selectedLogRefs, uniqueNonEmpty } from "@/backend/utils/logFilters";
import { toGitQueryError } from "@/backend/utils/queryError";
import { loadRemoteNames, remoteTipArgs } from "@/backend/utils/remoteRefs";
import {
  type DeepSearchCommit,
  type DeepSearchRequest,
  type DeepSearchResult,
  emptyDeepSearchResult
} from "@/deepSearchTabTypes";

export type DeepSearchInput = DeepSearchRequest & {
  /** Which of a commit's two dates to show. The order does not depend on it. */
  dateType: DateType;
  useMailmap?: boolean;
  /** Ends the search and the Git processes it runs. */
  signal: AbortSignal;
  record?: GitCommandRecorder;
};

/** What every read of one search needs. */
type Search = DeepSearchInput & { git: SimpleGit; gitPath: string };

/** Which branches and tags to search; null is all the graph shows. */
export function deepSearchRefs({ filters }: DeepSearchRequest): string[] | null {
  return selectedLogRefs({ branches: filters.branches, tags: filters.tags });
}

export function searchesHiddenCommits({ query }: DeepSearchRequest): boolean {
  return query.includeUnreachable || query.onlyUnreachable;
}

/** A matching commit with the date both lists are ordered by. */
type Found = { commit: GitLogEntry; committed: number };

const RECORD_FIELDS = 8;

/** Whole messages, as the text may be anywhere in one. */
function recordFormat(useMailmap: boolean | undefined): string {
  const fields = ["%H", "%P", ...authorFormatFields(useMailmap), "%ct", "%at", "%s", "%B"];
  return `--format=${fields.join("%x00")}`;
}

/** Git prints no date for a line it cannot read, and orders such a commit by 0. */
function seconds(printed: string): number {
  return Number.parseInt(printed, 10) || 0;
}

/** Turns the output of a `git log` with {@link recordFormat} into the commits that match. */
function matchReader(
  { query, filters, dateType }: DeepSearchInput,
  onMatch: (found: Found) => boolean
): (text: string) => boolean {
  const needle = query.text.trim().toLowerCase();
  const isHash = /^[0-9a-f]{4,64}$/.test(needle);
  const authors = uniqueNonEmpty(filters.authors)?.map((name) => `${name.toLowerCase()} <`);
  const read = (record: string[]): boolean => {
    const [hash, parents, author, email, committed, authored, message, body] = record;
    const identity = `${author} <${email}>`.toLowerCase();
    if (authors !== undefined && !authors.some((name) => identity.includes(name))) return true;
    const matches =
      (isHash && hash.startsWith(needle)) ||
      body.toLowerCase().includes(needle) ||
      identity.includes(needle);
    if (!matches) return true;
    return onMatch({
      commit: {
        hash,
        parentHashes: parents === "" ? [] : parents.split(" "),
        author,
        email,
        date: seconds(dateType === "Author Date" ? authored : committed),
        message
      },
      committed: seconds(committed)
    });
  };
  let unfinished = "";
  let fields: string[] = [];
  return (text) => {
    const parts = (unfinished + text).split("\0");
    unfinished = parts.pop() ?? "";
    for (const part of parts) {
      fields.push(part);
      if (fields.length < RECORD_FIELDS) continue;
      if (!read(fields)) return false;
      fields = [];
    }
    return true;
  };
}

function lines(values: Iterable<string>): string {
  return [...values].map((value) => `${value}\n`).join("");
}

/** The first `limit` matches of the history. */
async function searchHistory(
  search: Search,
  tips: { args: string[]; hashes: string[] },
  limit: number,
  found: Found[]
): Promise<void> {
  const chosen = deepSearchRefs(search);
  await runGitStream({
    label: "deepSearch.log",
    args: [
      "log",
      "-z",
      "--encoding=UTF-8",
      "--no-show-signature",
      recordFormat(search.useMailmap),
      // Git lists commits of one second in the order it is given them, stdin last.
      "--ignore-missing",
      ...(chosen === null ? ["HEAD", "--branches", ...tips.args, "--stdin"] : [...chosen, "--"])
    ],
    input: chosen === null ? lines(tips.hashes) : undefined,
    binary: search.gitPath,
    repo: search.repo,
    record: search.record,
    signal: search.signal,
    onText: matchReader(search, (match) => found.push(match) < limit)
  });
}

/** The matches among `hashes`, newest first. */
async function searchAmong(search: Search, hashes: Iterable<string>): Promise<Found[]> {
  const input = lines(hashes);
  // Without a commit on stdin, `git log` would start from HEAD.
  if (input === "") return [];
  const found: Found[] = [];
  await runGitStream({
    label: "deepSearch.details",
    args: [
      "log",
      "-z",
      "--encoding=UTF-8",
      "--no-show-signature",
      recordFormat(search.useMailmap),
      "--no-walk=unsorted",
      "--ignore-missing",
      "--stdin"
    ],
    input,
    binary: search.gitPath,
    repo: search.repo,
    record: search.record,
    signal: search.signal,
    onText: matchReader(search, (match) => found.push(match) > 0)
  });
  return found.sort(
    (a, b) => b.committed - a.committed || (a.commit.hash < b.commit.hash ? -1 : 1)
  );
}

/** What `git rev-list` prints. History is followed as it is written, as `git fsck` does. */
async function revList(
  search: Search,
  label: string,
  args: string[],
  input?: string
): Promise<Set<string>> {
  let output = "";
  await runGitStream({
    label,
    args: ["--no-replace-objects", "rev-list", "--ignore-missing", ...args],
    input,
    binary: search.gitPath,
    repo: search.repo,
    record: search.record,
    signal: search.signal,
    onText: (text) => {
      output += text;
      return true;
    }
  });
  return new Set(output.split("\n").filter((line) => line !== ""));
}

/** The last list of unreachable commits, and everything it depends on. */
let lastScan: { state: string; hashes: string[] } | null = null;

/**
 * Every commit no ref and no worktree's `HEAD` reaches. `state` names those
 * two; null when they are not known, which rules out the last list.
 */
async function scanUnreachable(search: Search, state: string[] | null): Promise<string[]> {
  const { git, repo, record, signal } = search;
  const objects = await runGitRaw(git, {
    label: "deepSearch.objects",
    args: ["count-objects", "-v"],
    repo,
    record
  });
  const key = state === null ? null : JSON.stringify([repo, ...state, objects]);
  if (key !== null && lastScan?.state === key) return lastScan.hashes;

  const runner: FsckRunner = async ({ binary, args, cwd }) => {
    let stdout = "";
    const end = await streamGit({
      binary,
      args,
      cwd,
      // The names of the kinds of objects are translated.
      env: { LC_ALL: "C" },
      signal,
      onText: (text) => {
        stdout += text;
        return true;
      }
    });
    return { ...end, stdout };
  };
  const { hashes, error } = await discoverUnreachableCommitHashes({
    repo,
    gitPath: search.gitPath,
    record,
    label: "deepSearch.fsck",
    runner
  });
  if (error !== null) throw new Error(error.message);
  if (key !== null) lastScan = { state: key, hashes };
  return hashes;
}

type Kind = Pick<DeepSearchCommit, "unreachable" | "inReflog" | "heldByOtherRefs">;

const SHOWN: Kind = { unreachable: false, inReflog: null };

/** The commits only another ref reaches, from `others`, the commits such refs name. */
function heldByOtherRefs(
  search: Search,
  others: string[],
  shown: { args: string[]; hashes: string[] }
): Promise<Set<string>> {
  if (others.length === 0) return Promise.resolve(new Set());
  return revList(
    search,
    "deepSearch.otherRefs",
    ["--stdin", "--not", "HEAD", "--branches", "--tags", ...shown.args],
    lines([...new Set(others), ...shown.hashes.map((hash) => `^${hash}`)])
  );
}

/** Git keeps all stashes but the newest in a reflog alone, so a scan calls them unreachable. */
function heldByStashes(search: Search, stashes: GitStash[]): Promise<Set<string>> {
  if (stashes.length === 0) return Promise.resolve(new Set());
  return revList(
    search,
    "deepSearch.stashed",
    ["--stdin", "--not", "--all"],
    lines(stashes.map((stash) => stash.hash))
  );
}

/** Every hidden commit with its kind. `inReflog` is null when Git cannot say. */
async function findHidden(
  search: Search,
  repoState: { refLines: string; others: string[]; stashes: GitStash[] },
  worktrees: WorktreeListResult,
  remotes: string[]
): Promise<Map<string, Kind>> {
  const { refLines, others, stashes } = repoState;
  const shown = {
    args: remoteTipArgs(remotes),
    hashes: [...stashes.map((stash) => stash.hash), ...detachedHeadsElsewhere(worktrees.value)]
  };
  const heads = worktrees.value.map((worktree) => worktree.head ?? "").join(" ");
  const [unreachable, held, stashed, logged] = await Promise.all([
    scanUnreachable(search, worktrees.error === null ? [refLines, heads] : null),
    heldByOtherRefs(search, others, shown),
    heldByStashes(search, stashes),
    revList(search, "deepSearch.reflog", ["--reflog", "--not", "--all"]).catch(() => null)
  ]);
  const hidden = new Map<string, Kind>();
  for (const hash of held) hidden.set(hash, { ...SHOWN, heldByOtherRefs: true });
  for (const hash of unreachable) {
    if (stashed.has(hash)) continue;
    hidden.set(hash, { unreachable: true, inReflog: logged?.has(hash) ?? null });
  }
  return hidden;
}

/** Both lists as one, each commit once. On equal dates the history goes first. */
function merge(history: Found[], extras: Found[]): GitLogEntry[] {
  const merged = new Map<string, GitLogEntry>();
  const add = ({ commit }: Found) => {
    if (!merged.has(commit.hash)) merged.set(commit.hash, commit);
  };
  let next = 0;
  for (const found of history) {
    while (next < extras.length && extras[next].committed > found.committed) add(extras[next++]);
    add(found);
  }
  for (const found of extras.slice(next)) add(found);
  return [...merged.values()];
}

/**
 * One page of a search. Never rejects: a part that fails leaves the commits of
 * the others in place, with its message as the error.
 */
export async function deepSearch(
  git: SimpleGit,
  gitPath: string,
  input: DeepSearchInput
): Promise<DeepSearchResult> {
  const { repo, record, filters, offset, pageSize, signal } = input;
  const search: Search = { ...input, git, gitPath };
  const errors: string[] = [];
  /** A part's answer, or `instead` when it fails. */
  const attempt = async <T>(part: Promise<T>, instead: T): Promise<T> => {
    try {
      return await part;
    } catch (error: unknown) {
      errors.push(toGitQueryError(error, "Unable to search commits").message);
      return instead;
    }
  };

  if (signal.aborted) return emptyDeepSearchResult();
  const [remotes, refLines, stashResult, worktrees] = await Promise.all([
    attempt(loadRemoteNames(git, { label: "deepSearch.remotes", repo, record }), []),
    attempt(
      runGitRaw(git, {
        label: "deepSearch.refs",
        args: ["for-each-ref", `--format=${REF_LINE_FORMAT}`],
        repo,
        record
      }),
      ""
    ),
    loadStashes(git, { repo, record }, "deepSearch.stashes"),
    loadWorktrees(git, repo, record)
  ]);
  const stashes = stashResult.value;
  if (stashResult.error !== null) errors.push(stashResult.error.message);
  const refs = parseRefLines(
    refLines,
    remotes,
    filters.hiddenRemotes,
    // Hiding a branch is a choice about the graph's display, not about its history.
    hiddenBranchMatcher(undefined),
    {
      tags: filters.showTags,
      remotes: filters.showRemoteBranches,
      others: searchesHiddenCommits(input)
    }
  );
  const others = refs.filter((ref) => ref.type === "other").map((ref) => ref.hash);

  const end = offset + pageSize;
  const history: Found[] = [];
  const [hidden] = await Promise.all([
    searchesHiddenCommits(input)
      ? attempt(findHidden(search, { refLines, others, stashes }, worktrees, remotes), new Map())
      : new Map<string, Kind>(),
    input.query.onlyUnreachable
      ? undefined
      : attempt(
          searchHistory(
            search,
            {
              args: [
                ...(filters.showTags ? ["--tags"] : []),
                ...(filters.showRemoteBranches ? remoteTipArgs(remotes, filters.hiddenRemotes) : [])
              ],
              // What a stash was taken from may be on no branch any more.
              hashes: [
                ...detachedHeadsElsewhere(worktrees.value),
                ...stashes.flatMap((stash) => stash.sourceHash ?? [])
              ]
            },
            end + 1,
            history
          ),
          undefined
        )
  ]);
  // Chosen branches are searched alone, and no branch holds a stash.
  const searchesStashes = !input.query.onlyUnreachable && deepSearchRefs(input) === null;
  const extras = await attempt(
    searchAmong(search, [
      ...hidden.keys(),
      ...(searchesStashes ? stashes.map((stash) => stash.hash) : [])
    ]),
    []
  );
  if (signal.aborted) return emptyDeepSearchResult();

  const labels = new Map<string, GitRef[]>();
  for (const ref of refs) labels.set(ref.hash, [...(labels.get(ref.hash) ?? []), ref]);
  const merged = merge(history, extras);
  return {
    ...emptyDeepSearchResult(errors[0] ?? null),
    commits: merged.slice(offset, end).map((commit) => ({
      ...commit,
      ...(hidden.get(commit.hash) ?? SHOWN),
      refs: labels.get(commit.hash) ?? []
    })),
    hasMore: merged.length > end
  };
}
