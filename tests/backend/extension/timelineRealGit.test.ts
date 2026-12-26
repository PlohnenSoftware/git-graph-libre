// SPDX-License-Identifier: AGPL-3.0-or-later

import * as cp from "node:child_process";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

vi.mock("vscode", () => {
  class MockUri {
    readonly scheme: string;
    readonly path: string;
    readonly query: string;
    readonly fsPath: string;
    constructor(scheme: string, uriPath: string, query = "") {
      this.scheme = scheme;
      this.path = uriPath;
      this.query = query;
      this.fsPath = uriPath;
    }
    toString(): string {
      return this.query === ""
        ? `${this.scheme}://${this.path}`
        : `${this.scheme}://${this.path}?${this.query}`;
    }
  }
  class MockThemeIcon {
    readonly id: string;
    constructor(id: string) {
      this.id = id;
    }
  }
  class MockEventEmitter<T> {
    private readonly listeners = new Set<(value: T) => void>();
    readonly event = (listener: (value: T) => void) => {
      this.listeners.add(listener);
      return {
        dispose: () => {
          this.listeners.delete(listener);
        }
      };
    };
    fire(value: T): void {
      for (const listener of [...this.listeners]) listener(value);
    }
    dispose(): void {
      this.listeners.clear();
    }
  }
  return {
    Uri: {
      file: (p: string) => new MockUri("file", p.replaceAll("\\", "/")),
      from: (components: { scheme: string; path: string; query?: string }) =>
        new MockUri(components.scheme, components.path, components.query ?? "")
    },
    ThemeIcon: MockThemeIcon,
    EventEmitter: MockEventEmitter,
    Disposable: class {
      constructor(private readonly fn: () => void) {}
      dispose() {
        this.fn();
      }
    }
  };
});

import type * as vscode from "vscode";

import {
  createGitTimelineProvider,
  readTimelineFileHistory,
  TimelineTriggerKind
} from "@/extension/timeline";

const tempDirs: string[] = [];
const savedEnv: Record<string, string | undefined> = {};
const isolatedEnv: Record<string, string> = {};

function tempDir(prefix: string): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

function runGit(args: string[], cwd: string, env: Record<string, string> = {}): string {
  return cp.execFileSync("git", args, {
    cwd,
    encoding: "utf8",
    stdio: ["ignore", "pipe", "pipe"],
    env: { ...process.env, ...isolatedEnv, ...env }
  });
}

function initRepo(dir = tempDir("ggl-timeline-real-")): string {
  fs.mkdirSync(dir, { recursive: true });
  runGit(["init", "-q", "-b", "main"], dir);
  runGit(["config", "commit.gpgsign", "false"], dir);
  return dir;
}

function writeFile(dir: string, relPath: string, content: string): void {
  const full = path.join(dir, ...relPath.split("/"));
  fs.mkdirSync(path.dirname(full), { recursive: true });
  fs.writeFileSync(full, content);
}

function commitAll(dir: string, message: string, isoDate: string): string {
  runGit(["add", "-A"], dir);
  runGit(["commit", "-q", "-m", message], dir, {
    GIT_AUTHOR_DATE: isoDate,
    GIT_COMMITTER_DATE: isoDate
  });
  return runGit(["rev-parse", "HEAD"], dir).trim();
}

function makeFileUri(fsPath: string): vscode.Uri {
  const normalized = fsPath.replaceAll("\\", "/");
  const uriPath = normalized.startsWith("/") ? normalized : `/${normalized}`;
  return {
    scheme: "file",
    fsPath,
    path: uriPath,
    query: "",
    toString: () => `file://${uriPath}`
  } as unknown as vscode.Uri;
}

function makeToken(): vscode.CancellationToken {
  return {
    isCancellationRequested: false,
    onCancellationRequested: () => ({ dispose: () => {} })
  };
}

