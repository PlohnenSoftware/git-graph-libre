// SPDX-License-Identifier: AGPL-3.0-or-later

import * as cp from "node:child_process";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { git, makeRepo } from "@tests/backend/helpers";
import { workspace } from "@tests/webview/__mocks__/vscode";
import { simpleGit } from "simple-git";
import { afterEach, describe, expect, it, vi } from "vitest";

import type { GitCommandRecorder } from "@/backend/utils/gitRunner";
import {
  createBlameNavigator,
  createBlameSource,
  ROOT_IGNORE_REVS_FILE
} from "@/extension/blameTab/blameData";

const dirs: string[] = [];

function headOid(dir: string): string {
  return cp.execFileSync("git", ["rev-parse", "HEAD"], { cwd: dir, encoding: "utf8" }).trim();
}

function repo(): string {
  const dir = makeRepo();
  dirs.push(dir);
  return dir;
}

function commitFile(dir: string, name: string, content: string, message: string, date: string) {
  fs.mkdirSync(path.dirname(path.join(dir, name)), { recursive: true });
  fs.writeFileSync(path.join(dir, name), content);
  git(["add", "."], dir);
  git(["commit", `--date=${date}`, "-m", message], dir);
}

async function headHash(dir: string): Promise<string> {
  return (await simpleGit({ baseDir: dir, binary: "git" }).revparse(["HEAD"])).trim();
}

function source(record?: GitCommandRecorder, gitPath: () => string = () => "git") {
  return createBlameSource({
    createGit: (root) =>
      simpleGit({ baseDir: root, binary: "git", maxConcurrentProcesses: 6, trimmed: false }),
    gitPath,
    record
  });
}

afterEach(() => {
  for (const key of ["decode", "encode", "textDocuments"]) Reflect.deleteProperty(workspace, key);
  while (dirs.length) fs.rmSync(dirs.pop() as string, { recursive: true, force: true });
});

