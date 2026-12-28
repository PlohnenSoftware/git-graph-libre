// SPDX-License-Identifier: AGPL-3.0-or-later
import * as fs from "node:fs";
import * as path from "node:path";

import { afterEach, describe, expect, it, vi } from "vitest";

import { setSeasonalTabIconHoliday, tabIconPaths } from "@/extension/tabIcon";

vi.mock("vscode", () => ({
  Uri: { file: (fsPath: string) => ({ fsPath }) }
}));

const EXTENSION = path.join("/", "extension");
const resource = (name: string) => ({ fsPath: path.join(EXTENSION, "resources", name) });

describe("tabIconPaths", () => {
  afterEach(() => {
    setSeasonalTabIconHoliday(null);
  });

  it("returns the color light/dark pair for the color variant", () => {
    expect(tabIconPaths(EXTENSION, "color")).toEqual({
      light: resource("webview-icon-color-light.svg"),
      dark: resource("webview-icon-color-dark.svg")
    });
  });

  it("returns the grey light/dark pair for the grey variant", () => {
    expect(tabIconPaths(EXTENSION, "grey")).toEqual({
      light: resource("webview-icon-grey-light.svg"),
      dark: resource("webview-icon-grey-dark.svg")
    });
  });

  it("returns the seasonal pair for the color variant during a holiday window", () => {
    setSeasonalTabIconHoliday("halloween");
    expect(tabIconPaths(EXTENSION, "color")).toEqual({
      light: resource(path.join("holidays", "webview-icon-halloween-light.svg")),
      dark: resource(path.join("holidays", "webview-icon-halloween-dark.svg"))
    });
  });

  it("keeps the standard grey pair during a holiday window", () => {
    setSeasonalTabIconHoliday("christmas");
    expect(tabIconPaths(EXTENSION, "grey")).toEqual({
      light: resource("webview-icon-grey-light.svg"),
      dark: resource("webview-icon-grey-dark.svg")
    });
  });

  it.each(["christmas", "new-year", "valentines", "easter", "halloween"])(
    "ships the %s seasonal icon pair under resources/holidays",
    (holiday) => {
      for (const theme of ["light", "dark"]) {
        const file = path.join(
          process.cwd(),
          "resources",
          "holidays",
          `webview-icon-${holiday}-${theme}.svg`
        );
        expect(fs.existsSync(file), file).toBe(true);
      }
    }
  );
});

/**
 * Every editor tab Git Graph Libre opens, keyed by the view type it passes
 * to `window.createWebviewPanel`, with the file that gives it the logo.
 *
 * This table backs the rule "Every Git Graph Libre tab carries the logo"
 * (Reference, under the Webview UI Styling Guide). The Statistics tab shipped
 * with VS Code's generic file icon because the slice that branded the other
 * tabs named them one by one, so nothing failed when a new tab appeared. A tab
 * missing from this table now fails the scan below, and a listed tab must set
 * its icon through `tabIconPaths`, the one helper every tab shares.
 */
const TAB_ICON_OWNERS: Readonly<Record<string, string>> = {
  "git-graph-libre": "src/extension/webviewPanel.ts",
  "git-graph-libre.blameTab": "src/extension/blameTab/blameTabPanel.ts",
  "git-graph-libre.boardTab": "src/extension/boardTab/boardTabPanel.ts",
  "git-graph-libre.deepSearchTab": "src/extension/deepSearchTab/deepSearchTabPanel.ts",
  "git-graph-libre.diffTab": "src/extension/diffTab/diffTabPanel.ts",
  "git-graph-libre.reflogTab": "src/extension/reflogTab/reflogTabPanel.ts",
  "git-graph-libre.statsTab": "src/extension/statsTab/statsTabPanel.ts"
};

const CREATE_CALL = /window\.createWebviewPanel\(/g;
const CREATE_CALL_WITH_VIEW_TYPE = /window\.createWebviewPanel\(\s*"([^"]+)"/g;
const ICON_FROM_HELPER = /\.iconPath\s*=\s*tabIconPaths\(/;

const repoFile = (relative: string) => path.join(process.cwd(), relative);

function listTypeScriptFiles(directory: string): string[] {
  return fs.readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
    const full = path.join(directory, entry.name);
    if (entry.isDirectory()) return listTypeScriptFiles(full);
    return entry.name.endsWith(".ts") ? [full] : [];
  });
}

const sources = listTypeScriptFiles(repoFile("src")).map((file) => ({
  file: path.relative(process.cwd(), file),
  text: fs.readFileSync(file, "utf8")
}));

describe("every Git Graph Libre tab carries the logo", () => {
  it("names the view type of every panel it creates with a string literal", () => {
    // A view type held in a constant would slip past the scan below.
    const unnamed = sources
      .filter(
        ({ text }) =>
          [...text.matchAll(CREATE_CALL)].length !==
          [...text.matchAll(CREATE_CALL_WITH_VIEW_TYPE)].length
      )
      .map(({ file }) => file);
    expect(unnamed).toEqual([]);
  });

  it("lists every tab the extension opens, so none can skip the logo", () => {
    const opened = sources
      .flatMap(({ text }) => [...text.matchAll(CREATE_CALL_WITH_VIEW_TYPE)].map((m) => m[1]))
      .sort();
    expect(
      opened,
      "A new tab must set its icon with tabIconPaths() and be added to TAB_ICON_OWNERS."
    ).toEqual(Object.keys(TAB_ICON_OWNERS).sort());
  });

  it.each(Object.entries(TAB_ICON_OWNERS))(
    "%s sets its icon through tabIconPaths in %s",
    (_viewType, file) => {
      expect(fs.readFileSync(repoFile(file), "utf8")).toMatch(ICON_FROM_HELPER);
    }
  );
});