beforeAll(() => {
  const home = tempDir("ggl-timeline-real-home-");
  const globalConfig = path.join(home, "gitconfig");
  fs.writeFileSync(globalConfig, "");
  Object.assign(isolatedEnv, {
    GIT_CONFIG_GLOBAL: globalConfig,
    GIT_CONFIG_NOSYSTEM: "1",
    GIT_AUTHOR_NAME: "Author",
    GIT_AUTHOR_EMAIL: "author@example.test",
    GIT_COMMITTER_NAME: "Committer",
    GIT_COMMITTER_EMAIL: "committer@example.test"
  });
  for (const key of ["GIT_CONFIG_GLOBAL", "GIT_CONFIG_NOSYSTEM"]) {
    savedEnv[key] = process.env[key];
    process.env[key] = isolatedEnv[key];
  }
});

afterAll(() => {
  for (const [key, value] of Object.entries(savedEnv)) {
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
  for (const dir of tempDirs) fs.rmSync(dir, { recursive: true, force: true });
});

describe("timeline real-Git repository resolution and historical paths", () => {
  it("resolves a file inside an unknown nested repository instead of the known outer repository", async () => {
    const outer = initRepo(tempDir("ggl-timeline-outer-"));
    writeFile(outer, "outer.txt", "outer\n");
    commitAll(outer, "outer commit", "2020-01-01T00:00:00Z");

    const nested = initRepo(path.join(outer, "nested"));
    writeFile(nested, "sub/inner.txt", "inner v1\n");
    const innerCommit = commitAll(nested, "inner commit", "2020-01-02T00:00:00Z");

    const outerKey = outer.replaceAll("\\", "/");
    const handle = createGitTimelineProvider({
      // Simulates maxDepthOfRepoSearch = 0: only outer is known, nested is unknown.
      getKnownRepos: () => ({ [outerKey]: {} }),
      gitPath: () => "git",
      dateType: () => "Author Date",
      shortHashLength: () => 8,
      readHistory: (req) => readTimelineFileHistory(req, { gitPath: () => "git" }),
      translate: (key) => key
    });

    const timeline = await handle.provider.provideTimeline(
      makeFileUri(path.join(nested, "sub", "inner.txt")),
      { triggerKind: TimelineTriggerKind.Automatic },
      makeToken()
    );

    expect(timeline?.items.map((item) => item.id)).toEqual([innerCommit]);
    expect(timeline?.items[0]?.label).toBe("inner commit");
    handle.dispose();
  });

  it("resolves a file in a linked worktree and returns undefined for a file outside any repository", async () => {
    const main = initRepo(tempDir("ggl-timeline-wt-main-"));
    writeFile(main, "shared.txt", "main v1\n");
    const first = commitAll(main, "main v1", "2020-01-01T00:00:00Z");

    const linked = path.join(tempDir("ggl-timeline-wt-link-"), "linked");
    runGit(["worktree", "add", "-q", linked, "-b", "wt-feat"], main);
    writeFile(linked, "shared.txt", "main v1\nwt edit\n");
    const wtCommit = commitAll(linked, "wt edit", "2020-01-02T00:00:00Z");

    const outside = tempDir("ggl-timeline-outside-");
    writeFile(outside, "plain.txt", "not git\n");

    const mainKey = fs.realpathSync(main).replaceAll("\\", "/");
    const handle = createGitTimelineProvider({
      getKnownRepos: () => ({ [mainKey]: {} }),
      gitPath: () => "git",
      dateType: () => "Author Date",
      shortHashLength: () => 8,
      readHistory: (req) => readTimelineFileHistory(req, { gitPath: () => "git" }),
      translate: (key) => key
    });

    const wtTimeline = await handle.provider.provideTimeline(
      makeFileUri(path.join(linked, "shared.txt")),
      { triggerKind: TimelineTriggerKind.Automatic },
      makeToken()
    );
    expect(wtTimeline?.items.map((item) => item.id)).toEqual([wtCommit, first]);

    const outsideTimeline = await handle.provider.provideTimeline(
      makeFileUri(path.join(outside, "plain.txt")),
      { triggerKind: TimelineTriggerKind.Automatic },
      makeToken()
    );
    expect(outsideTimeline).toBeUndefined();
    handle.dispose();
  });
});
