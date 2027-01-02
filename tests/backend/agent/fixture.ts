// SPDX-License-Identifier: AGPL-3.0-or-later

import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";

import { afterAll, afterEach, beforeAll, beforeEach, vi } from "vitest";

import { type CliStreams, runCli } from "@/agent/cli";
import type { Envelope } from "@/agent/envelope";
import { addTrust } from "@/agent/trust";
import { canonicalizePath } from "@/backend/utils/git";

import { git, gitPath, makeRepo, removeDir } from "../helpers";

const made: string[] = [];

/** A new temporary folder, removed after the test file. */
export function tempDir(prefix = "ggl-agent-"): string {
  const dir = gitPath(fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), prefix))));
  made.push(dir);
  return dir;
}

export function newRepo(): string {
  const dir = makeRepo();
  made.push(dir);
  return dir;
}

export function write(dir: string, name: string, content: string): void {
  fs.writeFileSync(path.join(dir, name), content);
}

export function commit(dir: string, name: string, content: string, message = name): void {
  write(dir, name, content);
  git(["add", "--", name], dir);
  git(["commit", "-m", message], dir);
}

function stubHome(): void {
  const home = tempDir("ggl-home-");
  fs.writeFileSync(path.join(home, "gitconfig"), "");
  vi.stubEnv("GGL_CONFIG_DIR", path.join(home, "config"));
  vi.stubEnv("GIT_CONFIG_GLOBAL", path.join(home, "gitconfig"));
  vi.stubEnv("GIT_CONFIG_NOSYSTEM", "1");
}

/**
 * Gives every test its own config folder and Git config, so none reads or
 * writes the user's. Call once at the top of a test file.
 */
export function isolate(): void {
  beforeEach(stubHome);
  afterEach(() => {
    vi.unstubAllEnvs();
  });
  afterAll(() => {
    for (const dir of made.splice(0)) removeDir(dir);
  });
}

/**
 * One config folder for a whole file whose tests run at the same time: they
 * would otherwise take each other's variables away.
 */
export function isolateFile(): void {
  beforeAll(() => {
    stubHome();
  });
  afterAll(() => {
    vi.unstubAllEnvs();
    for (const dir of made.splice(0)) removeDir(dir);
  });
}

export async function trust(repo: string): Promise<void> {
  const dotGit = path.join(repo, ".git");
  addTrust(await canonicalizePath(fs.existsSync(dotGit) ? dotGit : repo));
}

export async function ggl(argv: string[], cwd: string, streams: Partial<CliStreams> = {}) {
  let out = "";
  let err = "";
  const code = await runCli(argv, {
    cwd,
    out: (text) => {
      out += text;
    },
    err: (text) => {
      err += text;
    },
    isTerminal: false,
    ask: () => Promise.resolve(""),
    ...streams
  });
  return { code, out, err };
}

export async function gglJson(argv: string[], cwd: string, streams: Partial<CliStreams> = {}) {
  const result = await ggl([...argv, "--json"], cwd, streams);
  return { ...result, envelope: JSON.parse(result.out) as Envelope };
}
