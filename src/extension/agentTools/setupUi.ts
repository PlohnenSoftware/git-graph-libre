// SPDX-License-Identifier: AGPL-3.0-or-later

import * as vscode from "vscode";

import * as l10n from "@/l10n";

import type { SetupUi } from "./setup";

export function createVsCodeSetupUi(): SetupUi {
  return {
    async offerToEnable() {
      const turnOn = l10n.t("agentTools.enableButton");
      const answer = await vscode.window.showInformationMessage(
        l10n.t("agentTools.enable"),
        { modal: true },
        turnOn
      );
      if (answer !== turnOn) return false;
      await vscode.workspace
        .getConfiguration("git-graph-libre")
        .update("agentTools.enabled", true, vscode.ConfigurationTarget.Global);
      return true;
    },
    pickRepositories: async (items) =>
      vscode.window.showQuickPick(items, {
        canPickMany: true,
        ignoreFocusOut: true,
        matchOnDescription: true,
        placeHolder: l10n.t("agentTools.pick")
      }),
    showError: (message) => {
      void vscode.window.showErrorMessage(message);
    },
    showText: async (content) => {
      const document = await vscode.workspace.openTextDocument({ content, language: "markdown" });
      await vscode.window.showTextDocument(document);
    }
  };
}
