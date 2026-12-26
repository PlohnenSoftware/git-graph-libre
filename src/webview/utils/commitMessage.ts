// SPDX-License-Identifier: AGPL-3.0-or-later

import type { IssueLinkingConfig } from "@/types";
import { escapeHtml } from "./html";
import { isSafeUrl, linkifyText, renderExternalLink } from "./linkify";

const listItem = /^([-*]|\d+\.)[ \t]+/;
const heading = /^(#{1,6})[ \t]+/;
const openingFence = /^```[ \t]*(?:[\w+-]+[ \t]*)?$/;
const closingFence = /^```$/;
const whitespace = /\s/;
const boldOpeningSigns = new Set([
  "(",
  "[",
  "{",
  "<",
  '"',
  "'",
  "‘",
  "“",
  "‚",
  "„",
  "«",
  "‹",
  "〈",
  "《",
  "「",
  "『",
  "【",
  "〔",
  "（",
  "［",
  "｛"
]);
const punctuationRanges: readonly (readonly [number, number])[] = [
  [0x21, 0x2f],
  [0x3a, 0x40],
  [0x5b, 0x60],
  [0x7b, 0x7e],
  [0xa1, 0xa1],
  [0xab, 0xab],
  [0xb7, 0xb7],
  [0xbb, 0xbb],
  [0xbf, 0xbf],
  [0x2010, 0x2027],
  [0x2030, 0x205e],
  [0x3001, 0x303f],
  [0xff01, 0xff0f],
  [0xff1a, 0xff20],
  [0xff3b, 0xff40],
  [0xff5b, 0xff65]
];

type ListLevel = { indent: number; tag: "ol" | "ul" };
type InlineEdit = { start: number; end: number; html: string };

export function formatCommitMessage(text: string, issueLinking: IssueLinkingConfig | null): string {
  const lines = text.split("\n");
  const html: string[] = [];
  const lists: ListLevel[] = [];
  const plain: string[] = [];
  const inline = (value: string) => renderInline(value, issueLinking);
  const lastFence = lines.findLastIndex((line) => closingFence.test(line.trim()));
  const flushPlain = () => {
    if (plain.length === 0) return;
    html.push(inline(plain.join("\n")));
    plain.length = 0;
  };

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const content = line.trimStart();
    const indent = indentation(line, line.length - content.length);
    const item = listItem.exec(content);
    if (item !== null) {
      flushPlain();
      appendListItem(html, lists, indent, item[1], inline(content.slice(item[0].length)));
      continue;
    }

    closeLists(html, lists, content === "" ? -1 : indent - 1);
    const title = heading.exec(content);
    if (i < lastFence && openingFence.test(content.trimEnd())) {
      flushPlain();
      const start = ++i;
      while (!closingFence.test(lines[i].trim())) i++;
      html.push(`<pre><code>${escapeHtml(lines.slice(start, i).join("\n"))}</code></pre>`);
    } else if (title !== null) {
      flushPlain();
      const tag = `h${title[1].length}`;
      html.push(`<${tag}>${inline(content.slice(title[0].length))}</${tag}>`);
    } else if (lists.length > 0) {
      html.push("<br>", inline(content));
    } else {
      plain.push(line);
    }
  }

  closeLists(html, lists, -1);
  flushPlain();
  return html.join("");
}

function indentation(line: string, end: number): number {
  let indent = 0;
  for (let i = 0; i < end; i++) {
    indent += line[i] === "\t" ? 4 - (indent % 4) : 1;
  }
  return indent;
}

function appendListItem(
  html: string[],
  lists: ListLevel[],
  indent: number,
  marker: string,
  content: string
) {
  closeLists(html, lists, indent);
  const tag = marker.endsWith(".") ? "ol" : "ul";
  const current = lists.at(-1);
  if (current?.indent === indent && current.tag === tag) {
    html.push("</li><li>", content);
    return;
  }
  if (current?.indent === indent) closeLists(html, lists, indent - 1);

  const number = marker.slice(0, -1);
  const start = tag === "ol" && number !== "1" ? ` start="${escapeHtml(number)}"` : "";
  html.push(`<${tag}${start}><li>`, content);
  lists.push({ indent, tag });
}

