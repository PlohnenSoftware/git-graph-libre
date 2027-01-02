// SPDX-License-Identifier: AGPL-3.0-or-later

import { spawn } from "node:child_process";

import { killProcessTree } from "@/backend/utils/processTree";

/** What `ggl lost` uses to run Git with a time limit and to read its commit records. */

const NUL = "\0";
const UNIT_SEPARATOR = "\u001f";
const MAX_STDERR_BYTES = 64 * 1024;
const objectName = /^[0-9a-f]{40}(?:[0-9a-f]{24})?$/i;

/** One commit as the records name it. */
export type GitLostCommit = {
  /** Full commit hash. */
  hash: string;
  /** Committer timestamp in Unix seconds. */
  time: number;
  /** First line of the commit message. */
  subject: string;
};

type StopReason = "canceled" | "timedOut";

type BoundedProcessRequest = {
  binary: string;
  args: string[];
  cwd?: string;
  stdin?: string;
  /** Extra environment variables layered over `process.env` for this process only. */
  env?: Readonly<Record<string, string>>;
  timeoutMs: number;
  signal?: AbortSignal;
  platform?: NodeJS.Platform;
};

type BoundedProcessRun = {
  stdout: string;
  stderr: string;
  exitCode: number | null;
  stopReason: StopReason | null;
};

/**
 * Runs one Git child process with an AbortSignal and a timeout, killing the
 * whole process tree when either fires. Kept read-only and non-interactive.
 */
export function runBoundedGitProcess(request: BoundedProcessRequest): Promise<BoundedProcessRun> {
  if (request.signal?.aborted) {
    return Promise.resolve({ stdout: "", stderr: "", exitCode: null, stopReason: "canceled" });
  }
  if (request.timeoutMs <= 0) {
    return Promise.resolve({ stdout: "", stderr: "", exitCode: null, stopReason: "timedOut" });
  }
  const platform = request.platform ?? process.platform;
  return new Promise((resolve, reject) => {
    const child = spawn(request.binary, request.args, {
      cwd: request.cwd,
      env: request.env === undefined ? undefined : { ...process.env, ...request.env },
      stdio: [request.stdin === undefined ? "ignore" : "pipe", "pipe", "pipe"],
      windowsHide: true,
      detached: platform !== "win32"
    });
    const out: Buffer[] = [];
    const err: Buffer[] = [];
    let errBytes = 0;
    let stopReason: StopReason | null = null;

    const stop = (reason: StopReason) => {
      stopReason ??= reason;
      killProcessTree(child, platform);
    };
    const timer = setTimeout(() => stop("timedOut"), request.timeoutMs);
    const onAbort = () => stop("canceled");
    request.signal?.addEventListener("abort", onAbort, { once: true });

    const cleanup = () => {
      clearTimeout(timer);
      request.signal?.removeEventListener("abort", onAbort);
    };

    if (request.stdin !== undefined && child.stdin !== null) {
      // A killed or failed child may close stdin before all hashes flush.
      child.stdin.on("error", () => {});
      child.stdin.end(request.stdin);
    }

    child.stdout?.on("data", (chunk: Buffer) => {
      out.push(chunk);
    });
    child.stderr?.on("data", (chunk: Buffer) => {
      if (errBytes >= MAX_STDERR_BYTES) return;
      errBytes += chunk.length;
      err.push(chunk);
    });
    child.on("error", (error) => {
      cleanup();
      if (stopReason !== null) {
        resolve({ stdout: "", stderr: "", exitCode: null, stopReason });
        return;
      }
      reject(error);
    });
    child.on("close", (code) => {
      cleanup();
      resolve({
        stdout: Buffer.concat(out).toString("utf8"),
        stderr: Buffer.concat(err).toString("utf8"),
        exitCode: code,
        stopReason
      });
    });
  });
}

/**
 * Parses NUL-separated `%H<US>%ct<US>%s` records from `git log --no-walk -z`
 * into deduplicated lost commits ordered newest first.
 */
export function parseLostCommitRecords(stdout: string): GitLostCommit[] {
  if (stdout === "") return [];
  const byHash = new Map<string, GitLostCommit>();
  for (const record of stdout.split(NUL)) {
    if (record === "") continue;
    const fields = record.split(UNIT_SEPARATOR);
    const hash = fields[0]?.trim() ?? "";
    const time = Number.parseInt(fields[1] ?? "", 10);
    if (!objectName.test(hash) || !Number.isFinite(time)) continue;
    const subject = fields
      .slice(2)
      .join(UNIT_SEPARATOR)
      .replace(/\r?\n$/, "");
    if (!byHash.has(hash)) {
      byHash.set(hash, { hash, time, subject });
    }
  }
  return [...byHash.values()].sort((left, right) => {
    if (right.time !== left.time) return right.time - left.time;
    return left.hash.localeCompare(right.hash);
  });
}
