---
summary: >-
  Review (`2026-12-24`) of PR #115 (`fix/sticky-header-gap`, closes #114):
  switches top-bar sticky height calculations from integer `offsetHeight`/
  `offsetTop` to fractional `getBoundingClientRect()` so column headers meet
  the toolbar without a 1px see-through gap at fractional DPI/zoom levels such
  as 150%. Licensing, SPDX headers, SSH signature, and non-malicious code
  checks all pass. Recommended verdict: worth incorporating (merge after #112
  with trivial shared-file conflict resolution; minor non-blocking double
  reflow nit noted).
---

# PR #115 — Close the gap between the toolbar and the column headers

- **URL:** [PlohnenSoftware/git-graph-libre#115](https://github.com/PlohnenSoftware/git-graph-libre/pull/115)
- **Author:** Norbert Székely (`sznorbert07`, `FIRST_TIME_CONTRIBUTOR`)
- **Branch / Commit:** `sznorbert07:fix/sticky-header-gap` → `main`
  (`78474f81`), 1 commit `af6e9359a57eb2e458873831227fda0796baa9cb`
  (`Co-Authored-By: Claude Opus 5.6`)
- **Linked issue:** `Closes #114` (description) and
  `Closes PlohnenSoftware/git-graph-libre#114` (commit body)
- **Diff size:** 4 files changed, `+66 / −25`
- **Verdict:** **Worth incorporating — Merge** (after resolving the minor
  merge conflict with PR `#112` on `CHANGELOG.md` and
  `030-webview-ui-styling-guide.md`, and running the maintainer full gate +
  SonarQube `ZAM` `OK`).

## Problem and technical verification

Verified directly against `main` (`78474f81`), `media/base.css`,
`media/toolbar.css`, `media/table.css`, and UI2's implementation record
(`120-ui2-scroll-flicker.md`):

- `#topBar` (`media/base.css:58`) is `position: sticky; top: 0; z-index: 20`
  and contains `#statusStrip`, `#stashListSlot`, `#controls` (which carries
  `border-bottom: 1px solid ...` in `media/toolbar.css:35`), and the optional
  rebase banner.
- `#commitTable th` (`media/table.css:118–120`) sticks at
  `top: var(--ngg-sticky-top, 0px)`.
- At fractional device pixel ratios (for example 150% Windows display scaling
  or VS Code zoom), Chromium snaps `1px` borders to 1 device pixel (`0.667`
  CSS px), giving `#topBar` a fractional layout height such as `92.667px`.
- `publishTopBarHeight()` (`src/webview/main.ts:8883–8896`) read
  `strip.offsetHeight`, `controls.offsetTop`, and `topBarElem.offsetHeight`,
  all of which round to integers (`93px`), pushing `--ngg-sticky-top` up to
  `~0.5px` below `#topBar`'s actual bottom edge and exposing a thin strip of
  scrolling graph lines and commit text between the toolbar and column headers.
- Measuring via `getBoundingClientRect()` returns the fractional CSS layout
  height/top directly. Because `#controls` is in normal flow inside `#topBar`
  (confirmed in `media/toolbar.css:29`, not sticky),
  `controls.getBoundingClientRect().top - topBarElem.getBoundingClientRect().top`
  cancels scroll and sticky offsets cleanly at every scroll position.
- Verified in our local Node/jsdom environment that `DOMRect` is a native
  constructor on `jsdom`'s `window` (`typeof d.window.DOMRect === "function"`),
  so the updated `setLayout` helper in `tests/webview/topBarScroll.test.ts`
  works without polyfills.
- Verified via repo-wide search across `tests/webview/` that
  `topBarScroll.test.ts` is the only test mocking `offsetHeight`/`offsetTop`
  for `#topBar`/`#controls`/`#statusStrip`, so no other webview test is
  broken by moving from `offset*` to `getBoundingClientRect()`.

## File-by-file code audit

1. **`src/webview/main.ts` (`+16 / −9`):**
   - `getTopBarFold()` reads `strip.getBoundingClientRect().height` and
     `requireElement("controls").getBoundingClientRect().top - this.topBarElem.getBoundingClientRect().top`.
   - Extracts `getPinnedTopBarHeight()` (`Math.max(0, this.topBarElem.getBoundingClientRect().height - this.getTopBarFold())`)
     and uses it in both `publishTopBarHeight()` and `getStickyOverlayHeight()`.
   - **Non-blocking code-quality observations (optional polish/follow-up):**
     - *Double layout read / forced synchronous reflow:* `publishTopBarHeight()`
       calls `this.getTopBarFold()`, writes `this.topBarElem.style.top = ...`
       (dirtying style/layout), and then calls `this.getPinnedTopBarHeight()`
       which calls `getBoundingClientRect()` and `this.getTopBarFold()` a
       second time. Reading `const fold = this.getTopBarFold(); const pinned = Math.max(0, this.topBarElem.getBoundingClientRect().height - fold);`
       before writing `this.topBarElem.style.top` avoids the forced synchronous
       reflow and halves the DOM rect reads. (Not a correctness bug because
       `controls.top - topBar.top` is invariant under `style.top`, but cleaner
       and faster inside `ResizeObserver`.)
     - *Minor consistency nit:* `getStickyOverlayHeight()` still reads
       `colHeadersElem?.clientHeight ?? 0` (integer) instead of
       `getBoundingClientRect().height`. Harmless because it only drives
       `scrollCommitDetailsIntoView()` scroll targets where `< 1px` is
       invisible.
2. **`tests/webview/topBarScroll.test.ts` (`+36 / −16`):**
   - Updates `setLayout()` to mock `getBoundingClientRect()` with `DOMRect`
     while still keeping rounded `offsetHeight`/`offsetTop` properties (so a
     regression back to `offset*` actually fails the new fractional test!).
   - Adds `"keeps fractional heights so the column headers meet the bar at any
     zoom"` testing `23.75px` / `92.625px` in both `ready` (`-23.75px`,
     `68.875px`) and `loading` (`0px`, `92.625px`) states.
   - Minor non-blocking coverage note: all cases leave `topBar.top` at `0`;
     adding one assertion with a non-zero sticky `topBar.top` (e.g. `-23.75`,
     `controls.top: 0`) would explicitly pin the viewport-offset cancellation.
3. **`CHANGELOG.md` (`+6 / −0`) &
   `docs/kb/040-reference/030-webview-ui-styling-guide.md` (`+8 / −0`):**
   - Clear `[Unreleased]` `### Fixed` entry and standing KB rule (including the
     helpful note that Playwright's `deviceScaleFactor` hides the bug while
     Chrome `--force-device-scale-factor=1.5` reproduces it).
   - Front matter and `# Title` of the styling guide are untouched, so
     `kb:check` stays green.
   - Conflicts trivially with PR `#112` at the exact same insertion spots in
     both files; keep both entries when merging.

## Licensing, signature, and clean-room verification

- **PR License section:** Both boxes under **All contributions** ticked `[x]`;
  **Only code I wrote myself** kept and `[x]` ticked; **Includes third-party
  code** deleted.
- **Commit signature:** `af6e9359` carries a GitHub-verified SSH signature
  (`verified: true`, `reason: "valid"`).
- **Clean-room check:** 100% original webview DOM measurement change built on
  Git Graph Libre's own UI2 (`#107`) sticky top-bar design.
- **SPDX header verification:**
  - `src/webview/main.ts`: already `AGPL-3.0-or-later AND MIT` (**exact match**).
  - `tests/webview/topBarScroll.test.ts`: already `AGPL-3.0-or-later`
    (**exact match**).

## Non-malicious code & security audit

- **Programmatic character scan:** 0 hidden control characters, 0 Unicode
  bidirectional/zero-width/BOM characters, 0 non-ASCII characters across the
  8.5 KB diff.
- **Code security check:** Pure numeric CSS layout measurement
  (`getBoundingClientRect()` → numeric `px` style property) and jsdom unit
  tests. No HTML sinks, no network/process/filesystem access, no dependency or
  script changes.
- **Verdict:** Confirmed non-malicious.

## Remaining checks for maintainer before merge

- Resolve the two trivial text conflicts with PR `#112` (`CHANGELOG.md` and
  `docs/kb/040-reference/030-webview-ui-styling-guide.md`), keeping both
  entries.
- Optionally tighten `publishTopBarHeight()` to compute `fold` and `pinned`
  once before writing `style.top`.
- Run the full local gate (`pnpm run package`, `pnpm run test`,
  `pnpm run l10n:check`, `pnpm run kb:check`, `pnpm run test:coverage`,
  `pnpm run sonar:scan` with `ZAM` `OK`), plus a quick manual check in VS Code
  at 150% zoom / narrow width.
- Credit `Norbert Székely (sznorbert07)` in `NOTICE.md`,
  `src/webview/contributors.ts`, `package.json`, and `CHANGELOG.md` once
  merged.
