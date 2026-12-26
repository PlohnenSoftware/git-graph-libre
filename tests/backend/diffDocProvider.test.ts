// SPDX-License-Identifier: AGPL-3.0-or-later AND MIT

import * as cp from "node:child_process";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { git, gitPath, makeRepo, removeDir } from "@tests/backend/helpers";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { DiffDocProviderDeps } from "@/diffDocProvider";

type FakeUri = { scheme: string; path: string; query: string; toString: () => string };

const mockState = vi.hoisted(() => ({ disposedEmitters: 0 }));

vi.mock("vscode", () => {
  // Mirrors VS Code's Uri: components are kept decoded, `toString()`
  // percent-encodes them, and `parse()` percent-decodes one level and
  // treats `#` as the fragment start and `?` as the query start.
  function decodePart(value: string): string {
    try {
      return decodeURIComponent(value);
    } catch {
      return value;
    }
  }

  function toStringOf(uri: Omit<FakeUri, "toString">): string {
    const encodedPath = uri.path.split("/").map(encodeURIComponent).join("/");
    const encodedQuery = uri.query.replaceAll("%", "%25").replaceAll("#", "%23");
    return `${uri.scheme}:${encodedPath}${uri.query === "" ? "" : `?${encodedQuery}`}`;
  }

  function fakeUri(scheme: string, pathPart: string, query: string): FakeUri {
    const uri: FakeUri = {
      scheme,
      path: pathPart,
      query,
      toString: () => toStringOf(uri)
    };
    return uri;
  }

  function parse(value: string): FakeUri {
    const colon = value.indexOf(":");
    const scheme = value.slice(0, colon);
    let rest = value.slice(colon + 1);
    const fragment = rest.indexOf("#");
    if (fragment !== -1) rest = rest.slice(0, fragment);
    const separator = rest.indexOf("?");
    const rawPath = separator === -1 ? rest : rest.slice(0, separator);
    const rawQuery = separator === -1 ? "" : rest.slice(separator + 1);
    return fakeUri(scheme, rawPath.split("/").map(decodePart).join("/"), decodePart(rawQuery));
  }

  function from(components: { scheme: string; path?: string; query?: string }): FakeUri {
    return fakeUri(components.scheme, components.path ?? "", components.query ?? "");
  }

  class FakeFileSystemError extends Error {
    public readonly code: string;
    constructor(code: string, uri?: unknown) {
      super(`${code}: ${String(uri)}`);
      this.code = code;
    }
    public static FileNotFound(uri?: unknown) {
      return new FakeFileSystemError("FileNotFound", uri);
    }
    public static FileNotADirectory(uri?: unknown) {
      return new FakeFileSystemError("FileNotADirectory", uri);
    }
    public static NoPermissions(uri?: unknown) {
      return new FakeFileSystemError("NoPermissions", uri);
    }
  }

  return {
    Uri: { parse, from },
    EventEmitter: class {
      public event = () => ({ dispose: () => undefined });
      public fire = vi.fn();
      public dispose = () => {
        mockState.disposedEmitters += 1;
      };
    },
    Disposable: class {
      private readonly onDispose?: () => void;
      constructor(onDispose?: () => void) {
        this.onDispose = onDispose;
      }
      public dispose() {
        this.onDispose?.();
      }
    },
    FileType: { Unknown: 0, File: 1, Directory: 2, SymbolicLink: 64 },
    FileSystemError: FakeFileSystemError,
    workspace: {
      onDidCloseTextDocument: () => ({ dispose: () => undefined })
    }
  };
});

function commitFile(dir: string, name: string, contents: Buffer | string) {
  const target = path.join(dir, name);
  fs.mkdirSync(path.dirname(target), { recursive: true });
  fs.writeFileSync(target, contents);
  git(["add", "."], dir);
  git(["commit", "-m", `add ${name}`], dir);
}

function decodeText(bytes: Uint8Array): string {
  return new TextDecoder().decode(bytes);
}

function thrownCode(run: () => unknown): string {
  try {
    run();
  } catch (error) {
    return (error as { code: string }).code;
  }
  throw new Error("Expected the call to throw");
}

