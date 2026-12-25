---
summary: >-
  PF9, small: an opt-in setting, `repository.colorCommitTypes`, that colors the
  type word at the start of a commit message (`feat`, `fix`, `docs`, `test`,
  `refactor`, `perf`) in the graph, with the colors of the Reflog tab. Holds the
  mapping, how often each word occurs, and the traps with muted rows.
---

# PF9 — Color commit types

Status: claimed by Gemini 4 Neon (agy) on 2026-12-25 01:57

Needs: —

Upstream issue: [#86](https://github.com/asispts/neo-git-graph/issues/86). The
maintainer chose "Color by type" out of the ways to do it.

Branch: `feat/color-commit-types`

Pull request title: `feat(graph): add a setting that colors commit types such as feat and fix`

Read first: the register one level up, above all "A new setting"; "Parent fork
issues", #86 (Future work); Webview UI Styling Guide (Reference).

## Touch

- The files of a new setting, listed in the register
- `src/webview/main.ts`: `renderCommitRow()`
- `media/tokens.css`: six tokens; `media/table.css` or `media/commit-details.css`:
  the rules
- `tests/webview/rendering.test.ts`, `tests/webview/tableStyles.test.ts`
- `CHANGELOG.md`

## What it does

`feat(graph): draw lanes` shows the word `feat` in green. The rest of the message,
also `(graph)` and the colon, keeps the normal text color. A message without such
a word stays as it is.

| Word | Color, the Reflog tab's | In our 2,209 commits |
| --- | --- | --- |
| `feat` | `--ngg-reflog-kind-commit`, green | 423 |
| `fix` | `--ngg-reflog-kind-reset`, red | 240 |
| `docs` | `--ngg-reflog-kind-checkout`, blue | 739 |
| `test` | `--ngg-reflog-kind-rebase`, purple | 212 |
| `refactor` | `--ngg-reflog-kind-merge`, teal | 97 |
| `perf` | `--ngg-reflog-kind-revert`, orange | 18 |

`chore` (136), `build` (30), `ci` (17) and `style` (16) are recognized but not
colored. They are the background noise, and the Reflog tab's gray is too weak for
text of this size.

## Steps

1. Add the setting `git-graph-libre.repository.colorCommitTypes`, off by default,
   title "Color Commit Types", in the group `graphAppearance`.
2. Add tokens of their own, `--ngg-commit-type-feat` and so on, that point at the
   Reflog tab's. Then the two can part later.
3. In `renderCommitRow()`, when the setting is on, look for one of the six words at
   the very start, then an optional scope in brackets, an optional `!`, and a
   colon. Wrap only the word in a span with a class for it.

## Traps

- **A muted row stays muted.** Merge commits and commits outside HEAD's history can
  be dimmed (`.mutedCommit .commitMessage`). Don't color the word there.
- **Escape as before.** Put the span around the word, and send the rest of the
  message through `escapeHtml()`. Never look for the word in escaped text.
- `patchTagCells()` finds the message as a direct child, `.commitMessage`. Keep that
  element, and put the new span inside it.
- The checked-out commit can be bold. The color must work inside `<b>` too.
- Stash rows come from another function and stay as they are.
- The colors come from the theme first and have OKLCH values as a fallback, with a
  set for light themes. Don't write new values.

## Not in this slice

- Coloring the whole message, or coloring by branch: none of our 12 branch colors
  is readable as small text on a dark background.
- The glow of the row, which the issue also shows.
- Own words or own colors, and the commit details, the Reflog tab and the search
  results.

## Acceptance

- With the setting off, the HTML of a row is exactly the same as today.
- With it on, `feat: x`, `feat(a): x`, `feat!: x` and `feat(a)!: x` color `feat`
  only. `feature: x`, `Feat: x`, `feat x` and `my feat: x` stay plain.
- A message such as `fix: <b>` shows its characters and adds no element.
- Turning the setting on or off in Settings changes the open graph at once.
- Dark, light and high-contrast themes were looked at, also with a selected row, an
  open row and a search hit.
- `check-l10n.js` reports everything complete.

## Checks

The commands are in the register.

## Report

Not started.
