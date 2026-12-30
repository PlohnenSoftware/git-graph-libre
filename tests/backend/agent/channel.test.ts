// SPDX-License-Identifier: AGPL-3.0-or-later

import * as cp from "node:child_process";
import { once } from "node:events";
import * as fs from "node:fs";
import * as net from "node:net";
import * as os from "node:os";
import * as path from "node:path";

import * as esbuild from "esbuild";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { askWindows, MAX_WINDOWS } from "@/agent/channel/client";
import {
  channelAddress,
  channelDir,
  encode,
  encodeStatus,
  greeting,
  hashToken,
  isClientGreeting,
  isWindowGreeting,
  lineReader,
  MAX_FOLDERS,
  MAX_MESSAGE_BYTES,
  MAX_REQUEST_BYTES,
  PROTOCOL_VERSION,
  parseRefusal,
  parseRequest,
  parseStatusAnswer,
  readRegistrations
} from "@/agent/channel/protocol";
import type { WindowData } from "@/agent/commands/window";
import { canonicalizePath } from "@/backend/utils/git";
import {
  type CheckpointDesk,
  createWindowChannel,
  MAX_CONNECTIONS,
  MAX_REQUESTS,
  type ProposalDesk,
  type WindowChannelDeps
} from "@/extension/agentTools/channelServer";

import { git, gitPath } from "../helpers";
import { ggl, gglJson, isolate, newRepo, tempDir, trust, write } from "./fixture";

isolate();

const posix = process.platform !== "win32";
const SECRET = "ab".repeat(32);
const OTHER = "cd".repeat(32);

let dir = "";
const running: { dispose: () => void }[] = [];

beforeEach(() => {
  // A short name: the path of a socket has a length limit.
  const config = tempDir("g-");
  vi.stubEnv("GGL_CONFIG_DIR", config);
  dir = path.join(config, "channel");
});

afterEach(() => {
  for (const item of running.splice(0)) item.dispose();
});

/** For the tests about the channel itself; proposals have a file of their own. */
const noProposals: ProposalDesk & CheckpointDesk = {
  propose: () => Promise.resolve({ refused: "display" }),
  proposeCommit: () => Promise.resolve({ refused: "display" }),
  outcome: () => ({ refused: "unknown" })
};

type Window = { log: string[]; sync: () => Promise<void>; dispose: () => void };

async function openWindow(deps: Partial<WindowChannelDeps> = {}): Promise<Window> {
  const log: string[] = [];
  const channel = createWindowChannel({
    extensionVersion: "9.8.7",
    enabled: () => true,
    workspaceTrusted: () => true,
    repositories: () => [],
    proposals: noProposals,
    checkpoints: noProposals,
    log: (line) => log.push(line),
    ...deps
  });
  running.push(channel);
  await channel.sync();
  return { ...channel, log };
}

/** The one window in the folder: its file, its address and its secrets. */
function registered() {
  const [found, ...others] = readRegistrations(dir);
  expect(others).toEqual([]);
  if (found?.secrets === null || found === undefined) throw new Error("no window");
  const address = channelAddress(dir, found.id);
  if (address === null) throw new Error("no address");
  return { ...found, secrets: found.secrets, address };
}

/** What a client that speaks for itself gets back, and that the window hung up. */
function talk(address: string, ...messages: string[]): Promise<string> {
  return new Promise((resolve) => {
    let received = "";
    const socket = net.createConnection(address, () => {
      for (const message of messages) socket.write(message);
    });
    socket.on("data", (chunk) => {
      received += String(chunk);
    });
    socket.on("error", () => undefined);
    socket.on("close", () => resolve(received));
  });
}

/** Whether anything still listens there. */
function answersAt(address: string): Promise<boolean> {
  return new Promise((resolve) => {
    const socket = net.createConnection(address, () => {
      socket.destroy();
      resolve(true);
    });
    socket.on("error", () => resolve(false));
  });
}

/** A folder in a file's place: deleting it as a file fails on every system. */
function makeUndeletable(file: string): void {
  fs.rmSync(file, { force: true });
  fs.mkdirSync(file);
}

async function commonDirOf(repo: string): Promise<string> {
  return canonicalizePath(path.join(repo, ".git"));
}

/** The number of a process that has ended. */
async function deadPid(): Promise<number> {
  const child = cp.spawn(process.execPath, ["-e", ""]);
  await once(child, "exit");
  return child.pid ?? 0;
}

/** Kills a process that listens, so that its socket's file stays. Answers its number. */
async function leaveSocket(address: string): Promise<number> {
  const script = `require("node:net").createServer().listen(process.argv[1], () => console.log("up"))`;
  const child = cp.spawn(process.execPath, ["-e", script, address]);
  await once(child.stdout, "data");
  child.kill("SIGKILL");
  await once(child, "exit");
  expect(fs.existsSync(address)).toBe(true);
  return child.pid ?? 0;
}

