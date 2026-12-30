// SPDX-License-Identifier: AGPL-3.0-or-later

import { askOutcome, askWindows } from "../channel/client";
import { isProposalId, type OutcomeAnswer, type ProposalState } from "../channel/protocol";
import { openTrustedRepo } from "../diffSummary";
import { AgentError, type Answer, printable } from "../envelope";
import type { Command, CommandContext, CommandInput } from "./types";
import { notFound, startRefusalNote, unheard } from "./windowNotes";

export type WindowData = {
  /** The windows that have the repository open. */
  windows: { version: string; folders: string[]; worktree: boolean }[];
  /** Windows that answered and don't have it open. */
  otherWindows: number;
};

export type OutcomeData = OutcomeAnswer & { proposal: string };

async function status(context: CommandContext, input: CommandInput): Promise<Answer> {
  const { repo } = await openTrustedRepo(context, input.repo);
  const { root, commonDir } = repo;
  const found = await askWindows({ request: "status", commonDir, worktree: root });
  const answers = found.answers.map(({ answer }) => answer);
  const open = answers.filter((answer) => answer.total > 0);
  const data: WindowData = {
    windows: open.map(({ version, folders, worktree }) => ({ version, folders, worktree })),
    otherWindows: answers.length - open.length
  };
  const limits = [
    ...unheard(found),
    ...open
      .filter(({ folders, total }) => total > folders.length)
      .map(({ folders, total }) => `folders: ${folders.length} of ${total} shown`),
    ...(open.length === 0 ? notFound(found.passedOver) : [])
  ];
  return { repo: { root, commonDir }, data, limits };
}

async function outcome(context: CommandContext, input: CommandInput): Promise<Answer> {
  const { repo } = await openTrustedRepo(context, input.repo);
  const { root, commonDir } = repo;
  const id = String(input.id);
  const found = await askOutcome({ request: "proposal", commonDir, id });
  // Every other window says that it doesn't know the number.
  const refused = found.refused.filter((reply) => reply.refused !== "unknown");
  const limits = unheard({ ...found, refused });
  const [first] = found.answers;
  if (first === undefined) {
    const notes = limits.length === 0 ? "" : ` (${limits.join("; ")})`;
    throw new AgentError(
      "failed",
      `No open window remembers this proposal. A reload forgets it, and what was not started then never starts.${notes}`
    );
  }
  const data: OutcomeData = { proposal: id, ...first.answer };
  return { repo: { root, commonDir }, data, limits };
}

const STATE_TEXTS: Readonly<Record<ProposalState, string>> = {
  shown: "on the screen, waiting for the person",
  closed: "closed without starting it; ask the person before you propose it again",
  withdrawn: "taken back, because the agent tools were turned off; nothing was started",
  refused: "the person wanted to start it, but the window refused; nothing was started",
  started: "the person started it, and it is running",
  completed: "the person started it, and it is done",
  autostashConflict:
    "the rebase is done, but the stashed uncommitted changes did not reapply cleanly and are still in the working tree as conflicts; look at the repository",
  stopped: "the person started it, and it has stopped on the way; look at the repository",
  failed: "the person started it, and it failed"
};

export const windowCommand: Command = {
  name: "window",
  summary:
    "Whether an open VS Code window has this repository open, and what became of a proposed rebase, commit or checkpoint",
  input: {
    action: { type: "string", description: "What to ask: status (default) or proposal" },
    repo: { type: "string", description: "A folder of the repository (default: here)" },
    id: {
      type: "string",
      description: "The proposal to ask about, from propose-rebase, propose-commit or checkpoint"
    }
  },
  positional: "action",
  mcp: true,
  validate(input) {
    const { action = "status", id } = input;
    if (action !== "status" && action !== "proposal") {
      throw new AgentError("bad_input", "window knows only: status, proposal");
    }
    if (action === "status" && id !== undefined) {
      throw new AgentError("bad_input", "id belongs to: window proposal");
    }
    if (action === "proposal" && !isProposalId(id)) {
      throw new AgentError(
        "bad_input",
        "window proposal needs the id that propose-rebase, propose-commit or checkpoint gave."
      );
    }
  },
  run: (context, input) =>
    input.action === "proposal" ? outcome(context, input) : status(context, input),
  text(value) {
    if ("proposal" in (value as object)) {
      const { proposal, state, reason, edited, commit } = value as OutcomeData;
      return [
        `proposal ${proposal}: ${STATE_TEXTS[state]}`,
        ...(commit === null ? [] : [`commit: ${commit}`]),
        ...(reason === null ? [] : [`reason: ${startRefusalNote(reason)}`]),
        ...(edited ? ["the person changed the plan first"] : [])
      ];
    }
    const { windows, otherWindows } = value as WindowData;
    const others = otherWindows === 0 ? [] : [`windows without this repository: ${otherWindows}`];
    if (windows.length === 0) return ["window: none has this repository open", ...others];
    return [
      ...windows.flatMap(({ version, folders, worktree }) => [
        `window: Git Graph Libre ${printable(version)}`,
        ...folders.map((folder) => `  open: ${printable(folder)}`),
        ...(worktree ? [] : ["  this worktree is not open there"])
      ]),
      ...others
    ];
  }
};
