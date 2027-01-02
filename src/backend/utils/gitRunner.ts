// SPDX-License-Identifier: AGPL-3.0-or-later

import { spawn, spawnSync } from "node:child_process";
import type { SimpleGit } from "simple-git";
import { ALLOWED_GIT_ENVIRONMENT } from "../gitClient";
import { traceBackend } from "./operationLog";
import { killProcessTree } from "./processTree";

export type GitCommandKind = "query" | "action";

export type GitCommandErrorInfo = {
  message: string;
  exitCode: number | null;
  stderr: string | null;
  task: string | null;
};

export type GitCommandRecord = {
  label: string;
  kind: GitCommandKind;
  repo: string | null;
  args: string[];
  durationMs: number;
  success: boolean;
  error: GitCommandErrorInfo | null;
};

export type GitCommandRecorder = (record: GitCommandRecord) => void;

export type GitCommandOptions = {
  label: string;
  args: string[];
  kind?: GitCommandKind;
  repo?: string | null;
  record?: GitCommandRecorder;
};

type UnknownRecord = Record<string, unknown>;

export class GitCommandError extends Error {
  readonly record: GitCommandRecord;
  readonly cause: unknown;

  constructor(record: GitCommandRecord, cause: unknown) {
    super(record.error?.message ?? "Git command failed");
    this.name = "GitCommandError";
    this.record = record;
    this.cause = cause;
    Object.setPrototypeOf(this, GitCommandError.prototype);
  }
}

/** A Git process that was killed because it ran for longer than its limit. */
export class GitTimeoutError extends Error {
  readonly timeoutMs: number;

  constructor(args: readonly string[], timeoutMs: number) {
    super(`git ${args.join(" ")} timed out after ${timeoutMs} ms`);
    this.name = "GitTimeoutError";
    this.timeoutMs = timeoutMs;
  }
}

function isRecord(value: unknown): value is UnknownRecord {
  return typeof value === "object" && value !== null;
}

function stringValue(value: unknown): string | null {
  return typeof value === "string" && value !== "" ? value : null;
}

function numberValue(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}

function arrayOfStrings(value: unknown): string[] | null {
  return Array.isArray(value) && value.every((item) => typeof item === "string") ? value : null;
}

function isWhitespace(char: string) {
  return char.trim() === "";
}

function findCredentialHostSeparator(value: string, fromIndex: number) {
  for (let i = fromIndex; i < value.length; i++) {
    const char = value[i];
    if (char === "@") return i;
    if (isWhitespace(char)) return -1;
  }
  return -1;
}

function findUrlEnd(value: string, fromIndex: number) {
  for (let i = fromIndex; i < value.length; i++) {
    if (isWhitespace(value[i])) return i;
  }
  return value.length;
}

function redactUrlCredentials(value: string): string {
  let output = "";
  let cursor = 0;

  while (cursor < value.length) {
    const schemeEnd = value.indexOf("://", cursor);
    if (schemeEnd === -1) break;

    const credentialStart = schemeEnd + 3;
    const credentialEnd = findCredentialHostSeparator(value, credentialStart);
    if (credentialEnd === -1) {
      output += value.slice(cursor, credentialStart);
      cursor = credentialStart;
      continue;
    }

    const urlEnd = findUrlEnd(value, credentialEnd + 1);
    output += `${value.slice(cursor, credentialStart)}<redacted>@${value.slice(
      credentialEnd + 1,
      urlEnd
    )}`;
    cursor = urlEnd;
  }

  return output + value.slice(cursor);
}

export function redactText(value: string): string {
  return redactUrlCredentials(value);
}

export function sanitizeGitArgs(args: string[]): string[] {
  const sanitized: string[] = [];
  let redactNext = false;

  for (const arg of args) {
    if (redactNext) {
      sanitized.push("<redacted>");
      redactNext = false;
      continue;
    }

    const key = arg.split("=", 1)[0].toLowerCase();
    if (key.includes("password") || key.includes("token")) {
      if (arg.includes("=")) {
        sanitized.push(`${arg.slice(0, arg.indexOf("=") + 1)}<redacted>`);
      } else {
        sanitized.push(arg);
        redactNext = true;
      }
      continue;
    }

    sanitized.push(redactUrlCredentials(arg));
  }

  return sanitized;
}

