// SPDX-License-Identifier: AGPL-3.0-or-later

import * as cp from "node:child_process";
import * as path from "node:path";
import { PassThrough } from "node:stream";

import * as esbuild from "esbuild";
import { beforeAll, describe, expect, it } from "vitest";

import { runMcp } from "@/agent/cli";
import { resolveGitBinary } from "@/agent/git";
import { createMcpSession, MAX_LINE_BYTES, MODERN_VERSION, serveMcp } from "@/agent/mcp";

import { commit, isolate, newRepo, tempDir, trust } from "./fixture";

isolate();

type Tool = {
  name: string;
  description: string;
  annotations: { readOnlyHint: boolean };
  inputSchema: {
    required: string[];
    additionalProperties: boolean;
    properties: Record<string, { type: string }>;
  };
};

/** The fields of a result that the tests read; which are there depends on the method. */
type Result = {
  tools: Tool[];
  content: { type: string; text: string }[];
  isError: boolean;
  protocolVersion: string;
  ttlMs: number;
};

type Message = {
  jsonrpc?: string;
  id?: unknown;
  result: Result;
  error?: { code: number; message: string; data?: unknown };
};

const meta = {
  "io.modelcontextprotocol/protocolVersion": MODERN_VERSION,
  "io.modelcontextprotocol/clientCapabilities": {}
};

const initialize = {
  method: "initialize",
  params: { protocolVersion: "2025-11-25", capabilities: {}, clientInfo: { name: "t" } }
};

function line(id: unknown, method: string, params?: object): string {
  return JSON.stringify({ jsonrpc: "2.0", id, method, params });
}

/** A session whose answers are collected. */
function session() {
  const written: Message[] = [];
  const server = createMcpSession({
    cwd: tempDir(),
    gitBinary: resolveGitBinary(undefined),
    write: (text) => {
      written.push(JSON.parse(text) as Message);
    }
  });
  const ask = async (text: string) => {
    const before = written.length;
    server.receive(text);
    await server.idle();
    return written.slice(before)[0];
  };
  return { server, written, ask };
}

function payload(message: Message) {
  return JSON.parse(message.result.content[0].text);
}

async function trustedRepo(): Promise<string> {
  const repo = newRepo();
  commit(repo, "a.txt", "a\n", "first");
  await trust(repo);
  return repo;
}

const expectedToolNames = [
  "brief",
  "diff",
  "show",
  "batch",
  "conflict-packet",
  "conflicts",
  "overlap",
  "ancestry",
  "contribution",
  "handoff",
  "changes",
  "search",
  "why",
  "lost",
  "check",
  "window",
  "propose-rebase",
  "propose-commit",
  "checkpoint"
];

describe("the older lifecycle", () => {
  it("negotiates a version, pings and lists the tools", async () => {
    const { ask, written } = session();
    const started = await ask(line(1, initialize.method, initialize.params));
    expect(started.result).toMatchObject({
      protocolVersion: "2025-11-25",
      capabilities: { tools: {} },
      serverInfo: { name: "ggl" }
    });
    expect(await ask(line(null, "notifications/initialized"))).toBeDefined();
    written.length = 0;
    expect((await ask(line("p", "ping"))).result).toEqual({});
    const { tools } = (await ask(line(2, "tools/list"))).result;
    expect(tools.map((tool) => tool.name)).toEqual(expectedToolNames);
    for (const tool of tools) {
      expect(tool.inputSchema.required).toContain("repo");
      expect(tool.inputSchema.additionalProperties).toBe(false);
      const asks = ["propose-rebase", "propose-commit", "checkpoint"].includes(tool.name);
      expect(tool.annotations.readOnlyHint, tool.name).toBe(!asks);
    }
    const commitProposal = tools.find((tool) => tool.name === "propose-commit");
    expect(commitProposal?.description).toMatch(/only they can commit it.*never means that it ran/);
    expect(commitProposal?.inputSchema.required).toEqual(["repo", "files"]);
    expect(commitProposal?.inputSchema.properties.files).toMatchObject({
      type: "array",
      items: { additionalProperties: false }
    });
    expect(commitProposal?.inputSchema.properties).not.toHaveProperty("files-file");
    expect(commitProposal?.inputSchema.properties).not.toHaveProperty("message-file");
    const proposal = tools.find((tool) => tool.name === "propose-rebase");
    expect(proposal?.description).toMatch(/only they can start it.*never means that it ran/);
    expect(proposal?.inputSchema.required).toEqual(["repo", "entries"]);
    expect(proposal?.inputSchema.properties.entries).toMatchObject({
      type: "array",
      items: { additionalProperties: false }
    });
    expect(tools[3].inputSchema.required).toEqual(["repo", "questions"]);
    expect(tools[3].inputSchema.properties.questions.type).toBe("array");
  });

  it("answers an unknown version with its latest, and keeps a known older one", async () => {
    const asked = async (protocolVersion: string) =>
      (await session().ask(line(1, "initialize", { protocolVersion }))).result.protocolVersion;
    expect(await asked("1999-01-01")).toBe("2025-11-25");
    expect(await asked("2025-06-18")).toBe("2025-06-18");
  });
});

