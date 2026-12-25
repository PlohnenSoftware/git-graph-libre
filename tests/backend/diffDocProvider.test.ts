// SPDX-License-Identifier: AGPL-3.0-or-later AND MIT

import * as fs from "node:fs";
import { makeRepo, removeDir } from "@tests/backend/helpers";
import { afterEach, describe, expect, it, vi } from "vitest";
import { gitClientFactory } from "@/backend/gitClient";
import type { DiffDocProviderDeps } from "@/diffDocProvider";

type FakeUri = { scheme: string; path: string; query: string; toString: () => string };

const closeHandlers = vi.hoisted(() => ({
  registered: [] as Array<(doc: { uri: FakeUri }) => void>,
  disposed: 0
}));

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

  function fakeUri(scheme: string, path: string, query: string): FakeUri {
    const uri: FakeUri = {
      scheme,
      path,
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

  return {
    Uri: { parse, from },
    EventEmitter: class {
      public event = vi.fn();
      public dispose = vi.fn();
    },
    workspace: {
      onDidCloseTextDocument: (handler: (doc: { uri: FakeUri }) => void) => {
        closeHandlers.registered.push(handler);
        return {
          dispose: () => {
            closeHandlers.disposed += 1;
          }
        };
      }
    }
  };
});

function makeGitClient(result: string | Error) {
  const show = vi.fn(() =>
    result instanceof Error ? Promise.reject(result) : Promise.resolve(result)
  );
  const cwd = vi.fn(() => ({ show }));
  return { client: () => ({ cwd }) as never, cwd, show };
}

describe("diff document uris", () => {
  afterEach(() => {
    closeHandlers.registered.length = 0;
    closeHandlers.disposed = 0;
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
  });
});

describe("diff document provider", () => {
  afterEach(() => {
    closeHandlers.registered.length = 0;
    closeHandlers.disposed = 0;
    vi.resetModules();
  });

  it("reads file content at a commit through the git client", async () => {
    const { DiffDocProvider, encodeDiffDocUri } = await import("@/diffDocProvider");
    const git = makeGitClient("line one\n");
    const provider = new DiffDocProvider(git.client);

    const content = await provider.provideTextDocumentContent(
      encodeDiffDocUri("/repo", "f.ts", "abc123") as never
    );

    expect(content).toBe("line one\n");
    expect(git.cwd).toHaveBeenCalledWith({ path: "/repo", root: false });
    expect(git.show).toHaveBeenCalledWith(["abc123:f.ts"]);
  });

  it("serves a second read from the cache", async () => {
    const { DiffDocProvider, encodeDiffDocUri } = await import("@/diffDocProvider");
    const git = makeGitClient("cached");
    const provider = new DiffDocProvider(git.client);
    const uri = encodeDiffDocUri("/repo", "f.ts", "abc123") as never;

    await provider.provideTextDocumentContent(uri);
    const second = await provider.provideTextDocumentContent(uri);

    expect(second).toBe("cached");
    expect(git.show).toHaveBeenCalledTimes(1);
  });

  it("yields empty content when git cannot show the file", async () => {
    const { DiffDocProvider, encodeDiffDocUri } = await import("@/diffDocProvider");
    const git = makeGitClient(new Error("unknown revision"));
    const provider = new DiffDocProvider(git.client);

    const content = await provider.provideTextDocumentContent(
      encodeDiffDocUri("/repo", "gone.ts", "abc123") as never
    );

    expect(content).toBe("");
  });

  it("drops the cached document when its editor closes", async () => {
    const { DiffDocProvider, encodeDiffDocUri } = await import("@/diffDocProvider");
    const git = makeGitClient("first");
    const provider = new DiffDocProvider(git.client);
    const uri = encodeDiffDocUri("/repo", "f.ts", "abc123") as never;

    await provider.provideTextDocumentContent(uri);
    expect(closeHandlers.registered).toHaveLength(1);
    closeHandlers.registered[0]({ uri: uri as unknown as FakeUri });
    await provider.provideTextDocumentContent(uri);

    expect(git.show).toHaveBeenCalledTimes(2);
  });

  it("exposes a change event and releases its subscription on dispose", async () => {
    const { DiffDocProvider } = await import("@/diffDocProvider");
    const git = makeGitClient("x");
    const provider = new DiffDocProvider(git.client);

    expect(provider.onDidChange).toBeTypeOf("function");
    provider.dispose();

    expect(closeHandlers.disposed).toBe(1);
  });

  it("declares the uri scheme used for registration", async () => {
    const { DiffDocProvider } = await import("@/diffDocProvider");

    expect(DiffDocProvider.scheme).toBe("git-graph-libre");
  });
});

