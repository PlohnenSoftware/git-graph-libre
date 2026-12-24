---
summary: >-
  Closed `2026-12-24` by PR #115, ships in 1.13.0 (opened `2026-12-23`, `sznorbert07`, `bug`): at fractional display scaling or
  zoom levels (such as 150% on Windows), a ~1px gap appears between the sticky
  toolbar and the sticky column headers while scrolling, showing commit rows
  and graph lines through the seam. Verified in `main.ts`, `media/toolbar.css`,
  and `media/table.css`. Linked PR #115 fixes it cleanly by measuring with
  `getBoundingClientRect()`. Recommended verdict: worth implementing — merge
  PR #115 after the maintainer gate.
---

# Issue #114: thin see-through gap above column headers at fractional zoom

**Closed `2026-12-24`** by PR #115, which ships in 1.13.0. What follows was
written while the issue was open. [Issue #114](https://github.com/PlohnenSoftware/git-graph-libre/issues/114),
"fix(toolbar): commits show through a thin gap above the column headers at some
zoom levels", opened `2026-12-23` by `sznorbert07` (Norbert Székely), label
`bug`. Linked pull request: [PR #115](https://github.com/PlohnenSoftware/git-graph-libre/pull/115)
(`Closes #114`). **Decision: untriaged, PR ready for maintainer merge.**

## The request

At fractional display scales or VS Code zoom levels (for example 150% on
Windows), especially when the panel is narrow enough for `#controls` to wrap
onto two rows, a ~1px horizontal slit appears between the toolbar's bottom
border and the sticky column headers (`Graph`, `Description`, `Date`, ...).
Scrolling commit rows and graph paths bleed visibly through the gap.

## The thread

No comments yet. `sznorbert07` opened [PR #115](https://github.com/PlohnenSoftware/git-graph-libre/pull/115)
two minutes later with a fix, fractional-height unit test, and a 270-screenshot
headless Chrome sweep across 15 zoom scales (100%–250%) × 3 widths (72/270
showed the gap before, 0/270 after).

## Checked facts (`78474f81`, `2026-12-24`)

Confirmed in full against the live codebase:

- `media/toolbar.css:35` puts a `1px` `border-bottom` on `#controls`, which at
  150% DPR snaps to 1 device pixel (`0.667` CSS px), making `#topBar`'s actual
  rendered height fractional (e.g. `92.667px`).
- `src/webview/main.ts:8883–8896` (`getTopBarFold()` and
  `publishTopBarHeight()`) reads `strip.offsetHeight`, `controls.offsetTop`,
  and `topBarElem.offsetHeight`, all of which round to integers (`93px`),
  setting `--ngg-sticky-top` up to `~0.5px` lower than `#topBar`'s rendered
  bottom edge.
- `media/table.css:120` pins `#commitTable th` at `top: var(--ngg-sticky-top, 0px)`,
  leaving the sub-pixel seam exposed between `#topBar` and `#tableColHeaders`.

## Assessment

**Worth implementing (Medium-high priority UI polish bug — Bucket 1 universal
fix).** Windows laptops commonly default to 125% or 150% display scaling, so
this affects many users directly (especially right after UI2 in v1.12.4
introduced `--ngg-sticky-top`-driven sticky folding).
[PR #115](https://github.com/PlohnenSoftware/git-graph-libre/pull/115) fixes it
cleanly with `getBoundingClientRect()`, passes licensing, SPDX, signature, and
non-malicious code verification, and resolves trivially beside PR `#112`. See
the full code review in
[PR #115 — Close the gap between the toolbar and the column headers](../../050-ongoing-work/150-open-pull-requests-review/030-pr-115-sticky-header-gap.md).
