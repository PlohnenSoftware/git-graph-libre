// SPDX-License-Identifier: AGPL-3.0-or-later AND MIT

import * as cp from "node:child_process";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";

export function git(args: string[], cwd: string) {
  cp.execFileSync("git", args, { cwd, stdio: "pipe" });
}

/**
 * `path.join`, spelled the way Git prints a path and the extension keeps one:
 * with forward slashes, on Windows too.
 */
export function gitPath(...parts: string[]): string {
  return path.join(...parts).replaceAll(path.sep, "/");
}

/**
 * Deletes a test's directory. Windows refuses while a Git process that is just
 * ending still has it open, so the deletion is tried again for a few seconds.
 */
export function removeDir(dir: string) {
  fs.rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
}

/** Resolves once `file` has not grown for half a second: whatever wrote to it has ended. */
export async function untilQuiet(file: string, before = -1): Promise<void> {
  const { size } = fs.statSync(file);
  if (size === before) return;
  await new Promise((resolve) => setTimeout(resolve, 500));
  await untilQuiet(file, size);
}

export function makeRepo(): string {
  const dir = gitPath(fs.mkdtempSync(path.join(os.tmpdir(), "ngg-test-")));
  try {
    git(["init", "-b", "main"], dir);
  } catch {
    git(["init"], dir);
    git(["checkout", "-b", "main"], dir);
  }
  git(["config", "user.email", "t@t.com"], dir);
  git(["config", "user.name", "T"], dir);
  git(["config", "commit.gpgsign", "false"], dir);
  git(["config", "tag.gpgsign", "false"], dir);
  fs.writeFileSync(path.join(dir, "f"), "x");
  git(["add", "."], dir);
  git(["commit", "-m", "init"], dir);
  return dir;
}
