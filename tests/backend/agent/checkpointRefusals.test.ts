// SPDX-License-Identifier: AGPL-3.0-or-later

import * as cp from "node:child_process";
import * as fs from "node:fs";
import * as path from "node:path";

import { afterEach, describe, expect, it, vi } from "vitest";

import {
  deleteCheckpoint,
  previewRestore,
  previewSave,
  restoreCheckpoint
} from "@/backend/actions/checkpoint";
import { RestoreIncomplete } from "@/backend/checkpoint/apply";
import { createCheckpointGit } from "@/backend/checkpoint/git";
import { newCheckpointId } from "@/backend/checkpoint/store";
import { findCheckpoint, loadCheckpoints } from "@/backend/queries/checkpoints";

import { git } from "../helpers";
import {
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
import { commit, isolate, newRepo, tempDir } from "./fixture";

/** What is refused, with nothing changed, and what happens when a restore fails halfway. */

isolate();

const posix = process.platform !== "win32";

/** Called before every rename, which is how each file of a restore gets its place. */
const renames = vi.hoisted(() => ({ before: null as ((to: string) => void) | null }));

vi.mock("node:fs/promises", async (original) => {
  const real = await original<typeof import("node:fs/promises")>();
  return {
    ...real,
    rename: async (from: string, to: string) => {
      renames.before?.(to);
      await real.rename(from, to);
    }
  };
});

afterEach(() => {
  renames.before = null;
});

function repoWithWork(): string {
  const repo = newRepo();
  commit(repo, "a.txt", "one\n");
  commit(repo, "b.txt", "two\n");
  put(repo, "a.txt", "one, changed\n");
  put(repo, "new.txt", "untracked\n");
  return repo;
}

/** Runs something that has to be refused, and checks that it left no trace. */
async function refused(repo: string, action: Promise<unknown>): Promise<string[]> {
  const refs = checkpointRefs(repo);
  const reason = await refusalOf(action);
  expect(checkpointRefs(repo)).toEqual(refs);
  expect(fs.existsSync(path.join(gitDirOf(repo), "index.lock"))).toBe(false);
  return reason;
}

describe("a save is refused", () => {
  it("for conflicts", async () => {
    const repo = newRepo();
    git(["checkout", "-q", "-b", "side"], repo);
    commit(repo, "f", "side");
    git(["checkout", "-q", "main"], repo);
    commit(repo, "f", "main");
    expect(() => git(["merge", "side"], repo)).toThrow();
    expect(await refused(repo, save(repo))).toEqual(["conflicts", "f"]);
  });

  it("for flags in the index", async () => {
    for (const flag of ["--assume-unchanged", "--skip-worktree"]) {
      const repo = repoWithWork();
      git(["update-index", flag, "b.txt"], repo);
      expect(await refused(repo, save(repo)), flag).toEqual(["flags", "b.txt"]);
    }
  });

  it("for a file that is only meant to be added, on disk or not", async () => {
    const repo = repoWithWork();
    git(["add", "-N", "new.txt"], repo);
    expect(await refused(repo, save(repo))).toEqual(["flags", "new.txt"]);
    fs.rmSync(path.join(repo, "new.txt"));
    expect(await refused(repo, save(repo))).toEqual(["flags", "new.txt"]);
  });

  it("for a submodule with another commit or with changes", async () => {
    const [repo, inner] = [repoWithWork(), newRepo()];
    git(["-c", "protocol.file.allow=always", "submodule", "add", "-q", inner, "sub"], repo);
    expect(await refused(repo, save(repo))).toEqual(["submodules", "sub"]);
    git(["commit", "-q", "-m", "submodule"], repo);
    const before = pictureOf(repo);
    const id = await save(repo);
    put(repo, "sub/untracked", "inside");
    expect(await refused(repo, save(repo))).toEqual(["submodules", "sub"]);
    fs.rmSync(path.join(repo, "sub/untracked"));
    put(repo, "a.txt", "again");
    await restore(repo, id);
    expect(pictureOf(repo)).toEqual(before);

    // Another commit of it, committed: the checkpoint is for the one before.
    git(["config", "user.email", "t@t.com"], path.join(repo, "sub"));
    git(["config", "user.name", "T"], path.join(repo, "sub"));
    git(["commit", "-q", "--allow-empty", "-m", "more"], path.join(repo, "sub"));
    git(["commit", "-q", "-m", "newer", "sub"], repo);
    expect(await refused(repo, restore(repo, id))).toEqual(["submodules", "sub"]);
  });

  it("for more than can be stored", async () => {
    const repo = repoWithWork();
    const file = path.join(repo, "huge.bin");
    fs.writeFileSync(file, "");
    fs.truncateSync(file, 600 * 1024 * 1024);
    expect((await refused(repo, save(repo))).slice(0, 2)).toEqual(["tooLarge", "huge.bin"]);
  });

  it.skipIf(posix)("for a junction, which Git on Windows looks through", async () => {
    const [repo, outside] = [repoWithWork(), tempDir()];
    put(outside, "secret.txt", "not part of the worktree");
    fs.symlinkSync(outside, path.join(repo, "junction"), "junction");
    expect(await refused(repo, save(repo))).toEqual(["links", "junction"]);
  });

  it.skipIf(process.platform !== "linux")("for a name that is not UTF-8", async () => {
    const repo = repoWithWork();
    const name = Buffer.concat([Buffer.from(`${repo}/`), Buffer.from([0xff, 0xfe])]);
    fs.writeFileSync(name, "odd");
    expect(await refused(repo, save(repo))).toEqual(["names"]);
  });

  it("for a folder that is not the top of its worktree", async () => {
    const [repo, other] = [repoWithWork(), tempDir()];
    git(["config", "core.worktree", other], repo);
    expect(await refusalOf(save(repo))).toEqual(["otherWorktree"]);
  });
});

it("says how much there is to save, and leaves a repository inside alone", async () => {
  const repo = repoWithWork();
  git(["add", "a.txt"], repo);
  put(repo, "b.txt", "changed");
  const inner = path.join(repo, "inner");
  git(["init", "-q", inner], repo);
  put(inner, "file", "its own");
  const objects = read(repo, "count-objects");
  expect(await previewSave(await contextOf(repo))).toEqual({
    staged: 1,
    unstaged: 1,
    untracked: 1,
    nested: 1
  });
  // A preview stores nothing.
  expect(read(repo, "count-objects")).toBe(objects);
  const id = await save(repo);
  expect(read(repo, "ls-tree", "-r", "--name-only", `refs/ggl/checkpoints/${id}`)).not.toContain(
    "inner"
  );
  put(repo, "a.txt", "other");
  await restore(repo, id);
  expect(fs.readFileSync(path.join(inner, "file"), "utf8")).toBe("its own");
});

describe("a restore is refused", () => {
  it("for the checkpoint of another worktree, also one that had the same name", async () => {
    const repo = repoWithWork();
    const linked = path.join(tempDir(), "side");
    git(["worktree", "add", "-q", "--detach", linked], repo);
    const [mainId, sideId] = [await save(repo), await save(linked)];
    expect(await refused(repo, restore(repo, sideId))).toEqual(["otherWorktree"]);
    expect(await refused(linked, restore(linked, mainId))).toEqual(["otherWorktree"]);

    git(["worktree", "remove", linked], repo);
    const again = path.join(tempDir(), "side");
    git(["worktree", "add", "-q", "--detach", again], repo);
    expect(await refused(again, restore(again, sideId))).toEqual(["otherWorktree"]);
  });

  it("while an operation is in progress", async () => {
    const repo = repoWithWork();
    const id = await save(repo);
    const dir = gitDirOf(repo);
    for (const name of ["MERGE_HEAD", "CHERRY_PICK_HEAD", "REVERT_HEAD"]) {
      fs.writeFileSync(path.join(dir, name), read(repo, "rev-parse", "HEAD"));
      expect(await refused(repo, restore(repo, id)), name).toEqual(["operation"]);
      fs.rmSync(path.join(dir, name));
    }
    for (const name of ["rebase-merge", "rebase-apply", "sequencer"]) {
      fs.mkdirSync(path.join(dir, name));
      expect(await refused(repo, restore(repo, id)), name).toEqual(["operation"]);
      fs.rmdirSync(path.join(dir, name));
    }
  });

  it("while another Git command holds the index, whose lock stays", async () => {
    const repo = repoWithWork();
    const id = await save(repo);
    const context = await contextOf(repo);
    const { shown } = await previewRestore(context, id);
    const lock = path.join(gitDirOf(repo), "index.lock");
    fs.writeFileSync(lock, "theirs");
    const request = { id, shown, safetyId: newCheckpointId() };
    expect(await refusalOf(previewRestore(context, id))).toEqual(["locked"]);
    expect(await refusalOf(restoreCheckpoint(context, request))).toEqual(["locked"]);
    expect(fs.readFileSync(lock, "utf8")).toBe("theirs");
    expect(checkpointRefs(repo)).toEqual([id]);
  });

  it("when anything has changed since it was shown", async () => {
    const changes: [string, (repo: string) => void][] = [
      ["an edited file", (repo) => put(repo, "a.txt", "one, edited!\n")],
      ["a new file", (repo) => put(repo, "newer.txt", "x")],
      ["the index", (repo) => git(["add", "new.txt"], repo)],
      ["a commit", (repo) => git(["commit", "-q", "--allow-empty", "-m", "more"], repo)],
      ["the branch", (repo) => git(["checkout", "-q", "-b", "other"], repo)]
    ];
    for (const [name, change] of changes) {
      const repo = repoWithWork();
      const id = await save(repo);
      put(repo, "a.txt", "one, later!!\n");
      const context = await contextOf(repo);
      const { shown } = await previewRestore(context, id);
      change(repo);
      const before = pictureOf(repo);
      const request = { id, shown, safetyId: newCheckpointId() };
      expect(await refused(repo, restoreCheckpoint(context, request)), name).toEqual(["changed"]);
      expect(pictureOf(repo), name).toEqual(before);
    }
  });

  it("for what a save would refuse, since the present state could not be kept", async () => {
    const repo = repoWithWork();
    const id = await save(repo);
    git(["update-index", "--skip-worktree", "b.txt"], repo);
    expect(await refused(repo, restore(repo, id))).toEqual(["flags", "b.txt"]);
  });

  it("for an ignored file, a folder or a repository in a file's place", async () => {
    const repo = repoWithWork();
    const id = await save(repo);
    fs.rmSync(path.join(repo, "new.txt"));
    fs.appendFileSync(path.join(gitDirOf(repo), "info", "exclude"), "\nnew.txt\n");

    put(repo, "new.txt", "ignored now, and different");
    expect(await refused(repo, restore(repo, id))).toEqual(["inTheWay", "new.txt"]);
    fs.rmSync(path.join(repo, "new.txt"));

    put(repo, "new.txt/ignored", "in a folder");
    expect(await refused(repo, restore(repo, id))).toEqual(["inTheWay", "new.txt"]);
    fs.rmSync(path.join(repo, "new.txt"), { recursive: true });

    // Ignored with the same bytes, or an empty folder: nothing would be lost.
    put(repo, "new.txt", "untracked\n");
    expect((await restore(repo, id)).result.written).toBe(0);
    fs.rmSync(path.join(repo, "new.txt"));
    fs.mkdirSync(path.join(repo, "new.txt/empty"), { recursive: true });
    await restore(repo, id);
    expect(fs.readFileSync(path.join(repo, "new.txt"), "utf8")).toBe("untracked\n");
  });

  it("for a file that would go into another repository or below a file", async () => {
    const repo = repoWithWork();
    put(repo, "dir/file.txt", "untracked");
    const id = await save(repo);
    fs.rmSync(path.join(repo, "dir"), { recursive: true });
    git(["init", "-q", path.join(repo, "dir")], repo);
    expect(await refused(repo, restore(repo, id))).toEqual(["inTheWay", "dir/file.txt"]);
    fs.rmSync(path.join(repo, "dir"), { recursive: true, maxRetries: 5 });
    put(repo, "dir", "a file of the same name");
    expect(await refused(repo, restore(repo, id))).toEqual(["inTheWay", "dir/file.txt"]);
  });

  it("for a checkpoint that is not there or not one", async () => {
    const repo = repoWithWork();
    const id = await save(repo);
    expect(await refused(repo, restore(repo, "0".repeat(16)))).toEqual(["missing"]);
    expect(await refused(repo, restore(repo, "../../heads/main"))).toEqual(["missing"]);

    const [commitId, copy] = ["1".repeat(16), "2".repeat(16)];
    git(["update-ref", `refs/ggl/checkpoints/${commitId}`, "HEAD"], repo);
    git(["update-ref", `refs/ggl/checkpoints/${copy}`, `refs/ggl/checkpoints/${id}`], repo);
    expect(await refused(repo, restore(repo, commitId))).toEqual(["damaged"]);
    // A copy under another name says that it is the first one.
    expect(await refused(repo, restore(repo, copy))).toEqual(["damaged"]);
    const list = await loadCheckpoints(createCheckpointGit(await contextOf(repo)));
    expect(list.checkpoints.map(({ info }) => info.id)).toEqual([id]);
    expect(list.damaged.map((ref) => ref.id)).toEqual([commitId, copy]);
  });

  it("for a tree that somebody made up", async () => {
    const repo = repoWithWork();
    const id = await save(repo);
    const input = (text: string, ...args: string[]) =>
      cp.execFileSync("git", args, { cwd: repo, encoding: "utf8", input: text }).trim();
    const old = `refs/ggl/checkpoints/${id}`;
    const blob = input("evil", "hash-object", "-w", "--stdin");
    const parts = read(repo, "ls-tree", old);
    const evil = [
      `100644 blob ${blob}\t..\n`,
      `100644 blob ${blob}\t.git\n`,
      `040000 tree ${input(`100644 blob ${blob}\tconfig\n`, "mktree")}\t.git\n`
    ];
    for (const entry of evil) {
      const tree = input(entry, "mktree");
      const root = parts.replace(/^040000 tree \w+\tworktree$/m, `040000 tree ${tree}\tworktree`);
      git(["update-ref", old, input(root, "mktree")], repo);
      expect(await refused(repo, restore(repo, id)), entry).toEqual(["damaged"]);
    }
    const wrong = [
      parts.replace(/\tdetails\.json/, "\tother.json"),
      parts.replace(/(blob )\w+(\tdetails\.json)/, `$1${blob}$2`),
      parts.replace(/(blob )\w+(\tcheckpoint\.json)/, `$1${blob}$2`)
    ];
    for (const root of wrong) {
      git(["update-ref", old, input(root, "mktree")], repo);
      expect(await refused(repo, restore(repo, id)), root).toEqual(["damaged"]);
    }
    expect(read(repo, "config", "--get", "user.name").trim()).toBe("T");
  });
});

describe("a restore that fails halfway", () => {
  /** Lets the first renames through and hands the next one to `act`. */
  function failAt(count: number, act: (to: string) => void): void {
    let seen = 0;
    renames.before = (to) => {
      if (seen++ === count) act(to);
    };
  }

  function busy(): string {
    const repo = repoWithWork();
    git(["rm", "-q", "b.txt"], repo);
    put(repo, "folder/deep.txt", "in a new folder");
    return repo;
  }

  async function moved(): Promise<{ repo: string; id: string }> {
    const repo = busy();
    const id = await save(repo);
    git(["reset", "-q", "--hard"], repo);
    git(["clean", "-fdq"], repo);
    put(repo, "a.txt", "something else\n");
    return { repo, id };
  }

  it("puts everything back, whichever step it was", async () => {
    // a.txt, folder/deep.txt and new.txt, then the index.
    for (const step of [0, 1, 2, 3]) {
      const { repo, id } = await moved();
      const before = pictureOf(repo);
      failAt(step, () => {
        throw Object.assign(new Error("disk full"), { code: "ENOSPC" });
      });
      await expect(restore(repo, id)).rejects.toThrow("disk full");
      renames.before = null;
      expect(pictureOf(repo), `step ${step}`).toEqual(before);
      expect(fs.existsSync(path.join(gitDirOf(repo), "index.lock"))).toBe(false);
      // What was there is kept all the same.
      expect(checkpointRefs(repo)).toHaveLength(2);
      await restore(repo, id);
    }
  });

  it("does not write over a file that was changed at the last moment", async () => {
    const { repo, id } = await moved();
    failAt(0, () => put(repo, "new.txt", "just made by somebody"));
    expect(await refusalOf(restore(repo, id))).toEqual(["changing", "new.txt"]);
    renames.before = null;
    expect(read(repo, "status", "--porcelain")).toBe(" M a.txt\n?? new.txt\n");
    expect(fs.readFileSync(path.join(repo, "a.txt"), "utf8")).toBe("something else\n");
    expect(fs.readFileSync(path.join(repo, "b.txt"), "utf8")).toBe("two\n");
    expect(fs.readFileSync(path.join(repo, "new.txt"), "utf8")).toBe("just made by somebody");
  });

  it("names what it could not put back", async () => {
    const { repo, id } = await moved();
    failAt(1, () => {
      put(repo, "a.txt", "changed again meanwhile");
      throw new Error("stopped");
    });
    const error = await restore(repo, id).catch((reason: unknown) => reason);
    renames.before = null;
    expect(error).toBeInstanceOf(RestoreIncomplete);
    expect((error as RestoreIncomplete).files).toEqual(["a.txt"]);
    expect(fs.readFileSync(path.join(repo, "a.txt"), "utf8")).toBe("changed again meanwhile");
    expect(fs.existsSync(path.join(repo, "b.txt"))).toBe(true);
  });
});

it("deletes a checkpoint only while it is the one that was shown", async () => {
  const repo = repoWithWork();
  const [id, other] = [await save(repo), await save(repo)];
  const context = await contextOf(repo);
  const found = await findCheckpoint(createCheckpointGit(context), id);
  if (typeof found === "string") throw new Error(found);
  await expect(deleteCheckpoint(context, other, found.tree)).rejects.toThrow();
  await deleteCheckpoint(context, id, found.tree);
  expect(checkpointRefs(repo)).toEqual([other]);
});