describe("the 2026-07-28 lifecycle", () => {
  it("discovers and lists without a handshake", async () => {
    const { ask } = session();
    const found = (await ask(line(1, "server/discover", { _meta: meta }))).result;
    expect(found).toMatchObject({
      resultType: "complete",
      supportedVersions: [MODERN_VERSION],
      capabilities: { tools: {} },
      cacheScope: "public"
    });
    expect(found.ttlMs).toBeGreaterThan(0);
    const list = (await ask(line(2, "tools/list", { _meta: meta }))).result;
    expect(list).toMatchObject({ resultType: "complete", cacheScope: "public" });
    expect(list.tools.map((tool) => tool.name)).toEqual(expectedToolNames);
  });

  it("refuses another version and a request without its fields", async () => {
    const { ask } = session();
    const other = { ...meta, "io.modelcontextprotocol/protocolVersion": "1900-01-01" };
    expect((await ask(line(1, "tools/list", { _meta: other }))).error).toMatchObject({
      code: -32022,
      data: { supported: [MODERN_VERSION], requested: "1900-01-01" }
    });
    const bare = { "io.modelcontextprotocol/protocolVersion": MODERN_VERSION };
    expect((await ask(line(2, "tools/list", { _meta: bare }))).error?.code).toBe(-32602);
    expect((await ask(line(3, "tools/list"))).error?.code).toBe(-32602);
  });
});

describe("protocol errors", () => {
  it.each([
    ["{", -32700, null],
    ["[]", -32600, null],
    ['{"id":1,"method":"ping"}', -32600, null],
    [line(null, "ping"), -32600, null],
    [line(1.5, "ping"), -32600, null],
    [line(1, "resources/list"), -32601, 1]
  ])("answers %s with %i", async (text, code, id) => {
    expect(await session().ask(text)).toMatchObject({ jsonrpc: "2.0", id, error: { code } });
  });

  it("says nothing to notifications and responses", async () => {
    const { server, written } = session();
    server.receive('{"jsonrpc":"2.0","method":"notifications/unknown"}');
    server.receive('{"jsonrpc":"2.0","id":1,"result":{}}');
    await server.idle();
    expect(written).toEqual([]);
  });

  it("does not offer trust", async () => {
    const { ask } = session();
    await ask(line(0, initialize.method, initialize.params));
    const answer = await ask(line(1, "tools/call", { name: "trust", arguments: {} }));
    expect(answer.error?.code).toBe(-32602);
  });
});

