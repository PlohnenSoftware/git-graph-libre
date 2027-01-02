// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * What `ggl` and an open VS Code window have in common: where a window leaves
 * its registration, and the messages, one JSON object to a line.
 *
 * 1. `ggl` sends the version and the window's token.
 * 2. The window answers with the version and its own token. Until `ggl` has
 *    seen it, the other side may be somebody who took over the pipe's name.
 * 3. `ggl` sends one request, and the window answers it, or says why it won't,
 *    and hangs up. It never waits for a person.
 *
 * Until `ggl` has shown the token, anything else closes the connection without a
 * word. Messages are data: no field is ever run, opened or put into an
 * environment.
 */

import { createHash, timingSafeEqual } from "node:crypto";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";

import { CHECKPOINT_REFUSALS, isCheckpointId, isLabel } from "@/backend/checkpoint/format";

import { AgentError } from "../envelope";
import {
  type CommitProposal,
  isFullHash,
  isFullRef,
  parseCommitMessage,
  parseEntries,
  parseProposalFiles,
  type RebaseProposal
} from "../proposal";
import { configDir } from "../trust";

export const PROTOCOL_VERSION = 3;
/** How long one connection may take, for either side. */
export const CONNECTION_MS = 5000;
/** The same with a proposal: the window reads Git and may have to open the graph. */
export const PROPOSAL_MS = 20_000;
export const MAX_MESSAGE_BYTES = 16 * 1024;
/** A request, once the token was right: a rebase plan, or a commit's hunks. */
export const MAX_REQUEST_BYTES = 768 * 1024;
export const MAX_FOLDERS = 20;

const FOLDER = "channel";
const WORD_PATTERN = /^[a-z]{1,20}$/i;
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
  /** The canonical top folder of the worktree that is asked about. */
  worktree: string;
};

export type ProposeRequest = { request: "propose-rebase" } & RebaseProposal;

/** Asks for a dialog that saves a checkpoint, or restores one. Nothing happens before a click. */
export type CheckpointRequest = { commonDir: string; worktree: string } & (
  | { request: "save-checkpoint"; label: string | null }
  | { request: "restore-checkpoint"; id: string }
);
export type ProposeCommitRequest = { request: "propose-commit" } & CommitProposal;

/** What became of a proposal. Reads the window's memory and nothing else. */
export type OutcomeRequest = { request: "proposal"; commonDir: string; id: string };

export type ChannelRequest =
  StatusRequest | ProposeRequest | ProposeCommitRequest | CheckpointRequest | OutcomeRequest;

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
  /** Whether the worktree itself is among them. */
  worktree: boolean;
};

/** The plan is on the screen. It says nothing about what the person will do. */
export type ShownAnswer = {
  id: string;
  /** Start waits until the person decides what happens to them. */
  uncommittedChanges: boolean;
};

export const PROPOSAL_STATES = [
  "shown",
  "closed",
  "withdrawn",
  "refused",
  "started",
  "completed",
  "autostashConflict",
  "stopped",
  "failed"
] as const;
export type ProposalState = (typeof PROPOSAL_STATES)[number];

export type OutcomeAnswer = {
  state: ProposalState;
  /** Why the window refused the person's click, as a word; see `proposals.ts`. */
  reason: string | null;
  /** Whether the person changed the plan before starting it. */
  edited: boolean;
  /** The commit a commit proposal made; null for a rebase and before one. */
  commit: string | null;
};

