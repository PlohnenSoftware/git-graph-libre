// SPDX-License-Identifier: AGPL-3.0-or-later

import * as cp from "node:child_process";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";

import { git, makeRepo } from "@tests/backend/helpers";
import { describe, expect, it, vi } from "vitest";

import {
  type AddToGitignoreDeps,
  type AddToGitignoreFs,
  addToGitignore,
  classifyRepoTarget,
  extractTargetUris,
  filterFileSchemePaths,
  formatGitignorePattern,
  mergeGitignoreContent,
  normalizeTargetPath,
  parentDirectory
} from "@/extension/addToGitignore";

const englishBundle = JSON.parse(
  fs.readFileSync(path.resolve(__dirname, "../../../l10n/bundle.l10n.json"), "utf8")
) as Record<string, string>;

function translateStrict(key: string, ...args: Array<string | number>): string {
  const template = englishBundle[key];
  if (template === undefined) {
    throw new Error(`Missing l10n key in bundle.l10n.json: ${key}`);
  }
  return template.replace(/\{(\d+)\}/g, (_, index: string) => {
    const value = args[Number.parseInt(index, 10)];
    return value === undefined ? `{${index}}` : String(value);
  });
}

function makeDeps(overrides: Partial<AddToGitignoreDeps> = {}) {
  const showInformationMessage = vi.fn(async (_message: string) => undefined);
  const showWarningMessage = vi.fn(async (_message: string) => undefined);
  const showErrorMessage = vi.fn(async (_message: string) => undefined);
  const logError = vi.fn((_message: string) => undefined);

  const deps: AddToGitignoreDeps = {
    getKnownRepos: () => [],
    getActiveTextEditorUri: () => undefined,
    showInformationMessage,
    showWarningMessage,
    showErrorMessage,
    logError,
    translate: translateStrict,
    ...overrides
  };

  return { deps, showInformationMessage, showWarningMessage, showErrorMessage, logError };
}

function isIgnoredByGit(repo: string, relativePath: string): boolean {
  const result = cp.spawnSync(
    "git",
    ["check-ignore", "--quiet", "--no-index", "--", relativePath],
    {
      cwd: repo,
      stdio: "ignore"
    }
  );
  return result.status === 0;
}

