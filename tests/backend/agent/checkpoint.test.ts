// SPDX-License-Identifier: AGPL-3.0-or-later

import * as fs from "node:fs";
import * as path from "node:path";

import { describe, expect, it, vi } from "vitest";

import { git } from "../helpers";
import { checkpointRefs, filesOf, pictureOf, put, read, restore, save } from "./checkpointFixture";
import { commit, isolate, newRepo, tempDir } from "./fixture";

/** Round trips against real Git: whatever is saved comes back byte for byte. */

isolate();

const posix = process.platform !== "win32";
/** How {@link filesOf} shows the permissions of a usual file. */
const plain = posix ? "644" : "0";

/** Something of every kind: staged, changed on top, unstaged, deleted, untracked, ignored. */
function busyRepo(): string {
  const repo = newRepo();
  for (const name of ["both", "staged", "unstaged", "gone", "unlinked", "plain"]) {
    put(repo, `${name}.txt`, `${name}\n`);
  }
  put(repo, ".gitignore", "*.log\nbuild/\n");
  git(["add", "."], repo);
  git(["commit", "-m", "files"], repo);
  put(repo, "both.txt", "both, staged\n");
  put(repo, "staged.txt", "staged change\n");
  put(repo, "deep/new.bin", Buffer.from([0, 1, 2, 13, 10, 13, 255, 254]));
  git(["add", "."], repo);
  git(["rm", "-q", "--cached", "unlinked.txt"], repo);
  git(["rm", "-q", "gone.txt"], repo);
  put(repo, "both.txt", "both, staged, then changed\r\nmixed\n");
  put(repo, "unstaged.txt", "no line end");
  put(repo, 'notes/später/ünï "quoted" name.md'.replaceAll(posix ? "" : '"', ""), "untracked");
  put(repo, "empty.txt", "");
  put(repo, "debug.log", "ignored");
  put(repo, "build/out.js", "ignored too");
  return repo;
}

/** Throws the work away and does something else, with a commit in between. */
function moveOn(repo: string): void {
  git(["reset", "-q", "--hard"], repo);
  git(["clean", "-fdq"], repo);
  put(repo, "both.txt", "another idea\n");
  put(repo, "later.txt", "a file that came later\n");
  git(["add", "both.txt", "later.txt"], repo);
  put(repo, "staged.txt", "half done");
}

