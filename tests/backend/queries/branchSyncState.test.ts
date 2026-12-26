// SPDX-License-Identifier: AGPL-3.0-or-later

import { afterEach, describe, expect, it, vi } from "vitest";

import { git, removeDir } from "../helpers";
import {
  bareRev,
  commitEmpty,
  commitFile,
  makeSyncWorld,
  push,
  readFile,
  removeFixtures,
  rev,
  syncState,
  writeFile
} from "../syncFixture";

vi.mock("@/l10n", () => ({ t: (key: string, ...args: string[]) => [key, ...args].join(" ") }));

afterEach(removeFixtures);

describe("branchSyncState", () => {
  it("says up to date when both tips are the same", async () => {
    const { mine } = makeSyncWorld();

    const result = await syncState(mine);

    expect(result.error).toBeNull();
    expect(result.state).toBe("upToDate");
    expect(result.ahead).toBe(0);
    expect(result.behind).toBe(0);
    expect(result.upstream).toBe("refs/remotes/origin/main");
    expect(result.upstreamRemote).toBe("origin");
    expect(result.upstreamRemoteRef).toBe("refs/heads/main");
    expect(result.pushElsewhere).toBe(false);
    expect(result.localHash).toBe(rev(mine, "main"));
    expect(result.upstreamHash).toBe(result.localHash);
    expect(result.worktreePath).toBe(mine);
  });

  it("fetches and says behind, without moving the local branch", async () => {
    const { bare, mine, other } = makeSyncWorld();
    commitFile(other, "f", "newer\n", "newer");
    push(other);
    const before = rev(mine, "main");

    const result = await syncState(mine);

    expect(result.state).toBe("behind");
    expect(result.behind).toBe(1);
    expect(result.ahead).toBe(0);
    expect(result.upstreamHash).toBe(bareRev(bare));
    expect(rev(mine, "main")).toBe(before);
    expect(readFile(mine, "f")).toBe("base\n");
  });

  it("says ahead for an unpublished commit", async () => {
    const { mine } = makeSyncWorld();
    commitEmpty(mine, "mine");

    const result = await syncState(mine);

    expect(result.state).toBe("ahead");
    expect(result.ahead).toBe(1);
    expect(result.behind).toBe(0);
  });

  it("says diverged and predicts a clean merge for different files", async () => {
    const { mine, other } = makeSyncWorld();
    commitFile(other, "theirs", "theirs\n", "theirs");
    push(other);
    commitFile(mine, "ours", "ours\n", "ours");

    const result = await syncState(mine);

    expect(result.state).toBe("diverged");
    expect(result.ahead).toBe(1);
    expect(result.behind).toBe(1);
    expect(result.mergeConflictFiles).toEqual([]);
    expect(result.preferredMethod).toBe("merge");
    expect(result.worktreeClean).toBe(true);
    expect(result.operation).toBeNull();
  });

  it("names the files a merge would conflict in", async () => {
    const { mine, other } = makeSyncWorld();
    commitFile(other, "f", "theirs\n", "theirs");
    push(other);
    commitFile(mine, "f", "ours\n", "ours");

    const result = await syncState(mine);

    expect(result.state).toBe("diverged");
    expect(result.mergeConflictFiles).toEqual(["f"]);
  });

  it("preselects rebase from pull.rebase, and the branch setting wins over it", async () => {
    const { mine, other } = makeSyncWorld();
    commitFile(other, "theirs", "theirs\n", "theirs");
    push(other);
    commitFile(mine, "ours", "ours\n", "ours");
    git(["config", "pull.rebase", "true"], mine);

    expect((await syncState(mine)).preferredMethod).toBe("rebase");

    git(["config", "branch.main.rebase", "false"], mine);
    expect((await syncState(mine)).preferredMethod).toBe("merge");
  });

  it("counts the branch's own merge commits", async () => {
    const { mine, other } = makeSyncWorld();
    git(["checkout", "-q", "-b", "side"], mine);
    commitFile(mine, "side", "side\n", "side");
    git(["checkout", "-q", "main"], mine);
    git(["merge", "-q", "--no-ff", "-m", "merge side", "side"], mine);
    commitFile(other, "theirs", "theirs\n", "theirs");
    push(other);

    const result = await syncState(mine);

    expect(result.state).toBe("diverged");
    expect(result.mergeCommits).toBe(1);
  });
});

