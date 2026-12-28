// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * Sends a rebase plan to the one window that has the worktree open, where the
 * rebase editor shows it. A person starts it there or closes it; this command
 * starts nothing and does not wait for them.
 */

import * as fs from "node:fs";
import * as path from "node:path";

import { type TodoEntry, validateTodo } from "@/backend/rebase/todo";

import { askWindows, type Survey, sendProposal } from "../channel/client";
import type { StatusAnswer } from "../channel/protocol";
import { openTrustedRepo, resolveCommit } from "../diffSummary";
import { AgentError, type Answer, printable } from "../envelope";
import { type AgentGit, readOptional } from "../git";
import {
  type Base,
  MAX_ENTRIES,
  parseEntries,
  type RebaseProposal,
  readPlace,
  rejectionText
} from "../proposal";
import type { AgentRepo } from "../repo";
import type { Command, CommandContext, CommandInput } from "./types";
import { notFound, REFUSAL_TEXTS, unheard } from "./windowNotes";

export type ProposalData = {
  /** For `ggl window proposal --id`. */
  proposal: string;
  /** The person sees it. Nothing has been started. */
  state: "shown";
  worktree: string;
  /** Full ref name, or null for a detached HEAD. */
  branch: string | null;
  head: string;
  /** Null for the whole history. */
  base: string | null;
  commits: number;
  uncommittedChanges: boolean;
};

/** No plan needs more: the window's answer for one is far smaller than this. */
const ENTRIES_LIMIT_BYTES = 1024 * 1024;

function parseEntriesText(text: string): TodoEntry[] {
  if (Buffer.byteLength(text, "utf8") > ENTRIES_LIMIT_BYTES) {
    throw new AgentError("bad_input", "The entries are too long.");
  }
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    throw new AgentError("bad_input", "The entries are not valid JSON.");
  }
  const entries = parseEntries(value);
  if (typeof entries === "string") throw new AgentError("bad_input", entries);
  return entries;
}

function readEntries(input: CommandInput): TodoEntry[] {
  return parseEntriesText(String(input.entries));
}

/**
 * The text of a file or of standard input. Windows programs start one with a
 * byte order mark, and Windows PowerShell 5.1 writes a file as UTF-16.
 */
function decodeEntries(bytes: Buffer): string {
  const [first, second] = bytes;
  try {
    if (first === 0xfe && second === 0xff) return decodeEntries(Buffer.from(bytes).swap16());
    const encoding = first === 0xff && second === 0xfe ? "utf-16le" : "utf-8";
    return new TextDecoder(encoding, { fatal: true }).decode(bytes);
  } catch {
    throw new AgentError("bad_input", "The entries are neither UTF-8 nor UTF-16 text.");
  }
}

/**
 * The plan from wherever it was given. A long plan does not survive a
 * Windows command line: `ggl.cmd` from PowerShell loses the JSON quotes
 * and `cmd` limits the length, so a file or standard input (`-`) is the
 * way to hand one over there.
 */
async function resolveEntries(context: CommandContext, input: CommandInput): Promise<TodoEntry[]> {
  if (input.entries !== undefined && input.entries !== "-") return readEntries(input);
  const file = input.entries === "-" ? "-" : input["entries-file"];
  if (file === "-") {
    if (context.readStdin === undefined) {
      throw new AgentError("bad_input", "Standard input is not available here.");
    }
    return parseEntriesText(decodeEntries(await context.readStdin()));
  }
  let bytes: Buffer;
  try {
    const full = path.resolve(context.cwd, String(file));
    if (fs.statSync(full).size > ENTRIES_LIMIT_BYTES) {
      throw new AgentError("bad_input", "The entries are too long.");
    }
    bytes = fs.readFileSync(full);
  } catch (error: unknown) {
    if (error instanceof AgentError) throw error;
    throw new AgentError("bad_input", "The entries file could not be read.");
  }
  return parseEntriesText(decodeEntries(bytes));
}

async function readBase(git: AgentGit, revision: unknown): Promise<Base> {
  if (typeof revision !== "string") return { commit: null, ref: null };
  const commit = await resolveCommit(git, revision);
  const named = await readOptional(git, [
    "rev-parse",
    "--symbolic-full-name",
    "--verify",
    "--quiet",
    "--end-of-options",
    revision
  ]);
  const ref = named?.trim() || null;
  // A name that a branch and a tag share can stand for the other of the two.
  const same = ref !== null && (await resolveCommit(git, ref)) === commit;
  return { commit, ref: same ? ref : null };
}

type RangeCommit = { hash: string; parents: string[] };

/** The commits the plan has to name, oldest first. */
async function readRange(git: AgentGit, base: string | null, head: string): Promise<RangeCommit[]> {
  const output = await git([
    "rev-list",
    "--topo-order",
    "--reverse",
    "--parents",
    `--max-count=${MAX_ENTRIES + 1}`,
    "--end-of-options",
    base === null ? head : `${base}..${head}`,
    "--"
  ]);
  const commits = output
    .split("\n")
    .filter((line) => line !== "")
    .map((line) => {
      const [hash, ...parents] = line.trim().split(" ");
      return { hash, parents };
    });
  if (commits.length === 0) {
    throw new AgentError("bad_input", "There are no commits after the base.");
  }
  if (commits.length > MAX_ENTRIES) {
    throw new AgentError("bad_input", `A plan can have at most ${MAX_ENTRIES} commits.`);
  }
  return commits;
}