describe("tool calls", () => {
  it("need a repository and check the arguments as tool errors", async () => {
    const { ask } = session();
    const repo = await trustedRepo();
    await ask(line(0, initialize.method, initialize.params));
    const call = async (name: string, args: unknown) => {
      const answer = await ask(line(1, "tools/call", { name, arguments: args }));
      expect(answer.result.isError).toBe(true);
      return payload(answer).error;
    };
    expect(await call("brief", {})).toMatchObject({ message: "repo is required." });
    expect(await call("brief", [repo])).toMatchObject({ code: "bad_input" });
    expect(await call("brief", { repo, x: "y" })).toMatchObject({ code: "bad_input" });
    expect(await call("batch", { repo, questions: "[]" })).toMatchObject({ code: "bad_input" });
    expect(await call("brief", { repo: newRepo() })).toMatchObject({ code: "untrusted" });
  });

  it("answers nothing for a cancelled call", async () => {
    const { server, written } = session();
    const repo = await trustedRepo();
    server.receive(line(0, initialize.method, initialize.params));
    server.receive(line(1, "tools/call", { name: "brief", arguments: { repo } }));
    server.receive(line(1, "tools/call", { name: "brief", arguments: { repo } }));
    server.receive(
      JSON.stringify({
        jsonrpc: "2.0",
        method: "notifications/cancelled",
        params: { requestId: 1 }
      })
    );
    await server.idle();
    // The second use of the id is refused; the first call stays silent.
    expect(written.map((message) => message.error?.code ?? "result")).toEqual(["result", -32600]);
  });
});

describe("the streams", () => {
  it("drops a line that is too long and reads the next, also across chunks", async () => {
    const input = new PassThrough();
    const written: Message[] = [];
    const served = serveMcp(input, {
      cwd: tempDir(),
      gitBinary: resolveGitBinary(undefined),
      write: (text) => written.push(JSON.parse(text) as Message)
    });
    input.write("x".repeat(MAX_LINE_BYTES));
    input.write("xx\n\r\n");
    const ping = line(7, "ping");
    input.write(ping.slice(0, 5));
    input.end(`${ping.slice(5)}\r\n`);
    await served;
    expect(written).toMatchObject([
      { id: null, error: { code: -32600 } },
      { id: 7, result: {} }
    ]);
  });

  it("refuses other options", async () => {
    let err = "";
    const code = await runMcp(["--json"], {
      cwd: tempDir(),
      input: new PassThrough(),
      out: () => {},
      err: (text) => {
        err += text;
      }
    });
    expect(code).toBe(2);
    expect(err).toContain("--git");
  });
});

describe("the built server", () => {
  let bundle: string;

  beforeAll(async () => {
    bundle = path.join(tempDir("ggl-bundle-"), "ggl.js");
    await esbuild.build({
      entryPoints: [path.resolve(__dirname, "../../../src/agent/cli.ts")],
      bundle: true,
      format: "cjs",
      platform: "node",
      target: "node20.18",
      outfile: bundle,
      logLevel: "silent"
    });
  });

  it("speaks only the protocol over its pipes and ends when stdin closes", async () => {
    const repo = await trustedRepo();
    const server = cp.spawn(process.execPath, [bundle, "mcp"], { cwd: tempDir() });
    let out = "";
    let err = "";
    server.stdout.setEncoding("utf8").on("data", (text: string) => {
      out += text;
    });
    server.stderr.setEncoding("utf8").on("data", (text: string) => {
      err += text;
    });
    const ended = new Promise<number | null>((resolve) => server.once("close", resolve));
    const questions = [{ command: "brief" }, { command: "nonsense" }];
    server.stdin.end(
      [
        line(1, initialize.method, initialize.params),
        '{"jsonrpc":"2.0","method":"notifications/initialized"}',
        "not json",
        line(2, "tools/call", { name: "batch", arguments: { repo, questions } }),
        ""
      ].join("\n")
    );

    expect(await ended).toBe(0);
    expect(err).toBe("");
    expect(out.endsWith("\n")).toBe(true);
    const messages = out
      .trimEnd()
      .split("\n")
      .map((text) => JSON.parse(text) as Message);
    expect(messages.every((message) => message.jsonrpc === "2.0")).toBe(true);
    expect(messages.map((message) => message.id)).toEqual([1, null, 2]);
    const batch = payload(messages[2]);
    expect(batch.data.answers.map((answer: { ok: boolean }) => answer.ok)).toEqual([true, false]);
    expect(batch.data.answers[0].data.commits[0].subject).toBe("first");
  });
});
