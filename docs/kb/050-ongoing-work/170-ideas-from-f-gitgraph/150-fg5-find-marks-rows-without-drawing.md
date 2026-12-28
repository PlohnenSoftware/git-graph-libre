---
summary: >-
  FG5, small: each key in Find changes the classes of the marked rows instead of
  drawing the whole table, so a key takes 16 ms instead of 84 ms at 1,000 rows.
  Also repairs three bugs of today: a `git status` for each key while the
  staging panel is open, the old table drawn over an error message, and stash
  rows that Find counts but never scrolls to. Holds the tested code, what may
  not change, the tests, and what F-GitGraph's search does beyond ours.
---

# FG5 — Find marks rows without drawing

Status: integrated `76dec6fd` (`2026-12-25`, pull request #130)

Needs: —

Branch: `perf/find-marks-rows`

Pull request title: `perf(find): mark the matching rows without drawing the table
again`

Read first: "FG3 — What drawing every row costs", for the measurements.

This is follow-up 1 of FG3. It is a universal improvement, so it has no setting.
The engine, the messages and the texts don't change.

## Touch

- `src/webview/main.ts`: `clearFind()` (`:2188`), `updateFindQuery()` (`:2199`),
  `navigateFind()` (`:2241`), `revealActiveFindMatch()` (`:2269`), one new
  function
- `tests/webview/rendering.test.ts`, or a new `tests/webview/findMarks.test.ts`
- `CHANGELOG.md`

Line numbers are those of `44e4824f`.

## Why

Each key, each step to the next match, and closing Find run `renderTable()` and
`renderGraph()`. That replaces every row on the page. Only two classes really
change: `findMatch` on the matches and `findMatchActive` on the current one.

| Loaded rows | Today | Only the classes |
| --- | --- | --- |
| 250 | 25 ms | 10 ms |
| 1,000 | 84 ms | 16 ms |
| 5,000 | 483 ms | 43 ms |
| 1,000, computer four times slower | 431 ms | 41 ms |

Measured for FG3 in headless Edge, with a loop that changed only the classes. The
function below does the same, but was itself run only in the test environment.

**Three bugs of today go away with it.** The first two were reproduced
`2026-12-25` against the real page code:

1. **Each key starts Git.** With the staging panel open, `renderTable()` calls
   `restoreUncommittedDetails()`, which asks for the changes again. Three keys and
   one step made four `git status` runs. The panel is also gone until Git answers.
2. **The old table covers an error.** After a load has failed, one key in Find
   draws the previous commits over the error message.
3. **Find doesn't scroll to a stash row.** Stash rows match and are counted, but
   `revealActiveFindMatch()` looks only for `tr.commit`.

## The change

Replace the two calls `this.renderTable(); this.renderGraph();` in `clearFind()`,
`updateFindQuery()` and `navigateFind()` with `this.markFindMatches();`:

```ts
  /** Shows the matches on the rows that are there; drawing them again isn't needed. */
  private markFindMatches() {
    const matches = new Set(this.findMatches);
    const active = this.findMatches[this.activeFindMatchIndex] ?? -1;
    const rows = this.tableElem.querySelectorAll<HTMLElement>("tr.commit, tr.stashGraphRow");
    for (const row of rows) {
      const index = Number(row.dataset.id);
      row.classList.toggle("findMatch", matches.has(index));
      row.classList.toggle("findMatchActive", index === active);
    }
  }
```

In `revealActiveFindMatch()`, look for both kinds of row, as
`navigateCommitDetails()` (`:2769`) does:

```ts
`tr.commit[data-id="${id}"],tr.stashGraphRow[data-id="${id}"]`
```

This code was tried on a copy in memory. There were no status requests, the rows
stayed the same elements, the panel stayed open and the error stayed visible. The
188 tests of the ten test files around it passed. The change to
`revealActiveFindMatch()` came later and hasn't been run.

## Why it is safe

- **`renderGraph()` isn't needed.** The two classes change only the background and
  an inner shadow (`media/commit-details.css:93`–`:115`), so no row changes its
  height.
- **Opening and closing the Find bar keeps rows and graph together.** The bar
  (`#topBar`) stands before `#content`, and `#content` holds both. FG3 listed this
  as a trap; it isn't one.
- `classList.toggle(name, value)` leaves a row alone that already has the right
  classes.
- Open menus, the focused row and a blinking row survive, because no row is
  replaced.
- On the loading and error screens, there are no rows, so nothing happens.

## What may not change

- `renderCommitRow()`, `renderStashGraphRow()` and `renderCommitRowAttributes()`
  keep setting both classes. Every other drawing needs them.
- `render()` keeps calling `recomputeFindMatches()` before it draws. A refresh
  moves rows, and the matches are row numbers.
- `renderTable()` resets `pendingTableRender`. The new function must not: a redraw
  that is still due would be lost.
- The uncommitted row (`*`) never matches (`src/webview/commitFind.ts`).

## Tests

Existing ones that touch Find: `rendering.test.ts` (`:412`, `:2090`–`:2165`,
`:2364`–`:2401`, `:3038`, `:3197`), `keyboardNavigation.test.ts` (`:195`, `:259`),
`commitFind.test.ts`, `settingsSearch.test.ts`, `tableStyles.test.ts` (`:319`).

New ones:

1. A key and a step to the next match keep the same row element (`toBe`, not
   `toEqual`).
2. With the staging panel open, a key and a step send no `uncommittedDetails`, and
   the panel stays.
3. After a failed load, a key leaves the error on the page.
4. A stash row gets both classes, and Find scrolls to it.
5. Clearing Find removes both classes from every row.
6. A refresh after a key draws the same classes again, on the moved rows.
7. A redraw that was due before the key (`pendingTableRender`) still happens.

## Not in this slice

- Waiting for a pause in typing. At 16 ms per key it isn't needed.
- Drawing only the visible rows. The maintainer dropped it (FG3, follow-up 2).
- New ways to search. See below.

## What F-GitGraph's search does beyond ours

For later, if the maintainer wants a better Find (`search.store.ts`). None of it
is planned.

- **Words with a field.** `author:anna fix` finds commits by Anna that also
  contain "fix". `hash:` matches the start of a hash. All words must match, each
  anywhere in the title or the body. Ours takes the whole text as one phrase.
- **Dimming.** Rows that don't match are drawn at 55% opacity. With the function
  above, that is one more class on the table and one CSS rule, still without
  drawing.
- **It scrolls by row number times row height**, because rows off the screen don't
  exist there. We draw all rows, so we don't need that.

Its limit is the same as ours: it searches the loaded rows. For the whole history,
we have the search button beside Find.

## Acceptance

- The seven new tests pass, and so do the old ones, unchanged.
- In a real VS Code with 1,000 rows and the staging panel open, typing in Find
  starts no Git command (see the output channel) and the panel doesn't flicker.
- `CHANGELOG.md` names the faster Find and the three bugs.

## Report

- **Agent / date:** Gemini 4 Neon (agy), 2026-12-25 02:07
- **Branch and commits:** `perf/find-marks-rows` —
  - `f8842b74` G `docs(kb): claim FG5 for Gemini 4 Neon (agy)`
  - `9f281974` G `perf(find): mark matching rows without redrawing the table (FG5)`
  - `45651cee` G `docs(changelog): note faster Find and the three Find bug fixes (FG5)`
  - (plus this report commit)
- **Pull request:** none yet (opened by the manager)
- **Changelog and docs:** Added `[Unreleased]` entries under `Changed` and `Fixed` in `CHANGELOG.md` covering faster Find and the three repaired bugs; updated `Status` and `Report` in `docs/kb/050-ongoing-work/170-ideas-from-f-gitgraph/150-fg5-find-marks-rows-without-drawing.md`. `README.md` had no Find references to update.
- **Files changed:** `src/webview/main.ts` (+17/−8), `tests/webview/findMarks.test.ts` (+542/−0), `CHANGELOG.md` (+14/−0), `docs/kb/050-ongoing-work/170-ideas-from-f-gitgraph/150-fg5-find-marks-rows-without-drawing.md`
- **Tests added or changed:** Added `tests/webview/findMarks.test.ts` (7 new tests; 6 of 7 failed against unmodified `src/webview/main.ts` before the fix). Targeted webview suite (`findMarks.test.ts`, `rendering.test.ts`, `keyboardNavigation.test.ts`, `commitFind.test.ts`, `settingsSearch.test.ts`, `tableStyles.test.ts`, `inPlaceRefresh.test.ts`): 181 → 188 passed (7 files).
- **Gates:**
  - `slice-check node node_modules/vitest/vitest.mjs run --project webview tests/webview/findMarks.test.ts tests/webview/rendering.test.ts tests/webview/keyboardNavigation.test.ts tests/webview/commitFind.test.ts tests/webview/settingsSearch.test.ts tests/webview/tableStyles.test.ts tests/webview/inPlaceRefresh.test.ts --maxWorkers=2 --testTimeout 60000` — 7 files, 188 passed (0 failed)
  - `slice-check node node_modules/typescript/bin/tsc -p ./src --noEmit` — pass (0 errors)
  - `slice-check node node_modules/typescript/bin/tsc -p ./src/webview --noEmit` — pass (0 errors)
  - `slice-check node node_modules/typescript/bin/tsc -p ./tests --noEmit` — pass (0 errors)
  - `slice-check node node_modules/@biomejs/biome/bin/biome check --config-path biome.strict.jsonc --error-on-warnings src/webview/main.ts tests/webview/findMarks.test.ts` — pass (2 files, 0 errors, 0 warnings)
  - `slice-check node docs/kb/housekeeping.mjs --check` — pass
  - Sonar: integrator
- **Acceptance:**
  - Seven new tests pass, and existing Find-related tests pass unchanged — met (188/188 passed; 6 of 7 new tests verified failing before the fix).
  - Real VS Code manual check with 1,000 rows and staging panel open — not run in this headless slice environment (launching VS Code is forbidden); covered programmatically by `findMarks.test.ts` asserting zero `uncommittedDetails` requests and unchanged `#commitDetails` DOM node.
  - `CHANGELOG.md` names the faster Find and the three bugs — met.
- **Deviations from the slice:** `revealActiveFindMatch()` queries `this.tableElem.querySelector(...)` instead of `document.querySelector(...)` to stay scoped to `#commitTable` consistently with `markFindMatches()`.
- **Open questions / follow-ups:** Manual smoke check in a live VS Code window with 1,000 rows and the staging panel open remains for the maintainer/integrator.
