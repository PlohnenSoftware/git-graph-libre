// SPDX-License-Identifier: AGPL-3.0-or-later

import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const read = (...path: string[]) => readFileSync(join(process.cwd(), ...path), "utf8");
const css = read("media", "select.css");

/** Every rule that styles a select, with the stylesheet it is in. */
const SURFACES: [file: string, selector: string][] = [
  ["settings.css", ".settingsOverrideSelect"],
  ["settings.css", ".settingsEnumInput"],
  ["dialogs.css", "#dialog table.dialogForm select"],
  ["rebase-editor.css", ".rebaseEditorActionSelect"],
  ["blame-tab/blame-tab.css", ".ggl-blame .blame-heat-select"],
  ["reflog-tab/reflog-tab.css", ".ggl-reflog select.reflog-control"]
];

function rulesFor(source: string, selector: string): string {
  const escaped = selector.replaceAll(/[.*+?^${}()|[\]\\]/g, String.raw`\$&`);
  const rules = [...source.matchAll(new RegExp(`^${escaped} \\{[^}]+\\}`, "gm"))];
  return rules.map((rule) => rule[0]).join("\n");
}

describe("select arrow", () => {
  it("replaces the browser's arrow with a triangle that turns while open", () => {
    const closed = rulesFor(css, "select");
    expect(closed).toContain("appearance: none;");
    expect(closed).toContain("from -45deg at 50% 100%");
    expect(closed).toContain("currentColor");
    const open = rulesFor(css, "select:open");
    expect(open).toContain("from 135deg at 50% 0");
    expect(open).toContain("currentColor");
  });

  it.each(SURFACES)("is not erased by a background shorthand in %s %s", (file, selector) => {
    const rules = rulesFor(read("media", file), selector);
    expect(rules).toContain("background-color:");
    expect(rules).not.toMatch(/\bbackground(-image)?:/);
  });

  it.each([
    ["the graph", ["webviewHtml.ts"]],
    ["the Reflog tab", ["reflogTab", "reflogTabHtml.ts"]],
    ["the Blame tab", ["blameTab", "blameTabHtml.ts"]]
  ])("is loaded by %s", (_name, path) => {
    expect(read("src", "extension", ...path)).toContain('"select.css"');
  });

  it("stays visible with forced colors, which drop gradients and fill transparent borders", () => {
    expect(css).toMatch(/@media \(forced-colors: active\) \{\s*select \{\s*appearance: auto;/);
    const dropdown = read("media", "dropdown.css");
    const forced = dropdown.slice(dropdown.indexOf("@media (forced-colors: active)"));
    expect(forced).toMatch(
      /^@media[^{]+\{\s*\.dropdownCurrentValue:after \{\s*forced-color-adjust: none;/
    );
    expect(forced.match(/border-color: [^;]*CanvasText/g)).toHaveLength(2);
  });
});
