// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * The branches merged into a target, read by the engine.
 *
 * Git needs two processes for them, one after the other. The engine reads the
 * refs and walks the history once, in process. The addon's export is optional,
 * like `listWorktrees`: an older binary still loads, and the CLI answers. It
 * only fills the dialog; before anything is deleted, Git is asked again.
 */

import type { ListedRef, MergedRefs } from "@/backend/utils/localRefs";
import { logBackendRoute } from "@/backend/utils/operationLog";
import type { EngineBackend } from "@/types";
import { type EngineAddon, loadEngineAddon } from "./addon";
import { isEngineFallbackError } from "./index";

export type MergedBranchesAddon = Pick<EngineAddon, "mergedBranches">;

export type MergedBranchesGate = {
  /** Read live on every call, so flipping the backend needs no reload. */
  backend?: () => EngineBackend;
  addonProvider?: () => MergedBranchesAddon | null;
  /** Whether Git confirmed it accepts the repository; see `RepoSearch.isVerified`. */
  isVerified?: (repo: string) => boolean;
};

const OPERATION = "mergedBranches";

function viaCli(reason: string): null {
  logBackendRoute(OPERATION, `backend=cli reason=${reason}`);
  return null;
}

/** The engine's answer, or null when Git must give it. */
export async function readMergedRefs(
  repo: string,
  targetBranch: string,
  gate: MergedBranchesGate
): Promise<MergedRefs | null> {
  if (gate.backend?.() !== "auto") return viaCli("setting");
  if (gate.isVerified?.(repo) !== true) return viaCli("unverified");
  const addon = (gate.addonProvider ?? (() => loadEngineAddon()))();
  if (addon === null) return viaCli("engineUnavailable");
  if (typeof addon.mergedBranches !== "function") return viaCli("noMergedBranches");
  let payload: string;
  try {
    payload = await addon.mergedBranches(repo, targetBranch);
  } catch (error: unknown) {
    return viaCli(isEngineFallbackError(error) ? "declined" : "engineThrew");
  }
  const answer = parseMergedRefs(payload, `refs/heads/${targetBranch}`);
  if (answer === null) return viaCli("malformedPayload");
  logBackendRoute(OPERATION, "backend=engine");
  return answer;
}

function isListedRef(value: unknown): value is ListedRef {
  if (typeof value !== "object" || value === null) return false;
  const { name, isHead, symref } = value as Record<string, unknown>;
  return (
    typeof name === "string" &&
    typeof isHead === "boolean" &&
    (symref === null || typeof symref === "string")
  );
}

/** Strictly the engine's shape, with the target listed and merged into itself. Else null. */
export function parseMergedRefs(payload: string, target: string): MergedRefs | null {
  let parsed: unknown;
  try {
    parsed = JSON.parse(payload);
  } catch {
    return null;
  }
  if (typeof parsed !== "object" || parsed === null) return null;
  const { refs, merged } = parsed as Record<string, unknown>;
  if (!Array.isArray(refs) || !refs.every(isListedRef)) return null;
  if (!Array.isArray(merged) || !merged.every((name) => typeof name === "string")) return null;
  const isWhole = merged.includes(target) && refs.some(({ name }) => name === target);
  return isWhole ? { refs, merged } : null;
}
