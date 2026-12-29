// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * `loadCommits` through the engine (Phase 16, slice 16.5).
 *
 * Subslice 16.5a: routing and options. The wrapper routes to the engine only
 * when none of the declines applies — decided *before* the call, never by
 * catching a failure — and builds the engine `LogOptions` JSON from the same
 * route input the CLI implementation consumes. Nothing here reimplements a
 * CLI parse: ref selection, author normalization and hidden-remote
 * normalization reuse the CLI's own helpers, so both backends read the same
 * request by construction.
 *
 * The declines (each pinned by a test in `tests/backend/engine/commits.test.ts`):
 *
 * - reflog tips or unreachable-commit discovery on a show-all load: the CLI
 *   adds `--reflog` / runs `git fsck --unreachable`, and the engine has no
 *   equivalent for either. With explicit refs the CLI ignores both flags
 *   (early return before `--reflog`, no `fsck`), so those loads stay on the
 *   engine;
 * - a `--glob=` branch pattern: the engine's tip resolution silently skips
 *   revisions it cannot resolve instead of expanding the glob.
 *
 * `topo` was a decline until the engine started from the newest tip and broke
 * ties the way git does (traversal by committer date, first found first, then
 * a topological sort that takes the most recently readied commit): it now
 * matches `git log --topo-order` byte for byte on merges, criss-cross merges,
 * equal dates, skewed clocks, several tips, branch and author filters.
 *
 * `Author Date` was a decline until engine `1.0.25`, whose `load_commits`
 * takes `useAuthorDate` and answers with the date the CLI formats as `%at`.
 * The visible signature column was one too, until the graph load stopped
 * verifying signatures on either backend: the webview now reads them through
 * the CLI-only `commitSignatures` query after the page has rendered.
 */

import type { CommitOrdering, DateType, GitCommitNode, GitRef } from "@/backend/types";
import { normalizeHiddenBranches } from "@/backend/utils/hiddenBranches";
import { selectedLogRefs, uniqueNonEmpty } from "@/backend/utils/logFilters";
import { normalizeHiddenRemotes } from "@/backend/utils/remoteRefs";
import type { GraphLoadDecline } from "@/types";

/** The route fields the engine decision, options and (16.5b) mapping need. */
export type EngineLoadCommitsInput = {
  branchName: string;
  branches?: string[] | null;
  authors?: string[] | null;
  useMailmap?: boolean;
  tags?: string[] | null;
  maxCommits: number;
  showRemoteBranches: boolean;
  hiddenRemotes?: string[];
  /** Branch names/globs the graph hides (`repository.hideBranches`); the checked-out one stays. */
  hiddenBranches?: string[];
  showTags?: boolean;
  includeReflog?: boolean;
  includeUnreachableCommits?: boolean;
  onlyFollowFirstParent?: boolean;
  commitOrdering?: CommitOrdering;
  /**
   * Threaded to the engine as `showStashes` and kept by the 16.5b mapper:
   * the engine reads no stashes at all when it is off (neither rows nor walk
   * tips), and the mapper strips any stash row regardless, so the two agree
   * with the CLI either way.
   */
  showStashes?: boolean;
  dateType: DateType;
  showUncommittedChanges: boolean;
};

/**
 * The `git log` tip list both backends read: null is the show-all load, an
 * array is the filtered one. Single source of truth — the CLI builds its log
 * args from exactly this, so the decline below sees the same show-all test.
 */
export function engineLoadCommitsRefs(input: EngineLoadCommitsInput): string[] | null {
  return selectedLogRefs({
    branches: input.branches,
    legacyBranchName: input.branchName,
    tags: input.tags
  });
}

/**
 * Why the engine may not serve this load, or null when it may. Every reason
 * is a *decline*, not a bug: the caller routes those loads straight to the
 * CLI, unchanged, and the status indicator names the reason.
 */
export function loadCommitsDecline(input: EngineLoadCommitsInput): GraphLoadDecline | null {
  const refs = engineLoadCommitsRefs(input);
  // `--glob=` is not understood by the engine's tip resolution.
  if (refs?.some((ref) => ref.startsWith("--glob="))) return "globPattern";
  return null;
}