describe("diff document provider with real Git", () => {
  afterEach(() => {
    closeHandlers.registered.length = 0;
    closeHandlers.disposed = 0;
    vi.resetModules();
  });

  it("reads a file of another repository without moving the shared git client", async () => {
    const repoA = makeRepo();
    const repoB = makeRepo();
    try {
      const factory = gitClientFactory(repoA, "git");
      const { DiffDocProvider, encodeDiffDocUri } = await import("@/diffDocProvider");
      const provider = new DiffDocProvider(factory.getInstance);

      const content = await provider.provideTextDocumentContent(
        encodeDiffDocUri(repoB, "f", "HEAD") as never
      );
      const toplevel = await factory.getInstance().revparse(["--show-toplevel"]);

      expect(content).toBe("x");
      expect(fs.realpathSync(toplevel.trim())).toBe(fs.realpathSync(repoA));
    } finally {
      removeDir(repoA);
      removeDir(repoB);
    }
  });
});

describe("diff document provider on the engine backend", () => {
  afterEach(() => {
    closeHandlers.registered.length = 0;
    closeHandlers.disposed = 0;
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
  async function readWith(git: ReturnType<typeof makeGitClient>, deps: DiffDocProviderDeps = {}) {
    const { DiffDocProvider, encodeDiffDocUri } = await import("@/diffDocProvider");
    const provider = new DiffDocProvider(git.client, { isVerified: () => true, ...deps });
    return {
      content: await provider.provideTextDocumentContent(
        encodeDiffDocUri("/repo", "f.ts", "abc123") as never
      ),
      provider
    };
  }

  it("serves engine text without touching the git client", async () => {
    const git = makeGitClient("cli text");
    const addon = fileAddon(JSON.stringify({ contents: "engine text\n", binary: false }));
    const { content } = await readWith(git, {
      backend: () => "auto",
      addonProvider: addon.provider
    });

    expect(content).toBe("engine text\n");
    expect(git.show).not.toHaveBeenCalled();
    expect(addon.loadCommitFile).toHaveBeenCalledWith("/repo", "abc123", "f.ts");
  });

  it("logs one engine route line when the engine serves file text", async () => {
    const { setOperationLog } = await import("@/backend/utils/operationLog");
    const lines: string[] = [];
    const log = setOperationLog((line) => lines.push(line));
    const git = makeGitClient("cli text");
    const addon = fileAddon(JSON.stringify({ contents: "engine text\n", binary: false }));
    try {
      const { content } = await readWith(git, {
        backend: () => "auto",
        addonProvider: addon.provider
      });

      expect(content).toBe("engine text\n");
      expect(
        lines.filter((line) => line.includes("operation=loadCommitFile backend=engine"))
      ).toHaveLength(1);
    } finally {
      log.dispose();
    }
  });

  it("logs no engine route line on the git-cli preference", async () => {
    const { setOperationLog } = await import("@/backend/utils/operationLog");
    const lines: string[] = [];
    const log = setOperationLog((line) => lines.push(line));
    const git = makeGitClient("cli text");
    const addon = fileAddon(JSON.stringify({ contents: "engine text", binary: false }));
    try {
      const { content } = await readWith(git, {
        backend: () => "git-cli",
        addonProvider: addon.provider
      });

      expect(content).toBe("cli text");
      expect(lines.some((line) => line.includes("operation=loadCommitFile backend=engine"))).toBe(
        false
      );
    } finally {
      log.dispose();
    }
  });

  it("caches the engine answer like the CLI one", async () => {
    const git = makeGitClient("cli text");
    const addon = fileAddon(JSON.stringify({ contents: "engine text", binary: false }));
    const { DiffDocProvider, encodeDiffDocUri } = await import("@/diffDocProvider");
    const provider = new DiffDocProvider(git.client, {
      backend: () => "auto",
      addonProvider: addon.provider,
      isVerified: () => true
    });
    const uri = encodeDiffDocUri("/repo", "f.ts", "abc123") as never;

    await provider.provideTextDocumentContent(uri);
    const second = await provider.provideTextDocumentContent(uri);

    expect(second).toBe("engine text");
    expect(addon.loadCommitFile).toHaveBeenCalledTimes(1);
    expect(git.show).not.toHaveBeenCalled();
  });

  it("reads a repository Git has not confirmed through the CLI, and says why", async () => {
    const { setOperationLog } = await import("@/backend/utils/operationLog");
    const lines: string[] = [];
    const log = setOperationLog((line) => lines.push(line));
    const git = makeGitClient("cli text");
    const addon = fileAddon(JSON.stringify({ contents: "engine text", binary: false }));
    const load = vi.fn(addon.provider);
    try {
      const { content } = await readWith(git, {
        backend: () => "auto",
        addonProvider: load,
        isVerified: (repo) => repo !== "/repo"
      });

      expect(content).toBe("cli text");
      expect(load).not.toHaveBeenCalled();
      expect(lines).toContainEqual(
        expect.stringContaining("operation=loadCommitFile backend=cli reason=unverified")
      );
      expect(lines).toContainEqual(expect.stringContaining("operation=diffDoc.show"));
    } finally {
      log.dispose();
    }
  });

  it("never loads the addon on the git-cli preference", async () => {
    const git = makeGitClient("cli text");
    const addon = fileAddon(JSON.stringify({ contents: "engine text", binary: false }));
    const load = vi.fn(addon.provider);
    const { content } = await readWith(git, { backend: () => "git-cli", addonProvider: load });

    expect(content).toBe("cli text");
    expect(load).not.toHaveBeenCalled();
    expect(git.show).toHaveBeenCalledWith(["abc123:f.ts"]);
  });

  it("falls back to the CLI when no addon is available", async () => {
    const git = makeGitClient("cli text");
    const { content } = await readWith(git, { backend: () => "auto", addonProvider: () => null });

    expect(content).toBe("cli text");
    expect(git.show).toHaveBeenCalledWith(["abc123:f.ts"]);
  });

  it.each(["a decline", "a genuine failure"])("falls back to the CLI on %s", async (name) => {
    const git = makeGitClient("cli text");
    const addon =
      name === "a decline"
        ? fileAddon(new Error("Unsupported: file not stubbed"))
        : fileAddon(new Error("Git: corrupt object"));
    const { content } = await readWith(git, {
      backend: () => "auto",
      addonProvider: addon.provider
    });

    expect(content).toBe("cli text");
    expect(git.show).toHaveBeenCalledWith(["abc123:f.ts"]);
  });

  it("falls back to the CLI on the binary marker, keeping the binary presentation", async () => {
    const git = makeGitClient("binary\tbytes");
    const addon = fileAddon(JSON.stringify({ contents: null, binary: true }));
    const { content } = await readWith(git, {
      backend: () => "auto",
      addonProvider: addon.provider
    });

    expect(content).toBe("binary\tbytes");
    expect(git.show).toHaveBeenCalledWith(["abc123:f.ts"]);
  });

  it("falls back to the CLI on a malformed payload", async () => {
    const git = makeGitClient("cli text");
    const addon = fileAddon("not json");
    const { content } = await readWith(git, {
      backend: () => "auto",
      addonProvider: addon.provider
    });

    expect(content).toBe("cli text");
    expect(git.show).toHaveBeenCalledWith(["abc123:f.ts"]);
  });
});
