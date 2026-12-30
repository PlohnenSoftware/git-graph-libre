// SPDX-License-Identifier: AGPL-3.0-or-later

import { spawn } from "node:child_process";

import { type GitCommandOptions, guardedEnvironment, runGitCommand } from "./gitRunner";
import { killProcessTree } from "./processTree";

const MAX_STDERR_CHARS = 64 * 1024;

export type GitProcess = {
  /** Resolved Git binary path (`config.gitPath()`). */
  binary: string;
  args: readonly string[];
  cwd: string | null;
  /** What Git reads from stdin; without it, stdin is closed. */
  input?: string;
  /** Extra environment variables for this one process. */
  env?: Readonly<Record<string, string>>;
  /** Ends the process, and everything it started, when it aborts. */
  signal: AbortSignal;
  /** Takes the output as it arrives. False ends the process: nothing more is needed. */
  onText: (text: string) => boolean;
};

/** How a process ended. The exit code is null when its reader or a signal ended it. */
export type GitProcessEnd = { exitCode: number | null; stderr: string };

/**
 * Runs a Git read whose output is handed over as it arrives and which can be
 * ended early. Rejects when Git cannot be started and when `signal` aborts,
 * without waiting for the process to go. For reads only: an ended process
 * cannot clean up after itself.
 */
export function streamGit(process_: GitProcess): Promise<GitProcessEnd> {
  const { binary, args, cwd, input, env, signal, onText } = process_;
  return new Promise((resolve, reject) => {
    const canceled = () => new Error(`git ${args[0] ?? ""} was canceled`);
    if (signal.aborted) {
      reject(canceled());
      return;
    }
    const child = spawn(binary, [...args], {
      cwd: cwd ?? undefined,
      env: { ...guardedEnvironment(), ...env },
      stdio: [input === undefined ? "ignore" : "pipe", "pipe", "pipe"],
      windowsHide: true,
      // `killProcessTree` needs the child to lead its own process group.
      detached: process.platform !== "win32"
    });
    let stderr = "";
    let ended = false;
    const end = (settle: () => void) => {
      if (ended) return;
      ended = true;
      signal.removeEventListener("abort", onAbort);
      settle();
    };
    const kill = () => {
      // A child that has already ended may have lost its pid to another process.
      if (child.exitCode === null && child.signalCode === null) killProcessTree(child);
    };
    const onAbort = () => {
      kill();
      end(() => reject(canceled()));
    };
    signal.addEventListener("abort", onAbort, { once: true });

    child.stdout?.setEncoding("utf8").on("data", (text: string) => {
      if (ended || onText(text)) return;
      kill();
      end(() => resolve({ exitCode: null, stderr }));
    });
    child.stderr?.setEncoding("utf8").on("data", (text: string) => {
      if (stderr.length < MAX_STDERR_CHARS) stderr += text;
    });
    // An ended child may close stdin before it has read all of it.
    child.stdin?.on("error", () => undefined);
    child.stdin?.end(input);
    child.on("error", (error) => end(() => reject(error)));
    child.on("close", (exitCode) => end(() => resolve({ exitCode, stderr })));
  });
}

/** {@link streamGit} as a recorded command that fails when Git exits with an error. */
export async function runGitStream(
  options: GitCommandOptions & Pick<GitProcess, "binary" | "input" | "signal" | "onText">
): Promise<void> {
  const { args, repo, binary, input, signal, onText } = options;
  await runGitCommand(async () => {
    const { exitCode, stderr } = await streamGit({
      binary,
      args,
      cwd: repo ?? null,
      input,
      signal,
      onText
    });
    if (exitCode !== null && exitCode !== 0) {
      const message = stderr.trim() || `git ${args[0] ?? ""} exited with code ${exitCode}`;
      throw Object.assign(new Error(message), { exitCode, stderr });
    }
  }, options);
}