describe("diff document uris", () => {
  afterEach(() => {
    mockState.disposedEmitters = 0;
    vi.resetModules();
  });

  it("round-trips repo, path and commit", async () => {
    const { encodeDiffDocUri, decodeDiffDocUri } = await import("@/diffDocProvider");

    const uri = encodeDiffDocUri("/repos/my repo", "src/webview/main.ts", "a20cd94");

    expect(decodeDiffDocUri(uri)).toEqual({
      filePath: "src/webview/main.ts",
      commit: "a20cd94",
      repo: "/repos/my repo"
    });
  });

  it("encodes under the extension scheme and escapes query values", async () => {
    const { encodeDiffDocUri } = await import("@/diffDocProvider");

    const uri = encodeDiffDocUri("/repos/a b", "f.ts", "HEAD~1");

    expect(uri.toString().startsWith("git-graph-libre:/f.ts?")).toBe(true);
    // The query values are escaped once for the query itself, and that
    // escaping is escaped again in the address as text.
    expect(uri.toString()).toContain("commit=HEAD~1");
    expect(uri.toString()).toContain("repo=%252Frepos%252Fa%2520b");
    expect(uri.query).toContain("repo=%2Frepos%2Fa%20b");
  });

  it.each([
    ["a # in the path", "/repos/r", "src/C#/a.cs"],
    ["a ? in the path", "/repos/r", "what?.md"],
    ["a % in the path", "/repos/r", "100%25.txt"],
    ["an & in the repository folder", "/repos/R&D", "f.ts"]
  ])("round-trips %s through the address as text", async (_name, repo, filePath) => {
    const { encodeDiffDocUri, decodeDiffDocUri } = await import("@/diffDocProvider");
    const { Uri } = await import("vscode");

    const uri = encodeDiffDocUri(repo, filePath, "abc123");
    // VS Code hands the provider an address it took apart again, so the
    // round trip goes through the text form, not only the object built here.
    const reparsed = Uri.parse(uri.toString());

    expect(decodeDiffDocUri(reparsed as never)).toEqual({ filePath, commit: "abc123", repo });
    expect(decodeDiffDocUri(uri)).toEqual({ filePath, commit: "abc123", repo });
    expect(uri.path.startsWith("/")).toBe(true);

    // Beside the file on disk, the address shows that file's path.
    const diskUri = Uri.from({ scheme: "file", path: `${repo}/${filePath}` });
    const beside = encodeDiffDocUri(repo, filePath, "abc123", diskUri);
    expect(beside.path).toBe(diskUri.path);
    const besideReparsed = Uri.parse(beside.toString());
    expect(decodeDiffDocUri(besideReparsed as never)).toEqual({ filePath, commit: "abc123", repo });
  });
});