describe("branchSyncState where Sync must stop", () => {
  it("says noUpstream for a branch that tracks nothing", async () => {
    const { mine } = makeSyncWorld();
    git(["branch", "local-only"], mine);

    const result = await syncState(mine, "local-only");

    expect(result.error).toBeNull();
    expect(result.state).toBe("noUpstream");
  });

  it("says localUpstream when the upstream is a local branch", async () => {
    const { mine } = makeSyncWorld();
    git(["branch", "--track", "side", "main"], mine);

    const result = await syncState(mine, "side");

    expect(result.state).toBe("localUpstream");
    expect(result.upstream).toBe("refs/heads/main");
  });

  it("reports a missing branch as an error naming it", async () => {
    const { mine } = makeSyncWorld();

    const result = await syncState(mine, "no-such-branch");

    expect(result.state).toBeNull();
    expect(result.error?.message).toBe("error.syncNoBranch no-such-branch");
  });

  it("says remoteBranchGone, not up to date, when the remote deleted the branch", async () => {
    const { mine, other } = makeSyncWorld();
    git(["checkout", "-q", "-b", "topic"], other);
    git(["push", "-q", "-u", "origin", "topic"], other);
    git(["fetch", "-q", "origin"], mine);
    git(["branch", "--track", "topic", "origin/topic"], mine);
    git(["push", "-q", "origin", "--delete", "topic"], other);

    const result = await syncState(mine, "topic");

    expect(result.error).toBeNull();
    expect(result.state).toBe("remoteBranchGone");
    // The stale remote-tracking ref is still here; it must not read as current.
    expect(rev(mine, "origin/topic")).toBe(rev(mine, "topic"));
  });

  it("works when the branch has another name on the remote", async () => {
    const { bare, mine } = makeSyncWorld();
    git(["checkout", "-q", "-b", "mine-name"], mine);
    git(["push", "-q", "-u", "origin", "mine-name:remote-name"], mine);
    git(["checkout", "-q", "main"], mine);
    commitEmpty(mine, "unrelated");
    git(["checkout", "-q", "mine-name"], mine);
    commitEmpty(mine, "ahead");

    const result = await syncState(mine, "mine-name");

    expect(result.state).toBe("ahead");
    expect(result.upstreamRemoteRef).toBe("refs/heads/remote-name");
    expect(result.upstream).toBe("refs/remotes/origin/remote-name");
    expect(result.upstreamHash).toBe(bareRev(bare, "remote-name"));
  });

  it("says pushes go elsewhere when the push remote differs", async () => {
    const { root, mine } = makeSyncWorld();
    git(["init", "--bare", "-b", "main", `${root}/fork.git`], root);
    git(["remote", "add", "fork", `${root}/fork.git`], mine);
    git(["config", "branch.main.pushRemote", "fork"], mine);
    commitEmpty(mine, "mine");

    const result = await syncState(mine);

    expect(result.state).toBe("ahead");
    expect(result.pushRemote).toBe("fork");
    expect(result.upstreamRemote).toBe("origin");
    expect(result.pushElsewhere).toBe(true);
  });

  it("reports a fetch failure that is not a deleted branch as an error", async () => {
    const { root, mine } = makeSyncWorld();
    git(["remote", "set-url", "origin", `${root}/missing.git`], mine);

    const result = await syncState(mine);

    expect(result.state).toBeNull();
    expect(result.error).not.toBeNull();
  });
});

