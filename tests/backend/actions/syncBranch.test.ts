// SPDX-License-Identifier: AGPL-3.0-or-later

import * as fs from "node:fs";
import * as path from "node:path";

import { afterEach, describe, expect, it, vi } from "vitest";

import { syncBranch } from "@/backend/actions/syncBranch";

import { git } from "../helpers";
import {
  bareRev,
  clientFor,
  commitEmpty,
  commitFile,
  gitOutput,
  makeSyncWorld,
  push,
  readFile,
  removeFixtures,
  rev,
  syncAction,
  syncState,
  syncWith,
  writeFile
} from "../syncFixture";

vi.mock("@/l10n", () => ({ t: (key: string, ...args: string[]) => [key, ...args].join(" ") }));

afterEach(removeFixtures);

function status(repo: string): string {
  return gitOutput(["status", "--porcelain"], repo);
}

describe("syncBranch fast-forward", () => {
  it("fast-forwards the checked-out branch and its files", async () => {
    const { bare, mine, other } = makeSyncWorld();
    commitFile(other, "f", "newer\n", "newer");
    push(other);

    const state = await syncWith(mine, "main", "fastForward");

    expect(state.state).toBe("behind");
    expect(rev(mine, "main")).toBe(bareRev(bare));
    expect(readFile(mine, "f")).toBe("newer\n");
  });

  it("leaves an unrelated dirty file alone when fast-forwarding", async () => {
    const { mine, other } = makeSyncWorld();
    commitFile(other, "theirs", "theirs\n", "theirs");
    push(other);
    writeFile(mine, "f", "dirty\n");

    await syncWith(mine, "main", "fastForward");

    expect(readFile(mine, "f")).toBe("dirty\n");
    expect(readFile(mine, "theirs")).toBe("theirs\n");
  });

  it("stops when fast-forwarding would overwrite a dirty file", async () => {
    const { mine, other } = makeSyncWorld();
    commitFile(other, "f", "newer\n", "newer");
    push(other);
    writeFile(mine, "f", "dirty\n");
    const before = rev(mine, "main");
    const state = await syncState(mine);

    await expect(syncAction(mine, "main", "fastForward", state)).rejects.toThrow();

    expect(rev(mine, "main")).toBe(before);
    expect(readFile(mine, "f")).toBe("dirty\n");
  });

  it("moves a branch that no worktree has checked out, by name only", async () => {
    const { bare, mine, other } = makeSyncWorld();
    git(["checkout", "-q", "-b", "topic"], other);
    git(["push", "-q", "-u", "origin", "topic"], other);
    git(["fetch", "-q", "origin"], mine);
    git(["branch", "--track", "topic", "origin/topic"], mine);
    commitFile(other, "f", "topic newer\n", "topic newer");
    git(["push", "-q", "origin", "topic"], other);

    await syncWith(mine, "topic", "fastForward");

    expect(rev(mine, "topic")).toBe(bareRev(bare, "topic"));
    // The checked-out main worktree never saw the topic change.
    expect(readFile(mine, "f")).toBe("base\n");
    expect(rev(mine, "HEAD")).toBe(rev(mine, "main"));
  });
});

