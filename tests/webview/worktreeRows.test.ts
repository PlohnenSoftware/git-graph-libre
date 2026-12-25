// SPDX-License-Identifier: AGPL-3.0-or-later

import { describe, expect, it } from "vitest";

import type { GitCommitNode, GitWorktree, WorktreeChangeStatus } from "@/backend/types";
import { findCommitIndexes } from "@/webview/commitFind";
import { mergeableSelection } from "@/webview/multiMergeDialog";
import {
  isCommitRow,
  withWorktreeRows,
  worktreeChangesMessage,
  worktreeRowHash
} from "@/webview/worktreeRows";

const TEMPLATE = "Uncommitted Changes ({0})";

function makeCommit(hash: string, parentHashes: string[] = []): GitCommitNode {
  return {
    hash,
    parentHashes,
    author: "Dev",
    email: "dev@example.com",
    date: 1_700_000_000,
    message: `Commit ${hash}`,
    refs: []
  };
}

function makeWorktree(overrides: Partial<GitWorktree> = {}): GitWorktree {
  return {
    path: "/repos/other",
    head: "abc123",
    branch: "feature",
    detached: false,
    bare: false,
    isMain: false,
    isCurrent: false,
    locked: null,
    prunable: null,
    ...overrides
  };
}

function dirty(count: number, truncated = false): WorktreeChangeStatus {
  return { state: "dirty", count, truncated };
}

function hashes(commits: readonly GitCommitNode[]): string[] {
  return commits.map((commit) => commit.hash);
}

describe("withWorktreeRows", () => {
  it("puts the row directly above the commit its worktree is on", () => {
    const commits = [
      makeCommit("newer", ["abc123"]),
      makeCommit("abc123", ["older"]),
      makeCommit("older")
    ];
    const worktree = makeWorktree();

    const page = withWorktreeRows(
      commits,
      [worktree],
      new Map([[worktree.path, dirty(3)]]),
      TEMPLATE
    );

    expect(hashes(page)).toEqual(["newer", worktreeRowHash("/repos/other"), "abc123", "older"]);
    const row = page[1];
    expect(row.worktreeChanges).toEqual({ path: "/repos/other", count: 3, truncated: false });
    expect(row.parentHashes).toEqual(["abc123"]);
    expect(row.refs).toEqual([]);
    expect(row.author).toBe("");
    expect(row.email).toBe("");
    expect(row.signature).toBeNull();
    expect(row.date).toBe(0);
    expect(row.message).toBe("Uncommitted Changes (3)");
  });

  it("says 20+ for a capped count", () => {
    expect(worktreeChangesMessage(TEMPLATE, dirty(20, true))).toBe("Uncommitted Changes (20+)");
    expect(worktreeChangesMessage(TEMPLATE, dirty(7))).toBe("Uncommitted Changes (7)");
  });

  it("puts two worktrees on one commit above it, in worktree order", () => {
    const first = makeWorktree({ path: "/repos/first" });
    const second = makeWorktree({ path: "/repos/second", branch: null, detached: true });

    const page = withWorktreeRows(
      [makeCommit("abc123")],
      [first, second],
      new Map([
        [first.path, dirty(1)],
        [second.path, dirty(2)]
      ]),
      TEMPLATE
    );

    expect(hashes(page)).toEqual([
      worktreeRowHash("/repos/first"),
      worktreeRowHash("/repos/second"),
      "abc123"
    ]);
  });

  it("keeps a stash row on the same commit, above its base like the worktree row", () => {
    const stash: GitCommitNode = {
      ...makeCommit("stash123", ["abc123"]),
      message: "WIP on main",
      stash: { ref: "stash@{0}" }
    };
    const worktree = makeWorktree();

    const page = withWorktreeRows(
      [stash, makeCommit("abc123")],
      [worktree],
      new Map([[worktree.path, dirty(4)]]),
      TEMPLATE
    );

    expect(hashes(page)).toEqual(["stash123", worktreeRowHash("/repos/other"), "abc123"]);
  });

  it("keeps the open worktree's row first when another worktree sits on HEAD", () => {
    const uncommitted: GitCommitNode = {
      ...makeCommit("*", ["abc123"]),
      message: "Uncommitted Changes (2)"
    };
    const worktree = makeWorktree();

    const page = withWorktreeRows(
      [uncommitted, makeCommit("abc123")],
      [worktree],
      new Map([[worktree.path, dirty(5)]]),
      TEMPLATE
    );

    expect(hashes(page)).toEqual(["*", worktreeRowHash("/repos/other"), "abc123"]);
  });

  it.each([
    ["a clean worktree", makeWorktree(), { state: "clean", count: 0, truncated: false }],
    ["an unread worktree", makeWorktree(), { state: "unknown", count: 0, truncated: false }],
    ["a stale worktree", makeWorktree({ prunable: { reason: "gone" } }), dirty(2)],
    ["a bare worktree", makeWorktree({ bare: true, head: null }), dirty(2)],
    ["the open worktree", makeWorktree({ isCurrent: true, isMain: true }), dirty(2)],
    ["a worktree with no HEAD commit", makeWorktree({ head: null }), dirty(2)]
  ] as const)("gives %s no row", (_label, worktree, status) => {
    const page = withWorktreeRows(
      [makeCommit("abc123")],
      [worktree],
      new Map<string, WorktreeChangeStatus>([[worktree.path, status]]),
      TEMPLATE
    );

    expect(hashes(page)).toEqual(["abc123"]);
  });

  it("gives a worktree no row while its status has not been read", () => {
    const page = withWorktreeRows([makeCommit("abc123")], [makeWorktree()], new Map(), TEMPLATE);

    expect(hashes(page)).toEqual(["abc123"]);
  });

  it("gives a commit that is not on the page no row", () => {
    const worktree = makeWorktree({ head: "off-page" });

    const page = withWorktreeRows(
      [makeCommit("abc123")],
      [worktree],
      new Map([[worktree.path, dirty(2)]]),
      TEMPLATE
    );

    expect(hashes(page)).toEqual(["abc123"]);
  });

  it("running it twice gives the same page, with fresh counts", () => {
    const commits = [makeCommit("abc123")];
    const worktree = makeWorktree();
    const once = withWorktreeRows(
      commits,
      [worktree],
      new Map([[worktree.path, dirty(1)]]),
      TEMPLATE
    );

    const twice = withWorktreeRows(
      once,
      [worktree],
      new Map([[worktree.path, dirty(9)]]),
      TEMPLATE
    );

    expect(hashes(twice)).toEqual([worktreeRowHash("/repos/other"), "abc123"]);
    expect(twice[0].worktreeChanges?.count).toBe(9);
    expect(twice[0].message).toBe("Uncommitted Changes (9)");
  });

  it("takes the row out again when the worktree comes back clean", () => {
    const worktree = makeWorktree();
    const withRow = withWorktreeRows(
      [makeCommit("abc123")],
      [worktree],
      new Map([[worktree.path, dirty(1)]]),
      TEMPLATE
    );

    const cleaned = withWorktreeRows(
      withRow,
      [worktree],
      new Map([[worktree.path, { state: "clean", count: 0, truncated: false }]]),
      TEMPLATE
    );

    expect(hashes(cleaned)).toEqual(["abc123"]);
  });
});

