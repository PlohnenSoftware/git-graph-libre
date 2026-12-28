// SPDX-License-Identifier: AGPL-3.0-or-later

import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";

import { AgentError } from "./envelope";

const FOLDER = "git-graph-libre";
const FILE = "trusted.json";

export type TrustList = {
  file: string;
  /** Canonical common Git folders. Empty when the file is missing or damaged. */
  repositories: string[];
  damaged: boolean;
};

export function configDir(
  env: NodeJS.ProcessEnv = process.env,
  platform: NodeJS.Platform = process.platform,
  home: string = os.homedir()
): string {
  if (env.GGL_CONFIG_DIR) return path.resolve(env.GGL_CONFIG_DIR);
  if (platform === "win32") {
    return path.join(env.APPDATA || path.join(home, "AppData", "Roaming"), FOLDER);
  }
  const xdg = env.XDG_CONFIG_HOME;
  return path.join(xdg && path.isAbsolute(xdg) ? xdg : path.join(home, ".config"), FOLDER);
}

function parseList(text: string): string[] | null {
  try {
    const value: unknown = JSON.parse(text);
    if (typeof value !== "object" || value === null) return null;
    const { schema, repositories } = value as { schema?: unknown; repositories?: unknown };
    if (schema !== 1 || !Array.isArray(repositories)) return null;
    return repositories.every((entry) => typeof entry === "string") ? repositories : null;
  } catch {
    return null;
  }
}

export function readTrustList(dir: string = configDir()): TrustList {
  const file = path.join(dir, FILE);
  let text: string;
  try {
    text = fs.readFileSync(file, "utf8");
  } catch (error: unknown) {
    const missing = (error as NodeJS.ErrnoException).code === "ENOENT";
    return { file, repositories: [], damaged: !missing };
  }
  const repositories = parseList(text);
  return { file, repositories: repositories ?? [], damaged: repositories === null };
}

/** Replaces one of our own files in one step, readable by its owner only. */
export function replaceOwnFile(file: string, content: string): void {
  fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
  const temporary = `${file}.${process.pid}.tmp`;
  try {
    fs.writeFileSync(temporary, content, { mode: 0o600, flag: "wx" });
    fs.renameSync(temporary, file);
  } finally {
    fs.rmSync(temporary, { force: true });
  }
}

function writeTrustList(file: string, repositories: string[]): void {
  replaceOwnFile(file, `${JSON.stringify({ schema: 1, repositories }, null, 2)}\n`);
}

function writableList(dir: string): TrustList {
  const list = readTrustList(dir);
  if (list.damaged) {
    throw new AgentError(
      "failed",
      `The trust list is damaged and trusts nothing: ${list.file}. Fix or delete it first.`
    );
  }
  return list;
}

export function isTrusted(commonDir: string, dir: string = configDir()): boolean {
  return readTrustList(dir).repositories.includes(commonDir);
}

export function addTrust(commonDir: string, dir: string = configDir()): void {
  const list = writableList(dir);
  if (list.repositories.includes(commonDir)) return;
  writeTrustList(list.file, [...list.repositories, commonDir].sort());
}

/** Removes the first of `candidates` that is listed, and answers which one it was. */
export function removeTrust(candidates: string[], dir: string = configDir()): string | null {
  const list = writableList(dir);
  const found = candidates.find((candidate) => list.repositories.includes(candidate));
  if (found === undefined) return null;
  writeTrustList(
    list.file,
    list.repositories.filter((entry) => entry !== found)
  );
  return found;
}
