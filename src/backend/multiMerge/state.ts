// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * The record a stopped multi-merge keeps in its worktree's git directory
 * (`ggl-multi-merge/state.json`), so Continue and Abort can pick the chain
 * up again, and the banner can say where it stopped. Nothing here runs Git.
 *
 * It lives in the per-worktree git dir, beside `MERGE_HEAD`, because the
 * conflict it describes is in that worktree's index and files. A file that
 * does not parse into the exact shape below reads as no multi-merge at all,
 * never as a guessed one.
 */

import * as fs from "node:fs";
import * as path from "node:path";

import type { GitMultiMergeMode, GitMultiMergeState, GitMultiMergeTipKind } from "@/backend/types";

const STATE_DIR = "ggl-multi-merge";
const STATE_FILE = "state.json";
const FULL_HASH = /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/;
const TIP_KINDS: ReadonlySet<string> = new Set<GitMultiMergeTipKind>([
  "branch",
  "remote",
  "commit",
  "target"
]);

/** One commit of the chain and how merge messages name it. */
export type MultiMergeTip = {
  hash: string;
  kind: GitMultiMergeTipKind;
  /** The branch name for `branch`, `remote` and `target`; the hash for `commit`. */
  name: string;
};

/**
 * The octopus merge a chain is scaffolding for (MM5): its parents, the
 * sorted commits oldest first, and its message.
 */
export type MultiMergeOctopus = { parents: string[]; message: string };

export type MultiMergeStateFile = {
  version: 1;
  /** The branch the chain fast-forwards, and its tip when the multi-merge began. */
  target: string;
  targetOld: string;
  /** What was checked out when the multi-merge began, restored before it ends. */
  origHead: { branch: string | null; hash: string };
  /** Sign the merges `commit-tree` writes, because `commit.gpgSign` was set. */
  sign: boolean;
  /** Chain puts picked tip as parent 0; lane and octopus scaffolding put chainHead as parent 0. */
  mode: GitMultiMergeMode;
  /** In octopus mode, map sorted tips to parents in reverse (newest first). */
  reverseOctopus: boolean;
  /** Set when the chain only builds the tree of one octopus merge; null for a chain. */
  octopus: MultiMergeOctopus | null;
  phase: "conflict" | "finishing";
  /**
   * The chain commit built so far (parent 1 of the stopped merge in chain mode
   * and reversed two-commit octopus, parent 0 in lane mode and ordinary octopus);
   * while finishing, the commit the target fast-forwards to.
   */
  chainHead: string;
  /** The commit the stopped merge brings in, and its message; null and "" while finishing. */
  current: MultiMergeTip | null;
  message: string;
  /** The commits still to merge after `current`, oldest first. */
  remaining: MultiMergeTip[];
  step: number;
  total: number;
};

export function multiMergeStateDir(gitDir: string): string {
  return path.join(gitDir, STATE_DIR);
}

function statePath(gitDir: string): string {
  return path.join(multiMergeStateDir(gitDir), STATE_FILE);
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isHash(value: unknown): value is string {
  return typeof value === "string" && FULL_HASH.test(value);
}

function isCount(value: unknown): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0;
}

function parseTip(value: unknown): MultiMergeTip | null {
  if (!isRecord(value)) return null;
  const { hash, kind, name } = value;
  if (!isHash(hash) || typeof kind !== "string" || !TIP_KINDS.has(kind)) return null;
  if (typeof name !== "string" || name === "") return null;
  return { hash, kind: kind as GitMultiMergeTipKind, name };
}

function parseOrigHead(value: unknown): MultiMergeStateFile["origHead"] | null {
  if (!isRecord(value) || !isHash(value.hash)) return null;
  const { branch } = value;
  if (branch !== null && (typeof branch !== "string" || branch === "")) return null;
  return { branch, hash: value.hash };
}

function parseRemaining(value: unknown): MultiMergeTip[] | null {
  if (!Array.isArray(value)) return null;
  const tips = value.map(parseTip);
  return tips.every((tip): tip is MultiMergeTip => tip !== null) ? tips : null;
}

