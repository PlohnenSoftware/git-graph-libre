// SPDX-License-Identifier: AGPL-3.0-or-later

import { redactText } from "@/backend/utils/gitRunner";

export const ANSWER_LIMIT_BYTES = 64 * 1024;
export const TEXT_LIMIT_CHARS = 1000;

export type ErrorCode = "failed" | "bad_input" | "untrusted";

export const EXIT_CODES: Readonly<Record<ErrorCode, number>> = {
  failed: 1,
  bad_input: 2,
  untrusted: 3
};

/** A refusal or failure that answers the request: its code picks the exit code. */
export class AgentError extends Error {
  readonly code: ErrorCode;

  constructor(code: ErrorCode, message: string) {
    super(message);
    this.name = "AgentError";
    this.code = code;
  }
}

export type RepoRef = { root: string; commonDir: string };

export type Envelope = {
  schema: 1;
  ok: boolean;
  command: string;
  repo: RepoRef | null;
  data: unknown;
  limits: string[];
  error: { code: ErrorCode; message: string } | null;
};

export type Answer = { repo: RepoRef | null; data: unknown; limits: string[] };

type Json = null | boolean | number | string | Json[] | { [key: string]: Json };

/** Redacts URL credentials in every string and cuts the very long ones. */
function cleanValue(value: unknown, cut: { long: boolean }): Json {
  if (typeof value === "string") {
    const redacted = redactText(value);
    if (redacted.length <= TEXT_LIMIT_CHARS) return redacted;
    cut.long = true;
    return `${redacted.slice(0, TEXT_LIMIT_CHARS)}…`;
  }
  if (Array.isArray(value)) return value.map((item) => cleanValue(item, cut));
  if (typeof value === "object" && value !== null) {
    return Object.fromEntries(
      Object.entries(value).map(([key, item]) => [key, cleanValue(item, cut)])
    );
  }
  return typeof value === "number" || typeof value === "boolean" ? value : null;
}

// Control and format characters: terminal escapes, C1 codes and bidi overrides.
const unprintable = /[\p{Cc}\p{Cf}]/gu;

/** Repository text as one harmless line for a terminal. */
export function printable(value: string): string {
  return value.replace(unprintable, "\uFFFD");
}

function escapeUnit(unit: number): string {
  return `\\u${unit.toString(16).padStart(4, "0")}`;
}

/**
 * The envelope as one line of JSON. `JSON.stringify` leaves DEL, the C1 codes
 * and bidi overrides as they are, so those are escaped here; the value a
 * reader parses is the same.
 */
export function toJson(envelope: Envelope): string {
  return encode(envelope);
}

function encode(value: unknown): string {
  return JSON.stringify(value).replace(unprintable, (match) =>
    Array.from({ length: match.length }, (_, i) => escapeUnit(match.charCodeAt(i))).join("")
  );
}

/** The bytes a value takes in an answer, for a command that fits its own lists. */
export function answerBytes(value: unknown): number {
  return Buffer.byteLength(encode(cleanValue(value, { long: false })), "utf8");
}

type List = { name: string; items: Json[] };

function listsIn(value: Json, name: string): List[] {
  if (Array.isArray(value)) {
    return [
      { name, items: value },
      ...value.flatMap((item, index) => listsIn(item, `${name}[${index}]`))
    ];
  }
  if (typeof value !== "object" || value === null) return [];
  return Object.entries(value).flatMap(([key, item]) =>
    listsIn(item, name === "" ? key : `${name}.${key}`)
  );
}

function byteSize(envelope: Envelope): number {
  return Buffer.byteLength(toJson(envelope), "utf8");
}

/** Halves the biggest list until the answer fits, and says which lists were cut. */
function shrinkToFit(envelope: Envelope): Envelope {
  const cut = new Map<string, number>();
  const notes = () =>
    [...cut].map(([name, kept]) => `${name}: cut to ${kept} to keep the answer under 64 KiB`);
  const withNotes = () => ({ ...envelope, limits: [...envelope.limits, ...notes()] });

  while (byteSize(withNotes()) > ANSWER_LIMIT_BYTES) {
    const [biggest] = listsIn(envelope.data as Json, "")
      .filter((list) => list.items.length > 0)
      .map((list) => ({ ...list, size: JSON.stringify(list.items).length }))
      .sort((a, b) => b.size - a.size);
    if (biggest === undefined) {
      throw new AgentError("failed", "The answer is larger than 64 KiB.");
    }
    biggest.items.length = Math.floor(biggest.items.length / 2);
    cut.set(biggest.name, biggest.items.length);
  }
  return withNotes();
}

export function answerEnvelope(command: string, answer: Answer): Envelope {
  const cut = { long: false };
  const data = cleanValue(answer.data, cut);
  const limits = cut.long
    ? [...answer.limits, `long texts: cut to ${TEXT_LIMIT_CHARS} characters`]
    : answer.limits;
  return shrinkToFit({
    schema: 1,
    ok: true,
    command,
    repo: answer.repo,
    data,
    limits,
    error: null
  });
}

export function errorEnvelope(command: string, error: unknown): Envelope {
  const code = error instanceof AgentError ? error.code : "failed";
  const message = error instanceof Error ? error.message : String(error);
  return {
    schema: 1,
    ok: false,
    command,
    repo: null,
    data: null,
    limits: [],
    error: { code, message: redactText(message).slice(0, TEXT_LIMIT_CHARS) }
  };
}
