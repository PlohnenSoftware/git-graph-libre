// SPDX-License-Identifier: AGPL-3.0-or-later AND MIT

import type { SimpleGit } from "simple-git";

import type {
  CommitOrdering,
  DateType,
  GitCommitNode,
  GitLogEntry,
  GitQueryError,
  GitRef,
  GitRefData,
  GitStash,
  GitWorktree,
  QueryResult
} from "@/backend/types";
import {
  type GitCommandRecorder,
  runGitCommand,
  runGitRaw,
  runGitWithInput
} from "@/backend/utils/gitRunner";
import {
  branchExcludeArgs,
  type HiddenBranchMatcher,
  hiddenBranchMatcher
} from "@/backend/utils/hiddenBranches";
import {
  authorArgs,
  authorFormatFields,
  mailmapArgs,
  selectedLogRefs
} from "@/backend/utils/logFilters";
import { toGitQueryError } from "@/backend/utils/queryError";
import {
  belongsToRemote,
  isHiddenRemoteRef,
  loadRemoteNames,
  remoteTipArgs
} from "@/backend/utils/remoteRefs";
import type { WorktreeReader } from "./loadBranches";
import { loadStashes } from "./stashes";
import { discoverUnreachableCommitHashes } from "./unreachableCommits";
import { loadWorktrees } from "./worktrees";

export { parseUnreachableCommitHashes } from "./unreachableCommits";

const eolRegex = /\r\n|\r|\n/g;
const gitLogFormatFieldSeparator = "%x00";
const gitLogOutputFieldSeparator = "\0";
const gitLogBaseFieldCount = 6;
const gitRefFormatFieldSeparator = "%00";
const gitRefOutputFieldSeparator = "\0";
const gitRefFieldCount = 6;
export const gitRefSignedMarker = "1";
/**
 * Collapses the multi-line `%(contents:signature)` block into a single token so
 * one ref still occupies exactly one output line. Shared with the engine
 * seam's signed-tag fill, so both scans classify signatures identically.
 */
export const gitRefSignatureAtom = `%(if)%(contents:signature)%(then)${gitRefSignedMarker}%(else)0%(end)`;
type LoadCommitsInput = {
  branchName: string;
  branches?: string[] | null;
  authors?: string[] | null;
  /** Show, and filter by, names and emails as the repository's mailmap says. */
  useMailmap?: boolean;
  tags?: string[] | null;
  maxCommits: number;
  showRemoteBranches: boolean;
  hiddenRemotes?: string[];
  /** Branch names/globs the graph hides (`repository.hideBranches`); the checked-out one stays. */
  hiddenBranches?: string[];
  showTags?: boolean;
  includeReflog?: boolean;
  /** Also start from, and name, the refs outside heads, tags and the configured remotes. */
  includeOtherRefs?: boolean;
  /** Show every hidden commit: the unreachable ones, and what the two options above show. */
  includeUnreachableCommits?: boolean;
  onlyFollowFirstParent?: boolean;
  commitOrdering?: CommitOrdering;
  /** Opt-in per call; absent means no stash rows (existing callers unchanged). */
  showStashes?: boolean;
  hard: boolean;
  dateType: DateType;
  showUncommittedChanges: boolean;
  repo?: string | null;
  recordGitCommand?: GitCommandRecorder;
  /** Resolved git binary path, threaded from `config.gitPath()` (mirrors `loadBranches`). */
  gitPath?: string;
  /** The worktree list reader; without one, `git worktree list` answers. */
  readWorktrees?: WorktreeReader;
};

type GitQueryContext = {
  repo: string | null;
  record?: GitCommandRecorder;
  /** Resolved git binary path for the spawns simple-git cannot drive (fsck, log --stdin). */
  gitPath?: string;
  /** The worktree list reader; without one, `git worktree list` answers. */
  readWorktrees?: WorktreeReader;
};