describe("branchSyncState and a rewritten remote branch", () => {
  /** `other` drops the shared commit from the remote; `mine` still builds on it. */
  function rewrittenWorld() {
    const world = makeSyncWorld();
    commitFile(world.other, "f", "shared\n", "shared2");
    push(world.other);
    git(["fetch", "-q", "origin"], world.mine);
    git(["merge", "-q", "--ff-only", "origin/main"], world.mine);
    commitFile(world.mine, "ours", "ours\n", "mine");
    git(["reset", "-q", "--hard", "HEAD~1"], world.other);
    return world;
  }

  it("says rewritten when only a commit was removed, which reads as plain ahead", async () => {
    const { mine, other } = rewrittenWorld();
    git(["push", "-q", "--force", "origin", "main"], other);

    const result = await syncState(mine);

    expect(result.ahead).toBe(2);
    expect(result.behind).toBe(0);
    expect(result.state).toBe("rewritten");
  });

  it("says rewritten when the rewrite also adds a commit, which reads as diverged", async () => {
    const { mine, other } = rewrittenWorld();
    commitFile(other, "theirs", "theirs\n", "replacement");
    git(["push", "-q", "--force", "origin", "main"], other);

    const result = await syncState(mine);

    expect(result.ahead).toBe(2);
    expect(result.behind).toBe(1);
    expect(result.state).toBe("rewritten");
  });

  it("does not call an ordinary diverged branch rewritten", async () => {
    const { mine, other } = makeSyncWorld();
    commitFile(other, "theirs", "theirs\n", "theirs");
    push(other);
    commitFile(mine, "ours", "ours\n", "ours");

    expect((await syncState(mine)).state).toBe("diverged");
  });
});

describe("branchSyncState in another worktree", () => {
  function worktreeWorld() {
    const world = makeSyncWorld();
    const { mine, other, root } = world;
    git(["checkout", "-q", "-b", "topic"], other);
    git(["push", "-q", "-u", "origin", "topic"], other);
    git(["fetch", "-q", "origin"], mine);
    git(["branch", "--track", "topic", "origin/topic"], mine);
    const worktree = `${root}/wt-topic`;
    git(["worktree", "add", "-q", worktree, "topic"], mine);
    git(["config", "user.email", "t@t.com"], worktree);
    git(["config", "user.name", "T"], worktree);
    return { ...world, worktree };
  }

  it("names the other worktree and says it is clean", async () => {
    const { mine, other, worktree } = worktreeWorld();
    commitFile(other, "theirs", "theirs\n", "theirs");
    git(["push", "-q", "origin", "topic"], other);
    commitFile(worktree, "ours", "ours\n", "ours");

    const result = await syncState(mine, "topic");

    expect(result.state).toBe("diverged");
    expect(result.worktreePath).toBe(worktree);
    expect(result.worktreeClean).toBe(true);
  });

  it("says the other worktree is not clean when it has changes", async () => {
    const { mine, other, worktree } = worktreeWorld();
    commitFile(other, "theirs", "theirs\n", "theirs");
    git(["push", "-q", "origin", "topic"], other);
    commitFile(worktree, "ours", "ours\n", "ours");
    writeFile(worktree, "f", "dirty\n");

    const result = await syncState(mine, "topic");

    expect(result.state).toBe("diverged");
    expect(result.worktreeClean).toBe(false);
  });

  it("reports an operation already in progress there", async () => {
    const { mine, other } = makeSyncWorld();
    commitFile(other, "f", "theirs\n", "theirs");
    push(other);
    commitFile(mine, "f", "ours\n", "ours");
    git(["fetch", "-q", "origin"], mine);
    expect(() => git(["merge", "origin/main"], mine)).toThrow();

    const result = await syncState(mine);

    expect(result.state).toBe("diverged");
    expect(result.operation).toBe("merge");
    git(["merge", "--abort"], mine);
  });

  it("still answers when the other worktree's folder is gone, and blocks like dirty", async () => {
    const { mine, other, worktree } = worktreeWorld();
    commitFile(other, "theirs", "theirs\n", "theirs");
    git(["push", "-q", "origin", "topic"], other);
    commitFile(worktree, "ours", "ours\n", "ours");
    // The folder vanishes behind Git's back; the worktree entry stays.
    removeDir(worktree);

    const result = await syncState(mine, "topic");

    expect(result.error).toBeNull();
    expect(result.state).toBe("diverged");
    expect(result.operation).toBeNull();
    expect(result.worktreeClean).toBeNull();
  });

  it("still answers when Git speaks another language", async () => {
    const { mine, other } = makeSyncWorld();
    commitFile(other, "f", "newer\n", "newer");
    push(other);

    const before = process.env.LANGUAGE;
    process.env.LANGUAGE = "de_DE.UTF-8";
    try {
      const result = await syncState(mine);
      expect(result.state).toBe("behind");
      expect(result.behind).toBe(1);
    } finally {
      if (before === undefined) delete process.env.LANGUAGE;
      else process.env.LANGUAGE = before;
    }
  });
});
