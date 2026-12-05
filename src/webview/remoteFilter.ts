// SPDX-License-Identifier: AGPL-3.0-or-later

import type * as GGL from "@/types";

import type { DropdownOption } from "./dropdown";

export const REMOTE_FILTER_ALL_VALUE = "";
export const REMOTE_FILTER_NONE_VALUE = "none";
const REMOTE_OPTION_PREFIX = "remote:";

export function parseRemotesControlMode(value: unknown): GGL.RemotesControlMode {
  return value === "dropdown" ? "dropdown" : "checkbox";
}

export type RemoteDropdownLabels = {
  showAll: string;
  none: string;
};

export function encodeRemoteOptionValue(remoteName: string): string {
  return `${REMOTE_OPTION_PREFIX}${remoteName}`;
}

export function decodeRemoteOptionValue(value: string): string | null {
  if (!value.startsWith(REMOTE_OPTION_PREFIX)) return null;
  const name = value.slice(REMOTE_OPTION_PREFIX.length);
  return name === "" ? null : name;
}

export function buildRemoteDropdownOptions(
  remoteNames: readonly string[],
  labels: RemoteDropdownLabels
): DropdownOption[] {
  return [
    { name: labels.showAll, value: REMOTE_FILTER_ALL_VALUE, exclusive: true },
    { name: labels.none, value: REMOTE_FILTER_NONE_VALUE, exclusive: true },
    ...remoteNames.map((name) => ({ name, value: encodeRemoteOptionValue(name) }))
  ];
}

export function selectedRemoteDropdownValues(opts: {
  showRemoteBranches: boolean;
  hiddenRemotes: readonly string[];
  remoteNames: readonly string[];
}): string[] {
  if (!opts.showRemoteBranches) {
    return [REMOTE_FILTER_NONE_VALUE];
  }
  if (opts.remoteNames.length === 0) {
    return [REMOTE_FILTER_ALL_VALUE];
  }
  const hiddenSet = new Set(opts.hiddenRemotes);
  const visible = opts.remoteNames.filter((name) => !hiddenSet.has(name));
  if (visible.length === 0) {
    return [REMOTE_FILTER_NONE_VALUE];
  }
  if (visible.length === opts.remoteNames.length) {
    return [REMOTE_FILTER_ALL_VALUE];
  }
  return visible.map(encodeRemoteOptionValue);
}

export function resolveRemoteSelectionChange(opts: {
  selectedValues: readonly string[];
  remoteNames: readonly string[];
  currentHiddenRemotes: readonly string[];
}): {
  showRemoteBranches: GGL.RepoBooleanOverride;
  hiddenRemotes: string[];
} {
  if (opts.selectedValues.includes(REMOTE_FILTER_NONE_VALUE)) {
    return {
      showRemoteBranches: "disabled",
      hiddenRemotes: [...opts.currentHiddenRemotes]
    };
  }
  if (
    opts.selectedValues.length === 0 ||
    opts.selectedValues.includes(REMOTE_FILTER_ALL_VALUE) ||
    opts.remoteNames.length === 0
  ) {
    return {
      showRemoteBranches: "enabled",
      hiddenRemotes: []
    };
  }

  const selectedRemotes = new Set<string>();
  for (const value of opts.selectedValues) {
    const decoded = decodeRemoteOptionValue(value);
    if (decoded !== null) selectedRemotes.add(decoded);
  }
  const hiddenRemotes = opts.remoteNames.filter((name) => !selectedRemotes.has(name));
  if (selectedRemotes.size === 0 || hiddenRemotes.length === opts.remoteNames.length) {
    return {
      showRemoteBranches: "enabled",
      hiddenRemotes: []
    };
  }
  return {
    showRemoteBranches: "enabled",
    hiddenRemotes
  };
}