describe("addToGitignore helpers", () => {
  it("normalizes POSIX, Windows, and UNC paths and walks up cleanly without drifting to '.'", () => {
    expect(normalizeTargetPath("/workspace/repo/")).toBe("/workspace/repo");
    expect(normalizeTargetPath("/")).toBe("/");
    expect(normalizeTargetPath("C:\\Users\\dev\\repo\\")).toBe("C:/Users/dev/repo");
    expect(normalizeTargetPath("C:\\")).toBe("C:/");
    expect(normalizeTargetPath("\\\\server\\share\\repo\\")).toBe("//server/share/repo");
    expect(normalizeTargetPath("\\\\server\\share\\\\\\\\")).toBe("//server/share");

    expect(parentDirectory("/workspace/repo")).toBe("/workspace");
    expect(parentDirectory("/workspace")).toBe("/");
    expect(parentDirectory("/")).toBeNull();
    expect(parentDirectory("C:/Users/dev")).toBe("C:/Users");
    expect(parentDirectory("C:/Users")).toBe("C:/");
    expect(parentDirectory("C:/")).toBeNull();
    expect(parentDirectory("//server/share/repo")).toBe("//server/share");
    expect(parentDirectory("//server/share")).toBeNull();
  });

  it("extracts multi-select, single-resource, resourceUri, and active-editor targets", () => {
    const a = { fsPath: "/repo/a.ts", scheme: "file" };
    const b = { fsPath: "/repo/b.ts", scheme: "file" };
    const active = { fsPath: "/repo/active.ts", scheme: "file" };

    expect(extractTargetUris(a, [a, b], active)).toEqual([a, b]);
    expect(extractTargetUris(a, [], active)).toEqual([a]);
    expect(extractTargetUris({ resourceUri: b }, undefined, active)).toEqual([b]);
    expect(extractTargetUris(undefined, undefined, active)).toEqual([active]);
    expect(extractTargetUris(undefined, undefined, undefined)).toEqual([]);
  });

  it("filters to file-scheme URIs and deduplicates normalized paths", () => {
    expect(
      filterFileSchemePaths([
        { fsPath: "C:\\repo\\a.log", scheme: "file" },
        { fsPath: "C:/repo/a.log", scheme: "file" },
        { fsPath: "Untitled-1", scheme: "untitled" },
        { fsPath: "C:\\repo\\dir\\", scheme: "file" },
        { fsPath: "C:/repo/plain.txt" }
      ])
    ).toEqual(["C:/repo/a.log", "C:/repo/dir", "C:/repo/plain.txt"]);
  });

  it("classifies valid targets and rejects root, .git, root .gitignore, and outside paths", () => {
    expect(classifyRepoTarget("/repo", "/repo/src/app.log")).toEqual({
      kind: "valid",
      relativePath: "src/app.log"
    });
    expect(classifyRepoTarget("/repo", "/repo/sub/.gitignore")).toEqual({
      kind: "valid",
      relativePath: "sub/.gitignore"
    });
    expect(classifyRepoTarget("C:/Repo", "c:/Repo/sub/file.log")).toEqual({
      kind: "valid",
      relativePath: "sub/file.log"
    });
    expect(classifyRepoTarget("/repo", "/repo")).toEqual({ kind: "unignorable" });
    expect(classifyRepoTarget("/repo", "/repo/.git")).toEqual({ kind: "unignorable" });
    expect(classifyRepoTarget("/repo", "/repo/.git/hooks/pre-commit")).toEqual({
      kind: "unignorable"
    });
    expect(classifyRepoTarget("/repo", "/repo/.gitignore")).toEqual({ kind: "unignorable" });
    expect(classifyRepoTarget("/repo", "/repo-other/file.log")).toEqual({ kind: "outsideRepo" });
  });

  it("formats root-anchored POSIX patterns for files, folders, spaces, #, !, and glob characters", () => {
    expect(formatGitignorePattern("debug.log", false)).toBe("/debug.log");
    expect(formatGitignorePattern("src/generated/out.log", false)).toBe("/src/generated/out.log");
    expect(formatGitignorePattern("build", true)).toBe("/build/");
    expect(formatGitignorePattern("packages/web/.cache", true)).toBe("/packages/web/.cache/");
    expect(formatGitignorePattern("my folder/my file.txt", false)).toBe("/my folder/my file.txt");
    expect(formatGitignorePattern("#notes.txt", false)).toBe("/#notes.txt");
    expect(formatGitignorePattern("!important.log", false)).toBe("/!important.log");
    expect(formatGitignorePattern("trailing ", false)).toBe("/trailing\\ ");
    expect(formatGitignorePattern("pages/[id].tsx", false)).toBe("/pages/\\[id\\].tsx");
    expect(formatGitignorePattern("a*b?.log", false)).toBe("/a\\*b\\?.log");
  });

  it("merges entries while preserving CRLF/LF, missing trailing newlines, comments, and deduplication", () => {
    // Missing .gitignore creates LF file with trailing newline.
    expect(
      mergeGitignoreContent(null, [
        { pattern: "/a.log", isDirectory: false },
        { pattern: "/dist/", isDirectory: true }
      ])
    ).toEqual({
      nextContent: "/a.log\n/dist/\n",
      addedPatterns: ["/a.log", "/dist/"],
      skippedDuplicates: 0
    });

    // Preserves CRLF and inserts missing CRLF separator without modifying existing lines.
    expect(
      mergeGitignoreContent("# header\r\nnode_modules", [{ pattern: "/tmp/", isDirectory: true }])
    ).toEqual({
      nextContent: "# header\r\nnode_modules\r\n/tmp/\r\n",
      addedPatterns: ["/tmp/"],
      skippedDuplicates: 0
    });

    // Skips anchored/unanchored, trimmed, and directory trailing-slash equivalents.
    const existing = [
      "# /commented.log",
      "  debug.log  ",
      "src/nested.log",
      "dist",
      "packages/out/",
      "dir-only/",
      "!/re-included.log",
      "was-ignored.log",
      "!was-ignored.log"
    ].join("\n");
    const merged = mergeGitignoreContent(existing, [
      { pattern: "/debug.log", isDirectory: false },
      { pattern: "/src/nested.log", isDirectory: false },
      { pattern: "/dist/", isDirectory: true },
      { pattern: "/packages/out/", isDirectory: true },
      { pattern: "/dir-only", isDirectory: false },
      { pattern: "/commented.log", isDirectory: false },
      { pattern: "/re-included.log", isDirectory: false },
      { pattern: "/was-ignored.log", isDirectory: false }
    ]);

    expect(merged.skippedDuplicates).toBe(4);
    expect(merged.addedPatterns).toEqual([
      "/dir-only",
      "/commented.log",
      "/re-included.log",
      "/was-ignored.log"
    ]);
    expect(merged.nextContent).toBe(
      `${existing}\n/dir-only\n/commented.log\n/re-included.log\n/was-ignored.log\n`
    );
  });
});