/**
 * Extra log tips (unreachable hashes, other worktrees' detached HEADs) ride
 * on the `git log` command line up to this many; past it they go through
 * `--stdin` instead, so a repository with hundreds of unreachable commits
 * stays well under Windows' ~32 KB command-line limit.
 */
export const LOG_STDIN_REF_THRESHOLD = 100;

type GitLogOptions = {
  label: string;
  refs: string[] | null;
  authors: string[] | null;
  useMailmap: boolean;
  maxCommits: number;
  /** The configured remotes whose branches are tips; none when they are not shown. */
  remotes: string[];
  hiddenRemotes?: string[];
  hiddenBranches?: string[];
  showTags: boolean;
  includeReflog: boolean;
  additionalRefs: string[];
  onlyFollowFirstParent: boolean;
  dateType: DateType;
  commitOrdering: CommitOrdering;
  context: GitQueryContext;
};

type QueryValue<T> = {
  value: T;
  error: GitQueryError | null;
};

function parseRefRecord(line: string) {
  const fields = line.split(gitRefOutputFieldSeparator);
  if (fields.length < gitRefFieldCount || fields[0] === "" || fields[1] === "") return null;
  return {
    objectHash: fields[0],
    refName: fields[1],
    peeledHash: fields[2] ?? "",
    objectType: fields[3] ?? "",
    hasSignature: fields[4] === gitRefSignedMarker,
    // `%(HEAD)` is `*` on the checked-out branch's record and a space elsewhere.
    isHead: fields[5] === "*"
  };
}

/** The `git for-each-ref` format {@link parseRefLines} reads. */
export const REF_LINE_FORMAT = [
  "%(objectname)",
  "%(refname)",
  "%(*objectname)",
  "%(objecttype)",
  gitRefSignatureAtom,
  "%(HEAD)"
].join(gitRefFormatFieldSeparator);

type ParsedRefRecord = NonNullable<ReturnType<typeof parseRefRecord>>;

const remoteRefPrefix = "refs/remotes/";
const remoteTagMarker = "/tags/";

/**
 * `refs/remotes/<remote>/tags/<tag>`, which a fetch refspec such as
 * `+refs/tags/*:refs/remotes/<remote>/tags/*` creates, as the tag name the
 * engine shows (`<remote>/<tag>`) and the bare `<tag>` it mirrors.
 */
function remoteTagNames(refName: string): { name: string; tag: string } | null {
  if (!refName.startsWith(remoteRefPrefix)) return null;
  const remoteRef = refName.substring(remoteRefPrefix.length);
  const markerIndex = remoteRef.indexOf(remoteTagMarker);
  if (markerIndex === -1) return null;
  const tag = remoteRef.substring(markerIndex + remoteTagMarker.length);
  return { name: `${remoteRef.substring(0, markerIndex)}/${tag}`, tag };
}

function toGitTagRef(record: ParsedRefRecord, name: string): GitRef {
  const { objectHash, peeledHash, objectType, hasSignature } = record;
  return {
    hash: peeledHash || objectHash,
    name,
    type: "tag",
    // Only an annotated tag has a tag object that can carry a signature.
    signed: objectType === "tag" && hasSignature
  };
}

/**
 * Maps one `for-each-ref` record. `localTagObjects` holds each local tag's own
 * (unpeeled) object id: a remote-tracking tag that mirrors the same object is
 * dropped, since it would only add a second badge to the same commit. The
 * engine applies the same rule.
 */