describe("Blame file encodings", () => {
  function shiftJisFile() {
    const dir = repo();
    const filePath = "日本.txt";
    const fsPath = path.join(dir, filePath);
    // あ, a line starting with a tab, and い, in Shift-JIS.
    const bytes = Buffer.from("82a00a096f6c640a82a20a", "hex");
    fs.writeFileSync(fsPath, bytes);
    git(["add", filePath], dir);
    git(["commit", "-m", "résumé"], dir);
    const decode = vi.fn(async (input: Uint8Array) => new TextDecoder("shift_jis").decode(input));
    Object.assign(workspace, { decode });
    return { dir, filePath, fsPath, bytes, decode };
  }

  it("attributes only the edited line of an unsaved Shift-JIS buffer to the editor", async () => {
    const { dir, filePath, fsPath } = shiftJisFile();
    const contents = "あ\nnew\nい\n";
    const encode = vi.fn(async () => Uint8Array.from(Buffer.from("82a00a6e65770a82a20a", "hex")));
    Object.assign(workspace, {
      textDocuments: [{ uri: { scheme: "file", fsPath }, isDirty: true, encoding: "shiftjis" }],
      encode
    });
    const result = await source().load(dir, filePath, null, { contents });
    expect(result.error).toBeNull();
    const head = headOid(dir);
    expect(result.hunks.map((h) => h.commitHash)).toEqual([head, "0".repeat(40), head]);
    expect(result.hunks.flatMap((h) => h.lines.map((l) => l.content))).toEqual(["あ", "new", "い"]);
    expect(encode).toHaveBeenCalledWith(contents, { encoding: "shiftjis" });
  });

  it.each(["auto", "git-cli"] as const)(
    "decodes the whole file separately from UTF-8 metadata on %s",
    async (backend) => {
      const { dir, filePath, fsPath, bytes, decode } = shiftJisFile();
      const reader = createBlameSource({
        createGit: (root) => simpleGit(root),
        gitPath: () => "git",
        backend: () => backend,
        isVerified: () => true
      });
      const head = headOid(dir);
      for (const rev of [head, null]) {
        const result = await reader.load(dir, filePath, rev);
        expect(result.error).toBeNull();
        expect(result.commits[head]?.summary).toBe("résumé");
        expect(result.hunks[0]?.filename).toBe(filePath);
        expect(result.hunks[0]?.lines.map((l) => l.content)).toEqual(["あ", "\told", "い"]);
      }
      expect(decode).toHaveBeenCalledTimes(2);
      expect(decode).toHaveBeenCalledWith(
        bytes.subarray(0, -1),
        expect.objectContaining({ uri: expect.objectContaining({ fsPath }) })
      );
    }
  );

  it("leaves a UTF-8 file alone when only an author name is not UTF-8", async () => {
    const dir = repo();
    fs.writeFileSync(path.join(dir, "f.txt"), "é\n");
    git(["add", "f.txt"], dir);
    git(["commit", "-m", "add"], dir);
    // A commit object with a Latin-1 byte in the author name and no encoding header.
    const raw = cp.execFileSync("git", ["cat-file", "commit", "HEAD"], { cwd: dir });
    const at = raw.indexOf("\nauthor ") + "\nauthor ".length;
    const broken = Buffer.concat([raw.subarray(0, at), Buffer.from([0xe9]), raw.subarray(at)]);
    const oid = cp
      .execFileSync("git", ["hash-object", "-t", "commit", "-w", "--stdin"], {
        cwd: dir,
        input: broken
      })
      .toString()
      .trim();
    git(["update-ref", "HEAD", oid], dir);
    const decode = vi.fn(async () => "wrong");
    Object.assign(workspace, { decode });
    const result = await source().load(dir, "f.txt", null);
    expect(result.hunks[0]?.lines.map((l) => l.content)).toEqual(["é"]);
    expect(decode).not.toHaveBeenCalled();
  });

  it("calls a file with a NUL byte binary without asking the decoder", async () => {
    const dir = repo();
    fs.writeFileSync(path.join(dir, "b.bin"), Buffer.from([0x82, 0xa0, 0, 0x0a]));
    git(["add", "b.bin"], dir);
    git(["commit", "-m", "bin"], dir);
    const decode = vi.fn(async () => "text");
    Object.assign(workspace, { decode });
    for (const rev of [headOid(dir), null]) {
      expect((await source().load(dir, "b.bin", rev)).state).toBe("binary");
    }
    expect(decode).not.toHaveBeenCalled();
  });

  it("keeps the original lines if decoding fails or changes the line count", async () => {
    const { dir, filePath, decode } = shiftJisFile();
    Reflect.deleteProperty(workspace, "decode");
    const fallback = await source().load(dir, filePath, null);
    expect(fallback.totalLines).toBe(3);
    decode
      .mockResolvedValueOnce("one")
      .mockRejectedValueOnce(new Error("unsupported"))
      .mockResolvedValueOnce("x\ny\n\uFFFD");
    Object.assign(workspace, { decode });
    for (let i = 0; i < 3; i++) {
      expect((await source().load(dir, filePath, null)).hunks).toEqual(fallback.hunks);
    }
    expect(decode).toHaveBeenCalledTimes(3);
  });
});

