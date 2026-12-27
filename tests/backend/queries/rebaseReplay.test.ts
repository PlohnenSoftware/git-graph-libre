// SPDX-License-Identifier: AGPL-3.0-or-later

import * as cp from "node:child_process";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";

import { simpleGit } from "simple-git";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { loadRebaseReplay, predictPlainRebaseConflicts } from "@/backend/queries/rebaseReplay";

const tempDirs: string[] = [];
const savedEnv: Record<string, string | undefined> = {};

function tempDir(prefix: string): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

function run(args: string[], cwd: string): string {
  return cp.execFileSync("git", args, {
    cwd,
    encoding: "utf8",
    stdio: ["ignore", "pipe", "pipe"]
  });
}

function commitFile(dir: string, file: string, content: string, subject: string): string {
  fs.writeFileSync(path.join(dir, file), content);
  run(["add", "-A"], dir);
  run(["commit", "-q", "-m", subject], dir);
  return run(["rev-parse", "HEAD"], dir).trim();
}

/**
 * `feature` has three commits: one `main` already has as a cherry-pick, one
 * that conflicts with `main`, and one that doesn't.
 */
function makeRepo() {
  const dir = tempDir("ggl-rebase-replay-");
  run(["init", "-q", "-b", "main"], dir);
  run(["config", "commit.gpgsign", "false"], dir);
  run(["config", "core.autocrlf", "false"], dir);
  commitFile(dir, "shared.txt", "base\n", "base");
  run(["switch", "-q", "-c", "feature"], dir);
  const picked = commitFile(dir, "picked.txt", "picked\n", "already in main");
  const conflicting = commitFile(dir, "shared.txt", "feature\n", "conflicts");
  const clean = commitFile(dir, "clean.txt", "clean\n", "clean");
  run(["switch", "-q", "main"], dir);
  commitFile(dir, "shared.txt", "main\n", "main change");
  run(["cherry-pick", picked], dir);
  run(["switch", "-q", "feature"], dir);
  return { dir, conflicting, clean };
}

beforeAll(() => {
  const home = tempDir("ggl-rebase-replay-home-");
  const globalConfig = path.join(home, "gitconfig");
  fs.writeFileSync(globalConfig, "");
  const env = {
    GIT_CONFIG_GLOBAL: globalConfig,
    GIT_CONFIG_NOSYSTEM: "1",
    GIT_AUTHOR_NAME: "Author",
    GIT_AUTHOR_EMAIL: "author@example.test",
    GIT_COMMITTER_NAME: "Committer",
    GIT_COMMITTER_EMAIL: "committer@example.test",
    GIT_EDITOR: "true"
  };
  for (const [key, value] of Object.entries(env)) {
    savedEnv[key] = process.env[key];
    process.env[key] = value;
  }
});

afterAll(() => {
  for (const [key, value] of Object.entries(savedEnv)) {
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
  for (const dir of tempDirs) fs.rmSync(dir, { recursive: true, force: true });
});

describe("plain rebase prediction", () => {
  it("leaves out the commit the target already has", async () => {
    const { dir, conflicting, clean } = makeRepo();

    await expect(loadRebaseReplay(simpleGit(dir), { repo: dir, target: "main" })).resolves.toEqual([
      conflicting,
      clean
    ]);
  });

  it("names the commit and file where the real rebase then stops", async () => {
    const { dir, conflicting } = makeRepo();

    const result = await predictPlainRebaseConflicts(simpleGit(dir), {
      repo: dir,
      target: "main",
      binary: "git",
      checkMergeTreeSupport: () => Promise.resolve(true)
    });

    expect(result).toMatchObject({
      status: "conflict",
      conflictHash: conflicting,
      conflictFiles: ["shared.txt"],
      totalSteps: 2
    });
    expect(() => run(["rebase", "main"], dir)).toThrow();
    expect(run(["rev-parse", "REBASE_HEAD"], dir).trim()).toBe(conflicting);
    expect(run(["diff", "--name-only", "--diff-filter=U"], dir).trim()).toBe("shared.txt");
  });

  it("is clean when the target already holds HEAD's history", async () => {
    const { dir } = makeRepo();

    const result = await predictPlainRebaseConflicts(simpleGit(dir), {
      repo: dir,
      target: "HEAD",
      binary: "git",
      checkMergeTreeSupport: () => Promise.resolve(true)
    });

    expect(result).toMatchObject({ status: "clean", totalSteps: 0 });
  });

  it("reports an error for a target that does not exist, never reading it as an option", async () => {
    const { dir } = makeRepo();

    const result = await predictPlainRebaseConflicts(simpleGit(dir), {
      repo: dir,
      target: "--all",
      binary: "git"
    });

    expect(result.status).toBe("error");
    expect(result.error).not.toBeNull();
  });
});