export function toGitRef(
  record: ParsedRefRecord,
  hiddenRemotes: string[] | undefined,
  localTagObjects?: ReadonlyMap<string, string>,
  hiddenBranches?: HiddenBranchMatcher
): GitRef | null {
  const { objectHash, refName } = record;
  if (refName.startsWith("refs/heads/")) {
    const name = refName.substring(11);
    // A hidden branch loses its label, never the checked-out branch's.
    if (!record.isHead && hiddenBranches?.local(name)) return null;
    return { hash: objectHash, name, type: "head" };
  }
  if (refName.startsWith("refs/tags/")) {
    return toGitTagRef(record, refName.substring(10));
  }
  if (!refName.startsWith(remoteRefPrefix) || isHiddenRemoteRef(refName, hiddenRemotes)) {
    return null;
  }
  if (hiddenBranches?.remote(refName.substring(remoteRefPrefix.length))) {
    return null;
  }
  const remoteTag = remoteTagNames(refName);
  if (remoteTag === null) {
    return { hash: objectHash, name: refName.substring(13), type: "remote" };
  }
  if (localTagObjects?.get(remoteTag.tag) === objectHash) return null;
  return toGitTagRef(record, remoteTag.name);
}

/** Namespaces that are not "other": drawn anyway, or Git's own bookkeeping. */
const notOtherRefPrefixes = [
  "refs/heads/",
  "refs/tags/",
  "refs/notes/",
  "refs/prefetch/",
  "refs/replace/"
];

/**
 * Whether a ref is outside heads, tags and the configured `remotes`, such as a
 * tool's backup under `refs/original/`, or a `refs/remotes/pr/1` that no remote
 * `pr` owns. The stash has rows of its own. The engine applies the same rule.
 */
export function isOtherRef(refName: string, remotes: readonly string[]): boolean {
  if (refName.startsWith(remoteRefPrefix)) return !belongsToRemote(refName, remotes);
  return refName !== "refs/stash" && !notOtherRefPrefixes.some((p) => refName.startsWith(p));
}

/**
 * A remote-tracking ref stays one, though no remote owns it: the page offers to
 * delete it locally.
 */
function toOtherRef({ objectHash, peeledHash, refName }: ParsedRefRecord): GitRef {
  const hash = peeledHash || objectHash;
  return refName.startsWith(remoteRefPrefix)
    ? { hash, name: refName.substring(remoteRefPrefix.length), type: "remote" }
    : { hash, name: refName.substring(5), type: "other" };
}

/** Which refs a listing without patterns keeps, besides the branches. */
type RefScope = { tags: boolean; remotes: boolean; others: boolean };

/** `others` are those of the `refs` that a graph hides unless asked, whatever their type. */
type LoadedRefs = GitRefData & { others: ReadonlySet<GitRef> };

/** The records of a listing, and each local tag's own object id. */
function readRefRecords(stdout: string, withTags: boolean) {
  const records: ParsedRefRecord[] = [];
  const localTagObjects = new Map<string, string>();
  for (const line of stdout.split(eolRegex)) {
    const record = line === "" ? null : parseRefRecord(line);
    if (record === null) continue;
    if (record.refName.startsWith("refs/tags/")) {
      if (!withTags) continue;
      localTagObjects.set(record.refName.substring(10), record.objectHash);
    }
    records.push(record);
  }
  return { records, localTagObjects };
}

export function parseRefLines(
  stdout: string,
  remotes: string[],
  hiddenRemotes: string[] | undefined,
  hiddenBranches: HiddenBranchMatcher,
  scope: RefScope
): Pick<LoadedRefs, "refs" | "others"> {
  const { records, localTagObjects } = readRefRecords(stdout, scope.tags);
  const refs: GitRef[] = [];
  const others = new Set<GitRef>();
  for (const record of records) {
    if (isOtherRef(record.refName, remotes)) {
      if (scope.others) {
        const other = toOtherRef(record);
        refs.push(other);
        others.add(other);
      }
      continue;
    }
    if (!scope.remotes && record.refName.startsWith(remoteRefPrefix)) continue;
    // Without the tag scan the local tags are unknown, and the engine shows no
    // tags at all then, so neither backend shows a remote-tracking one.
    if (!scope.tags && remoteTagNames(record.refName) !== null) continue;
    const ref = toGitRef(record, hiddenRemotes, localTagObjects, hiddenBranches);
    if (ref !== null) refs.push(ref);
  }
  return { refs, others };
}