describe("a round trip", () => {
  it("brings back staged, unstaged, deleted and untracked work", async () => {
    const repo = busyRepo();
    const before = pictureOf(repo);
    const id = await save(repo, "before the refactoring");
    // A save changes nothing but its own ref.
    expect(pictureOf(repo)).toEqual(before);
    expect(checkpointRefs(repo)).toEqual([`checkpoints/${id}`].map((name) => name.slice(12)));

    moveOn(repo);
    const { preview, result } = await restore(repo, id);
    expect(pictureOf(repo)).toEqual(before);
    expect(preview).toMatchObject({ written: result.written, headMoved: false, removed: 2 });
    expect(preview.info).toMatchObject({ label: "before the refactoring", origin: "person" });
  });

  it("can be undone with the checkpoint of what was there", async () => {
    const repo = busyRepo();
    const id = await save(repo);
    moveOn(repo);
    const between = pictureOf(repo);
    const { safetyId } = await restore(repo, id);
    expect(checkpointRefs(repo)).toHaveLength(2);
    await restore(repo, safetyId);
    expect(pictureOf(repo)).toEqual(between);
  });

  it("leaves HEAD where it is when commits came in between", async () => {
    const repo = busyRepo();
    const before = pictureOf(repo);
    const id = await save(repo);
    git(["stash", "-q", "--include-untracked"], repo);
    commit(repo, "later.txt", "later");
    const head = read(repo, "rev-parse", "HEAD");
    const { preview } = await restore(repo, id);
    expect(preview.headMoved).toBe(true);
    expect(read(repo, "rev-parse", "HEAD")).toBe(head);
    expect(filesOf(repo)).toEqual(before.files);
    expect(read(repo, "ls-files", "-s", "-v")).toBe(before.index);
  });

  it("does nothing to a worktree that is as it was", async () => {
    const repo = busyRepo();
    const id = await save(repo);
    const before = pictureOf(repo);
    const { mtimeMs } = fs.statSync(path.join(repo, "both.txt"));
    const { result } = await restore(repo, id);
    expect(result).toEqual({ written: 0, removed: 0, kept: 0 });
    expect(pictureOf(repo)).toEqual(before);
    expect(fs.statSync(path.join(repo, "both.txt")).mtimeMs).toBe(mtimeMs);
  });

  it("leaves untracked files alone that the checkpoint does not know, and ignored ones", async () => {
    const repo = busyRepo();
    const id = await save(repo);
    moveOn(repo);
    put(repo, "new-untracked.txt", "mine");
    put(repo, "debug.log", "newer log");
    const { result } = await restore(repo, id);
    expect(result.kept).toBe(1);
    expect(fs.readFileSync(path.join(repo, "new-untracked.txt"), "utf8")).toBe("mine");
    expect(fs.readFileSync(path.join(repo, "debug.log"), "utf8")).toBe("newer log");
  });

  it("works before the first commit and in a detached HEAD", async () => {
    const repo = tempDir();
    git(["init", "-q", "-b", "main"], repo);
    put(repo, "a.txt", "staged");
    git(["add", "."], repo);
    put(repo, "a.txt", "changed");
    put(repo, "b.txt", "untracked");
    const before = pictureOf(repo);
    const id = await save(repo);
    fs.rmSync(path.join(repo, "a.txt"));
    fs.rmSync(path.join(repo, "b.txt"));
    git(["rm", "-q", "--cached", "a.txt"], repo);
    const { preview } = await restore(repo, id);
    expect(preview.info).toMatchObject({ head: null, branch: "refs/heads/main" });
    expect(pictureOf(repo)).toEqual(before);

    const other = busyRepo();
    git(["checkout", "-q", "--detach"], other);
    const detached = pictureOf(other);
    const otherId = await save(other);
    moveOn(other);
    expect((await restore(other, otherId)).preview.info.branch).toBeNull();
    expect(pictureOf(other)).toEqual(detached);
  });

  it("works in a repository without any file", async () => {
    const repo = tempDir();
    git(["init", "-q"], repo);
    const id = await save(repo);
    put(repo, "a.txt", "staged since");
    git(["add", "."], repo);
    await restore(repo, id);
    expect(filesOf(repo)).toEqual({});
    expect(read(repo, "ls-files")).toBe("");
  });

  it("swaps a file and a folder of the same name, both ways", async () => {
    const repo = newRepo();
    commit(repo, "thing", "a file");
    const asFile = pictureOf(repo);
    const fileId = await save(repo);
    git(["rm", "-q", "thing"], repo);
    put(repo, "thing/inside.txt", "a folder");
    git(["add", "."], repo);
    put(repo, "thing/untracked.txt", "too");
    const asFolder = pictureOf(repo);
    const folderId = await save(repo);
    // The untracked file is one that the first checkpoint does not know.
    fs.rmSync(path.join(repo, "thing/untracked.txt"));
    await restore(repo, fileId);
    expect(pictureOf(repo)).toEqual(asFile);
    await restore(repo, folderId);
    expect(pictureOf(repo)).toEqual(asFolder);
  });

  it("brings back a name that differs only in case", async () => {
    const repo = newRepo();
    commit(repo, "Readme.md", "one");
    const before = pictureOf(repo);
    const id = await save(repo);
    git(["mv", "-f", "Readme.md", "README.md"], repo);
    expect(Object.keys(filesOf(repo))).toContain("README.md");
    await restore(repo, id);
    expect(pictureOf(repo)).toEqual(before);
  });

  it("works in a linked worktree, for that worktree only", async () => {
    const repo = busyRepo();
    const linked = path.join(tempDir(), "linked").replaceAll("\\", "/");
    git(["worktree", "add", "-q", "-b", "side", linked], repo);
    put(linked, "both.txt", "in the linked one\n");
    git(["add", "both.txt"], linked);
    put(linked, "extra.txt", "untracked");
    const [main, before] = [pictureOf(repo), pictureOf(linked)];
    const id = await save(linked);
    moveOn(linked);
    const { preview } = await restore(linked, id);
    expect(preview.info).toMatchObject({ worktree: "worktrees/linked", branch: "refs/heads/side" });
    expect(pictureOf(linked)).toEqual(before);
    expect(pictureOf(repo)).toEqual(main);
  });
});

