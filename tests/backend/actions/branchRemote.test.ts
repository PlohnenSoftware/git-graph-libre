// SPDX-License-Identifier: AGPL-3.0-or-later

import * as cp from "node:child_process";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { git, makeRepo, removeDir } from "@tests/backend/helpers";
import type { SimpleGit } from "simple-git";
import { afterEach, describe, expect, it, vi } from "vitest";

import {
  deleteRemoteBranch,
  deleteRemoteTrackingBranch,
  fetchIntoLocalBranch,
  pullBranch,
  pushBranch,
  pushModeArg,
  updateBranchFromUpstream
} from "@/backend/actions/branchRemote";
import { createSimpleGit } from "@/backend/gitClient";
import type { GitPushBranchMode } from "@/backend/types";
import type { GitCommandRecord } from "@/backend/utils/gitRunner";

// `@/l10n` needs the `vscode` module; the backend project gets the key and
// arguments instead.
vi.mock("@/l10n", () => ({
  t: (key: string, ...args: string[]) => [key, ...args].join(" ")
}));

function gitWithRaw(raw: (args: string[]) => Promise<string>): SimpleGit {
  return { raw: vi.fn(raw) } as unknown as SimpleGit;
}

describe("branch remote actions", () => {
  it("pushes a branch to selected remotes with force-with-lease, upstream on the first only", async () => {
    const git = gitWithRaw(async () => "");

    await pushBranch(git, {
      repo: "/repo",
      branchName: "feature/menu",
      remotes: ["origin", "backup"],
      setUpstream: true,
      mode: "force-with-lease",
      noVerify: false
    });

    expect(git.raw).toHaveBeenNthCalledWith(1, [
      "push",
      "--set-upstream",
      "--force-with-lease",
      "origin",
      "feature/menu"
    ]);
    expect(git.raw).toHaveBeenNthCalledWith(2, [
      "push",
      "--force-with-lease",
      "backup",
      "feature/menu"
    ]);
  });

  it("never sets upstream on more than one remote, however many are selected", async () => {
    const git = gitWithRaw(async () => "");

    await pushBranch(git, {
      repo: "/repo",
      branchName: "feature/menu",
      remotes: ["origin", "backup", "mirror"],
      setUpstream: true,
      mode: "normal",
      noVerify: false
    });

    const pushes = vi.mocked(git.raw).mock.calls.map(([args]) => args);
    expect(pushes.map((args) => args.includes("--set-upstream"))).toEqual([true, false, false]);
  });

  it("rejects pushing when no remote is selected", async () => {
    const git = gitWithRaw(async () => "");

    await expect(
      pushBranch(git, {
        repo: "/repo",
        branchName: "feature/menu",
        remotes: [],
        setUpstream: true,
        mode: "normal",
        noVerify: false
      })
    ).rejects.toThrow("No remotes were selected");
  });

  it("fetches into a non-checked-out local branch with a refspec", async () => {
    const git = gitWithRaw(async (args) => (args[0] === "branch" ? "main\n" : ""));

    await fetchIntoLocalBranch(git, {
      repo: "/repo",
      remote: "origin",
      remoteBranch: "feature/menu",
      localBranch: "feature/menu",
      force: true
    });

    expect(git.raw).toHaveBeenNthCalledWith(1, ["branch", "--show-current"]);
    // The worktree list is read before Git is asked to fetch into the branch.
    expect(git.raw).toHaveBeenNthCalledWith(2, ["worktree", "list", "--porcelain", "-z"]);
    expect(git.raw).toHaveBeenNthCalledWith(3, [
      "fetch",
      "-f",
      "origin",
      "feature/menu:feature/menu"
    ]);
  });

  it("pulls when updating the checked-out branch without force", async () => {
    const git = gitWithRaw(async (args) => (args[0] === "branch" ? "feature/menu\n" : ""));

    await fetchIntoLocalBranch(git, {
      repo: "/repo",
      remote: "origin",
      remoteBranch: "feature/menu",
      localBranch: "feature/menu",
      force: false
    });

    expect(git.raw).toHaveBeenNthCalledWith(2, ["pull", "origin", "feature/menu"]);
  });

  it("fetches and hard-resets when force-updating the checked-out branch", async () => {
    const git = gitWithRaw(async (args) => (args[0] === "branch" ? "feature/menu\n" : ""));

    await fetchIntoLocalBranch(git, {
      repo: "/repo",
      remote: "origin",
      remoteBranch: "feature/menu",
      localBranch: "feature/menu",
      force: true
    });

    expect(git.raw).toHaveBeenNthCalledWith(2, ["fetch", "origin", "feature/menu"]);
    expect(git.raw).toHaveBeenNthCalledWith(3, ["reset", "--hard", "origin/feature/menu"]);
  });

  it("resolves a branch upstream in the backend before updating", async () => {
    const git = gitWithRaw(async (args) => {
      if (args[0] === "rev-parse") return "upstream/feature/menu\n";
      if (args[0] === "remote") return "origin\nupstream\n";
      if (args[0] === "branch") return "main\n";
      return "";
    });

    await updateBranchFromUpstream(git, {
      repo: "/repo",
      branchName: "feature/menu",
      force: false
    });

    expect(git.raw).toHaveBeenNthCalledWith(1, [
      "rev-parse",
      "--abbrev-ref",
      "--symbolic-full-name",
      "feature/menu@{upstream}"
    ]);
    expect(git.raw).toHaveBeenNthCalledWith(4, ["worktree", "list", "--porcelain", "-z"]);
    expect(git.raw).toHaveBeenNthCalledWith(5, ["fetch", "upstream", "feature/menu:feature/menu"]);
  });

  it("falls back to deleting a stale remote-tracking branch when the remote ref is gone", async () => {
    const records: GitCommandRecord[] = [];
    const git = gitWithRaw(async (args) => {
      if (args[0] === "push") throw new Error("remote ref does not exist");
      return args[0] === "remote" ? "origin\n" : "";
    });

    await deleteRemoteBranch(
      git,
      { repo: "/repo", remote: "origin", branchName: "deleted" },
      (record) => records.push(record)
    );

    expect(git.raw).toHaveBeenNthCalledWith(2, [
      "push",
      "origin",
      "--delete",
      "refs/heads/deleted"
    ]);
    expect(git.raw).toHaveBeenNthCalledWith(3, ["branch", "-d", "-r", "origin/deleted"]);
    expect(records.map((record) => record.success)).toEqual([true, false, true]);
  });

  it("never pushes a delete to a remote that is not configured", async () => {
    const git = gitWithRaw(async (args) => (args[0] === "remote" ? "origin\n" : ""));

    await expect(
      deleteRemoteBranch(git, { repo: "/repo", remote: "pr", branchName: "172" })
    ).rejects.toThrow("error.remoteNotConfigured pr");
    expect(vi.mocked(git.raw).mock.calls).toEqual([[["remote"]]]);
  });

  it("does not take a local upstream with a slash for a remote", async () => {
    const git = gitWithRaw(async (args) => {
      if (args[0] === "rev-parse") return "feature/base\n";
      return args[0] === "remote" ? "origin\n" : "";
    });

    await expect(
      updateBranchFromUpstream(git, { repo: "/repo", branchName: "topic", force: false })
    ).rejects.toThrow("Unable to parse upstream branch feature/base.");
    expect(git.raw).toHaveBeenCalledTimes(2);
  });

  it("deletes a remote branch using its full refs/heads/ ref name", async () => {
    const gitClient = gitWithRaw(async (args) => (args[0] === "remote" ? "origin\n" : ""));

    await deleteRemoteBranch(gitClient, {
      repo: "/repo",
      remote: "origin",
      branchName: "feature/menu"
    });

    expect(gitClient.raw).toHaveBeenCalledWith([
      "push",
      "origin",
      "--delete",
      "refs/heads/feature/menu"
    ]);
  });

  it("pulls a remote branch with merge options", async () => {
    const git = gitWithRaw(async () => "");

    await pullBranch(git, {
      repo: "/repo",
      remote: "origin",
      branchName: "release",
      createNewCommit: true,
      squash: false,
      noCommit: false,
      noVerify: false
    });
    await pullBranch(git, {
      repo: "/repo",
      remote: "origin",
      branchName: "release",
      createNewCommit: true,
      squash: true,
      noCommit: true,
      noVerify: true
    });
    await pullBranch(git, {
      repo: "/repo",
      remote: "origin",
      branchName: "release",
      createNewCommit: false,
      squash: false,
      noCommit: true,
      noVerify: false
    });

    expect(git.raw).toHaveBeenNthCalledWith(1, ["pull", "origin", "release", "--no-ff"]);
    expect(git.raw).toHaveBeenNthCalledWith(2, [
      "pull",
      "origin",
      "release",
      "--squash",
      "--no-rebase",
      "--no-commit",
      "--no-verify"
    ]);
    // A no-commit pull must not fast-forward or rebase past the flag.
    expect(git.raw).toHaveBeenNthCalledWith(3, [
      "pull",
      "origin",
      "release",
      "--no-ff",
      "--no-rebase",
      "--no-commit"
    ]);
  });

  it("pushes a branch while bypassing git hooks", async () => {
    const git = gitWithRaw(async () => "");

    await pushBranch(git, {
      repo: "/repo",
      branchName: "feature/menu",
      remotes: ["origin"],
      setUpstream: false,
      mode: "normal",
      noVerify: true
    });

    expect(git.raw).toHaveBeenCalledWith(["push", "--no-verify", "origin", "feature/menu"]);
  });

  it("maps only the three known push modes and refuses everything else", () => {
    expect(pushModeArg("normal")).toBeNull();
    expect(pushModeArg("force-with-lease")).toBe("--force-with-lease");
    expect(pushModeArg("force")).toBe("--force");

    for (const invalid of ["", "fast", "force_with_lease", "--mirror", undefined, null]) {
      expect(() => pushModeArg(invalid as unknown as GitPushBranchMode)).toThrow(
        /Unknown push mode/
      );
    }
  });

  it("pushes a branch with --force when force mode is explicitly requested", async () => {
    const git = gitWithRaw(async () => "");

    await pushBranch(git, {
      repo: "/repo",
      branchName: "feature/menu",
      remotes: ["origin"],
      setUpstream: false,
      mode: "force",
      noVerify: false
    });

    expect(git.raw).toHaveBeenCalledWith(["push", "--force", "origin", "feature/menu"]);
  });

  it.each(["unknown", "", undefined])(
    "refuses pushBranch with unknown push mode %s without starting Git",
    async (invalidMode) => {
      const records: GitCommandRecord[] = [];
      const git = gitWithRaw(async () => "");

      await expect(
        pushBranch(
          git,
          {
            repo: "/repo",
            branchName: "feature/menu",
            remotes: ["origin", "backup"],
            setUpstream: true,
            mode: invalidMode as unknown as GitPushBranchMode,
            noVerify: false
          },
          (record) => records.push(record)
        )
      ).rejects.toThrow(/Unknown push mode/);

      expect(git.raw).not.toHaveBeenCalled();
      expect(records).toEqual([]);
    }
  );
});