async function getRefs(
  git: SimpleGit,
  showRemoteBranches: boolean,
  remotes: Promise<string[]>,
  hiddenRemotes: string[] | undefined,
  hiddenBranches: string[] | undefined,
  showTags: boolean,
  withOtherRefs: boolean,
  context: GitQueryContext
): Promise<QueryValue<LoadedRefs>> {
  try {
    const refsArgs = ["for-each-ref", `--format=${REF_LINE_FORMAT}`];
    // Other refs have no pattern of their own: list everything and sort it out.
    if (!withOtherRefs) {
      refsArgs.push("refs/heads");
      if (showTags) refsArgs.push("refs/tags");
      if (showRemoteBranches) refsArgs.push("refs/remotes");
    }
    const [remoteNames, headStdout, refsStdout] = await Promise.all([
      remotes,
      runGitRaw(git, {
        label: "loadCommits.head",
        args: ["rev-parse", "--verify", "HEAD"],
        repo: context.repo,
        record: context.record
      }),
      runGitRaw(git, {
        label: "loadCommits.refs",
        args: refsArgs,
        repo: context.repo,
        record: context.record
      })
    ]);
    return {
      value: {
        head: headStdout.trim() || null,
        ...parseRefLines(
          refsStdout,
          remoteNames,
          hiddenRemotes,
          hiddenBranchMatcher(hiddenBranches),
          { tags: showTags, remotes: showRemoteBranches, others: withOtherRefs }
        )
      },
      error: null
    };
  } catch (error: unknown) {
    return {
      value: { head: null, refs: [], others: new Set() },
      error: toGitQueryError(error, "Unable to load refs")
    };
  }
}

/**
 * The fields of a graph row. Signature status (`%G?`) is deliberately not one
 * of them: verifying runs GPG per signed commit, so it is read separately by
 * `commitSignatures` and the page renders without waiting for it.
 */
function buildLogFormat(dateType: DateType, useMailmap: boolean): string {
  const dateField = dateType === "Author Date" ? "%at" : "%ct";
  const formatFields = ["%H", "%P", ...authorFormatFields(useMailmap), dateField, "%s"];
  return formatFields.join(gitLogFormatFieldSeparator);
}

function buildLogArgs(
  {
    refs,
    authors,
    useMailmap,
    maxCommits,
    remotes,
    hiddenRemotes,
    hiddenBranches,
    showTags,
    includeReflog,
    additionalRefs,
    onlyFollowFirstParent,
    dateType,
    commitOrdering
  }: GitLogOptions,
  feedAdditionalRefsViaStdin: boolean
): string[] {
  const args = [
    "log",
    "-z",
    `--max-count=${maxCommits}`,
    `--format=${buildLogFormat(dateType, useMailmap)}`,
    `--${commitOrdering}-order`
  ];
  if (onlyFollowFirstParent) args.push("--first-parent");
  args.push(...mailmapArgs(useMailmap), ...authorArgs(authors));
  if (refs !== null) {
    args.push(...refs);
    return args;
  }
  // Hidden branches are excluded from the pseudo-ref walks they would otherwise tip; the
  // explicit HEAD above still walks the checked-out branch's history, hidden or not.
  args.push("--ignore-missing", "HEAD", ...branchExcludeArgs(hiddenBranches), "--branches");
  if (showTags) args.push("--tags");
  args.push(...remoteTipArgs(remotes, hiddenRemotes, hiddenBranches));
  // Git lists commits of one second in the order it is given them, so these come
  // last however they are passed. The engine keeps the same order.
  if (includeReflog) args.push("--reflog");
  args.push(...(feedAdditionalRefsViaStdin ? ["--stdin"] : additionalRefs));
  return args;
}

