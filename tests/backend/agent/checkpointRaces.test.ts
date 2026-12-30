// SPDX-License-Identifier: AGPL-3.0-or-later

import * as fs from "node:fs";
import * as path from "node:path";

import { afterEach, describe, expect, it, vi } from "vitest";

import {
  expireCheckpoints,
  previewRestore,
  previewSave,
  restoreCheckpoint
} from "@/backend/actions/checkpoint";
import { createApplier } from "@/backend/checkpoint/apply";
import { createCheckpointGit, withScratch } from "@/backend/checkpoint/git";
import { readState } from "@/backend/checkpoint/state";
import { newCheckpointId } from "@/backend/checkpoint/store";

import { git } from "../helpers";
import {
  afterStatus,
  checkpointRefs,
  contextOf,
  gitDirOf,
  pictureOf,
  put,
  read,
  refusalOf,
  restore,
  save
} from "./checkpointFixture";
import { commit, isolate, newRepo } from "./fixture";

/**
 * Other programs that change the worktree at the same time, and a restore that
 * is cut off: no bytes may be lost that no checkpoint and no commit has.
 */

isolate();

const posix = process.platform !== "win32";

/** Called before a file is renamed, gets its permissions or is opened. */
const files = vi.hoisted(() => ({
  beforeRename: null as ((to: string) => void) | null,
  beforeChmod: null as ((file: string) => void) | null,
  beforeOpen: null as ((file: string) => void) | null
}));

vi.mock("node:fs/promises", async (original) => {
  const real = await original<typeof import("node:fs/promises")>();
  return {
    ...real,
    rename: async (from: string, to: string) => {
      files.beforeRename?.(to);
      await real.rename(from, to);
    },
    chmod: async (file: string, mode: number) => {
      files.beforeChmod?.(file);
      await real.chmod(file, mode);
    },
    open: async (file: string, flags: string | number) => {
      files.beforeOpen?.(file);
      return real.open(file, flags);
    }
  };
});

afterEach(() => {
  files.beforeRename = null;
  files.beforeChmod = null;
  files.beforeOpen = null;
});

const get = (repo: string, file: string) => fs.readFileSync(path.join(repo, file), "utf8");
const lockOf = (repo: string) => path.join(gitDirOf(repo), "index.lock");

/** Lets Git note the times of files that it then has no reason to read again. */
async function settle(repo: string): Promise<void> {
  await new Promise((resolve) => setTimeout(resolve, 1100));
  read(repo, "status");
}

/** One file with a checkpoint of other bytes of the same length, and clean again since. */
async function cleanRepo(): Promise<{ repo: string; id: string }> {
  const repo = newRepo();
  commit(repo, "version.txt", "1.15.0\n");
  put(repo, "version.txt", "1.14.9\n");
  const id = await save(repo);
  put(repo, "version.txt", "1.15.0\n");
  await settle(repo);
  return { repo, id };
}

describe("an edit of the same size, made right after Git has looked", () => {
  it("is not written over by a restore", async () => {
    const { repo, id } = await cleanRepo();
    const edit = afterStatus(() => put(repo, "version.txt", "1.15.1\n"));
    expect(await refusalOf(restore(repo, id, edit))).toEqual(["changing", "version.txt"]);
    expect(get(repo, "version.txt")).toBe("1.15.1\n");
    expect(checkpointRefs(repo)).toEqual([id]);
  });

  it("is not removed by a restore", async () => {
    const repo = newRepo();
    put(repo, "note.txt", "untracked\n");
    const id = await save(repo);
    commit(repo, "later.txt", "value=1\n");
    await settle(repo);
    const edit = afterStatus(() => put(repo, "later.txt", "value=2\n"));
    expect(await refusalOf(restore(repo, id, edit))).toEqual(["changing", "later.txt"]);
    expect(get(repo, "later.txt")).toBe("value=2\n");
  });

  it("does not leave a checkpoint that lacks it", async () => {
    const { repo, id } = await cleanRepo();
    const edit = afterStatus(() => put(repo, "version.txt", "1.15.1\n"));
    expect(await refusalOf(save(repo, null, edit))).toEqual(["changing", "version.txt"]);
    expect(checkpointRefs(repo)).toEqual([id]);
  });
});

describe("a file that can't be read", () => {
  it.each([
    ["EBUSY", "unreadable"],
    ["EACCES", "unreadable"],
    ["ENOENT", "changing"]
  ])("is named when nothing else is known of it: %s", async (code, reason) => {
    const { repo, id } = await cleanRepo();
    files.beforeOpen = (file) => {
      if (path.basename(file) === "version.txt") throw Object.assign(new Error(code), { code });
    };
    expect(await refusalOf(save(repo))).toEqual([reason, "version.txt"]);
    expect(checkpointRefs(repo)).toEqual([id]);
  });

  it.runIf(posix)("is named when it is Git that can't read it", async () => {
    const { repo, id } = await cleanRepo();
    put(repo, "private.txt", "not for this user");
    fs.chmodSync(path.join(repo, "private.txt"), 0o000);
    expect(await refusalOf(save(repo))).toEqual(["unreadable", "private.txt"]);
    expect(checkpointRefs(repo)).toEqual([id]);
  });
});

