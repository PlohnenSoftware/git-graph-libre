// SPDX-License-Identifier: AGPL-3.0-or-later

import * as cp from "node:child_process";
import { git, makeRepo, removeDir } from "@tests/backend/helpers";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { GitCommandRecord } from "@/backend/utils/gitRunner";
import { runGitStream, streamGit } from "@/backend/utils/gitStream";

let repo: string;

beforeAll(() => {
  repo = makeRepo();
  // Far more output than a pipe holds, so that Git is still writing when it is ended.
  const stream = Array.from(
    { length: 5000 },
    (_, index) =>
      `commit refs/heads/many\ncommitter Tess <tess@example.com> ${1_700_000_000 + index} +0000\ndata 100\n${"x".repeat(99)}\n`
  ).join("\n");
  cp.execFileSync("git", ["fast-import", "--quiet"], { cwd: repo, input: stream });
  git(["branch", "one", "many~4999"], repo);
});

afterAll(() => removeDir(repo));

const live = () => new AbortController().signal;

const LOG = ["log", "--format=%H %B", "many"];

describe("streamGit", () => {
  it("hands over everything Git writes, and reads what it is given", async () => {
    let output = "";
    const end = await streamGit({
      binary: "git",
      args: ["rev-list", "--stdin"],
      cwd: repo,
      input: "many\n^one\n",
      signal: live(),
      onText: (text) => {
        output += text;
        return true;
      }
    });
    expect(end).toEqual({ exitCode: 0, stderr: "" });
    expect(output.trim().split("\n")).toHaveLength(4999);
  });

  it("ends Git once its reader has enough", async () => {
    let calls = 0;
    const end = await streamGit({
      binary: "git",
      args: LOG,
      cwd: repo,
      signal: live(),
      onText: () => {
        calls += 1;
        return false;
      }
    });
    expect(end.exitCode).toBeNull();
    expect(calls).toBe(1);
  });

  it("rejects at once when it is canceled, before or during the read", async () => {
    const before = new AbortController();
    before.abort();
    const read = (signal: AbortSignal, onText: () => boolean) =>
      streamGit({ binary: "git", args: LOG, cwd: repo, signal, onText });
    await expect(read(before.signal, () => true)).rejects.toThrow("git log was canceled");

    const during = new AbortController();
    let calls = 0;
    await expect(
      read(during.signal, () => {
        calls += 1;
        during.abort();
        return true;
      })
    ).rejects.toThrow("git log was canceled");
    expect(calls).toBe(1);
  });

  it("rejects when Git cannot be started", async () => {
    await expect(
      streamGit({
        binary: "no-such-git",
        args: LOG,
        cwd: repo,
        signal: live(),
        onText: () => true
      })
    ).rejects.toThrow("ENOENT");
  });
});

describe("runGitStream", () => {
  it("records the command, and fails with what Git says", async () => {
    const records: GitCommandRecord[] = [];
    const run = (args: string[], onText: (text: string) => boolean) =>
      runGitStream({
        label: "test.stream",
        args,
        repo,
        binary: "git",
        signal: live(),
        record: (entry) => records.push(entry),
        onText
      });
    await run(LOG, () => false);
    await expect(run(["log", "no-such-branch", "--"], () => true)).rejects.toThrow(
      "no-such-branch"
    );
    expect(records.map(({ label, success }) => [label, success])).toEqual([
      ["test.stream", true],
      ["test.stream", false]
    ]);
  });
});