describe("syncBranch push", () => {
  it("pushes an ahead branch to its upstream", async () => {
    const { bare, mine } = makeSyncWorld();
    commitEmpty(mine, "mine");

    await syncWith(mine, "main", "push");

    expect(bareRev(bare)).toBe(rev(mine, "main"));
  });

  it("pushes to the branch's other name on the remote", async () => {
    const { bare, mine } = makeSyncWorld();
    git(["checkout", "-q", "-b", "mine-name"], mine);
    git(["push", "-q", "-u", "origin", "mine-name:remote-name"], mine);
    commitEmpty(mine, "ahead");

    await syncWith(mine, "mine-name", "push");

    expect(bareRev(bare, "remote-name")).toBe(rev(mine, "mine-name"));
  });

  it("never forces when someone pushed between the question and the answer", async () => {
    const { bare, mine, other } = makeSyncWorld();
    commitFile(mine, "ours", "ours\n", "ours");
    const state = await syncState(mine);
    commitFile(other, "theirs", "theirs\n", "theirs");
    push(other);
    const remoteTip = bareRev(bare);

    await expect(syncAction(mine, "main", "push", state)).rejects.toThrow();

    expect(bareRev(bare)).toBe(remoteTip);
    expect(rev(mine, "main")).toBe(state.localHash);
  });

  it("does nothing when the local branch moved since the question", async () => {
    const { bare, mine } = makeSyncWorld();
    commitEmpty(mine, "first");
    const state = await syncState(mine);
    commitEmpty(mine, "second");
    const remoteTip = bareRev(bare);

    await expect(syncAction(mine, "main", "push", state)).rejects.toThrow(
      "error.syncChangedMeanwhile"
    );

    expect(bareRev(bare)).toBe(remoteTip);
  });

  it("keeps the user's hooks on: a refusing pre-push hook stops the push", async () => {
    const { bare, mine } = makeSyncWorld();
    const hook = path.join(mine, ".git", "hooks", "pre-push");
    fs.writeFileSync(hook, "#!/bin/sh\nexit 1\n");
    // Git on Linux and macOS skips a hook that is not executable.
    fs.chmodSync(hook, 0o755);
    commitEmpty(mine, "mine");
    const remoteTip = bareRev(bare);
    const state = await syncState(mine);

    await expect(syncAction(mine, "main", "push", state)).rejects.toThrow();

    expect(bareRev(bare)).toBe(remoteTip);
  });

  it("refuses to push when pushes go to another remote", async () => {
    const { bare, root, mine } = makeSyncWorld();
    git(["init", "--bare", "-b", "main", `${root}/fork.git`], root);
    git(["remote", "add", "fork", `${root}/fork.git`], mine);
    git(["config", "branch.main.pushRemote", "fork"], mine);
    commitEmpty(mine, "mine");
    const remoteTip = bareRev(bare);
    const state = await syncState(mine);

    await expect(syncAction(mine, "main", "push", state)).rejects.toThrow(
      "error.syncPushElsewhere"
    );

    expect(bareRev(bare)).toBe(remoteTip);
    expect(() => bareRev(`${root}/fork.git`)).toThrow();
  });
});

