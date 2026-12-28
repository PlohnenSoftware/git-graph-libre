// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * What `ggl` and an open VS Code window have in common: where a window leaves
 * its registration, and the messages, one JSON object to a line.
 *
 * 1. `ggl` sends the version and the window's token.
 * 2. The window answers with the version and its own token. Until `ggl` has
 *    seen it, the other side may be somebody who took over the pipe's name.
 * 3. `ggl` sends one request, and the window answers it and hangs up.
 *
 * Anything else closes the connection without a word. Messages are data: no
 * field is ever run, opened or put into an environment.
 */

import { createHash, timingSafeEqual } from "node:crypto";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";

import { configDir } from "../trust";

export const PROTOCOL_VERSION = 1;
/** How long one connection may take, for either side. */
export const CONNECTION_MS = 5000;
export const MAX_MESSAGE_BYTES = 16 * 1024;
export const MAX_FOLDERS = 20;

const FOLDER = "channel";
const ID_PATTERN = /^[0-9a-f]{16}$/;
const SECRET_PATTERN = /^[0-9a-f]{64}$/;
/** What fits into a socket address on macOS; Linux has four bytes more. */
const MAX_SOCKET_PATH_BYTES = 103;

export type Secrets = {
  /** What `ggl` has to show. */
  token: string;
  /**
   * The SHA-256 of what the window has to show. The token itself is written
   * nowhere, so reading the file is not enough to pose as the window.
   */
  windowTokenHash: string;
};

/**
 * What a window writes into its file. The first three fields keep their meaning
 * in every version. The file's name is also the pipe's or socket's, so that
 * nothing in the file can lead `ggl` elsewhere.
 */
export type Registration = Secrets & {
  protocol: number;
  /** A home folder can be shared between computers; process numbers are not. */
  host: string;
  pid: number;
};

export type StatusRequest = {
  request: "status";
  /** The canonical common Git folder, as on the trust list. */
  commonDir: string;
};

export type StatusAnswer = {
  /** The version of the extension in the window. */
  version: string;
  /**
   * The folders of the repository that the window knows: at most
   * {@link MAX_FOLDERS}, and only as many as fit into a message.
   */
  folders: string[];
  /** How many there are. The repository is open when it is not 0. */
  total: number;
};

// ---- Where windows register -------------------------------------------------

/**
 * On Windows the folder that does not roam: a token is of no use on another
 * computer. Elsewhere it lies beside the trust list, so that both sides find
 * the same one whatever they were started from.
 */
export function channelDir(
  env: NodeJS.ProcessEnv = process.env,
  platform: NodeJS.Platform = process.platform,
  home: string = os.homedir()
): string {
  if (platform !== "win32" || env.GGL_CONFIG_DIR) {
    return path.join(configDir(env, platform, home), FOLDER);
  }
  const local = env.LOCALAPPDATA || path.join(home, "AppData", "Local");
  return path.join(local, "git-graph-libre", FOLDER);
}

/** The pipe or socket of a window, or nothing when a socket's path is too long. */
export function channelAddress(
  dir: string,
  id: string,
  platform: NodeJS.Platform = process.platform
): string | null {
  if (platform === "win32") return `\\\\.\\pipe\\git-graph-libre-${id}`;
  const address = path.join(dir, `${id}.sock`);
  return Buffer.byteLength(address) <= MAX_SOCKET_PATH_BYTES ? address : null;
}

/**
 * Why the folder can't be used, or null when it is there and nobody else can
 * open it. Windows has no such modes: there the folder is as private as the
 * profile it is in.
 */
export function folderProblem(dir: string): string | null {
  const found = fs.lstatSync(dir);
  if (!found.isDirectory()) return `Not a folder of its own: ${dir}`;
  if (process.getuid === undefined) return null;
  if (found.uid !== process.getuid()) return `The folder belongs to somebody else: ${dir}`;
  if ((found.mode & 0o077) === 0) return null;
  return `Others can open the folder: ${dir}. Delete it and reload the VS Code window.`;
}

export type FoundWindow = {
  id: string;
  host: string;
  pid: number;
  /** Nothing for a window that speaks another version. */
  secrets: Secrets | null;
};

/** The windows registered in the folder. Damaged and unknown files are passed over. */
export function readRegistrations(dir: string): FoundWindow[] {
  return fs.readdirSync(dir).flatMap((name) => {
    const { name: id, ext } = path.parse(name);
    if (ext !== ".json" || !ID_PATTERN.test(id)) return [];
    const found = readRegistration(path.join(dir, name));
    return found === null ? [] : [{ id, ...found }];
  });
}

function readRegistration(file: string): Omit<FoundWindow, "id"> | null {
  let text: string;
  try {
    const found = fs.lstatSync(file);
    if (!found.isFile() || found.size > MAX_MESSAGE_BYTES) return null;
    text = fs.readFileSync(file, "utf8");
  } catch {
    return null;
  }
  const value = parseObject(text);
  if (value === null) return null;
  const { protocol, host, pid, token, windowTokenHash } = value;
  if (typeof protocol !== "number" || typeof host !== "string") return null;
  if (typeof pid !== "number" || !Number.isSafeInteger(pid) || pid <= 0) return null;
  if (protocol !== PROTOCOL_VERSION) return { host, pid, secrets: null };
  const complete = hasOnly(value, ["protocol", "host", "pid", "token", "windowTokenHash"]);
  if (!complete || !isSecret(token) || !isSecret(windowTokenHash)) return null;
  return { host, pid, secrets: { token, windowTokenHash } };
}

