// SPDX-License-Identifier: AGPL-3.0-or-later

import * as cp from "node:child_process";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { git, makeRepo, removeDir } from "@tests/backend/helpers";
import { afterEach, describe, expect, it } from "vitest";

import { createSimpleGit } from "@/backend/gitClient";
import { loadReflogHeldCommits } from "@/backend/queries/reflogHeld";

const dirs: string[] = [];

function commit(dir: string, name: string): string {
  git(["commit", "--allow-empty", "-m", name], dir);
  return cp.execFileSync("git", ["rev-parse", "HEAD"], { cwd: dir, encoding: "utf8" }).trim();
}

const held = (dir: string) =>
  loadReflogHeldCommits(
    createSimpleGit({ baseDir: dir, binary: "git", maxConcurrentProcesses: 2, trimmed: false }),
    dir
  );

afterEach(() => {
  while (dirs.length > 0) removeDir(dirs.pop() as string);
});

describe("loadReflogHeldCommits (real Git)", () => {
  it("names what only a reflog reaches, an entry's ancestors included", async () => {
    const dir = makeRepo();
    dirs.push(dir);
    expect(await held(dir)).toEqual(new Set());

    commit(dir, "kept");
    // The deleted branch lives on in HEAD's reflog. Without its own entry
    // there, the lower commit is held only as the tip's ancestor.
    git(["checkout", "-b", "gone"], dir);
    const lower = commit(dir, "lower");
    const tip = commit(dir, "tip");
    git(["checkout", "main"], dir);
    git(["branch", "-D", "gone"], dir);
    git(["reflog", "delete", "HEAD@{2}"], dir);
    expect(await held(dir)).toEqual(new Set([lower, tip]));

    // Any ref ends it, one outside heads, tags and remotes too.
    git(["update-ref", "refs/original/refs/heads/gone", tip], dir);
    expect(await held(dir)).toEqual(new Set());

    git(["update-ref", "-d", "refs/original/refs/heads/gone"], dir);
    git(["reflog", "expire", "--expire=now", "--all"], dir);
    expect(await held(dir)).toEqual(new Set());
  });

  it("answers null when Git cannot say", async () => {
    const notARepository = fs.mkdtempSync(path.join(os.tmpdir(), "ngg-test-"));
    dirs.push(notARepository);
    expect(await held(notARepository)).toBeNull();
  });
});
