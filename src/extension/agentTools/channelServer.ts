// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * The window's side of the channel from `ggl`: a named pipe on Windows, a Unix
 * socket elsewhere. It answers `window status` and changes nothing. Whom it
 * protects against, and whom not, is on the page of slice AT17.
 */

import { randomBytes } from "node:crypto";
import * as fs from "node:fs";
import * as net from "node:net";
import * as os from "node:os";
import * as path from "node:path";

import {
  CONNECTION_MS,
  channelAddress,
  channelDir,
  encodeStatus,
  folderProblem,
  greeting,
  hashToken,
  isClientGreeting,
  lineReader,
  PROTOCOL_VERSION,
  parseRequest,
  processState,
  type Registration,
  readRegistrations,
  type StatusRequest
} from "@/agent/channel/protocol";
import { isTrusted } from "@/agent/trust";
import { canonicalizePath } from "@/backend/utils/git";
import { resolveGitDirs } from "@/backend/utils/gitDirs";

export const MAX_CONNECTIONS = 8;
/** Requests taken in {@link REQUESTS_MS}; each one reads the file system. */
export const MAX_REQUESTS = 20;
export const REQUESTS_MS = 10_000;

export type WindowChannelDeps = {
  extensionVersion: string;
  enabled: () => boolean;
  workspaceTrusted: () => boolean;
  /** Folders of the repositories this window knows. */
  repositories: () => string[];
  log: (line: string) => void;
  dir?: string;
  connectionMs?: number;
};

type Listening = { server: net.Server; sockets: Set<net.Socket>; file: string };

/** Creates the folder for this user only, and refuses one that somebody else can open. */
function prepareFolder(dir: string): void {
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  const problem = folderProblem(dir);
  if (problem !== null) throw new Error(problem);
}

/** Removes what windows of this computer left behind when they crashed. */
function removeLeftovers(dir: string): void {
  for (const { id, host, pid } of readRegistrations(dir)) {
    if (host !== os.hostname() || processState(pid) !== "gone") continue;
    try {
      fs.rmSync(path.join(dir, `${id}.sock`), { force: true });
      fs.rmSync(path.join(dir, `${id}.json`), { force: true });
    } catch {
      // Another window is removing it too, or a program holds it open. What is
      // left is tried again by the next window, and must not stop this one.
    }
  }
}

/** Fails when the name is taken. */
function listen(server: net.Server, address: string): Promise<void> {
  return new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(address, () => {
      server.off("error", reject);
      resolve();
    });
  });
}

/** The common Git folder of a known repository, or null when its files contradict each other. */
async function commonDirOf(repo: string): Promise<string | null> {
  const found = resolveGitDirs(path.resolve(repo));
  const gitDir = await canonicalizePath(found.gitDir);
  const commonDir = await canonicalizePath(found.commonDir);
  // As in `resolveRepo`: a folder can't borrow the trust of a repository it only names.
  const belongs = gitDir === commonDir || path.posix.dirname(gitDir) === `${commonDir}/worktrees`;
  return belongs ? commonDir : null;
}

/** What the connections of one listening window share. */
type Service = {
  token: string;
  /** Sent only to a client that has shown the token, and never written down. */
  windowToken: string;
  connectionMs: number;
  /** Notes why a connection was closed. Never gets what the client sent. */
  report: (reason: string) => void;
  /** Whether one more request fits into the rate. */
  hasTurn: () => boolean;
  /** The answer's line, or null for a repository that must not be asked about. */
  answer: (request: StatusRequest) => Promise<string | null>;
};

function createReporter(log: (line: string) => void): Service["report"] {
  // Each reason once, so that no client can fill the log.
  const reported = new Set<string>();
  return (reason) => {
    if (reported.has(reason)) return;
    reported.add(reason);
    log(`[agentTools] window channel closed a connection: ${reason}`);
  };
}

function createRate(): Service["hasTurn"] {
  let taken: number[] = [];
  return () => {
    const now = Date.now();
    taken = taken.filter((time) => now - time < REQUESTS_MS);
    if (taken.length >= MAX_REQUESTS) return false;
    taken.push(now);
    return true;
  };
}

