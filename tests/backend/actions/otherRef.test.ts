// SPDX-License-Identifier: AGPL-3.0-or-later

import * as cp from "node:child_process";
import { git, makeRepo, removeDir } from "@tests/backend/helpers";
import { afterEach, describe, expect, it, vi } from "vitest";

import { deleteOtherRef } from "@/backend/actions/otherRef";
import { createSimpleGit } from "@/backend/gitClient";
import type { GitCommandRecord } from "@/backend/utils/gitRunner";

// `@/l10n` needs the `vscode` module; the backend project gets the key and
// arguments instead.
vi.mock("@/l10n", () => ({
  t: (key: string, ...args: string[]) => [key, ...args].join(" ")
}));

const TIMEOUT = 60_000;

describe("deleteOtherRef (real Git)", () => {
  const tempDirs: string[] = [];

  afterEach(() => {
    while (tempDirs.length > 0) removeDir(tempDirs.pop() as string);
  });

  function repoWith(...refNames: string[]): string {
    const repo = makeRepo();
    tempDirs.push(repo);
    for (const refName of refNames) git(["update-ref", refName, "HEAD"], repo);
    return repo;
  }

  const read = (repo: string, ...args: string[]) =>
    cp.execFileSync("git", args, { cwd: repo, encoding: "utf8" });
  const refs = (repo: string) => read(repo, "for-each-ref", "--format=%(refname) %(objectname)");
  /** Deletes the ref and returns the Git commands that ran for it. */
  async function remove(repo: string, refName: string): Promise<string[][]> {
    const records: GitCommandRecord[] = [];
    await deleteOtherRef(createSimpleGit(repo), { repo, refName }, (record) => {
      records.push(record);
    });
    return records.map(({ args }) => args);
  }

  it.each(["refs/remotes/pr/172", "refs/original/refs/heads/pr/172", "refs/lt/pr/172"])(
    "removes %s, unmerged commit or not, and nothing else",
    async (refName) => {
      const repo = repoWith("refs/remotes/pr/171", "refs/original/refs/heads/pr/171");
      const unmerged = read(repo, "commit-tree", "HEAD^{tree}", "-m", "held by this ref only");
      git(["branch", "pr/172"], repo);
      git(["tag", "pr/172"], repo);
      const before = refs(repo);
      git(["update-ref", refName, unmerged.trim()], repo);
      expect(refs(repo)).not.toBe(before);

      // Git is asked for the names of the remotes, and then to delete: no server is.
      expect(await remove(repo, refName)).toEqual([
        ["remote"],
        ["update-ref", "--no-deref", "-d", refName]
      ]);

      expect(refs(repo)).toBe(before);
      // Gone already is a success too.
      await expect(remove(repo, refName)).resolves.toBeDefined();
    },
    TIMEOUT
  );

  it(
    "keeps the settings of a local branch with the same name",
    async () => {
      const repo = repoWith("refs/remotes/pr/172");
      git(["branch", "pr/172", "main"], repo);
      git(["config", "branch.pr/172.remote", "."], repo);
      git(["config", "branch.pr/172.merge", "refs/heads/main"], repo);
      git(["config", "branch.pr/172.description", "review notes"], repo);
      const settings = () => read(repo, "config", "--get-regexp", "^branch");
      const before = settings();

      await remove(repo, "refs/remotes/pr/172");

      expect(settings()).toBe(before);
    },
    TIMEOUT
  );

  it(
    "removes a symbolic ref itself, not the ref it names",
    async () => {
      const repo = repoWith("refs/remotes/pr/main");
      const before = refs(repo);
      git(["symbolic-ref", "refs/remotes/pr/HEAD", "refs/heads/main"], repo);

      await remove(repo, "refs/remotes/pr/HEAD");

      expect(refs(repo)).toBe(before);
    },
    TIMEOUT
  );

  it(
    "refuses a branch, a tag, the stash, a remote's ref and Git's own refs",
    async () => {
      const refused = [
        "refs/heads/kept",
        "refs/tags/kept",
        "refs/stash",
        "refs/notes/commits",
        "refs/prefetch/remotes/origin/main",
        "refs/replace/0123456789012345678901234567890123456789",
        "refs/remotes/origin/main",
        "refs/remotes/team/fork/main"
      ];
      const repo = repoWith(...refused);
      git(["remote", "add", "origin", "https://example.invalid/a.git"], repo);
      git(["remote", "add", "team/fork", "https://example.invalid/b.git"], repo);
      const before = refs(repo);

      // Neither a full ref name nor a way around the check.
      const notRefs = ["HEAD", "ORIG_HEAD", "heads/kept", "", "--stdin"];
      for (const refName of [...refused, ...notRefs]) {
        await expect(remove(repo, refName)).rejects.toThrow(`error.refNotDeletable ${refName}`);
      }
      // Git itself refuses a name that leaves its folder.
      await expect(remove(repo, "refs/original/../heads/kept")).rejects.toThrow();

      expect(refs(repo)).toBe(before);
      expect(read(repo, "symbolic-ref", "HEAD")).toBe("refs/heads/main\n");
    },
    TIMEOUT
  );
});
