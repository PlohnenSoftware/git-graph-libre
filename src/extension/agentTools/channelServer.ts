// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * The window's side of the channel from `ggl`: a named pipe on Windows, a Unix
 * socket elsewhere. It answers `window status` and hands a proposed rebase to
 * `proposals.ts` and a checkpoint to `checkpointDialog.ts`, which show it to a
 * person; it runs nothing itself. Whom it protects against, and whom not, is on
 * the page of slice AT17.
 */

import { randomBytes } from "node:crypto";
import * as fs from "node:fs";
import * as net from "node:net";
import * as os from "node:os";
import * as path from "node:path";

import {
  type ChannelRequest,
  type CheckpointRequest,
  CONNECTION_MS,
  channelAddress,
  channelDir,
  encode,
  encodeStatus,
  folderProblem,
  greeting,
  hashToken,
  isClientGreeting,
  lineReader,
  MAX_MESSAGE_BYTES,
  MAX_REQUEST_BYTES,
  type OutcomeAnswer,
  type OutcomeRequest,
  PROPOSAL_MS,
  PROTOCOL_VERSION,
  parseRequest,
  processState,
  type Refusal,
  type Refused,
  type Registration,
  readRegistrations,
  type ShownAnswer,
  type StatusRequest
} from "@/agent/channel/protocol";
import type { CommitProposal, RebaseProposal } from "@/agent/proposal";
import { isTrusted } from "@/agent/trust";

import { foldersOf } from "./worktreeFolders";

export const MAX_CONNECTIONS = 8;
/** Requests taken in {@link REQUESTS_MS}; each one reads the file system. */
export const MAX_REQUESTS = 20;
export const REQUESTS_MS = 10_000;

/** What takes the proposals; see `proposals.ts`. */
export type ProposalDesk = {
  /** Answers once the plan is on the screen, or won't be. `hungUp` says that nobody waits any more. */
  propose: (proposal: RebaseProposal, hungUp: () => boolean) => Promise<ShownAnswer | Refused>;
  proposeCommit: (
    proposal: CommitProposal,
    hungUp: () => boolean
  ) => Promise<ShownAnswer | Refused>;
  outcome: (request: OutcomeRequest) => OutcomeAnswer | Refused;
};

/** What takes the requests for a checkpoint; see `checkpointDialog.ts`. */
export type CheckpointDesk = {
  /** Answers once the person has been told, or won't be. */
  propose: (request: CheckpointRequest, hungUp: () => boolean) => Promise<ShownAnswer | Refused>;
  outcome: (request: OutcomeRequest) => OutcomeAnswer | Refused;
};

export type WindowChannelDeps = {
  extensionVersion: string;
  enabled: () => boolean;
  workspaceTrusted: () => boolean;
  /** Folders of the repositories this window knows. */
  repositories: () => string[];
  proposals: ProposalDesk;
  checkpoints: CheckpointDesk;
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
  /** The answer's line, or why there is none. */
  answer: (request: ChannelRequest, hungUp: () => boolean) => Promise<string | Refused>;
};

/** Refusals whose word says too little in the log. */
const LOGGED_AS: Partial<Record<Refusal, string>> = {
  request: "unknown request",
  rate: "too many requests",
  size: "message too long",
  trust: "repository not trusted"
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
  let step: "greeting" | "request" | "answer" | "over" = "greeting";

  /** Without a word: for whoever has not shown the token, or breaks the rules after it. */
  const close = (reason: string) => {
    if (socket.destroyed) return;
    service.report(reason);
    socket.destroy();
  };

  const refuse = (refused: Refusal) => {
    step = "over";
    service.report(LOGGED_AS[refused] ?? refused);
    if (!socket.destroyed) socket.end(encode({ refused } satisfies Refused));
  };

  const answer = async (line: string) => {
    const request = parseRequest(line);
    if (request === null) return refuse("request");
    if (!service.hasTurn()) return refuse("rate");
    if (request.request !== "status" && request.request !== "proposal") {
      clearTimeout(timer);
      timer = setTimeout(close, PROPOSAL_MS, "too slow");
    }
    const message = await service.answer(request, () => socket.destroyed);
    if (typeof message !== "string") return refuse(message.refused);
    if (!socket.destroyed) socket.end(message);
  };

  const receive = (line: string) => {
    if (socket.destroyed || step === "over") return;
    if (step === "greeting") {
      if (!isClientGreeting(line, service)) return close("no or wrong token");
      step = "request";
      socket.write(greeting(service.windowToken));
      return;
    }
    if (step === "answer") return close("more than one request");
    step = "answer";
    answer(line).catch(() => close("no answer"));
  };

  const tooLong = () => {
    if (step === "request") refuse("size");
    // What still arrives after a refusal is read and thrown away.
    else if (step !== "over") close("message too long");
  };

  const read = lineReader(receive, tooLong, () =>
    step === "greeting" ? MAX_MESSAGE_BYTES : MAX_REQUEST_BYTES
  );
  let timer = setTimeout(close, service.connectionMs, "too slow");
  socket.on("data", read);
  socket.on("error", () => socket.destroy());
  socket.on("close", () => clearTimeout(timer));
}

export function createWindowChannel(deps: WindowChannelDeps) {
  let listening: Listening | undefined;
  let disposed = false;
  let queue: Promise<void> = Promise.resolve();

  const allowed = () => !disposed && deps.enabled() && deps.workspaceTrusted();

  async function status({ commonDir, worktree }: StatusRequest): Promise<string> {
    const known = deps.repositories();
    const found = await Promise.all(known.map(foldersOf));
    const open = known.filter((_repo, index) => found[index]?.commonDir === commonDir);
    const same = found.some((one) => one?.commonDir === commonDir && one.root === worktree);
    return encodeStatus(deps.extensionVersion, open, same);
  }

  async function answer(request: ChannelRequest, hungUp: () => boolean): Promise<string | Refused> {
    if (!allowed() || !isTrusted(request.commonDir)) return { refused: "trust" };
    if (request.request === "status") return status(request);
    const found = await proposed(request, hungUp);
    return "refused" in found ? found : encode(found);
  }

  function proposed(
    request: Exclude<ChannelRequest, StatusRequest>,
    hungUp: () => boolean
  ): Promise<ShownAnswer | Refused> | OutcomeAnswer | Refused {
    switch (request.request) {
      case "proposal": {
        const found = deps.proposals.outcome(request);
        return "refused" in found ? deps.checkpoints.outcome(request) : found;
      }
      case "propose-rebase": {
        const { request: _kind, ...proposal } = request;
        return deps.proposals.propose(proposal, hungUp);
      }
      case "propose-commit": {
        const { request: _kind, ...proposal } = request;
        return deps.proposals.proposeCommit(proposal, hungUp);
      }
      default:
        return deps.checkpoints.propose(request, hungUp);
    }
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