describe("deleteRemoteBranch (real Git)", () => {
  const tempDirs: string[] = [];

  function makeRemotePair(): { bare: string; local: string } {
    const bare = fs.mkdtempSync(path.join(os.tmpdir(), "ggl-remote-bare-"));
    tempDirs.push(bare);
    git(["init", "--bare"], bare);
    const local = makeRepo();
    tempDirs.push(local);
    git(["remote", "add", "origin", bare], local);
    git(["push", "origin", "main"], local);
    return { bare, local };
  }

  function refExists(ref: string, cwd: string): boolean {
    return cp.spawnSync("git", ["show-ref", "--verify", "--quiet", ref], { cwd }).status === 0;
  }

  afterEach(() => {
    while (tempDirs.length > 0) {
      removeDir(tempDirs.pop() as string);
    }
  });

  it("deletes an already-gone remote branch without error and removes its remote-tracking branch", async () => {
    const { bare, local } = makeRemotePair();
    git(["branch", "gone"], local);
    git(["push", "origin", "gone"], local);
    git(["branch", "-D", "gone"], bare);

    expect(refExists("refs/heads/gone", bare)).toBe(false);
    expect(refExists("refs/remotes/origin/gone", local)).toBe(true);

    const records: GitCommandRecord[] = [];
    await deleteRemoteBranch(
      createSimpleGit(local),
      { repo: local, remote: "origin", branchName: "gone" },
      (record) => records.push(record)
    );

    expect(refExists("refs/remotes/origin/gone", local)).toBe(false);
    // With the full ref, Git succeeds directly without falling back to matching
    // its (localized) "remote ref does not exist" error message.
    expect(records.map((record) => [record.label, record.success])).toEqual([
      ["branchRemote.remotes", true],
      ["branchRemote.deleteRemoteBranch", true]
    ]);
  });

  it("deletes only the remote branch when a tag has the same name, leaving the tag intact", async () => {
    const { bare, local } = makeRemotePair();
    git(["branch", "release"], local);
    git(["tag", "release"], local);
    git(["push", "origin", "refs/heads/release", "refs/tags/release"], local);

    expect(refExists("refs/heads/release", bare)).toBe(true);
    expect(refExists("refs/tags/release", bare)).toBe(true);
    expect(refExists("refs/remotes/origin/release", local)).toBe(true);

    await deleteRemoteBranch(createSimpleGit(local), {
      repo: local,
      remote: "origin",
      branchName: "release"
    });

    expect(refExists("refs/heads/release", bare)).toBe(false);
    expect(refExists("refs/remotes/origin/release", local)).toBe(false);
    expect(refExists("refs/tags/release", bare)).toBe(true);
    expect(refExists("refs/tags/release", local)).toBe(true);
  });
});

