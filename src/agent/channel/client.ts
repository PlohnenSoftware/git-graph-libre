// SPDX-License-Identifier: AGPL-3.0-or-later

import * as fs from "node:fs";
import * as net from "node:net";
import * as os from "node:os";

import { AgentError } from "../envelope";
import {
  type CheckpointRequest,
  CONNECTION_MS,
  channelAddress,
  channelDir,
  encode,
  folderProblem,
  greeting,
  isWindowGreeting,
  lineReader,
  MAX_REQUEST_BYTES,
  type OutcomeAnswer,
  type OutcomeRequest,
  PROPOSAL_MS,
  type ProposeCommitRequest,
  type ProposeRequest,
  parseOutcomeAnswer,
  parseRefusal,
  parseShownAnswer,
  parseStatusAnswer,
  processState,
  type Refused,
  readRegistrations,
  type Secrets,
  type ShownAnswer,
  type StatusAnswer,
  type StatusRequest
} from "./protocol";

/** Windows asked at the same time, for one answer. */
export const MAX_WINDOWS = 16;

/** `silent`: something listens, but gave no valid answer. `nobody`: nothing listens. */
export type Reply<Answer> = Answer | Refused | "silent" | "nobody";

export type Survey<Answer> = {
  /** Which window gave which answer. */
  answers: { window: string; answer: Answer }[];
  refused: Refused[];
  silent: number;
  /** Registered by a version with other messages. */
  otherVersion: number;
  notAsked: number;
  /**
   * Registered, but crashed or out of reach: of another computer, or with a
   * process that can't be seen from here.
   */
  passedOver: number;
};

/** What connecting to a pipe or socket says when nothing listens there. */
const NOBODY_LISTENS: readonly (string | undefined)[] = ["ENOENT", "ECONNREFUSED"];

type Question<Answer> = {
  /** The request, encoded: one that is too long fails before anything is sent. */
  line: string;
  parse: (line: string) => Answer | null;
  timeoutMs: number;
};

/** One connection: nothing about a repository is sent before the window has shown its token. */
function askWindow<Answer extends object>(
  address: string,
  secrets: Secrets,
  { line: request, parse, timeoutMs }: Question<Answer>
): Promise<Reply<Answer>> {
  return new Promise((resolve) => {
    const socket = net.createConnection(address);
    const finish = (reply: Reply<Answer>) => {
      clearTimeout(timer);
      socket.destroy();
      resolve(reply);
    };
    const timer = setTimeout(finish, timeoutMs, "silent");
    let proven = false;
    const read = lineReader(
      (line) => {
        if (socket.destroyed) return;
        if (proven) {
          const refused = parseRefusal(line);
          finish(refused === null ? (parse(line) ?? "silent") : { refused });
        } else if (isWindowGreeting(line, secrets)) {
          proven = true;
          socket.write(request);
        } else {
          finish("silent");
        }
      },
      () => finish("silent")
    );
    socket.on("data", read);
    socket.on("error", (error: NodeJS.ErrnoException) =>
      finish(NOBODY_LISTENS.includes(error.code) ? "nobody" : "silent")
    );
    socket.on("close", () => finish("silent"));
    socket.once("connect", () => socket.write(greeting(secrets.token)));
  });
}

/** Asks every open window of this user on this computer. Writes and removes nothing. */
async function survey<Answer extends object>(
  question: Question<Answer>,
  dir: string
): Promise<Survey<Answer>> {
  if (!fs.existsSync(dir)) {
    return { answers: [], refused: [], silent: 0, otherVersion: 0, notAsked: 0, passedOver: 0 };
  }
  const problem = folderProblem(dir);
  if (problem !== null) throw new AgentError("failed", problem);

  const registered = readRegistrations(dir);
  const running = registered.filter(
    ({ host, pid }) => host === os.hostname() && processState(pid) === "running"
  );
  const known = running.flatMap(({ id, secrets }) => (secrets === null ? [] : [{ id, secrets }]));
  const replies = await Promise.all(
    known.slice(0, MAX_WINDOWS).map(async ({ id, secrets }) => {
      const address = channelAddress(dir, id);
      const reply = address === null ? "nobody" : await askWindow(address, secrets, question);
      return { window: id, reply };
    })
  );
  const found: Survey<Answer> = {
    answers: [],
    refused: [],
    silent: 0,
    otherVersion: running.length - known.length,
    notAsked: known.length - replies.length,
    passedOver: registered.length - running.length
  };
  for (const { window, reply } of replies) {
    if (reply === "silent") found.silent++;
    else if (reply === "nobody") found.passedOver++;
    else if ("refused" in reply) found.refused.push(reply);
    else found.answers.push({ window, answer: reply });
  }
  return found;
}

/** Which windows have the repository open, and which of them the worktree. */
export function askWindows(
  request: StatusRequest,
  dir: string = channelDir(),
  timeoutMs: number = CONNECTION_MS
): Promise<Survey<StatusAnswer>> {
  return survey({ line: encode(request), parse: parseStatusAnswer, timeoutMs }, dir);
}

/** What became of a proposal. Only the window that showed it knows. */
export function askOutcome(
  request: OutcomeRequest,
  dir: string = channelDir(),
  timeoutMs: number = CONNECTION_MS
): Promise<Survey<OutcomeAnswer>> {
  return survey({ line: encode(request), parse: parseOutcomeAnswer, timeoutMs }, dir);
}

/** Sends a proposal to the one window that a survey found. */
export async function sendProposal(
  window: string,
  request: ProposeRequest | CheckpointRequest,
  dir: string = channelDir(),
  timeoutMs: number = PROPOSAL_MS
): Promise<Reply<ShownAnswer>> {
  const line = encode(request, MAX_REQUEST_BYTES);
  const secrets = readRegistrations(dir).find(({ id }) => id === window)?.secrets;
  const address = channelAddress(dir, window);
  if (!secrets || address === null) return "nobody";
  return askWindow(address, secrets, { line, parse: parseShownAnswer, timeoutMs });
}

/** Sends a proposed commit to the one window that a survey found. */
export async function sendCommitProposal(
  window: string,
  request: ProposeCommitRequest,
  dir: string = channelDir(),
  timeoutMs: number = PROPOSAL_MS
): Promise<Reply<ShownAnswer>> {
  const line = encode(request, MAX_REQUEST_BYTES);
  const secrets = readRegistrations(dir).find(({ id }) => id === window)?.secrets;
  const address = channelAddress(dir, window);
  if (!secrets || address === null) return "nobody";
  return askWindow(address, secrets, { line, parse: parseShownAnswer, timeoutMs });
}
