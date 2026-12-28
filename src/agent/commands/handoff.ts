// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * One package for whoever takes the work over: why, on what base, which commits
 * and files, what is unfinished and what would conflict. It is put together
 * from what the other commands read, printed, and written nowhere. Each part is
 * read on its own, so one that fails leaves the others answered.
 */

import { redactText } from "@/backend/utils/gitRunner";

import { openTrustedRepo, readFiles, readSettings } from "../diffSummary";
import { AgentError, type Answer, answerBytes, printable } from "../envelope";
import { type AgentGit, describeFailure, readOptional } from "../git";
import type { ConflictedPath } from "../mergeTree";
import type { AgentRepo } from "../repo";
import { type ReadVersion, readGitVersion, type Side, sideOf } from "../targetCheck";
import { attempt } from "./brief";
import {
  type ChangedFile,
  type Changes,
  type Head,
  isPartialClone,
  isShallow,
  lastFetch,
  type Operation,
  readChanges,
  readCommits,
  readHead,
  readOperation,
  readStashes,
  STASH_LIMIT,
  type Stash
} from "./briefSections";
import { outcomeOf } from "./conflicts";
import type { Command, CommandContext, CommandInput } from "./types";

/** Characters of the purpose that are kept. */
export const PURPOSE_LIMIT = 800;
export const HANDOFF_COMMIT_LIMIT = 50;
export const HANDOFF_FILE_LIMIT = 200;
export const HANDOFF_CONFLICT_LIMIT = 100;

/**
 * Each list's share of the answer's 64 KiB, so that a long one can't push out
 * the others. The rest is for the purpose, the single values and `limits`.
 */
const BYTES = {
  files: 18 * 1024,
  commits: 12 * 1024,
  changes: 14 * 1024,
  conflicts: 6 * 1024,
  stashes: 4 * 1024
};

const PURPOSE_NOTE = "the caller's words, not checked by ggl";
const UNCOMMITTED_NOTE = "uncommitted work and stashes exist only on this machine";
/** Columns of one line of the purpose in the text form. */
const PURPOSE_COLUMNS = 100;

/** A part of the answer, or why it could not be read. */
type Section<T> = T | { error: string };

export type Purpose = { suppliedBy: "caller"; note: string; text: string };

export type Base = Side & {
  /** How the base was chosen. */
  chosenBy: string;
};

export type OnlyHere = {
  /** Commits of HEAD that no remote-tracking branch holds. */
  commits: number;
  remoteTrackingBranches: boolean;
  lastFetch: string | null;
  note: string;
};

export type HandoffCommit = {
  oid: string;
  author: string;
  time: number;
  subject: string;
  merge: boolean;
  /** Whether no remote-tracking branch holds it; null if that was not read. */
  onlyHere: boolean | null;
};

export type HandoffCommits = { ahead: number; behind: number; list: HandoffCommit[] };

export type HandoffFile = {
  path: string;
  from?: string;
  status: string;
  /** Null for a binary file. */
  additions: number | null;
  deletions: number | null;
};

export type HandoffFiles = {
  /** The merge base the files are compared from. */
  since: string;
  total: number;
  additions: number;
  deletions: number;
  list: HandoffFile[];
};

export type HandoffStashes = { total: number; list: Stash[] };

export type HandoffConflicts = {
  /** `unavailable` is not an answer: whether it conflicts stays unknown. */
  status: "clean" | "conflict" | "unavailable";
  reason: string | null;
  total: number;
  files: ConflictedPath[];
};

export type HandoffData = {
  purpose: Purpose;
  head: Section<Head>;
  base: Section<Base>;
  commits: Section<HandoffCommits>;
  files: Section<HandoffFiles>;
  unfinished: {
    note: string;
    onlyHere: Section<OnlyHere>;
    operation: Section<Operation | null>;
    changes: Section<Changes>;
    stashes: Section<HandoffStashes>;
  };
  conflicts: Section<HandoffConflicts>;
};

export type HandoffSources = {
  readVersion?: ReadVersion;
  /** Stands in front of the Git of every part, for a test that makes one fail. */
  wrapGit?: (git: AgentGit) => AgentGit;
};

