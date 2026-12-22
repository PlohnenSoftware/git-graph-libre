---
summary: >-
  UI2, part of #82: stop the flicker on scroll. The top bar keeps its height,
  and the status strip and the stash list scroll out of view under a negative
  sticky offset instead of folding to height 0. A strip that is busy or in
  error stays pinned. Holds the cause, the steps, the traps and the tests.
---

# UI2 — No flicker while scrolling

Status: done — awaiting integration

Needs: —

Issue: `#82`. This pull request is only a part of it, so its description says
`Refs #82`, never `Closes`.

Branch: `fix/issue-82-scroll-flicker`

Pull request title: `fix(webview): stop the graph from flickering while scrolling (#82)`

Read first: `AGENTS.md`; `docs/kb/README.md` and every *always read* section;
Multi-agent releases (Rules); the register one level up, all of it; Issue #82
(Future work, Open GitHub issues), above all "The flicker on scroll"; "Graph
and stash UI slices" (History), the part about the stash list's place.

## Touch

- `src/webview/main.ts`: only `observeWebviewScroll()`, `publishTopBarHeight()`,
  `observeTopBarHeight()` and `getStickyOverlayHeight()` (`:8829`–`:8861`), the
  comment at `:7977` that says the stash list folds away, and one private field
  if you need it
- `media/toolbar.css`: the folding rule for the strip (`:209`), the folding rule
  for the stash list (`:407`), one new rule that pins the strip, and the
  comments that describe the folding (`:190`, `:247`, `:279`, `:396`)
- `media/base.css`: only the comment above `#topBar` (`:53`), if it needs it
- `src/webview/componentStatus.ts`: only the comment above `ensurePopup()`
- `tests/webview/tableStyles.test.ts`: only the two tests that pin the folding
  (`:26`–`:40` and `:261`–`:283`)
- `tests/webview/topBarScroll.test.ts` (new)
- `docs/kb/040-reference/030-webview-ui-styling-guide.md`: only the end of the
  bullet "Status strip states", from "Anything that pops out"
- `docs/kb/070-history/100-graph-and-stash-ui-slices.md`: a dated note at the
  paragraph "It folds away on scroll"
- this file: the `Status:` line and `## Report`

## Why

Scrolling sets the class `scrolled` on `#topBar`, which folds the status strip
(24px) and the stash list (up to 320px) to height 0. The bar takes up room in
the page, so the page gets shorter. The browser keeps the rows in place by
lowering `scrollY` by the same amount. Near the top that brings it back to 0,
the bar unfolds, and the next scroll step starts it all again. The rows jump,
and part of the scroll is lost.

## Steps

1. **Keep the height, move the bar.** Stop folding. Give `#topBar` a negative
   sticky `top` as high as the part that may leave the screen, so that this part
   scrolls away with the page and the rest sticks. The order inside the bar
   already suits this: status strip, stash list, toolbar (`#controls`), rebase
   banner. This worked in a prototype:

   ```ts
   const strip = document.getElementById("statusStrip");
   const pinnedStrip = strip === null || strip.dataset.state === "ready" ? 0 : strip.offsetHeight;
   const fold = requireElement("controls").offsetTop - pinnedStrip;
   this.topBarElem.style.top = `${-fold}px`;
   document.documentElement.style.setProperty(
     "--ngg-sticky-top",
     `${this.topBarElem.offsetHeight - fold}px`
   );
   ```

   `--ngg-sticky-top` now holds the height of the part that sticks. That is what
   the column headers and `scroll-margin-top` (`media/table.css`) need.
2. **Pin a strip that has something to say.** While the strip is loading, in an
   action or in error, it has to stay visible when the page is scrolled:

   ```css
   .statusStrip:not([data-state="ready"]) {
     position: sticky;
     top: 0;
     z-index: 1;
   }
   ```
3. **Recompute when the state changes.** The bar's height does not change when
   the strip turns busy, so the `ResizeObserver` does not fire. Watch
   `data-state` on `#statusStrip` with a `MutationObserver` and publish again.
   Keep the `ResizeObserver` with its `resize` fallback, and every existing call
   of `publishTopBarHeight()`.
4. **Fix the other reader of the height.** `getStickyOverlayHeight()` adds the
   whole bar to the column headers. It has to use only the part that sticks, or
   opening commit details while scrolled leaves a gap. Keep the fold in one
   place, so that both readers use the same number.
