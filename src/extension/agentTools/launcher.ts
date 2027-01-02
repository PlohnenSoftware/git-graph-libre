// SPDX-License-Identifier: AGPL-3.0-or-later

import * as fs from "node:fs/promises";
import * as path from "node:path";

/** What a launcher script names. Updates move all three, so it is rewritten. */
export type LauncherFacts = {
  /** The Node program, or VS Code's own, which then runs as Node. */
  node: string;
  /** The built `out/ggl.js` of the running extension. */
  script: string;
  /** The Git program the extension uses. */
  git: string;
};

export type LauncherFile = { name: string; content: string };

const CMD_NAME = "ggl.cmd";
const SHELL_NAME = "ggl";

/** The folder that goes on the terminals' path. It holds nothing but launchers. */
export function launcherDir(storagePath: string): string {
  return path.join(storagePath, "agent-tools");
}

/** A single-quoted word of a POSIX shell. */
export function shellQuote(value: string): string {
  return `'${value.replaceAll("'", `'\\''`)}'`;
}

function shellScript(facts: LauncherFacts, platform: NodeJS.Platform): string {
  // Git Bash takes a Windows path with forward slashes.
  const word = (value: string) =>
    shellQuote(platform === "win32" ? value.replaceAll("\\", "/") : value);
  return [
    "#!/bin/sh",
    "export ELECTRON_RUN_AS_NODE=1",
    `export GGL_GIT=${word(facts.git)}`,
    `exec ${word(facts.node)} ${word(facts.script)} "$@"`,
    ""
  ].join("\n");
}

function cmdScript(facts: LauncherFacts): string {
  const escaped = (value: string) => value.replaceAll("%", "%%");
  const lines = [
    "@echo off",
    "setlocal DisableDelayedExpansion",
    'set "ELECTRON_RUN_AS_NODE=1"',
    `set "GGL_GIT=${escaped(facts.git)}"`,
    `"${escaped(facts.node)}" "${escaped(facts.script)}" %*`
  ];
  // `cmd` reads a script in the console's code page, line by line. A folder
  // such as a user name with accents needs UTF-8 from the next line on.
  const ascii = [...lines.join("")].every((character) => character.charCodeAt(0) < 128);
  if (!ascii) lines.splice(2, 0, "chcp 65001 >nul");
  return `${lines.join("\r\n")}\r\n`;
}

/**
 * The scripts for one platform. Windows gets both: PowerShell and cmd find
 * `ggl.cmd`, Git Bash finds `ggl`.
 */
export function launcherFiles(facts: LauncherFacts, platform: NodeJS.Platform): LauncherFile[] {
  const shell = { name: SHELL_NAME, content: shellScript(facts, platform) };
  return platform === "win32" ? [{ name: CMD_NAME, content: cmdScript(facts) }, shell] : [shell];
}

/** The script to name outside VS Code's terminals. */
export function launcherPath(dir: string, platform: NodeJS.Platform): string {
  return path.join(dir, platform === "win32" ? CMD_NAME : SHELL_NAME);
}

async function readIfPresent(file: string): Promise<string | null> {
  try {
    return await fs.readFile(file, "utf8");
  } catch {
    return null;
  }
}

/** Replaces the file in one step, so that no window runs half a script. */
async function writeScript(file: string, content: string): Promise<void> {
  if ((await readIfPresent(file)) === content) return;
  const temporary = `${file}.${process.pid}.tmp`;
  try {
    await fs.writeFile(temporary, content, { mode: 0o755 });
    await fs.rename(temporary, file);
  } finally {
    await fs.rm(temporary, { force: true });
  }
}

export async function writeLauncher(
  dir: string,
  facts: LauncherFacts,
  platform: NodeJS.Platform
): Promise<void> {
  await fs.mkdir(dir, { recursive: true });
  await Promise.all(
    launcherFiles(facts, platform).map((file) =>
      writeScript(path.join(dir, file.name), file.content)
    )
  );
}

/** Removes the scripts, and the folder when nothing else is in it. */
export async function removeLauncher(dir: string): Promise<void> {
  await Promise.all(
    [CMD_NAME, SHELL_NAME].map((name) => fs.rm(path.join(dir, name), { force: true }))
  );
  await fs.rmdir(dir).catch(() => undefined);
}