/** Serves one connection: a greeting from each side, one request, one answer. */
function serve(socket: net.Socket, service: Service): void {
  let step: "greeting" | "request" | "done" = "greeting";

  const refuse = (reason: string) => {
    if (socket.destroyed) return;
    service.report(reason);
    socket.destroy();
  };

  const answer = async (line: string) => {
    const request = parseRequest(line);
    if (request === null) return refuse("unknown request");
    if (!service.hasTurn()) return refuse("too many requests");
    const message = await service.answer(request);
    if (message === null) return refuse("repository not trusted");
    if (!socket.destroyed) socket.end(message);
  };

  const receive = (line: string) => {
    if (socket.destroyed) return;
    if (step === "greeting") {
      if (!isClientGreeting(line, service)) return refuse("no or wrong token");
      step = "request";
      socket.write(greeting(service.windowToken));
      return;
    }
    if (step === "done") return refuse("more than one request");
    step = "done";
    answer(line).catch(() => refuse("no answer"));
  };

  const read = lineReader(receive, () => refuse("message too long"));
  const timer = setTimeout(refuse, service.connectionMs, "too slow");
  socket.on("data", read);
  socket.on("error", () => socket.destroy());
  socket.on("close", () => clearTimeout(timer));
}

export function createWindowChannel(deps: WindowChannelDeps) {
  let listening: Listening | undefined;
  let disposed = false;
  let queue: Promise<void> = Promise.resolve();

  const allowed = () => !disposed && deps.enabled() && deps.workspaceTrusted();

  async function answer({ commonDir }: StatusRequest): Promise<string | null> {
    if (!allowed() || !isTrusted(commonDir)) return null;
    const known = deps.repositories();
    const commonDirs = await Promise.all(known.map(commonDirOf));
    const folders = known.filter((_repo, index) => commonDirs[index] === commonDir);
    return encodeStatus(deps.extensionVersion, folders);
  }

  function stop(): void {
    if (listening === undefined) return;
    const { server, sockets, file } = listening;
    listening = undefined;
    // First of all nothing listens any more. This also removes the socket's file.
    server.close();
    for (const socket of sockets) socket.destroy();
    try {
      fs.rmSync(file, { force: true });
    } catch (error: unknown) {
      // Without a listener the file leads nowhere.
      deps.log(`[agentTools] window channel could not delete its file: ${String(error)}`);
    }
  }

  async function start(): Promise<void> {
    const dir = deps.dir ?? channelDir();
    prepareFolder(dir);
    removeLeftovers(dir);
    const id = randomBytes(8).toString("hex");
    const address = channelAddress(dir, id);
    if (address === null) throw new Error(`The path is too long for a socket: ${dir}`);
    const service: Service = {
      token: randomBytes(32).toString("hex"),
      windowToken: randomBytes(32).toString("hex"),
      connectionMs: deps.connectionMs ?? CONNECTION_MS,
      report: createReporter(deps.log),
      hasTurn: createRate(),
      answer
    };
    const sockets = new Set<net.Socket>();
    const server = net.createServer((socket) => {
      sockets.add(socket);
      socket.once("close", () => sockets.delete(socket));
      serve(socket, service);
    });
    server.maxConnections = MAX_CONNECTIONS;
    await listen(server, address);
    listening = { server, sockets, file: path.join(dir, `${id}.json`) };
    server.on("error", (error) => {
      deps.log(`[agentTools] window channel stopped: ${error.message}`);
      stop();
    });
    if (!allowed()) return stop();
    try {
      if (process.platform !== "win32") fs.chmodSync(address, 0o600);
      // Made known only now that the name is ours.
      const registration: Registration = {
        protocol: PROTOCOL_VERSION,
        host: os.hostname(),
        pid: process.pid,
        token: service.token,
        windowTokenHash: hashToken(service.windowToken)
      };
      const content = `${JSON.stringify(registration)}\n`;
      fs.writeFileSync(listening.file, content, { mode: 0o600, flag: "wx" });
    } catch (error: unknown) {
      stop();
      throw error;
    }
  }

  async function apply(): Promise<void> {
    if (!allowed()) stop();
    else if (listening === undefined) await start();
  }

  return {
    /** Listens, or stops, as the setting and the workspace's trust say. */
    sync(): Promise<void> {
      queue = queue.then(apply).catch((error: unknown) => {
        deps.log(`[agentTools] window channel is off: ${String(error)}`);
      });
      return queue;
    },
    dispose(): void {
      disposed = true;
      stop();
    }
  };
}