export function normalizeGitError(error: unknown): GitCommandErrorInfo {
  const errorRecord = isRecord(error) ? error : {};
  const result = isRecord(errorRecord.result) ? errorRecord.result : {};
  const task = isRecord(errorRecord.task) ? errorRecord.task : {};
  const taskCommands = arrayOfStrings(task.commands);
  const taskName = stringValue(task.format) ?? (taskCommands ? taskCommands.join(" ") : null);

  const rawMessage =
    error instanceof Error
      ? error.message
      : (stringValue(error) ?? stringValue(errorRecord.message) ?? "Unknown Git error");
  const stderr =
    stringValue(errorRecord.stderr) ??
    stringValue(errorRecord.stdErr) ??
    stringValue(result.stderr) ??
    stringValue(result.stdErr);

  return {
    message: redactText(rawMessage),
    exitCode: numberValue(errorRecord.exitCode) ?? numberValue(result.exitCode),
    stderr: stderr === null ? null : redactText(stderr),
    task: taskName
  };
}

export async function runGitCommand<T>(
  operation: () => Promise<T>,
  options: GitCommandOptions
): Promise<T> {
  const startedAt = Date.now();
  const baseRecord = {
    label: options.label,
    kind: options.kind ?? "query",
    repo: options.repo ?? null,
    args: sanitizeGitArgs(options.args)
  };

  try {
    const value = await traceBackend("cli", options.label, options.repo ?? null, operation);
    options.record?.({
      ...baseRecord,
      durationMs: Math.max(0, Date.now() - startedAt),
      success: true,
      error: null
    });
    return value;
  } catch (error: unknown) {
    const record: GitCommandRecord = {
      ...baseRecord,
      durationMs: Math.max(0, Date.now() - startedAt),
      success: false,
      error: normalizeGitError(error)
    };
    options.record?.(record);
    throw new GitCommandError(record, error);
  }
}

export function runGitRaw(git: SimpleGit, options: GitCommandOptions): Promise<string> {
  return runGitCommand(() => git.raw(options.args), options);
}

export type GitInputOptions = GitCommandOptions & {
  /** Bytes written to the child process's stdin (e.g. commit hashes for `cat-file --batch`). */
  input: string | Uint8Array;
  /**
   * Resolved git binary path. The extension resolves this once via
   * `config.gitPath()` and threads it in (see `loadBranches`), so this spawn
   * uses the same configured binary rather than guessing from `process.env`.
   */
  binary: string;
};

/**
 * Runs a git command with bytes on stdin.
 *
 * `git.raw()` (used by {@link runGitRaw}) does not feed stdin, which is why a
 * batched `git cat-file --batch <hashes>` needs this dedicated spawn. The binary
 * is the caller-resolved git path (consistent with `loadBranches`' `gitPath`),
 * and the command runs with `cwd` set to the repo so it resolves the correct
 * repository. Like every other runner, the call is timed, recorded, and
 * normalized through {@link runGitCommand} so the recording surface stays
 * consistent.
 */
export function runGitWithInput(
  git: SimpleGit,
  options: GitInputOptions & { output: "buffer" }
): Promise<Buffer>;
export function runGitWithInput(git: SimpleGit, options: GitInputOptions): Promise<string>;
export function runGitWithInput(
  _git: SimpleGit,
  options: GitInputOptions & { output?: "buffer" }
): Promise<string | Buffer> {
  return runGitCommand(() => {
    const result = spawnSync(options.binary, options.args, {
      cwd: options.repo ?? undefined,
      input: options.input,
      maxBuffer: MAX_SPAWN_OUTPUT_BYTES
    });
    if (result.error !== undefined) throw result.error;
    if (result.status !== 0) {
      throw new Error(
        `git ${options.args.join(" ")} exited with ${result.status}: ${result.stderr ?? ""}`
      );
    }
    return Promise.resolve(
      options.output === "buffer" ? result.stdout : result.stdout.toString("utf8")
    );
  }, options);
}

export type GitEnvOptions = GitCommandOptions & {
  /**
   * Extra environment variables for this one process, layered over
   * `baseEnv`. An `undefined` value removes a variable. Nothing here is
   * written back to the process environment.
   */
  env: Readonly<Record<string, string | undefined>>;
  /**
   * The environment under `env`; this process's own when unset. A caller
   * that must not inherit the host's `GIT_*` variables passes
   * {@link guardedEnvironment}.
   */
  baseEnv?: NodeJS.ProcessEnv;
  /** Resolved git binary path, threaded in like {@link GitInputOptions.binary}. */
  binary: string;
};

const MAX_SPAWN_OUTPUT_BYTES = 1024 * 1024 * 64;

