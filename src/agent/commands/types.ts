// SPDX-License-Identifier: AGPL-3.0-or-later

import type { Answer } from "../envelope";

export type CommandContext = {
  /** The folder a path is relative to, and the default repository. */
  cwd: string;
  /** Absolute path of the Git program. */
  gitBinary: string;
  /** Whether a person can type an answer. */
  isTerminal: boolean;
  ask: (question: string) => Promise<string>;
  /** The command line's standard input as text; the MCP server has none to give. */
  readStdin?: () => Promise<string>;
};

export type InputField = { type: "string" | "boolean"; description: string };

export type CommandInput = Readonly<Record<string, string | boolean | undefined>>;

export type Command = {
  name: string;
  summary: string;
  /** The fields the command accepts; anything else is refused. */
  input: Readonly<Record<string, InputField>>;
  /** The field a bare argument on the command line fills, if any. */
  positional?: string;
  /** Whether an MCP client may call it. Trust is never given over MCP. */
  mcp: boolean;
  /** It puts something in front of a person, so it is no plain read. */
  asksPerson?: boolean;
  /** Checks what the fields mean together; their names and types are checked before. */
  validate: (input: CommandInput) => void;
  run: (context: CommandContext, input: CommandInput) => Promise<Answer>;
  /** The answer's data as short text, with the same facts as the JSON. */
  text: (data: unknown) => string[];
};
