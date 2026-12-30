// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * A rebase plan that an agent proposes: entries of `@/backend/rebase/todo` and
 * the place they were made for. `ggl` and the window read the entries with the
 * same strict parser, so nothing but the known verbs and fields gets through:
 * no command, `exec` line, editor, environment or Git option.
 */

import {
  findSquashGroups,
  type TodoAction,
  type TodoEntry,
  type TodoRejection
} from "@/backend/rebase/todo";

import { type AgentGit, readOptional } from "./git";

/** As many as the rebase editor opens without asking about a long range. */
export const MAX_ENTRIES = 500;

const ACTIONS: readonly TodoAction[] = ["pick", "reword", "edit", "squash", "fixup", "drop"];
const FIELDS: readonly string[] = ["action", "hash", "message", "fixupFlag"];
const FULL_HASH = /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/;
/** Git can't store these: NUL, and halves of a character, which have no UTF-8. */
const UNSTORABLE = /\0|\p{Surrogate}/u;

/** What `entries` is over MCP; on the command line it is the same list as JSON text. */
export const entriesSchema = {
  type: "array",
  description:
    "The whole plan: every commit after the base exactly once, in the order to apply, oldest first",
  minItems: 1,
  maxItems: MAX_ENTRIES,
  items: {
    type: "object",
    properties: {
      action: { type: "string", enum: ACTIONS },
      hash: { type: "string", description: "Full commit ID" },
      message: {
        type: "string",
        description: "New message; only for reword, or for the pick that heads a squash group"
      },
      fixupFlag: { type: "string", enum: ["-C"], description: "fixup only: keep its message" }
    },
    required: ["action", "hash"],
    additionalProperties: false
  }
} as const;

export function isFullHash(value: unknown): value is string {
  return typeof value === "string" && FULL_HASH.test(value);
}

/**
 * A full ref name and nothing that Git would read as more than a name. Only
 * the ASCII space is refused as a blank: Git allows other spaces, such as a
 * no-break space, in a branch name, and `\s` would refuse those branches.
 */