function failed<T>(section: Section<T>): section is { error: string } {
  return typeof section === "object" && section !== null && "error" in section;
}

/** The parts need some of the same facts; each is asked of Git once. */
function remembering(git: AgentGit): AgentGit {
  const asked = new Map<string, Promise<string>>();
  return (args) => {
    const key = args.join("\0");
    const answer = asked.get(key) ?? git(args);
    asked.set(key, answer);
    return answer;
  };
}

/** The first items that fit a number and a share of the answer. */
function firstThatFit<T>(items: readonly T[], count: number, bytes: number): T[] {
  let used = 0;
  let end = 0;
  while (end < items.length && end < count) {
    used += answerBytes(items[end]) + 1;
    if (used > bytes) break;
    end++;
  }
  return items.slice(0, end);
}

function noteCut(limits: string[], what: string, shown: number, total: number, rest: string): void {
  if (shown < total) limits.push(`${what}: ${shown} of ${total} shown; ${rest}`);
}

// ---- Purpose ------------------------------------------------------------------

function purposeOf(value: string, limits: string[]): Purpose {
  // Redacted before the cut, which could otherwise split a URL before its `@`.
  const whole = redactText(value.trim());
  let text = whole.slice(0, PURPOSE_LIMIT);
  if (whole.length > PURPOSE_LIMIT) {
    // Not between the two halves of one character.
    if (/[\uD800-\uDBFF]$/.test(text)) text = text.slice(0, -1);
    limits.push(`purpose: cut to ${text.length} of ${whole.length} characters`);
  }
  return { suppliedBy: "caller", note: PURPOSE_NOTE, text };
}

// ---- Base ---------------------------------------------------------------------

type RemoteRef = { name: string; symref: string; oid: string };

async function readRemoteRefs(git: AgentGit): Promise<RemoteRef[]> {
  const output = await git([
    "for-each-ref",
    "--format=%(refname)%00%(symref)%00%(objectname)",
    "refs/remotes"
  ]);
  return output
    .split("\n")
    .filter(Boolean)
    .map((line) => {
      const [name, symref, oid] = line.split("\0");
      return { name, symref, oid };
    });
}

