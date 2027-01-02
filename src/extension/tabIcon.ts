// SPDX-License-Identifier: AGPL-3.0-or-later
import type * as vscode from "vscode";

import { buildExtensionUri } from "@/extension/utils/extensionUri";

import type { HolidayId } from "./holidayGreeting";

/**
 * The two icon variants of the tab icon, named after the `tabIconColorTheme`
 * setting values, which double as the filename segment.
 */
export type TabIconVariant = "color" | "grey";

/**
 * The holiday whose seasonal icon pair tabs opened right now should carry,
 * or `null` outside the holiday windows. Set once at activation (and cleared
 * when the user suppresses the current holiday's greeting) by `extension.ts`,
 * the composition root that owns `globalState`; the tab panels only read it
 * through `tabIconPaths`, the one helper they all share, so no panel needs
 * holiday plumbing of its own. Like the color variant it is read once when a
 * tab is created and never re-applied to a live tab.
 */
let seasonalHoliday: HolidayId | null = null;

export function setSeasonalTabIconHoliday(holiday: HolidayId | null): void {
  seasonalHoliday = holiday;
}

/**
 * The light and dark icon files every Git Graph Libre tab uses, so the graph,
 * Diff, Reflog and Blame tabs show the same icon. The grey variant has to
 * invert to stay legible; the color variant keeps its graph hues but greys
 * the bird to suit the background.
 *
 * During a holiday window the color variant swaps to that holiday's seasonal
 * pair under `resources/holidays/` — the same logo with one festive accent
 * (see `holidayGreeting.ts`). The grey variant has no seasonal pair and keeps
 * the standard icons, so the monochrome choice stays monochrome.
 */
export function tabIconPaths(
  extensionPath: string,
  variant: TabIconVariant
): { light: vscode.Uri; dark: vscode.Uri } {
  if (variant === "color" && seasonalHoliday !== null) {
    return {
      light: buildExtensionUri(
        extensionPath,
        "resources",
        "holidays",
        `webview-icon-${seasonalHoliday}-light.svg`
      ),
      dark: buildExtensionUri(
        extensionPath,
        "resources",
        "holidays",
        `webview-icon-${seasonalHoliday}-dark.svg`
      )
    };
  }
  return {
    light: buildExtensionUri(extensionPath, "resources", `webview-icon-${variant}-light.svg`),
    dark: buildExtensionUri(extensionPath, "resources", `webview-icon-${variant}-dark.svg`)
  };
}
