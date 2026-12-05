// SPDX-License-Identifier: AGPL-3.0-or-later

import { parseRemoteBranchName } from "./refLabels";

export type ToolbarPullTarget = {
  branchHead: string;
  upstreamRef: string;
  remote: string;
  remoteBranch: string;
};

export type ToolbarPullDisabledReason = "bare" | "detached" | "noUpstream";

export type ToolbarPullState =
  | { visible: false }
  | { visible: true; disabled: true; reason: ToolbarPullDisabledReason }
  | { visible: true; disabled: false; target: ToolbarPullTarget };

export type ToolbarPullInput = {
  enabled: boolean;
  hasRemotes: boolean;
  isBare: boolean;
  branchHead: string | null;
  upstreams: Readonly<Record<string, string | null>>;
  remoteNames: readonly string[];
};

export type ToolbarPullLabels = {
  pull: string;
  pullCurrentBranch: string;
  pullUnavailableDetached: string;
  pullUnavailableNoUpstream: string;
  pullUnavailableBare: string;
};

/**
 * Decides whether the opt-in toolbar Pull button is visible, disabled, or
 * ready to pull the checked-out branch from its configured upstream.
 */
export function resolveToolbarPullState(input: ToolbarPullInput): ToolbarPullState {
  if (!input.enabled || !input.hasRemotes) {
    return { visible: false };
  }
  if (input.isBare) {
    return { visible: true, disabled: true, reason: "bare" };
  }
  if (input.branchHead === null) {
    return { visible: true, disabled: true, reason: "detached" };
  }
  const upstreamRef = input.upstreams[input.branchHead] ?? null;
  if (upstreamRef === null) {
    return { visible: true, disabled: true, reason: "noUpstream" };
  }
  const parsed = parseRemoteBranchName(upstreamRef, input.remoteNames);
  if (parsed === null || !input.remoteNames.includes(parsed.remote)) {
    return { visible: true, disabled: true, reason: "noUpstream" };
  }
  return {
    visible: true,
    disabled: false,
    target: {
      branchHead: input.branchHead,
      upstreamRef,
      remote: parsed.remote,
      remoteBranch: parsed.branchName
    }
  };
}

export function formatToolbarPullLabel(state: ToolbarPullState, labels: ToolbarPullLabels): string {
  if (!state.visible) return labels.pull;
  if (state.disabled) {
    switch (state.reason) {
      case "bare":
        return labels.pullUnavailableBare;
      case "detached":
        return labels.pullUnavailableDetached;
      case "noUpstream":
        return labels.pullUnavailableNoUpstream;
    }
  }
  return labels.pullCurrentBranch
    .replace("{0}", state.target.branchHead)
    .replace("{1}", state.target.upstreamRef);
}