function register(id: string, fields: object = {}): string {
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  const file = path.join(dir, `${id}.json`);
  const registration = {
    protocol: PROTOCOL_VERSION,
    host: os.hostname(),
    pid: process.pid,
    token: SECRET,
    windowTokenHash: hashToken(OTHER),
    ...fields
  };
  fs.writeFileSync(file, JSON.stringify(registration));
  return file;
}

/** Something else that listens where a window is said to be. */
async function impostor(id: string, onConnection: (socket: net.Socket) => void): Promise<void> {
  const address = channelAddress(dir, id);
  const sockets: net.Socket[] = [];
  const server = net.createServer((socket) => {
    sockets.push(socket);
    socket.on("error", () => undefined);
    onConnection(socket);
  });
  server.listen(address);
  await once(server, "listening");
  running.push({
    dispose() {
      server.close();
      for (const socket of sockets) socket.destroy();
    }
  });
}

const ID = "0123456789abcdef";
const status = (commonDir: string, worktree = "/r") => ({
  request: "status" as const,
  commonDir,
  worktree
});
const none = {
  answers: [],
  refused: [],
  silent: 0,
  otherVersion: 0,
  notAsked: 0,
  passedOver: 0
};

describe("the messages", () => {
  it("accepts only a complete greeting with the right token", () => {
    const secrets = { token: SECRET, windowTokenHash: hashToken(SECRET) };
    expect(isClientGreeting(greeting(SECRET), secrets)).toBe(true);
    expect(isWindowGreeting(greeting(SECRET), secrets)).toBe(true);
    expect(isWindowGreeting(greeting(secrets.windowTokenHash), secrets)).toBe(false);
    for (const wrong of [
      greeting(OTHER),
      "",
      "null",
      "[]",
      "nonsense",
      "{}",
      `{"protocol":3}`,
      `{"token":"${SECRET}"}`,
      `{"protocol":1,"token":"${SECRET}"}`,
      `{"protocol":2,"token":"${SECRET}"}`,
      `{"protocol":4,"token":"${SECRET}"}`,
      `{"protocol":"3","token":"${SECRET}"}`,
      `{"protocol":3,"token":"${SECRET.slice(1)}"}`,
      `{"protocol":3,"token":["${SECRET}"]}`,
      `{"protocol":3,"token":"${SECRET}","env":{}}`,
      `{"protocol":3,"token":"${SECRET}","__proto__":{}}`
    ]) {
      expect(isClientGreeting(wrong, secrets), wrong).toBe(false);
      expect(isWindowGreeting(wrong, secrets), wrong).toBe(false);
    }
  });

  it("accepts only the requests it knows, without another field", () => {
    const outcome = { request: "proposal", commonDir: "/r/.git", id: ID };
    for (const known of [status("/r/.git"), outcome]) {
      expect(parseRequest(JSON.stringify(known))).toEqual(known);
      for (const extra of [
        { command: "calc" },
        { git: "/tmp/git" },
        { env: { PATH: "/tmp" } },
        { commonDir: undefined },
        { commonDir: "" },
        { commonDir: 7 },
        { request: "rebase" },
        { request: "start" }
      ]) {
        const wrong = JSON.stringify({ ...known, ...extra });
        expect(parseRequest(wrong), wrong).toBeNull();
      }
    }
    for (const id of ["", "../x", ID.toUpperCase().replace("0", "G"), `${ID}0`, 7]) {
      expect(parseRequest(JSON.stringify({ ...outcome, id }))).toBeNull();
    }
  });

  it("knows a refusal only as one of its words", () => {
    expect(parseRefusal(`{"refused":"busy"}`)).toBe("busy");
    for (const wrong of [
      `{"refused":"because"}`,
      `{"refused":"busy","text":"Click Start"}`,
      `{"refused":["busy"]}`,
      "{}",
      "busy"
    ]) {
      expect(parseRefusal(wrong), wrong).toBeNull();
    }
  });

  it("refuses an answer of another shape", () => {
    const answer = { version: "1", folders: ["/r"], total: 1, worktree: true };
    expect(parseStatusAnswer(JSON.stringify(answer))).toEqual(answer);
    const folders = new Array(MAX_FOLDERS + 1).fill("/r");
    for (const wrong of [
      { ...answer, total: 0 },
      { ...answer, folders: [1] },
      { ...answer, folders, total: folders.length },
      { ...answer, extra: true },
      { ...answer, worktree: "yes" },
      { version: "1" }
    ]) {
      expect(parseStatusAnswer(JSON.stringify(wrong))).toBeNull();
    }
  });

  it("puts lines together from any pieces and stops at the limit", () => {
    const lines: string[] = [];
    let tooLong = 0;
    const read = lineReader(
      (line) => lines.push(line),
      () => tooLong++
    );
    for (const piece of ["o", "ne\ntw", "o\n\n"]) read(Buffer.from(piece));
    // One character that arrives in two pieces.
    const [first, second] = Buffer.from("Ł");
    read(Buffer.from([first]));
    read(Buffer.from([second, 10]));
    expect(lines).toEqual(["one", "two", "", "Ł"]);
    for (let sent = 0; sent < MAX_MESSAGE_BYTES; sent += 1024) read(Buffer.alloc(1024, "x"));
    expect(tooLong).toBe(1);
    read(Buffer.from(`\n${"x".repeat(MAX_MESSAGE_BYTES)}\n`));
    expect(tooLong).toBe(2);
    expect(() => encode({ text: "x".repeat(MAX_MESSAGE_BYTES) })).toThrow("longer than 16 KiB");
  });
});

