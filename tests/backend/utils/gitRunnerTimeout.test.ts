// SPDX-License-Identifier: AGPL-3.0-or-later

import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";

import { afterAll, afterEach, describe, expect, it, vi } from "vitest";

import {
  GitCommandError,
  type GitCommandRecord,
  GitTimeoutError,
  runGitWithTimeout
} from "@/backend/utils/gitRunner";

import { removeDir } from "../helpers";

const dir = fs.mkdtempSync(path.join(os.tmpdir(), "ggl-timeout-"));
const beats = path.join(dir, "beats");

afterAll(() => removeDir(dir));
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
});

/** A process that writes `letter` to the beats file until it is killed, or for a minute. */
const beat = (letter: string) =>
  `const { appendFileSync } = require("node:fs");
   setInterval(() => appendFileSync(${JSON.stringify(beats)}, "${letter}"), 50);
   setTimeout(() => process.exit(), 60000);`;

/** Runs `binary`, by default a Node process that stands in for Git, and keeps its records. */
async function run(args: string[], timeoutMs: number, binary = process.execPath) {
  const records: GitCommandRecord[] = [];
  const record = (entry: GitCommandRecord) => records.push(entry);
  const options = { label: "test.timeout", args, repo: dir, binary, timeoutMs, record };
  const [result] = await Promise.allSettled([runGitWithTimeout(options)]);
  const error = result.status === "rejected" ? (result.reason as GitCommandError) : null;
  return { output: result.status === "fulfilled" ? result.value : null, error, records };
}

describe("runGitWithTimeout", () => {
  it("answers a command that ends in time, and calls its limit off", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    const { output, records } = await run(["--version"], 60_000, "git");

    expect(output).toContain("git version");
    expect(records).toMatchObject([{ label: "test.timeout", success: true, error: null }]);
    expect(vi.getTimerCount()).toBe(0);
  });

  it("reports a failing command by its exit code, not as a timeout", async () => {
    const { error, records } = await run(["no-such-command"], 60_000, "git");

    expect(error).toBeInstanceOf(GitCommandError);
    expect(error?.cause).not.toBeInstanceOf(GitTimeoutError);
    expect(records).toMatchObject([{ success: false, error: { exitCode: 1 } }]);
  });

  it("kills a hung command and everything it started at the limit", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    // On Windows, Node takes its children with it unless they are detached. Git does not.
    const grandchild = `require("node:child_process").spawn(process.execPath,
      ["-e", ${JSON.stringify(beat("g"))}],
      { stdio: "inherit", detached: process.platform === "win32" });`;
    const running = run(["-e", beat("c") + grandchild], 600_000);
    await vi.waitFor(() => expect(fs.readFileSync(beats, "utf8")).toMatch(/c.*g|g.*c/), 20_000);
    vi.advanceTimersByTime(600_000);
    const { error, records } = await running;
    vi.useRealTimers();

    expect(error?.cause).toBeInstanceOf(GitTimeoutError);
    expect(error?.cause).toMatchObject({ timeoutMs: 600_000 });
    expect(records).toMatchObject([{ success: false }]);
    expect(records[0].error?.message).toContain("timed out after 600000 ms");
    // Neither process writes any more.
    let size = -1;
    const stopped = () => {
      const before = size;
      size = fs.statSync(beats).size;
      expect(size).toBe(before);
    };
    await vi.waitFor(stopped, { interval: 500, timeout: 20_000 });
  });

  it("keeps ambient Git variables and the optional index lock from the process", async () => {
    vi.stubEnv("GIT_DIR", "elsewhere");
    vi.stubEnv("GIT_SSH_COMMAND", "ssh -v");
    const { output } = await run(["-p", "JSON.stringify(process.env)"], 60_000);

    const env: Record<string, string> = JSON.parse(output ?? "{}");
    expect(env).toMatchObject({ GIT_SSH_COMMAND: "ssh -v", GIT_OPTIONAL_LOCKS: "0" });
    expect(env).not.toHaveProperty("GIT_DIR");
  });
});
