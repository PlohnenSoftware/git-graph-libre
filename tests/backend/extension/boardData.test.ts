// SPDX-License-Identifier: AGPL-3.0-or-later

import * as crypto from "node:crypto";
import * as fs from "node:fs";
import * as path from "node:path";

import { describe, expect, it, vi } from "vitest";

import { type AgentGit, createAgentGit } from "@/agent/git";
import { canonicalizePath } from "@/backend/utils/git";
import { BOARD_FILES_SHOWN, type BoardRow, type BoardSnapshot } from "@/boardTabTypes";
import {
  BOARD_CONCURRENCY,
  BOARD_ROW_TIMEOUT_MS,
  type BoardRead,
  readBoard
} from "@/extension/boardTab/boardData";

import { commit, isolate, newRepo, tempDir, write } from "../agent/fixture";
import { git, gitPath, removeDir } from "../helpers";

isolate();

const numbered = (changed: Record<number, string> = {}) =>
  Array.from({ length: 30 }, (_, i) => `${changed[i + 1] ?? `line ${i + 1}`}\n`).join("");

function repoWith(...names: string[]): string {
  const repo = newRepo();
  git(["config", "core.autocrlf", "false"], repo);
  for (const name of names) commit(repo, name, numbered());
  return repo;
}

function addWorktree(repo: string, branch: string): string {
  const dir = gitPath(tempDir(), branch);
  git(["worktree", "add", "-q", "-b", branch, dir], repo);
  return dir;
}

async function read(repo: string, more: Partial<BoardRead> = {}) {
  const updates: BoardSnapshot[] = [];
  const board = await readBoard({
    repo,
    gitPath: "git",
    cancelled: () => false,
    onUpdate: (snapshot) => updates.push(snapshot),
    ...more
  });
  const row = (branch: string): BoardRow => {
    const found = board.rows.find((one) => one.branch === branch);
    if (found === undefined) throw new Error(`no row for ${branch}`);
    return found;
  };
  return { board, updates, row };
}

/** Every file below a folder, with a digest of its content. */
function digest(folder: string): Record<string, string> {
  const found: Record<string, string> = {};
  for (const entry of fs.readdirSync(folder, { recursive: true, withFileTypes: true })) {
    if (!entry.isFile()) continue;
    const file = path.join(entry.parentPath, entry.name);
    found[file] = crypto.createHash("sha256").update(fs.readFileSync(file)).digest("hex");
  }
  return found;
}

