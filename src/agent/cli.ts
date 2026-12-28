// SPDX-License-Identifier: AGPL-3.0-or-later

import * as readline from "node:readline";

import { checkInput, commands, findCommand } from "./commands";
import type { Command, CommandContext } from "./commands/types";
import {
  AgentError,
  answerEnvelope,
  type Envelope,
  EXIT_CODES,
  errorEnvelope,
  printable,
  toJson
} from "./envelope";
import { resolveGitBinary } from "./git";
import { serveMcp } from "./mcp";

export type CliStreams = {
  cwd: string;
  out: (text: string) => void;
  err: (text: string) => void;
  isTerminal: boolean;
  ask: (question: string) => Promise<string>;
  /** Standard input as text, for a command that asks for it (a plan from a pipe). */
  readStdin?: () => Promise<string>;
};

type Parsed = { json: boolean; git: string | undefined; input: Record<string, string | boolean> };

/** `--name value`, `--name=value`, boolean `--name`, and the command's one bare argument. */
function parseArguments(command: Command, args: readonly string[]): Parsed {
  const parsed: Parsed = { json: false, git: undefined, input: {} };
  const set = (name: string, value: string | boolean) => {
    if (Object.hasOwn(parsed.input, name)) {
      throw new AgentError("bad_input", `Given twice: ${name}`);
    }
    parsed.input[name] = value;
  };
  for (let i = 0; i < args.length; i++) {
    const argument = args[i];
    if (!argument.startsWith("--")) {
      if (command.positional === undefined) {
        throw new AgentError("bad_input", `Unexpected argument: ${argument}`);
      }
      set(command.positional, argument);
      continue;
    }
    const equals = argument.indexOf("=");
    const name = argument.slice(2, equals === -1 ? undefined : equals);
    const attached = equals === -1 ? undefined : argument.slice(equals + 1);
    if (name === "json" && attached === undefined) {
      parsed.json = true;
      continue;
    }
    const field = Object.hasOwn(command.input, name) ? command.input[name] : undefined;
    if (name !== "git" && field === undefined) {
      throw new AgentError("bad_input", `Unknown option: --${name}`);
    }
    if (field?.type === "boolean") {
      if (attached !== undefined) throw new AgentError("bad_input", `--${name} takes no value.`);
      set(name, true);
      continue;
    }
    const value = attached ?? args[++i];
    if (value === undefined || (attached === undefined && value.startsWith("--"))) {
      throw new AgentError("bad_input", `--${name} needs a value.`);
    }
    if (name === "git") parsed.git = value;
    else set(name, value);
  }
  return parsed;
}

function usage(): string {
  return [
    "Usage: ggl <command> [options]",
    "",
    ...commands.flatMap((command) => [
      `  ${command.name}${command.positional ? ` [${command.positional}]` : ""}  ${command.summary}`,
      ...Object.entries(command.input)
        .filter(([name]) => name !== command.positional)
        .map(([name, field]) => `      --${name}  ${field.description}`)
    ]),
    "  mcp  Serve the same questions to an agent as an MCP server on stdin and stdout",
    "",
    "  --json       print the answer as JSON",
    "  --git <path> the Git program to use (default: GGL_GIT, else git on the path)"
  ].join("\n");
}

function textOutput(command: Command, envelope: Envelope): string {
  const { repo } = envelope;
  return [
    ...(repo === null ? [] : [`repository: ${printable(repo.root)}`]),
    ...command.text(envelope.data),
    ...(envelope.limits.length === 0 ? [] : ["limits:"]),
    ...envelope.limits.map((limit) => `  - ${printable(limit)}`)
  ].join("\n");
}