describe("syncBranch rebase and merge", () => {
  function divergedWorld(conflict = false) {
    const world = makeSyncWorld();
    if (conflict) {
      commitFile(world.other, "f", "theirs\n", "theirs");
      push(world.other);
      commitFile(world.mine, "f", "ours\n", "ours");
    } else {
      commitFile(world.other, "theirs", "theirs\n", "theirs");
      push(world.other);
      commitFile(world.mine, "ours", "ours\n", "ours");
    }
    return world;
  }

  it("rebases a diverged branch onto its upstream and pushes it", async () => {
    const { bare, mine, other } = divergedWorld();
    const theirTip = rev(other, "main");

    await syncWith(mine, "main", "rebase");

    expect(bareRev(bare)).toBe(rev(mine, "main"));
    expect(rev(mine, "main~1")).toBe(theirTip);
    expect(readFile(mine, "ours")).toBe("ours\n");
    expect(readFile(mine, "theirs")).toBe("theirs\n");
    expect(status(mine)).toBe("");
  });

  it("merges a diverged branch with its upstream and pushes it", async () => {
    const { bare, mine } = divergedWorld();

    await syncWith(mine, "main", "merge");

    expect(bareRev(bare)).toBe(rev(mine, "main"));
    expect(gitOutput(["rev-list", "--parents", "-n", "1", "main"], mine).split(" ")).toHaveLength(
      3
    );
    expect(status(mine)).toBe("");
  });

  it("writes Git's own merge subject with the short upstream name", async () => {
    const { bare, mine } = divergedWorld();

    await syncWith(mine, "main", "merge");

    const subject = gitOutput(["log", "-1", "--format=%s", "main"], mine);
    expect(subject).toContain("Merge remote-tracking branch 'origin/main'");
    expect(subject).not.toContain("refs/remotes");
    expect(gitOutput(["log", "-1", "--format=%s", "main"], bare)).toBe(subject);
  });

  it("still merges the upstream when a local branch shadows its short name", async () => {
    const { bare, mine } = divergedWorld();
    // refs/heads/origin/main wins over refs/remotes/origin/main for the
    // short name, so the short name must not be trusted here.
    git(["branch", "origin/main", "HEAD~1"], mine);
    const state = await syncState(mine);

    await syncAction(mine, "main", "merge", state);

    const parents = gitOutput(["rev-list", "--parents", "-n", "1", "main"], mine).split(" ");
    expect(parents).toHaveLength(3);
    expect(parents[2]).toBe(state.upstreamHash);
    expect(readFile(mine, "theirs")).toBe("theirs\n");
    expect(bareRev(bare)).toBe(rev(mine, "main"));
  });

  it("undoes a conflicting rebase: branch, index and files as before, nothing pushed", async () => {
    const { bare, mine } = divergedWorld(true);
    const before = rev(mine, "main");
    const remoteTip = bareRev(bare);
    const state = await syncState(mine);

    await expect(syncAction(mine, "main", "rebase", state)).rejects.toThrow(
      "error.syncRebaseConflict f"
    );

    expect(rev(mine, "main")).toBe(before);
    expect(rev(mine, "HEAD")).toBe(before);
    expect(readFile(mine, "f")).toBe("ours\n");
    expect(status(mine)).toBe("");
    expect(fs.existsSync(path.join(mine, ".git", "rebase-merge"))).toBe(false);
    expect(fs.existsSync(path.join(mine, ".git", "rebase-apply"))).toBe(false);
    expect(bareRev(bare)).toBe(remoteTip);
  });

  it("undoes a conflicting merge the same way", async () => {
    const { bare, mine } = divergedWorld(true);
    const before = rev(mine, "main");
    const remoteTip = bareRev(bare);
    const state = await syncState(mine);

    await expect(syncAction(mine, "main", "merge", state)).rejects.toThrow(
      "error.syncMergeConflict f"
    );

    expect(rev(mine, "main")).toBe(before);
    expect(readFile(mine, "f")).toBe("ours\n");
    expect(status(mine)).toBe("");
    expect(fs.existsSync(path.join(mine, ".git", "MERGE_HEAD"))).toBe(false);
    expect(bareRev(bare)).toBe(remoteTip);
  });

  it("keeps the rebase and says so when the push after it is refused", async () => {
    const { bare, mine, other } = divergedWorld();
    const state = await syncState(mine);
    commitFile(other, "more", "more\n", "more");
    push(other);
    const remoteTip = bareRev(bare);

    await expect(syncAction(mine, "main", "rebase", state)).rejects.toThrow(
      "error.syncRebasedNotPushed"
    );

    // The local rebase stays, on top of the upstream tip the question saw.
    expect(rev(mine, "main")).not.toBe(state.localHash);
    expect(rev(mine, "main~1")).toBe(state.upstreamHash);
    expect(bareRev(bare)).toBe(remoteTip);
    expect(status(mine)).toBe("");
  });

  it("refuses a rebase in a worktree with uncommitted changes", async () => {
    const { bare, mine } = divergedWorld();
    writeFile(mine, "f", "dirty\n");
    const before = rev(mine, "main");
    const remoteTip = bareRev(bare);
    const state = await syncState(mine);

    await expect(syncAction(mine, "main", "rebase", state)).rejects.toThrow(
      "error.syncWorktreeDirty"
    );

    expect(rev(mine, "main")).toBe(before);
    expect(readFile(mine, "f")).toBe("dirty\n");
    expect(bareRev(bare)).toBe(remoteTip);
  });

  it("refuses a merge for a branch checked out nowhere", async () => {
    const { mine, other } = makeSyncWorld();
    git(["checkout", "-q", "-b", "topic"], other);
    git(["push", "-q", "-u", "origin", "topic"], other);
    git(["fetch", "-q", "origin"], mine);
    git(["branch", "--track", "topic", "origin/topic"], mine);
    const state = await syncState(mine, "topic");

    await expect(syncAction(mine, "topic", "merge", state)).rejects.toThrow(
      "error.syncNotCheckedOut"
    );
  });
});

