// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * `.ggl-policy.json`: a file that can only restrict, and the copy of it that a
 * person accepted. The file lies in the repository, where anyone can change it,
 * so what was accepted is kept beside the trust list and keeps applying. Every
 * problem with either refuses; none of them means "no policy".
 */

import { createHash } from "node:crypto";
import * as fs from "node:fs";
import * as path from "node:path";

import { configDir, replaceOwnFile } from "./trust";

export const POLICY_FILE = ".ggl-policy.json";
export const POLICY_LIMIT_BYTES = 16 * 1024;
export const PATTERN_LIMIT = 50;
export const PATTERN_CHARS = 200;
/** Ten years; whoever wants more leaves the rule out. */
export const EXPIRY_LIMIT_DAYS = 3650;

export const OPERATIONS = ["commit", "push", "reset", "rebase"] as const;
export type Operation = (typeof OPERATIONS)[number];

const PROTECTED_FORBIDS = ["commit", "push"] as const;
const FORCE_FORBIDS = ["push", "push-without-lease", "reset-hard"] as const;

export type PolicyRules = {
  version: 1;
  protectedBranches: string[];
  forbidOnProtected: (typeof PROTECTED_FORBIDS)[number][];
  forbidForce: (typeof FORCE_FORBIDS)[number][];
  requireCleanTree: Operation[];
  /** Agents may not ask for a checkpoint. Left out when it says nothing, as the next one. */
  forbidCheckpoints?: true;
  /** Checkpoints older than this are deleted. Without it none ever is. */
  expireCheckpointsAfterDays?: number;
};

export class PolicyProblem extends Error {
  constructor(message: string) {
    super(message);
    this.name = "PolicyProblem";
  }
}

/**
 * The first key that an object in `text` holds twice. `JSON.parse` keeps the
 * last one without a word, so a later line could undo an earlier rule. `text`
 * must already be known to be valid JSON.
 */
function duplicateKey(text: string): string | null {
  const tokens = text.match(/"(?:[^"\\]|\\.)*"|[{}[\]:,]|[^\s"{}[\]:,]+/g) ?? [];
  const open: (Set<string> | null)[] = [];
  for (let i = 0; i < tokens.length; i++) {
    const token = tokens[i];
    if (token === "{") open.push(new Set());
    else if (token === "[") open.push(null);
    else if (token === "}" || token === "]") open.pop();
    else if (token.startsWith('"') && tokens[i + 1] === ":") {
      const key = JSON.parse(token) as string;
      const keys = open.at(-1);
      if (keys?.has(key)) return key;
      keys?.add(key);
    }
  }
  return null;
}

