// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * How much has changed in a worktree, read by the engine.
 *
 * `git status` costs a process for each worktree of the popup. The engine
 * counts the same lines without one, and it ends its scan at the limit and at
 * the timeout by itself. The addon's export is optional, like `listWorktrees`:
 * an older binary still loads, and the CLI answers.
 */

import type { WorktreeChangeStatus } from "@/backend/types";
import { logBackendRoute } from "@/backend/utils/operationLog";
import type { EngineBackend } from "@/types";
import { type EngineAddon, loadEngineAddon } from "./addon";
import { isEngineFallbackError } from "./index";

/** The slice of the engine addon that a worktree's status needs. */
export type WorktreeStatusAddon = Pick<EngineAddon, "worktreeChangeSummary">;

/** What lets the engine read the worktrees of a repository. */
export type WorktreeStatusGate = {
  /** Read live for every request, so flipping the backend needs no reload. */
  backend?: () => EngineBackend;
  addonProvider?: () => WorktreeStatusAddon | null;
  /** Whether Git confirmed it accepts the repository; see `RepoSearch.isVerified`. */
  isVerified?: (repo: string) => boolean;
};

/** Reads one worktree, or answers null when `git status` has to. */
export type EngineStatusReader = (
  worktree: string,
  limit: number,
  timeoutMs: number
) => Promise<WorktreeChangeStatus | null>;

const OPERATION = "worktreeStatus";

export const UNKNOWN_STATUS: WorktreeChangeStatus = {
  state: "unknown",
  count: 0,
  truncated: false
};

export function statusOfCount(count: number, truncated: boolean): WorktreeChangeStatus {
  const isClean = count === 0 && !truncated;
  return { state: isClean ? "clean" : "dirty", count, truncated };
}

function viaCli(reason: string): null {
  logBackendRoute(OPERATION, `backend=cli reason=${reason}`);
  return null;
}

/**
 * The engine's reader for the worktrees of `repo`, or null when the CLI must
 * read all of them: the git-cli preference, an unverified repository, no
 * loadable addon, or an addon without the export.
 */
export function engineStatusReader(
  repo: string,
  gate: WorktreeStatusGate
): EngineStatusReader | null {
  const backend = gate.backend ?? (() => "git-cli");
  if (backend() !== "auto") return viaCli("setting");
  const isVerified = gate.isVerified ?? (() => false);
  if (!isVerified(repo)) return viaCli("unverified");
  const addon = (gate.addonProvider ?? (() => loadEngineAddon()))();
  if (addon === null) return viaCli("engineUnavailable");
  const summarize = addon.worktreeChangeSummary;
  if (typeof summarize !== "function") return viaCli("noWorktreeChangeSummary");
  return async (worktree, limit, timeoutMs) => {
    let payload: string;
    try {
      payload = await summarize(worktree, limit, timeoutMs);
    } catch (error: unknown) {
      return afterThrow(error);
    }
    const status = parseEngineStatus(payload, limit);
    if (status === null) return viaCli("malformedPayload");
    logBackendRoute(OPERATION, "backend=engine");
    return status;
  };
}

/** A timeout is the answer: Git would only take as long again. Git answers the rest. */
function afterThrow(error: unknown): WorktreeChangeStatus | null {
  if (error instanceof Error && error.message.startsWith("Cancelled:")) {
    logBackendRoute(OPERATION, "backend=engine reason=timedOut");
    return UNKNOWN_STATUS;
  }
  return viaCli(isEngineFallbackError(error) ? "declined" : "engineThrew");
}

/** Strictly the engine's shape, with a count within `limit`. Anything else is null. */
export function parseEngineStatus(payload: string, limit: number): WorktreeChangeStatus | null {
  let parsed: unknown;
  try {
    parsed = JSON.parse(payload);
  } catch {
    return null;
  }
  if (typeof parsed !== "object" || parsed === null) return null;
  const { count, truncated } = parsed as Record<string, unknown>;
  if (typeof count !== "number" || typeof truncated !== "boolean") return null;
  if (!Number.isInteger(count) || count < 0 || count > limit) return null;
  return statusOfCount(count, truncated);
}