/**
 * The HEAD commits of the other worktrees with a detached HEAD, as extra log
 * tips on a show-all load. A worktree on a branch needs none: `--branches`
 * already walks from that branch. A detached HEAD on a commit no branch,
 * tag or remote reaches is named by no ref the log starts from, so without
 * its hash as a tip that worktree's commit is never drawn (W12, Y22: always
 * shown). Filtered loads (explicit refs) get no extra tips, as with
 * unreachable commits.
 *
 * A failed worktree read resolves to no tips rather than a failed graph:
 * the worktree list is also read by `loadBranches`, which surfaces its own
 * state, and losing the whole graph over rows it could not add would be
 * the wrong trade (the stash-row precedent below).
 */
async function getOtherWorktreeHeadTips(
  git: SimpleGit,
  refs: string[] | null,
  context: GitQueryContext
): Promise<string[]> {
  if (refs !== null || context.repo === null) return [];
  const read = context.readWorktrees ?? loadWorktrees;
  const result = await read(git, context.repo, context.record);
  return result.error === null ? detachedHeadsElsewhere(result.value) : [];
}

/** Where the other worktrees with a detached `HEAD` stand, each commit once. */
export function detachedHeadsElsewhere(worktrees: readonly GitWorktree[]): string[] {
  const heads = new Set<string>();
  for (const worktree of worktrees) {
    if (!worktree.isCurrent && worktree.detached && worktree.head !== null) {
      heads.add(worktree.head);
    }
  }
  return [...heads];
}

/**
 * The unreachable commit hashes to seed a show-all load with, from the
 * hardened `fsck` scan in `unreachableCommits`. Like
 * {@link getOtherWorktreeHeadTips} and the stash rows below, a failed scan
 * resolves to no hashes rather than a failed graph: the scan only adds
 * rows to an otherwise valid page, and its failure is already in the
 * command log through the recorded `loadCommits.unreachable` call.
 */
async function getUnreachableCommitHashes(
  enabled: boolean,
  refs: string[] | null,
  context: GitQueryContext
): Promise<string[]> {
  if (!enabled || refs !== null) return [];

  const scan = await discoverUnreachableCommitHashes({
    repo: context.repo,
    gitPath: context.gitPath,
    record: context.record
  });
  return scan.hashes;
}

function parseLogEntries(stdout: string): GitLogEntry[] {
  const fields = stdout.split(gitLogOutputFieldSeparator);
  if (fields.at(-1) === "") fields.pop();
  const commits: GitLogEntry[] = [];
  for (let i = 0; i + gitLogBaseFieldCount - 1 < fields.length; i += gitLogBaseFieldCount) {
    commits.push({
      hash: fields[i],
      parentHashes: fields[i + 1].split(" "),
      author: fields[i + 2],
      email: fields[i + 3],
      date: Number.parseInt(fields[i + 4], 10),
      message: fields[i + 5]
    });
  }
  return commits;
}

async function getLog(git: SimpleGit, options: GitLogOptions): Promise<QueryValue<GitLogEntry[]>> {
  try {
    // Past the threshold the extra tips travel on stdin (`--stdin` reads
    // revisions in addition to the command-line ones), which needs the
    // resolved binary and repository the dedicated spawn runs with; the
    // production caller always threads both. Without them the tips stay
    // on the command line, as before.
    const binary = options.context.gitPath ?? "";
    const feedViaStdin =
      options.refs === null &&
      options.additionalRefs.length > LOG_STDIN_REF_THRESHOLD &&
      binary !== "" &&
      options.context.repo !== null;
    const args = [...buildLogArgs(options, feedViaStdin), "--"];
    const stdout = feedViaStdin
      ? await runGitWithInput(git, {
          label: options.label,
          args,
          input: `${options.additionalRefs.join("\n")}\n`,
          binary,
          repo: options.context.repo,
          record: options.context.record
        })
      : await runGitRaw(git, {
          label: options.label,
          args,
          repo: options.context.repo,
          record: options.context.record
        });
    return { value: parseLogEntries(stdout), error: null };
  } catch (error: unknown) {
    return { value: [], error: toGitQueryError(error, "Unable to load commits") };
  }
}

