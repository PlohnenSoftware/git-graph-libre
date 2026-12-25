// SPDX-License-Identifier: AGPL-3.0-or-later AND MIT

import * as cp from "node:child_process";
import * as fs from "node:fs";
import * as path from "node:path";
import { git, makeRepo } from "@tests/backend/helpers";
import { simpleGit } from "simple-git";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { resetToCommit } from "@/backend/actions/commit";

// `@/l10n` needs the `vscode` module, so the backend project gets the English
// bundle in its place, as the webview project's `vscode` mock does.
vi.mock("@/l10n", async () => {
  const bundlePath = path.resolve(__dirname, "../../../../l10n/bundle.l10n.json");
  const bundle: Record<string, string> = JSON.parse(fs.readFileSync(bundlePath, "utf8"));
  return {
    t: (key: string, ...args: string[]) =>
      (bundle[key] ?? key).replace(/\{(\d+)\}/g, (_, index) => args[Number(index)] ?? "")
  };
});

const tempRepos: string[] = [];

function createTempRepo(): string {
  const dir = makeRepo();
  tempRepos.push(dir);
  return dir;
}

function revParseHead(cwd: string): string {
  return cp.execFileSync("git", ["rev-parse", "HEAD"], { cwd, encoding: "utf8" }).trim();
}

function commitFile(cwd: string, file: string, content: string, message: string): string {
  fs.writeFileSync(path.join(cwd, file), content);
  git(["add", "."], cwd);
  git(["commit", "-m", message], cwd);
  return revParseHead(cwd);
}

let repo: string;
let firstHash: string;

beforeAll(() => {
  repo = makeRepo();
  firstHash = cp.execFileSync("git", ["rev-parse", "HEAD"], { cwd: repo }).toString().trim();
  fs.writeFileSync(path.join(repo, "f"), "y");
  git(["add", "."], repo);
  git(["commit", "-m", "second"], repo);
});

afterAll(() => {
  fs.rmSync(repo, { recursive: true, force: true });
});

afterEach(() => {
  for (const dir of tempRepos.splice(0)) {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

describe("resetToCommit", () => {
  it("soft-resets to a previous commit", async () => {
    await resetToCommit(simpleGit(repo), {
      commitHash: firstHash,
      resetMode: "soft"
    });

    const head = cp.execFileSync("git", ["rev-parse", "HEAD"], { cwd: repo }).toString().trim();
    expect(head).toBe(firstHash);

    git(["commit", "-m", "second"], repo);
  });

  it("mixed-resets to a previous commit", async () => {
    await resetToCommit(simpleGit(repo), {
      commitHash: firstHash,
      resetMode: "mixed"
    });

    const head = cp.execFileSync("git", ["rev-parse", "HEAD"], { cwd: repo }).toString().trim();
    expect(head).toBe(firstHash);

    git(["add", "."], repo);
    git(["commit", "-m", "second"], repo);
  });

  it("hard-resets to a previous commit", async () => {
    await resetToCommit(simpleGit(repo), {
      commitHash: firstHash,
      resetMode: "hard"
    });

    const head = cp.execFileSync("git", ["rev-parse", "HEAD"], { cwd: repo }).toString().trim();
    expect(head).toBe(firstHash);
  });

  it("throws for an invalid commit hash", async () => {
    await expect(
      resetToCommit(simpleGit(repo), {
        commitHash: "0000000000000000000000000000000000000000",
        resetMode: "hard"
      })
    ).rejects.toThrow();
  });

  it("keep-resets when the uncommitted file is identical in both commits", async () => {
    const dir = createTempRepo();
    const first = commitFile(dir, "a.txt", "base", "add a");
    const target = commitFile(dir, "other.txt", "v1", "add other");
    commitFile(dir, "other.txt", "v2", "update other");
    expect(first).not.toBe(target);

    fs.writeFileSync(path.join(dir, "a.txt"), "local edit");

    await resetToCommit(simpleGit(dir), {
      commitHash: target,
      resetMode: "keep"
    });

    expect(revParseHead(dir)).toBe(target);
    expect(fs.readFileSync(path.join(dir, "other.txt"), "utf8")).toBe("v1");
    expect(fs.readFileSync(path.join(dir, "a.txt"), "utf8")).toBe("local edit");
  });

  it("keep-resets when the change was staged, keeping it unstaged", async () => {
    const dir = createTempRepo();
    commitFile(dir, "a.txt", "base", "add a");
    const target = commitFile(dir, "other.txt", "v1", "add other");
    commitFile(dir, "other.txt", "v2", "update other");

    fs.writeFileSync(path.join(dir, "a.txt"), "staged edit");
    git(["add", "a.txt"], dir);

    await resetToCommit(simpleGit(dir), {
      commitHash: target,
      resetMode: "keep"
    });

    expect(revParseHead(dir)).toBe(target);
    expect(fs.readFileSync(path.join(dir, "other.txt"), "utf8")).toBe("v1");
    expect(fs.readFileSync(path.join(dir, "a.txt"), "utf8")).toBe("staged edit");
    const staged = cp
      .execFileSync("git", ["diff", "--cached", "--name-only"], { cwd: dir, encoding: "utf8" })
      .trim();
    expect(staged).toBe("");
  });

  it("explains a keep-reset refusal and leaves commit and files unchanged", async () => {
    const dir = createTempRepo();
    const target = commitFile(dir, "a.txt", "v1", "first a");
    const latest = commitFile(dir, "a.txt", "v2", "second a");

    fs.writeFileSync(path.join(dir, "a.txt"), "local edit");

    let caught: unknown;
    try {
      await resetToCommit(simpleGit(dir), {
        commitHash: target,
        resetMode: "keep"
      });
    } catch (error: unknown) {
      caught = error;
    }

    expect(caught).toBeInstanceOf(Error);
    const message = (caught as Error).message;
    expect(message).toContain(
      "Nothing was changed. This usually means that a file with uncommitted changes also differs between the two commits. Commit or stash your changes first."
    );
    expect(message).toContain("a.txt");
    expect(revParseHead(dir)).toBe(latest);
    expect(fs.readFileSync(path.join(dir, "a.txt"), "utf8")).toBe("local edit");
  });
});
