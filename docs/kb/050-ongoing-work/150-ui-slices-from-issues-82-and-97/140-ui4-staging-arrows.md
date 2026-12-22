---
summary: >-
  UI4, maintainer request of `2026-12-22`, no issue: the buttons that stage and
  unstage a file in the uncommitted-changes panel point left and right instead
  of up and down, at the pane the file moves to. Staged is the left pane, so
  unstage points right and stage points left. One line of code and its test.
---

# UI4 — Staging arrows left and right

Status: done — awaiting integration

Needs: —

Issue: none. The maintainer asked for it directly. Your commits name the pull
request only, and its title and description name no issue.

Branch: `fix/staging-arrows-left-right`

Pull request title: `fix(staging): point the stage and unstage arrows left and right`

Read first: `AGENTS.md`; `docs/kb/README.md` and every *always read* section;
Multi-agent releases (Rules); the register one level up, all of it.

## Touch

- `src/webview/uncommittedDetailsView.ts`: only `renderUncommittedFileItem()`
  (`:200`)
- `tests/webview/uncommittedDetailsView.test.ts`: the test "offers unstage on
  staged rows and stage on unstaged rows" (`:87`)
- this file: the `Status:` line and `## Report`

## Why

Maintainer, `2026-12-22`: "these arrows for stating and unstaging should be left
and right arrow not up and down". The uncommitted-changes panel has two panes
side by side, Staged on the left and Unstaged on the right. No media query
stacks them (`media/commit-details.css:115` and `:273`). The buttons on the rows
draw an arrow down and an arrow up, so they point away from where the file goes.

## Steps

1. In `renderUncommittedFileItem()`, use `octicon("arrow-right")` for a staged
   row, which unstages, and `octicon("arrow-left")` for an unstaged row, which
   stages. Both icons are in `src/octicons.ts` already. Add a short comment that
   the arrow points at the pane the file moves to.
2. Update the test. Pin the new icon on each side, and that the old ones are
   gone.

## Not in this slice

- The labels and tooltips ("Unstage File", "Stage File") stay as they are.
- Folder rows have no button, and get none.
- The up and down arrows in the find row, the blame tab and the rebase editor
  stay. They really do move up and down.
- The bullets in the Staged tree are a separate finding. See the register.

## Acceptance

- A staged row shows a right arrow, and an unstaged row a left arrow.
- Clicking them stages and unstages as before.
- No other icon changes.

## Checks

The commands are in the register, under Checks. Run Biome on both files, the
`src/webview` and `tests` typechecks, and the tests `uncommittedDetailsView`,
`uncommittedDetails` and `inPlaceRefresh`.

## Report

- **Agent / date:** Gemini 4 Neon (agy), 2026-12-22 22:39
- **Branch and commits:** `fix/staging-arrows-left-right`
  - `96808f1b G docs(kb): claim UI4 staging arrows slice (UI4)`
  - `5584b40e G fix(staging): point stage and unstage arrows left and right (UI4)`
  - plus this report commit (its hash is not recorded here)
- **Pull request:** #106, ready for review
- **Files changed:** `src/webview/uncommittedDetailsView.ts` (+3/−1); `tests/webview/uncommittedDetailsView.test.ts` (+6/−2); `docs/kb/050-ongoing-work/150-ui-slices-from-issues-82-and-97/140-ui4-staging-arrows.md` (status and report only)
- **Tests added or changed:** updated `renderUncommittedDetailsRowHtml > offers unstage on staged rows and stage on unstaged rows` in `tests/webview/uncommittedDetailsView.test.ts` to assert `svg.octicon-arrow-right` on staged rows, `svg.octicon-arrow-left` on unstaged rows, and the absence of `svg.octicon-arrow-down` and `svg.octicon-arrow-up`. No test added or removed; count before and after: 10 in `uncommittedDetailsView.test.ts` (46 across the 3 targeted webview test files).
- **Gates:**
  - `node node_modules/@biomejs/biome/bin/biome check --config-path biome.strict.jsonc --error-on-warnings src/webview/uncommittedDetailsView.ts tests/webview/uncommittedDetailsView.test.ts`: exit 0 (2 files checked, 0 errors/warnings; pre-existing schema version info `2.6.10` vs CLI `2.6.11`)
  - `node node_modules/typescript/bin/tsc -p ./src/webview --noEmit`: exit 0
  - `node node_modules/typescript/bin/tsc -p ./tests --noEmit`: exit 0
  - `node node_modules/vitest/vitest.mjs run --project webview tests/webview/uncommittedDetailsView.test.ts tests/webview/uncommittedDetails.test.ts tests/webview/inPlaceRefresh.test.ts --testTimeout 60000 --maxWorkers=2`: exit 0 (3 test files passed, 46/46 tests passed)
  - `node docs/kb/housekeeping.mjs --check`: exit 0
  - l10n: n/a (no user-visible text changed); Rust arm: n/a (no `engine/**` change); full test suite / coverage: integrator; Sonar: integrator
- **Acceptance:**
  - A staged row shows a right arrow, and an unstaged row a left arrow: met (`renderUncommittedFileItem()` uses `octicon("arrow-right")` for staged rows and `octicon("arrow-left")` for unstaged rows, pinned by `tests/webview/uncommittedDetailsView.test.ts`, 10/10 passed).
  - Clicking them stages and unstages as before: met (button class, `data-filepath`, `data-section`, `title`, and `aria-label` are unchanged; `tests/webview/uncommittedDetails.test.ts` and `tests/webview/inPlaceRefresh.test.ts` passed, 46/46 across the 3 files).
  - No other icon changes: met (only `renderUncommittedFileItem()` changed in `src/webview/uncommittedDetailsView.ts`; all other `arrow-up` and `arrow-down` usages are untouched).
- **Deviations from the slice:** Added `// SPDX-License-Identifier: AGPL-3.0-or-later` on line 1 of both touched `.ts` files per the standing *always read* SPDX license identifier rule (`050-spdx-license-identifiers.md`; both files were authored clean-room on `2026-09-07` in `f5c47409`). No other deviations.
- **Open questions / follow-ups:** none.
