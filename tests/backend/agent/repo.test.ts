// SPDX-License-Identifier: AGPL-3.0-or-later

import * as fs from "node:fs";
import * as path from "node:path";

import { describe, expect, it } from "vitest";

import { resolveGitBinary } from "@/agent/git";
import { resolveRepo } from "@/agent/repo";
import { canonicalizePath } from "@/backend/utils/git";

import { git, gitPath } from "../helpers";
import { isolate, newRepo, tempDir } from "./fixture";

isolate();

const resolve = (folder: string) => resolveRepo(folder, resolveGitBinary(undefined));

describe("resolveRepo", () => {
  it("answers the top level and common dir from a folder inside", async () => {
    const repo = newRepo();
    fs.mkdirSync(path.join(repo, "a", "b"), { recursive: true });
    expect(await resolve(path.join(repo, "a", "b"))).toEqual({
      root: await canonicalizePath(repo),
      gitDir: await canonicalizePath(`${repo}/.git`),
      commonDir: await canonicalizePath(`${repo}/.git`),
      bare: false
    });
  });

  it("gives a linked worktree the common dir of its repository", async () => {
    const repo = newRepo();
    const linked = gitPath(tempDir(), "linked tree");
    git(["worktree", "add", "-b", "other", linked], repo);
    const found = await resolve(linked);
    expect(found.root).toBe(await canonicalizePath(linked));
    expect(found.commonDir).toBe(await canonicalizePath(`${repo}/.git`));
    expect(found.gitDir).not.toBe(found.commonDir);
  });

  it("takes a bare repository as its own root", async () => {
    const bare = gitPath(tempDir(), "bare with spaces.git");
    git(["clone", "--bare", newRepo(), bare], tempDir());
    const found = await resolve(bare);
    expect(found).toMatchObject({ bare: true, root: await canonicalizePath(bare) });
    expect(found.commonDir).toBe(found.root);
  });

  it.each([
    ["a folder that is not there", () => path.join(tempDir(), "gone")],
    ["a folder outside any repository", () => tempDir()],
    ["a folder inside the Git folder", () => path.join(newRepo(), ".git")]
  ])("refuses %s as bad input", async (_name, folder) => {
    await expect(resolve(folder())).rejects.toMatchObject({ code: "bad_input" });
  });

  it("refuses a Git folder that borrows another repository's common dir", async () => {
    const trusted = newRepo();
    const forged = tempDir();
    fs.mkdirSync(path.join(forged, "fake"));
    fs.writeFileSync(path.join(forged, ".git"), "gitdir: ./fake\n");
    fs.writeFileSync(path.join(forged, "fake", "HEAD"), "ref: refs/heads/main\n");
    fs.writeFileSync(path.join(forged, "fake", "commondir"), `${trusted}/.git\n`);
    await expect(resolve(forged)).rejects.toThrow("does not belong");
  });
});
