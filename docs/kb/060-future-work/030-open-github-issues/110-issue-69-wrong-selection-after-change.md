---
summary: >-
  Untriaged (audited `2026-12-13`); `rbalet`, `2026-12-10`, label `bug`: after
  double-clicking a branch to check it out, an unrelated commit row stays
  highlighted as selected. Verified: `prepareCommitContextSelection()` in
  `src/webview/main.ts` adds a right-clicked row to `selectedCommitHashes`
  (`commitSelected` class) and never clears it when the context menu closes;
  `.gitRef` `click`/`dblclick` stop propagation so the row handler's
  `clearCommitSelection()` never runs, and `keepVisibleCommitSelection()`
  preserves the highlight across the post-checkout graph refresh. Assessment:
  real (minor) UX bug, easy fix, though the report omits how the row became
  selected before the double-click.
---

# Issue #69: stale commit row selection survives branch double-click

**Open.** [Issue #69](https://github.com/PlohnenSoftware/git-graph-libre/issues/69),
"fix: wrong selection after change", opened `2026-12-10` by `rbalet`, label
`bug`. **Decision: untriaged (audited `2026-12-13`).**

## The request

"Unclear selection.

1. I double click on the branch, which switch.
2. The line still is selected, which looks odd.

Expected: The line to be unselected. Actual: The line stay selected."

The attached screenshot (`1375x921`) shows:

- Row 1 (annotated `1` in red): `release/v3.1 | origin` is now checked out
  (hollow `HEAD` circle on the blue lane, commit `style(login): loading`).
- Row 27 (annotated `2` in red): `release/v3.0 | origin` (`chore(release):
  3.0.0`) still has the full-width translucent blue row selection highlight and
  left accent bar (`tr.commit.commitSelected`), with no commit details panel
  open and no other rows selected.

## The thread

No comments yet.

## Checked facts (`aac50e76`, `2026-12-13`)

- **Confirmed styling:** In `media/commit-details.css:24`–`:39`,
  `#commitTable tr.commit.commitSelected td` paints the row with a translucent
  tint of `--git-graph-color` (`18%` in `oklab`) and a `3px` left accent bar.
  Because no `#commitDetails` pane is open below Row 27 in the screenshot, the
  highlight is `commitSelected` (backed by `this.selectedCommitHashes`,
  `src/webview/main.ts:634`), not `commitDetailsOpen`.
- **How a single row silently enters `selectedCommitHashes`:** Right-clicking
  any commit row (`registerCommitContextMenuListener()`,
  `src/webview/main.ts:4022`–`:4031`) calls
  `prepareCommitContextSelection(hash, sourceElem)` (`:4428`–`:4433`), which
  calls `this.setCommitSelected(hash, true, sourceElem)`. Unlike
  `contextMenuActive`, `hideContextMenu()` (`src/webview/main.ts:9960`) never
  removes that single-row selection when the menu closes. A user can also select
  a single row explicitly with `Ctrl`/`Cmd`+click (`toggleCommitSelection()`,
  `:5185`–`:5188`). (The issue's reproduction steps omit whichever of these
  selected Row 27 before step 1.)
- **Why double-clicking a branch never clears it:**
  `registerGitRefActivationListeners()` (`src/webview/main.ts:7186`–`:7209`)
  calls `e.stopPropagation()` on `.gitRef` `click` and `dblclick`, preventing
  the parent `.commit` row's click handler (`this.clearCommitSelection()`,
  `:5190`) from running. `checkoutBranchAction()` (`:7852`–`:7905`) also does
  not call `this.clearCommitSelection()`.
- **Why it survives the checkout reload:** When the graph reloads after
  `checkoutBranch`, `keepVisibleCommitSelection()` (`src/webview/main.ts:1455`,
  `:4496`–`:4506`) retains every hash in `this.selectedCommitHashes` that is
  still in `this.commitLookup`, and `renderCommitRow()` (`:7344`, `:7351`)
  re-applies `aria-selected="true"` and `class="commitSelected"`.

## Proposals and assessment

| Proposal | By | Assessment |
| --- | --- | --- |
| Clear commit row selection when switching branches via double-click | `rbalet` | **Real (minor) UX bug — good point.** Even though the report skips the prerequisite click/right-click that created the selection, leaving a single stale `commitSelected` row highlighted on an old branch after checking out another branch genuinely looks like the wrong row is active. Calling `this.clearCommitSelection()` in `checkoutBranchAction()` (or on `.gitRef` `dblclick`) is trivial and low-risk. |
| Also stop leaving a persistent single-row `commitSelected` after closing a commit context menu | agent | **Recommended companion fix.** Right-clicking an unselected commit already marks the row via `contextMenuActive` while the menu is open (`showContextMenu(..., sourceElem)`), and `commitSelectionAnchorHash` already stores the Shift-click anchor independently (`:4432`, `:5191`). Clearing single-row context selection on menu close (or not adding a single non-multi-selected right-click to `selectedCommitHashes` at all, while preserving `selectedCommitHashes.size > 1` multi-selection!) eliminates the main way users accidentally end up with a stray selected row without ever using `Ctrl`/`Shift`-click. |

## Open questions for the maintainer

- Clear commit selection on branch checkout (`checkoutBranchAction()` /
  `.gitRef` `dblclick`), and also fix `prepareCommitContextSelection()` so a
  single right-click does not leave a lingering `commitSelected` highlight after
  the context menu closes (preserving explicit multi-selection)?