export function isFullRef(value: unknown): value is string {
  return (
    typeof value === "string" &&
    /^refs\/[^ ~^:?*[\\\p{Cc}]+$/u.test(value) &&
    !value.includes("..") &&
    !value.includes("@{")
  );
}

function parseEntry(item: unknown): TodoEntry | string {
  if (typeof item !== "object" || item === null || Array.isArray(item)) return "not an object";
  const unknown = Object.keys(item).find((name) => !FIELDS.includes(name));
  if (unknown !== undefined) return `unknown field ${JSON.stringify(unknown)}`;
  const { action, hash, message, fixupFlag } = item as Record<string, unknown>;
  const known = ACTIONS.find((candidate) => candidate === action);
  if (known === undefined) return `the action must be one of: ${ACTIONS.join(", ")}`;
  const id = typeof hash === "string" ? hash.toLowerCase() : hash;
  if (!isFullHash(id)) return "the hash must be a full commit ID";
  if (message !== undefined && (typeof message !== "string" || UNSTORABLE.test(message))) {
    return "the message is not text that Git can store";
  }
  if (fixupFlag !== undefined && (fixupFlag !== "-C" || known !== "fixup")) {
    return "fixupFlag can only be -C, on a fixup";
  }
  return {
    action: known,
    hash: id,
    // As the field shows it, so that what is read is what is stored.
    ...(message === undefined ? {} : { message: message.replace(/\r\n?/g, "\n") }),
    ...(fixupFlag === undefined ? {} : { fixupFlag })
  };
}

/** The rebase applies a message to a reword and to a pick that heads a group, and drops others. */
function findIgnoredMessage(entries: readonly TodoEntry[]): number {
  const heads = new Set(
    findSquashGroups(entries)
      .filter((group) => group.memberIndices.length > 0)
      .map((group) => group.targetIndex)
  );
  return entries.findIndex(
    ({ action, message }, index) =>
      message !== undefined && action !== "reword" && !(action === "pick" && heads.has(index))
  );
}

/** The plan, or what is wrong with it. `validateTodo` then checks it against the commits. */
export function parseEntries(value: unknown): TodoEntry[] | string {
  if (!Array.isArray(value) || value.length === 0 || value.length > MAX_ENTRIES) {
    return `A plan is a list of 1 to ${MAX_ENTRIES} commits.`;
  }
  const entries: TodoEntry[] = [];
  for (const [index, item] of value.entries()) {
    const entry = parseEntry(item);
    if (typeof entry === "string") return `Commit ${index + 1} of the plan: ${entry}.`;
    entries.push(entry);
  }
  const ignored = findIgnoredMessage(entries);
  if (ignored === -1) return entries;
  return `Commit ${ignored + 1} of the plan: a message belongs to a reword, or to the pick that heads a squash group.`;
}

function listed(hashes: readonly string[]): string {
  const shown = hashes.slice(0, 5).join(", ");
  return hashes.length > 5 ? `${shown} and ${hashes.length - 5} more` : shown;
}

/**
 * Whether the plan keeps every commit as it is: each one picked, in the
 * order and on the parent it already has, with no new message. Anything else
 * rewrites history, which is the fact the safety policy judges a rebase by.
 * `range` lists the commits oldest first, as both sides read them.
 */
export function keepsCommits(
  entries: readonly TodoEntry[],
  range: readonly { hash: string; parents: readonly string[] }[],
  base: string | null
): boolean {
  if (entries.length !== range.length) return false;
  return entries.every((entry, index) => {
    const commit = range[index];
    const before = index === 0 ? base : range[index - 1].hash;
    const straight = commit.parents.join() === (before ?? "");
    return (
      entry.action === "pick" &&
      entry.message === undefined &&
      entry.hash === commit.hash &&
      straight
    );
  });
}

/** Why `validateTodo` refused a plan, in words for the agent. */
export function rejectionText(rejection: TodoRejection): string {
  switch (rejection.reason) {
    case "base-is-option":
      return "The base cannot start with a dash.";
    case "empty":
      return "The plan is empty.";
    case "bad-hash":
      return `Not a full commit ID: ${rejection.hash}`;
    case "duplicate-hash":
      return `The plan names a commit twice: ${rejection.hash}`;
    case "first-entry-squash":
      return `The first commit cannot be a ${rejection.action}: there is nothing before it.`;
    case "squash-without-target":
      return `Nothing before this commit is kept that it could go into: ${rejection.hash}`;
    case "range-mismatch":
      return [
        "The plan must name every commit after the base exactly once; use drop to leave one out.",
        ...(rejection.missing.length === 0 ? [] : [`Missing: ${listed(rejection.missing)}.`]),
        ...(rejection.extra.length === 0 ? [] : [`Not in the range: ${listed(rejection.extra)}.`])
      ].join(" ");
    case "empty-message":
      return `The message is empty: ${rejection.hash}`;
  }
}

/** What `ggl` sends. The window compares all of it with what it reads itself. */
export type RebaseProposal = {
  /** The canonical common Git folder, as on the trust list. */
  commonDir: string;
  /** The canonical top folder of the one worktree the plan is for. */
  worktree: string;
  head: string;
  branch: string | null;
  base: string | null;
  baseRef: string | null;
  entries: TodoEntry[];
};

/** What the rebase starts after. No commit means the whole history (`--root`). */
export type Base = {
  commit: string | null;
  /** The full ref the base was named by, if any. It has to stay on the commit. */
  ref: string | null;
};

/** What a plan was made for. If one of these changes, the plan is refused. */
export type Place = {
  head: string | null;
  /** The full name of the checked-out branch, or null for a detached HEAD. */
  branch: string | null;
  base: string | null;
  /** The upstream's ref and commit in one text: it decides which commits count as pushed. */
  upstream: string | null;
};

/** Why a click starts nothing. `gone`: closed, withdrawn, started before, or never shown here. */
export type StartRefusal =
  | "gone"
  | "trust"
  | "policy"
  | "worktree"
  | "operation"
  | "elsewhere"
  | "uncommitted"
  | "plan"
  | "range"
  | keyof Place
  | "failed";

export async function readPlace(git: AgentGit, base: Base): Promise<Place> {
  const read = async (...args: string[]) => (await readOptional(git, args))?.trim() || null;
  const commitOf = (revision: string) =>
    read("rev-parse", "--verify", "--quiet", "--end-of-options", `${revision}^{commit}`);
  const upstreamOf = async (branch: string) => {
    const ref = await read("for-each-ref", "--count=1", "--format=%(upstream)", branch);
    return ref === null ? null : `${ref} ${(await commitOf(ref)) ?? "gone"}`;
  };
  const branch = await read("symbolic-ref", "--quiet", "HEAD");
  const [head, baseNow, upstream] = await Promise.all([
    commitOf("HEAD"),
    base.ref === null ? base.commit : commitOf(base.ref),
    branch === null ? null : upstreamOf(branch)
  ]);
  return { head, branch, base: baseNow, upstream };
}

/** The first thing that is no longer as it was. */
export function changedPlace(before: Place, now: Place): keyof Place | null {
  const names = ["branch", "head", "base", "upstream"] as const;
  return names.find((name) => before[name] !== now[name]) ?? null;
}
