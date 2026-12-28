// SPDX-License-Identifier: AGPL-3.0-or-later
import type * as vscode from "vscode";

import { getNonce } from "@/backend/utils/nonce";
import { buildExtensionUri } from "@/extension/utils/extensionUri";

/**
 * The Worktree Board's document, with the Statistics tab's CSP: nothing by
 * default, styles from the extension, and scripts only with this document's
 * nonce. Its data arrives later by message.
 */
export function buildBoardTabHtml(
  webview: Pick<vscode.Webview, "asWebviewUri" | "cspSource">,
  extensionPath: string
): string {
  const nonce = getNonce();
  const uri = (...parts: string[]) =>
    webview.asWebviewUri(buildExtensionUri(extensionPath, ...parts));
  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="UTF-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src ${webview.cspSource} 'unsafe-inline'; script-src ${webview.cspSource} 'nonce-${nonce}';">
<meta name="viewport" content="width=device-width, initial-scale=1.0">
<link rel="stylesheet" type="text/css" href="${uri("media", "tokens.css")}">
<link rel="stylesheet" type="text/css" href="${uri("media", "board.css")}">
<style>html, body, #boardTab { height: 100%; margin: 0; padding: 0; }</style>
</head>
<body><div id="boardTab"></div><script nonce="${nonce}" src="${uri("out", "boardTab.min.js")}"></script></body>
</html>`;
}