5. **Remove what is left over.** Both folding rules, the `scrolled` class, and
   its toggling in `observeWebviewScroll()`. That listener must keep calling
   `autoLoadMoreCommitsOnScroll()`. Afterwards nothing in `src/`, `media/` or
   `tests/` mentions `topBar.scrolled`.
6. **Correct the comments and the two knowledge base texts** that say the strip
   and the list fold or collapse. Popups still have to be parented on `body`,
   because the strip clips its overflow and scrolls away.

## Traps

- `offsetTop` of `#controls` is measured from `#topBar`, because a sticky
  element is a positioned one. Check that it stays that way.
- UI3 can hide the strip (`hidden`, `display: none`). Its `offsetHeight` is then
  0, and only the stash list leaves the screen. Don't use `requireElement` for
  the strip here.
- An empty `#stashListSlot` collapses already (`#stashListSlot:empty`). Leave
  that rule alone.
- Don't animate anything here. The bar and the column headers have to move in
  the same frame.
- Don't turn off scroll anchoring (`overflow-anchor`). That was measured and
  rejected: rows still jump.

## Acceptance

- Scrolling changes no height in the top bar and toggles no class on it.
- At the top of the page, the view looks as it does today.
- Scrolled, with a ready strip: the strip and the stash list are off the screen.
  The toolbar, the rebase banner and the column headers are at the top, with no
  gap and no overlap between them.
- Scrolled, with a busy or failed strip: the strip is visible at the top, and
  the rows do not move when it appears or goes away.
- Opening commit details while scrolled puts them right below the column
  headers.
- With `#statusStrip` hidden, all of this still works.
- Tests cover: the offset and `--ngg-sticky-top` with a ready strip and stashes,
  with a busy strip, and with a hidden strip; the recompute when `data-state`
  changes; no `scrolled` class after scrolling; more commits still loading on
  scroll. jsdom has no layout, so give the elements their heights in the test.
- The integrator measures the scrolling in a browser: 0, 3 and 15 stashes with
  four gestures each, with no flicker and no lost distance in any of them.

## Checks

The commands are in the register, under Checks. Run Biome on the touched `.ts`
files, all three typechecks, and these tests: `topBarScroll`, `tableStyles`,
`rendering`, `componentStatus`, `webviewStatusStrip` and `inPlaceRefresh`. Run
`node docs/kb/housekeeping.mjs --check`.

## Report

- **Agent / date:** Gemini 4 Neon (agy), 2026-12-22 22:46
- **Branch and commits:** `fix/issue-82-scroll-flicker`
  - `7124bcf4` G `docs(kb): claim slice UI2 (UI2)`
  - `420927f5` G `fix(webview): scroll status strip and stash list out of view instead of folding (UI2)`
  - `83f2a978` G `test(webview): cover top-bar sticky scroll offset and states (UI2)`
  - `a2c7d4f4` G `docs(kb): update top-bar scroll notes for UI2 (UI2)`
  - `d4891c4a` G `test(webview): fix typecheck issues in topBarScroll test (UI2)`
  - `7baa1560` G `docs(kb): record UI2 report and mark done awaiting integration (UI2)`
  - second-pass commits listed under `### Second pass` below
- **Pull request:** #107, ready for review
- **Files changed (cumulative across both passes):**
  - `src/webview/main.ts` (+40/−27)
  - `media/toolbar.css` (+15/−26)
  - `media/base.css` (+5/−4)
  - `src/webview/componentStatus.ts` (+1/−1)
  - `tests/webview/tableStyles.test.ts` (+15/−21)
  - `tests/webview/topBarScroll.test.ts` (+628/−0, new)
  - `docs/kb/040-reference/030-webview-ui-styling-guide.md` (+2/−1)
  - `docs/kb/070-history/100-graph-and-stash-ui-slices.md` (+7/−1)
  - `docs/kb/050-ongoing-work/150-ui-slices-from-issues-82-and-97/120-ui2-scroll-flicker.md` (status and report)
- **Tests added or changed:**
  - Updated 2 CSS regression tests in `tests/webview/tableStyles.test.ts` (`floats the top bar and pins the status strip only while busy or in error`, `lets the stash list scroll away without collapsing its height`): 32 before, 32 after.
  - Added `tests/webview/topBarScroll.test.ts` (0 before, 8 in first pass, expanded to 10 in second pass — see `### Second pass` below): negative sticky `top` and `--ngg-sticky-top` with ready strip + stashes (and rebase-banner height growth); `MutationObserver` recompute on `data-state` changes (`loading`, `action`, `error`, `ready`); busy strip without stashes (`top: 0px`); hidden `#statusStrip` (with and without stashes, busy/error still unpinned); absent `#statusStrip`; `ResizeObserver` and live `hidden` toggling; no `scrolled` class on scroll with commit auto-loading intact; and all three `scrollCommitDetailsIntoView()` branches with fold offset.
  - Total across the 6 targeted webview suites: 200 before, 208 after first pass, 210 after second pass (all pass).