describe("diff file system provider through the CLI", () => {
  afterEach(() => {
    mockState.disposedEmitters = 0;
    vi.resetModules();
  });

  it("serves a committed file's bytes and its real size", async () => {
    const dir = makeRepo();
    try {
      const { DiffDocProvider, encodeDiffDocUri } = await import("@/diffDocProvider");
      const { FileType } = await import("vscode");
      const provider = new DiffDocProvider();
      const uri = encodeDiffDocUri(dir, "f", "HEAD") as never;

      const stat = await provider.stat(uri);
      const bytes = await provider.readFile(uri);

      expect(stat.type).toBe(FileType.File);
      expect(stat.size).toBe(1);
      expect(decodeText(bytes)).toBe("x");
    } finally {
      removeDir(dir);
    }
  });

  it("reads Git once for stat and readFile, then again for the next readFile", async () => {
    const dir = makeRepo();
    const { setOperationLog } = await import("@/backend/utils/operationLog");
    const lines: string[] = [];
    const log = setOperationLog((line) => lines.push(line));
    try {
      const { DiffDocProvider, encodeDiffDocUri } = await import("@/diffDocProvider");
      const provider = new DiffDocProvider();
      const uri = encodeDiffDocUri(dir, "f", "HEAD") as never;
      const shows = () => lines.filter((line) => line.includes("operation=diffDoc.show")).length;

      await provider.stat(uri);
      await provider.readFile(uri);
      // However many log lines one `git show` writes, stat and readFile
      // together wrote exactly one show's worth.
      const oneShow = shows();
      expect(oneShow).toBeGreaterThan(0);

      // The bytes are dropped once readFile has handed them over, so a
      // later open reads Git again instead of serving kept bytes.
      await provider.readFile(uri);
      expect(shows()).toBe(oneShow * 2);
    } finally {
      log.dispose();
      removeDir(dir);
    }
  });

  it("keeps one modification time across reads", async () => {
    const dir = makeRepo();
    try {
      const { DiffDocProvider, encodeDiffDocUri } = await import("@/diffDocProvider");
      const provider = new DiffDocProvider();
      const uri = encodeDiffDocUri(dir, "f", "HEAD") as never;

      const first = await provider.stat(uri);
      await provider.readFile(uri);
      const second = await provider.stat(uri);

      expect(second.mtime).toBe(first.mtime);
      expect(second.ctime).toBe(first.ctime);
    } finally {
      removeDir(dir);
    }
  });

  it("answers an unreadable version as an empty file, not as missing", async () => {
    const dir = makeRepo();
    try {
      const { DiffDocProvider, encodeDiffDocUri } = await import("@/diffDocProvider");
      const { FileType } = await import("vscode");
      const provider = new DiffDocProvider();
      const uri = encodeDiffDocUri(dir, "gone.ts", "HEAD") as never;

      const stat = await provider.stat(uri);
      const bytes = await provider.readFile(uri);

      expect(stat.type).toBe(FileType.File);
      expect(stat.size).toBe(0);
      expect(bytes.byteLength).toBe(0);
    } finally {
      removeDir(dir);
    }
  });

  it("serves the exact bytes of a file that is not UTF-8", async () => {
    const dir = makeRepo();
    try {
      // Two Shift-JIS characters and a newline: no byte here survives a
      // UTF-8 decoding, which is what the text provider used to hand back.
      const shiftJis = Buffer.from([0x82, 0xa0, 0x82, 0xa2, 0x0a]);
      commitFile(dir, "sjis.txt", shiftJis);
      const { DiffDocProvider, encodeDiffDocUri } = await import("@/diffDocProvider");
      const provider = new DiffDocProvider();

      const stat = await provider.stat(encodeDiffDocUri(dir, "sjis.txt", "HEAD") as never);
      const bytes = await provider.readFile(encodeDiffDocUri(dir, "sjis.txt", "HEAD") as never);

      expect(stat.size).toBe(shiftJis.byteLength);
      expect(Buffer.from(bytes)).toEqual(shiftJis);
    } finally {
      removeDir(dir);
    }
  });

  it("reads each address in its own repository", async () => {
    const repoA = makeRepo();
    const repoB = makeRepo();
    try {
      commitFile(repoB, "f", "y");
      const { DiffDocProvider, encodeDiffDocUri } = await import("@/diffDocProvider");
      const provider = new DiffDocProvider();

      const fromA = await provider.readFile(encodeDiffDocUri(repoA, "f", "HEAD") as never);
      const fromB = await provider.readFile(encodeDiffDocUri(repoB, "f", "HEAD") as never);

      expect(decodeText(fromA)).toBe("x");
      expect(decodeText(fromB)).toBe("y");
    } finally {
      removeDir(repoA);
      removeDir(repoB);
    }
  });

  // WT3's acceptance, and WT1's bug by its new route: a diff of another
  // worktree reads its committed side through this provider on the
  // `git-cli` backend, and WT3's own status read runs in that folder too.
  // Afterwards, staging through the graph's shared client must still stage
  // in the open worktree, never in the other one.
  it("keeps staging in the open worktree after reads in a linked one", async () => {
    const repo = makeRepo();
    const linked = gitPath(fs.mkdtempSync(path.join(os.tmpdir(), "ngg-wt3-linked-")));
    const gitOut = (args: string[], cwd: string) =>
      cp.execFileSync("git", args, { cwd }).toString();
    try {
      git(["worktree", "add", "--detach", linked, "HEAD"], repo);
      fs.writeFileSync(path.join(linked, "f"), "changed in the linked worktree");

      const { gitClientFactory } = await import("@/backend/gitClient");
      const { uncommittedDetails } = await import("@/backend/queries/uncommittedDetails");
      const { stageFiles } = await import("@/backend/actions/stage");
      const shared = gitClientFactory(repo, "git");

      // WT3's panel read in the linked folder, then the diff's left side.
      const other = await uncommittedDetails(shared.getInstance(), {
        repo,
        worktree: linked,
        binary: "git"
      });
      expect(other.changes?.unstaged.map((file) => file.path)).toEqual(["f"]);
      const { DiffDocProvider, encodeDiffDocUri } = await import("@/diffDocProvider");
      const provider = new DiffDocProvider({ backend: () => "git-cli" });
      const committed = await provider.readFile(encodeDiffDocUri(linked, "f", "HEAD") as never);
      expect(decodeText(committed)).toBe("x");

      // Staging in the open worktree still stages there.
      fs.writeFileSync(path.join(repo, "only-open.txt"), "staged in the open worktree");
      await stageFiles(shared.getInstance(), { repo, filePaths: ["only-open.txt"] });

      const topLevel = await shared.getInstance().raw(["rev-parse", "--show-toplevel"]);
      expect(topLevel.trim().replaceAll("\\", "/").toLowerCase()).toBe(
        repo.replaceAll("\\", "/").toLowerCase()
      );
      expect(gitOut(["diff", "--cached", "--name-only"], repo)).toContain("only-open.txt");
      expect(gitOut(["diff", "--cached", "--name-only"], linked)).not.toContain("only-open.txt");
      expect(gitOut(["diff", "--cached", "--name-only"], linked).trim()).toBe("");
    } finally {
      removeDir(linked);
      removeDir(repo);
    }
  });
});