/** One tag label as the engine encodes it. `annotated` marks the peeled record. */
export type EngineCommitTag = {
  name: string;
  /**
   * The full ref name: `refs/tags/<tag>`, or `refs/remotes/<remote>/…/tags/<tag>` for a
   * mirrored remote tag. Only `for-each-ref`'s order needs it; it never reaches `GitRef`.
   */
  refName: string;
  annotated: boolean;
  /** Whether the tag object carries a signature. Lightweight tags are never signed. */
  signed: boolean;
};

/** One remote label as the engine encodes it. `remote` names the owning remote, if known. */
export type EngineCommitRemote = {
  name: string;
  remote: string | null;
};

/** The stash attached to a wire commit: a row of its own above its base, or an in-place mark. */
export type EngineCommitStash = {
  selector: string;
  baseHash: string;
  untrackedFilesHash: string | null;
};

/** One commit as the engine encodes it. Ref order is the engine's scan order (see 16.5d). */
export type EngineCommit = {
  hash: string;
  parents: string[];
  author: string;
  email: string;
  date: number;
  message: string;
  heads: string[];
  tags: EngineCommitTag[];
  remotes: EngineCommitRemote[];
  stash: EngineCommitStash | null;
  /** Refs outside heads, tags and remotes pointing here, without `refs/`; absent when none. */
  others?: string[];
};

/**
 * `load_commits` decoded. `tags` and `branches` ride along for callers that
 * need them; this read consumes neither (branch display stays on
 * `loadBranches`, on the CLI), so they are carried, not mapped.
 */
export type EngineCommitData = {
  commits: EngineCommit[];
  head: string | null;
  tags: string[];
  branches?: string[] | null;
  moreCommitsAvailable: boolean;
  error: string | null;
  /**
   * Why the page was read without Git's commit-graph file although there is one, in a
   * topological load. For the log: the rows are right either way.
   */
  commitGraphRefused?: CommitGraphRefusal;
};

const COMMIT_GRAPH_REFUSALS = ["unreadable", "failedCheck", "contradicted", "walkFailed"] as const;
type CommitGraphRefusal = (typeof COMMIT_GRAPH_REFUSALS)[number];

function isStringList(value: unknown): value is string[] {
  return Array.isArray(value) && value.every((item): item is string => typeof item === "string");
}

function isEngineCommitTag(value: unknown): value is EngineCommitTag {
  return (
    typeof value === "object" &&
    value !== null &&
    typeof (value as { name?: unknown }).name === "string" &&
    typeof (value as { refName?: unknown }).refName === "string" &&
    typeof (value as { annotated?: unknown }).annotated === "boolean" &&
    typeof (value as { signed?: unknown }).signed === "boolean"
  );
}

function isEngineCommitRemote(value: unknown): value is EngineCommitRemote {
  if (typeof value !== "object" || value === null) return false;
  const { name, remote } = value as { name?: unknown; remote?: unknown };
  return typeof name === "string" && (typeof remote === "string" || remote === null);
}

function isEngineCommitStash(value: unknown): value is EngineCommitStash {
  if (typeof value !== "object" || value === null) return false;
  const { selector, baseHash, untrackedFilesHash } = value as {
    selector?: unknown;
    baseHash?: unknown;
    untrackedFilesHash?: unknown;
  };
  return (
    typeof selector === "string" &&
    typeof baseHash === "string" &&
    (typeof untrackedFilesHash === "string" || untrackedFilesHash === null)
  );
}

function isEngineCommit(value: unknown): value is EngineCommit {
  if (typeof value !== "object" || value === null) return false;
  const commit = value as Record<string, unknown>;
  return (
    typeof commit.hash === "string" &&
    isStringList(commit.parents) &&
    typeof commit.author === "string" &&
    typeof commit.email === "string" &&
    typeof commit.date === "number" &&
    typeof commit.message === "string" &&
    isStringList(commit.heads) &&
    Array.isArray(commit.tags) &&
    (commit.tags as unknown[]).every(isEngineCommitTag) &&
    Array.isArray(commit.remotes) &&
    (commit.remotes as unknown[]).every(isEngineCommitRemote) &&
    (commit.stash === null || isEngineCommitStash(commit.stash)) &&
    (commit.others === undefined || isStringList(commit.others))
  );
}

/**
 * Decode and validate an engine payload. Anything malformed is null — never
 * a partial page the caller would have to second-guess.
 */
