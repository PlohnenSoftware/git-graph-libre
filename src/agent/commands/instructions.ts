// SPDX-License-Identifier: AGPL-3.0-or-later

import { instructionLines, type ListedCommand, skillLines } from "../instructions";
import type { Command } from "./types";

type InstructionsData = { lines: string[] };

/**
 * `ggl instructions`: prints the section and writes nothing. The registry's
 * list is handed in so that the two files do not import each other.
 */
export function createInstructionsCommand(list: () => readonly ListedCommand[]): Command {
  return {
    name: "instructions",
    summary: "Print a section about ggl for AGENTS.md or a skill",
    input: {
      skill: { type: "boolean", description: "Add the header of a new SKILL.md file" }
    },
    mcp: false,
    validate: () => undefined,
    run: async (_context, input) => {
      const lines = input.skill === true ? skillLines(list()) : instructionLines(list());
      const data: InstructionsData = { lines };
      return { repo: null, data, limits: [] };
    },
    text: (data) => (data as InstructionsData).lines
  };
}