describe("diff file system provider surface", () => {
  afterEach(() => {
    mockState.disposedEmitters = 0;
    vi.resetModules();
  });

  it("refuses every write and treats no address as a directory", async () => {
    const { DiffDocProvider, encodeDiffDocUri } = await import("@/diffDocProvider");
    const provider = new DiffDocProvider();
    const uri = encodeDiffDocUri("/repo", "f.ts", "abc123") as never;

    expect(
      thrownCode(() => provider.writeFile(uri, new Uint8Array(), { create: true, overwrite: true }))
    ).toBe("NoPermissions");
    expect(thrownCode(() => provider.createDirectory(uri))).toBe("NoPermissions");
    expect(thrownCode(() => provider.delete(uri, { recursive: false }))).toBe("NoPermissions");
    expect(thrownCode(() => provider.rename(uri, uri, { overwrite: true }))).toBe("NoPermissions");
    expect(thrownCode(() => provider.readDirectory(uri))).toBe("FileNotADirectory");
    expect(provider.watch(uri, { recursive: false, excludes: [] }).dispose).toBeTypeOf("function");
    expect(provider.onDidChangeFile).toBeTypeOf("function");
  });

  it("declares the scheme and disposes its change emitter", async () => {
    const { DiffDocProvider } = await import("@/diffDocProvider");
    const provider = new DiffDocProvider();

    expect(DiffDocProvider.scheme).toBe("git-graph-libre");
    provider.dispose();
    expect(mockState.disposedEmitters).toBe(1);
  });
});