/** Why a pattern could never match a branch, or null. A rule that never applies would mislead. */
function patternProblem(pattern: string): string | null {
  if (pattern === "" || pattern.length > PATTERN_CHARS) {
    return `a pattern has 1 to ${PATTERN_CHARS} characters`;
  }
  if (/[\p{Cc}\p{Cf}\p{Z}~^:?[\\]/u.test(pattern)) {
    return "a branch name can't hold spaces, control characters or any of ~ ^ : ? [ \\";
  }
  if (/^(refs|heads|remotes)\//i.test(pattern)) {
    return "write the branch name without refs/, heads/ or remotes/";
  }
  if (/^(head|@)$/i.test(pattern)) return "HEAD is no branch name; write the name itself";
  if (/^[-/]|\/$|\/\/|\.\.|@\{|(^|\/)\.|\.$|\.lock(\/|$)/.test(pattern)) {
    return "no branch can have this name";
  }
  return null;
}

function listOf<T extends string>(
  value: unknown,
  key: string,
  allowed: readonly T[] | null,
  limit: number
): T[] {
  if (value === undefined) return [];
  if (!Array.isArray(value) || value.length > limit) {
    throw new PolicyProblem(`${key} must be a list of at most ${limit} entries`);
  }
  return value.map((entry: unknown) => {
    if (typeof entry !== "string") throw new PolicyProblem(`${key} holds only text`);
    if (allowed !== null && !allowed.includes(entry as T)) {
      throw new PolicyProblem(`${key} allows only ${allowed.join(", ")}`);
    }
    return entry as T;
  });
}

const KEYS = [
  "version",
  "protectedBranches",
  "forbidOnProtected",
  "forbidForce",
  "requireCleanTree",
  "forbidCheckpoints",
  "expireCheckpointsAfterDays"
];

function checkpointRules(
  fields: Record<string, unknown>
): Pick<PolicyRules, "forbidCheckpoints" | "expireCheckpointsAfterDays"> {
  const { forbidCheckpoints: forbid = false, expireCheckpointsAfterDays: days } = fields;
  if (typeof forbid !== "boolean") {
    throw new PolicyProblem("forbidCheckpoints must be true or false");
  }
  const isCount = typeof days === "number" && Number.isInteger(days);
  if (days !== undefined && (!isCount || days < 1 || days > EXPIRY_LIMIT_DAYS)) {
    throw new PolicyProblem(
      `expireCheckpointsAfterDays must be a whole number from 1 to ${EXPIRY_LIMIT_DAYS}`
    );
  }
  return {
    ...(forbid ? { forbidCheckpoints: true } : {}),
    ...(isCount ? { expireCheckpointsAfterDays: days } : {})
  };
}

/** The strict schema: an unknown key or value is refused, never skipped. */
export function parseRules(value: unknown): PolicyRules {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    throw new PolicyProblem("the policy must be a JSON object");
  }
  const unknown = Object.keys(value).find((key) => !KEYS.includes(key));
  if (unknown !== undefined) throw new PolicyProblem(`unknown key: ${unknown.slice(0, 80)}`);
  const fields = value as Record<string, unknown>;
  if (fields.version !== 1) throw new PolicyProblem("version must be 1");
  const patterns = listOf(fields.protectedBranches, "protectedBranches", null, PATTERN_LIMIT);
  for (const pattern of patterns) {
    const problem = patternProblem(pattern);
    if (problem !== null) throw new PolicyProblem(`protectedBranches: ${problem}`);
  }
  const onProtected = listOf(fields.forbidOnProtected, "forbidOnProtected", PROTECTED_FORBIDS, 8);
  if (onProtected.length > 0 && patterns.length === 0) {
    throw new PolicyProblem("forbidOnProtected does nothing without protectedBranches");
  }
  return {
    version: 1,
    protectedBranches: patterns,
    forbidOnProtected: onProtected,
    forbidForce: listOf(fields.forbidForce, "forbidForce", FORCE_FORBIDS, 8),
    requireCleanTree: listOf(fields.requireCleanTree, "requireCleanTree", OPERATIONS, 8),
    ...checkpointRules(fields)
  };
}

/** The same whatever the line endings, which a checkout may change. */
function hashOf(text: string): string {
  return createHash("sha256").update(text.replaceAll("\r\n", "\n")).digest("hex");
}

export type PolicyFile =
  | { state: "absent" }
  | { state: "ok"; rules: PolicyRules; hash: string }
  | { state: "refused"; reason: string };

function refused(reason: string): PolicyFile {
  return { state: "refused", reason };
}

/** At most one byte more than the limit, so that a huge file is never held. */
function readBounded(file: string): Buffer {
  // Without following a link that appeared since it was looked at (not on Windows).
  const flags = fs.constants.O_RDONLY | (fs.constants.O_NOFOLLOW ?? 0);
  const handle = fs.openSync(file, flags | (fs.constants.O_NONBLOCK ?? 0));
  try {
    const buffer = Buffer.alloc(POLICY_LIMIT_BYTES + 1);
    let length = 0;
    let read = 1;
    while (read > 0 && length < buffer.length) {
      read = fs.readSync(handle, buffer, length, buffer.length - length, null);
      length += read;
    }
    return buffer.subarray(0, length);
  } finally {
    fs.closeSync(handle);
  }
}

/** The policy file of one work tree. */
export function readPolicyFile(root: string): PolicyFile {
  const file = path.join(root, POLICY_FILE);
  let content: Buffer;
  try {
    const stat = fs.lstatSync(file);
    if (stat.isSymbolicLink()) return refused(`${POLICY_FILE} is a symbolic link`);
    if (!stat.isFile()) return refused(`${POLICY_FILE} is not a regular file`);
    content = readBounded(file);
  } catch (error: unknown) {
    const code = (error as NodeJS.ErrnoException).code;
    if (code === "ENOENT") return { state: "absent" };
    return refused(`${POLICY_FILE} can't be read (${code ?? "unknown error"})`);
  }
  if (content.length > POLICY_LIMIT_BYTES) {
    return refused(`${POLICY_FILE} is larger than ${POLICY_LIMIT_BYTES} bytes`);
  }
  let text: string;
  try {
    text = new TextDecoder("utf-8", { fatal: true }).decode(content);
  } catch {
    return refused(`${POLICY_FILE} is not valid UTF-8`);
  }
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    return refused(`${POLICY_FILE} is not valid JSON`);
  }
  const twice = duplicateKey(text);
  if (twice !== null)
    return refused(`${POLICY_FILE} holds the key ${twice.slice(0, 80)} more than once`);
  try {
    return { state: "ok", rules: parseRules(value), hash: hashOf(text) };
  } catch (error: unknown) {
    if (!(error instanceof PolicyProblem)) throw error;
    return refused(`${POLICY_FILE}: ${error.message}`);
  }
}

