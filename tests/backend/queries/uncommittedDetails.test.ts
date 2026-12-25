// SPDX-License-Identifier: AGPL-3.0-or-later
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";

import { git, gitPath, makeRepo, removeDir } from "@tests/backend/helpers";
import type { SimpleGit } from "simple-git";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { createSimpleGit } from "@/backend/gitClient";
import { parseStatusEntries, uncommittedDetails } from "@/backend/queries/uncommittedDetails";

function gitWithRaw(stdout: string): SimpleGit {
  return { raw: vi.fn(async () => stdout) } as unknown as SimpleGit;
}

describe("parseStatusEntries", () => {
  it("returns empty lists for clean output", () => {
    expect(parseStatusEntries("")).toEqual({ staged: [], unstaged: [] });
  });

  it("splits staged and unstaged changes observed in real status output", () => {
    const stdout =
      " M mod.txt\0R  moved.txt\0renamed.txt\0A  staged-new.txt\0?? untracked.txt\0?? sub/\0";
    const { staged, unstaged } = parseStatusEntries(stdout);

    expect(staged.map((file) => file.path)).toEqual(["moved.txt", "staged-new.txt"]);
    expect(unstaged.map((file) => file.path)).toEqual(["mod.txt", "sub/", "untracked.txt"]);
    const moved = staged.find((file) => file.path === "moved.txt");
    expect(moved?.oldPath).toBe("renamed.txt");
    expect(moved?.stagedKind).toBe("R");
    const mod = unstaged.find((file) => file.path === "mod.txt");
    expect(mod?.unstagedKind).toBe("M");
    expect(mod?.stagedKind).toBeNull();
  });

  it("lists a both-staged-and-unstaged file in both lists", () => {
    const { staged, unstaged } = parseStatusEntries("MM both.txt\0");

    expect(staged).toHaveLength(1);
    expect(unstaged).toHaveLength(1);
    expect(staged[0]).toMatchObject({ path: "both.txt", stagedKind: "M", unstagedKind: null });
    expect(unstaged[0]).toMatchObject({ path: "both.txt", stagedKind: null, unstagedKind: "M" });
  });

  it("lists unmerged entries as unstaged only", () => {
    const { staged, unstaged } = parseStatusEntries("UU conflict.txt\0AA added.txt\0");

    expect(staged).toEqual([]);
    expect(unstaged.map((file) => file.path)).toEqual(["added.txt", "conflict.txt"]);
  });

  it("ignores ignored files and skips malformed fields", () => {
    const { staged, unstaged } = parseStatusEntries("!! ignored.log\0xx\0 M ok.txt\0");

    expect(staged).toEqual([]);
    expect(unstaged.map((file) => file.path)).toEqual(["ok.txt"]);
  });

  it("sorts each list by path", () => {
    const { staged, unstaged } = parseStatusEntries(" M z.txt\0 M a.txt\0A  m.txt\0A  b.txt\0");

    expect(staged.map((file) => file.path)).toEqual(["b.txt", "m.txt"]);
    expect(unstaged.map((file) => file.path)).toEqual(["a.txt", "z.txt"]);
  });
});

describe("uncommittedDetails", () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  it("queries porcelain status and parses the result", async () => {
    const git = gitWithRaw(" M work.txt\0A  added.txt\0");

    const result = await uncommittedDetails(git, { repo: "/repo" });

    expect(git.raw).toHaveBeenCalledWith([
      "status",
      "--porcelain=v1",
      "-z",
      "--untracked-files=normal"
    ]);
    expect(result.error).toBeNull();
    expect(result.changes?.staged.map((file) => file.path)).toEqual(["added.txt"]);
    expect(result.changes?.unstaged.map((file) => file.path)).toEqual(["work.txt"]);
  });

  it("returns a typed error when git fails", async () => {
    const git = {
      raw: vi.fn(async () => Promise.reject(new Error("fatal: not a git repository")))
    };

    const result = await uncommittedDetails(git as unknown as SimpleGit, { repo: "/repo" });

    expect(result.changes).toBeNull();
    expect(result.error).not.toBeNull();
    expect(result.error?.message).toContain("fatal: not a git repository");
  });
});

/**
 * Real Git, because the other-worktree read is the WT1 path in a new form:
 * it runs in another folder, and only a real linked worktree shows that the
 * files read are that folder's and the open worktree's read is untouched.
 */
describe("uncommittedDetails of another worktree (real Git)", () => {
  function makeRepoWithLinkedWorktree(): { repo: string; linked: string } {
    const repo = makeRepo();
    // A space and an umlaut in the worktree's own path: the path travels
    // from the page through the worktree list into a `git -C` argument.
    const linked = gitPath(fs.mkdtempSync(path.join(os.tmpdir(), "ngg wt3 ü-")));
    git(["worktree", "add", "--detach", linked, "HEAD"], repo);
    return { repo, linked };
  }

  function clientFor(repo: string): SimpleGit {
    return createSimpleGit({ baseDir: repo, binary: "git", allowWorktreeDirFlag: true });
  }

  it("reads the linked worktree's staged and unstaged files, and the open one stays its own", async () => {
    const { repo, linked } = makeRepoWithLinkedWorktree();
    try {
      fs.writeFileSync(path.join(linked, "f"), "changed in the linked worktree");
      fs.writeFileSync(path.join(linked, "änder ung.txt"), "staged in the linked worktree");
      git(["add", "änder ung.txt"], linked);
      fs.mkdirSync(path.join(linked, "sub"));
      fs.writeFileSync(path.join(linked, "sub", "new.txt"), "untracked");

      const gitClient = clientFor(repo);
      const other = await uncommittedDetails(gitClient, {
        repo,
        worktree: linked,
        binary: "git"
      });

      expect(other.error).toBeNull();
      expect(other.changes?.staged.map((file) => file.path)).toEqual(["änder ung.txt"]);
      expect(other.changes?.unstaged.map((file) => file.path)).toEqual(["f", "sub/"]);

      // The open worktree is clean, so its own read must not pick the linked
      // worktree's changes up.
      const open = await uncommittedDetails(gitClient, { repo, worktree: null, binary: "git" });
      expect(open.error).toBeNull();
      expect(open.changes).toEqual({ staged: [], unstaged: [] });
    } finally {
      removeDir(linked);
      removeDir(repo);
    }
  });

  it("refuses a folder that is not a worktree of the repository", async () => {
    const { repo, linked } = makeRepoWithLinkedWorktree();
    try {
      const result = await uncommittedDetails(clientFor(repo), {
        repo,
        worktree: path.join(repo, "no-such-worktree"),
        binary: "git"
      });

      expect(result.changes).toBeNull();
      expect(result.error?.message).toContain("Not a worktree of this repository");
    } finally {
      removeDir(linked);
      removeDir(repo);
    }
  });

  it("refuses a stale worktree whose folder is gone", async () => {
    const { repo, linked } = makeRepoWithLinkedWorktree();
    try {
      removeDir(linked);

      const result = await uncommittedDetails(clientFor(repo), {
        repo,
        worktree: linked,
        binary: "git"
      });

      expect(result.changes).toBeNull();
      expect(result.error).not.toBeNull();
    } finally {
      removeDir(repo);
    }
  });
});
