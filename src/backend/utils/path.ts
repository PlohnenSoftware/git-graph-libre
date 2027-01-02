// SPDX-License-Identifier: AGPL-3.0-or-later AND MIT
import * as fs from "node:fs";

import type * as vscode from "vscode";

export function isDirectory(filePath: string) {
  return new Promise<boolean>((resolve) => {
    fs.stat(filePath, (err, stats) => {
      resolve(err ? false : stats.isDirectory());
    });
  });
}

export function doesPathExist(filePath: string) {
  return new Promise<boolean>((resolve) => {
    fs.stat(filePath, (err) => resolve(!err));
  });
}

export function getPathFromUri(uri: vscode.Uri) {
  return uri.fsPath.replaceAll("\\", "/");
}

export function getPathFromStr(str: string) {
  return str.replaceAll("\\", "/");
}