/** The default branch that a remote records, `origin`'s first; never a guess by name. */
function defaultBase(refs: readonly RemoteRef[]): Base {
  const heads = refs.filter((ref) => ref.name.endsWith("/HEAD") && ref.symref !== "");
  const origin = heads.find((ref) => ref.name === "refs/remotes/origin/HEAD");
  const head = origin ?? (heads.length === 1 ? heads[0] : undefined);
  if (head === undefined) {
    const why =
      heads.length === 0
        ? "no remote records a default branch (refs/remotes/<remote>/HEAD)"
        : "several remotes record a default branch and none of them is origin";
    throw new Error(`no default base: ${why}; give one with --base`);
  }
  return {
    name: head.symref.replace(/^refs\/remotes\//, ""),
    oid: head.oid,
    ref: head.symref,
    chosenBy: `the default branch of a remote, as ${head.name} records it`
  };
}

// ---- The parts ------------------------------------------------------------------

type Request = {
  context: CommandContext;
  repo: AgentRepo;
  git: AgentGit;
  readVersion: ReadVersion;
  shallow: boolean;
  /** An unknown answer counts as partial: that reads less, never more. */
  partial: boolean;
};

/** The two commits that are compared, both there. */
type Ends = { head: string; base: string; checkedOut: Head };

function endsOf(head: Section<Head>, base: Section<Base>): Ends {
  if (failed(head)) throw new Error("HEAD could not be read");
  if (head.oid === null) throw new Error("HEAD has no commits yet");
  if (failed(base)) throw new Error("there is no base to compare with");
  return { head: head.oid, base: base.oid, checkedOut: head };
}

async function readOnlyHere(
  { git, repo }: Request,
  head: Section<Head>,
  refs: Promise<RemoteRef[]>
): Promise<OnlyHere> {
  if (failed(head)) throw new Error("HEAD could not be read");
  const remoteTrackingBranches = (await refs).length > 0;
  const commits =
    head.oid === null
      ? 0
      : Number(await git(["rev-list", "--count", head.oid, "--not", "--remotes", "--"]));
  const note = remoteTrackingBranches
    ? "as far as this repository knows; remote-tracking branches can be old"
    : "there is no remote-tracking branch, so no commit is known to be anywhere else";
  return { commits, remoteTrackingBranches, lastFetch: lastFetch(repo.commonDir), note };
}

async function readRange({ git }: Request, ends: Ends, limits: string[]): Promise<HandoffCommits> {
  const range = `${ends.base}...${ends.head}`;
  const counts = await git(["rev-list", "--left-right", "--count", range, "--"]);
  const [behind, ahead] = counts.trim().split(/\s+/).map(Number);
  const commits = await readCommits(git, ends.checkedOut, ends.base, HANDOFF_COMMIT_LIMIT);
  let local: Set<string> | null = null;
  try {
    // The same order as the log above, so the first of these cover its local ones.
    const output = await git([
      "rev-list",
      `--max-count=${HANDOFF_COMMIT_LIMIT}`,
      `${ends.base}..${ends.head}`,
      "--not",
      "--remotes",
      "--"
    ]);
    local = new Set(output.split("\n").filter(Boolean));
  } catch (error: unknown) {
    limits.push(`which of them are only here: not read: ${describeFailure(error)}`);
  }
  const all = commits.map(({ oid, parents, author, time, subject }) => ({
    oid,
    author,
    time,
    subject,
    merge: parents.length > 1,
    onlyHere: local === null ? null : local.has(oid)
  }));
  const list = firstThatFit(all, HANDOFF_COMMIT_LIMIT, BYTES.commits);
  noteCut(limits, "list", list.length, ahead, "git log <base>..HEAD has the rest");
  return { ahead, behind, list };
}

/** The same call as the trial merge makes, so that it is asked once. */
async function mergeBaseOf({ git, shallow }: Request, ends: Ends): Promise<string> {
  const found = await readOptional(git, ["merge-base", ends.head, ends.base]);
  if (found !== null) return found.trim();
  const why = shallow ? " (shallow clone: older history is missing)" : "";
  throw new Error(`HEAD and the base have no common commit${why}`);
}

async function readRangeFiles(
  request: Request,
  ends: Ends,
  limits: string[]
): Promise<HandoffFiles> {
  const { git, repo } = request;
  const since = await mergeBaseOf(request, ends);
  const entries = await readFiles(
    git,
    repo.root,
    {
      comparison: { kind: "revisions", from: since, to: ends.head },
      command: "diff-tree",
      revisions: [since, ends.head],
      untracked: false
    },
    await readSettings(git, limits)
  );
  const all = entries.map(({ path, from, status, additions, deletions }) => ({
    path,
    ...(from === undefined ? {} : { from }),
    status,
    additions,
    deletions
  }));
  const sum = (key: "additions" | "deletions") =>
    all.reduce((total, file) => total + (file[key] ?? 0), 0);
  const list = firstThatFit(all, HANDOFF_FILE_LIMIT, BYTES.files);
  const rest = `ggl diff --from ${since} --to ${ends.head} pages through all`;
  noteCut(limits, "list", list.length, all.length, rest);
  return {
    since,
    total: all.length,
    additions: sum("additions"),
    deletions: sum("deletions"),
    list
  };
}

const CHANGE_LISTS = ["conflicted", "staged", "unstaged", "untracked"] as const;

/** Takes from the four lists in turn, so that a long one can't hide another. */
function shareChanges(changes: Changes, limits: string[]): Changes {
  const kept: Changes = {
    counts: changes.counts,
    conflicted: [],
    staged: [],
    unstaged: [],
    untracked: []
  };
  const order: { list: (typeof CHANGE_LISTS)[number]; file: ChangedFile }[] = [];
  const longest = Math.max(...CHANGE_LISTS.map((list) => changes[list].length));
  for (let i = 0; i < longest; i++) {
    for (const list of CHANGE_LISTS) {
      if (i < changes[list].length) order.push({ list, file: changes[list][i] });
    }
  }
  const taken = firstThatFit(order, HANDOFF_FILE_LIMIT, BYTES.changes);
  for (const { list, file } of taken) kept[list].push(file);
  noteCut(limits, "files", taken.length, order.length, "git status lists the rest");
  return kept;
}

async function readWorkTree(request: Request, limits: string[]): Promise<Changes> {
  if (request.repo.bare) throw new Error("A bare repository has no work tree");
  const changes = await readChanges(request.git, request.partial);
  if (changes.untracked.some((file) => file.path.endsWith("/"))) {
    limits.push("an untracked folder counts as one file; what it holds is not listed");
  }
  return shareChanges(changes, limits);
}

async function readStashList({ git }: Request, limits: string[]): Promise<HandoffStashes> {
  // Its own note has no total, so it is replaced below.
  const stashes = await readStashes(git, []);
  const total =
    stashes.length < STASH_LIMIT
      ? stashes.length
      : Number(await git(["rev-list", "--walk-reflogs", "--count", "refs/stash", "--"]));
  const list = firstThatFit(stashes, STASH_LIMIT, BYTES.stashes);
  noteCut(limits, "stashes", list.length, total, "git stash list has the rest");
  return { total, list };
}

/** Would merging the base into HEAD conflict: what `ggl conflicts <base>` answers. */
async function readConflicts(
  request: Request,
  ends: Ends,
  limits: string[]
): Promise<HandoffConflicts> {
  const { context, repo, git, shallow } = request;
  const { status, reason, files } = await outcomeOf(context, repo.root, "merge", {
    git,
    head: ends.head,
    revision: ends.base,
    version: await request.readVersion(git),
    shallow,
    limits
  });
  if (status === "capped") throw new Error("a merge has no steps to cap");
  limits.push(
    "commits only, and a real merge can differ: its options and strategy are not applied"
  );
  const list = firstThatFit(files, HANDOFF_CONFLICT_LIMIT, BYTES.conflicts);
  noteCut(limits, "files", list.length, files.length, "ggl conflicts <base> lists more");
  return { status, reason, total: files.length, files: list };
}

// ---- The package ----------------------------------------------------------------

/** Reads one part under its name: its limits and its failure carry it. */
async function part<T>(
  name: string,
  limits: string[],
  read: (own: string[]) => T | Promise<T>
): Promise<Section<T>> {
  const own: string[] = [];
  const answer = await attempt(name, limits, () => read(own));
  limits.push(...own.map((limit) => `${name}: ${limit}`));
  return answer;
}

async function handoff(
  sources: HandoffSources,
  context: CommandContext,
  input: CommandInput
): Promise<Answer> {
  const { repo, git: plain } = await openTrustedRepo(context, input.repo);
  const git = remembering(sources.wrapGit?.(plain) ?? plain);
  const limits: string[] = [];
  const notes: string[] = [];
  const purpose = purposeOf(String(input.purpose), notes);
  // A base that was asked for and is not one is bad input, not a part that failed.
  const asked =
    typeof input.base === "string"
      ? { ...(await sideOf(git, input.base)), chosenBy: "--base" }
      : null;

  const shallow = await part("repository", limits, () => isShallow(git));
  if (shallow === true) notes.push("shallow clone: older history is missing");
  const partial = await part("repository", limits, () => isPartialClone(git));
  if (partial === true) {
    notes.push("partial clone: missing objects were not fetched; renames are not detected");
  }
  notes.push(
    "file contents are not part of the package",
    "unfinished work: this worktree only; submodule work trees and other worktrees were not looked into"
  );
  const request: Request = {
    context,
    repo,
    git,
    readVersion: sources.readVersion ?? readGitVersion,
    shallow: shallow === true,
    partial: partial !== false
  };

  const head = await part("head", limits, () => readHead(git));
  const refs = readRemoteRefs(git);
  // Its readers report a failure; this only keeps one nobody reached from ending the process.
  refs.catch(() => undefined);
  const base = await part("base", limits, async () => asked ?? defaultBase(await refs));
  if (!failed(head) && !failed(base)) {
    if (head.detached) notes.push("head: detached, so no branch keeps these commits");
    else if (base.ref === `refs/heads/${head.branch}`) {
      notes.push("base: it is the checked-out branch itself, so nothing lies between them");
    }
  }
  const [commits, files, onlyHere, operation, changes, stashes, conflicts] = await Promise.all([
    part("commits", limits, (own) => readRange(request, endsOf(head, base), own)),
    part("files", limits, (own) => readRangeFiles(request, endsOf(head, base), own)),
    part("unfinished work (only here)", limits, () => readOnlyHere(request, head, refs)),
    part("unfinished work (operation)", limits, () => readOperation(repo.gitDir)),
    part("unfinished work (changes)", limits, (own) => readWorkTree(request, own)),
    part("unfinished work (stashes)", limits, (own) => readStashList(request, own)),
    part("conflicts", limits, (own) => readConflicts(request, endsOf(head, base), own))
  ]);
  const data: HandoffData = {
    purpose,
    head,
    base,
    commits,
    files,
    unfinished: { note: UNCOMMITTED_NOTE, onlyHere, operation, changes, stashes },
    conflicts
  };
  return {
    repo: { root: repo.root, commonDir: repo.commonDir },
    data,
    // Parts finish in any order; sorted, the same state gives the same answer.
    limits: [...notes, ...limits.sort()]
  };
}

// ---- Text ----------------------------------------------------------------------

/**
 * Repository text or the caller's for a line of its own. Long runs of spaces are
 * named, since they would let a terminal wrap what follows to the left edge.
 */
function shown(value: string): string {
  return printable(value.replace(/[\u2028\u2029]/g, "\uFFFD")).replace(
    /\p{Zs}{3,}/gu,
    (run) => `[${run.length} spaces]`
  );
}

/** Every line of the purpose starts with a mark, also where a long one is wrapped. */
function purposeLines(purpose: Purpose): string[] {
  return purpose.text.split(/\r?\n/).flatMap((line) => {
    const characters = Array.from(shown(line));
    const rows: string[] = [];
    for (let i = 0; i === 0 || i < characters.length; i += PURPOSE_COLUMNS) {
      rows.push(`  | ${characters.slice(i, i + PURPOSE_COLUMNS).join("")}`);
    }
    return rows;
  });
}

function section<T>(value: Section<T>, lines: (value: T) => string[]): string[] {
  return failed(value) ? [`  not read: ${shown(value.error)}`] : lines(value);
}

/** A commit can record any number, also one that is past every date. */
function time(seconds: number): string {
  const date = new Date(seconds * 1000);
  return Number.isNaN(date.getTime()) ? "unknown time" : date.toISOString();
}

function baseLines(data: HandoffData): string[] {
  return [
    ...section(data.head, (head) => [
      head.branch === null
        ? `  HEAD: detached at ${head.oid ?? "nothing"}`
        : `  branch: ${shown(head.branch)} at ${head.oid ?? "no commits yet"}`
    ]),
    ...section(data.base, (base) => [
      `  base: ${shown(base.name)} (${base.oid})`,
      `  chosen by: ${shown(base.chosenBy)}`
    ])
  ];
}

function commitLines({ ahead, behind, list }: HandoffCommits): string[] {
  return [
    `  ${ahead} not in the base, ${behind} only in the base`,
    ...list.map((commit) => {
      const marks = [commit.merge ? "merge" : null, commit.onlyHere ? "only here" : null]
        .filter((mark) => mark !== null)
        .join(", ");
      const note = marks === "" ? "" : ` (${marks})`;
      return `  ${commit.oid} ${time(commit.time)} ${shown(commit.author)}: ${shown(commit.subject)}${note}`;
    })
  ];
}

function fileLines(files: HandoffFiles): string[] {
  return [
    `  ${files.total} changed since ${files.since}, +${files.additions} -${files.deletions}`,
    ...files.list.map((file) => {
      const counts = file.additions === null ? "binary" : `+${file.additions} -${file.deletions}`;
      const from = file.from === undefined ? "" : ` (from ${shown(file.from)})`;
      return `  ${file.status} ${counts} ${shown(file.path)}${from}`;
    })
  ];
}

function onlyHereLines(only: OnlyHere): string[] {
  return [
    `  commits of HEAD on no remote-tracking branch, so only here: ${only.commits}`,
    `  ${only.note}; last fetch: ${only.lastFetch ?? "unknown"}`
  ];
}

function operationLines(operation: Operation | null): string[] {
  if (operation === null) return ["  operation in progress: none"];
  const parts = [
    operation.step === undefined ? "" : `step ${shown(operation.step)}`,
    operation.branch === undefined ? "" : `branch ${shown(operation.branch)}`,
    operation.onto === undefined ? "" : `onto ${operation.onto}`
  ].filter(Boolean);
  return [`  operation in progress: ${[operation.kind, ...parts].join(", ")}`];
}

function changeLines(changes: Changes): string[] {
  const { counts } = changes;
  return [
    `  ${counts.staged} staged, ${counts.unstaged} unstaged, ${counts.untracked} untracked, ${counts.conflicted} conflicted`,
    ...CHANGE_LISTS.flatMap((list) =>
      changes[list].map((file) => {
        const from = file.from === undefined ? "" : ` (from ${shown(file.from)})`;
        return `  ${list} ${file.status} ${shown(file.path)}${from}`;
      })
    )
  ];
}

function stashLines({ total, list }: HandoffStashes): string[] {
  return [
    `  stashes: ${total}`,
    ...list.map(
      (stash) => `  stash@{${stash.index}} ${stash.oid} ${time(stash.time)} ${shown(stash.message)}`
    )
  ];
}

const CONFLICT_HEADLINES: Readonly<Record<HandoffConflicts["status"], string>> = {
  clean: "no conflicts when the base is merged into HEAD (commits only)",
  conflict: "merging the base into HEAD conflicts",
  unavailable: "unknown whether it conflicts"
};

function conflictLines(conflicts: Section<HandoffConflicts>): string[] {
  if (failed(conflicts)) return [`  unknown whether it conflicts: ${shown(conflicts.error)}`];
  const reason = conflicts.reason === null ? "" : `: ${shown(conflicts.reason)}`;
  return [
    `  ${CONFLICT_HEADLINES[conflicts.status]}${reason}`,
    ...conflicts.files.map((file) => `  ${shown(file.path)}: ${file.kinds.join(", ")}`)
  ];
}

function text(value: unknown): string[] {
  const data = value as HandoffData;
  const { unfinished } = data;
  return [
    `== purpose: ${data.purpose.note} ==`,
    ...purposeLines(data.purpose),
    "== base ==",
    ...baseLines(data),
    "== commits ==",
    ...section(data.commits, commitLines),
    "== files ==",
    ...section(data.files, fileLines),
    "== unfinished work ==",
    `  ${unfinished.note}`,
    ...section(unfinished.onlyHere, onlyHereLines),
    ...section(unfinished.operation, operationLines),
    ...section(unfinished.changes, changeLines),
    ...section(unfinished.stashes, stashLines),
    "== conflicts ==",
    ...conflictLines(data.conflicts)
  ];
}

export function createHandoffCommand(sources: HandoffSources = {}): Command {
  return {
    name: "handoff",
    summary:
      "One package for whoever takes over: purpose, base, commits, files, unfinished work, conflicts",
    input: {
      repo: { type: "string", description: "A folder of the repository (default: here)" },
      purpose: {
        type: "string",
        description: `Required: what the work is for, in your words (${PURPOSE_LIMIT} characters are kept)`
      },
      base: {
        type: "string",
        description: "What the work builds on (default: the default branch a remote records)"
      }
    },
    mcp: true,
    validate(input) {
      if (typeof input.purpose !== "string" || /^[\s\p{Cc}\p{Cf}]*$/u.test(input.purpose)) {
        throw new AgentError("bad_input", "handoff needs a purpose.");
      }
      if (typeof input.base === "string" && input.base.startsWith("-")) {
        throw new AgentError("bad_input", "A revision can't begin with a dash.");
      }
    },
    run: (context, input) => handoff(sources, context, input),
    text
  };
}

export const handoffCommand = createHandoffCommand();