/**
 * Why a window won't answer a request, sent only after the right token:
 *
 * - `request`: not a request it knows, or fields that don't belong there
 * - `rate`, `size`: too many, or too long
 * - `trust`: not on the trust list, or the agent tools are being turned off
 * - `policy`: the safety policy forbids the step, or could not be read
 * - `worktree`: the window doesn't have it open
 * - `busy`: a dialog is open, or another proposal is not settled
 * - `pause`: the person has just closed one, or has seen many
 * - `changed`: HEAD, the branch or the base is not what the plan was made for
 * - `operation`: a rebase, merge, cherry-pick or revert is in progress
 * - `elsewhere`: the branch is also checked out in another worktree
 * - `staged`: a file of the proposed commit already holds staged work
 * - `hooks`: other work is staged, and commit hooks would run with a temporary index
 * - `plan`: it doesn't fit the commits
 * - `failed`: the window could not read the repository
 * - `display`: the graph could not show it
 * - `unknown`: no such proposal
 * - {@link CHECKPOINT_REFUSALS}: only for a checkpoint
 */
export const REFUSALS = [
  "request",
  "rate",
  "size",
  "trust",
  "policy",
  "worktree",
  "busy",
  "pause",
  "changed",
  "operation",
  "elsewhere",
  "staged",
  "hooks",
  "plan",
  "failed",
  "display",
  "unknown",
  "unsaved",
  ...CHECKPOINT_REFUSALS
] as const;
export type Refusal = (typeof REFUSALS)[number];
export type Refused = { refused: Refusal };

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

function toLine(message: object, limit: number): string | null {
  const line = `${JSON.stringify(message)}\n`;
  return Buffer.byteLength(line) <= limit ? line : null;
}

/** One message as a line. Throws when it is too long to be read. */
export function encode(message: object, limit: number = MAX_MESSAGE_BYTES): string {
  const line = toLine(message, limit);
  if (line === null) {
    throw new AgentError("bad_input", `The message is longer than ${limit / 1024} KiB.`);
  }
  return line;
}