describe("readBoard", () => {
  it("reads one row per worktree, with changes, upstream, activity and overlaps", async () => {
    const repo = repoWith("shared.txt", "other.txt");
    const side = addWorktree(repo, "side");
    git(["branch", "-q", "--set-upstream-to=main", "side"], repo);
    commit(side, "shared.txt", numbered({ 3: "theirs" }), "side change");
    write(side, "new.txt", "new\n");
    write(repo, "shared.txt", numbered({ 3: "mine" }));

    const { board, row } = await read(repo);

    expect(board.failure).toBeNull();
    expect(board.total).toBe(2);
    expect(row("main")).toMatchObject({ isMain: true, isCurrent: true, missing: false });
    expect(row("main").details).toMatchObject({ changes: 1, upstream: null, operation: null });
    expect(row("main").details?.lastActivity).toBeGreaterThan(1_000_000_000);
    expect(row("side")).toMatchObject({ isMain: false, isCurrent: false });
    expect(row("side").details?.changes).toBe(1);
    expect(row("side").details?.upstream).toMatchObject({ ahead: 1, behind: 0 });
    expect(row("main").overlaps).toEqual({
      with: [
        {
          path: side,
          shared: 1,
          likely: 1,
          files: [{ path: "shared.txt", lines: "likely overlap" }]
        }
      ],
      notCompared: 0
    });
    const back = row("side").overlaps?.with.map((one) => canonical(one.path)) ?? [];
    expect(await Promise.all(back)).toEqual([await canonical(repo)]);
  });

  it("writes nothing in the repository or its worktrees", async () => {
    const repo = repoWith("a.txt");
    const side = addWorktree(repo, "side");
    write(side, "a.txt", numbered({ 1: "changed" }));
    // Newer than the index, so a `git status` with locks would rewrite it.
    fs.utimesSync(path.join(repo, "a.txt"), new Date(), new Date(Date.now() + 5000));
    const before = [digest(repo), digest(side)];

    await read(repo);

    expect([digest(repo), digest(side)]).toEqual(before);
  });

  it("keeps a vanished worktree as one row, and reads the others", async () => {
    const repo = repoWith("a.txt");
    const gone = addWorktree(repo, "gone");
    addWorktree(repo, "stays");
    removeDir(gone);

    const { row } = await read(repo);

    expect(row("gone")).toMatchObject({ missing: true });
    expect(row("gone").details).toBeUndefined();
    expect(row("stays").details?.changes).toBe(0);
    expect(row("stays").overlaps?.notCompared).toBe(1);
  });

  it("gives the reason for a worktree that vanishes during the round", async () => {
    const repo = repoWith("a.txt");
    const gone = addWorktree(repo, "gone");

    const { row } = await read(repo, {
      createGit: (binary, root) => {
        const run = createAgentGit(binary, root);
        return async (args) => {
          const output = await run(args);
          if (args[0] === "worktree") removeDir(gone);
          return output;
        };
      }
    });

    expect(row("gone").failure).toEqual({ kind: "missing" });
    expect(row("main").details).toBeDefined();
  });

  it("gives up on a slow worktree alone, and starts nothing more for it", async () => {
    const repo = repoWith("a.txt");
    const slow = await canonical(addWorktree(repo, "slow"));
    const calls: string[] = [];
    const createGit = (binary: string, root: string): AgentGit => {
      const run = createAgentGit(binary, root);
      if (root !== slow) return run;
      return (args) => {
        calls.push(args[0] ?? "");
        // Its own read hangs; what others ask about it fails as a timeout would.
        if (args.includes("--untracked-files=normal")) return new Promise<string>(() => {});
        if (args[0] === "status") return Promise.reject(new Error("too slow"));
        return run(args);
      };
    };

    // The clock of the row limit is moved by hand, once the other row is read,
    // so the test does not depend on how fast Git is here.
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    let mainRead = () => {};
    const main = new Promise<void>((resolve) => {
      mainRead = resolve;
    });
    const pending = read(repo, {
      createGit,
      onUpdate: (snapshot) => {
        if (snapshot.rows.some((one) => one.branch === "main" && one.overlaps)) mainRead();
      }
    });
    await main;
    await vi.advanceTimersByTimeAsync(BOARD_ROW_TIMEOUT_MS);
    const { row } = await pending;
    vi.useRealTimers();
    const after = calls.length;

    expect(row("slow").failure).toEqual({ kind: "timeout" });
    expect(row("main").details?.changes).toBe(0);
    expect(row("main").overlaps?.notCompared).toBe(1);
    await new Promise((resolve) => setTimeout(resolve, 200));
    expect(calls).toHaveLength(after);
  });

  it("leaves a worktree whose folder does not answer alone, and reads the others", async () => {
    const repo = repoWith("a.txt");
    const stuck = addWorktree(repo, "stuck");
    addWorktree(repo, "fine");
    let asked = 0;
    const opened: string[] = [];
    const createGit = (binary: string, root: string): AgentGit => {
      const run = createAgentGit(binary, root);
      if (root.endsWith("/stuck")) opened.push(root);
      return (args) => {
        if (args[0] !== "-C" || !args[1]?.endsWith("/stuck")) return run(args);
        asked++;
        return new Promise<string>(() => {});
      };
    };

    const { row } = await read(repo, { createGit, pathTimeoutMs: 1000 });

    expect(row("stuck").failure).toEqual({ kind: "timeout" });
    expect(row("fine").details?.changes).toBe(0);
    expect(row("main").overlaps?.notCompared).toBe(1);
    expect(opened).toEqual([]);
    expect(asked).toBe(1);

    // A later round does not ask again while the first call still hangs.
    const second = await read(repo, { createGit, pathTimeoutMs: 1000 });

    expect(second.row("stuck").failure).toEqual({ kind: "timeout" });
    expect(asked).toBe(1);
    expect(fs.existsSync(stuck)).toBe(true);
  });

  it("names a Git timeout as one, not in Git's words", async () => {
    const repo = repoWith("a.txt");
    const slow = await canonical(addWorktree(repo, "slow"));

    const { row } = await read(repo, {
      createGit: (binary, root) => {
        const run = createAgentGit(binary, root);
        if (root !== slow) return run;
        return (args) => (args[0] === "status" ? createAgentGit(binary, root, 1)(args) : run(args));
      }
    });

    expect(row("slow").failure).toEqual({ kind: "timeout" });
  });

  it("sends only the shared files that the view names, and counts them all", async () => {
    const names = Array.from({ length: 25 }, (_, i) => `f${i}.txt`);
    const repo = repoWith(...names);
    const side = addWorktree(repo, "side");
    for (const name of names) {
      write(repo, name, numbered({ 1: "mine" }));
      write(side, name, numbered({ 20: "theirs" }));
    }

    const { row } = await read(repo);

    const [overlap] = row("main").overlaps?.with ?? [];
    expect(overlap?.shared).toBe(25);
    expect(overlap?.files).toHaveLength(BOARD_FILES_SHOWN);
  });

  it("asks about two commits once, not once per folder", async () => {
    const repo = repoWith("a.txt");
    const side = addWorktree(repo, "side");
    commit(side, "a.txt", numbered({ 1: "theirs" }), "side change");
    addWorktree(repo, "third");
    const asked: string[] = [];

    await read(repo, {
      createGit: (binary, root) => {
        const run = createAgentGit(binary, root);
        return (args) => {
          if (["merge-base", "diff-tree", "ls-tree"].includes(args[0] ?? "")) {
            asked.push(args.join(" "));
          }
          return run(args);
        };
      }
    });

    expect(asked.length).toBeGreaterThan(0);
    expect(asked).toHaveLength(new Set(asked).size);
  });

  it(`reads at most ${BOARD_CONCURRENCY} worktrees at a time`, async () => {
    const repo = repoWith("a.txt");
    for (const branch of ["b1", "b2", "b3", "b4", "b5", "b6"]) addWorktree(repo, branch);
    let running = 0;
    let most = 0;

    const { board } = await read(repo, {
      createGit: (binary, root) => {
        const run = createAgentGit(binary, root);
        return async (args) => {
          if (!args.includes("--untracked-files=normal")) return run(args);
          most = Math.max(most, ++running);
          await new Promise((resolve) => setTimeout(resolve, 1500));
          running--;
          return run(args);
        };
      }
    });

    expect(board.rows.every((row) => row.details !== undefined)).toBe(true);
    expect(most).toBe(BOARD_CONCURRENCY);
  });

  it("shows the rows before they are read, and stops once cancelled", async () => {
    const repo = repoWith("a.txt");
    addWorktree(repo, "side");
    let cancelled = false;
    let after = 0;

    const { updates } = await read(repo, {
      cancelled: () => cancelled,
      onUpdate: (snapshot) => {
        expect(snapshot.rows.map((row) => row.details)).toEqual([undefined, undefined]);
        cancelled = true;
      },
      createGit: (binary, root) => {
        const run = createAgentGit(binary, root);
        return (args) => {
          if (cancelled) after++;
          return run(args);
        };
      }
    });

    expect(updates).toEqual([]);
    expect(cancelled).toBe(true);
    expect(after).toBe(0);
  });

  it("says why a folder that is no repository has no rows", async () => {
    const { board } = await read(tempDir());

    expect(board.rows).toEqual([]);
    expect(board.failure?.kind).toBe("error");
  });
});

function canonical(folder: string): Promise<string> {
  return canonicalizePath(folder);
}