describe("line ends and filters", () => {
  /** Saves, throws everything away as Git would, and brings it back. */
  async function roundTrip(repo: string): Promise<void> {
    const before = pictureOf(repo);
    const id = await save(repo);
    for (const file of Object.keys(before.files)) fs.rmSync(path.join(repo, file));
    git(["reset", "-q", "--hard"], repo);
    await restore(repo, id);
    expect(pictureOf(repo)).toEqual(before);
  }

  const TEXTS = {
    "lf.txt": "one\ntwo\n",
    "crlf.txt": "one\r\ntwo\r\n",
    "mixed.txt": "one\r\ntwo\nthree\r",
    "none.txt": "one"
  };

  it.each([
    ["core.autocrlf=true", ["core.autocrlf", "true"], ""],
    ["core.autocrlf=input", ["core.autocrlf", "input"], ""],
    ["core.eol=crlf with text=auto", ["core.eol", "crlf"], "* text=auto\n"],
    ["eol=crlf", ["core.autocrlf", "false"], "*.txt text eol=crlf\n"],
    ["eol=lf", ["core.autocrlf", "true"], "*.txt text eol=lf\n"],
    ["ident", ["core.autocrlf", "false"], "*.txt ident\n"]
  ])("are kept with %s", async (_name, [key, value], attributes) => {
    const repo = newRepo();
    // Written without a setting, then read back with it.
    for (const [name, text] of Object.entries(TEXTS)) put(repo, name, `$Id$\n${text}`);
    git(["-c", "core.safecrlf=false", "add", "."], repo);
    git(["commit", "-q", "-m", "texts"], repo);
    git(["config", key, value], repo);
    git(["config", "core.safecrlf", "false"], repo);
    if (attributes !== "") put(repo, ".gitattributes", attributes);
    git(["add", "--renormalize", "."], repo);
    git(["add", "."], repo);
    git(["commit", "-q", "--allow-empty", "-m", "with the setting"], repo);
    for (const name of Object.keys(TEXTS)) fs.rmSync(path.join(repo, name));
    git(["checkout", "-q", "--", "."], repo);
    await roundTrip(repo);

    // Now with files that no checkout would write.
    for (const [name, text] of Object.entries(TEXTS)) {
      put(repo, name, text.replaceAll("\n", name === "lf.txt" ? "\r\n" : "\n"));
    }
    git(["add", "lf.txt"], repo);
    put(repo, "untracked.txt", "a\r\nb\n");
    await roundTrip(repo);
  });

  it("stores a clean CRLF file as the blob that is there already", async () => {
    const repo = newRepo();
    git(["config", "core.autocrlf", "true"], repo);
    commit(repo, "text.txt", "one\r\ntwo\r\n");
    const id = await save(repo);
    const tree = `refs/ggl/checkpoints/${id}`;
    expect(read(repo, "rev-parse", `${tree}:worktree/text.txt`)).toBe(
      read(repo, "rev-parse", "HEAD:text.txt")
    );
    expect(read(repo, "cat-file", "blob", `${tree}:details.json`)).toContain("text.txt");
  });

  it("are kept with a filter, which the restore does not run", async () => {
    const repo = newRepo();
    const log = path.join(tempDir(), "ran").replaceAll("\\", "/");
    // One byte for another: the size says nothing.
    git(["config", "filter.swap.clean", "tr a-y b-z"], repo);
    git(["config", "filter.swap.smudge", `sh -c 'echo ran >> "${log}"; tr b-z a-y'`], repo);
    put(repo, ".gitattributes", "*.txt filter=swap\n");
    commit(repo, ".gitattributes", "*.txt filter=swap\n");
    commit(repo, "secret.txt", "abc");
    expect(read(repo, "show", "HEAD:secret.txt")).toBe("bcd");
    const before = pictureOf(repo);
    const id = await save(repo);
    put(repo, "secret.txt", "xyz");
    await restore(repo, id);
    expect(pictureOf(repo)).toEqual(before);
    expect(fs.existsSync(log)).toBe(false);
  });

  it("are kept with an encoding for the worktree", async () => {
    const repo = newRepo();
    commit(repo, ".gitattributes", "*.txt working-tree-encoding=UTF-16LE\n");
    put(repo, "wide.txt", Buffer.from("héllo\n", "utf16le"));
    git(["add", "."], repo);
    git(["commit", "-q", "-m", "wide"], repo);
    await roundTrip(repo);
  });
});

describe.skipIf(!posix)("links and permissions", () => {
  it("are kept", async () => {
    const repo = newRepo();
    const mode = (file: string, bits: number) => fs.chmodSync(path.join(repo, file), bits);
    put(repo, "run.sh", "#!/bin/sh\n");
    mode("run.sh", 0o755);
    fs.symlinkSync("nowhere/at all", path.join(repo, "link"));
    git(["add", "."], repo);
    git(["commit", "-q", "-m", "kinds"], repo);
    put(repo, "private.env", "SECRET=1");
    mode("private.env", 0o600);
    put(repo, "tool", "#!/bin/sh\n");
    mode("tool", 0o700);
    fs.symlinkSync("f", path.join(repo, "untracked-link"));
    const before = pictureOf(repo);
    const id = await save(repo);
    for (const file of ["run.sh", "link", "private.env", "tool", "untracked-link"]) {
      fs.rmSync(path.join(repo, file));
    }
    put(repo, "link", "a file now");
    fs.symlinkSync("private.env", path.join(repo, "run.sh"));
    await restore(repo, id);
    expect(pictureOf(repo)).toEqual(before);
  });

  it("notice when only the executable bit changed", async () => {
    const repo = newRepo();
    commit(repo, "run.sh", "#!/bin/sh\n");
    const before = pictureOf(repo);
    const id = await save(repo);
    fs.chmodSync(path.join(repo, "run.sh"), 0o755);
    const { result } = await restore(repo, id);
    expect(result.written).toBe(1);
    expect(pictureOf(repo)).toEqual(before);
  });

  it("do not make Git write through a folder that became a link", async () => {
    const repo = newRepo();
    put(repo, "folder/file.txt", "inside");
    git(["add", "."], repo);
    git(["commit", "-q", "-m", "folder"], repo);
    const before = pictureOf(repo);
    const id = await save(repo);
    const outside = tempDir();
    put(outside, "file.txt", "outside");
    fs.rmSync(path.join(repo, "folder"), { recursive: true });
    fs.symlinkSync(outside, path.join(repo, "folder"));
    // Untracked, so it is not the checkpoint's to remove.
    await expect(restore(repo, id)).rejects.toMatchObject({ reason: "inTheWay" });
    git(["add", "folder"], repo);
    await restore(repo, id);
    expect(pictureOf(repo)).toEqual(before);
    expect(fs.readFileSync(path.join(outside, "file.txt"), "utf8")).toBe("outside");
  });
});

