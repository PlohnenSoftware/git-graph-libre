---
summary: >-
  UI2, part of #82: stop the flicker on scroll. The top bar keeps its height,
  and the status strip and the stash list scroll out of view under a negative
  sticky offset instead of folding to height 0. A strip that is busy or in
  error stays pinned. Holds the cause, the steps, the traps and the tests.
---

# UI2 — No flicker while scrolling

Status: claimed by Gemini 4 Neon (agy) on 2026-12-22 22:38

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

Not started.