/**
 * What is known about the process with the number. `unknown` is one that may not
 * be looked at: of somebody else, or on Windows a window of this user that runs
 * as administrator.
 */
export function processState(pid: number): "running" | "gone" | "unknown" {
  try {
    process.kill(pid, 0);
    return "running";
  } catch (error: unknown) {
    return (error as NodeJS.ErrnoException).code === "ESRCH" ? "gone" : "unknown";
  }
}

// ---- Messages ---------------------------------------------------------------

type Fields = Record<string, unknown>;

function parseObject(text: string): Fields | null {
  try {
    const value: unknown = JSON.parse(text);
    return typeof value === "object" && value !== null && !Array.isArray(value)
      ? (value as Fields)
      : null;
  } catch {
    // The parser's message quotes the text, which may hold a token.
    return null;
  }
}

function hasOnly(value: Fields, names: readonly string[]): boolean {
  const given = Object.keys(value);
  return given.length === names.length && names.every((name) => Object.hasOwn(value, name));
}

function isSecret(value: unknown): value is string {
  return typeof value === "string" && SECRET_PATTERN.test(value);
}

function toLine(message: object): string | null {
  const line = `${JSON.stringify(message)}\n`;
  return Buffer.byteLength(line) <= MAX_MESSAGE_BYTES ? line : null;
}

/** One message as a line. Throws when it is too long to be read. */
export function encode(message: object): string {
  const line = toLine(message);
  if (line === null) throw new Error("The message is too long.");
  return line;
}

/** The answer to `status`, with as many of the folders as fit. */
export function encodeStatus(version: string, folders: readonly string[]): string {
  const total = folders.length;
  for (let shown = Math.min(total, MAX_FOLDERS); shown > 0; shown--) {
    const line = toLine({ version, folders: folders.slice(0, shown), total });
    if (line !== null) return line;
  }
  return encode({ version, folders: [], total });
}

export function greeting(token: string): string {
  return encode({ protocol: PROTOCOL_VERSION, token });
}

/** The token in the first message of either side. */
function greetedToken(line: string): string | null {
  const value = parseObject(line);
  if (value === null || !hasOnly(value, ["protocol", "token"])) return null;
  return value.protocol === PROTOCOL_VERSION && isSecret(value.token) ? value.token : null;
}

/** Both have 64 characters. The time it takes says nothing about where they differ. */
function sameSecret(given: string, expected: string): boolean {
  return timingSafeEqual(Buffer.from(given), Buffer.from(expected));
}

/** What a token of 256 random bits may be published as. */
export function hashToken(token: string): string {
  return createHash("sha256").update(token).digest("hex");
}

/** Whether the line is the greeting of a `ggl` that knows the window's file. */
export function isClientGreeting(line: string, secrets: Pick<Secrets, "token">): boolean {
  const token = greetedToken(line);
  return token !== null && sameSecret(token, secrets.token);
}

/** Whether the line is the greeting of the window that wrote the file. */
export function isWindowGreeting(line: string, secrets: Pick<Secrets, "windowTokenHash">): boolean {
  const token = greetedToken(line);
  return token !== null && sameSecret(hashToken(token), secrets.windowTokenHash);
}

export function parseRequest(line: string): StatusRequest | null {
  const value = parseObject(line);
  if (value === null || !hasOnly(value, ["request", "commonDir"])) return null;
  const { request, commonDir } = value;
  if (request !== "status" || typeof commonDir !== "string" || commonDir === "") return null;
  return { request, commonDir };
}

export function parseStatusAnswer(line: string): StatusAnswer | null {
  const value = parseObject(line);
  if (value === null || !hasOnly(value, ["version", "folders", "total"])) return null;
  const { version, folders, total } = value;
  const valid =
    typeof version === "string" &&
    Array.isArray(folders) &&
    folders.length <= MAX_FOLDERS &&
    folders.every((folder) => typeof folder === "string") &&
    Number.isSafeInteger(total) &&
    (total as number) >= folders.length;
  return valid ? (value as StatusAnswer) : null;
}

/** Splits what arrives into lines and never holds more than one message's limit. */
export function lineReader(
  onLine: (line: string) => void,
  onTooLong: () => void
): (chunk: Buffer) => void {
  let rest: Buffer = Buffer.alloc(0);
  return (chunk) => {
    let start = 0;
    for (let end = chunk.indexOf(10); end !== -1; end = chunk.indexOf(10, start)) {
      const line = Buffer.concat([rest, chunk.subarray(start, end)]);
      rest = Buffer.alloc(0);
      start = end + 1;
      if (line.length >= MAX_MESSAGE_BYTES) {
        onTooLong();
        return;
      }
      onLine(line.toString("utf8"));
    }
    rest = Buffer.concat([rest, chunk.subarray(start)]);
    if (rest.length < MAX_MESSAGE_BYTES) return;
    rest = Buffer.alloc(0);
    onTooLong();
  };
}