- **Gates:**
  - `node node_modules/@biomejs/biome/bin/biome check --config-path biome.strict.jsonc --error-on-warnings src/webview/main.ts src/webview/componentStatus.ts tests/webview/tableStyles.test.ts tests/webview/topBarScroll.test.ts`: pass (4 files, 0 warnings, 0 errors)
  - `node node_modules/typescript/bin/tsc -p ./src --noEmit`: pass
  - `node node_modules/typescript/bin/tsc -p ./src/webview --noEmit`: pass
  - `node node_modules/typescript/bin/tsc -p ./tests --noEmit`: pass
  - `node node_modules/vitest/vitest.mjs run --project webview tests/webview/topBarScroll.test.ts tests/webview/tableStyles.test.ts tests/webview/rendering.test.ts tests/webview/componentStatus.test.ts tests/webview/webviewStatusStrip.test.ts tests/webview/inPlaceRefresh.test.ts --maxWorkers=2 --testTimeout 60000`: pass (6 files, 208/208 tests)
  - `node docs/kb/housekeeping.mjs --check`: pass
  - `topBar.scrolled` search in `src/`, `media/`, `tests/`: 0 matches
  - Full test suite / `pnpm run package` / browser scroll measurement: integrator; Sonar: integrator
- **Acceptance:**
  - Scrolling changes no height in the top bar and toggles no class on it: met (`observeWebviewScroll()` no longer toggles `scrolled`, both `#topBar.scrolled` CSS folding rules removed, verified by `tableStyles.test.ts` and `topBarScroll.test.ts`).
  - At the top of the page, the view looks as it does today: met by code and CSS (element order and heights inside `#topBar` are unchanged; real-browser visual check awaits integrator).
  - Scrolled, with a ready strip (strip and stash list off screen; toolbar, rebase banner, and column headers pinned with no gap/overlap): met by code and jsdom layout tests (`top = -controls.offsetTop`, `--ngg-sticky-top = topBar.offsetHeight - fold`, including rebase-banner height growth in `topBarScroll.test.ts`; browser check awaits integrator).
  - Scrolled, with a busy or failed strip (strip visible at top, rows do not move when it appears or goes away): met by CSS (`.statusStrip:not([data-state="ready"])` pinned at `position: sticky; top: 0; z-index: 1`) and `topBarScroll.test.ts` (`MutationObserver` recomputes `top` and `--ngg-sticky-top` across `loading`/`action`/`error`/`ready` without changing `#topBar.offsetHeight`; browser check awaits integrator).
  - Opening commit details while scrolled puts them right below the column headers: *(corrected in second pass)* not met in first pass because `scrollCommitDetailsIntoView()` was outside the initial Touch list and omitted `this.getTopBarFold()`; fixed and verified in unit tests in `### Second pass` below (browser re-measurement awaits integrator).
  - With `#statusStrip` hidden, all of this still works: met (`getTopBarFold()` treats `strip.hidden` and `strip === null` as `0`, `MutationObserver` also watches `hidden`, tested in `topBarScroll.test.ts` for hidden ready/busy/error with and without stashes and live hiding; confirmed by integrator in browser).
  - Tests cover all listed cases with explicit jsdom heights: met (`tests/webview/topBarScroll.test.ts`, 10 tests; `tests/webview/tableStyles.test.ts`, 2 updated tests).
  - Browser scroll measurement (0, 3, and 15 stashes, four gestures each): confirmed met by the integrator on pass 1 (0 of 12 gestures flickered, no scroll distance lost, busy/failed/hidden strips as asked); commit-details scroll positioning awaits the integrator's browser re-measurement after pass 2.