// ---- What was accepted ------------------------------------------------------

export type Accepted =
  | { state: "none" }
  | { state: "ok"; rules: PolicyRules; hash: string; acceptedAt: string }
  | { state: "damaged"; file: string };

/**
 * The folder as the file system itself spells it: the setup in VS Code, a
 * terminal and a mapped drive can each name one repository differently, and a
 * second name must not lose what was accepted under the first.
 */
function repositoryKey(commonDir: string): string {
  let real = commonDir;
  try {
    real = fs.realpathSync.native(commonDir);
  } catch {
    // Gone, or not to be resolved: the name as given.
  }
  const spelled = real.replaceAll("\\", "/");
  return process.platform === "win32" ? spelled.toLowerCase() : spelled;
}

/**
 * One file for each repository, keyed like trust by the common Git folder, so
 * that accepting in one can't lose what was accepted for another.
 */
export function acceptedFile(commonDir: string, dir: string = configDir()): string {
  const name = createHash("sha256").update(repositoryKey(commonDir)).digest("hex").slice(0, 32);
  return path.join(dir, `policy-${name}.json`);
}

export function readAccepted(commonDir: string, dir: string = configDir()): Accepted {
  const file = acceptedFile(commonDir, dir);
  const damaged: Accepted = { state: "damaged", file };
  let text: string;
  try {
    text = fs.readFileSync(file, "utf8");
  } catch (error: unknown) {
    return (error as NodeJS.ErrnoException).code === "ENOENT" ? { state: "none" } : damaged;
  }
  try {
    const value = JSON.parse(text) as Record<string, unknown>;
    const { schema, commonDir: of, hash, acceptedAt, rules } = value;
    if (schema !== 1 || of !== repositoryKey(commonDir)) return damaged;
    if (typeof hash !== "string" || typeof acceptedAt !== "string") return damaged;
    return { state: "ok", rules: parseRules(rules), hash, acceptedAt };
  } catch {
    return damaged;
  }
}

export function storeAccepted(
  commonDir: string,
  policy: { rules: PolicyRules; hash: string },
  dir: string = configDir()
): void {
  const record = {
    schema: 1,
    commonDir: repositoryKey(commonDir),
    hash: policy.hash,
    acceptedAt: new Date().toISOString(),
    rules: policy.rules
  };
  replaceOwnFile(acceptedFile(commonDir, dir), `${JSON.stringify(record, null, 2)}\n`);
}

/** Forgets what was accepted, also when it can't be read. The files keep applying. */
export function removeAccepted(commonDir: string, dir: string = configDir()): void {
  fs.rmSync(acceptedFile(commonDir, dir), { force: true });
}

// ---- Checkpoints ------------------------------------------------------------

/**
 * Whether an agent may ask for a checkpoint in this worktree: neither what was
 * accepted nor the file forbids it. One that can't be read forbids, as it does
 * for every step. Reads without waiting, so that it can be the last question.
 */
export function allowsCheckpoints(
  { commonDir, root }: { commonDir: string; root: string },
  dir: string = configDir()
): boolean {
  const accepted = readAccepted(commonDir, dir);
  const file = readPolicyFile(root);
  if (accepted.state === "damaged" || file.state === "refused") return false;
  return ![accepted, file].some((one) => one.state === "ok" && one.rules.forbidCheckpoints);
}

/**
 * After how many days a checkpoint of this worktree is deleted, or null for
 * never. A person has to have accepted that, since a file that came with a
 * branch must not delete work. The worktree's own file has to say it too, since
 * what was accepted goes by the folder, where another repository can be now. One
 * that has the rule in its own file can't be told apart. The longer time counts.
 */