describe("addToGitignore command", () => {
  it("creates .gitignore for a single file and proves Git ignores it", async () => {
    const repo = makeRepo();
    try {
      const target = path.join(repo, "src", "local.env");
      fs.mkdirSync(path.dirname(target), { recursive: true });
      fs.writeFileSync(target, "SECRET=1\n");

      const { deps, showInformationMessage, showWarningMessage, showErrorMessage } = makeDeps({
        getKnownRepos: () => [repo]
      });
      const result = await addToGitignore(deps, { fsPath: target, scheme: "file" });

      expect(result.added).toEqual([
        { repo: normalizeTargetPath(repo), patterns: ["/src/local.env"] }
      ]);
      expect(fs.readFileSync(path.join(repo, ".gitignore"), "utf8")).toBe("/src/local.env\n");
      expect(isIgnoredByGit(repo, "src/local.env")).toBe(true);
      expect(showInformationMessage).not.toHaveBeenCalled();
      expect(showWarningMessage).not.toHaveBeenCalled();
      expect(showErrorMessage).not.toHaveBeenCalled();
    } finally {
      fs.rmSync(repo, { recursive: true, force: true });
    }
  });

  it("adds folders with a trailing slash and supports multi-selection with special filenames", async () => {
    const repo = makeRepo();
    try {
      const cacheDir = path.join(repo, "packages", "web", ".cache");
      const cacheChild = path.join(cacheDir, "entry.json");
      const spacedFile = path.join(repo, "my folder", "my notes.txt");
      const hashFile = path.join(repo, "#scratch.txt");
      const bangFile = path.join(repo, "!urgent.log");
      const bracketFile = path.join(repo, "pages", "[id].tsx");

      fs.mkdirSync(cacheDir, { recursive: true });
      fs.mkdirSync(path.dirname(spacedFile), { recursive: true });
      fs.mkdirSync(path.dirname(bracketFile), { recursive: true });
      fs.writeFileSync(cacheChild, "{}\n");
      fs.writeFileSync(spacedFile, "hi\n");
      fs.writeFileSync(hashFile, "hash\n");
      fs.writeFileSync(bangFile, "bang\n");
      fs.writeFileSync(bracketFile, "export default 1;\n");

      const targets = [cacheDir, spacedFile, hashFile, bangFile, bracketFile].map((fsPath) => ({
        fsPath,
        scheme: "file"
      }));

      const { deps } = makeDeps({ getKnownRepos: () => [repo] });
      const result = await addToGitignore(deps, targets[0], targets);

      expect(result.added).toEqual([
        {
          repo: normalizeTargetPath(repo),
          patterns: [
            "/packages/web/.cache/",
            "/my folder/my notes.txt",
            "/#scratch.txt",
            "/!urgent.log",
            "/pages/\\[id\\].tsx"
          ]
        }
      ]);
      expect(isIgnoredByGit(repo, "packages/web/.cache/entry.json")).toBe(true);
      expect(isIgnoredByGit(repo, "my folder/my notes.txt")).toBe(true);
      expect(isIgnoredByGit(repo, "#scratch.txt")).toBe(true);
      expect(isIgnoredByGit(repo, "!urgent.log")).toBe(true);
      expect(isIgnoredByGit(repo, "pages/[id].tsx")).toBe(true);
    } finally {
      fs.rmSync(repo, { recursive: true, force: true });
    }
  });

  it("prefers a nested linked worktree (.git file) over an outer registered repository", async () => {
    const mainRepo = makeRepo();
    const nestedWt = path.join(mainRepo, ".worktrees", "feature");
    try {
      git(["worktree", "add", "-q", nestedWt], mainRepo);
      const wtFile = path.join(nestedWt, "scratch.log");
      fs.writeFileSync(wtFile, "temp\n");

      // Only the outer main repository is registered in repoManager.
      const { deps } = makeDeps({ getKnownRepos: () => [mainRepo] });
      const result = await addToGitignore(deps, { fsPath: wtFile, scheme: "file" });

      expect(result.added).toEqual([
        { repo: normalizeTargetPath(nestedWt), patterns: ["/scratch.log"] }
      ]);
      expect(fs.existsSync(path.join(mainRepo, ".gitignore"))).toBe(false);
      expect(fs.readFileSync(path.join(nestedWt, ".gitignore"), "utf8")).toBe("/scratch.log\n");
      expect(isIgnoredByGit(nestedWt, "scratch.log")).toBe(true);
    } finally {
      fs.rmSync(mainRepo, { recursive: true, force: true });
    }
  });

  it("discovers an unregistered repository by walking up to .git and groups multi-repo selections", async () => {
    const repoA = makeRepo();
    const repoB = makeRepo();
    try {
      const fileA = path.join(repoA, "a.tmp");
      const fileB = path.join(repoB, "nested", "b.tmp");
      fs.writeFileSync(fileA, "a\n");
      fs.mkdirSync(path.dirname(fileB), { recursive: true });
      fs.writeFileSync(fileB, "b\n");

      // Neither repository is registered in repoManager.
      const { deps } = makeDeps();
      const result = await addToGitignore(deps, { fsPath: fileA, scheme: "file" }, [
        { fsPath: fileA, scheme: "file" },
        { fsPath: fileB, scheme: "file" }
      ]);

      expect(result.added).toEqual([
        { repo: normalizeTargetPath(repoA), patterns: ["/a.tmp"] },
        { repo: normalizeTargetPath(repoB), patterns: ["/nested/b.tmp"] }
      ]);
      expect(fs.readFileSync(path.join(repoA, ".gitignore"), "utf8")).toBe("/a.tmp\n");
      expect(fs.readFileSync(path.join(repoB, ".gitignore"), "utf8")).toBe("/nested/b.tmp\n");
    } finally {
      fs.rmSync(repoA, { recursive: true, force: true });
      fs.rmSync(repoB, { recursive: true, force: true });
    }
  });

  it("preserves CRLF endings and appends without rewriting when entries are already ignored", async () => {
    const repo = makeRepo();
    try {
      const gitignorePath = path.join(repo, ".gitignore");
      fs.writeFileSync(gitignorePath, "node_modules\r\nexisting.log");
      const existingFile = path.join(repo, "existing.log");
      const freshFile = path.join(repo, "fresh.log");
      fs.writeFileSync(existingFile, "1\n");
      fs.writeFileSync(freshFile, "2\n");

      const { deps, showInformationMessage } = makeDeps({ getKnownRepos: () => [repo] });

      // First run: skips existing.log, adds fresh.log with CRLF.
      const first = await addToGitignore(deps, { fsPath: existingFile, scheme: "file" }, [
        { fsPath: existingFile, scheme: "file" },
        { fsPath: freshFile, scheme: "file" }
      ]);
      expect(first.added).toEqual([{ repo: normalizeTargetPath(repo), patterns: ["/fresh.log"] }]);
      expect(first.alreadyIgnoredCount).toBe(1);
      expect(fs.readFileSync(gitignorePath, "utf8")).toBe(
        "node_modules\r\nexisting.log\r\n/fresh.log\r\n"
      );
      expect(showInformationMessage).not.toHaveBeenCalled();

      // Second run: everything is already listed, so inform the user.
      const second = await addToGitignore(deps, { fsPath: freshFile, scheme: "file" });
      expect(second.added).toEqual([]);
      expect(second.alreadyIgnoredCount).toBe(1);
      expect(showInformationMessage).toHaveBeenCalledWith("Already listed in .gitignore.");
    } finally {
      fs.rmSync(repo, { recursive: true, force: true });
    }
  });

  it("skips repo root, .git, and root .gitignore while still ignoring valid sibling selections", async () => {
    const repo = makeRepo();
    try {
      const rootGitignore = path.join(repo, ".gitignore");
      const gitConfig = path.join(repo, ".git", "config");
      const validFile = path.join(repo, "ok.log");
      fs.writeFileSync(rootGitignore, "# existing\n");
      fs.writeFileSync(validFile, "ok\n");

      // Only unignorable items -> warns and makes no changes.
      const onlyInvalid = makeDeps({ getKnownRepos: () => [repo] });
      const skipped = await addToGitignore(onlyInvalid.deps, { fsPath: repo, scheme: "file" }, [
        { fsPath: repo, scheme: "file" },
        { fsPath: path.join(repo, ".git"), scheme: "file" },
        { fsPath: gitConfig, scheme: "file" },
        { fsPath: rootGitignore, scheme: "file" }
      ]);
      expect(skipped.added).toEqual([]);
      expect(skipped.skippedUnignorableCount).toBe(4);
      expect(onlyInvalid.showWarningMessage).toHaveBeenCalledWith(
        "Cannot add the repository root, .git, or .gitignore to .gitignore."
      );
      expect(fs.readFileSync(rootGitignore, "utf8")).toBe("# existing\n");

      // Mixed selection -> skips invalid items and writes validFile.
      const mixed = makeDeps({ getKnownRepos: () => [repo] });
      const mixedResult = await addToGitignore(mixed.deps, { fsPath: validFile, scheme: "file" }, [
        { fsPath: rootGitignore, scheme: "file" },
        { fsPath: gitConfig, scheme: "file" },
        { fsPath: validFile, scheme: "file" }
      ]);
      expect(mixedResult.skippedUnignorableCount).toBe(2);
      expect(mixedResult.added).toEqual([
        { repo: normalizeTargetPath(repo), patterns: ["/ok.log"] }
      ]);
      expect(fs.readFileSync(rootGitignore, "utf8")).toBe("# existing\n/ok.log\n");
    } finally {
      fs.rmSync(repo, { recursive: true, force: true });
    }
  });

  it("falls back to the active editor URI and warns cleanly for missing targets or non-repo files", async () => {
    const repo = makeRepo();
    const outsideDir = fs.mkdtempSync(path.join(os.tmpdir(), "ggl-no-repo-"));
    try {
      const editorFile = path.join(repo, "draft.txt");
      const outsideFile = path.join(outsideDir, "plain.txt");
      fs.writeFileSync(editorFile, "draft\n");
      fs.writeFileSync(outsideFile, "plain\n");

      // Command Palette fallback to active editor.
      const fromEditor = makeDeps({
        getKnownRepos: () => [repo],
        getActiveTextEditorUri: () => ({ fsPath: editorFile, scheme: "file" })
      });
      await addToGitignore(fromEditor.deps);
      expect(fs.readFileSync(path.join(repo, ".gitignore"), "utf8")).toBe("/draft.txt\n");

      // No target and no active editor.
      const noTarget = makeDeps();
      await addToGitignore(noTarget.deps);
      expect(noTarget.showWarningMessage).toHaveBeenCalledWith(
        "Select a file or folder, or open a file inside a Git repository first."
      );

      // Non-file scheme.
      const untitled = makeDeps({ getKnownRepos: () => [repo] });
      await addToGitignore(untitled.deps, { fsPath: "Untitled-1", scheme: "untitled" });
      expect(untitled.showWarningMessage).toHaveBeenCalledWith(
        "No selected file or folder is inside a Git repository."
      );

      // Outside any Git repository.
      const outside = makeDeps();
      await addToGitignore(outside.deps, { fsPath: outsideFile, scheme: "file" });
      expect(outside.showWarningMessage).toHaveBeenCalledWith(
        "No selected file or folder is inside a Git repository."
      );
    } finally {
      fs.rmSync(repo, { recursive: true, force: true });
      fs.rmSync(outsideDir, { recursive: true, force: true });
    }
  });

  it("logs and shows a localized error message when updating .gitignore fails", async () => {
    const failingFs: AddToGitignoreFs = {
      exists: async (target) => target === "/virtual/repo/.git",
      isDirectory: async () => false,
      readFile: async () => null,
      writeFile: async () => {
        throw new Error("EACCES: permission denied");
      }
    };
    const { deps, logError, showErrorMessage, showInformationMessage } = makeDeps({
      getKnownRepos: () => ["/virtual/repo"],
      fs: failingFs
    });

    const result = await addToGitignore(deps, {
      fsPath: "/virtual/repo/secret.key",
      scheme: "file"
    });

    expect(result.failedRepos).toEqual(["/virtual/repo"]);
    expect(result.added).toEqual([]);
    expect(logError).toHaveBeenCalledWith(
      "[addToGitignore] Failed to update /virtual/repo/.gitignore: EACCES: permission denied"
    );
    expect(showErrorMessage).toHaveBeenCalledWith(
      "Could not update .gitignore: EACCES: permission denied"
    );
    expect(showInformationMessage).not.toHaveBeenCalled();
  });
});
