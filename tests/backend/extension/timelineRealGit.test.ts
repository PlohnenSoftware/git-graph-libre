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

import { decodeDiffDocUri } from "@/diffDocProvider";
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

  it("carries each commit's own path across two renames and a merge, so git show works for every entry", async () => {
    const repo = initRepo(tempDir("ggl-timeline-renames-"));
    const snap = (lines: string[]) => `${lines.join("\n")}\n`;
    const current = Array.from({ length: 12 }, (_, index) => `line ${index + 1}`);

    writeFile(repo, "orig.txt", snap(current));
    const c1 = commitAll(repo, "c1 create orig", "2020-01-01T00:00:00Z");

    current[1] = "line 2 edited";
    writeFile(repo, "orig.txt", snap(current));
    const c2 = commitAll(repo, "c2 edit orig", "2020-01-02T00:00:00Z");

    // First rename, with a content change in the same commit.
    runGit(["mv", "orig.txt", "mid name.txt"], repo);
    current[2] = "line 3 renamed edit";
    writeFile(repo, "mid name.txt", snap(current));
    const c3 = commitAll(repo, "c3 rename and edit", "2020-01-03T00:00:00Z");

    // Second rename, to a name with a space and a hash sign.
    runGit(["mv", "mid name.txt", "final #name.txt"], repo);
    const c4 = commitAll(repo, "c4 rename to final", "2020-01-04T00:00:00Z");

    runGit(["checkout", "-q", "-b", "feat"], repo);
    const branchLines = [...current];
    branchLines[11] = "line 12 branch";
    writeFile(repo, "final #name.txt", snap(branchLines));
    const cBranch = commitAll(repo, "branch edit", "2020-01-05T00:00:00Z");

    runGit(["checkout", "-q", "main"], repo);
    const mainLines = [...current];
    mainLines[0] = "line 1 main";
    writeFile(repo, "final #name.txt", snap(mainLines));
    const cMain = commitAll(repo, "main edit", "2020-01-06T00:00:00Z");

    runGit(["merge", "-q", "--no-ff", "feat", "-m", "merge feat"], repo, {
      GIT_AUTHOR_DATE: "2020-01-07T00:00:00Z",
      GIT_COMMITTER_DATE: "2020-01-07T00:00:00Z"
    });
    const cMerge = runGit(["rev-parse", "HEAD"], repo).trim();

    const postLines = [...current];
    postLines[0] = "line 1 main";
    postLines[11] = "line 12 branch";
    postLines.push("post merge");
    writeFile(repo, "final #name.txt", snap(postLines));
    const cPost = commitAll(repo, "post merge edit", "2020-01-08T00:00:00Z");

    const expectedPathByHash = new Map<string, string>([
      [cPost, "final #name.txt"],
      [cMerge, "final #name.txt"],
      [cMain, "final #name.txt"],
      [cBranch, "final #name.txt"],
      [c4, "final #name.txt"],
      [c3, "mid name.txt"],
      [c2, "orig.txt"],
      [c1, "orig.txt"]
    ]);
    // Today's path does not exist in the oldest commit: that was the bug.
    expect(() => runGit(["show", `${c1}:final #name.txt`], repo)).toThrow();

    // Read every Timeline page through the one Timeline reader.
    const entries: { hash: string; historicalPath?: string | null }[] = [];
    for (let skip = 0, guard = 0; guard < 10; guard += 1) {
      const page = await readTimelineFileHistory(
        { repo, filePath: "final #name.txt", skip, limit: 2, dateType: "Author Date" },
        { gitPath: () => "git" }
      );
      expect(page.error).toBeNull();
      entries.push(...page.commits);
      if (!page.hasMore) break;
      expect(page.commits.length).toBeGreaterThan(0);
      skip += page.commits.length;
    }
    expect(entries.map((entry) => entry.hash).filter((hash) => hash !== cMerge)).toEqual([
      cPost,
      cMain,
      cBranch,
      c4,
      c3,
      c2,
      c1
    ]);
    for (const entry of entries) {
      const expectedPath = expectedPathByHash.get(entry.hash);
      expect(expectedPath, `unexpected commit ${entry.hash}`).toBeDefined();
      expect(entry.historicalPath).toBe(expectedPath);
      expect(runGit(["show", `${entry.hash}:${expectedPath ?? ""}`], repo)).not.toBe("");
    }

    const repoKey = fs.realpathSync(repo).replaceAll("\\", "/");
    const handle = createGitTimelineProvider({
      getKnownRepos: () => ({ [repoKey]: {} }),
      gitPath: () => "git",
      dateType: () => "Author Date",
      shortHashLength: () => 8,
      readHistory: (req) => readTimelineFileHistory(req, { gitPath: () => "git" }),
      translate: (key) => key
    });
    const timeline = await handle.provider.provideTimeline(
      makeFileUri(path.join(repo, "final #name.txt")),
      { triggerKind: TimelineTriggerKind.Automatic },
      makeToken()
    );
    expect(timeline?.items.length).toBe(entries.length);
    for (const item of timeline?.items ?? []) {
      expect(item.resourceUri).toBeDefined();
      const decoded = decodeDiffDocUri(item.resourceUri as vscode.Uri);
      expect(decoded.commit).toBe(item.id);
      expect(decoded.filePath).toBe(expectedPathByHash.get(item.id ?? ""));
      expect(runGit(["show", `${decoded.commit}:${decoded.filePath}`], repo)).not.toBe("");
    }
    handle.dispose();
  });

  it("leaves resourceUri undefined where the commit deleted the file", async () => {
    const repo = initRepo(tempDir("ggl-timeline-deleted-"));
    writeFile(repo, "gone.txt", "v1\n");
    const c1 = commitAll(repo, "create gone", "2020-01-01T00:00:00Z");
    writeFile(repo, "gone.txt", "v1\nv2\n");
    const c2 = commitAll(repo, "edit gone", "2020-01-02T00:00:00Z");
    runGit(["rm", "-q", "gone.txt"], repo);
    const c3 = commitAll(repo, "delete gone", "2020-01-03T00:00:00Z");

    const result = await readTimelineFileHistory(
      { repo, filePath: "gone.txt", skip: 0, limit: 10, dateType: "Author Date" },
      { gitPath: () => "git" }
    );
    expect(result.error).toBeNull();
    expect(result.commits.map((entry) => entry.hash)).toEqual([c3, c2, c1]);
    expect(result.commits.map((entry) => entry.historicalPath)).toEqual([
      null,
      "gone.txt",
      "gone.txt"
    ]);
    expect(runGit(["show", `${c2}:gone.txt`], repo)).not.toBe("");

    const repoKey = fs.realpathSync(repo).replaceAll("\\", "/");
    const handle = createGitTimelineProvider({
      getKnownRepos: () => ({ [repoKey]: {} }),
      gitPath: () => "git",
      dateType: () => "Author Date",
      shortHashLength: () => 8,
      readHistory: (req) => readTimelineFileHistory(req, { gitPath: () => "git" }),
      translate: (key) => key
    });
    const timeline = await handle.provider.provideTimeline(
      makeFileUri(path.join(repo, "gone.txt")),
      { triggerKind: TimelineTriggerKind.Automatic },
      makeToken()
    );
    expect(timeline?.items.map((item) => item.id)).toEqual([c3, c2, c1]);
    expect(timeline?.items[0]?.resourceUri).toBeUndefined();
    expect(timeline?.items[1]?.resourceUri).toBeDefined();
    expect(timeline?.items[2]?.resourceUri).toBeDefined();
    handle.dispose();
  });
});
