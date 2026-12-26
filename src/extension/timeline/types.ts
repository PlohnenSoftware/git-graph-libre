// SPDX-License-Identifier: AGPL-3.0-or-later

import type * as vscode from "vscode";

/**
 * Minimal local declarations for VS Code's Timeline provider API, which became
 * public in VS Code 1.145 while `@types/vscode` stays pinned to our 1.101
 * minimum. Only the members this extension uses are declared here.
 */

export type TimelineIconPath =
  vscode.Uri | { readonly light: vscode.Uri; readonly dark: vscode.Uri } | vscode.ThemeIcon;

export interface TimelineItem {
  /** Event time in milliseconds since the Unix epoch (UTC). */
  timestamp: number;
  /** Primary display text; keep truthy so VS Code does not replace it from `resourceUri`. */
  label?: string;
  /** Unique identifier across items from this provider (disambiguates identical timestamps). */
  id?: string;
  iconPath?: TimelineIconPath;
  /** Secondary text shown beside the label. */
  description?: string;
  tooltip?: string | vscode.MarkdownString | undefined;
  /** Command invoked when the user opens the item. */
  command?: vscode.Command;
  /** URI of the file content at this point in history, enabling item-to-item compare. */
  resourceUri?: vscode.Uri;
  contextValue?: string;
  accessibilityInformation?: vscode.AccessibilityInformation;
}

export type TimelineItemConstructor = new (label: string, timestamp: number) => TimelineItem;

export interface Timeline {
  /** Entries ordered newest first. */
  readonly items: readonly TimelineItem[];
  /** Opaque token for fetching the next older page; omitted at the end of history. */
  readonly cursor?: string;
}

export const TimelineTriggerKind = {
  /** Explicit refresh requested by the user. */
  Invoke: 1,
  /** Automatic load on editor switch, change event, or pagination. */
  Automatic: 2
} as const;

export type TimelineTriggerKind = (typeof TimelineTriggerKind)[keyof typeof TimelineTriggerKind];

export interface TimelineOptions {
  /** Previous page's cursor, or `undefined` to request the newest items. */
  readonly cursor?: string;
  /** Requested page size; `undefined` lets the provider decide or return all items. */
  readonly limit?: number;
  readonly triggerKind: TimelineTriggerKind;
}

export interface TimelineProvider {
  /** Signal that timelines for specific URIs (or all URIs when `undefined`) changed. */
  readonly onDidChangeTimeline?: vscode.Event<vscode.Uri | vscode.Uri[] | undefined>;
  provideTimeline(
    uri: vscode.Uri,
    options: TimelineOptions,
    token: vscode.CancellationToken
  ): vscode.ProviderResult<Timeline>;
}

/** Optional VS Code 1.145+ workspace registration surface probed at runtime. */
export type TimelineWorkspaceApi = {
  registerTimelineProvider?: (
    id: string,
    label: string,
    scheme: string | readonly string[],
    provider: TimelineProvider
  ) => vscode.Disposable;
};

/** Optional VS Code runtime constructors probed without raising `@types/vscode`. */
export type TimelineVscodeRuntime = {
  TimelineItem?: TimelineItemConstructor;
  ThemeIcon?: new (id: string) => vscode.ThemeIcon;
};