describe("diff file system provider on the engine backend", () => {
  afterEach(() => {
    mockState.disposedEmitters = 0;
    vi.resetModules();
  });

  function fileAddon(result: string | Error) {
    const loadCommitFile = vi.fn(() =>
      result instanceof Error ? Promise.reject(result) : Promise.resolve(result)
    );
    return {
      provider: () => ({ loadCommitFile }),
      loadCommitFile
    };
  }

  // Verified unless a case says otherwise: the engine paths below are only
  // reachable for a repository Git has confirmed.
  async function readBytesWith(repo: string, deps: DiffDocProviderDeps = {}, file = "f") {
    const { DiffDocProvider, encodeDiffDocUri } = await import("@/diffDocProvider");
    const provider = new DiffDocProvider({ isVerified: () => true, ...deps });
    return provider.readFile(encodeDiffDocUri(repo, file, "HEAD") as never);
  }

  it("serves engine text as its UTF-8 bytes without the CLI", async () => {
    const addon = fileAddon(JSON.stringify({ contents: "engine text\n", binary: false }));
    const bytes = await readBytesWith("/repo", {
      backend: () => "auto",
      addonProvider: addon.provider
    });

    expect(Buffer.from(bytes)).toEqual(Buffer.from("engine text\n", "utf8"));
    expect(addon.loadCommitFile).toHaveBeenCalledWith("/repo", "HEAD", "f");
  });

  it("keeps non-ASCII text and a byte order mark byte-exact", async () => {
    const contents = "\uFEFFhéllo\n";
    const addon = fileAddon(JSON.stringify({ contents, binary: false }));
    const bytes = await readBytesWith("/repo", {
      backend: () => "auto",
      addonProvider: addon.provider
    });

    expect(Buffer.from(bytes)).toEqual(Buffer.from(contents, "utf8"));
    expect([...bytes.slice(0, 3)]).toEqual([0xef, 0xbb, 0xbf]);
  });

  it("logs one engine route line when the engine serves the file", async () => {
    const { setOperationLog } = await import("@/backend/utils/operationLog");
    const lines: string[] = [];
    const log = setOperationLog((line) => lines.push(line));
    const addon = fileAddon(JSON.stringify({ contents: "engine text\n", binary: false }));
    try {
      const bytes = await readBytesWith("/repo", {
        backend: () => "auto",
        addonProvider: addon.provider
      });

      expect(decodeText(bytes)).toBe("engine text\n");
      expect(
        lines.filter((line) => line.includes("operation=loadCommitFile backend=engine"))
      ).toHaveLength(1);
    } finally {
      log.dispose();
    }
  });

  it("never loads the addon on the git-cli preference, and logs no engine line", async () => {
    const dir = makeRepo();
    const { setOperationLog } = await import("@/backend/utils/operationLog");
    const lines: string[] = [];
    const log = setOperationLog((line) => lines.push(line));
    const addon = fileAddon(JSON.stringify({ contents: "engine text", binary: false }));
    const load = vi.fn(addon.provider);
    try {
      const bytes = await readBytesWith(dir, { backend: () => "git-cli", addonProvider: load });

      expect(decodeText(bytes)).toBe("x");
      expect(load).not.toHaveBeenCalled();
      expect(lines.some((line) => line.includes("operation=loadCommitFile backend=engine"))).toBe(
        false
      );
    } finally {
      log.dispose();
      removeDir(dir);
    }
  });

  it("reads a repository Git has not confirmed through the CLI, and says why", async () => {
    const dir = makeRepo();
    const { setOperationLog } = await import("@/backend/utils/operationLog");
    const lines: string[] = [];
    const log = setOperationLog((line) => lines.push(line));
    const addon = fileAddon(JSON.stringify({ contents: "engine text", binary: false }));
    const load = vi.fn(addon.provider);
    try {
      const bytes = await readBytesWith(dir, {
        backend: () => "auto",
        addonProvider: load,
        isVerified: () => false
      });

      expect(decodeText(bytes)).toBe("x");
      expect(load).not.toHaveBeenCalled();
      expect(lines).toContainEqual(
        expect.stringContaining("operation=loadCommitFile backend=cli reason=unverified")
      );
      expect(lines).toContainEqual(expect.stringContaining("operation=diffDoc.show"));
    } finally {
      log.dispose();
      removeDir(dir);
    }
  });

  it("falls back to the CLI when no addon is available", async () => {
    const dir = makeRepo();
    try {
      const bytes = await readBytesWith(dir, { backend: () => "auto", addonProvider: () => null });

      expect(decodeText(bytes)).toBe("x");
    } finally {
      removeDir(dir);
    }
  });

  it.each(["a decline", "a genuine failure"])("falls back to the CLI on %s", async (name) => {
    const dir = makeRepo();
    try {
      const addon =
        name === "a decline"
          ? fileAddon(new Error("Unsupported: file not stubbed"))
          : fileAddon(new Error("Git: corrupt object"));
      const bytes = await readBytesWith(dir, {
        backend: () => "auto",
        addonProvider: addon.provider
      });

      expect(decodeText(bytes)).toBe("x");
    } finally {
      removeDir(dir);
    }
  });

  it("serves the exact CLI bytes on the binary marker, images included", async () => {
    const dir = makeRepo();
    try {
      const binary = Buffer.from([0x00, 0x01, 0xff, 0x82, 0xa0]);
      commitFile(dir, "bin.dat", binary);
      const addon = fileAddon(JSON.stringify({ contents: null, binary: true }));
      const bytes = await readBytesWith(
        dir,
        { backend: () => "auto", addonProvider: addon.provider },
        "bin.dat"
      );

      expect(Buffer.from(bytes)).toEqual(binary);
    } finally {
      removeDir(dir);
    }
  });

  it("retries a load that failed instead of keeping its failure", async () => {
    const addon = fileAddon(JSON.stringify({ contents: "engine text\n", binary: false }));
    let loads = 0;
    const { DiffDocProvider, encodeDiffDocUri } = await import("@/diffDocProvider");
    const provider = new DiffDocProvider({
      backend: () => "auto",
      isVerified: () => true,
      addonProvider: () => {
        loads += 1;
        if (loads === 1) throw new Error("addon load failed");
        return addon.provider();
      }
    });
    const uri = encodeDiffDocUri("/repo", "f", "HEAD") as never;

    await expect(provider.readFile(uri)).rejects.toThrow("addon load failed");
    const bytes = await provider.readFile(uri);

    expect(decodeText(bytes)).toBe("engine text\n");
    expect(loads).toBe(2);
  });

  it("does not keep the bytes when only the size was asked for", async () => {
    vi.useFakeTimers();
    try {
      const addon = fileAddon(JSON.stringify({ contents: "engine text\n", binary: false }));
      let loads = 0;
      const { DiffDocProvider, encodeDiffDocUri } = await import("@/diffDocProvider");
      const provider = new DiffDocProvider({
        backend: () => "auto",
        isVerified: () => true,
        addonProvider: () => {
          loads += 1;
          return addon.provider();
        }
      });
      const uri = encodeDiffDocUri("/repo", "f", "HEAD") as never;

      await provider.stat(uri);
      await vi.advanceTimersByTimeAsync(29_000);
      await provider.stat(uri);
      expect(loads).toBe(1);

      await vi.advanceTimersByTimeAsync(2_000);
      await provider.stat(uri);
      expect(loads).toBe(2);
    } finally {
      vi.useRealTimers();
    }
  });

  it("falls back to the CLI on a malformed payload", async () => {
    const dir = makeRepo();
    try {
      const addon = fileAddon("not json");
      const bytes = await readBytesWith(dir, {
        backend: () => "auto",
        addonProvider: addon.provider
      });

      expect(decodeText(bytes)).toBe("x");
    } finally {
      removeDir(dir);
    }
  });
});