export function checkpointExpiry(
  { commonDir, root }: { commonDir: string; root: string },
  dir: string = configDir()
): number | null {
  const days = [readAccepted(commonDir, dir), readPolicyFile(root)].map((one) =>
    one.state === "ok" ? (one.rules.expireCheckpointsAfterDays ?? null) : null
  );
  return days.reduce((a, b) => (a === null || b === null ? null : Math.max(a, b)));
}

// ---- Matching ---------------------------------------------------------------

/** Some file systems keep one ref for names that differ only in case or composition. */
function fold(name: string): string {
  return name.normalize("NFC").toUpperCase().toLowerCase();
}

/**
 * Whether a pattern names a branch: `*` is any run of characters without `/`,
 * `**` any run at all, everything else is itself, and case is ignored. Walked
 * without backtracking, since the pattern comes from the repository.
 */
export function matchesBranch(pattern: string, name: string): boolean {
  const wanted = fold(name);
  // Which lengths of the name the pattern so far can cover.
  let reach = new Array<boolean>(wanted.length + 1).fill(false);
  reach[0] = true;
  for (const token of fold(pattern).match(/\*+|[^*]/gu) ?? []) {
    const next = new Array<boolean>(wanted.length + 1).fill(false);
    if (token.startsWith("*")) {
      let open = false;
      for (let i = 0; i <= wanted.length; i++) {
        if (open && token === "*" && wanted[i - 1] === "/") open = false;
        open ||= reach[i];
        next[i] = open;
      }
    } else {
      for (let i = token.length; i <= wanted.length; i++) {
        next[i] = reach[i - token.length] && wanted.startsWith(token, i - token.length);
      }
    }
    reach = next;
  }
  return reach[wanted.length];
}

// ---- For a person -----------------------------------------------------------

/**
 * Text as a person can check it: whatever does not show, or shows as something
 * else, is written as its code.
 */
export function visible(text: string): string {
  return text.replace(
    /[\p{Cc}\p{Cf}\p{Co}\p{Cn}\p{Cs}\p{Default_Ignorable_Code_Point}]|(?! )\p{Z}/gu,
    (character) => `\\u{${character.codePointAt(0)?.toString(16)}}`
  );
}

function patternText(pattern: string): string {
  const odd = /[^\x20-\x7e]/.test(pattern);
  const codes = [...pattern]
    .filter((character) => !/[\x20-\x7e]/.test(character))
    .map((character) => `U+${character.codePointAt(0)?.toString(16).toUpperCase()}`);
  return odd ? `${visible(pattern)} (holds characters outside ASCII: ${codes.join(" ")})` : pattern;
}

const FORCE_TEXT: Readonly<Record<PolicyRules["forbidForce"][number], string>> = {
  push: "any forced push",
  "push-without-lease": "a forced push without a lease",
  "reset-hard": "git reset --hard"
};

/** The rules in plain words, one line each. */
export function describeRules(rules: PolicyRules): string[] {
  const lines: string[] = [];
  if (rules.protectedBranches.length > 0) {
    lines.push(
      `Protected branches: ${rules.protectedBranches.map(patternText).join(", ")}`,
      "  On them: no forced push, no deleting by push, no reset or rebase that drops commits, no amend."
    );
  }
  if (rules.forbidOnProtected.length > 0) {
    lines.push(`Also forbidden on protected branches: ${rules.forbidOnProtected.join(", ")}`);
  }
  if (rules.forbidForce.length > 0) {
    lines.push(`Forbidden everywhere: ${rules.forbidForce.map((f) => FORCE_TEXT[f]).join(", ")}`);
  }
  if (rules.requireCleanTree.length > 0) {
    lines.push(`Refused with uncommitted changes: ${rules.requireCleanTree.join(", ")}`);
  }
  if (rules.forbidCheckpoints) lines.push("Agents may not ask for a checkpoint.");
  if (rules.expireCheckpointsAfterDays !== undefined) {
    lines.push(
      `Checkpoints older than ${rules.expireCheckpointsAfterDays} days are deleted after a save or a restore, also your own.`,
      "  Only while this is accepted and the file of that worktree says it too. The longer time counts."
    );
  }
  return lines.length === 0 ? ["No restrictions."] : lines;
}
