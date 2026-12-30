// SPDX-License-Identifier: AGPL-3.0-or-later

import * as vscode from "vscode";

import { LABEL_CHARS } from "@/backend/checkpoint/format";
import * as l10n from "@/l10n";

import type { CheckpointUi } from "./checkpointDialog";

export function createVsCodeCheckpointUi(): CheckpointUi {
  return {
    notify: async (message, button) =>
      (await vscode.window.showInformationMessage(message, button)) === button,
    confirm: async (message, detail, button) => {
      const options = { modal: true, detail };
      return (await vscode.window.showWarningMessage(message, options, button)) === button;
    },
    pick: async (items, placeHolder) => {
      const options = { placeHolder, matchOnDescription: true, matchOnDetail: true };
      return (await vscode.window.showQuickPick(items, options))?.value;
    },
    askLabel: async (isValid) =>
      vscode.window.showInputBox({
        prompt: l10n.t("agentTools.checkpoint.label"),
        validateInput: (label) =>
          isValid(label) ? undefined : l10n.t("agentTools.checkpoint.labelInvalid", LABEL_CHARS)
      }),
    busy: async (title, work) =>
      vscode.window.withProgress({ location: vscode.ProgressLocation.Notification, title }, () =>
        work()
      ),
    tell: (message) => {
      void vscode.window.showInformationMessage(message);
    },
    warn: (message) => {
      void vscode.window.showWarningMessage(message);
    }
  };
}

/** Windows and macOS find a file under a name of any case. */
function normalized(file: string): string {
  const slashed = file.replaceAll("\\", "/");
  return process.platform === "linux" ? slashed : slashed.toLowerCase();
}

/** Files below any of the folders that are open with changes that are not on disk. */
export function unsavedFiles(folders: string[]): string[] {
  const below = folders.map((folder) => `${normalized(folder)}/`);
  // A document can have no tab, and a custom editor or a notebook is no text document.
  const tabs = vscode.window.tabGroups.all
    .flatMap((group) => group.tabs)
    .filter((tab) => tab.isDirty)
    .map((tab) => (tab.input as { uri?: vscode.Uri } | undefined)?.uri);
  const documents = vscode.workspace.textDocuments
    .filter((document) => document.isDirty)
    .map((document) => document.uri);
  const files = [...tabs, ...documents].flatMap((uri) => {
    const file = uri?.scheme === "file" ? normalized(uri.fsPath) : "";
    const folder = below.find((candidate) => file.startsWith(candidate));
    return folder === undefined ? [] : [file.slice(folder.length)];
  });
  return [...new Set(files)];
}