describe("where windows register", () => {
  it("keeps to a folder of the user", () => {
    expect(channelDir({ GGL_CONFIG_DIR: dir }, "win32", "h")).toBe(path.join(dir, "channel"));
    expect(channelDir({ LOCALAPPDATA: "L", APPDATA: "R" }, "win32", "h")).toBe(
      path.join("L", "git-graph-libre", "channel")
    );
    expect(channelDir({}, "win32", "h")).toBe(
      path.join("h", "AppData", "Local", "git-graph-libre", "channel")
    );
    expect(channelDir({}, "linux", "h")).toBe(
      path.join("h", ".config", "git-graph-libre", "channel")
    );
  });

  it("knows how long the path of a socket may be", () => {
    const longest = "/".padEnd(103 - `/${ID}.sock`.length, "d");
    expect(channelAddress(longest, ID, "linux")).toHaveLength(103);
    expect(channelAddress(`${longest}d`, ID, "linux")).toBeNull();
    // The limit counts bytes.
    expect(channelAddress(`${longest.slice(0, -1)}Ł`, ID, "linux")).toBeNull();
    expect(channelAddress(`${longest}d`, ID, "win32")).toBe(`\\\\.\\pipe\\git-graph-libre-${ID}`);
  });

  it.runIf(posix)("stays off when the path is too long for a socket", async () => {
    const window = await openWindow({ dir: path.join(dir, "d".repeat(100)) });
    expect(window.log).toEqual([expect.stringContaining("too long for a socket")]);
  });

  it.runIf(posix)("lets nobody else at the folder, the file and the socket", async () => {
    await openWindow();
    const { id, address } = registered();
    const mode = (file: string) => fs.statSync(file).mode & 0o777;
    expect(mode(dir)).toBe(0o700);
    expect(mode(path.join(dir, `${id}.json`))).toBe(0o600);
    expect(mode(address)).toBe(0o600);
  });

  it.runIf(posix)("refuses a folder that others can open", async () => {
    fs.mkdirSync(dir, { recursive: true });
    for (const mode of [0o755, 0o710, 0o701]) {
      fs.chmodSync(dir, mode);
      const window = await openWindow();
      expect(window.log).toEqual([expect.stringContaining("Others can open the folder")]);
      expect(fs.readdirSync(dir)).toEqual([]);
      await expect(askWindows(status("/r"))).rejects.toThrow("Others can open the folder");
    }
  });

  it.runIf(posix)("refuses a folder of somebody else", async () => {
    fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
    const uid = process.getuid?.() ?? 0;
    vi.spyOn(process, "getuid").mockReturnValue(uid + 1);
    try {
      const window = await openWindow();
      expect(window.log).toEqual([expect.stringContaining("belongs to somebody else")]);
      await expect(askWindows(status("/r"))).rejects.toThrow("belongs to somebody else");
    } finally {
      vi.restoreAllMocks();
    }
  });

  it("refuses a link or a file in the folder's place", async () => {
    const elsewhere = tempDir("g-");
    fs.symlinkSync(elsewhere, dir, "junction");
    expect((await openWindow()).log).toEqual([expect.stringContaining("Not a folder of its own")]);
    expect(fs.readdirSync(elsewhere)).toEqual([]);
    await expect(askWindows(status("/r"))).rejects.toThrow("Not a folder of its own");
    fs.rmSync(dir);
    fs.writeFileSync(dir, "");
    expect((await openWindow()).log).toHaveLength(1);
    await expect(askWindows(status("/r"))).rejects.toThrow("Not a folder of its own");
  });
});