describe("syncBranch in another worktree and against a rewritten remote", () => {
  function worktreeWorld() {
    const world = makeSyncWorld();
    const { mine, other, root } = world;
    git(["checkout", "-q", "-b", "topic"], other);
    git(["push", "-q", "-u", "origin", "topic"], other);
    git(["fetch", "-q", "origin"], mine);
    git(["branch", "--track", "topic", "origin/topic"], mine);
    const worktree = `${root}/wt-topic`;
    git(["worktree", "add", "-q", worktree, "topic"], mine);
    return { ...world, worktree };
  }

  it("fast-forwards a branch in its own worktree, and the client still answers for its repo", async () => {
    const { bare, mine, other, worktree } = worktreeWorld();
    commitFile(other, "f", "topic newer\n", "topic newer");
    git(["push", "-q", "origin", "topic"], other);
    const client = clientFor(mine);
    const state = await syncState(mine, "topic");

    await syncBranch(client, {
      repo: mine,
      branchName: "topic",
      method: "fastForward",
      localHash: state.localHash ?? "",
      upstreamHash: state.upstreamHash ?? "",
      binary: "git"
    });

    expect(rev(mine, "topic")).toBe(bareRev(bare, "topic"));
    expect(readFile(worktree, "f")).toBe("topic newer\n");
    // The shared client was never moved: it still reads the main repository.
    expect(await syncState(mine, "main")).toMatchObject({ state: "upToDate", error: null });
    expect(readFile(mine, "f")).toBe("base\n");
  });

  it("refuses a rebase in another worktree that has changes", async () => {
    const { mine, other, worktree } = worktreeWorld();
    commitFile(other, "theirs", "theirs\n", "theirs");
    git(["push", "-q", "origin", "topic"], other);
    commitFile(worktree, "ours", "ours\n", "ours");
    writeFile(worktree, "f", "dirty\n");
    const before = rev(mine, "topic");
    const state = await syncState(mine, "topic");

    await expect(syncAction(mine, "topic", "rebase", state)).rejects.toThrow(
      "error.syncWorktreeDirty"
    );

    expect(rev(mine, "topic")).toBe(before);
    expect(readFile(worktree, "f")).toBe("dirty\n");
  });

  it("never pushes a rewritten remote branch back, even when asked directly", async () => {
    const { bare, mine, other } = makeSyncWorld();
    commitFile(other, "f", "shared\n", "shared2");
    push(other);
    git(["fetch", "-q", "origin"], mine);
    git(["merge", "-q", "--ff-only", "origin/main"], mine);
    commitFile(mine, "ours", "ours\n", "mine");
    git(["reset", "-q", "--hard", "HEAD~1"], other);
    git(["push", "-q", "--force", "origin", "main"], other);
    const state = await syncState(mine);
    expect(state.state).toBe("rewritten");
    const remoteTip = bareRev(bare);

    await expect(syncAction(mine, "main", "push", state)).rejects.toThrow("error.syncRewritten");

    expect(bareRev(bare)).toBe(remoteTip);
    expect(gitOutput(["log", "--format=%s", "main"], bare)).not.toContain("shared2");
  });
});