describe("createBlameSource (real Git)", () => {
  it("blames a two-commit file into scored hunks, oldest coldest", async () => {
    const dir = repo();
    commitFile(dir, "src/file.ts", "one\ntwo\n", "first lines", "2020-01-01T00:00:00Z");
    commitFile(dir, "src/file.ts", "one\ntwo\nthree\n", "third line", "2024-01-01T00:00:00Z");
    const labels: string[] = [];
    let gitPathCalls = 0;
    const result = await source(
      (entry) => labels.push(entry.label),
      () => {
        gitPathCalls++;
        return "git";
      }
    ).load(dir, "src/file.ts", null);
    expect(result.error).toBeNull();
    expect(result.state).toBe("lines");
    expect(result.totalLines).toBe(3);
    expect(result.hunks.map((h) => h.lines.map((l) => l.content))).toEqual([
      ["one", "two"],
      ["three"]
    ]);
    // Age mode: the 2020 hunk is coldest, the 2024 hunk hottest.
    expect(result.hunks.map((h) => h.heat.level)).toEqual([0, 9]);
    expect(result.hunks.every((h) => !h.heat.uncommitted)).toBe(true);
    const first = result.commits[result.hunks[0].commitHash];
    expect(first.summary).toBe("first lines");
    expect(first.authorTime).toBeGreaterThan(0);
    // The resolved binary was read live and the blame run recorded.
    expect(gitPathCalls).toBeGreaterThan(0);
    expect(labels).toContain("blame.read");
  });

  it("marks working-tree lines uncommitted without skewing committed heat", async () => {
    const dir = repo();
    commitFile(dir, "a.txt", "kept\n", "kept line", "2021-01-01T00:00:00Z");
    fs.writeFileSync(path.join(dir, "a.txt"), "kept\nfresh\n");
    const result = await source().load(dir, "a.txt", null);
    expect(result.error).toBeNull();
    expect(result.state).toBe("lines");
    const fresh = result.hunks.find((h) => h.lines.some((l) => l.content === "fresh"));
    expect(fresh?.heat.uncommitted).toBe(true);
    expect(fresh?.heat.level).toBeNull();
    const kept = result.hunks.find((h) => h.lines.some((l) => l.content === "kept"));
    expect(kept?.heat.uncommitted).toBe(false);
    // The only committed timestamp scores the neutral middle level.
    expect(kept?.heat.level).toBe(5);
  });

  it("blames at a revision and reports the resolved commit", async () => {
    const dir = repo();
    commitFile(dir, "a.txt", "one\n", "first", "2020-01-01T00:00:00Z");
    commitFile(dir, "a.txt", "one\ntwo\n", "second", "2024-01-01T00:00:00Z");
    const result = await source().load(dir, "a.txt", "HEAD~1");
    expect(result.error).toBeNull();
    expect(result.totalLines).toBe(1);
    expect(result.resolvedRev).toMatch(/^[0-9a-f]{40}$/);
  });

  it("keeps empty, binary and untracked files distinct from an error", async () => {
    const dir = repo();
    commitFile(dir, "empty.txt", "", "empty file", "2022-01-01T00:00:00Z");
    fs.writeFileSync(path.join(dir, "blob.bin"), Buffer.from([0x00, 0x01, 0x02]));
    git(["add", "."], dir);
    git(["commit", "-m", "binary file"], dir);
    fs.writeFileSync(path.join(dir, "new.txt"), "not tracked\n");

    const empty = await source().load(dir, "empty.txt", null);
    expect(empty.state).toBe("empty");
    expect(empty.error).toBeNull();
    const binary = await source().load(dir, "blob.bin", null);
    expect(binary.state).toBe("binary");
    expect(binary.error).toBeNull();
    const untracked = await source().load(dir, "new.txt", null);
    expect(untracked.state).toBe("untracked");
    expect(untracked.error).toBeNull();
  });

  it("turns a bad revision into an error payload, never an empty blame", async () => {
    const dir = repo();
    commitFile(dir, "a.txt", "one\n", "first", "2020-01-01T00:00:00Z");
    const result = await source().load(dir, "a.txt", "no-such-revision");
    expect(result.state).toBeNull();
    expect(result.error).not.toBeNull();
    expect(result.hunks).toEqual([]);
  });

  it("blames a linked worktree with divergent uncommitted edits without affecting the main worktree", async () => {
    const mainDir = repo();
    commitFile(mainDir, "src/app.ts", "line one\nline two\n", "initial", "2022-01-01T00:00:00Z");
    const linkedDir = fs.mkdtempSync(path.join(os.tmpdir(), "ggl-blame-wt-"));
    fs.rmSync(linkedDir, { recursive: true, force: true });
    dirs.push(linkedDir);
    git(["worktree", "add", "-q", linkedDir], mainDir);

    fs.writeFileSync(path.join(linkedDir, "src/app.ts"), "line one\nworktree edit\n");

    const linkedResult = await source().load(linkedDir, "src/app.ts", null);
    expect(linkedResult.error).toBeNull();
    expect(linkedResult.state).toBe("lines");
    const edited = linkedResult.hunks.find((h) =>
      h.lines.some((l) => l.content === "worktree edit")
    );
    expect(edited?.heat.uncommitted).toBe(true);
    expect(linkedResult.commits[edited?.commitHash ?? ""]?.uncommitted).toBe(true);

    // The main worktree still sees only its committed lines.
    const mainResult = await source().load(mainDir, "src/app.ts", null);
    expect(mainResult.error).toBeNull();
    expect(mainResult.state).toBe("lines");
    expect(mainResult.hunks.every((h) => !h.heat.uncommitted)).toBe(true);
    expect(mainResult.hunks.flatMap((h) => h.lines.map((l) => l.content))).toEqual([
      "line one",
      "line two"
    ]);
  });

  it("blames a bare repository at an explicit commit and returns bareWorkingTree for working tree", async () => {
    const seed = repo();
    commitFile(seed, "file.txt", "alpha\nbeta\n", "seed", "2022-01-01T00:00:00Z");
    const head = headOid(seed);
    const bareDir = fs.mkdtempSync(path.join(os.tmpdir(), "ggl-blame-bare-"));
    fs.rmSync(bareDir, { recursive: true, force: true });
    dirs.push(bareDir);
    git(["clone", "-q", "--bare", seed, bareDir], os.tmpdir());

    const atCommit = await source().load(bareDir, "file.txt", head);
    expect(atCommit.error).toBeNull();
    expect(atCommit.state).toBe("lines");
    expect(atCommit.resolvedRev).toBe(head);
    expect(atCommit.totalLines).toBe(2);

    const workingTree = await source().load(bareDir, "file.txt", null);
    expect(workingTree.error).toBeNull();
    expect(workingTree.state).toBe("bareWorkingTree");
    expect(workingTree.hunks).toEqual([]);
  });

  it("blames unsaved dirty editor contents via --contents - with matching line numbers", async () => {
    const dir = repo();
    commitFile(dir, "doc.txt", "first\nsecond\nthird\n", "base", "2023-01-01T00:00:00Z");
    const head = headOid(dir);

    const result = await source().load(dir, "doc.txt", null, {
      contents: "first\nunsaved middle\nthird\nextra unsaved\n"
    });
    expect(result.error).toBeNull();
    expect(result.state).toBe("lines");
    expect(result.resolvedRev).toBe(head);
    expect(result.totalLines).toBe(4);
    const byLine = new Map(
      result.hunks.flatMap((h) =>
        h.lines.map((l) => [l.finalLine, { content: l.content, uncommitted: h.heat.uncommitted }])
      )
    );
    expect(byLine.get(1)).toEqual({ content: "first", uncommitted: false });
    expect(byLine.get(2)).toEqual({ content: "unsaved middle", uncommitted: true });
    expect(byLine.get(3)).toEqual({ content: "third", uncommitted: false });
    expect(byLine.get(4)).toEqual({ content: "extra unsaved", uncommitted: true });
  });

  it("returns unborn for a repository with no commits yet", async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "ggl-blame-unborn-"));
    dirs.push(dir);
    git(["init"], dir);
    fs.writeFileSync(path.join(dir, "draft.txt"), "unborn line\n");
    const result = await source().load(dir, "draft.txt", null);
    expect(result.error).toBeNull();
    expect(result.state).toBe("unborn");
    expect(result.hunks).toEqual([]);
  });

  it("rewinds across a file rename using previous.hash and previous.path", async () => {
    const dir = repo();
    commitFile(
      dir,
      "orig.txt",
      "alpha\nbeta\ngamma\ndelta\nepsilon\n",
      "initial orig",
      "2020-01-01T00:00:00Z"
    );
    git(["mv", "orig.txt", "renamed.txt"], dir);
    fs.writeFileSync(path.join(dir, "renamed.txt"), "alpha\nbeta\ngamma\ndelta\nepsilon\nzeta\n");
    git(["add", "."], dir);
    git(["commit", "--date=2024-01-01T00:00:00Z", "-m", "rename and add zeta"], dir);

    const blame = source();
    const nav = createBlameNavigator();
    nav.open({ repo: dir, filePath: "renamed.txt", targetLine: 6 });

    const current = await blame.load(dir, "renamed.txt", null);
    expect(current.error).toBeNull();
    expect(current.hasIgnoreRevsFile).toBe(false);
    expect(current.ignoreRevsFileUsed).toBeNull();

    const zetaHunk = current.hunks.find((h) => h.lines.some((l) => l.content === "zeta"));
    expect(zetaHunk?.previous).not.toBeNull();
    expect(zetaHunk?.previous?.path).toBe("orig.txt");

    const prev = zetaHunk?.previous as { hash: string; path: string };
    expect(
      nav.rewind({ rev: prev.hash, filePath: prev.path, targetLine: zetaHunk?.origStartLine })
    ).toBe(true);

    const snap = nav.snapshot();
    expect(snap.filePath).toBe("orig.txt");
    expect(snap.rev).toBe(prev.hash);
    expect(snap.navigation).toEqual({
      backCount: 1,
      forwardCount: 0,
      canLatest: true,
      initialFilePath: "renamed.txt"
    });

    const rewound = await blame.load(dir, snap.filePath, snap.rev, snap.loadOptions);
    expect(rewound.error).toBeNull();
    expect(rewound.state).toBe("lines");
    expect(rewound.totalLines).toBe(5);
    expect(rewound.resolvedRev).toBe(prev.hash);
    expect(rewound.hunks.flatMap((h) => h.lines.map((l) => l.content))).toEqual([
      "alpha",
      "beta",
      "gamma",
      "delta",
      "epsilon"
    ]);
  });

  it("auto-detects .git-blame-ignore-revs by default and lets the user toggle it off", async () => {
    const dir = repo();
    commitFile(dir, "a.txt", "line one\n", "original author", "2020-01-01T00:00:00Z");
    const firstHash = await headHash(dir);
    commitFile(dir, "a.txt", "line one!\n", "formatting pass", "2024-01-01T00:00:00Z");
    const formatHash = await headHash(dir);
    commitFile(
      dir,
      ROOT_IGNORE_REVS_FILE,
      `${formatHash}\n`,
      "add ignore revs",
      "2024-01-02T00:00:00Z"
    );

    const blame = source();
    const withDefault = await blame.load(dir, "a.txt", null);
    expect(withDefault.error).toBeNull();
    expect(withDefault.hasIgnoreRevsFile).toBe(true);
    expect(withDefault.ignoreRevsFileUsed).toBe(ROOT_IGNORE_REVS_FILE);
    expect(withDefault.hunks[0]?.commitHash).toBe(firstHash);

    const toggledOff = await blame.load(dir, "a.txt", null, { useIgnoreRevsFile: false });
    expect(toggledOff.error).toBeNull();
    expect(toggledOff.hasIgnoreRevsFile).toBe(true);
    expect(toggledOff.ignoreRevsFileUsed).toBeNull();
    expect(toggledOff.hunks[0]?.commitHash).toBe(formatHash);
  });

  it("honors the -w ignore-whitespace toggle and per-session --ignore-rev", async () => {
    const dir = repo();
    commitFile(dir, "ws.txt", "  const value = 1;\n", "initial value", "2020-01-01T00:00:00Z");
    const firstHash = await headHash(dir);
    commitFile(dir, "ws.txt", "    const value = 1;\n", "reindent value", "2024-01-01T00:00:00Z");
    const secondHash = await headHash(dir);

    const blame = source();
    const plain = await blame.load(dir, "ws.txt", null);
    expect(plain.error).toBeNull();
    expect(plain.hunks[0]?.commitHash).toBe(secondHash);

    const ignoreWs = await blame.load(dir, "ws.txt", null, { ignoreWhitespace: true });
    expect(ignoreWs.error).toBeNull();
    expect(ignoreWs.hunks[0]?.commitHash).toBe(firstHash);

    const sessionIgnored = await blame.load(dir, "ws.txt", null, { ignoreRevs: [secondHash] });
    expect(sessionIgnored.error).toBeNull();
    expect(sessionIgnored.hunks[0]?.commitHash).toBe(firstHash);
  });

  it("passes -M and -C move/copy detection flags cleanly", async () => {
    const dir = repo();
    commitFile(
      dir,
      "moved.txt",
      "line one\nline two\nline three\nline four\n",
      "first",
      "2020-01-01T00:00:00Z"
    );
    commitFile(
      dir,
      "moved.txt",
      "line three\nline four\nline one\nline two\n",
      "reorder",
      "2024-01-01T00:00:00Z"
    );

    const result = await source().load(dir, "moved.txt", null, {
      detectMoves: true,
      detectCopies: true
    });
    expect(result.error).toBeNull();
    expect(result.state).toBe("lines");
    expect(result.totalLines).toBe(4);
  });
});