describe("isCommitRow", () => {
  it("accepts only real commits", () => {
    const worktree = makeWorktree();
    const [worktreeRow] = withWorktreeRows(
      [makeCommit("abc123")],
      [worktree],
      new Map([[worktree.path, dirty(1)]]),
      TEMPLATE
    );

    expect(isCommitRow(makeCommit("abc123"))).toBe(true);
    expect(isCommitRow(makeCommit("*", ["abc123"]))).toBe(false);
    expect(isCommitRow({ ...makeCommit("stash123"), stash: { ref: "stash@{0}" } })).toBe(false);
    expect(isCommitRow(worktreeRow)).toBe(false);
  });

  it("keeps the worktree row out of a multi-merge selection", () => {
    const worktree = makeWorktree();
    const page = withWorktreeRows(
      [makeCommit("*", ["abc123"]), makeCommit("abc123"), makeCommit("def456")],
      [worktree],
      new Map([[worktree.path, dirty(1)]]),
      TEMPLATE
    );
    const stash: GitCommitNode = { ...makeCommit("stash123"), stash: { ref: "stash@{0}" } };

    expect(hashes(mergeableSelection([...page, stash, undefined]))).toEqual(["abc123", "def456"]);
  });

  it("keeps the worktree row out of Find, like the open worktree's row", () => {
    const worktree = makeWorktree();
    const page = withWorktreeRows(
      [makeCommit("*", ["abc123"]), makeCommit("abc123")],
      [worktree],
      new Map([[worktree.path, dirty(3)]]),
      TEMPLATE
    );

    // The row's own text matches the query, and Find must still skip it.
    expect(findCommitIndexes(page, "Uncommitted Changes", 8)).toEqual([]);
    expect(findCommitIndexes(page, "abc123", 8)).toEqual([2]);
  });
});
