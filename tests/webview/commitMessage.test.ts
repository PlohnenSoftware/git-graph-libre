// SPDX-License-Identifier: AGPL-3.0-or-later

import { describe, expect, it } from "vitest";
import { formatCommitMessage } from "@/webview/utils/commitMessage";
import { linkifyText } from "@/webview/utils/linkify";

const issueLinking = { pattern: "#(\\d+)", urlTemplate: "https://issues.example.test/$1" };

function render(text: string): HTMLDivElement {
  const host = document.createElement("div");
  host.innerHTML = formatCommitMessage(text, issueLinking);
  return host;
}

describe("formatCommitMessage", () => {
  it("escapes tags and leaves images and unsupported destinations as text", () => {
    const lines = [
      "<script>alert(1)</script>",
      '<img src="local">',
      "[x](javascript:alert(1))",
      "[x](data:text/html,test)",
      "[x](command:git-graph-libre.view)",
      "[x](//example.test/path)",
      "![x](https://example.test/a.png)"
    ];
    const host = render(lines.join("\n"));

    expect(host.querySelector("script, img, a")).toBeNull();
    expect(host.textContent).toBe(lines.join(""));
  });

  it("escapes the label and the entire destination attribute", () => {
    const url = `https://example.test/?q="data-probe='message'"&p=<b>`;
    const label = `<b>"quoted" & 'plain'</b>`;
    const link = render(`[${label}](${url})`).querySelector("a");

    expect(link?.getAttributeNames()).toEqual(["class", "href", "target", "rel"]);
    expect(link?.className).toBe("externalLink");
    expect(link?.getAttribute("href")).toBe(url);
    expect(link?.getAttribute("target")).toBe("_blank");
    expect(link?.getAttribute("rel")).toBe("noopener noreferrer");
    expect(link?.textContent).toBe(label);
    expect(link?.children).toHaveLength(0);
  });

  it.each(["*", "[", "]", "`", "[x](", "`**["])("handles long lines of %s promptly", (marker) => {
    const message = marker.repeat(100_000);
    const start = performance.now();

    expect(formatCommitMessage(message, null).length).toBeGreaterThan(0);
    expect(performance.now() - start).toBeLessThan(2_000);
  });

  it("trims a long URL suffix of unmatched brackets promptly", () => {
    const url = "https://example.test/a[b]";
    const suffix = "]".repeat(100_000);
    const start = performance.now();

    const html = formatCommitMessage(url + suffix, null);
    expect(performance.now() - start).toBeLessThan(2_000);
    expect(html).toBe(linkifyText(url, null) + suffix);
  });

  it("preserves plain HTML, literal italics, glob patterns, and unmatched signs", () => {
    const message =
      "Fix #42 & clean up\n\n__init__ _x_ *and* src/*.ts lib/*.ts\n**bold [label]( `code";
    expect(formatCommitMessage(message, issueLinking)).toBe(linkifyText(message, issueLinking));
  });

  it.each([
    "src/**/*.ts lib/**/*.ts",
    "ignore **/node_modules and **/out",
    "2 ** 3 and 4 ** 5",
    "prefix**word**",
    "**word **",
    "**word/**.",
    "**word**/suffix",
    "**word**suffix",
    "**word***",
    "**unfinished"
  ])("keeps non-bold asterisks in %s", (message) => {
    expect(formatCommitMessage(message, issueLinking)).toBe(linkifyText(message, issueLinking));
  });

  it.each([
    ["", ""],
    ["a\t", " next"],
    ["(", ")"],
    ["[", "]"],
    ['"', '"'],
    ["'", "'"],
    ["（", "）"],
    ["before ", "!"]
  ])("recognizes bold after %j and before %j", (before, after) => {
    const host = render(`${before}**word**${after}`);

    expect(host.querySelector("strong")?.textContent).toBe("word");
    expect(host.textContent).toBe(`${before}word${after}`);
  });

  it.each(["a ** b ", "**unfinished and "])("finds bold after the unmatched %j", (before) => {
    expect(formatCommitMessage(`${before}**c**`, null)).toBe(`${before}<strong>c</strong>`);
  });

  it("pairs the last opener on a long line of unmatched openers", () => {
    const prefix = "**word ".repeat(100_000);
    const start = performance.now();

    const html = formatCommitMessage(`${prefix}**end**`, null);
    expect(performance.now() - start).toBeLessThan(2_000);
    const end = "<strong>end</strong>";
    expect(html).toHaveLength(prefix.length + end.length);
    expect(html.startsWith(prefix)).toBe(true);
    expect(html.endsWith(end)).toBe(true);
  });

  it("keeps inline code and links inside bold", () => {
    const host = render("**`code`** and **[text](https://example.com)**");

    expect(host.querySelector("strong > code")?.textContent).toBe("code");
    const link = host.querySelector("strong > a.externalLink");
    expect(link?.textContent).toBe("text");
    expect(link?.getAttribute("href")).toBe("https://example.com");
    expect(host.textContent).toBe("code and text");
  });

  it("keeps five consecutive trailers on individual lines", () => {
    const trailers = Array.from({ length: 5 }, (_, i) => `Reviewed-by: Reviewer ${i + 1}`);

    expect(render(trailers.join("\n")).innerHTML.split("<br>")).toEqual(trailers);
  });

  it("renders six heading levels but keeps Git references and extra markers literal", () => {
    const headings = Array.from({ length: 6 }, (_, i) => `${"#".repeat(i + 1)} Heading`);
    const host = render([...headings, "#23", "####### Plain"].join("\n"));
    const headingTags = Array.from(
      host.querySelectorAll("h1, h2, h3, h4, h5, h6"),
      (el) => el.tagName
    );

    expect(headingTags).toEqual(["H1", "H2", "H3", "H4", "H5", "H6"]);
    expect(host.querySelector("a")?.textContent).toBe("#23");
    expect(host.textContent).toContain("####### Plain");
  });

  it("nests lists, preserves ordered starts and groups indented continuation lines", () => {
    const host = render(
      "- First\n  continuation **here**\n  3. Nested #12\n  4. More\n* Second\n5. Ordered\nOutside"
    );

    expect(host.querySelectorAll(":scope > ul > li")).toHaveLength(2);
    expect(host.querySelector("ul > li")?.innerHTML).toContain("First<br>continuation ");
    expect(host.querySelector("ul > li > strong")?.textContent).toBe("here");
    expect(host.querySelector("ul > li > ol")?.getAttribute("start")).toBe("3");
    expect(host.querySelectorAll("ul > li > ol > li")).toHaveLength(2);
    expect(host.querySelector("ol a")?.getAttribute("href")).toBe("https://issues.example.test/12");
    expect(host.querySelector(":scope > ol")?.getAttribute("start")).toBe("5");
    expect(host.lastChild?.textContent).toBe("Outside");
  });

  it("keeps code literal inside bold and fences, including URLs and HTML", () => {
    const host = render(
      "**Run `https://example.test #12 <x> **`**\n```ts\n- **literal**\n<script>\n```\nAfter"
    );

    expect(host.querySelector("strong > code")?.textContent).toBe(
      "https://example.test #12 <x> **"
    );
    expect(host.querySelector("pre > code")?.textContent).toBe("- **literal**\n<script>");
    expect(host.querySelector("script, a, ul")).toBeNull();
    expect(host.lastChild?.textContent).toBe("After");
    expect(render("```\nunfinished").innerHTML).toBe("```<br>unfinished");
  });

  it("keeps indented fenced code inside the current list item", () => {
    const host = render("- Example\n  ```\n  #12 **bold**\n  ```\n- Next");
    expect(host.querySelector("li pre code")?.textContent).toBe("  #12 **bold**");
    expect(host.querySelectorAll("li")).toHaveLength(2);
    expect(host.querySelector("li a, li strong")).toBeNull();
  });

  it("links inline destinations, plain URLs, and issue references in a list", () => {
    const host = render("- [Wiki](https://example.test/a_(b)) https://example.test/plain #42");
    const links = Array.from(host.querySelectorAll("li a.externalLink"), (link) => [
      link.textContent,
      link.getAttribute("href")
    ]);

    expect(links).toEqual([
      ["Wiki", "https://example.test/a_(b)"],
      ["https://example.test/plain", "https://example.test/plain"],
      ["#42", "https://issues.example.test/42"]
    ]);
  });
});
