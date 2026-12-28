// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * Is a commit or branch in a target, also when it was rebased, cherry-picked
 * or squashed, and which refs hold it?
 */

import { type Answer, printable } from "../envelope";
import { describeFailure } from "../git";
import {
  allCopied,
  changesNothingItself,
  checkRevisions,
  type History,
  mergeBaseOf,
  openQuestion,
  ownVerdict,
  type Question,
  type ReadVersion,
  readGitVersion,
  readHistory,
  type Side,
  sideText,
  TARGET_INPUT,
  tryContent,
  type Verdict,
  whyUnknown
} from "../targetCheck";
import type { Command, CommandContext, CommandInput } from "./types";

/** Refs listed of each kind. */
export const HOLDER_LIMIT = 50;

export type Holders = { names: string[]; more: number };

export type AncestryData = {
  revision: Side;
  target: Side;
  /** `yes` is about history, `likely` about content. */
  inTarget: Verdict["inTarget"];
  how: "ancestor" | "same patches" | "same content" | null;
  reason: string;
  mergeBase: string | null;
  /** The last commit's own change, when the whole revision is not in the target. */
  lastCommit: Verdict | null;
  commits: { ahead: number; behind: number; copied: number | null } | null;
  /** The refs that hold this exact commit; null for a kind that was not searched. */
  holds: {
    branches: Holders | null;
    remoteBranches: Holders | null;
    tags: Holders | null;
  };
};

type Judged = Pick<AncestryData, "inTarget" | "how" | "reason">;

const unknown = (reason: string): Judged => ({ inTarget: "unknown", how: null, reason });
const no = (reason: string): Judged => ({ inTarget: "no", how: null, reason });

function likely(history: History): Judged {
  const same = allCopied(history) && history.merges === 0;
  return {
    inTarget: "likely",
    how: same ? "same patches" : "same content",
    reason: same
      ? "the target's history lacks commits of it, but each has an equal patch there and merging it would change nothing"
      : "the target's history lacks commits of it, but merging it would change no file there, as after a squash"
  };
}

async function judge(question: Question, history: History): Promise<Judged> {
  const why = whyUnknown(question, history);
  if (why !== null) return unknown(why);
  if (history.ancestor) {
    return { inTarget: "yes", how: "ancestor", reason: "the target's history holds this commit" };
  }
  const trial = await tryContent(question, history);
  const copied = allCopied(history);
  switch (trial.status) {
    case "nothing":
      if (!(copied && history.merges === 0) && (await changesNothingItself(question, history))) {
        return unknown(
          "the target's history lacks commits of it, and its files equal those of the common commit, so there is no change to look for"
        );
      }
      return likely(history);
    case "adds":
      return copied
        ? unknown(
            "each of its commits has an equal patch in the target, but merging it would still change files: a later revert or change, or an equal patch elsewhere"
          )
        : no(
            "the target's history lacks commits of it, and merging it would change files there (it may have arrived and been changed or reverted since)"
          );
    case "conflict":
      return unknown(
        "merging it conflicts, so the target may have changed the same lines before or after it arrived"
      );
    default:
      return unknown(trial.reason ?? "the content could not be compared");
  }
}

function capped(names: string[]): Holders {
  return { names: names.slice(0, HOLDER_LIMIT), more: Math.max(0, names.length - HOLDER_LIMIT) };
}

/** The refs under `prefixes` that hold the commit; null if they can't be searched. */
async function refsHolding(
  { git, revision, limits }: Question,
  kind: string,
  prefixes: readonly string[]
): Promise<string[] | null> {
  try {
    const output = await git([
      "for-each-ref",
      `--contains=${revision.oid}`,
      "--format=%(refname)%09%(symref)",
      ...prefixes
    ]);
    // A symbolic ref such as `origin/HEAD` is a second name, not a branch.
    return output
      .split("\n")
      .filter(Boolean)
      .map((line) => line.split("\t"))
      .filter(([, symref]) => !symref)
      .map(([ref]) => ref);
  } catch (error: unknown) {
    limits.push(`holds ${kind}: not searched: ${describeFailure(error)}`);
    return null;
  }
}