describe("a window that listens", () => {
  it("says which of its folders belong to the repository", async () => {
    const repo = newRepo();
    const worktree = gitPath(tempDir(), "tree");
    git(["worktree", "add", "-b", "side", worktree], repo);
    await trust(repo);
    await openWindow({ repositories: () => [newRepo(), repo, worktree] });
    const { id } = registered();
    const answer = { version: "9.8.7", folders: [repo, worktree], total: 2, worktree: true };
    const commonDir = await commonDirOf(repo);
    expect(await askWindows(status(commonDir, await canonicalizePath(worktree)))).toEqual({
      ...none,
      answers: [{ window: id, answer }]
    });
  });

  it("tells the worktree itself from another one of the same repository", async () => {
    const repo = newRepo();
    const worktree = gitPath(tempDir(), "tree");
    git(["worktree", "add", "-b", "side", worktree], repo);
    await trust(repo);
    await openWindow({ repositories: () => [worktree] });
    const commonDir = await commonDirOf(repo);
    for (const [asked, open] of [
      [repo, false],
      [worktree, true]
    ] as const) {
      const { answers } = await askWindows(status(commonDir, await canonicalizePath(asked)));
      expect(answers[0].answer).toMatchObject({ folders: [worktree], worktree: open });
    }
  });

  it("names a limited number of folders and says how many there are", async () => {
    const repo = newRepo();
    await trust(repo);
    await openWindow({ repositories: () => new Array(MAX_FOLDERS + 3).fill(repo) });
    const { answers } = await askWindows(status(await commonDirOf(repo)));
    expect(answers[0].answer.folders).toHaveLength(MAX_FOLDERS);
    expect(answers[0].answer.total).toBe(MAX_FOLDERS + 3);
  });

  it("cuts long folders to what fits into a message, and keeps the total", async () => {
    const repo = newRepo();
    await trust(repo);
    // Spelled in a long way: a folder this deep could not be made on every system.
    const long = `${repo}${"/.".repeat(500)}`;
    await openWindow({ repositories: () => new Array(MAX_FOLDERS).fill(long) });
    const { answers, silent } = await askWindows(status(await commonDirOf(repo)));
    expect(silent).toBe(0);
    expect(answers[0].answer.total).toBe(MAX_FOLDERS);
    expect(answers[0].answer.folders.length).toBeGreaterThan(10);
    expect(answers[0].answer.folders.length).toBeLessThan(MAX_FOLDERS);
    expect(encodeStatus("1", ["x".repeat(MAX_MESSAGE_BYTES)], true)).toBe(
      encode({ version: "1", folders: [], total: 1, worktree: true })
    );
  });

  it("does not take a folder for a repository that its files only name", async () => {
    const repo = newRepo();
    await trust(repo);
    const hostile = tempDir();
    fs.mkdirSync(path.join(hostile, ".git"));
    write(hostile, ".git/commondir", `${await commonDirOf(repo)}\n`);
    await openWindow({ repositories: () => [hostile] });
    const root = await canonicalizePath(hostile);
    const { answers } = await askWindows(status(await commonDirOf(repo), root));
    expect(answers.map(({ answer }) => answer)).toEqual([
      { version: "9.8.7", folders: [], total: 0, worktree: false }
    ]);
  });

  it("says nothing before it has seen the token, and closes a slow connection", async () => {
    const window = await openWindow({ connectionMs: 300 });
    const { address, secrets } = registered();
    expect(await talk(address)).toBe("");
    expect(await talk(address, greeting(secrets.token).slice(0, -1))).toBe("");
    // The whole connection has one limit, so a request can't be dragged out either.
    const received = await talk(address, greeting(secrets.token));
    expect(isWindowGreeting(received, secrets)).toBe(true);
    expect(window.log).toEqual([expect.stringContaining("too slow")]);
  });

  it("closes a connection without the token, or with another one", async () => {
    const window = await openWindow();
    const { address, secrets } = registered();
    const request = encode(status("/r"));
    for (const first of [
      request,
      greeting(OTHER),
      greeting(secrets.windowTokenHash),
      `${secrets.token}\n`,
      `{"token":"${secrets.token}`.concat("\n"),
      "GET / HTTP/1.1\n"
    ]) {
      expect(await talk(address, first, request)).toBe("");
    }
    expect(window.log).toEqual([expect.stringContaining("no or wrong token")]);
  });

  it("says why it refuses, but only after the token", async () => {
    const repo = newRepo();
    await trust(repo);
    const window = await openWindow({ repositories: () => [repo] });
    const { address, secrets } = registered();
    const hello = greeting(secrets.token);
    const request = encode(status(await commonDirOf(repo)));
    const unknown = `{"request":"run","commonDir":"/r"}\n`;
    /** What comes after the window's greeting. */
    const heard = async (...messages: string[]) => {
      const [welcome, ...rest] = (await talk(address, hello, ...messages)).split("\n");
      expect(isWindowGreeting(welcome, secrets)).toBe(true);
      return rest.join("\n");
    };

    expect(await talk(address, "x".repeat(MAX_MESSAGE_BYTES))).toBe("");
    expect(await talk(address, unknown)).toBe("");
    expect(await heard("?\n")).toBe(encode({ refused: "request" }));
    expect(await heard(unknown)).toBe(encode({ refused: "request" }));
    expect(await heard("x".repeat(MAX_REQUEST_BYTES))).toBe(encode({ refused: "size" }));
    expect(await heard(encode(status("/r")))).toBe(encode({ refused: "trust" }));
    // A second request breaks the rules, so it gets no word.
    expect(await heard(request + request)).toBe("");
    expect(window.log.map((line) => line.split(": ")[1])).toEqual([
      "message too long",
      "no or wrong token",
      "unknown request",
      "repository not trusted",
      "more than one request"
    ]);
  });

  it("takes a longer message only once the token was right", async () => {
    await openWindow();
    const { address, secrets } = registered();
    const long = encode(status("/r", "x".repeat(MAX_MESSAGE_BYTES)), MAX_REQUEST_BYTES);
    expect(await talk(address, long)).toBe("");
    expect(await talk(address, greeting(secrets.token), long)).toContain(`"refused":"trust"`);
  });

  it("refuses a request about a repository that is not on the trust list", async () => {
    const repo = newRepo();
    const window = await openWindow({ repositories: () => [repo] });
    const found = await askWindows(status(await commonDirOf(repo)));
    expect(found).toEqual({ ...none, refused: [{ refused: "trust" }] });
    expect(window.log).toEqual([expect.stringContaining("repository not trusted")]);
  });

  it("limits the connections at a time", async () => {
    const window = await openWindow();
    const { address, secrets } = registered();
    const held = await Promise.all(
      Array.from({ length: MAX_CONNECTIONS }, async () => {
        const socket = net.createConnection(address);
        await once(socket, "connect");
        socket.write(greeting(secrets.token));
        await once(socket, "data");
        return socket;
      })
    );
    expect(await talk(address, greeting(secrets.token))).toBe("");
    held[0].destroy();
    await vi.waitFor(async () => {
      const [welcome] = (await talk(address, greeting(secrets.token), "?\n")).split("\n");
      expect(isWindowGreeting(welcome, secrets)).toBe(true);
    });
    window.dispose();
    await Promise.all(held.slice(1).map((socket) => socket.closed || once(socket, "close")));
  });

  it("limits the requests in a period", async () => {
    const repo = newRepo();
    await trust(repo);
    const window = await openWindow({ repositories: () => [repo] });
    const request = status(await commonDirOf(repo));
    for (let i = 0; i < MAX_REQUESTS; i++) {
      expect((await askWindows(request)).answers).toHaveLength(1);
    }
    expect(await askWindows(request)).toEqual({ ...none, refused: [{ refused: "rate" }] });
    expect(window.log).toEqual([expect.stringContaining("too many requests")]);
  });

  it("never writes a token or what it was sent into the log", async () => {
    const window = await openWindow({ connectionMs: 300 });
    const { address, secrets } = registered();
    await talk(address, `{"protocol":2,"token":"${secrets.token}"} my words\n`);
    await talk(address, greeting(secrets.token), "my words\n");
    await talk(address, greeting(secrets.token));
    expect(window.log).toHaveLength(3);
    for (const line of window.log) {
      expect(line).not.toContain("my words");
      expect(line).not.toMatch(/[0-9a-f]{8}/);
    }
  });

  it("has a name nobody else can take while it listens", async () => {
    await openWindow();
    const second = net.createServer();
    second.listen(registered().address);
    const [error] = await once(second, "error");
    expect(["EADDRINUSE", "EACCES"]).toContain((error as NodeJS.ErrnoException).code);
  });
});

