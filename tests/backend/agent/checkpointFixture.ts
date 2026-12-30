// SPDX-License-Identifier: AGPL-3.0-or-later

import * as cp from "node:child_process";
import * as fs from "node:fs";
import * as path from "node:path";

import { expect } from "vitest";

import { resolveGitBinary } from "@/agent/git";
import { previewRestore, restoreCheckpoint, saveCheckpoint } from "@/backend/actions/checkpoint";
import { CheckpointRefused } from "@/backend/checkpoint/format";
import type { CheckpointContext } from "@/backend/checkpoint/git";
import { newCheckpointId } from "@/backend/checkpoint/store";
import type { GitCommandRecorder } from "@/backend/utils/gitRunner";
import { foldersOf } from "@/extension/agentTools/worktreeFolders";

import { gitPath } from "../helpers";

export function read(repo: string, ...args: string[]): string {
  return cp.execFileSync("git", args, { cwd: repo, encoding: "utf8", stdio: "pipe" });
}

export async function contextOf(
  repo: string,
  record?: GitCommandRecorder
): Promise<CheckpointContext> {
  const folders = await foldersOf(repo);
  if (folders === null) throw new Error("not a repository");
  return { folders, binary: resolveGitBinary("git"), record, timeoutMs: 60_000 };
}

/** Does something once, right after Git has looked at the worktree. */
export function afterStatus(act: () => void): GitCommandRecorder {
  let isDone = false;
  return ({ label }) => {
    if (isDone || label !== "checkpoint.status") return;
    isDone = true;
    act();
  };
}

export function put(repo: string, file: string, content: string | Buffer): void {
  fs.mkdirSync(path.dirname(path.join(repo, file)), { recursive: true });
  fs.writeFileSync(path.join(repo, file), content);
}

/** The bytes of every file in the worktree, ignored or not, with its kind and permissions. */
export function filesOf(repo: string): Record<string, string> {
  const found: Record<string, string> = {};
  const walk = (folder: string) => {
    for (const entry of fs.readdirSync(path.join(repo, folder), { withFileTypes: true })) {
      const file = gitPath(folder, entry.name);
      const full = path.join(repo, file);
      if (entry.name === ".git") continue;
      if (entry.isDirectory()) walk(file);
      else if (entry.isSymbolicLink()) found[file] = `link ${fs.readlinkSync(full)}`;
      else {
        const mode = process.platform === "win32" ? 0 : fs.statSync(full).mode & 0o777;
        found[file] = `${mode.toString(8)} ${fs.readFileSync(full).toString("hex")}`;
      }
    }
  };
  walk("");
  return found;
}

/** Everything that a checkpoint promises to bring back, and what it must not touch. */
export function pictureOf(repo: string) {
  return {
    files: filesOf(repo),
    index: read(repo, "ls-files", "-s", "-v"),
    status: read(repo, "status", "--porcelain", "--untracked-files=all"),
    head: fs.readFileSync(path.resolve(repo, gitDirOf(repo), "HEAD"), "utf8"),
    refs: read(repo, "for-each-ref", "--exclude=refs/ggl/")
  };
}

export const gitDirOf = (repo: string) => read(repo, "rev-parse", "--absolute-git-dir").trim();
export const checkpointRefs = (repo: string) =>
  read(repo, "for-each-ref", "--format=%(refname:lstrip=3)", "refs/ggl/")
    .split("\n")
    .filter(Boolean);

export async function save(
  repo: string,
  label: string | null = null,
  record?: GitCommandRecorder
): Promise<string> {
  const id = newCheckpointId();
  await saveCheckpoint(await contextOf(repo, record), { id, origin: "person", label });
  return id;
}

/** The preview and the click, as the dialog does them. */
export async function restore(repo: string, id: string, record?: GitCommandRecorder) {
  const { shown, ...preview } = await previewRestore(await contextOf(repo), id);
  const context = await contextOf(repo, record);
  const safetyId = newCheckpointId();
  const result = await restoreCheckpoint(context, { id, shown, safetyId });
  return { preview, result, safetyId };
}

/** Why something was refused, with the files that were named. */
export async function refusalOf(action: Promise<unknown>): Promise<[string, ...string[]]> {
  const error = await action.then(
    () => null,
    (reason: unknown) => reason
  );
  if (!(error instanceof CheckpointRefused)) throw error ?? new Error("it was not refused");
  expect(error.message).toContain(error.reason);
  return [error.reason, ...error.files];
}