/** The answer to `status`, with as many of the folders as fit. */
export function encodeStatus(
  version: string,
  folders: readonly string[],
  worktree: boolean
): string {
  const total = folders.length;
  for (let shown = Math.min(total, MAX_FOLDERS); shown > 0; shown--) {
    const answer = { version, folders: folders.slice(0, shown), total, worktree };
    const line = toLine(answer, MAX_MESSAGE_BYTES);
    if (line !== null) return line;
  }
  return encode({ version, folders: [], total, worktree });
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

function isText(value: unknown): value is string {
  return typeof value === "string" && value !== "";
}

export function isProposalId(value: unknown): value is string {
  return typeof value === "string" && ID_PATTERN.test(value);
}

function parseProposal(value: Fields): ProposeRequest | null {
  const names = ["commonDir", "worktree", "head", "branch", "base", "baseRef", "entries"];
  if (!hasOnly(value, ["request", ...names])) return null;
  const { commonDir, worktree, head, branch, base, baseRef } = value;
  if (!isText(commonDir) || !isText(worktree) || !isFullHash(head)) return null;
  if (branch !== null && !isFullRef(branch)) return null;
  if (base !== null && !isFullHash(base)) return null;
  if (baseRef !== null && (base === null || !isFullRef(baseRef))) return null;
  const entries = parseEntries(value.entries);
  if (typeof entries === "string") return null;
  return { request: "propose-rebase", commonDir, worktree, head, branch, base, baseRef, entries };
}

function parseCommitProposal(value: Fields): ProposeCommitRequest | null {
  const names = ["commonDir", "worktree", "head", "branch", "message", "files"];
  if (!hasOnly(value, ["request", ...names])) return null;
  const { commonDir, worktree, head, branch } = value;
  if (!isText(commonDir) || !isText(worktree)) return null;
  if (head !== null && !isFullHash(head)) return null;
  if (branch !== null && !isFullRef(branch)) return null;
  const message = parseCommitMessage(value.message);
  if (message === null) return null;
  const files = parseProposalFiles(value.files);
  if (typeof files === "string") return null;
  return { request: "propose-commit", commonDir, worktree, head, branch, message, files };
}

function parseCheckpointRequest(value: Fields): CheckpointRequest | null {
  const { request, commonDir, worktree, label, id } = value;
  if (!isText(commonDir) || !isText(worktree)) return null;
  if (request === "save-checkpoint") {
    const known = hasOnly(value, ["request", "commonDir", "worktree", "label"]);
    if (!known || (label !== null && !isLabel(label))) return null;
    return { request, commonDir, worktree, label };
  }
  const known = hasOnly(value, ["request", "commonDir", "worktree", "id"]);
  if (!known || !isCheckpointId(id)) return null;
  return { request: "restore-checkpoint", commonDir, worktree, id };
}

export function parseRequest(line: string): ChannelRequest | null {
  const value = parseObject(line);
  if (value === null) return null;
  const { request, commonDir, worktree, id } = value;
  switch (request) {
    case "status": {
      const known = hasOnly(value, ["request", "commonDir", "worktree"]);
      if (!known || !isText(commonDir) || !isText(worktree)) return null;
      return { request, commonDir, worktree };
    }
    case "proposal": {
      const known = hasOnly(value, ["request", "commonDir", "id"]);
      if (!known || !isText(commonDir) || !isProposalId(id)) return null;
      return { request, commonDir, id };
    }
    case "propose-rebase":
      return parseProposal(value);
    case "propose-commit":
      return parseCommitProposal(value);
    case "save-checkpoint":
    case "restore-checkpoint":
      return parseCheckpointRequest(value);
    default:
      return null;
  }
}

export function parseStatusAnswer(line: string): StatusAnswer | null {
  const value = parseObject(line);
  if (value === null || !hasOnly(value, ["version", "folders", "total", "worktree"])) return null;
  const { version, folders, total, worktree } = value;
  const valid =
    typeof version === "string" &&
    typeof worktree === "boolean" &&
    Array.isArray(folders) &&
    folders.length <= MAX_FOLDERS &&
    folders.every((folder) => typeof folder === "string") &&
    Number.isSafeInteger(total) &&
    (total as number) >= folders.length;
  return valid ? (value as StatusAnswer) : null;
}

export function parseShownAnswer(line: string): ShownAnswer | null {
  const value = parseObject(line);
  if (value === null || !hasOnly(value, ["id", "uncommittedChanges"])) return null;
  const valid = isProposalId(value.id) && typeof value.uncommittedChanges === "boolean";
  return valid ? (value as ShownAnswer) : null;
}

export function parseOutcomeAnswer(line: string): OutcomeAnswer | null {
  const value = parseObject(line);
  if (value === null || !hasOnly(value, ["state", "reason", "edited", "commit"])) return null;
  const { state, reason, edited, commit } = value;
  const valid =
    PROPOSAL_STATES.some((known) => known === state) &&
    (reason === null || (typeof reason === "string" && WORD_PATTERN.test(reason))) &&
    typeof edited === "boolean" &&
    (commit === null || isFullHash(commit));
  return valid ? (value as OutcomeAnswer) : null;
}

export function parseRefusal(line: string): Refusal | null {
  const value = parseObject(line);
  if (value === null || !hasOnly(value, ["refused"])) return null;
  return REFUSALS.find((known) => known === value.refused) ?? null;
}

/** Splits what arrives into lines and never holds more than one message's limit. */
export function lineReader(
  onLine: (line: string) => void,
  onTooLong: () => void,
  /** Asked for each line, since the token can raise it. */
  limit: () => number = () => MAX_MESSAGE_BYTES
): (chunk: Buffer) => void {
  let rest: Buffer = Buffer.alloc(0);
  return (chunk) => {
    let start = 0;
    for (let end = chunk.indexOf(10); end !== -1; end = chunk.indexOf(10, start)) {
      const line = Buffer.concat([rest, chunk.subarray(start, end)]);
      rest = Buffer.alloc(0);
      start = end + 1;
      if (line.length >= limit()) {
        onTooLong();
        return;
      }
      onLine(line.toString("utf8"));
    }
    rest = Buffer.concat([rest, chunk.subarray(start)]);
    if (rest.length < limit()) return;
    rest = Buffer.alloc(0);
    onTooLong();
  };
}