describe("the setting, the workspace's trust and the end of a window", () => {
  it("opens nothing and writes nothing while it is not allowed to", async () => {
    await openWindow({ enabled: () => false });
    await openWindow({ workspaceTrusted: () => false });
    expect(fs.existsSync(dir)).toBe(false);
  });

  it("stops when the setting is turned off, and starts with new secrets", async () => {
    let enabled = true;
    const window = await openWindow({ enabled: () => enabled });
    const first = registered();
    const open = net.createConnection(first.address);
    await once(open, "connect");
    enabled = false;
    await Promise.all([window.sync(), once(open, "close")]);
    expect(fs.readdirSync(dir)).toEqual([]);
    enabled = true;
    await window.sync();
    await window.sync();
    const second = registered();
    expect(second.id).not.toBe(first.id);
    expect(second.secrets.token).not.toBe(first.secrets.token);
    expect(second.secrets.windowTokenHash).not.toBe(first.secrets.windowTokenHash);
  });

  it("stops listening even when its file can't be deleted", async () => {
    let enabled = true;
    const window = await openWindow({ enabled: () => enabled });
    const first = registered();
    makeUndeletable(path.join(dir, `${first.id}.json`));
    enabled = false;
    await window.sync();
    expect(await answersAt(first.address)).toBe(false);
    expect(window.log).toEqual([expect.stringContaining("could not delete")]);

    enabled = true;
    await window.sync();
    const second = registered();
    makeUndeletable(path.join(dir, `${second.id}.json`));
    window.dispose();
    expect(await answersAt(second.address)).toBe(false);
  });

  it("closes a connection that is open when it stops", async () => {
    // Longer than the test may take: only stopping can close the connection.
    const window = await openWindow({ connectionMs: 600_000 });
    const { address, secrets } = registered();
    const socket = net.createConnection(address);
    socket.on("error", () => undefined);
    await once(socket, "connect");
    socket.write(greeting(secrets.token));
    await once(socket, "data");
    const closed = once(socket, "close");
    window.dispose();
    await closed;
  }, 10_000);

  it("answers no request once it is not allowed to, even before it stops", async () => {
    const repo = newRepo();
    await trust(repo);
    const commonDir = await commonDirOf(repo);
    let enabled = true;
    let workspaceTrusted = true;
    const window = await openWindow({
      enabled: () => enabled,
      workspaceTrusted: () => workspaceTrusted,
      repositories: () => [repo]
    });
    expect((await askWindows(status(commonDir))).answers).toHaveLength(1);
    workspaceTrusted = false;
    expect((await askWindows(status(commonDir))).answers).toEqual([]);
    [enabled, workspaceTrusted] = [false, true];
    expect((await askWindows(status(commonDir))).answers).toEqual([]);
    expect(window.log).toEqual([expect.stringContaining("not trusted")]);
  });

  it("stops and says so when listening fails, and can start again", async () => {
    const listen = vi.spyOn(net.Server.prototype, "listen");
    try {
      const window = await openWindow();
      const { id, address } = registered();
      const [server] = listen.mock.contexts as net.Server[];
      makeUndeletable(path.join(dir, `${id}.json`));
      expect(() => server.emit("error", new Error("broken"))).not.toThrow();
      expect(window.log[0]).toContain("window channel stopped: broken");
      expect(await answersAt(address)).toBe(false);
      fs.rmdirSync(path.join(dir, `${id}.json`));
      await window.sync();
      expect(registered().id).not.toBe(id);
    } finally {
      vi.restoreAllMocks();
    }
  });

  it("leaves nothing behind when it is disposed, also while it starts", async () => {
    const window = await openWindow();
    window.dispose();
    expect(fs.readdirSync(dir)).toEqual([]);
    const other = await openWindow({ enabled: () => false });
    const enabledLate = createWindowChannel({
      extensionVersion: "1",
      enabled: () => true,
      workspaceTrusted: () => true,
      repositories: () => [],
      proposals: noProposals,
      checkpoints: noProposals,
      log: (line) => other.log.push(line)
    });
    const starting = enabledLate.sync();
    await Promise.resolve();
    enabledLate.dispose();
    await starting;
    expect(fs.readdirSync(dir)).toEqual([]);
    expect(other.log).toEqual([]);
  });
});

