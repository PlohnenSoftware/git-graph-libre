---
summary: >-
  PF9, small: an opt-in setting, `repository.colorCommitTypes`, that colors the
  type word at the start of a commit message (`feat`, `fix`, `docs`, `test`,
  `refactor`, `perf`) in the graph, with the colors of the Reflog tab. Holds the
  mapping, how often each word occurs, and the traps with muted rows.
---

# PF9 — Color commit types

Status: integrated `fe37dfa6` (`2026-12-25`, pull request #135)

Needs: —

Upstream issue: [#86](https://github.com/asispts/neo-git-graph/issues/86). The
maintainer chose "Color by type" out of the ways to do it.

Branch: `feat/pf9-color-commit-types`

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

- **Agent / date:** Gemini 4 Neon (agy), 2026-12-25 12:56
- **Branch and commits:** `feat/pf9-color-commit-types`
  - `73d6281d G docs(kb): claim PF9 for Gemini 4 Neon (agy)`
  - `e5930728 G feat(settings): add repository.colorCommitTypes setting (PF9)`
  - `e7a15599 G style(graph): add commit-type tokens and muted-row-safe rules (PF9)`
  - `d82aa3c0 G feat(graph): color Conventional Commits type prefixes when enabled (PF9)`
  - `0d97b6fc G fix(styles): apply light-theme token fallbacks in High Contrast Light (PF9)`
  - `c48d5d09 G docs(graph): document repository.colorCommitTypes in README and CHANGELOG (PF9)`
  - `0b9f7cc5 G docs(kb): record PF9 report and mark done (PF9)`
  - plus this PR-number report update commit
- **Pull request:** #135, ready for review
- **Changelog and docs:** Added user-facing entry under `[Unreleased]` / `### Added` in `CHANGELOG.md` and a `repository.colorCommitTypes` row in `README.md`'s Configuration table.
- **Files changed:** 25 files changed before this report (`+391 / -3` from `git diff --stat 4973d353..HEAD`):
  - Manifest & l10n: `package.json` (+5), `package.nls.json` (+2), `package.nls.nl.json` (+2), `package.nls.pl.json` (+2), `package.nls.zh-cn.json` (+2), `package.nls.zh-tw.json` (+2)
  - Source & CSS: `src/config.ts` (+1), `src/types.ts` (+1), `src/extension/webviewHtml.ts` (+1), `src/webview/global.d.ts` (+1), `src/webview/settingsGroups.ts` (+1), `src/webview/main.ts` (+25 / -2), `media/tokens.css` (+19), `media/commit-details.css` (+21)
  - Tests: `tests/backend/config.test.ts` (+9), `tests/backend/manifest.test.ts` (+1), `tests/webview/graph.test.ts` (+1), `tests/webview/rendering.test.ts` (+246), `tests/webview/settingsWidget.test.ts` (+1), `tests/webview/tableStyles.test.ts` (+33), `tests/webview/telemetryConsentScreen.test.ts` (+1), `tests/webview/webviewHtml.test.ts` (+2)
  - Docs: `README.md` (+1), `CHANGELOG.md` (+10), `docs/kb/050-ongoing-work/160-parent-fork-slices/190-pf9-color-commit-types.md`
- **Tests added or changed:**
  - `tests/backend/config.test.ts`: +2 tests (`colorCommitTypes` default/opt-in + manifest defaults table); `config.test.ts` + `manifest.test.ts` total: 133 passed (up from 130)
  - `tests/backend/manifest.test.ts`: +1 case in boolean defaults table
  - `tests/webview/webviewHtml.test.ts`: extended visual settings assertion with `colorCommitTypes: true`
  - `tests/webview/telemetryConsentScreen.test.ts`, `tests/webview/graph.test.ts`: updated `Config` fixtures
  - `tests/webview/settingsWidget.test.ts`: added `graphAppearance` group assertion for `repository.colorCommitTypes`
  - `tests/webview/tableStyles.test.ts`: +1 test verifying all 6 `--ngg-commit-type-*` aliases in `:root`, `body.vscode-light`, `body.vscode-high-contrast-light`, and `:not(.mutedCommit)` rules (`tableStyles.test.ts` + `reflogTabCss.test.ts`: 41 passed, up from 40)
  - `tests/webview/rendering.test.ts`: +1 comprehensive test covering off/on parity, all 6 types, scope/`!` variants, non-matches, `chore`, HTML escaping (`fix: <b>`, `fix(<b>): <i>`), muted merge & non-HEAD rows, bold checked-out commit, stash row exemption, and live Settings toggle (`rendering.test.ts`: 115 passed, up from 114)
- **Gates:**
  - `slice-check node node_modules/@biomejs/biome/bin/biome check --config-path biome.strict.jsonc --error-on-warnings <touched files>`: passed (0 errors, 0 warnings across all touched `.ts` and `.json` files)
  - `slice-check node node_modules/typescript/bin/tsc -p ./src --noEmit`: passed
  - `slice-check node node_modules/typescript/bin/tsc -p ./src/webview --noEmit`: passed
  - `slice-check node node_modules/typescript/bin/tsc -p ./tests --noEmit`: passed
  - `slice-check node scripts/check-l10n.js`: passed (100% complete across en, nl, pl, zh-cn, zh-tw; 1201 bundle keys, 165 package.nls keys)
  - `slice-check node node_modules/vitest/vitest.mjs run --project backend tests/backend/config.test.ts tests/backend/manifest.test.ts --maxWorkers=2 --testTimeout 60000`: 2 files, 133 passed
  - `slice-check node node_modules/vitest/vitest.mjs run --project webview tests/webview/webviewHtml.test.ts tests/webview/telemetryConsentScreen.test.ts tests/webview/graph.test.ts tests/webview/settingsWidget.test.ts --maxWorkers=2 --testTimeout 60000`: 4 files, 57 passed
  - `slice-check node node_modules/vitest/vitest.mjs run --project webview tests/webview/tableStyles.test.ts tests/webview/reflogTab/reflogTabCss.test.ts --maxWorkers=1 --testTimeout 60000`: 2 files, 41 passed
  - `slice-check node node_modules/vitest/vitest.mjs run --project webview tests/webview/rendering.test.ts --maxWorkers=1 --testTimeout 60000`: 1 file, 115 passed
  - `slice-check node docs/kb/housekeeping.mjs --check`: passed (verified after this edit)
  - Sonar: integrator
- **Acceptance:**
  - Setting off keeps row HTML identical: met (`rendering.test.ts` compares full `row.outerHTML` before enabling and after disabling)
  - `feat: x`, `feat(a): x`, `feat!: x`, `feat(a)!: x` color `feat` only; `feature: x`, `Feat: x`, `feat x`, `my feat: x` stay plain: met (`rendering.test.ts`)
  - `fix: <b>` (and `fix(<b>): <i>`) shows literal characters and adds no element beyond the single type span: met (`rendering.test.ts`)
  - Toggling in Settings updates open graph immediately: met (`applyBooleanExtensionSetting` + `renderTable()` verified via `receiveExtensionSetting` in `rendering.test.ts`)
  - Dark, light, and high-contrast themes inspected including selected, open, bold, muted, and search-hit rows: met (rendered in headless Edge against real `media/tokens.css`, `base.css`, `table.css`, and `commit-details.css` across Dark+, Light+, Light OKLCH fallbacks, High Contrast Dark, and High Contrast Light; caught and fixed High Contrast Light missing the light OKLCH fallback for `refactor`)
  - `check-l10n.js` complete: met (100% across all 5 languages)
- **Deviations from the slice:**
  - Typed `colorCommitTypes?: boolean` as optional on `GitGraphViewState` in `src/types.ts` (matching recent opt-in booleans like `multiMergeShowLaneMode`, `showPullButton`, and `showStatusStrip`, defaulting via `viewState.colorCommitTypes ?? false` in `src/webview/main.ts`), avoiding edits to ~40 unrelated webview test fixtures while still asserting it in `webviewHtml.test.ts`, `telemetryConsentScreen.test.ts`, `graph.test.ts`, and `rendering.test.ts`.
  - Re-declared `--ngg-commit-type-*` aliases inside `body.vscode-light` as well as `:root` because CSS custom properties resolve `var()` at the declaring element, and added `body.vscode-high-contrast-light` to that light-theme block so High Contrast Light receives the darkened OKLCH fallback for `--ngg-commit-type-refactor` (no new color literals added).
  - Branch carries the slice ID (`feat/pf9-color-commit-types`, renamed from `feat/color-commit-types`).
- **Open questions / follow-ups:** None.