async function getUnsavedChanges(git: SimpleGit, context: GitQueryContext) {
  try {
    const status = await runGitCommand(() => git.status(), {
      label: "loadCommits.status",
      args: ["status"],
      repo: context.repo,
      record: context.record
    });
    if (status.files.length === 0) return null;
    return { branch: status.current ?? "HEAD", changes: status.files.length };
  } catch {
    return null;
  }
}

function hasLoadedHead(commits: GitLogEntry[], head: string | null) {
  return head !== null && commits.some((commit) => commit.hash === head);
}

function moveHeadIntoPage(commits: GitLogEntry[], head: string, maxCommits: number) {
  const headIndex = commits.findIndex((commit) => commit.hash === head);
  if (headIndex < maxCommits) return commits;
  const headCommit = commits[headIndex];
  if (headCommit === undefined) return commits;
  return [headCommit, ...commits.slice(0, headIndex), ...commits.slice(headIndex + 1)];
}

async function addUnsavedChangesCommit(
  git: SimpleGit,
  commits: GitLogEntry[],
  refData: GitRefData,
  showUncommittedChanges: boolean,
  context: GitQueryContext
) {
  if (!showUncommittedChanges || !hasLoadedHead(commits, refData.head)) return;

  const unsaved = await getUnsavedChanges(git, context);
  if (unsaved === null || refData.head === null) return;

  commits.unshift({
    hash: "*",
    parentHashes: [refData.head],
    author: "*",
    email: "",
    date: Math.round(Date.now() / 1000),
    message: `Uncommitted Changes (${unsaved.changes})`
  });
}

function createCommitNodes(commits: GitLogEntry[], refData: GitRefData) {
  const commitNodes: GitCommitNode[] = [];
  const commitLookup: Record<string, number> = {};

  for (let i = 0; i < commits.length; i++) {
    commitLookup[commits[i].hash] = i;
    commitNodes.push({
      hash: commits[i].hash,
      parentHashes: commits[i].parentHashes,
      author: commits[i].author,
      email: commits[i].email,
      date: commits[i].date,
      message: commits[i].message,
      refs: []
    });
  }

  for (const ref of refData.refs) {
    const commitIndex = commitLookup[ref.hash];
    if (typeof commitIndex === "number") {
      commitNodes[commitIndex].refs.push(ref);
    }
  }

  return commitNodes;
}