describe("files and names a crashed window left behind", () => {
  it("passes over them without connecting, and the next window removes them", async () => {
    const file = register(ID, { pid: await deadPid() });
    let connections = 0;
    await impostor(ID, () => connections++);
    expect(await askWindows(status("/r"))).toEqual({ ...none, passedOver: 1 });
    expect(connections).toBe(0);
    expect(fs.existsSync(file)).toBe(true);
    await openWindow();
    expect(fs.existsSync(file)).toBe(false);
    expect(registered().pid).toBe(process.pid);
  });

  it("starts when a leftover can't be deleted, and still removes the others", async () => {
    const pid = await deadPid();
    const stuck = "1".repeat(16);
    register(stuck, { pid });
    makeUndeletable(path.join(dir, `${stuck}.sock`));
    const other = register("2".repeat(16), { pid });
    const window = await openWindow();
    expect(window.log).toEqual([]);
    expect(fs.existsSync(other)).toBe(false);
    // The file stays with the socket, so that the next window tries again.
    const found = readRegistrations(dir).map((entry) => entry.pid);
    expect(found.toSorted((a, b) => a - b)).toEqual([pid, process.pid].toSorted((a, b) => a - b));
  });

  it("keeps the file of a process that it may not look at", async () => {
    // What a window that runs as administrator looks like to one that doesn't.
    const file = register(ID);
    const denied = Object.assign(new Error("kill EPERM"), { code: "EPERM" });
    const kill = vi.spyOn(process, "kill").mockImplementation(() => {
      throw denied;
    });
    try {
      await openWindow();
      expect(kill).toHaveBeenCalled();
      expect(fs.existsSync(file)).toBe(true);
    } finally {
      vi.restoreAllMocks();
    }
  });

  it("leaves the files of other computers and of running windows alone", async () => {
    const elsewhere = register("1".repeat(16), { pid: await deadPid(), host: "elsewhere" });
    const alive = register("2".repeat(16));
    await openWindow();
    expect(fs.existsSync(elsewhere)).toBe(true);
    expect(fs.existsSync(alive)).toBe(true);
  });

  it.runIf(posix)("removes the socket of a killed process", async () => {
    register(ID);
    const address = channelAddress(dir, ID) ?? "";
    register(ID, { pid: await leaveSocket(address) });
    expect(fs.existsSync(address)).toBe(true);
    await openWindow();
    expect(fs.existsSync(address)).toBe(false);
  });

  it("does not ask a window of another computer, whatever its process number", async () => {
    register(ID, { host: "elsewhere" });
    let connections = 0;
    await impostor(ID, () => connections++);
    expect(await askWindows(status("/r"))).toMatchObject({ silent: 0, passedOver: 1 });
    expect(connections).toBe(0);
  });

  it("sees no window where nothing listens, when the process number is in use again", async () => {
    register(ID);
    expect(await askWindows(status("/r"))).toMatchObject({ silent: 0, passedOver: 1 });
  });

  it.runIf(posix)("sees no window behind the socket of a killed process", async () => {
    register(ID);
    await leaveSocket(channelAddress(dir, ID) ?? "");
    expect(await askWindows(status("/r"))).toMatchObject({ silent: 0, passedOver: 1 });
  });

  it("tells a process that took the name neither the repository nor believes it", async () => {
    register(ID);
    let received = "";
    await impostor(ID, (socket) => {
      socket.on("data", (chunk) => {
        received += String(chunk);
        // It has seen the token now, but not the window's own.
        socket.write(greeting(SECRET));
        socket.write(encode({ version: "1", folders: ["/fake"], total: 1, worktree: true }));
      });
    });
    expect(await askWindows(status("/private/repo/.git"))).toMatchObject({
      answers: [],
      silent: 1
    });
    expect(received).toBe(greeting(SECRET));
  });

  it("does not believe a program that has read a crashed window's whole file", async () => {
    const window = await openWindow();
    const { id } = registered();
    const file = path.join(dir, `${id}.json`);
    const content = fs.readFileSync(file, "utf8");
    window.dispose();
    fs.writeFileSync(file, content);
    const secrets = content.match(/[0-9a-f]{64}/g) ?? [];
    expect(secrets).toHaveLength(2);
    let secret = "";
    let received = "";
    await impostor(id, (socket) => {
      socket.write(greeting(secret));
      socket.on("data", (chunk) => {
        received += String(chunk);
        socket.write(encode({ version: "1", folders: ["/fake"], total: 1, worktree: true }));
      });
    });
    for (secret of secrets) {
      expect(await askWindows(status("/private/repo/.git"))).toMatchObject({
        answers: [],
        silent: 1
      });
    }
    expect(received).not.toContain("private");
  });

  it("gives up on a window that sends without end, or nothing at all", async () => {
    register("1".repeat(16));
    register("2".repeat(16));
    await impostor("1".repeat(16), (socket) => {
      const more = () => {
        while (!socket.destroyed && socket.write("x".repeat(4096)));
      };
      socket.on("drain", more);
      more();
    });
    await impostor("2".repeat(16), () => undefined);
    const before = Date.now();
    expect(await askWindows(status("/r"), dir, 500)).toMatchObject({ answers: [], silent: 2 });
    expect(Date.now() - before).toBeLessThan(4000);
  });

  it("passes over damaged files, and counts another version of the channel", async () => {
    register("1".repeat(16), { address: "\\\\elsewhere\\pipe\\x" });
    register("2".repeat(16), { token: "short" });
    register("3".repeat(16), { pid: -1 });
    register("4".repeat(16), { protocol: 1 });
    register("5".repeat(16), { protocol: 4, token: undefined, pid: await deadPid() });
    fs.writeFileSync(path.join(dir, `${"6".repeat(16)}.json`), "{");
    fs.writeFileSync(path.join(dir, `${"7".repeat(16)}.json`), "x".repeat(MAX_MESSAGE_BYTES + 1));
    fs.writeFileSync(path.join(dir, "name.json"), "{}");
    fs.mkdirSync(path.join(dir, `${"8".repeat(16)}.json`));
    expect(await askWindows(status("/r"))).toEqual({ ...none, otherVersion: 1, passedOver: 1 });
  });

  it("asks a limited number of windows", async () => {
    for (let i = 0; i < MAX_WINDOWS + 2; i++) register(i.toString(16).padStart(16, "0"));
    expect(await askWindows(status("/r"))).toMatchObject({ passedOver: MAX_WINDOWS, notAsked: 2 });
  });
});

