// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * Lists the checkpoints of a repository, and asks the window that has the
 * worktree open to save or restore one. A person clicks there or doesn't; this
 * command writes nothing and does not wait for them.
 */

import {
  type CheckpointInfo,
  isCheckpointId,
  isLabel,
  LABEL_CHARS
} from "@/backend/checkpoint/format";
import { createCheckpointGit } from "@/backend/checkpoint/git";
import { worktreeOf } from "@/backend/checkpoint/store";
import { loadCheckpoints } from "@/backend/queries/checkpoints";

import { askWindows, sendProposal } from "../channel/client";
import type { CheckpointRequest } from "../channel/protocol";
import { openTrustedRepo } from "../diffSummary";
import { AgentError, type Answer, printable } from "../envelope";
import { GIT_TIMEOUT_MS } from "../git";
import type { Command, CommandContext, CommandInput } from "./types";
import { pickWindow, REFUSAL_TEXTS, unheard } from "./windowNotes";

/** The most checkpoints in one answer, the newest first. */
export const LISTED = 50;

type Listed = Omit<CheckpointInfo, "schema" | "worktree" | "folder"> & {
  /** Only these can be restored here. */
  thisWorktree: boolean;
};

export type CheckpointListData = {
  checkpoints: Listed[];
  /** Refs that hold no checkpoint, or one that can't be read. */
  damaged: string[];
};

export type CheckpointShownData = {
  /** For `ggl window proposal --id`, and the ID of the checkpoint that a click makes. */
  proposal: string;
  /** The person has been told. Nothing has been saved or restored. */
  state: "shown";
  action: "save" | "restore";
  worktree: string;
};

const actionOf = (input: CommandInput) => String(input.action ?? "list");

async function list(context: CommandContext, input: CommandInput): Promise<Answer> {
  const { repo } = await openTrustedRepo(context, input.repo);
  const { root, commonDir } = repo;
  const git = createCheckpointGit({
    folders: repo,
    binary: context.gitBinary,
    timeoutMs: GIT_TIMEOUT_MS
  });
  const { checkpoints, damaged } = await loadCheckpoints(git);
  const here = worktreeOf(repo);
  const listed = checkpoints.slice(0, LISTED).map(({ info }): Listed => {
    const { schema: _schema, worktree, folder, ...shown } = info;
    return { ...shown, thisWorktree: worktree === here.worktree && folder === here.folder };
  });
  const data: CheckpointListData = {
    checkpoints: listed,
    damaged: damaged.slice(0, LISTED).map(({ id }) => id)
  };
  const limits = [
    ...(checkpoints.length > LISTED
      ? [`checkpoints: ${LISTED} of ${checkpoints.length} shown`]
      : []),
    ...(damaged.length > LISTED ? [`damaged: ${LISTED} of ${damaged.length} shown`] : [])
  ];
  return { repo: { root, commonDir }, data, limits };
}

async function ask(context: CommandContext, input: CommandInput): Promise<Answer> {
  const { repo } = await openTrustedRepo(context, input.repo);
  if (repo.bare) throw new AgentError("bad_input", "A bare repository has no worktree.");
  const { root, commonDir } = repo;
  const place = { commonDir, worktree: root };
  const action = input.action === "save" ? "save" : "restore";
  const request: CheckpointRequest =
    action === "save"
      ? { request: "save-checkpoint", ...place, label: (input.label as string) ?? null }
      : { request: "restore-checkpoint", ...place, id: String(input.id) };
  const found = await askWindows({ request: "status", ...place });
  const reply = await sendProposal(pickWindow(found, root), request);
  if (reply === "silent" || reply === "nobody") {
    throw new AgentError(
      "failed",
      "The window did not answer. The question may still be on its screen; ask the person."
    );
  }
  if ("refused" in reply) {
    throw new AgentError(
      "failed",
      `The window did not ask the person: ${REFUSAL_TEXTS[reply.refused]}.`
    );
  }
  const data: CheckpointShownData = {
    proposal: reply.id,
    state: "shown",
    action,
    worktree: root
  };
  return { repo: { root, commonDir }, data, limits: unheard(found) };
}

function listedText(item: Listed): string[] {
  const { id, createdAt, label, origin, staged, unstaged, untracked, branch, head } = item;
  const by = origin === "restore" ? "saved before a restore" : `saved for the ${origin}`;
  const on = branch === null ? `detached HEAD ${head ?? ""}` : branch.replace("refs/heads/", "");
  return [
    `${id} ${createdAt} ${label === null ? by : `${printable(label)} (${by})`}`,
    `  ${staged} staged, ${unstaged} unstaged, ${untracked} untracked on ${printable(on)}`,
    ...(item.thisWorktree ? [] : ["  of another worktree"])
  ];
}

export const checkpointCommand: Command = {
  name: "checkpoint",
  summary:
    "List saved checkpoints of uncommitted work, or ask the person in the open VS Code window to save or restore one; only their click does it, so the answer never means that it was done",
  input: {
    action: { type: "string", description: "What to do: list (default), save or restore" },
    repo: { type: "string", description: "A folder of the worktree (default: here)" },
    label: {
      type: "string",
      description: `For save: what it is for, in one line of at most ${LABEL_CHARS} characters`
    },
    id: { type: "string", description: "For restore: the checkpoint, from the list" }
  },
  positional: "action",
  mcp: true,
  asksPerson: true,
  validate(input) {
    const action = actionOf(input);
    if (!["list", "save", "restore"].includes(action)) {
      throw new AgentError("bad_input", "checkpoint knows only: list, save, restore");
    }
    if (input.label !== undefined && action !== "save") {
      throw new AgentError("bad_input", "label belongs to: checkpoint save");
    }
    if (input.label !== undefined && !isLabel(input.label)) {
      throw new AgentError(
        "bad_input",
        `label is one line of at most ${LABEL_CHARS} characters, without hidden ones.`
      );
    }
    if (input.id !== undefined && action !== "restore") {
      throw new AgentError("bad_input", "id belongs to: checkpoint restore");
    }
    if (action === "restore" && !isCheckpointId(input.id)) {
      throw new AgentError("bad_input", "checkpoint restore needs the id of one from the list.");
    }
  },
  run: (context, input) =>
    actionOf(input) === "list" ? list(context, input) : ask(context, input),
  text(value) {
    if ("proposal" in (value as object)) {
      const { proposal, action, worktree } = value as CheckpointShownData;
      return [
        `proposal ${proposal}: the person has been asked. Nothing has been ${action}d.`,
        `worktree: ${printable(worktree)}`,
        action === "save"
          ? "If they save it, the checkpoint has this ID."
          : "If they restore it, what is there now is saved with this ID first.",
        `What became of it: ggl window proposal --id ${proposal}`
      ];
    }
    const { checkpoints, damaged } = value as CheckpointListData;
    return [
      ...(checkpoints.length === 0 ? ["checkpoints: none"] : checkpoints.flatMap(listedText)),
      ...damaged.map((id) => `${printable(id)} can't be read`)
    ];
  }
};