/** Runs one command line and answers the exit code. */
export async function runCli(argv: readonly string[], streams: CliStreams): Promise<number> {
  const [name, ...rest] = argv;
  if (name === undefined || name === "help" || argv.includes("--help")) {
    streams.out(usage());
    return name === undefined ? EXIT_CODES.bad_input : 0;
  }
  // Known before parsing, so that a bad command line is answered as JSON too.
  let json = rest.includes("--json");
  try {
    const command = findCommand(name);
    const parsed = parseArguments(command, rest);
    json = parsed.json;
    const context: CommandContext = {
      cwd: streams.cwd,
      gitBinary: resolveGitBinary(parsed.git),
      isTerminal: streams.isTerminal,
      ask: streams.ask,
      readStdin: streams.readStdin
    };
    const answer = await command.run(context, checkInput(command, parsed.input));
    const envelope = answerEnvelope(command.name, answer);
    streams.out(json ? toJson(envelope) : textOutput(command, envelope));
    return 0;
  } catch (error: unknown) {
    const envelope = errorEnvelope(name, error);
    if (json) streams.out(toJson(envelope));
    else streams.err(`ggl: ${printable(envelope.error?.message ?? "failed")}`);
    return EXIT_CODES[envelope.error?.code ?? "failed"];
  }
}

export type McpStreams = {
  cwd: string;
  input: NodeJS.ReadableStream;
  out: (text: string) => void;
  err: (text: string) => void;
};

/** `ggl mcp [--git <path>]`: a server, not a question, so not in the registry. */
export async function runMcp(args: readonly string[], streams: McpStreams): Promise<number> {
  try {
    const [first, second] = args;
    let git: string | undefined;
    if (args.length === 2 && first === "--git") git = second;
    else if (args.length === 1 && first.startsWith("--git=")) git = first.slice("--git=".length);
    else if (args.length > 0) throw new AgentError("bad_input", "mcp takes only --git <path>.");
    await serveMcp(streams.input, {
      cwd: streams.cwd,
      gitBinary: resolveGitBinary(git),
      write: streams.out
    });
    return 0;
  } catch (error: unknown) {
    const { error: reason } = errorEnvelope("mcp", error);
    streams.err(`ggl: ${printable(reason?.message ?? "failed")}`);
    return EXIT_CODES[reason?.code ?? "failed"];
  }
}

/** All of standard input as text, up to a size no plan can need. */
function readStdinAll(): Promise<string> {
  const limit = 1024 * 1024;
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    let size = 0;
    process.stdin.on("data", (chunk: Buffer) => {
      size += chunk.length;
      if (size > limit) {
        reject(new AgentError("bad_input", "Standard input is too long."));
        process.stdin.destroy();
        return;
      }
      chunks.push(chunk);
    });
    process.stdin.once("end", () => resolve(Buffer.concat(chunks).toString("utf8")));
    process.stdin.once("error", reject);
  });
}

/** One line typed by the person, or nothing when the input ends first. */
function askOnTerminal(question: string): Promise<string> {
  const terminal = readline.createInterface({ input: process.stdin, output: process.stderr });
  return new Promise((resolve) => {
    terminal.once("close", () => resolve(""));
    terminal.question(question, (answer) => {
      resolve(answer);
      terminal.close();
    });
  });
}

// True in the built bundle only; tests import `runCli` instead.
if (typeof module !== "undefined" && require.main === module) {
  const argv = process.argv.slice(2);
  const streams = {
    cwd: process.cwd(),
    out: (text: string) => {
      process.stdout.write(`${text}\n`);
    },
    err: (text: string) => {
      process.stderr.write(`${text}\n`);
    }
  };
  let answered: Promise<number>;
  if (argv[0] === "mcp" && !argv.includes("--help")) {
    // The client is gone when it no longer reads; there is nothing left to do.
    process.stdout.on("error", () => process.exit(0));
    answered = runMcp(argv.slice(1), { ...streams, input: process.stdin });
  } else {
    answered = runCli(argv, {
      ...streams,
      isTerminal: process.stdin.isTTY === true,
      ask: askOnTerminal,
      readStdin: readStdinAll
    });
  }
  void answered.then((code) => {
    // Not `process.exit`: that can cut off output still being written to a pipe.
    process.exitCode = code;
  });
}