function closeLists(html: string[], lists: ListLevel[], indent: number) {
  let level = lists.at(-1);
  while (level !== undefined && level.indent > indent) {
    html.push(`</li></${level.tag}>`);
    lists.pop();
    level = lists.at(-1);
  }
}

// Index partners up front so an unmatched opener never rescans a long suffix.
function indexPartners(line: string): Map<number, number> {
  const partners = new Map<number, number>();
  const square: number[] = [];
  const round: number[] = [];
  let tick: number | undefined;

  for (const { 0: marker, index } of line.matchAll(/`+|[[\]()]/g)) {
    if (marker === "[") square.push(index);
    else if (marker === "(") round.push(index);
    else if (marker === "]" || marker === ")") {
      const start = (marker === "]" ? square : round).pop();
      if (start !== undefined) partners.set(start, index);
    } else if (marker === "`") {
      if (tick !== undefined) partners.set(tick, index);
      tick = index;
    }
  }
  return partners;
}

function renderInline(text: string, issueLinking: IssueLinkingConfig | null): string {
  const html: string[] = [];
  let cursor = 0;
  let offset = 0;
  for (const line of text.split("\n")) {
    for (const edit of inlineEdits(line)) {
      html.push(linkifyText(text.slice(cursor, offset + edit.start), issueLinking), edit.html);
      cursor = offset + edit.end;
    }
    offset += line.length + 1;
  }
  html.push(linkifyText(text.slice(cursor), issueLinking));
  return html.join("");
}

function inlineEdits(line: string): InlineEdit[] {
  const partners = indexPartners(line);
  const edits: InlineEdit[] = [];
  const boldOpeners: InlineEdit[] = [];
  let cursor = 0;

  for (const { 0: marker, index } of line.matchAll(/`+|\*+|!?\[/g)) {
    if (index < cursor) continue;
    if (marker === "**") {
      if (boldOpeners.length > 0 && isBoldCloser(line, index)) {
        boldOpeners.pop();
        edits.push({ start: index, end: index + 2, html: "</strong>" });
      } else if (isBoldOpener(line, index)) {
        const opener = { start: index, end: index + 2, html: "<strong>" };
        edits.push(opener);
        boldOpeners.push(opener);
      }
      continue;
    }
    const edit = readInlineSpan(line, marker, index, partners);
    if (edit === undefined) continue;
    edits.push(edit);
    cursor = edit.end;
  }
  if (boldOpeners.length === 0) return edits;
  const unmatched = new Set(boldOpeners);
  return edits.filter((edit) => !unmatched.has(edit));
}

function isBoldOpener(line: string, index: number): boolean {
  const next = line.charAt(index + 2);
  if (next === "" || next === "/" || whitespace.test(next)) return false;
  if (index === 0) return true;
  const previous = line.charAt(index - 1);
  return whitespace.test(previous) || boldOpeningSigns.has(previous);
}

function isBoldCloser(line: string, index: number): boolean {
  if (index === 0) return false;
  const previous = line.charAt(index - 1);
  if (previous === "/" || whitespace.test(previous)) return false;
  const next = line.charAt(index + 2);
  if (next === "" || whitespace.test(next)) return true;
  return next !== "/" && next !== "*" && isPunctuationSign(next);
}

function isPunctuationSign(character: string): boolean {
  const code = character.codePointAt(0) ?? 0;
  return punctuationRanges.some(([low, high]) => code >= low && code <= high);
}

function readInlineSpan(
  line: string,
  marker: string,
  start: number,
  partners: ReadonlyMap<number, number>
): InlineEdit | undefined {
  if (marker === "`") {
    const end = partners.get(start);
    if (end === undefined) return;
    return { start, end: end + 1, html: `<code>${escapeHtml(line.slice(start + 1, end))}</code>` };
  }
  if (marker !== "[" && marker !== "![") return;

  const labelEnd = partners.get(start + marker.length - 1);
  if (labelEnd === undefined || line[labelEnd + 1] !== "(") return;
  const urlEnd = partners.get(labelEnd + 1);
  if (urlEnd === undefined) return;

  const url = line.slice(labelEnd + 2, urlEnd);
  const label = line.slice(start + marker.length, labelEnd);
  const html =
    marker === "[" && isSafeUrl(url)
      ? renderExternalLink({ url, displayText: label })
      : escapeHtml(line.slice(start, urlEnd + 1));
  return { start, end: urlEnd + 1, html };
}
