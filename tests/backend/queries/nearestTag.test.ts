// SPDX-License-Identifier: AGPL-3.0-or-later

import * as cp from "node:child_process";
import * as fs from "node:fs";
import * as path from "node:path";
import { git, makeRepo } from "@tests/backend/helpers";
import { simpleGit } from "simple-git";
import { afterEach, describe, expect, it } from "vitest";
import { loadNearestTag } from "@/backend/queries/nearestTag";
import type { GitCommandRecord } from "@/backend/utils/gitRunner";

const repos: string[] = [];

function createRepo(): string {
  const repo = makeRepo();
  repos.push(repo);
  return repo;
}

function head(repo: string): string {
  return cp.execFileSync("git", ["rev-parse", "HEAD"], { cwd: repo }).toString().trim();
}

function commitFile(repo: string, file: string, content: string, message: string): string {
  fs.writeFileSync(path.join(repo, file), content);
  git(["add", "."], repo);
  git(["commit", "-m", message], repo);
  return head(repo);
}

afterEach(() => {
  while (repos.length > 0) {
    const repo = repos.pop();
    if (repo !== undefined) fs.rmSync(repo, { recursive: true, force: true });
  }
});

describe("loadNearestTag", () => {
  it("resolves the nearest reachable ancestor tag in linear history for both annotated and lightweight tags", async () => {
    const repo = createRepo();
    const c1 = head(repo);
    git(["tag", "-a", "v1.0.0", "-m", "Release 1.0.0", c1], repo);

    const c2 = commitFile(repo, "f", "second", "second");
    git(["tag", "v1.1.0", c2], repo);

    const c3 = commitFile(repo, "f", "third", "third");

    await expect(loadNearestTag(simpleGit(repo), { repo, commitHash: c1 })).resolves.toEqual({
      tagName: "v1.0.0"
    });
    await expect(loadNearestTag(simpleGit(repo), { repo, commitHash: c2 })).resolves.toEqual({
      tagName: "v1.1.0"
    });
    await expect(loadNearestTag(simpleGit(repo), { repo, commitHash: c3 })).resolves.toEqual({
      tagName: "v1.1.0"
    });
  });

  it("picks the branch-accurate ancestor tag across maintenance and main branches", async () => {
    const repo = createRepo();
    const base = head(repo);
    git(["tag", "-a", "v1.11.0", "-m", "Release 1.11.0", base], repo);

    git(["checkout", "-b", "release/1.11"], repo);
    const maintPatch = commitFile(repo, "maint.txt", "fix 1", "backport fix");
    git(["tag", "v1.11.2", maintPatch], repo);
    const maintHead = commitFile(repo, "maint.txt", "fix 2", "next backport");

    git(["checkout", "main"], repo);
    const mainTagged = commitFile(repo, "main.txt", "feat 1", "new feature");
    git(["tag", "-a", "v1.12.0", "-m", "Release 1.12.0", mainTagged], repo);
    const mainHead = commitFile(repo, "main.txt", "feat 2", "post-release work");

    await expect(loadNearestTag(simpleGit(repo), { repo, commitHash: maintHead })).resolves.toEqual(
      { tagName: "v1.11.2" }
    );
    await expect(loadNearestTag(simpleGit(repo), { repo, commitHash: mainHead })).resolves.toEqual({
      tagName: "v1.12.0"
    });
  });

  it("returns null cleanly when the repository has no tags", async () => {
    const repo = createRepo();
    const commitHash = head(repo);

    await expect(loadNearestTag(simpleGit(repo), { repo, commitHash })).resolves.toEqual({
      tagName: null
    });
  });

  it("returns null cleanly when only descendant commits are tagged", async () => {
    const repo = createRepo();
    const rootCommit = head(repo);
    const taggedChild = commitFile(repo, "f", "child", "child");
    git(["tag", "v1.0.0", taggedChild], repo);

    await expect(
      loadNearestTag(simpleGit(repo), { repo, commitHash: rootCommit })
    ).resolves.toEqual({
      tagName: null
    });
  });

  it("returns null cleanly for an unknown commit hash", async () => {
    const repo = createRepo();
    git(["tag", "v1.0.0"], repo);

    await expect(
      loadNearestTag(simpleGit(repo), {
        repo,
        commitHash: "0000000000000000000000000000000000000000"
      })
    ).resolves.toEqual({ tagName: null });
  });

  it.each([
    ["an empty string", ""],
    ["whitespace only", "   "],
    ["a short option", "-x"],
    ["a long option", "--all"],
    ["--tags option", "--tags"],
    ["a leading-space option", "  --contains"],
    ["whitespace inside ref", "HEAD --all"],
    ["control characters", "HEAD\u0001"],
    ["a rev:path expression", "HEAD:f"],
    ["a symbolic ref", "HEAD"],
    ["a branch name", "main"],
    ["a revision expression", "HEAD~1"],
    ["an abbreviated hash", "0123abc"],
    ["a 41-digit hex string", "0".repeat(41)],
    ["a full-length non-hex string", "g".repeat(40)],
    ["a full hash after an option", `--all ${"0".repeat(40)}`]
  ])("rejects %s without running Git", async (_label, commitHash) => {
    const repo = createRepo();
    git(["tag", "v1.0.0"], repo);
    const records: GitCommandRecord[] = [];

    const result = await loadNearestTag(simpleGit(repo), { repo, commitHash }, (record) =>
      records.push(record)
    );

    expect(result).toEqual({ tagName: null });
    expect(records).toEqual([]);
  });

  it("accepts a full commit hash in upper case", async () => {
    const repo = createRepo();
    const commitHash = head(repo);
    git(["tag", "v3.1.4", commitHash], repo);

    await expect(
      loadNearestTag(simpleGit(repo), { repo, commitHash: commitHash.toUpperCase() })
    ).resolves.toEqual({ tagName: "v3.1.4" });
  });

  it("records the read as a git command labelled nearestTag.read", async () => {
    const repo = createRepo();
    const commitHash = head(repo);
    git(["tag", "v2.0.0", commitHash], repo);
    const records: GitCommandRecord[] = [];

    await loadNearestTag(simpleGit(repo), { repo, commitHash }, (record) => records.push(record));

    expect(records).toHaveLength(1);
    expect(records[0]).toMatchObject({
      label: "nearestTag.read",
      success: true,
      args: ["describe", "--tags", "--abbrev=0", commitHash]
    });
  });
});