type GitSpawnOptions = Pick<GitEnvOptions, "args" | "binary" | "repo"> & {
  /** The child's whole environment. */
  env: NodeJS.ProcessEnv;
  /** Kills the child and everything it started once it has run this long. */
  timeoutMs?: number;
  /** Bytes for the child's stdin, which is closed without it. */
  input?: string | Uint8Array;
  /** What it may print; {@link MAX_SPAWN_OUTPUT_BYTES} without it. */
  maxOutputBytes?: number;
};

function spawnGitWithEnv(options: GitEnvOptions): Promise<string> {
  const env: NodeJS.ProcessEnv = { ...(options.baseEnv ?? process.env) };
  for (const [name, value] of Object.entries(options.env)) {
    if (value === undefined) delete env[name];
    else env[name] = value;
  }
  return spawnGit({ ...options, env });
}

/** Like runGitRaw, but keep the bytes for output that mixes encodings. */
export function runGitBytes(options: GitCommandOptions & { binary: string }): Promise<Buffer> {
  return runGitCommand(() => spawnGitBytes({ ...options, env: guardedEnvironment() }), options);
}

async function spawnGit(options: GitSpawnOptions): Promise<string> {
  return (await spawnGitBytes(options)).toString("utf8");
}

function spawnGitBytes(options: GitSpawnOptions): Promise<Buffer> {
  const { timeoutMs, input, maxOutputBytes = MAX_SPAWN_OUTPUT_BYTES } = options;
  return new Promise((resolve, reject) => {
    const child = spawn(options.binary, options.args, {
      cwd: options.repo ?? undefined,
      env: options.env,
      stdio: ["pipe", "pipe", "pipe"],
      windowsHide: true,
      // `killProcessTree` needs the child to lead its own process group.
      detached: timeoutMs !== undefined && process.platform !== "win32"
    });
    // A child that ends before it has read everything: its exit code says why.
    child.stdin.on("error", () => undefined);
    child.stdin.end(input);
    const expire = (limit: number) => {
      // A child that has already ended may have lost its pid to another process.
      if (child.exitCode === null && child.signalCode === null) killProcessTree(child);
      // Rejects without waiting for the end: not every process can be killed.
      reject(new GitTimeoutError(options.args, limit));
    };
    const timer =
      timeoutMs === undefined ? undefined : setTimeout(() => expire(timeoutMs), timeoutMs);
    const stdout: Buffer[] = [];
    const stderr: Buffer[] = [];
    let outputBytes = 0;
    let failure: Error | null = null;
    const collect = (chunks: Buffer[]) => (chunk: Buffer) => {
      outputBytes += chunk.length;
      if (outputBytes <= maxOutputBytes) {
        chunks.push(chunk);
        return;
      }
      failure ??= new Error(
        `git ${options.args.join(" ")} exceeded the ${maxOutputBytes} byte output limit`
      );
      child.kill("SIGKILL");
    };
    child.stdout.on("data", collect(stdout));
    child.stderr.on("data", collect(stderr));
    child.on("error", (error) => {
      clearTimeout(timer);
      reject(failure ?? error);
    });
    child.on("close", (code) => {
      clearTimeout(timer);
      if (failure !== null) {
        reject(failure);
        return;
      }
      const output = Buffer.concat(stdout);
      if (code === 0) {
        resolve(output);
        return;
      }
      const outText = output.toString("utf8");
      const errText = Buffer.concat(stderr).toString("utf8");
      // Carry the exit code and stderr as properties so `normalizeGitError`
      // records them, the way a simple-git failure is recorded.
      reject(
        Object.assign(new Error(`git ${options.args.join(" ")} exited with ${code}: ${errText}`), {
          exitCode: code,
          stderr: errText,
          stdout: outText
        })
      );
    });
  });
}

/**
 * Runs a git command with extra environment variables on that one process.
 *
 * simple-git's `raw()` cannot carry editor variables: its argument parser
 * refuses `GIT_EDITOR` and `GIT_SEQUENCE_EDITOR` in `env` (and
 * `-c sequence.editor` in args) with a `GitPluginError` unless the instance
 * opts in to `allowUnsafeEditor`, which this project does not do (F2-01b
 * spike, simple-git 3.36.0). An interactive rebase needs exactly those
 * variables, so it spawns Git directly, like {@link runGitWithInput}, and
 * still goes through {@link runGitCommand} so the call is timed, recorded
 * and normalized. A non-zero exit rejects with a {@link GitCommandError}
 * whose record carries the exit code and stderr. The child is async (a
 * rebase can run hooks and signing for every commit) and cannot prompt:
 * stdin is closed and the console is hidden on Windows.
 */
