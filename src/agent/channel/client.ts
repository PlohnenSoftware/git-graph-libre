// SPDX-License-Identifier: AGPL-3.0-or-later

import * as fs from "node:fs";
import * as net from "node:net";
import * as os from "node:os";

import { AgentError } from "../envelope";
import {
  CONNECTION_MS,
  channelAddress,
  channelDir,
  encode,
  folderProblem,
  greeting,
  isWindowGreeting,
  lineReader,
  parseStatusAnswer,
  processState,
  readRegistrations,
  type Secrets,
  type StatusAnswer,
  type StatusRequest
} from "./protocol";

/** Windows asked at the same time, for one answer. */
export const MAX_WINDOWS = 16;

export type Survey = {
  answers: StatusAnswer[];
  /** Something listens, but gave no valid answer. */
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

type Reply = StatusAnswer | "silent" | "nobody";

/** What connecting to a pipe or socket says when nothing listens there. */
const NOBODY_LISTENS: readonly (string | undefined)[] = ["ENOENT", "ECONNREFUSED"];

/** One connection: nothing about a repository is sent before the window has shown its token. */
function askWindow(
  address: string,
  secrets: Secrets,
  request: StatusRequest,
  timeoutMs: number
): Promise<Reply> {
  return new Promise((resolve) => {
    const socket = net.createConnection(address);
    const finish = (reply: Reply) => {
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
          finish(parseStatusAnswer(line) ?? "silent");
        } else if (isWindowGreeting(line, secrets)) {
          proven = true;
          socket.write(encode(request));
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
export async function askWindows(
  request: StatusRequest,
  dir: string = channelDir(),
  timeoutMs: number = CONNECTION_MS
): Promise<Survey> {
  if (!fs.existsSync(dir)) {
    return { answers: [], silent: 0, otherVersion: 0, notAsked: 0, passedOver: 0 };
  }
  const problem = folderProblem(dir);
  if (problem !== null) throw new AgentError("failed", problem);

  const registered = readRegistrations(dir);
  const running = registered.filter(
    ({ host, pid }) => host === os.hostname() && processState(pid) === "running"
  );
  const known = running.flatMap(({ id, secrets }) => (secrets === null ? [] : [{ id, secrets }]));
  const replies = await Promise.all(
    known.slice(0, MAX_WINDOWS).map(({ id, secrets }): Reply | Promise<Reply> => {
      const address = channelAddress(dir, id);
      return address === null ? "nobody" : askWindow(address, secrets, request, timeoutMs);
    })
  );
  const count = (kind: Reply) => replies.filter((reply) => reply === kind).length;
  return {
    answers: replies.filter((reply) => typeof reply === "object"),
    silent: count("silent"),
    otherVersion: running.length - known.length,
    notAsked: known.length - replies.length,
    passedOver: registered.length - running.length + count("nobody")
  };
}