export async function loadCommits(
  git: SimpleGit,
  input: LoadCommitsInput
): Promise<QueryResult<"loadCommits">> {
  const { maxCommits, showRemoteBranches, hard, dateType, showUncommittedChanges } = input;
  const hiddenRemotes = input.hiddenRemotes;
  const hiddenBranches = input.hiddenBranches;
  const showTags = input.showTags !== false;
  const selectedTags = input.tags ?? null;
  const refs = selectedLogRefs({
    branches: input.branches,
    legacyBranchName: input.branchName,
    tags: selectedTags
  });
  // The setting for unreachable commits stands for every hidden commit.
  const includeUnreachableCommits = input.includeUnreachableCommits === true;
  const includeReflog = includeUnreachableCommits || input.includeReflog === true;
  const withOtherRefs = includeUnreachableCommits || input.includeOtherRefs === true;
  const onlyFollowFirstParent = input.onlyFollowFirstParent === true;
  const commitOrdering = input.commitOrdering ?? "date";
  const context: GitQueryContext = {
    repo: input.repo ?? null,
    record: input.recordGitCommand,
    gitPath: input.gitPath,
    readWorktrees: input.readWorktrees
  };

  // Which refs under `refs/remotes/` are remote branches depends on them.
  const remotesPromise =
    showRemoteBranches || withOtherRefs
      ? loadRemoteNames(git, {
          label: "loadCommits.remotes",
          repo: context.repo,
          record: context.record
        })
      : Promise.resolve([]);
  const refsPromise = getRefs(
    git,
    showRemoteBranches,
    remotesPromise,
    hiddenRemotes,
    hiddenBranches,
    showTags || selectedTags !== null,
    withOtherRefs,
    context
  );
  const [remotes, unreachableHashes, worktreeHeadTips, otherRefTips, stashResult] =
    await Promise.all([
      // `getRefs` reports a failure; the page then comes without remote branches.
      showRemoteBranches ? remotesPromise.catch(() => []) : [],
      getUnreachableCommitHashes(includeUnreachableCommits, refs, context),
      getOtherWorktreeHeadTips(git, refs, context),
      withOtherRefs && refs === null
        ? refsPromise.then((result) => [...result.value.others].map((ref) => ref.hash))
        : [],
      loadStashGraphData(git, input, context)
    ]);
  // A stash has a row of its own. A walk that reaches the stash commits would
  // draw them, and what Git keeps behind them, a second time.
  const searchesHidden = refs === null && (includeReflog || withOtherRefs);
  const behindStashes = new Set(searchesHidden ? stashResult.behind : []);
  // A stash row hangs off its base, which no branch may hold any more.
  const stashBases = stashResult.value.flatMap((stash) => stash.sourceHash ?? []);
  const sharedLogOptions = {
    authors: input.authors ?? null,
    useMailmap: input.useMailmap === true,
    remotes,
    hiddenRemotes,
    hiddenBranches,
    showTags,
    onlyFollowFirstParent,
    dateType,
    commitOrdering,
    context
  };
  // Commits of one second keep the order of the tips. `git fsck` lists them in
  // none, so both backends sort.
  const searchedTips = [...unreachableHashes, ...otherRefTips].sort((a, b) => a.localeCompare(b));
  const loadPage = (optionalTips: string[], withReflog: boolean) =>
    getLog(git, {
      ...sharedLogOptions,
      label: "loadCommits.log",
      refs,
      maxCommits: maxCommits + 1 + behindStashes.size,
      includeReflog: withReflog,
      additionalRefs: [...new Set([...worktreeHeadTips, ...optionalTips])]
    });
  const [firstResult, refsResult] = await Promise.all([
    loadPage([...stashBases, ...searchedTips], includeReflog),
    refsPromise
  ]);
  // Git walks no graph at all when a tip or a commit's parent is missing, which
  // may be so for a commit no branch holds. The graph without them beats none.
  const hasOptionalTips = searchesHidden || stashBases.length > 0;
  const logResult =
    firstResult.error !== null && hasOptionalTips ? await loadPage([], false) : firstResult;
  const refData = refsResult.value;
  let rawCommits = withoutCommitsBehindStashes(logResult.value, behindStashes, [
    refData.head,
    ...worktreeHeadTips,
    ...refData.refs.filter((ref) => !refData.others.has(ref)).map((ref) => ref.hash)
  ]).slice(0, maxCommits + 1);
  let detachedHeadError: GitQueryError | null = null;
  if (refs === null && refData.head !== null) {
    if (!hasLoadedHead(rawCommits, refData.head)) {
      const detachedHeadResult = await getLog(git, {
        ...sharedLogOptions,
        label: "loadCommits.detachedHead",
        refs: ["HEAD"],
        maxCommits: 1,
        includeReflog: false,
        additionalRefs: []
      });
      const detachedHead = detachedHeadResult.value[0];
      if (detachedHead !== undefined) rawCommits = [detachedHead, ...rawCommits];
      detachedHeadError = detachedHeadResult.error;
    }
    rawCommits = moveHeadIntoPage(rawCommits, refData.head, maxCommits);
  }
  // The unreachable scan is not part of this error: it is optional
  // enrichment whose failure resolves to no extra rows (see
  // getUnreachableCommitHashes), never a discarded page.
  const error = logResult.error ?? refsResult.error ?? detachedHeadError;

  let commits = rawCommits;
  const moreCommitsAvailable = commits.length > maxCommits;
  if (moreCommitsAvailable) commits = commits.slice(0, maxCommits);

  await addUnsavedChangesCommit(git, commits, refData, showUncommittedChanges, context);
  const commitNodes = createCommitNodes(commits, refData);
  const nodesWithStashes = insertStashNodes(commitNodes, stashResult.value);

  return {
    commits: nodesWithStashes,
    head: refData.head,
    moreCommitsAvailable,
    hard,
    error
  };
}

