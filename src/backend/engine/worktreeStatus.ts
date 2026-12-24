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

export const UNKNOWN_STATUS: WorktreeChangeStatus = {
  state: "unknown",
  count: 0,
  truncated: false
};

export function statusOfCount(count: number, truncated: boolean): WorktreeChangeStatus {
  const isClean = count === 0 && !truncated;
  return { state: isClean ? "clean" : "dirty", count, truncated };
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