it("reads a file again before it replaces or removes it, whatever its size and times say", async () => {
  const repo = newRepo();
  commit(repo, "a.txt", "one\n");
  await withScratch(async (scratch) => {
    const checkpointGit = createCheckpointGit(await contextOf(repo));
    const state = await readState(checkpointGit, { scratch, store: true });
    const found = state.files.get("a.txt");
    if (found === undefined) throw new Error("not read");
    // As if the bytes were others than the present state's checkpoint has.
    const file = { ...found, raw: read(repo, "rev-parse", "HEAD").trim() };
    const applier = createApplier(checkpointGit, state, newCheckpointId());
    const plan = { writes: [], kept: [], indexTree: "", staged: [] };
    expect(await refusalOf(applier.apply({ ...plan, removes: [file] }))).toEqual([
      "changing",
      "a.txt"
    ]);
    expect(get(repo, "a.txt")).toBe("one\n");
    await applier.apply({ ...plan, removes: [found] });
    expect(fs.existsSync(path.join(repo, "a.txt"))).toBe(false);
  });
});

it("saves the bytes on disk when Git no longer knows that a filter changed them", async () => {
  const repo = newRepo();
  // Changes every byte and not the size.
  git(["config", "filter.shift.clean", "tr a-y b-z"], repo);
  git(["config", "filter.shift.smudge", "tr b-z a-y"], repo);
  put(repo, ".gitattributes", "*.txt filter=shift\n");
  put(repo, "a.txt", "abc");
  git(["add", "."], repo);
  git(["commit", "-qm", "filtered"], repo);
  await settle(repo);
  put(repo, ".gitattributes", "");
  git(["commit", "-qam", "no filter"], repo);
  // Git goes by the size and the times, and sees no change.
  expect(read(repo, "status", "--porcelain")).toBe("");
  const id = await save(repo);
  put(repo, "a.txt", "other");
  await restore(repo, id);
  expect(get(repo, "a.txt")).toBe("abc");
});

describe("a lock on the index", () => {
  const lock = (repo: string) => fs.writeFileSync(lockOf(repo), "");

  // One test for each, since each of them waits for the lock.
  it.each<[string, (repo: string) => Promise<unknown>]>([
    [
      "a preview",
      async (repo) => {
        lock(repo);
        return previewSave(await contextOf(repo));
      }
    ],
    [
      "a save",
      (repo) => {
        lock(repo);
        return save(repo);
      }
    ],
    [
      "a save that has begun",
      (repo) =>
        save(
          repo,
          null,
          afterStatus(() => lock(repo))
        )
    ]
  ])("that stays refuses %s", async (_name, act) => {
    const { repo, id } = await cleanRepo();
    expect(await refusalOf(act(repo))).toEqual(["locked"]);
    expect(fs.existsSync(lockOf(repo))).toBe(true);
    expect(checkpointRefs(repo)).toEqual([id]);
  });

  it("that goes away in a moment only makes a save wait", async () => {
    const { repo } = await cleanRepo();
    lock(repo);
    const waiting = save(repo);
    setTimeout(() => fs.rmSync(lockOf(repo)), 200);
    const id = await waiting;
    expect(checkpointRefs(repo)).toContain(id);
  });

  it("refuses a save when what held it has changed something", async () => {
    const { repo, id } = await cleanRepo();
    const checkout = afterStatus(() => {
      lock(repo);
      let looks = 0;
      files.beforeOpen = (file) => {
        // The first look finds the lock, and it is gone at the second.
        if (path.basename(file) !== "index.lock" || ++looks !== 2) return;
        fs.rmSync(file);
        git(["rm", "-q", "--cached", "version.txt"], repo);
      };
    });
    expect(await refusalOf(save(repo, null, checkout))).toEqual(["changing"]);
    expect(checkpointRefs(repo)).toEqual([id]);
  });
});

