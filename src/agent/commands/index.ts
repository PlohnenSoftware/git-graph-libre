// SPDX-License-Identifier: AGPL-3.0-or-later

import { AgentError } from "../envelope";
import { ancestryCommand } from "./ancestry";
import { createBatchCommand } from "./batch";
import { briefCommand } from "./brief";
import { changesCommand } from "./changes";
import { checkCommand } from "./check";
import { checkpointCommand } from "./checkpoint";
import { conflictPacketCommand } from "./conflictPacket";
import { conflictsCommand } from "./conflicts";
import { contributionCommand } from "./contribution";
import { diffCommand } from "./diff";
import { handoffCommand } from "./handoff";
import { createInstructionsCommand } from "./instructions";
import { lostCommand } from "./lost";
import { overlapCommand } from "./overlap";
import { policyCommand } from "./policy";
import { proposeCommitCommand } from "./proposeCommit";
import { proposeRebaseCommand } from "./proposeRebase";
import { searchCommand } from "./search";
import { showCommand } from "./show";
import { trustCommand } from "./trust";
import type { Command, CommandInput } from "./types";
import { whyCommand } from "./why";
import { windowCommand } from "./window";

/** The command line and the MCP tool list are both built from this list. */
export const commands: readonly Command[] = [
  briefCommand,
  diffCommand,
  showCommand,
  createBatchCommand({ find: findCommand, check: checkInput }),
  conflictPacketCommand,
  conflictsCommand,
  overlapCommand,
  ancestryCommand,
  contributionCommand,
  handoffCommand,
  changesCommand,
  searchCommand,
  whyCommand,
  lostCommand,
  checkCommand,
  windowCommand,
  proposeRebaseCommand,
  proposeCommitCommand,
  checkpointCommand,
  trustCommand,
  policyCommand,
  createInstructionsCommand(() => commands)
];

export function findCommand(name: string): Command {
  const command = commands.find((candidate) => candidate.name === name);
  if (command === undefined) throw new AgentError("bad_input", `Unknown command: ${name}`);
  return command;
}

/** Refuses unknown fields and values of the wrong type, at runtime. */
export function checkInput(command: Command, raw: unknown): CommandInput {
  if (typeof raw !== "object" || raw === null || Array.isArray(raw)) {
    throw new AgentError("bad_input", "The input must be an object.");
  }
  for (const [name, value] of Object.entries(raw)) {
    const field = Object.hasOwn(command.input, name) ? command.input[name] : undefined;
    if (field === undefined) throw new AgentError("bad_input", `Unknown field: ${name}`);
    const typed = typeof value === field.type;
    if (!typed || (typeof value === "string" && (value === "" || value.includes("\0")))) {
      throw new AgentError("bad_input", `Not a valid value for ${name}.`);
    }
  }
  const input = raw as CommandInput;
  command.validate(input);
  return input;
}
