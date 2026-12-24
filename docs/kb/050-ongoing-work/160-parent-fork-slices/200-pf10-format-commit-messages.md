---
summary: >-
  PF10, last, medium: an opt-in setting, `commitDetails.formatMessage`, that
  formats the message in commit details: lists, headings, code, bold and links. A
  small formatter of our own, no dependency, and it leaves `*x*`, `_x_` and
  `__x__` alone. Closes the Markdown item of Phase 10. Holds what our own commits
  contain and the safety rules.
---

# PF10 — Format the message in commit details

Status: ready, but last: build PF1 to PF9 first (maintainer, `2026-12-24`)

Needs: PF1 to PF9

Upstream issue: [#53](https://github.com/asispts/neo-git-graph/issues/53)

Branch: `feat/format-commit-messages`

Pull request title: `feat(details): add a setting that formats commit messages as Markdown`

Read first: the register one level up, above all "A new setting"; "Parent fork
issues", #53 (Future work); Phase 10 (Future work);
`src/webview/utils/linkify.ts`, all of it.

## Touch

- The files of a new setting, listed in the register
- a new `src/webview/utils/commitMessage.ts`
- `src/webview/utils/linkify.ts`: only to share code
- `src/webview/commitDetailsView.ts`: `body` in `renderCommitDetailsSummary()`
  (`:114`)
- `src/webview/main.ts`: the call that renders the details (`:9552`)
- `media/commit-details.css`
- a new `tests/webview/commitMessage.test.ts`,
  `tests/webview/commitDetailsView.test.ts`
- `docs/kb/060-future-work/010-roadmap-open-phases/050-phase-10-advanced-history-text-and-integrations.md`:
  the Markdown item
- `CHANGELOG.md`

## Why

The bodies of our own 2,209 commits have 12,378 lines with text in them. This is
what is in there:

| What | Lines | What to do |
| --- | --- | --- |
| List items (`-`, `*`, `1.`) | 857 | Format |
| `` `code` `` | 750 | Format |
| Trailers such as `Co-Authored-By:` | 2,304 | **Keep each on its own line** |
| `[text](link)`, mostly from Dependabot | 289 | Format |
| Tables, from Dependabot | 50 | Leave as text |
| `**bold**` | 23 | Format |
| `# Heading` | 9 | Format |
| `*text*` | 19 | **Leave as text.** Many are file patterns: `engine/native/*/*.node` |
| `__text__` | 2 | **Leave as text.** Both are code: `__proto__` |

## Why no library

markdown-it and marked follow the full rules, so they turn `__init__` bold and take
the stars out of `src/*.ts lib/*.ts` (tried with markdown-it 14.3.4). They also
join lines, which would run the trailers together. We need seven rules, not all of
them. And the extension has a single dependency today.

## Steps

1. Add the setting `git-graph-libre.commitDetails.formatMessage`, off by default,
   title "Format Commit Messages", in the group `commitsStagingDiff`.
2. Write the formatter as a pure function from text to HTML:
   - **Blocks:** lists, also nested by their indent; headings, from `#` to
     `######`; code between lines with three backticks; and everything else as
     text that keeps its line breaks.
   - **Inside a line:** `` `code` ``, `**bold**`, `[text](link)`, plain links, and
     issue links.
   - An indented line that follows a list item belongs to that item.
   - Nothing is formatted inside code. A sign without its partner stays as it is.
3. Use it for the body when the setting is on. When it is off,
   `linkifyText()` runs as today.
4. Style headings only slightly larger than the text. The panel is small.

## Safety

- Commit messages come from anyone. Escape every piece of text with `escapeHtml()`,
  and never pass HTML from a message through.
- Links only to `http:` and `https:`. Everything else stays text. `isSafeUrl()` in
  `linkify.ts` decides that already. The link needs the class `externalLink` and
  the attributes that `linkifyText()` sets, or a click does nothing.
- Images stay text: the page may not load any, and a picture would tell its server
  that you looked at the commit.
- No regular expression that can take very long on a long line. Try one with
  100,000 stars, brackets or backticks.

## Not in this slice

- The rows of the graph: 15 of our subjects contain a backtick.
- The Blame tab's popover, the tag details and the search.
- Emoji codes such as `:tada:`, and a body in the row itself. Both stay open in
  Phase 10.
- Tables, quotes and italics.

## Acceptance

- With the setting off, the HTML is exactly the same as today.
- With it on, lists, headings, code, bold and links are formatted. `__init__`,
  `src/*.ts lib/*.ts` and `*and*` look as they were written.
- Five trailers in a row show on five lines.
- Issue links and plain links still work, also inside a list item.
- `<script>`, `[x](javascript:alert(1))` and `![x](https://example.com/a.png)` show
  as text or as a harmless link.
- A message without any of these signs looks the same with the setting on and off.
- Turning the setting on or off in Settings changes the open details at once.
- `check-l10n.js` reports everything complete.

## Checks

The commands are in the register.

## Report

Not started.
