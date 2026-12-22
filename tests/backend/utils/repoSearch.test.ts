// SPDX-License-Identifier: AGPL-3.0-or-later AND MIT

import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { git, gitPath } from "@tests/backend/helpers";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { searchDirectoryForRepos } from "@/backend/utils/repoSearch";

// Directory layout created in beforeAll:
//   tmpDir/
//     repo-a/          ← git repo
//     not-a-repo/      ← plain directory
//     nested/
//       repo-b/        ← git repo (depth 2 from tmpDir)

let tmpDir: string;
let repoA: string;
let repoB: string;
let nonRepoDir: string;

function initRepo(dir: string) {
  fs.mkdirSync(dir, { recursive: true });
  try {
    git(["init", "-b", "main"], dir);
  } catch {
    git(["init"], dir);
    git(["checkout", "-b", "main"], dir);
  }
  git(["config", "user.email", "t@t.com"], dir);
  git(["config", "user.name", "T"], dir);
  git(["config", "commit.gpgsign", "false"], dir);
  fs.writeFileSync(path.join(dir, "f"), "x");
  git(["add", "."], dir);
  git(["commit", "-m", "init"], dir);
}

beforeAll(() => {
  // The extension hands every directory over with forward slashes.
  tmpDir = gitPath(fs.mkdtempSync(path.join(os.tmpdir(), "ngg-search-")));
  repoA = gitPath(tmpDir, "repo-a");
  repoB = gitPath(tmpDir, "nested", "repo-b");
  nonRepoDir = gitPath(tmpDir, "not-a-repo");

  initRepo(repoA);
  initRepo(repoB);
  fs.mkdirSync(nonRepoDir);
  fs.writeFileSync(path.join(nonRepoDir, "readme.txt"), "hello");
});

afterAll(() => {
  fs.rmSync(tmpDir, { recursive: true, force: true });
});

describe("searchDirectoryForRepos", () => {
  it("finds a repo at the given directory (depth 0)", async () => {
    const result = await searchDirectoryForRepos(repoA, 0, "git", []);
    expect(result).toEqual([repoA]);
  });

  it("returns [] for a non-repo at depth 0", async () => {
    const result = await searchDirectoryForRepos(nonRepoDir, 0, "git", []);
    expect(result).toEqual([]);
  });

  it("returns [] for a non-existent directory", async () => {
    const result = await searchDirectoryForRepos("/tmp/ngg-does-not-exist-xyz", 0, "git", []);
    expect(result).toEqual([]);
  });

  it("skips directory already in knownRepoPaths", async () => {
    const result = await searchDirectoryForRepos(repoA, 0, "git", [repoA]);
    expect(result).toEqual([]);
  });

  it("skips subdirectory of a known repo", async () => {
    const sub = gitPath(repoA, "src");
    fs.mkdirSync(sub);
    try {
      const result = await searchDirectoryForRepos(sub, 0, "git", [repoA]);
      expect(result).toEqual([]);
    } finally {
      fs.rmdirSync(sub);
    }
  });

  // Regression: the workspace file watcher can invoke this function directly
  // on a subdirectory of a repository (for example when a new directory is
  // created inside `cmd/`, `internal/`, or similar), bypassing the top-down
  // walk that would otherwise stop at the repo's own root. If the containing
  // repo is not (yet) in `knownRepoPaths` — e.g. it raced the initial scan,
  // or was reached without it — the subdirectory must still not be reported
  // as its own repository.
  it("does not report an unknown subdirectory of a repo as its own repo", async () => {
    const sub = gitPath(repoA, "cmd");
    fs.mkdirSync(sub);
    try {
      const result = await searchDirectoryForRepos(sub, 0, "git", []);
      expect(result).toEqual([]);
    } finally {
      fs.rmdirSync(sub);
    }
  });

  it("includes git submodules declared in .gitmodules", async () => {
    const parentRepo = gitPath(fs.mkdtempSync(path.join(os.tmpdir(), "ngg-submodule-parent-")));
    const submoduleRepo = fs.mkdtempSync(path.join(os.tmpdir(), "ngg-submodule-child-"));

    try {
      initRepo(parentRepo);
      initRepo(submoduleRepo);
      git(
        ["-c", "protocol.file.allow=always", "submodule", "add", submoduleRepo, "modules/child"],
        parentRepo
      );

      const result = await searchDirectoryForRepos(parentRepo, 0, "git", []);
      expect(result).toEqual([parentRepo, gitPath(parentRepo, "modules/child")]);

      const knownRepoResult = await searchDirectoryForRepos(parentRepo, 0, "git", [parentRepo]);
      expect(knownRepoResult).toEqual([gitPath(parentRepo, "modules/child")]);
    } finally {
      fs.rmSync(parentRepo, { recursive: true, force: true });
      fs.rmSync(submoduleRepo, { recursive: true, force: true });
    }
  });

  // The `.gitmodules` reader is hand-written rather than a regex (S8786), so
  // the lines it must and must not accept are pinned here: git config keys are
  // case-insensitive, a commented-out entry is not an entry, and a long run of
  // whitespace must not be pathological to parse.
  it("reads path entries the way git config does", async () => {
    const parentRepo = gitPath(fs.mkdtempSync(path.join(os.tmpdir(), "ngg-submodule-parse-")));

    try {
      initRepo(parentRepo);
      const realChild = gitPath(parentRepo, "kept");
      initRepo(realChild);

      fs.writeFileSync(
        path.join(parentRepo, ".gitmodules"),
        [
          '[submodule "kept"]',
          // Capitalized key: git accepts it, so this must be found.
          "  Path = kept",
          '  url = "https://example.invalid/kept.git"',
          '[submodule "commented"]',
          // Not an entry: the key does not trim to `path`.
          "  # path = commented",
          "  ; path = commented",
          '[submodule "blank"]',
          // Empty value, and a long whitespace run that would make the old
          // lazy-quantifier regex backtrack.
          `  path =${" ".repeat(5000)}`,
          ""
        ].join("\n")
      );

      const result = await searchDirectoryForRepos(parentRepo, 0, "git", [parentRepo]);

      expect(result).toEqual([realChild]);
    } finally {
      fs.rmSync(parentRepo, { recursive: true, force: true });
    }
  });

  it("respects maxDepth=0: does not recurse into non-repo", async () => {
    const result = await searchDirectoryForRepos(tmpDir, 0, "git", []);
    expect(result).toEqual([]);
  });

  it("finds repos at depth 1", async () => {
    const result = await searchDirectoryForRepos(tmpDir, 1, "git", []);
    expect(result).toEqual([repoA]);
  });

  it("finds nested repos when depth allows", async () => {
    const result = await searchDirectoryForRepos(tmpDir, 2, "git", []);
    expect(result.toSorted()).toEqual([repoA, repoB].toSorted());
  });

  it("does not return .git subdirectory as a repo", async () => {
    const result = await searchDirectoryForRepos(tmpDir, 2, "git", []);
    expect(result.every((r) => !r.includes("/.git"))).toBe(true);
  });
});
