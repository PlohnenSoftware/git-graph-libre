---
summary: >-
  Closed `2026-12-24` by PR #112, ships in 1.13.0 (opened `2026-12-23`, `sznorbert07`, `bug`): opening commit details or the
  uncommitted-changes panel shrinks the Description column and leaves an empty
  right strip whenever any column was resized and any column is hidden
  (Signature is hidden by default since v1.1.0). Verified in
  `commitDetailsView.ts`, `uncommittedDetailsView.ts`, `main.ts`, and
  `media/table.css`. Linked PR #112 fixes it cleanly. Recommended verdict:
  worth implementing — merge PR #112 after the maintainer gate.
---

# Issue #111: opening commit details shrinks Description column

**Closed `2026-12-24`** by PR #112, which ships in 1.13.0. What follows was
written while the issue was open. [Issue #111](https://github.com/PlohnenSoftware/git-graph-libre/issues/111),
"Opening commit details shrinks the Description column and leaves an empty
strip on the right", opened `2026-12-23` by `sznorbert07` (Norbert Székely),
label `bug`. Linked pull request: [PR #112](https://github.com/PlohnenSoftware/git-graph-libre/pull/112)
(`Closes #111`). **Decision: untriaged, PR ready for maintainer merge.**

## The request

When any column in the graph table has been resized (switching `#commitTable`
to `fixedLayout`) and at least one column is hidden — which is the **default
configuration** since v1.1.0 because Signature is hidden by default — opening a
commit's details or the uncommitted-changes panel shrinks the Description
column to roughly half its width and leaves a blank strip on the right side of
the table. Hiding more columns (for example Date as well) shrinks Description
further (down to a third). Closing details restores the widths.

## The thread

No comments yet. `sznorbert07` opened [PR #112](https://github.com/PlohnenSoftware/git-graph-libre/pull/112)
three minutes later with a complete fix, 18 regression tests, and before/after
headless Chrome measurements (`694px` → `347px` broken → `694px` fixed at
`1200px` width).

## Checked facts (`78474f81`, `2026-12-24`)

Confirmed in full against the live codebase:

- `media/table.css:138` enables `table-layout: fixed` on `#commitTable.fixedLayout table`.
- `media/table.css:140–148` hides hidden columns with `display: none`, so they
  consume zero table column slots.
- `src/webview/commitDetailsView.ts:71` (`'<td></td><td colspan="5">'`),
  `src/webview/uncommittedDetailsView.ts:74` (`'<td></td><td colspan="5">'`),
  and `src/webview/main.ts:4289,4317` (`noCommitsRow` and `emptyGraphRow`,
  `colspan="6"`) all assume 6 visible columns regardless of `this.hiddenColumns`.
- Under `table-layout: fixed`, spanning past the visible column count creates
  phantom auto-width trailing columns that divide the flexible Description
  column's space equally.

## Assessment

**Worth implementing (High priority bug — Bucket 1 universal fix).** Affects
every user with default settings as soon as they drag any column divider once.
[PR #112](https://github.com/PlohnenSoftware/git-graph-libre/pull/112) fixes all
four full-width table rows cleanly, passes licensing, SPDX, signature, and
non-malicious code verification, and adds comprehensive regression coverage.
See the full code review in
[PR #112 — Keep column widths when details open with hidden columns](../../050-ongoing-work/150-open-pull-requests-review/010-pr-112-details-colspan.md).
