// SPDX-License-Identifier: AGPL-3.0-or-later

import type * as vscode from "vscode";

import { getNonce } from "@/backend/utils/nonce";
import { buildExtensionUri } from "@/extension/utils/extensionUri";

/** What sets one commit-listing tab's document apart from another's. */
export type CommitTabDocument = {
  /** The id of the element the tab draws in, and its bundle's name in `out/`. */
  id: "reflogTab" | "deepSearchTab";
  /** The tab's own stylesheets, as paths under `media/`, in cascade order. */
  styles: string[][];
};

/**
 * The document of a tab that lists commits and offers the commit menu
 * (`src/webview/commitMenu.ts`): the Reflog and Deep Search tabs. It follows
 * the GGL Diff tab's CSP pattern (`diffTabHtml.ts`): nothing by default,
 * styles from the extension, and scripts only with this document's nonce, so
 * no `unsafe-eval`. The tabs show no images, so there is no `img-src`. Their
 * data arrives later by message.
 */
export function buildCommitTabHtml(
  webview: Pick<vscode.Webview, "asWebviewUri" | "cspSource">,
  extensionPath: string,
  { id, styles }: CommitTabDocument
): string {
  const nonce = getNonce();
  const uri = (...parts: string[]) =>
    webview.asWebviewUri(buildExtensionUri(extensionPath, ...parts));
  const ownStyles = styles
    .map((parts) => `<link rel="stylesheet" type="text/css" href="${uri("media", ...parts)}">`)
    .join("\n");
  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="UTF-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src ${webview.cspSource} 'unsafe-inline'; script-src ${webview.cspSource} 'nonce-${nonce}';">
<meta name="viewport" content="width=device-width, initial-scale=1.0">
<link rel="stylesheet" type="text/css" href="${uri("media", "tokens.css")}">
<link rel="stylesheet" type="text/css" href="${uri("media", "checkbox.css")}">
<link rel="stylesheet" type="text/css" href="${uri("media", "select.css")}">
<link rel="stylesheet" type="text/css" href="${uri("media", "dialogs.css")}">
${ownStyles}
<style>
html, body, #${id} { height: 100%; margin: 0; padding: 0; }
.ggl-reflog .reflog-row.contextMenuActive,
.ggl-reflog .reflog-row.dialogActive {
  background: var(--vscode-list-hoverBackground, var(--ngg-neutral-overlay-subtle));
}
#contextMenu li.contextMenuItem[aria-disabled="true"] {
  opacity: 0.5;
  cursor: not-allowed;
}
#contextMenu li.contextMenuItem[aria-disabled="true"]:hover {
  background-color: var(--ngg-transparent);
  color: var(--vscode-menu-foreground);
}
@media (forced-colors: active) {
  #contextMenu li.contextMenuItem[aria-disabled="true"] {
    opacity: 1;
    color: GrayText;
  }
}
</style>
</head>
<body><div id="${id}"></div><script nonce="${nonce}" src="${uri("out", `${id}.min.js`)}"></script></body>
</html>`;
}