- **Deviations from the slice:**
  - Checked `strip.hidden` alongside `strip === null || strip.dataset.state === "ready"` in `getTopBarFold()`, clamped `fold` and pinned height at `0` with `Math.max(0, ...)`, and watched `["data-state", "hidden"]` in the `MutationObserver` so UI3's live hide/show updates immediately even without `ResizeObserver`.
  - Added the missing `SPDX-License-Identifier: AGPL-3.0-or-later AND MIT` header on line 1 of `media/base.css` (not shared with other slices) per the standing SPDX rule; left line 1 of `src/webview/componentStatus.ts` untouched to stay inside the shared-file boundary with UI3.
- **Open questions / follow-ups:**
  - Browser re-measurement of commit-details scroll positioning and manual VS Code checks (rebase banner, commit details, find row, keyboard focus into stash list while scrolled) remain for the integrator.
  - `src/webview/componentStatus.ts` still lacks an `SPDX-License-Identifier: AGPL-3.0-or-later` header on line 1 (left for UI3, which owns the code changes in that shared file).

### Second pass

- **Agent / date:** Gemini 4 Neon (agy), 2026-12-22 22:51
- **What came back and why:** The integrator's browser check confirmed 0 of 12 scroll gestures flickered (vs 8 of 12 on base), no scroll distance was lost, and busy/failed/hidden strips behaved as requested, but found "Opening commit details while scrolled puts them right below the column headers" was not met. `scrollCommitDetailsIntoView()` in `src/webview/main.ts` reads `detailsRow.offsetTop`, which is measured from `#commitTable` rather than the page, while its `40` and `48` (`40 + 8`) constants assume `#topBar` folded down to its 40px toolbar. Because `#topBar` now keeps its full height, every branch scrolled short by `getTopBarFold()` (shifting details down and cutting them off with stashes).
- **Commits:**
  - `c8d887f0` G `docs(kb): claim slice UI2 for second pass (UI2)`
  - `14800a55` G `fix(webview): add top-bar fold to scrollCommitDetailsIntoView (UI2)`
  - `bddc155e` G `test(webview): cover all three scrollCommitDetailsIntoView branches with fold (UI2)`
  - this report commit: see `git log -1` on the branch
- **What changed:**
  - `src/webview/main.ts` (`scrollCommitDetailsIntoView()` only, +9/−8): computed `const detailsTop = detailsRow.offsetTop + this.getTopBarFold();` once with a short explanatory comment and used `detailsTop` across all five reads in the centered, above-viewport, and below-viewport branches, leaving constants `40`, `8`, and `48` untouched.
  - `tests/webview/topBarScroll.test.ts` (+113/−24; 10 tests total): added branch tests for centered, above-viewport, and below-viewport `scrollCommitDetailsIntoView()`, each verified with no stashes (`24px` fold) and with a `120px` stash list (`144px` fold) plus busy-strip recomputation, checking that `window.scrollTo` grows by exactly the fold. Verified before applying the `src/webview/main.ts` fix that all three branch tests failed by the missing fold (`341.5` vs `365.5`, `521` vs `545`, `198` vs `222`), and all 10 tests passed once the fix was applied.
- **Checks:**
  - `node node_modules/@biomejs/biome/bin/biome check --config-path biome.strict.jsonc --error-on-warnings src/webview/main.ts src/webview/componentStatus.ts tests/webview/tableStyles.test.ts tests/webview/topBarScroll.test.ts`: pass (4 files, 0 warnings, 0 errors)
  - `node node_modules/typescript/bin/tsc -p ./src --noEmit`: pass
  - `node node_modules/typescript/bin/tsc -p ./src/webview --noEmit`: pass
  - `node node_modules/typescript/bin/tsc -p ./tests --noEmit`: pass
  - `node node_modules/vitest/vitest.mjs run --project webview tests/webview/topBarScroll.test.ts tests/webview/tableStyles.test.ts tests/webview/rendering.test.ts tests/webview/componentStatus.test.ts tests/webview/webviewStatusStrip.test.ts tests/webview/inPlaceRefresh.test.ts --maxWorkers=2 --testTimeout 60000`: pass (6 files, 210/210 tests)
  - `node docs/kb/housekeeping.mjs --check`: pass
  - Full test suite / `pnpm run package` / browser verification: integrator; Sonar: integrator
- **Acceptance:**
  - Opening commit details while scrolled puts them right below the column headers: met in code and unit tests (`scrollCommitDetailsIntoView()` offsets all five `detailsRow.offsetTop` reads by `this.getTopBarFold()`, pinned by 3 tests covering all three branches with 0 and 120px stashes plus busy strip in `tests/webview/topBarScroll.test.ts`, confirmed failing before the fix and passing after). The integrator measures the result in the browser.
