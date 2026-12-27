// SPDX-License-Identifier: AGPL-3.0-or-later

import * as fs from "node:fs";
import * as path from "node:path";

import { ALLOWED_GIT_ENVIRONMENT } from "@/backend/gitClient";
import { GitCommandError, GitTimeoutError, runGitWithTimeout } from "@/backend/utils/gitRunner";

import { AgentError } from "./envelope";

export const GIT_TIMEOUT_MS = 10_000;

/** Of {@link ALLOWED_GIT_ENVIRONMENT}, the variables that say where config is. */
const CONFIG_LOCATIONS = ALLOWED_GIT_ENVIRONMENT.filter((name) => name.startsWith("GIT_CONFIG_"));

const nullDevice = process.platform === "win32" ? "NUL" : "/dev/null";

/** Options before the subcommand that keep a read from starting programs. */
const HARDENED_OPTIONS: readonly string[] = [
  "--no-pager",
  "-c",
  "core.fsmonitor=false",
  "-c",
  `core.hooksPath=${nullDevice}`,
  "-c",
  "log.showSignature=false"
];

const DIFF_COMMANDS: readonly string[] = ["diff", "log", "show"];

/** Every command that can show a diff gets the flags that stop external diff programs. */
export function hardenedArgs(args: readonly string[]): string[] {
  const [command, ...rest] = args;
  if (command === undefined) return [...HARDENED_OPTIONS];
  const noPrograms = DIFF_COMMANDS.includes(command) ? ["--no-ext-diff", "--no-textconv"] : [];
  return [...HARDENED_OPTIONS, command, ...noPrograms, ...rest];
}

/** What {@link hardenedEnvironment} lays over the guarded environment of the runner. */
export function hardenedEnvironment(env: NodeJS.ProcessEnv = process.env): NodeJS.ProcessEnv {
  const removed = Object.keys(env)
    .filter((name) => {
      const key = name.toUpperCase();
      return key.startsWith("GIT_") && !CONFIG_LOCATIONS.includes(key);
    })
    .map((name) => [name, undefined] as const);
  return {
    ...Object.fromEntries(removed),
    GIT_OPTIONAL_LOCKS: "0",
    GIT_TERMINAL_PROMPT: "0",
    GIT_NO_LAZY_FETCH: "1",
    GIT_ALLOW_PROTOCOL: "none",
    LC_ALL: "C"
  };
}

function isFile(candidate: string): boolean {
  try {
    return fs.statSync(candidate).isFile();
  } catch {
    return false;
  }
}

/**
 * The absolute path of the Git program. A bare name is looked up in the
 * absolute entries of `PATH` only: Windows would otherwise try the current
 * folder first, which may be a repository nobody trusts yet.
 */
export function resolveGitBinary(
  requested: string | undefined,
  env: NodeJS.ProcessEnv = process.env,
  platform: NodeJS.Platform = process.platform
): string {
  const name = requested || env.GGL_GIT || "git";
  if (path.isAbsolute(name)) return name;
  if (name.includes("/") || name.includes("\\")) {
    throw new AgentError("bad_input", "The Git program must be an absolute path or a plain name.");
  }
  const file = platform === "win32" && !name.toLowerCase().endsWith(".exe") ? `${name}.exe` : name;
  const found = (env.PATH ?? env.Path ?? "")
    .split(path.delimiter)
    .filter((folder) => path.isAbsolute(folder))
    .map((folder) => path.join(folder, file))
    .find(isFile);
  if (found === undefined) throw new AgentError("failed", `Git was not found: ${name}`);
  return found;
}

/** Runs one read-only Git command in a folder, hardened and with a time limit. */
export type AgentGit = (args: readonly string[]) => Promise<string>;

export function createAgentGit(
  binary: string,
  cwd: string,
  timeoutMs: number = GIT_TIMEOUT_MS
): AgentGit {
  return (args) =>
    runGitWithTimeout({
      label: `agent.${args[0] ?? "git"}`,
      args: hardenedArgs(args),
      repo: cwd,
      binary,
      timeoutMs,
      extraEnv: hardenedEnvironment()
    });
}

/** The answer of a command for which some non-zero exits mean "there is none". */
export async function readOptional(
  git: AgentGit,
  args: readonly string[],
  noneCodes: readonly number[] = [1]
): Promise<string | null> {
  try {
    return await git(args);
  } catch (error: unknown) {
    const code = error instanceof GitCommandError ? error.record.error?.exitCode : null;
    if (typeof code === "number" && noneCodes.includes(code)) return null;
    throw error;
  }
}

/** One line that says why a Git command failed, without the hardening options. */
export function describeFailure(error: unknown): string {
  if (error instanceof GitCommandError) {
    if (error.cause instanceof GitTimeoutError) {
      return `Git did not answer within ${error.cause.timeoutMs} ms`;
    }
    const stderr = error.record.error?.stderr?.trim().split(/\r?\n/, 1)[0];
    if (stderr) return stderr;
    return `Git failed (exit ${error.record.error?.exitCode ?? "unknown"})`;
  }
  return error instanceof Error ? error.message : String(error);
}
