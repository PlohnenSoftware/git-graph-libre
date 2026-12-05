// SPDX-License-Identifier: AGPL-3.0-or-later

import * as cp from "node:child_process";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";

import { simpleGit } from "simple-git";
import { afterAll, describe, expect, it } from "vitest";

import {
  GitCommandError,
  type GitCommandRecord,
  runGitAllowingExitCodes
} from "@/backend/utils/gitRunner";

const dir = fs.mkdtempSync(path.join(os.tmpdir(), "ggl-exit-codes-"));
cp.execFileSync("git", ["init", "-q", "-b", "main"], { cwd: dir });

afterAll(() => fs.rmSync(dir, { recursive: true, force: true }));

function run(args: string[], allowedExitCodes: number[], records: GitCommandRecord[]) {
  return runGitAllowingExitCodes(simpleGit(dir), {
    label: "test.exitCodes",
    args,
    repo: dir,
    binary: "git",
    env: { LC_ALL: "C" },
    allowedExitCodes,
    record: (record) => records.push(record)
  });
}

describe("runGitAllowingExitCodes", () => {
  it("answers with an allowed non-zero exit and records it as a success", async () => {
    const records: GitCommandRecord[] = [];
    const result = await run(["config", "--local", "--get", "ggl.unset"], [1], records);
    expect(result).toEqual({ stdout: "", exitCode: 1 });
    expect(records.map((record) => record.success)).toEqual([true]);
  });

  it("answers with stdout and code 0 on success", async () => {
    const records: GitCommandRecord[] = [];
    const result = await run(["rev-parse", "--is-inside-work-tree"], [1], records);
    expect(result).toEqual({ stdout: "true\n", exitCode: 0 });
  });

  it("rejects an exit it was not told to allow, with the recorded failure", async () => {
    const records: GitCommandRecord[] = [];
    await expect(
      run(["config", "--local", "--get", "ggl.unset"], [], records)
    ).rejects.toBeInstanceOf(GitCommandError);
    expect(records.map((record) => [record.success, record.error?.exitCode])).toEqual([[false, 1]]);
  });
});