/** Whether it would only pick a straight line of commits onto where it already starts. */
function changesNothing(
  entries: readonly TodoEntry[],
  range: readonly RangeCommit[],
  base: string | null
): boolean {
  return entries.every(({ action, hash, message }, index) => {
    const before = index === 0 ? base : range[index - 1].hash;
    const commit = range[index];
    const straight = commit.parents.join() === (before ?? "");
    return action === "pick" && message === undefined && hash === commit.hash && straight;
  });
}

async function buildProposal(
  context: CommandContext,
  repo: AgentRepo,
  git: AgentGit,
  input: CommandInput
): Promise<RebaseProposal> {
  const entries = await resolveEntries(context, input);
  const base = await readBase(git, input.base);
  const { head, branch } = await readPlace(git, base);
  if (head === null) throw new AgentError("bad_input", "There is no commit yet.");
  const range = await readRange(git, base.commit, head);
  const hashes = range.map((commit) => commit.hash);
  const checked = validateTodo(entries, hashes, base.commit ?? "");
  if (!checked.ok) throw new AgentError("bad_input", rejectionText(checked.rejection));
  const parentsByHash = new Map(range.map((commit) => [commit.hash, commit.parents]));
  const keptMerge = entries.find(
    (entry) => entry.action !== "drop" && (parentsByHash.get(entry.hash)?.length ?? 0) > 1
  );
  if (keptMerge !== undefined) {
    throw new AgentError(
      "bad_input",
      `A plan can only drop a merge commit: ${keptMerge.hash} is one, and is a ${keptMerge.action}.`
    );
  }
  if (changesNothing(entries, range, base.commit)) {
    throw new AgentError("bad_input", "This plan changes nothing.");
  }
  const { commonDir, root: worktree } = repo;
  return { commonDir, worktree, head, branch, base: base.commit, baseRef: base.ref, entries };
}

/** The only window that has this worktree open. It is never picked from several. */
function pickWindow(found: Survey<StatusAnswer>, worktree: string): string {
  const matching = found.answers.filter(({ answer }) => answer.worktree);
  const notes = [
    ...unheard(found),
    ...(found.answers.some(({ answer }) => answer.total > 0)
      ? ["another worktree of this repository is open in a window"]
      : notFound(found.passedOver))
  ];
  if (matching.length === 0) {
    throw new AgentError(
      "failed",
      `No open window shows this worktree: ${worktree}. Nothing was sent. (${notes.join("; ")})`
    );
  }
  if (matching.length > 1) {
    throw new AgentError(
      "failed",
      `${matching.length} open windows show this worktree: ${worktree}. Nothing was sent; the person has to close it in all but one.`
    );
  }
  return matching[0].window;
}

async function propose(context: CommandContext, input: CommandInput): Promise<Answer> {
  const { repo, git } = await openTrustedRepo(context, input.repo);
  if (repo.bare) throw new AgentError("bad_input", "A bare repository has no worktree to rebase.");
  const proposal = await buildProposal(context, repo, git, input);
  const { commonDir, worktree, branch, head, base, entries } = proposal;
  const found = await askWindows({ request: "status", commonDir, worktree });
  const reply = await sendProposal(pickWindow(found, worktree), {
    request: "propose-rebase",
    ...proposal
  });
  if (reply === "silent" || reply === "nobody") {
    throw new AgentError(
      "failed",
      "The window did not answer. The plan may still be on its screen; ask the person."
    );
  }
  if ("refused" in reply) {
    throw new AgentError(
      "failed",
      `The window did not show the plan: ${REFUSAL_TEXTS[reply.refused]}.`
    );
  }
  const data: ProposalData = {
    proposal: reply.id,
    state: "shown",
    worktree,
    branch,
    head,
    base,
    commits: entries.length,
    uncommittedChanges: reply.uncommittedChanges
  };
  return { repo: { root: repo.root, commonDir }, data, limits: unheard(found) };
}

export const proposeRebaseCommand: Command = {
  name: "propose-rebase",
  summary:
    "Show a rebase plan to the person in the open VS Code window with this worktree; only they can start it, so the answer never means that it ran",
  input: {
    repo: { type: "string", description: "A folder of the worktree (default: here)" },
    base: { type: "string", description: "The commit or branch to rebase onto; not with root" },
    root: { type: "boolean", description: "Rebase the whole history instead of naming a base" },
    entries: {
      type: "string",
      description: `JSON list with every commit after the base, oldest first, such as [{"action":"reword","hash":"<full ID>","message":"New text"}]; actions: pick, reword, edit, squash, fixup, drop; - reads the list from standard input`
    },
    "entries-file": {
      type: "string",
      description:
        "Read the entries JSON list from this file instead of entries (- for standard input)"
    }
  },
  mcp: true,
  asksPerson: true,
  validate(input) {
    if ((input.base === undefined) === (input.root !== true)) {
      throw new AgentError("bad_input", "Give either base or root.");
    }
    const sources =
      (input.entries === undefined ? 0 : 1) + (input["entries-file"] === undefined ? 0 : 1);
    if (sources !== 1) {
      throw new AgentError("bad_input", "Give entries, or entries-file for a file or -.");
    }
    if (input.entries !== undefined && input.entries !== "-") readEntries(input);
  },
  run: propose,
  text(value) {
    const data = value as ProposalData;
    return [
      `proposal ${data.proposal}: shown to the person. Nothing has been started.`,
      `worktree: ${printable(data.worktree)}`,
      `branch: ${data.branch === null ? "detached HEAD" : printable(data.branch)}`,
      `commits: ${data.commits}, after ${data.base ?? "the start of the history"}`,
      ...(data.uncommittedChanges
        ? ["uncommitted changes: the person has to choose to stash them before they can start"]
        : []),
      `What became of it: ggl window proposal --id ${data.proposal}`
    ];
  }
};
