// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * Deprecation warning for hosts below the upcoming minimum VS Code version.
 *
 * Release 1.14.0 is planned to raise the minimum VS Code version from 1.98 to
 * 1.101 (not yet finally decided). Users still on an older host would simply
 * stop receiving extension updates at that point, with no explanation, so this
 * warns them while a release that still runs on their host can reach them.
 *
 * Only hosts below {@link UPCOMING_MINIMUM_VSCODE_VERSION} ever see it; on a
 * current host this module does nothing. To adapt the cutoff, change that one
 * constant — the comparison and the message both follow it.
 *
 * **Session guard without a `finally` latch:** a non-modal notification can be
 * purged by VS Code without resolving `showWarningMessage`'s promise (see
 * `src/telemetry/consentPrompt.ts`), so the shown flag is set *before*
 * awaiting it. Each window therefore shows the warning at most once, and an
 * unresolved purged toast never blocks a later window.
 */

import * as vscode from "vscode";

import * as l10n from "@/l10n";

/**
 * The VS Code version a planned future release will require as its minimum.
 *
 * This is the one line to change when the planned cutoff moves.
 */
export const UPCOMING_MINIMUM_VSCODE_VERSION = "1.101.0";

const WARNING_MODAL = false;

function parseVersionParts(version: string): [number, number, number] | null {
  const match = /^v?(\d+)\.(\d+)(?:\.(\d+))?/.exec(version.trim());
  if (!match) return null;
  return [Number(match[1]), Number(match[2]), Number(match[3] ?? 0)];
}

/**
 * Whether `hostVersion` is strictly below `minimum`.
 *
 * Compares the numeric `major.minor.patch` parts only, so pre-release suffixes
 * such as `1.101.0-insider` count as the release they lead up to. An
 * unparseable version is not below anything: the warning is only shown on a
 * version that is known to be old, never on a guess.
 */
export function isVscodeVersionBelow(hostVersion: string, minimum: string): boolean {
  const host = parseVersionParts(hostVersion);
  const floor = parseVersionParts(minimum);
  if (!host || !floor) return false;
  for (let index = 0; index < host.length; index += 1) {
    if (host[index] !== floor[index]) return host[index] < floor[index];
  }
  return false;
}

/** The slice of `vscode.window` this needs, so tests need no editor. */
export type DeprecationWarningWindowApi = {
  showWarningMessage(
    message: string,
    options: { modal: boolean },
    ...items: string[]
  ): Thenable<string | undefined>;
};

export type VscodeDeprecationWarningDeps = {
  /** The running host's version; defaults to `vscode.version`. */
  hostVersion?: string;
  window?: DeprecationWarningWindowApi;
  logger?: { log: (message: string) => void };
};

export type VscodeDeprecationWarning = {
  /**
   * Shows the warning at most once per session, and only on a host below the
   * upcoming minimum. Never throws so callers can fire-and-forget with `void`.
   */
  maybeShow: () => Promise<void>;
};

export function createVscodeDeprecationWarning(
  deps: VscodeDeprecationWarningDeps = {}
): VscodeDeprecationWarning {
  const windowApi: DeprecationWarningWindowApi = deps.window ?? vscode.window;
  const hostVersion = deps.hostVersion ?? vscode.version;
  let shown = false;

  return {
    async maybeShow() {
      if (shown) return;
      if (!isVscodeVersionBelow(hostVersion, UPCOMING_MINIMUM_VSCODE_VERSION)) return;

      // Mark as shown before awaiting the notification so a purged toast
      // (which never resolves the promise) cannot show it twice in one window.
      shown = true;

      try {
        await windowApi.showWarningMessage(
          l10n.t("deprecation.vscode.message", hostVersion, UPCOMING_MINIMUM_VSCODE_VERSION),
          { modal: WARNING_MODAL },
          l10n.t("dialog.dismiss")
        );
      } catch (error: unknown) {
        deps.logger?.log(`[deprecation] warning failed: ${String(error)}`);
      }
    }
  };
}