describe("createBlameNavigator", () => {
  const REV_A = "a".repeat(40);
  const REV_B = "b".repeat(40);
  const REV_C = "c".repeat(40);

  it("maintains Back, Forward, and Latest navigation stack across rewinds", () => {
    const nav = createBlameNavigator();
    nav.open({ repo: "/repos/one", filePath: "src/new.ts", targetLine: 10 });

    expect(nav.navigate("back")).toBe(false);
    expect(nav.navigate("forward")).toBe(false);
    expect(nav.navigate("latest")).toBe(false);

    expect(nav.rewind({ rev: REV_A, filePath: "src/new.ts", targetLine: 4 })).toBe(true);
    expect(nav.rewind({ rev: REV_B, filePath: "src/old.ts", targetLine: 2 })).toBe(true);
    expect(nav.snapshot()).toMatchObject({
      rev: REV_B,
      filePath: "src/old.ts",
      targetLine: 2,
      navigation: {
        backCount: 2,
        forwardCount: 0,
        canLatest: true,
        initialFilePath: "src/new.ts"
      }
    });

    expect(nav.navigate("back")).toBe(true);
    expect(nav.snapshot()).toMatchObject({
      rev: REV_A,
      filePath: "src/new.ts",
      targetLine: 4,
      navigation: { backCount: 1, forwardCount: 1, canLatest: true }
    });

    expect(nav.navigate("forward")).toBe(true);
    expect(nav.snapshot()).toMatchObject({
      rev: REV_B,
      filePath: "src/old.ts",
      targetLine: 2,
      navigation: { backCount: 2, forwardCount: 0, canLatest: true }
    });

    // Rewinding after going back clears the forward stack.
    expect(nav.navigate("back")).toBe(true);
    expect(nav.rewind({ rev: REV_C, filePath: "src/alt.ts", targetLine: 7 })).toBe(true);
    expect(nav.snapshot().navigation).toEqual({
      backCount: 2,
      forwardCount: 0,
      canLatest: true,
      initialFilePath: "src/new.ts"
    });

    // Latest jumps straight back to the starting working tree & path.
    expect(nav.navigate("latest")).toBe(true);
    expect(nav.snapshot()).toMatchObject({
      rev: null,
      filePath: "src/new.ts",
      targetLine: 10,
      navigation: {
        backCount: 0,
        forwardCount: 0,
        canLatest: false,
        initialFilePath: "src/new.ts"
      }
    });
  });

  it("tracks option toggles and session ignoreRevs and rejects invalid hashes", () => {
    const nav = createBlameNavigator();
    expect(nav.setOptions({ ignoreWhitespace: true })).toBe(false);
    expect(nav.ignoreCommit(REV_A)).toBe(false);

    nav.open({ repo: "/repos/one", filePath: "src/a.ts", targetLine: 3 });
    expect(nav.setOptions({ ignoreWhitespace: true, detectMoves: true }, 18)).toBe(true);
    expect(nav.snapshot()).toMatchObject({
      targetLine: 18,
      options: {
        ignoreWhitespace: true,
        detectMoves: true,
        detectCopies: false,
        useIgnoreRevsFile: true
      }
    });

    // Rejects option-like strings, empty, whitespace/control chars, and all-zero OIDs.
    expect(nav.ignoreCommit("")).toBe(false);
    expect(nav.ignoreCommit("--exec=evil")).toBe(false);
    expect(nav.ignoreCommit("0".repeat(40))).toBe(false);
    expect(nav.ignoreCommit("abc def")).toBe(false);

    expect(nav.ignoreCommit(REV_A, 22)).toBe(true);
    expect(nav.ignoreCommit(REV_A)).toBe(false); // duplicate
    expect(nav.ignoreCommit(REV_B)).toBe(true);
    expect(nav.snapshot().ignoreRevs).toEqual([REV_A, REV_B]);
    expect(nav.snapshot().targetLine).toBe(22);

    expect(nav.clearIgnoredCommit("missing")).toBe(false);
    expect(nav.clearIgnoredCommit(REV_A, 25)).toBe(true);
    expect(nav.snapshot().ignoreRevs).toEqual([REV_B]);
    expect(nav.snapshot().targetLine).toBe(25);

    expect(nav.clearIgnoredCommit(null, 30)).toBe(true);
    expect(nav.snapshot().ignoreRevs).toEqual([]);
    expect(nav.clearIgnoredCommit(null)).toBe(false);
  });
});