export function parseEngineCommitData(text: string): EngineCommitData | null {
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    return null;
  }
  if (typeof parsed !== "object" || parsed === null) return null;
  const { commits, head, tags, branches, moreCommitsAvailable, error, commitGraphRefused } =
    parsed as Record<string, unknown>;
  if (!Array.isArray(commits) || !(commits as unknown[]).every(isEngineCommit)) return null;
  if (head !== null && typeof head !== "string") return null;
  if (!isStringList(tags)) return null;
  if (branches !== undefined && branches !== null && !isStringList(branches as unknown)) {
    return null;
  }
  if (typeof moreCommitsAvailable !== "boolean") return null;
  if (error !== null && typeof error !== "string") return null;
  return {
    commits: commits as EngineCommit[],
    head,
    tags,
    branches: (branches ?? null) as string[] | null,
    moreCommitsAvailable,
    error,
    // Only a name this side knows reaches the log, and an odd one is no reason to refuse the page.
    commitGraphRefused: COMMIT_GRAPH_REFUSALS.find((refusal) => refusal === commitGraphRefused)
  };
}

/**
 * The `stash@{n}` selector as the CLI contract carries it. The engine names
 * the whole ref (`refs/stash@{0}`); selectors are never cached across
 * refreshes because they renumber on drop/pop, so the short form is resolved
 * fresh per load like the CLI's own rows.
 */
export function shortStashRef(selector: string): string {
  return selector.startsWith("refs/") ? selector.slice("refs/".length) : selector;
}

/**
 * Whether a stashed wire commit is a synthetic row above its base (the only
 * parent is the base) rather than an in-place mark on a stash commit that is
 * itself on screen. A stash commit always carries its index state as a second
 * parent, so a single parent equal to the base is the row fingerprint.
 */
function isStashRow(commit: EngineCommit, stash: EngineCommitStash): boolean {
  return commit.parents.length === 1 && commit.parents[0] === stash.baseHash;
}

const refNameEncoder = new TextEncoder();

/**
 * Byte order over UTF-8, the order `git for-each-ref` lists refnames in.
 * Only reachable with non-ASCII refnames (every ASCII order agrees); kept
 * exact so the seam never depends on the engine's scan order.
 */
function compareRefNames(a: string, b: string): number {
  const left = refNameEncoder.encode(a);
  const right = refNameEncoder.encode(b);
  const shared = Math.min(left.length, right.length);
  for (let index = 0; index < shared; index++) {
    if (left[index] !== right[index]) return left[index] < right[index] ? -1 : 1;
  }
  return left.length - right.length;
}

/** A label with the real ref name `for-each-ref` sorted it by. */
type NamedRef = { ref: GitRef; refName: string };

/**
 * The labels of one commit in the CLI's order: `for-each-ref` sorts the whole
 * ref set by full refname, so heads come before remotes before local tags,
 * and a mirrored remote tag (`refs/remotes/<remote>/…/tags/<tag>`) sits among
 * the remote branches, exactly where its real name puts it.
 */
function orderedRefs(commit: EngineCommit): GitRef[] {
  const named: NamedRef[] = [
    ...commit.heads.map((name) => ({
      ref: { hash: commit.hash, name, type: "head" } satisfies GitRef,
      refName: `refs/heads/${name}`
    })),
    ...commit.tags.map((tag) => ({
      ref: { hash: commit.hash, name: tag.name, type: "tag", signed: tag.signed } satisfies GitRef,
      refName: tag.refName
    })),
    ...commit.remotes.map((remote) => ({
      ref: { hash: commit.hash, name: remote.name, type: "remote" } satisfies GitRef,
      refName: `refs/remotes/${remote.name}`
    })),
    ...(commit.others ?? []).map((name) => ({
      ref: { hash: commit.hash, name, type: "other" } satisfies GitRef,
      refName: `refs/${name}`
    }))
  ];
  named.sort((a, b) => compareRefNames(a.refName, b.refName));
  return named.map(({ ref }) => ref);
}

