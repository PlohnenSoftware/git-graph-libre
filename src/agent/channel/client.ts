// SPDX-License-Identifier: AGPL-3.0-or-later

import * as fs from "node:fs";
import * as net from "node:net";

import { AgentError } from "../envelope";
import {
  CONNECTION_MS,
  channelAddress,
  channelDir,
  encode,
  folderProblem,
  greeting,
  isGreeting,
  isRunning,
  lineReader,
  parseStatusAnswer,
  readRegistrations,
  type Secrets,
  type StatusAnswer,
  type StatusRequest
} from "./protocol";

/** Windows asked at the same time, for one answer. */
export const MAX_WINDOWS = 16;

export type Survey = {
  answers: StatusAnswer[];
  /** Registered and running, but gave no valid answer. */
  silent: number;
  /** Registered by a version with other messages. */
  otherVersion: number;
  notAsked: number;
};

/** One connection: nothing about a repository is sent before the window has shown its token. */
function askWindow(
  address: string,
  secrets: Secrets,
  request: StatusRequest,
  timeoutMs: number
): Promise<StatusAnswer | null> {
  return new Promise((resolve) => {
    const socket = net.createConnection(address);
    const finish = (answer: StatusAnswer | null) => {
      clearTimeout(timer);
      socket.destroy();
      resolve(answer);
    };
    const timer = setTimeout(finish, timeoutMs, null);
    let proven = false;
    const read = lineReader(
      (line) => {
        if (socket.destroyed) return;
        if (proven) {
          finish(parseStatusAnswer(line));
        } else if (isGreeting(line, secrets.windowToken)) {
          proven = true;
          socket.write(encode(request));
        } else {
          finish(null);
        }
      },
      () => finish(null)
    );
    socket.on("data", read);
    socket.on("error", () => finish(null));
    socket.on("close", () => finish(null));
    socket.once("connect", () => socket.write(greeting(secrets.token)));
  });
}

/** Asks every open window of this user on this computer. Writes and removes nothing. */
export async function askWindows(
  request: StatusRequest,
  dir: string = channelDir(),
  timeoutMs: number = CONNECTION_MS
): Promise<Survey> {
  const survey: Survey = { answers: [], silent: 0, otherVersion: 0, notAsked: 0 };
  if (!fs.existsSync(dir)) return survey;
  const problem = folderProblem(dir);
  if (problem !== null) throw new AgentError("failed", problem);

  const running = readRegistrations(dir).filter(({ pid }) => isRunning(pid));
  const known = running.flatMap(({ id, secrets }) => (secrets === null ? [] : [{ id, secrets }]));
  survey.otherVersion = running.length - known.length;
  survey.notAsked = Math.max(0, known.length - MAX_WINDOWS);
  const answers = await Promise.all(
    known.slice(0, MAX_WINDOWS).map(({ id, secrets }) => {
      const address = channelAddress(dir, id);
      return address === null ? null : askWindow(address, secrets, request, timeoutMs);
    })
  );
  survey.answers = answers.filter((answer) => answer !== null);
  survey.silent = answers.length - survey.answers.length;
  return survey;
}