describe("a restore that is cut off", () => {
  type Snapshot = { files: [string, Buffer][]; lock: string };

  /** What a crash would leave behind at the moment when `name` gets its place. */
  async function cutOffAt(repo: string, id: string, name: string) {
    const left: Snapshot[] = [];
    files.beforeRename = (to) => {
      if (path.basename(to) !== name || left.length > 0) return;
      const names = fs.readdirSync(repo).filter((entry) => entry !== ".git");
      left.push({
        files: names.map((entry) => [entry, fs.readFileSync(path.join(repo, entry))]),
        lock: fs.readFileSync(lockOf(repo), "latin1")
      });
      throw new Error("cut off");
    };
    await expect(restore(repo, id)).rejects.toThrow("cut off");
    files.beforeRename = null;
    const [{ files: found, lock }] = left;
    for (const entry of fs.readdirSync(repo)) {
      if (entry !== ".git") fs.rmSync(path.join(repo, entry));
    }
    for (const [entry, bytes] of found) fs.writeFileSync(path.join(repo, entry), bytes);
    fs.writeFileSync(lockOf(repo), lock, "latin1");
    const [safetyId] = checkpointRefs(repo).filter((ref) => ref !== id);
    return { safetyId, lock, names: found.map(([entry]) => entry) };
  }

  async function changedRepo(): Promise<{ repo: string; id: string }> {
    const repo = newRepo();
    commit(repo, "a.txt", "one\n");
    commit(repo, "b.txt", "two\n");
    put(repo, "a.txt", "one, changed\n");
    put(repo, "b.txt", "two, changed\n");
    const id = await save(repo);
    put(repo, "a.txt", "one, later\n");
    put(repo, "b.txt", "two, later\n");
    return { repo, id };
  }

  it("says which checkpoint leads back, and that one also clears up", async () => {
    const { repo, id } = await changedRepo();
    const before = pictureOf(repo);
    const { safetyId, lock, names } = await cutOffAt(repo, id, "b.txt");
    expect(lock).toContain(safetyId);
    expect(names.filter((name) => name.startsWith(".ggl-"))).toHaveLength(1);
    expect(get(repo, "a.txt")).toBe("one, changed\n");
    expect(await refusalOf(save(repo))).toEqual(["interrupted", safetyId]);
    expect(await refusalOf(restore(repo, id))).toEqual(["interrupted", safetyId]);

    fs.rmSync(lockOf(repo));
    await restore(repo, safetyId);
    expect(pictureOf(repo)).toEqual(before);
  });

  it("keeps that checkpoint when it is old", async () => {
    const { repo, id } = await changedRepo();
    const { safetyId } = await cutOffAt(repo, id, "b.txt");
    vi.useFakeTimers({ toFake: ["Date"], now: Date.now() + 40 * 24 * 60 * 60 * 1000 });
    try {
      const context = await contextOf(repo);
      expect(await expireCheckpoints(context, 30)).toEqual({ deleted: [id], failed: [] });
      expect(checkpointRefs(repo)).toEqual([safetyId]);
      fs.rmSync(lockOf(repo));
      expect((await expireCheckpoints(context, 30)).deleted).toEqual([safetyId]);
    } finally {
      vi.useRealTimers();
    }
  });
});

it("expires only what is older than it was told", async () => {
  const { repo, id } = await cleanRepo();
  const context = await contextOf(repo);
  expect(await expireCheckpoints(context, 1)).toEqual({ deleted: [], failed: [] });
  expect(checkpointRefs(repo)).toEqual([id]);
});

it.runIf(posix)("shows nobody else a private file while it is written", async () => {
  const repo = newRepo();
  put(repo, "secret.env", "TOKEN=1\n");
  fs.chmodSync(path.join(repo, "secret.env"), 0o600);
  const id = await save(repo);
  put(repo, "secret.env", "TOKEN=2\n");
  const modes: number[] = [];
  files.beforeChmod = (file) => modes.push(fs.statSync(file).mode & 0o777);
  await restore(repo, id);
  expect(modes).toEqual([0o600]);
  expect(get(repo, "secret.env")).toBe("TOKEN=1\n");
});

it.runIf(posix)("brings back permissions when they are all that differs", async () => {
  const repo = newRepo();
  put(repo, "secret.env", "TOKEN=1\n");
  fs.chmodSync(path.join(repo, "secret.env"), 0o600);
  const before = pictureOf(repo);
  const id = await save(repo);
  fs.chmodSync(path.join(repo, "secret.env"), 0o644);
  const later = pictureOf(repo);
  const { result, safetyId } = await restore(repo, id);
  expect(result.written).toBe(1);
  expect(pictureOf(repo)).toEqual(before);
  await restore(repo, safetyId);
  expect(pictureOf(repo)).toEqual(later);
});

it("notices a file that was written again with the same bytes since the preview", async () => {
  const { repo, id } = await cleanRepo();
  const context = await contextOf(repo);
  const { shown } = await previewRestore(context, id);
  put(repo, "version.txt", "1.15.0\n");
  const request = { id, shown, safetyId: newCheckpointId() };
  expect(await refusalOf(restoreCheckpoint(context, request))).toEqual(["changed"]);
});