describe("loadCommitPopover (real Git, F4-06)", () => {
  it("reads the full message, parents and identities behind one commit", async () => {
    const dir = repo();
    commitFile(
      dir,
      "src/file.ts",
      "one\n",
      "first subject\n\nFirst body line.",
      "2020-01-01T00:00:00Z"
    );
    const first = headOid(dir);
    commitFile(dir, "src/file.ts", "one\ntwo\n", "second subject", "2024-01-01T00:00:00Z");
    const second = headOid(dir);

    const result = await source().loadCommitPopover?.(dir, second);
    expect(result?.error).toBeNull();
    expect(result?.details?.hash).toBe(second);
    expect(result?.details?.parents).toEqual([first]);
    expect(result?.details?.subject).toBe("second subject");
    expect(result?.details?.message).toBe("second subject");
    expect(result?.details?.author).not.toBe("");
    expect(result?.details?.authorTime).toBeGreaterThan(0);

    const root = await source().loadCommitPopover?.(dir, first);
    expect(root?.details?.subject).toBe("first subject");
    expect(root?.details?.message).toBe("first subject\n\nFirst body line.");
    // The repository's true root (makeRepo's own initial commit) has no parents.
    const rootOid = cp
      .execFileSync("git", ["rev-list", "--max-parents=0", "HEAD"], {
        cwd: dir,
        encoding: "utf8"
      })
      .trim();
    expect((await source().loadCommitPopover?.(dir, rootOid))?.details?.parents).toEqual([]);
  });

  it("refuses the zero OID and a non-hash, and reports an unknown commit as an error", async () => {
    const dir = repo();
    commitFile(dir, "a.txt", "x\n", "init", "2020-01-01T00:00:00Z");
    const src = source();
    expect((await src.loadCommitPopover?.(dir, "0".repeat(40)))?.details).toBeNull();
    expect((await src.loadCommitPopover?.(dir, "--upload-pack=x"))?.details).toBeNull();
    const missing = await src.loadCommitPopover?.(dir, "f".repeat(40));
    expect(missing?.details).toBeNull();
    expect(missing?.error).not.toBeNull();
  });
});