describe("deleteRemoteTrackingBranch (real Git)", () => {
  const tempDirs: string[] = [];

  afterEach(() => {
    while (tempDirs.length > 0) removeDir(tempDirs.pop() as string);
  });

  it("removes the one tracking ref, unmerged commit or not, and nothing else", async () => {
    const repo = makeRepo();
    tempDirs.push(repo);
    const tree = cp.execFileSync("git", ["rev-parse", "HEAD^{tree}"], { cwd: repo }).toString();
    const unmerged = cp
      .execFileSync("git", ["commit-tree", tree.trim(), "-m", "pr head"], { cwd: repo })
      .toString()
      .trim();
    git(["update-ref", "refs/remotes/pr/172", unmerged], repo);
    git(["update-ref", "refs/remotes/pr/171", unmerged], repo);
    git(["branch", "pr/172", "main"], repo);
    const read = (...args: string[]) => cp.execFileSync("git", args, { cwd: repo }).toString();
    const refs = () => read("for-each-ref", "--format=%(refname)");
    const before = refs();

    await deleteRemoteTrackingBranch(createSimpleGit(repo), { repo, refName: "pr/172" });

    expect(refs()).toBe(before.replace("refs/remotes/pr/172\n", ""));
  });

  it("keeps the settings of a local branch with the same name", async () => {
    const repo = makeRepo();
    tempDirs.push(repo);
    git(["update-ref", "refs/remotes/pr/172", "HEAD"], repo);
    git(["branch", "pr/172", "main"], repo);
    git(["config", "branch.pr/172.remote", "."], repo);
    git(["config", "branch.pr/172.merge", "refs/heads/main"], repo);
    git(["config", "branch.pr/172.description", "review notes"], repo);
    const settings = () =>
      cp.execFileSync("git", ["config", "--get-regexp", "^branch"], { cwd: repo }).toString();
    const before = settings();

    await deleteRemoteTrackingBranch(createSimpleGit(repo), { repo, refName: "pr/172" });

    expect(settings()).toBe(before);
  });

  it("removes a symbolic ref itself, not the ref it names", async () => {
    const repo = makeRepo();
    tempDirs.push(repo);
    git(["update-ref", "refs/remotes/pr/main", "HEAD"], repo);
    git(["symbolic-ref", "refs/remotes/pr/HEAD", "refs/remotes/pr/main"], repo);

    await deleteRemoteTrackingBranch(createSimpleGit(repo), { repo, refName: "pr/HEAD" });

    const refs = cp.execFileSync("git", ["for-each-ref", "--format=%(refname)", "refs/remotes"], {
      cwd: repo
    });
    expect(refs.toString()).toBe("refs/remotes/pr/main\n");
  });
});
