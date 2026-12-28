// SPDX-License-Identifier: AGPL-3.0-or-later

import { askWindows } from "../channel/client";
import { openTrustedRepo } from "../diffSummary";
import { AgentError, type Answer, printable } from "../envelope";
import type { Command, CommandContext, CommandInput } from "./types";

export type WindowData = {
  /** The windows that have the repository open. */
  windows: { version: string; folders: string[] }[];
  /** Windows that answered and don't have it open. */
  otherWindows: number;
};

function counted(count: number, one: string, many: string): string[] {
  if (count === 0) return [];
  return [count === 1 ? `1 window ${one}` : `${count} windows ${many}`];
}

/** Why a window may be open although none was found. */
function notFound(passedOver: number): string[] {
  const reasons =
    "crashed, run as administrator, or not visible from this sandbox, container or computer";
  return [
    ...counted(passedOver, `was passed over: ${reasons}`, `were passed over: ${reasons}`),
    "only windows on this system with git-graph-libre.agentTools.enabled on can be found"
  ];
}

async function status(context: CommandContext, input: CommandInput): Promise<Answer> {
  const { repo } = await openTrustedRepo(context, input.repo);
  const found = await askWindows({ request: "status", commonDir: repo.commonDir });
  const open = found.answers.filter((answer) => answer.folders.length > 0);
  const data: WindowData = {
    windows: open.map(({ version, folders }) => ({ version, folders })),
    otherWindows: found.answers.length - open.length
  };
  const limits = [
    ...counted(found.silent, "did not answer", "did not answer"),
    ...counted(
      found.otherVersion,
      "is registered by another version of the extension; reload it",
      "are registered by another version of the extension; reload them"
    ),
    ...counted(found.notAsked, "was not asked", "were not asked"),
    ...open
      .filter(({ folders, total }) => total > folders.length)
      .map(({ folders, total }) => `folders: ${folders.length} of ${total} shown`),
    ...(open.length === 0 ? notFound(found.passedOver) : [])
  ];
  return { repo: { root: repo.root, commonDir: repo.commonDir }, data, limits };
}

export const windowCommand: Command = {
  name: "window",
  summary: "Whether an open VS Code window has this repository open",
  input: {
    action: { type: "string", description: "What to ask: status (the default and only one)" },
    repo: { type: "string", description: "A folder of the repository (default: here)" }
  },
  positional: "action",
  mcp: true,
  validate(input) {
    if (input.action !== undefined && input.action !== "status") {
      throw new AgentError("bad_input", "window knows only: status");
    }
  },
  run: status,
  text(data) {
    const { windows, otherWindows } = data as WindowData;
    const others = otherWindows === 0 ? [] : [`windows without this repository: ${otherWindows}`];
    if (windows.length === 0) return ["window: none has this repository open", ...others];
    return [
      ...windows.flatMap(({ version, folders }) => [
        `window: Git Graph Libre ${printable(version)}`,
        ...folders.map((folder) => `  open: ${printable(folder)}`)
      ]),
      ...others
    ];
  }
};
