// SPDX-License-Identifier: AGPL-3.0-or-later

import { beforeEach, describe, expect, it, vi } from "vitest";

import { createVsCodeCheckpointUi, unsavedFiles } from "@/extension/agentTools/checkpointUi";

const { shown, opened } = vi.hoisted(() => ({
  shown: {
    information: vi.fn(),
    warning: vi.fn(),
    pick: vi.fn(),
    input: vi.fn()
  },
  opened: { tabs: [] as unknown[], documents: [] as unknown[] }
}));

vi.mock("@/l10n", () => ({ t: (key: string) => key }));
vi.mock("vscode", () => ({
  ProgressLocation: { Notification: 15 },
  window: {
    showInformationMessage: shown.information,
    showWarningMessage: shown.warning,
    showQuickPick: shown.pick,
    showInputBox: shown.input,
    withProgress: (_options: unknown, work: () => unknown) => work(),
    tabGroups: {
      get all() {
        return [{ tabs: opened.tabs }];
      }
    }
  },
  workspace: {
    get textDocuments() {
      return opened.documents;
    }
  }
}));

const at = (fsPath: string, scheme = "file") => ({ scheme, fsPath });
const documentAt = (file: string, isDirty = true, scheme = "file") => ({
  isDirty,
  uri: at(file, scheme)
});

beforeEach(() => {
  for (const mock of Object.values(shown)) mock.mockReset();
  opened.tabs = [];
  opened.documents = [];
});

describe("files that are only changed in an editor", () => {
  it("are found in documents and in tabs, once each, below the folders only", () => {
    opened.documents = [
      documentAt("/work/repo/a.txt"),
      documentAt("/work/repo/saved.txt", false),
      documentAt("/work/repo-two/b.txt"),
      documentAt("/work/repo/old.txt", true, "git-graph-libre"),
      documentAt("/link/c.txt")
    ];
    opened.tabs = [
      { isDirty: true, input: { uri: at("/work/repo/a.txt") } },
      { isDirty: true, input: { uri: at("/work/repo/notes.ipynb") } },
      { isDirty: false, input: { uri: at("/work/repo/other.ipynb") } },
      { isDirty: true, input: undefined }
    ];
    expect(unsavedFiles(["/work/repo", "/link"]).sort()).toEqual(["a.txt", "c.txt", "notes.ipynb"]);
    expect(unsavedFiles(["/elsewhere"])).toEqual([]);
  });

  it.runIf(process.platform === "win32")("are found under a path of any case and slash", () => {
    opened.documents = [documentAt("c:\\Work\\Repo\\Sub\\A.txt")];
    expect(unsavedFiles(["C:/work/repo"])).toEqual(["sub/a.txt"]);
  });
});

describe("the dialogs in VS Code", () => {
  it("go on only for their own button, and the one that writes is modal", async () => {
    const ui = createVsCodeCheckpointUi();
    shown.information.mockResolvedValueOnce("Review").mockResolvedValueOnce(undefined);
    expect(await ui.notify("text", "Review")).toBe(true);
    expect(await ui.notify("text", "Review")).toBe(false);
    // Without options, so that it takes no focus.
    expect(shown.information).toHaveBeenCalledWith("text", "Review");

    shown.warning.mockResolvedValueOnce("Save").mockResolvedValueOnce(undefined);
    expect(await ui.confirm("title", "detail", "Save")).toBe(true);
    expect(await ui.confirm("title", "detail", "Save")).toBe(false);
    expect(shown.warning).toHaveBeenCalledWith("title", { modal: true, detail: "detail" }, "Save");
  });

  it("give the value of the picked item, and nothing for none", async () => {
    const ui = createVsCodeCheckpointUi();
    const items = [{ label: "one", value: 1 }];
    shown.pick.mockResolvedValueOnce(items[0]).mockResolvedValueOnce(undefined);
    expect(await ui.pick(items, "which")).toBe(1);
    expect(await ui.pick(items, "which")).toBeUndefined();
  });
});
