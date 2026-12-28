// SPDX-License-Identifier: AGPL-3.0-or-later

import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { git, makeRepo, removeDir } from "@tests/backend/helpers";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { createRepoReader } from "@/backend/engine/index";
import { createSimpleGit } from "@/backend/gitClient";
import type { WorktreeReader } from "@/backend/queries/loadBranches";
import { loadRebaseRange } from "@/backend/queries/rebaseRange";
import { uncommittedDetails } from "@/backend/queries/uncommittedDetails";
import { loadWorktrees } from "@/backend/queries/worktrees";

/**
 * The reads that list worktrees on their way take the list from the reader they
 * are handed (RM4), so the extension can give them the engine-first one. Which
 * reader the extension hands out is tested with the message handler and the
 * command manager.
 */

describe("the worktree reader of the graph load, the rebase range and the staging panel", () => {
  let repo: string;
  let parent: string;
  let linked: string;

  beforeAll(() => {
    repo = makeRepo();
    parent = fs.mkdtempSync(path.join(os.tmpdir(), "ngg-wt-callers-"));
    linked = path.join(parent, "linked");
    git(["worktree", "add", "--detach", linked], repo);
    git(["commit", "--allow-empty", "-m", "only the linked worktree has this"], linked);
  });

  afterAll(() => {
    removeDir(parent);
    removeDir(repo);
  });

  const spy = () => vi.fn<WorktreeReader>(loadWorktrees);

  it("serves a graph load the CLI answers, the other worktree's commit included", async () => {
    const readWorktrees = spy();
    const reader = createRepoReader({ preference: "git-cli", gitPath: "git" });

    const page = await reader.loadCommits({
      repoPath: repo,
      git: createSimpleGit({ baseDir: repo }),
      branchName: "",
      authors: null,
      maxCommits: 10,
      showRemoteBranches: false,
      hard: false,
      dateType: "Author Date",
      showUncommittedChanges: false,
      readWorktrees
    });

    expect(readWorktrees).toHaveBeenCalledWith(expect.anything(), repo, undefined);
    expect(page.error).toBeNull();
    expect(page.commits.map((commit) => commit.message)).toContain(
      "only the linked worktree has this"
    );
  });

  it("answers whether another worktree holds the branch", async () => {
    const readWorktrees = spy();

    const range = await loadRebaseRange(createSimpleGit({ baseDir: repo }), {
      repo,
      base: null,
      readWorktrees
    });

    expect(readWorktrees).toHaveBeenCalledTimes(1);
    expect(range.alreadyUsedElsewhere).toBe(false);
  });

  it("finds the other worktree of the staging panel", async () => {
    const readWorktrees = spy();

    const details = await uncommittedDetails(createSimpleGit({ baseDir: repo }), {
      repo,
      worktree: linked,
      readWorktrees
    });

    expect(readWorktrees).toHaveBeenCalledTimes(1);
    expect(details.error).toBeNull();
  });
});
