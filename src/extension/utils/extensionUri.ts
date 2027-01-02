// SPDX-License-Identifier: AGPL-3.0-or-later AND MIT
import * as path from "node:path";

import * as vscode from "vscode";

export function buildExtensionUri(extensionPath: string, ...pathComps: string[]) {
  return vscode.Uri.file(path.join(extensionPath, ...pathComps));
}
