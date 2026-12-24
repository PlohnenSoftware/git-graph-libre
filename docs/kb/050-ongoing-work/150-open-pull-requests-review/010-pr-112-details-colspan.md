---
summary: >-
  Review (`2026-12-24`) of PR #112 (`fix/details-colspan`, closes #111):
  replaces hardcoded `colspan="5"`/`colspan="6"` with `visibleColumnCount()` so
  hidden columns no longer create phantom columns under `table-layout: fixed`.
  Licensing, SPDX headers, SSH signature, and non-malicious code checks all
  pass. Recommended verdict: worth incorporating (merge after full gate and
  SonarQube).
---

# PR #112 — Keep column widths when details open with hidden columns

- **URL:** [PlohnenSoftware/git-graph-libre#112](https://github.com/PlohnenSoftware/git-graph-libre/pull/112)
- **Author:** Norbert Székely (`sznorbert07`, `FIRST_TIME_CONTRIBUTOR`)
- **Branch / Commit:** `sznorbert07:fix/details-colspan` → `main` (`78474f81`),
  1 commit `844aa37f8503048c8f57c88186d6416c4ce39997` (`Co-Authored-By: Claude Opus 5.6`)
- **Linked issue:** `Closes #111` (description) and
  `Closes PlohnenSoftware/git-graph-libre#111` (commit body)
- **Diff size:** 8 files changed, `+304 / −7`
- **Verdict:** **Worth incorporating — Merge** (subject to maintainer full gate
  + SonarQube `ZAM` `OK` and minor merge conflict resolution if `#115` lands
  first).

## Problem and technical verification

Verified directly against `main` (`78474f81`):

- `media/table.css:138` sets `#commitTable.fixedLayout table { table-layout: fixed; }`
  once any column has been resized.
- `media/table.css:140–148` hides Date, Author, Commit, and Signature columns
  using `display: none` on `th:nth-child(3..6)` and `tr:not(#commitDetails) > td:nth-child(3..6)`.
  Because Signature is hidden by default (`showSignatureColumn: false`), a
  default table has **5** visible columns, not 6.
- Meanwhile, four full-width rows in `#commitTable` hardcoded their spans to 6
  total columns:
  - `src/webview/commitDetailsView.ts:71`: `'<td></td><td colspan="5">'`
  - `src/webview/uncommittedDetailsView.ts:74`: `'<td></td><td colspan="5">'`
  - `src/webview/main.ts:4289` (`renderNoCommitsRow`): `colspan="6"`
  - `src/webview/main.ts:4317` (`emptyGraphRow`): `colspan="6"`
- In CSS `table-layout: fixed`, `display: none` columns do not occupy table
  slots. A row spanning 6 slots in a 5-slot table forces the browser to create
  a phantom 6th column with `auto` width, which splits the remaining width
  equally with Description (halving Description from `694px` to `347px` at
  `1200px` width in the reporter's Chrome measurement, and worse when more
  columns are hidden).

## File-by-file code audit

1. **`src/webview/main.ts` (`+14 / −2`):**
   - Adds `FIXED_COLUMN_COUNT = 2` (Graph and Description, which cannot be
     hidden) and `visibleColumnCount()` returning
     `FIXED_COLUMN_COUNT + HIDEABLE_COLUMNS.length - this.hiddenColumns.size`.
     Because `this.hiddenColumns` is a `Set<HideableColumn>` of at most 4
     entries, `visibleColumnCount()` is strictly bounded to `[2, 6]` and
     `visibleColumnCount() - 1` to `[1, 5]`.
   - Passes `this.visibleColumnCount()` into `renderNoCommitsRow()` and
     `emptyGraphRow`, and `contentColumnCount: this.visibleColumnCount() - 1`
     into `showUncommittedDetails()` and `showCommitDetails()`.
   - **Checked callers and live updates:**
     - `toggleColumnVisibility()` (`main.ts:8651`) calls `renderTable()`, which
       rebuilds `noCommitsRow`/`emptyGraphRow`, calls `restoreExpandedCommit()`
       (re-calling `showCommitDetails()`), and calls
       `restoreUncommittedDetails()` (re-querying and re-calling
       `showUncommittedDetails()`).
     - `applyExtensionSettings()` (`main.ts:2833–2864`) updates
       `this.hiddenColumns` when `git-graph-libre.columns.signature` changes
       and immediately calls `this.renderTable()`.
     - Audited every `colspan=` across `src/webview/`: the only remaining
       occurrences are dialog forms (`colspan="2"` in `main.ts` and
       `reflogTab/dialogs.ts`) and the interactive rebase editor
       (`colspan="5"` in `rebaseEditor/view.ts`, which has no hideable
       columns). No other full-width commit-table row was missed.
2. **`src/webview/commitDetailsView.ts` (`+6 / −2`):**
   - Adds required `contentColumnCount: number` to `RenderCommitDetailsOptions`
     and interpolates `` `<td></td><td colspan="${contentColumnCount}">` ``.
   - Adds `// SPDX-License-Identifier: AGPL-3.0-or-later AND MIT` on line 1.
3. **`src/webview/uncommittedDetailsView.ts` (`+5 / −2`):**
   - Adds required `contentColumnCount: number` to
     `RenderUncommittedDetailsOptions` and interpolates
     `` `<td></td><td colspan="${contentColumnCount}">` ``.
   - Already carries `// SPDX-License-Identifier: AGPL-3.0-or-later`.
4. **`tests/webview/commitDetailsView.test.ts` (`+4 / −0`) &
   `tests/webview/uncommittedDetailsView.test.ts` (`+9 / −1`):**
   - Updates all six existing test call sites to pass `contentColumnCount: 5`.
   - Adds `// SPDX-License-Identifier: AGPL-3.0-or-later` to
     `commitDetailsView.test.ts` (`uncommittedDetailsView.test.ts` already had
     it).
   - Verified via repo-wide search that no other file in `src/` or `tests/`
     calls `renderCommitDetailsRowHtml` or `renderUncommittedDetailsRowHtml`.
5. **`tests/webview/hiddenColumnSpan.test.ts` (`+251`, new):**
   - Clean, thorough 18-test Vitest/jsdom suite covering all 4 column-visibility
     combinations (`default` 5 cols, `all` 6 cols, `Date hidden` 4 cols,
     `only graph + description` 2 cols) across both details panels and both
     empty-table rows, plus toggling a column while commit details or
     uncommitted details are open.
   - Uses OKLCH colors (`oklch(65% 0.16 250)`, `oklch(90% 0.25 150 / 0.42)`),
     no `var`, no `any`, no non-null assertions.
   - Minor non-blocking test nit: `beforeEach(() => vi.restoreAllMocks())` sits
     inside the first `describe.each` block rather than file-level `afterEach`,
     so the `window.scrollTo` spy from the second `describe` persists until
     file teardown (harmless in Vitest per-file isolation).
6. **`CHANGELOG.md` (`+7 / −0`) &
   `docs/kb/040-reference/030-webview-ui-styling-guide.md` (`+8 / −0`):**
   - Clear `[Unreleased]` `### Fixed` entry and standing KB styling rule.
   - Front matter and `# Title` of the styling guide are untouched, so
     `kb:check` stays green.
   - Note: touches the exact same insertion lines as PR `#115`; keep both
     entries when merging both PRs.

## Licensing, signature, and clean-room verification

- **PR License section:** Both boxes under **All contributions** ticked `[x]`;
  **Only code I wrote myself** kept and `[x]` ticked; **Includes third-party
  code** deleted.
- **Commit signature:** `844aa37f` carries a GitHub-verified SSH signature
  (`verified: true`, `reason: "valid"`).
- **Clean-room check:** 100% original DOM column counting built strictly on
  Git Graph Libre's own `HIDEABLE_COLUMNS` and `hiddenColumns` set. Zero
  borrowed identifiers, CSS, or logic from post-MIT Git Graph or
  `vscode-git-graph-rs`.
- **SPDX header verification (checked against `git log --follow --diff-filter=A`):**
  - `src/webview/commitDetailsView.ts`: created `2026-07-02` (`c49ddb60`,
    split out of MIT-lineage `src/webview/main.ts`) → `AGPL-3.0-or-later AND MIT`
    (**exact match**).
  - `src/webview/main.ts`: already `AGPL-3.0-or-later AND MIT` (**exact match**).
  - `src/webview/uncommittedDetailsView.ts`: already `AGPL-3.0-or-later`
    (**exact match**).
  - `tests/webview/commitDetailsView.test.ts`: created from scratch
    `2026-07-02` (`c49ddb60`) → `AGPL-3.0-or-later` (**exact match**).
  - `tests/webview/uncommittedDetailsView.test.ts`: already
    `AGPL-3.0-or-later` (**exact match**).
  - `tests/webview/hiddenColumnSpan.test.ts`: new file →
    `AGPL-3.0-or-later` (**exact match**).

## Non-malicious code & security audit

- **Programmatic character scan:** 0 hidden control characters, 0 Unicode
  bidirectional/zero-width/BOM characters, 0 non-ASCII characters across the
  entire 17.9 KB diff.
- **Code security check:** `contentColumnCount` is a typed `number` derived
  strictly from internal integer constants and `Set.size` (range `1..5`). No
  user-controlled strings enter the new HTML templates, no external network or
  filesystem calls, no process spawning, no build/script/dependency changes.
- **Verdict:** Confirmed non-malicious.

## Remaining checks for maintainer before merge

- Run `pnpm run package`, `pnpm run test`, `pnpm run l10n:check`,
  `pnpm run kb:check`, `pnpm run test:coverage`, and `pnpm run sonar:scan`
  (`ZAM` `OK`).
- Optional quick manual check in VS Code with resized columns and Signature
  hidden.
- Credit `Norbert Székely (sznorbert07)` in `NOTICE.md`,
  `src/webview/contributors.ts`, `package.json`, and `CHANGELOG.md` once
  merged.