/** An octopus merge has three parents or more: two would have been a chain. */
function parseOctopus(value: unknown): MultiMergeOctopus | null | undefined {
  if (value === null) return null;
  if (!isRecord(value)) return undefined;
  const { parents, message } = value;
  if (!Array.isArray(parents) || parents.length < 3 || !parents.every(isHash)) return undefined;
  if (typeof message !== "string" || message === "") return undefined;
  return { parents, message };
}

function parseMode(
  value: unknown,
  octopus: MultiMergeOctopus | null,
  reverseOctopus: boolean
): GitMultiMergeMode | null {
  if (value === "chain" || value === "lane") {
    return octopus === null && !reverseOctopus ? value : null;
  }
  if (value === "octopus") return "octopus";
  return null;
}

/** The state file's content checked field by field, or null when anything is off. */
export function parseMultiMergeState(text: string): MultiMergeStateFile | null {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    return null;
  }
  if (!isRecord(raw) || raw.version !== 1) return null;
  const origHead = parseOrigHead(raw.origHead);
  const remaining = parseRemaining(raw.remaining);
  const current = raw.current === null ? null : parseTip(raw.current);
  const octopus = parseOctopus(raw.octopus);
  const reverseOctopus = typeof raw.reverseOctopus === "boolean" ? raw.reverseOctopus : null;
  const mode =
    octopus === undefined || reverseOctopus === null
      ? null
      : parseMode(raw.mode, octopus, reverseOctopus);
  const phase = raw.phase;
  if (
    origHead === null ||
    remaining === null ||
    octopus === undefined ||
    reverseOctopus === null ||
    mode === null ||
    (phase !== "conflict" && phase !== "finishing") ||
    (phase === "conflict") !== (current !== null) ||
    typeof raw.target !== "string" ||
    raw.target === "" ||
    !isHash(raw.targetOld) ||
    !isHash(raw.chainHead) ||
    typeof raw.sign !== "boolean" ||
    typeof raw.message !== "string" ||
    !isCount(raw.step) ||
    !isCount(raw.total)
  ) {
    return null;
  }
  return {
    version: 1,
    target: raw.target,
    targetOld: raw.targetOld,
    origHead,
    sign: raw.sign,
    mode,
    reverseOctopus,
    octopus,
    phase,
    chainHead: raw.chainHead,
    current,
    message: raw.message,
    remaining,
    step: raw.step,
    total: raw.total
  };
}

/** The stopped multi-merge recorded in `gitDir`, or null when none is (or the record is unreadable). */
export function readMultiMergeState(gitDir: string): MultiMergeStateFile | null {
  try {
    return parseMultiMergeState(fs.readFileSync(statePath(gitDir), "utf8"));
  } catch {
    return null;
  }
}

/** Writes the record through a temporary file and a rename, so a reader never sees half of it. */
export function writeMultiMergeState(gitDir: string, state: MultiMergeStateFile): void {
  const dir = multiMergeStateDir(gitDir);
  fs.mkdirSync(dir, { recursive: true });
  const target = statePath(gitDir);
  const temporary = `${target}.tmp`;
  fs.writeFileSync(temporary, `${JSON.stringify(state, null, 2)}\n`, "utf8");
  fs.renameSync(temporary, target);
}

export function removeMultiMergeState(gitDir: string): void {
  fs.rmSync(multiMergeStateDir(gitDir), { recursive: true, force: true });
}

/** What the banner shows for a record: no hashes, only names and counts. */
export function multiMergeStateView(
  state: MultiMergeStateFile,
  mergeInProgress: boolean
): GitMultiMergeState {
  return {
    target: state.target,
    phase: state.phase,
    step: state.step,
    total: state.total,
    merging: state.current === null ? null : { kind: state.current.kind, name: state.current.name },
    octopus: state.octopus !== null,
    mergeInProgress
  };
}