describe("the ref", () => {
  it("keeps both snapshots when Git cleans up, and holds no ignored file", async () => {
    const repo = busyRepo();
    const before = pictureOf(repo);
    const id = await save(repo);
    moveOn(repo);
    git(["reflog", "expire", "--expire=now", "--all"], repo);
    git(["gc", "-q", "--prune=now"], repo);
    git(["fsck", "--strict"], repo);
    const names = read(repo, "ls-tree", "-r", "--name-only", `refs/ggl/checkpoints/${id}`);
    expect(names).not.toMatch(/debug\.log|build/);
    await restore(repo, id);
    expect(pictureOf(repo)).toEqual(before);
  });

  it("does not say where the worktree lies", async () => {
    const repo = busyRepo();
    const id = await save(repo);
    const info = read(repo, "cat-file", "blob", `refs/ggl/checkpoints/${id}:checkpoint.json`);
    expect(JSON.parse(info)).toMatchObject({ id, worktree: ".", untracked: 3 });
    expect(info).not.toContain(path.basename(repo));
  });

  it("is made the same whatever the environment says", async () => {
    const repo = busyRepo();
    const other = busyRepo();
    const before = [pictureOf(repo), pictureOf(other)];
    vi.stubEnv("GIT_DIR", path.join(other, ".git"));
    vi.stubEnv("GIT_WORK_TREE", other);
    vi.stubEnv("GIT_INDEX_FILE", path.join(other, ".git", "index"));
    vi.stubEnv("GIT_OBJECT_DIRECTORY", path.join(other, ".git", "objects"));
    vi.stubEnv("GIT_CONFIG_COUNT", "1");
    vi.stubEnv("GIT_CONFIG_KEY_0", "core.autocrlf");
    vi.stubEnv("GIT_CONFIG_VALUE_0", "true");
    const id = await save(repo);
    await restore(repo, id);
    for (const name of ["DIR", "WORK_TREE", "INDEX_FILE", "OBJECT_DIRECTORY", "CONFIG_COUNT"]) {
      vi.stubEnv(`GIT_${name}`, undefined);
    }
    expect([pictureOf(repo), pictureOf(other)]).toEqual(before);
    expect(checkpointRefs(repo)).toHaveLength(2);
    expect(checkpointRefs(other)).toEqual([]);
    git(["fsck", "--strict"], repo);
  });

  it("runs no hook and leaves replaced objects out", async () => {
    const repo = busyRepo();
    const log = path.join(tempDir(), "ran").replaceAll("\\", "/");
    for (const hook of ["reference-transaction", "post-index-change", "post-checkout"]) {
      const file = path.join(repo, ".git", "hooks", hook);
      fs.mkdirSync(path.dirname(file), { recursive: true });
      fs.writeFileSync(file, `#!/bin/sh\necho ${hook} >> "${log}"\n`, { mode: 0o755 });
    }
    const before = filesOf(repo);
    const [mine, theirs] = ["mine", "theirs"].map((text) => {
      put(repo, "tmp.log", text);
      return read(repo, "hash-object", "-w", "tmp.log").trim();
    });
    put(repo, "plain.txt", "mine");
    git(["add", "plain.txt"], repo);
    git(["replace", mine, theirs], repo);
    fs.rmSync(log, { force: true });
    const id = await save(repo);
    put(repo, "plain.txt", "other");
    await restore(repo, id);
    expect(fs.existsSync(log)).toBe(false);
    expect(filesOf(repo)).toEqual({
      ...before,
      "plain.txt": `${plain} ${Buffer.from("mine").toString("hex")}`,
      "tmp.log": `${plain} ${Buffer.from("theirs").toString("hex")}`
    });
  });
});