async function holders(question: Question): Promise<AncestryData["holds"]> {
  const { limits } = question;
  limits.push(
    "holds: local branches, remote-tracking branches and tags with this exact commit; copies, squashes, the stash, notes and reflogs were not searched"
  );
  // Tags are searched apart: there can be many, and they must not cost the branches.
  const branches = await refsHolding(question, "branches", ["refs/heads", "refs/remotes"]);
  const tags = await refsHolding(question, "tags", ["refs/tags"]);
  const under = (kind: string, refs: string[] | null, prefix: string): Holders | null => {
    if (refs === null) return null;
    const names = refs
      .filter((ref) => ref.startsWith(prefix))
      .map((ref) => ref.slice(prefix.length));
    if (names.length > HOLDER_LIMIT) {
      limits.push(`holds ${kind}: ${HOLDER_LIMIT} of ${names.length} shown`);
    }
    return capped(names);
  };
  return {
    branches: under("branches", branches, "refs/heads/"),
    remoteBranches: under("remoteBranches", branches, "refs/remotes/"),
    tags: under("tags", tags, "refs/tags/")
  };
}

async function ancestry(
  readVersion: ReadVersion,
  context: CommandContext,
  input: CommandInput
): Promise<Answer> {
  const question = await openQuestion(readVersion, context, input);
  const { repo, revision, target, limits } = question;
  const history = await readHistory(question);
  const judged = await judge(question, history);
  if (judged.inTarget === "yes") {
    limits.push(
      "yes is about history: the target's files need not hold the change, since a merge can have dropped it (merge -s ours) or a later commit reverted it"
    );
  }
  if (judged.inTarget === "likely") {
    limits.push(
      "likely is about content: commits the target lacks go when their branch is deleted, and what it already holds is not checked for a later revert"
    );
  }
  const { ahead = 0 } = history.counts ?? {};
  const askOwn = judged.inTarget !== "likely" && !history.ancestor && ahead > 1;
  const data: AncestryData = {
    revision,
    target,
    ...judged,
    mergeBase: mergeBaseOf(question, history),
    lastCommit:
      askOwn && whyUnknown(question, history) === null ? await ownVerdict(question, history) : null,
    commits:
      history.counts === null ? null : { ...history.counts, copied: history.copied?.size ?? null },
    holds: await holders(question)
  };
  return { repo: { root: repo.root, commonDir: repo.commonDir }, data, limits };
}

function holderLines(holds: AncestryData["holds"]): string[] {
  return Object.entries(holds).map(([kind, found]) => {
    if (found === null) return `${kind}: not searched`;
    const { names, more } = found;
    const rest = more > 0 ? `, ${more} more` : "";
    const list = names.length === 0 ? "none" : names.map(printable).join(", ");
    return `${kind}: ${list}${rest}`;
  });
}

function text(value: unknown): string[] {
  const data = value as AncestryData;
  const { commits, lastCommit } = data;
  const how = data.how === null ? "" : ` (${data.how})`;
  return [
    `is ${sideText(data.revision)} in ${sideText(data.target)}?`,
    `${data.inTarget}${how}: ${printable(data.reason)}`,
    ...(lastCommit === null
      ? []
      : [`last commit alone: ${lastCommit.inTarget}: ${printable(lastCommit.reason)}`]),
    `merge base: ${data.mergeBase ?? "none found"}`,
    ...(commits === null
      ? []
      : [
          `commits: ${commits.ahead} not in the target, ${commits.behind} only in the target` +
            (commits.copied === null ? "" : `, ${commits.copied} with an equal patch there`)
        ]),
    ...holderLines(data.holds)
  ];
}

export function createAncestryCommand(readVersion: ReadVersion = readGitVersion): Command {
  return {
    name: "ancestry",
    summary: "Is a commit or branch in a target, also rebased or squashed, and which refs hold it",
    input: TARGET_INPUT,
    positional: "revision",
    mcp: true,
    validate(input) {
      checkRevisions("ancestry", input);
    },
    run: (context, input) => ancestry(readVersion, context, input),
    text
  };
}

export const ancestryCommand = createAncestryCommand();