/**
 * Loads the stashes backing the graph stash rows, or nothing when the caller
 * did not opt in. A stash-query failure resolves to no rows rather than a
 * failed graph: the stash list panel reports stash errors through its own
 * `loadRepoInfo` load, and losing the whole graph over a pendant row would be
 * the wrong trade.
 */
async function loadStashGraphData(
  git: SimpleGit,
  input: LoadCommitsInput,
  context: GitQueryContext
): Promise<{ value: GitStash[]; behind: string[] }> {
  if (input.showStashes !== true) return { value: [], behind: [] };
  return loadStashes(git, context, "loadCommits.stashes");
}

/**
 * The walk without the stash commits and what is behind them, except where one
 * of the `heldTips` (a branch, say) or a commit that stays leads to one. Every
 * order lists a commit before its parents, so one pass settles it.
 */
function withoutCommitsBehindStashes(
  commits: GitLogEntry[],
  behind: Set<string>,
  heldTips: (string | null)[]
): GitLogEntry[] {
  if (behind.size === 0) return commits;
  const held = new Set(heldTips);
  return commits.filter((commit) => {
    if (behind.has(commit.hash) && !held.has(commit.hash)) return false;
    for (const parent of commit.parentHashes) held.add(parent);
    return true;
  });
}

/**
 * Inserts one synthetic row per stash directly above its base commit, so the
 * layout engine draws each stash as a pendant of the commit it was taken
 * from. The rows must precede the base: the layout walker only follows
 * parents forward (children above parents), so a stash placed after its base
 * would never resolve its parent and the layout would loop forever.
 * Stashes whose base is not on the page (filtered out or beyond the load
 * budget) are skipped, and injection runs after paging so stash rows never
 * consume the commit budget. So is a stash the walk already drew as a commit,
 * because a branch holds it, say: one hash never gets two rows.
 *
 * Only the base commit (parent 0) is linked. A stash commit carries one or
 * two further parents — the index state, plus the untracked-files commit when
 * taken with `--include-untracked` — and linking those would draw phantom
 * lines per stash while promoting internal commits to ordinary table rows.
 */
function insertStashNodes(commitNodes: GitCommitNode[], stashes: GitStash[]): GitCommitNode[] {
  if (stashes.length === 0) return commitNodes;
  const drawn = new Set(commitNodes.map((node) => node.hash));
  const stashesByBase = new Map<string, GitStash[]>();
  for (const stash of stashes) {
    if (stash.sourceHash === null || drawn.has(stash.hash)) continue;
    const group = stashesByBase.get(stash.sourceHash) ?? [];
    group.push(stash);
    stashesByBase.set(stash.sourceHash, group);
  }
  if (stashesByBase.size === 0) return commitNodes;

  const nodes: GitCommitNode[] = [];
  for (const node of commitNodes) {
    for (const stash of stashesByBase.get(node.hash) ?? []) {
      nodes.push({
        hash: stash.hash,
        parentHashes: [node.hash],
        author: "",
        email: "",
        date: stash.date ?? node.date,
        message: stash.message,
        refs: [],
        signature: null,
        stash: { ref: stash.ref }
      });
    }
    nodes.push(node);
  }
  return nodes;
}