/**
 * Map one engine page onto the project node shape. Ref labels are re-sorted
 * into the CLI's `for-each-ref` order, by the real ref names (the engine
 * annotates heads, tags, remotes in its own order), so label order agrees by
 * construction rather than by scan luck; the CLI's
 * `signature` key stays absent everywhere except stash rows, which the CLI
 * pins to null; in-place stash marks are always stripped because the CLI
 * never marks — it only injects rows.
 *
 * One CLI parse artifact is mirrored deliberately, so the parity table stays
 * a strict `toEqual` and any future CLI change fails loudly instead of
 * drifting silently: a root commit's parents are `[""]` (`"".split(" ")`).
 */
export function mapEngineCommitData(data: EngineCommitData, showStashes: boolean): GitCommitNode[] {
  const nodes: GitCommitNode[] = [];
  for (const commit of data.commits) {
    const { stash } = commit;
    if (stash !== null && isStashRow(commit, stash)) {
      if (!showStashes) continue;
      nodes.push({
        hash: commit.hash,
        parentHashes: [stash.baseHash],
        author: "",
        email: "",
        date: commit.date,
        message: commit.message,
        refs: [],
        signature: null,
        stash: { ref: shortStashRef(stash.selector) }
      });
      continue;
    }
    nodes.push({
      hash: commit.hash,
      parentHashes: commit.parents.length === 0 ? [""] : [...commit.parents],
      author: commit.author,
      email: commit.email,
      date: commit.date,
      message: commit.message,
      refs: orderedRefs(commit)
    });
  }
  return nodes;
}

/**
 * The `load_commits` options JSON. Every field is threaded from the route
 * input the CLI consumes, or pinned to the CLI-equivalent constant where the
 * CLI has no such knob:
 *
 * - `showRemoteHeads: true`: the CLI's `for-each-ref` lists every `/HEAD` ref,
 *   which the engine only includes with the flag on — symbolic ones included,
 *   since the engine resolves those the way `%(objectname)` reports them;
 * - `showUntrackedFiles: true`: the CLI counts every `status.files` entry,
 *   untracked files included;
 * - `showTags` covers tags shown *or* selected as filters (the CLI scans
 *   `refs/tags` for both), while `showCommitsOnlyReferencedByTags` follows
 *   the shown flag alone, reproducing the CLI's `--tags` walk tips;
 * - `filterPaths`, `deferRemoteRefs`, `deferUncommittedChanges` are all
 *   false/empty: this fork's `loadCommits` route sends none of them and the
 *   CLI honors none of them;
 * - `useMailmap` follows the `repository.useMailmap` setting, as the CLI's
 *   `%aN`, `%aE` and `--use-mailmap` do;
 * - `useAuthorDate` follows `dateType`: the CLI formats `%at` for
 *   `Author Date` and `%ct` otherwise;
 * - `showStashes` follows the route's opt-in: with it off the engine reads
 *   no stashes, so a stash base no branch reaches stays out of the page,
 *   exactly as the CLI load leaves it out.
 */
export function buildLoadCommitsOptions(input: EngineLoadCommitsInput): string {
  // The CLI scans `refs/tags` when tags are shown OR selected as filters,
  // but only walks `--tags` tips when they are shown: two flags, not one.
  const showTags = input.showTags !== false || (input.tags ?? null) !== null;
  return JSON.stringify({
    branches: engineLoadCommitsRefs(input),
    authors: uniqueNonEmpty(input.authors),
    maxCommits: input.maxCommits,
    showTags,
    showRemoteBranches: input.showRemoteBranches,
    showRemoteHeads: true,
    deferRemoteRefs: false,
    includeCommitsMentionedByReflogs: input.includeReflog === true,
    includeUnreachableCommits: input.includeUnreachableCommits === true,
    onlyFollowFirstParent: input.onlyFollowFirstParent === true,
    commitOrdering: input.commitOrdering ?? "date",
    remotes: [],
    hideRemotes: normalizeHiddenRemotes(input.hiddenRemotes),
    hideBranches: normalizeHiddenBranches(input.hiddenBranches),
    filterPaths: [],
    deferUncommittedChanges: false,
    showUncommittedChanges: input.showUncommittedChanges,
    showUntrackedFiles: true,
    showCommitsOnlyReferencedByTags: input.showTags !== false,
    useMailmap: input.useMailmap === true,
    showStashes: input.showStashes === true,
    useAuthorDate: input.dateType === "Author Date"
  });
}