describe("diff file system provider read limit", () => {
  afterEach(() => {
    mockState.disposedEmitters = 0;
    vi.resetModules();
  });

  // The multi-file diff editor reads every version at once, so one open can
  // ask for hundreds of files together; the provider must not turn that into
  // hundreds of Git reads together either.
  it("runs at most six reads at the same time", async () => {
    let active = 0;
    let maxActive = 0;
    let started = 0;
    const releases: Array<() => void> = [];
    const loadCommitFile = vi.fn(
      (_repo: string, _commit: string, filePath: string) =>
        new Promise<string>((resolve) => {
          started += 1;
          active += 1;
          maxActive = Math.max(maxActive, active);
          releases.push(() => {
            active -= 1;
            resolve(JSON.stringify({ contents: filePath, binary: false }));
          });
        })
    );
    const flush = async () => {
      await new Promise<void>((resolve) => {
        setTimeout(resolve, 0);
      });
      await new Promise<void>((resolve) => {
        setTimeout(resolve, 0);
      });
    };
    const { DiffDocProvider, encodeDiffDocUri } = await import("@/diffDocProvider");
    const provider = new DiffDocProvider({
      backend: () => "auto",
      isVerified: () => true,
      addonProvider: () => ({ loadCommitFile })
    });

    const reads = Array.from({ length: 10 }, (_, index) =>
      provider.readFile(encodeDiffDocUri("/repo", `f${index}`, "HEAD") as never)
    );
    await flush();

    expect(started).toBe(6);
    expect(maxActive).toBe(6);

    // One finished read lets exactly one queued read start.
    releases.shift()?.();
    await flush();
    expect(started).toBe(7);
    expect(maxActive).toBe(6);

    while (releases.length > 0) {
      for (const release of releases.splice(0)) release();
      await flush();
    }
    const results = await Promise.all(reads);

    expect(results.map(decodeText)).toEqual([
      "f0",
      "f1",
      "f2",
      "f3",
      "f4",
      "f5",
      "f6",
      "f7",
      "f8",
      "f9"
    ]);
    expect(maxActive).toBe(6);
    expect(loadCommitFile).toHaveBeenCalledTimes(10);
  });
});
