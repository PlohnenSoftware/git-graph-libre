// SPDX-License-Identifier: AGPL-3.0-or-later

import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const css = readFileSync(join(process.cwd(), "media/deep-search-tab/deep-search-tab.css"), "utf8");
const body = css.replace(/\/\*[\s\S]*?\*\//g, "");

const rule = (selector: string) => {
  const start = body.indexOf(`${selector} {`);
  return start < 0 ? "" : body.slice(start, body.indexOf("}", start));
};

describe("the Deep Search tab's styles", () => {
  it("colors through theme tokens and OKLCH fallbacks, never raw literals", () => {
    expect(body).not.toMatch(/#[0-9a-fA-F]{3,8}\b/);
    expect(body).not.toMatch(/\b(?:rgba?|hsla?)\(/);
    expect(body).toContain("--deep-search-unreachable: var(--vscode-editorWarning-foreground,");
  });

  it("roots every rule at the tab, so none reaches the Reflog tab's", () => {
    const selectors = [...body.matchAll(/^\s*([^@{}]+?)\s*\{/gm)]
      .flatMap((match) => match[1].split(","))
      .map((selector) => selector.trim())
      .filter((selector) => selector !== "to");
    expect(selectors.length).toBeGreaterThan(20);
    expect(selectors.filter((selector) => !selector.startsWith(".ggl-deep-search"))).toEqual([]);
  });

  it("marks unreachable rows and the note that explains them alike", () => {
    const bar = "box-shadow: inset 3px 0 0 var(--deep-search-unreachable);";
    expect(rule(".ggl-deep-search .deep-search-unreachable > .reflog-cell:first-child")).toContain(
      bar
    );
    expect(rule(".ggl-deep-search .deep-search-note-unreachable")).toContain(bar);
    // Forced colors drop shadows and tints.
    const forced = body.slice(body.indexOf("@media (forced-colors: active)"));
    expect(forced).toContain("border-left: 3px solid Highlight;");
  });

  it("gives the message the free width and never scrolls sideways for an author", () => {
    expect(rule(".ggl-deep-search .deep-search-subject")).toContain("width: 100%;");
    expect(rule(".ggl-deep-search .deep-search-author")).toContain("max-width: 160px;");
  });

  it("holds the spinner still for reduced motion", () => {
    const reduced = body.slice(body.indexOf("@media (prefers-reduced-motion: reduce)"));
    expect(reduced).toContain(".ggl-deep-search .deep-search-spinner { animation: none; }");
  });

  it("hides the count badge although its class sets a display", () => {
    expect(rule(".ggl-deep-search .deep-search-count[hidden]")).toContain("display: none;");
  });
});