describe("ggl window status", () => {
  it("says that no window has the repository open, and changes nothing", async () => {
    const repo = newRepo();
    await trust(repo);
    const { code, envelope } = await gglJson(["window", "status"], repo);
    expect(code).toBe(0);
    expect(envelope).toMatchObject({
      ok: true,
      repo: { root: await canonicalizePath(repo) },
      data: { windows: [], otherWindows: 0 },
      limits: [expect.stringContaining("agentTools.enabled")]
    });
    expect(fs.existsSync(dir)).toBe(false);
    expect((await ggl(["window"], repo)).out).toContain("window: none has this repository open");
  });

  it("says that a window was passed over, as in a sandbox that hides its process", async () => {
    const repo = newRepo();
    await trust(repo);
    register(ID, { pid: await deadPid() });
    const { envelope } = await gglJson(["window", "status"], repo);
    expect(envelope.limits).toContainEqual(
      expect.stringMatching(/^1 window was passed over.*sandbox/)
    );
    // Of no interest once a window has the repository open.
    await openWindow({ repositories: () => [repo] });
    register(ID, { host: "elsewhere" });
    expect((await gglJson(["window", "status"], repo)).envelope.limits).toEqual([]);
  });

  it("names the window that has it open, and counts the others", async () => {
    const repo = newRepo();
    await trust(repo);
    await openWindow({ repositories: () => [repo] });
    await openWindow();
    const { envelope } = await gglJson(["window", "status"], repo);
    const data: WindowData = {
      windows: [{ version: "9.8.7", folders: [repo], worktree: true }],
      otherWindows: 1
    };
    expect(envelope).toMatchObject({ data, limits: [] });
    const { out } = await ggl(["window", "status", "--repo", repo], tempDir());
    expect(out).toContain(`window: Git Graph Libre 9.8.7\n  open: ${repo}`);
    expect(out).toContain("windows without this repository: 1");
  });

  it("counts a window as open even when no folder fits into its answer", async () => {
    const repo = newRepo();
    await trust(repo);
    await openWindow({ repositories: () => [`${repo}${"/.".repeat(MAX_MESSAGE_BYTES)}`] });
    const { envelope } = await gglJson(["window", "status"], repo);
    expect(envelope).toMatchObject({
      data: { windows: [{ version: "9.8.7", folders: [] }], otherWindows: 0 },
      limits: ["folders: 0 of 1 shown"]
    });
  });

  it("tells to reload a window that speaks an older version", async () => {
    const repo = newRepo();
    await trust(repo);
    register(ID, { protocol: PROTOCOL_VERSION - 1 });
    const { envelope } = await gglJson(["window", "status"], repo);
    expect(envelope.limits[0]).toMatch(/^1 window is registered by another version.*reload it/);
  });

  it("refuses another action, and a repository that is not trusted", async () => {
    const repo = newRepo();
    expect((await gglJson(["window", "close"], repo)).code).toBe(2);
    expect((await gglJson(["window", "status", "--command", "x"], repo)).code).toBe(2);
    expect((await gglJson(["window", "status", "--id", ID], repo)).code).toBe(2);
    expect((await gglJson(["window", "proposal"], repo)).code).toBe(2);
    expect((await gglJson(["window", "proposal", "--id", "../x"], repo)).code).toBe(2);
    await openWindow({ repositories: () => [repo] });
    expect((await gglJson(["window", "status"], repo)).code).toBe(3);
  });

  it("reaches the window from the built command in its own process", async () => {
    const bundle = path.join(tempDir(), "ggl.js");
    await esbuild.build({
      entryPoints: [path.resolve(__dirname, "../../../src/agent/cli.ts")],
      bundle: true,
      format: "cjs",
      platform: "node",
      target: "node20.18",
      outfile: bundle,
      logLevel: "silent"
    });
    const repo = newRepo();
    await trust(repo);
    await openWindow({ repositories: () => [repo] });
    const child = cp.spawn(process.execPath, [bundle, "window", "status", "--json"], { cwd: repo });
    let out = "";
    child.stdout.on("data", (chunk) => {
      out += String(chunk);
    });
    const [code] = await once(child, "close");
    expect(code).toBe(0);
    expect(JSON.parse(out).data.windows).toEqual([
      { version: "9.8.7", folders: [repo], worktree: true }
    ]);
    const { token, windowTokenHash } = registered().secrets;
    expect(out).not.toContain(token);
    expect(out).not.toContain(windowTokenHash);
  });
});
