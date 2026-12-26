// SPDX-License-Identifier: AGPL-3.0-or-later

import { describe, expect, it, vi } from "vitest";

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

import { DEFAULT_FILE_HISTORY_LIMIT, MAX_FILE_HISTORY_LIMIT } from "@/backend/queries/fileHistory";
import type { GitFileHistoryResult } from "@/backend/types";
import { DiffDocProvider, decodeDiffDocUri } from "@/diffDocProvider";
import type {
  TimelineHistoryEntry,
  TimelineHistoryRequest
} from "@/extension/timeline/fileHistorySource";
import {
  createGitTimelineProvider,
  formatCommitTimestamp,
  mapCommitToTimelineItem,
  parseTimelineCursor,
  resolveTimelinePageLimit,
  TIMELINE_ITEM_CONTEXT,
  TIMELINE_OPEN_COMMIT_COMMAND
} from "@/extension/timeline/timelineProvider";
import { type TimelineItem, TimelineTriggerKind } from "@/extension/timeline/types";

class FakeTimelineItem implements TimelineItem {
  label?: string;
  timestamp: number;
  id?: string;
  description?: string;
  tooltip?: string;
  iconPath?: vscode.ThemeIcon;
  resourceUri?: vscode.Uri;
  command?: vscode.Command;
  contextValue?: string;
  constructor(label: string, timestamp: number) {
    this.label = label;
    this.timestamp = timestamp;
  }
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

function makeCommit(
  index: number,
  overrides: Partial<TimelineHistoryEntry> = {}
): TimelineHistoryEntry {
  const hash = index.toString(16).padStart(40, "0");
  return {
    hash,
    parentHashes: index > 1 ? [(index - 1).toString(16).padStart(40, "0")] : [],
    author: `Author ${index}`,
    email: `author${index}@example.test`,
    date: 1_700_000_000 + index * 60,
    message: `Commit message ${index}`,
    loadCount: null,
    ...overrides
  };
}

function makeToken(initiallyCanceled = false) {
  let canceled = initiallyCanceled;
  const listeners = new Set<(e: unknown) => unknown>();
  let activeListeners = 0;
  const token: vscode.CancellationToken = {
    get isCancellationRequested() {
      return canceled;
    },
    onCancellationRequested: (listener: (e: unknown) => unknown) => {
      listeners.add(listener);
      activeListeners += 1;
      return {
        dispose: () => {
          if (listeners.delete(listener)) activeListeners -= 1;
        }
      };
    }
  };
  return {
    token,
    cancel() {
      canceled = true;
      for (const listener of [...listeners]) listener(undefined);
    },
    activeListenerCount: () => activeListeners
  };
}

const englishTranslations: Record<string, string> = {
  "blame.showCommitInGraph": "Show Commit in Graph",
  "time.dateformat": "DD MM YYYY",
  "time.needFormatMonth": "true",
  "month.jan": "Jan",
  "month.feb": "Feb",
  "month.mar": "Mar",
  "month.apr": "Apr",
  "month.may": "May",
  "month.jun": "Jun",
  "month.jul": "Jul",
  "month.aug": "Aug",
  "month.sep": "Sep",
  "month.oct": "Oct",
  "month.nov": "Nov",
  "month.dec": "Dec"
};

const translate = (key: string) => englishTranslations[key] ?? key;

describe("timeline cursor and limit helpers", () => {
  it("parses valid cursors and rejects malformed ones", () => {
    expect(parseTimelineCursor(undefined)).toBe(0);
    expect(parseTimelineCursor("1")).toBe(1);
    expect(parseTimelineCursor("40")).toBe(40);
    expect(parseTimelineCursor("0")).toBeNull();
    expect(parseTimelineCursor("-5")).toBeNull();
    expect(parseTimelineCursor("abc")).toBeNull();
    expect(parseTimelineCursor("1.5")).toBeNull();
  });

  it("normalizes requested page limits", () => {
    expect(resolveTimelinePageLimit(undefined)).toBe(DEFAULT_FILE_HISTORY_LIMIT);
    expect(resolveTimelinePageLimit(Number.NaN)).toBe(DEFAULT_FILE_HISTORY_LIMIT);
    expect(resolveTimelinePageLimit(0)).toBe(0);
    expect(resolveTimelinePageLimit(-10)).toBe(0);
    expect(resolveTimelinePageLimit(15.9)).toBe(15);
    expect(resolveTimelinePageLimit(MAX_FILE_HISTORY_LIMIT + 100)).toBe(MAX_FILE_HISTORY_LIMIT);
  });
});

describe("mapCommitToTimelineItem", () => {
  it("maps date, author, message, PF3 resourceUri, and Git Graph command using TimelineItem", () => {
    const commit = makeCommit(42, {
      hash: "abcdef1234567890abcdef1234567890abcdef12",
      author: "Ada Lovelace",
      email: "ada@example.test",
      date: 1_577_836_800,
      message: "Fix parser edge case"
    });
    const diskUri = makeFileUri("/workspace/repo/src/C#/a?b.ts");

    const item = mapCommitToTimelineItem({
      commit,
      repo: "/workspace/repo",
      filePath: "src/C#/a?b.ts",
      diskUri,
      shortHashLength: 8,
      translate,
      timelineItemCtor: FakeTimelineItem
    });

    expect(item).toBeInstanceOf(FakeTimelineItem);
    expect(item.id).toBe(commit.hash);
    expect(item.label).toBe("Fix parser edge case");
    expect(item.timestamp).toBe(commit.date * 1000);
    expect(item.description).toBe("Ada Lovelace");
    expect(item.contextValue).toBe(TIMELINE_ITEM_CONTEXT);
    expect(item.tooltip).toContain("abcdef12 — Ada Lovelace <ada@example.test>");
    expect(item.tooltip).toContain(formatCommitTimestamp(commit.date, translate));
    expect(item.tooltip).toContain("Fix parser edge case");
    expect((item.iconPath as { id?: string } | undefined)?.id).toBe("git-commit");

    expect(item.resourceUri?.scheme).toBe(DiffDocProvider.scheme);
    expect(decodeDiffDocUri(item.resourceUri as vscode.Uri)).toEqual({
      repo: "/workspace/repo",
      filePath: "src/C#/a?b.ts",
      commit: commit.hash
    });

    expect(item.command).toEqual({
      command: TIMELINE_OPEN_COMMIT_COMMAND,
      title: "Show Commit in Graph",
      arguments: ["/workspace/repo", commit.hash]
    });
  });

  it("keeps label truthy and handles empty message/author and absent TimelineItem constructor", () => {
    const commit = makeCommit(1, {
      hash: "1234567890abcdef1234567890abcdef12345678",
      author: "   ",
      email: "",
      message: "   "
    });
    const item = mapCommitToTimelineItem({
      commit,
      repo: "/repo",
      filePath: "file.txt",
      diskUri: makeFileUri("/repo/file.txt"),
      shortHashLength: 7,
      translate
    });

    expect(item.label).toBe("1234567");
    expect(item.description).toBe("1234567");
    expect(item.tooltip).toContain("1234567");
  });

  it("uses the commit's historical path for resourceUri and none for a deletion", () => {
    const renamed = mapCommitToTimelineItem({
      commit: makeCommit(2, { historicalPath: "old #name.txt" }),
      repo: "/repo",
      filePath: "today.txt",
      diskUri: makeFileUri("/repo/today.txt"),
      shortHashLength: 8,
      translate,
      timelineItemCtor: FakeTimelineItem
    });
    expect(decodeDiffDocUri(renamed.resourceUri as vscode.Uri)).toEqual({
      repo: "/repo",
      filePath: "old #name.txt",
      commit: renamed.id
    });

    const deleted = mapCommitToTimelineItem({
      commit: makeCommit(3, { historicalPath: null }),
      repo: "/repo",
      filePath: "today.txt",
      diskUri: makeFileUri("/repo/today.txt"),
      shortHashLength: 8,
      translate,
      timelineItemCtor: FakeTimelineItem
    });
    expect(deleted.resourceUri).toBeUndefined();
    expect(deleted.command?.command).toBe(TIMELINE_OPEN_COMMIT_COMMAND);
  });
});

describe("createGitTimelineProvider", () => {
  it("pages through first page, next page, and end of history using cursor and limit", async () => {
    const allCommits = [5, 4, 3, 2, 1].map((n) => makeCommit(n));
    const requests: TimelineHistoryRequest[] = [];
    const readHistory = vi.fn(
      async (req: TimelineHistoryRequest): Promise<GitFileHistoryResult> => {
        requests.push(req);
        const slice = allCommits.slice(req.skip, req.skip + req.limit);
        return {
          commits: slice,
          hasMore: req.skip + slice.length < allCommits.length,
          filePath: req.filePath,
          error: null
        };
      }
    );

    const handle = createGitTimelineProvider({
      getKnownRepos: () => ({ "/workspace/repo": {} }),
      gitPath: () => "git",
      dateType: () => "Author Date",
      shortHashLength: () => 8,
      readHistory,
      resolveFileTarget: async () => ({ repo: "/workspace/repo", filePath: "src/app.ts" }),
      isDirectoryPath: async () => false,
      translate,
      timelineItemCtor: FakeTimelineItem
    });
    const uri = makeFileUri("/workspace/repo/src/app.ts");
    const { token } = makeToken();

    // First page
    const page1 = await handle.provider.provideTimeline(
      uri,
      { limit: 2, triggerKind: TimelineTriggerKind.Automatic },
      token
    );
    expect(page1?.items.map((item) => item.label)).toEqual([
      "Commit message 5",
      "Commit message 4"
    ]);
    expect(page1?.cursor).toBe("2");

    // Next page
    const page2 = await handle.provider.provideTimeline(
      uri,
      { cursor: page1?.cursor, limit: 2, triggerKind: TimelineTriggerKind.Automatic },
      token
    );
    expect(page2?.items.map((item) => item.label)).toEqual([
      "Commit message 3",
      "Commit message 2"
    ]);
    expect(page2?.cursor).toBe("4");

    // End of history: cursor must be omitted.
    const page3 = await handle.provider.provideTimeline(
      uri,
      { cursor: page2?.cursor, limit: 2, triggerKind: TimelineTriggerKind.Automatic },
      token
    );
    expect(page3?.items.map((item) => item.label)).toEqual(["Commit message 1"]);
    expect(page3?.cursor).toBeUndefined();
    expect(page3 && "cursor" in page3).toBe(false);

    expect(requests.map((r) => ({ skip: r.skip, limit: r.limit }))).toEqual([
      { skip: 0, limit: 2 },
      { skip: 2, limit: 2 },
      { skip: 4, limit: 2 }
    ]);
    handle.dispose();
  });

  it("returns an empty timeline without a cursor for empty history or a missing tracked path", async () => {
    const readHistory = vi.fn(
      async (req: TimelineHistoryRequest): Promise<GitFileHistoryResult> => ({
        commits: [],
        hasMore: false,
        filePath: req.filePath,
        error: null
      })
    );
    const handle = createGitTimelineProvider({
      getKnownRepos: () => ({ "/workspace/repo": {} }),
      gitPath: () => "git",
      dateType: () => "Author Date",
      shortHashLength: () => 8,
      readHistory,
      resolveFileTarget: async () => ({
        repo: "/workspace/repo",
        filePath: "missing-or-untracked.ts"
      }),
      isDirectoryPath: async () => false,
      translate
    });

    const result = await handle.provider.provideTimeline(
      makeFileUri("/workspace/repo/missing-or-untracked.ts"),
      { triggerKind: TimelineTriggerKind.Invoke },
      makeToken().token
    );

    expect(result).toEqual({ items: [] });
    expect(result && "cursor" in result).toBe(false);
    expect(readHistory).toHaveBeenCalledWith(
      expect.objectContaining({
        repo: "/workspace/repo",
        filePath: "missing-or-untracked.ts",
        skip: 0,
        limit: DEFAULT_FILE_HISTORY_LIMIT
      })
    );
    handle.dispose();
  });

  it("returns undefined for files outside a repository, non-file URIs, and directories", async () => {
    const readHistory = vi.fn();
    const resolveFileTarget = vi.fn(async () => null);
    const handle = createGitTimelineProvider({
      getKnownRepos: () => ({ "/workspace/repo": {} }),
      gitPath: () => "git",
      dateType: () => "Author Date",
      shortHashLength: () => 8,
      readHistory,
      resolveFileTarget,
      isDirectoryPath: async (p) => p.endsWith("/folder"),
      translate
    });
    const { token } = makeToken();

    // Outside any repository (including a missing file outside any repo)
    expect(
      await handle.provider.provideTimeline(
        makeFileUri("/outside/missing.txt"),
        { triggerKind: TimelineTriggerKind.Automatic },
        token
      )
    ).toBeUndefined();
    expect(resolveFileTarget).toHaveBeenCalledTimes(1);

    // Non-file scheme
    const untitled = {
      scheme: "untitled",
      fsPath: "Untitled-1",
      path: "/Untitled-1",
      toString: () => "untitled:/Untitled-1"
    } as unknown as vscode.Uri;
    expect(
      await handle.provider.provideTimeline(
        untitled,
        { triggerKind: TimelineTriggerKind.Automatic },
        token
      )
    ).toBeUndefined();

    // Directory inside a known repo
    expect(
      await handle.provider.provideTimeline(
        makeFileUri("/workspace/repo/folder"),
        { triggerKind: TimelineTriggerKind.Automatic },
        token
      )
    ).toBeUndefined();

    expect(readHistory).not.toHaveBeenCalled();
    handle.dispose();
  });

  it("honors already-canceled and mid-flight canceled tokens, aborting the Git signal without leaking listeners", async () => {
    const readHistory = vi.fn();
    const resolveFileTarget = vi.fn(async () => ({ repo: "/workspace/repo", filePath: "a.ts" }));
    const handle = createGitTimelineProvider({
      getKnownRepos: () => ({ "/workspace/repo": {} }),
      gitPath: () => "git",
      dateType: () => "Author Date",
      shortHashLength: () => 8,
      readHistory,
      resolveFileTarget,
      isDirectoryPath: async () => false,
      translate
    });

    // Already canceled before provideTimeline starts
    const preCanceled = makeToken(true);
    expect(
      await handle.provider.provideTimeline(
        makeFileUri("/workspace/repo/a.ts"),
        { triggerKind: TimelineTriggerKind.Automatic },
        preCanceled.token
      )
    ).toBeUndefined();
    expect(readHistory).not.toHaveBeenCalled();
    expect(resolveFileTarget).not.toHaveBeenCalled();

    // Canceled mid-flight while history read is pending
    let rejectPending!: (err: Error) => void;
    let capturedSignal: AbortSignal | undefined;
    readHistory.mockImplementationOnce((req: TimelineHistoryRequest) => {
      capturedSignal = req.signal;
      return new Promise<GitFileHistoryResult>((_resolve, reject) => {
        rejectPending = reject;
      });
    });
    const inFlight = makeToken(false);
    const pending = handle.provider.provideTimeline(
      makeFileUri("/workspace/repo/a.ts"),
      { triggerKind: TimelineTriggerKind.Automatic },
      inFlight.token
    );
    await vi.waitFor(() => expect(readHistory).toHaveBeenCalledTimes(1));
    expect(capturedSignal?.aborted).toBe(false);
    inFlight.cancel();

    expect(await pending).toBeUndefined();
    expect(capturedSignal?.aborted).toBe(true);
    expect(inFlight.activeListenerCount()).toBe(0);
    // Rejecting the abandoned promise later must not become an unhandled rejection.
    rejectPending(new Error("late failure"));
    await Promise.resolve();
    handle.dispose();
  });

  it("logs and returns undefined when reading history reports an error", async () => {
    const logs: string[] = [];
    const handle = createGitTimelineProvider({
      getKnownRepos: () => ({ "/workspace/repo": {} }),
      gitPath: () => "git",
      dateType: () => "Author Date",
      shortHashLength: () => 8,
      readHistory: async () => ({
        commits: [],
        hasMore: false,
        filePath: "a.ts",
        error: { message: "fatal: dubious ownership", stderr: null, exitCode: 128, task: null }
      }),
      resolveFileTarget: async () => ({ repo: "/workspace/repo", filePath: "a.ts" }),
      isDirectoryPath: async () => false,
      log: (line) => logs.push(line),
      translate
    });

    const result = await handle.provider.provideTimeline(
      makeFileUri("/workspace/repo/a.ts"),
      { triggerKind: TimelineTriggerKind.Automatic },
      makeToken().token
    );

    expect(result).toBeUndefined();
    expect(logs).toHaveLength(1);
    expect(logs[0]).toContain("[timeline]");
    expect(logs[0]).toContain("dubious ownership");
    handle.dispose();
  });

  it("fires onDidChangeTimeline only for shown files whose repository changed", async () => {
    const readHistory = vi.fn(
      async (req: TimelineHistoryRequest): Promise<GitFileHistoryResult> => ({
        commits: [makeCommit(1)],
        hasMore: false,
        filePath: req.filePath,
        error: null
      })
    );
    const handle = createGitTimelineProvider({
      getKnownRepos: () => ({
        "C:/Workspace/RepoA": {},
        "C:/Workspace/RepoB": {}
      }),
      gitPath: () => "git",
      dateType: () => "Author Date",
      shortHashLength: () => 8,
      readHistory,
      resolveFileTarget: async (fsPath) => ({
        repo: "C:/Workspace/RepoA",
        filePath: fsPath.endsWith("one.ts") ? "src/one.ts" : "src/two.ts"
      }),
      isDirectoryPath: async () => false,
      translate
    });

    const events: Array<vscode.Uri | vscode.Uri[] | undefined> = [];
    handle.provider.onDidChangeTimeline?.((value) => events.push(value));

    // Nothing shown yet -> changing RepoA fires nothing.
    handle.notifyRepoChanged("C:/Workspace/RepoA");
    expect(events).toEqual([]);

    const uriA1 = makeFileUri("c:\\Workspace\\RepoA\\src\\one.ts");
    const uriA2 = makeFileUri("c:\\Workspace\\RepoA\\src\\two.ts");
    const { token } = makeToken();

    await handle.provider.provideTimeline(
      uriA1,
      { triggerKind: TimelineTriggerKind.Automatic },
      token
    );

    // Unrelated repo changing fires nothing.
    handle.notifyRepoChanged("C:/Workspace/RepoB");
    expect(events).toEqual([]);

    // RepoA changing (even with Windows backslashes/drive case) fires only uriA1.
    handle.notifyRepoChanged("C:\\Workspace\\RepoA\\");
    expect(events).toEqual([uriA1]);

    // Second shown file in RepoA -> fires array containing both shown URIs of RepoA.
    await handle.provider.provideTimeline(
      uriA2,
      { triggerKind: TimelineTriggerKind.Automatic },
      token
    );
    handle.notifyRepoChanged("C:/Workspace/RepoA");
    expect(events).toEqual([uriA1, [uriA1, uriA2]]);

    // After dispose -> fires nothing.
    handle.dispose();
    handle.notifyRepoChanged("C:/Workspace/RepoA");
    expect(events).toHaveLength(2);
  });

  it("returns empty items without reading Git on invalid cursor or zero limit", async () => {
    const readHistory = vi.fn();
    const handle = createGitTimelineProvider({
      getKnownRepos: () => ({ "/repo": {} }),
      gitPath: () => "git",
      dateType: () => "Author Date",
      shortHashLength: () => 8,
      readHistory,
      resolveFileTarget: async () => ({ repo: "/repo", filePath: "a.ts" }),
      isDirectoryPath: async () => false,
      translate
    });
    const uri = makeFileUri("/repo/a.ts");
    const { token } = makeToken();

    expect(
      await handle.provider.provideTimeline(
        uri,
        { cursor: "invalid", triggerKind: TimelineTriggerKind.Automatic },
        token
      )
    ).toEqual({ items: [] });
    expect(
      await handle.provider.provideTimeline(
        uri,
        { limit: 0, triggerKind: TimelineTriggerKind.Automatic },
        token
      )
    ).toEqual({ items: [] });
    expect(readHistory).not.toHaveBeenCalled();
    handle.dispose();
  });
});