export function runGitWithEnv(_git: SimpleGit, options: GitEnvOptions): Promise<string> {
  return runGitCommand(() => spawnGitWithEnv(options), options);
}

export type GitExitOptions = GitEnvOptions & {
  /** Non-zero exit codes that answer the question asked rather than report a failure. */
  allowedExitCodes: readonly number[];
};

export type GitExitResult = { stdout: string; exitCode: number };

function exitCodeOf(error: unknown): number | null {
  return isRecord(error) ? numberValue(error.exitCode) : null;
}

/**
 * Runs a git command for which some non-zero exits are answers, not
 * failures: `merge-base --is-ancestor` exits 1 for "not an ancestor",
 * `merge-tree --write-tree` exits 1 for "conflicts", `config --get` exits 1
 * for "unset". simple-git's `raw()` cannot tell those apart from a failure,
 * so this spawns like {@link runGitWithEnv}. An allowed exit resolves with
 * its code and stdout and is recorded as a success; any other non-zero exit
 * rejects with a {@link GitCommandError}, as there.
 */
export function runGitAllowingExitCodes(
  _git: SimpleGit,
  options: GitExitOptions
): Promise<GitExitResult> {
  return runGitCommand(
    () =>
      spawnGitWithEnv(options).then(
        (stdout): GitExitResult => ({ stdout, exitCode: 0 }),
        (error: unknown): GitExitResult => {
          const exitCode = exitCodeOf(error);
          if (exitCode === null || !options.allowedExitCodes.includes(exitCode)) throw error;
          const stdout = isRecord(error) && typeof error.stdout === "string" ? error.stdout : "";
          return { stdout, exitCode };
        }
      ),
    options
  );
}

export type GitTimeoutOptions = GitCommandOptions & {
  /** Resolved git binary path, threaded in like {@link GitInputOptions.binary}. */
  binary: string;
  /** How long the process may run, in milliseconds. */
  timeoutMs: number;
  /** Layered over the guarded environment; an `undefined` value removes a variable. */
  extraEnv?: Readonly<NodeJS.ProcessEnv>;
};

/**
 * This process's environment without the `GIT_*` variables that simple-git also
 * keeps from its children ({@link ALLOWED_GIT_ENVIRONMENT}): an ambient
 * `GIT_DIR` would point even a `git -C <path>` read at another repository.
 */
export function guardedEnvironment(): NodeJS.ProcessEnv {
  return Object.fromEntries(
    Object.entries(process.env).filter(([name]) => {
      const key = name.toUpperCase();
      return !key.startsWith("GIT_") || ALLOWED_GIT_ENVIRONMENT.includes(key);
    })
  );
}

/**
 * Runs a Git read that is killed, with everything it started, once it has run
 * for `timeoutMs`. It then rejects with a {@link GitCommandError} whose `cause`
 * is a {@link GitTimeoutError}. `raw()` has no such limit: a caller can stop
 * waiting for it, but the process stays.
 *
 * For reads only, because a killed process cannot clean up after itself. That is
 * also why `GIT_OPTIONAL_LOCKS` is 0: `git status` holds `index.lock` while it
 * works, and a lock left behind blocks the user's next commit.
 */
export function runGitWithTimeout(options: GitTimeoutOptions): Promise<string> {
  const env = { ...guardedEnvironment(), GIT_OPTIONAL_LOCKS: "0", ...options.extraEnv };
  return runGitCommand(() => spawnGit({ ...options, env }), options);
}

export type GuardedGitOptions = GitCommandOptions & {
  /** Resolved git binary path, threaded in like {@link GitInputOptions.binary}. */
  binary: string;
  input?: string | Uint8Array;
  maxOutputBytes?: number;
  /** For reads only: a killed process can't clean up after itself. No limit without it. */
  timeoutMs?: number;
  /** Layered over the guarded environment; an `undefined` value removes a variable. */
  extraEnv?: Readonly<NodeJS.ProcessEnv>;
};

/**
 * Runs a Git command with bytes in and bytes out, in the environment of
 * {@link runGitWithTimeout}: no ambient `GIT_DIR` or `GIT_INDEX_FILE` can point
 * a write at another repository or index.
 */
export function runGuardedGit(options: GuardedGitOptions): Promise<Buffer> {
  const env = { ...guardedEnvironment(), GIT_OPTIONAL_LOCKS: "0", ...options.extraEnv };
  return runGitCommand(() => spawnGitBytes({ ...options, env }), options);
}
