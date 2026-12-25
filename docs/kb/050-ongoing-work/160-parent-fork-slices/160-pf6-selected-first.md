---
summary: >-
  PF6, small, after PF5: when the Branches, Authors, Tags or Remotes dropdown
  opens, show the selected entries at the top. For everyone, without a setting.
  Holds the traps: the filter goes by position, and rows must not jump while the
  list is open.
---

# PF6 — Selected entries first in the dropdowns

Status: claimed by Claude Sonnet 5.5 (agy) on 2026-12-25 15:00

Needs: PF5, which changes the same file

Upstream issue: [#87](https://github.com/asispts/neo-git-graph/issues/87)

Branch: `feat/dropdown-selected-first`

Pull request title: `feat(toolbar): show selected branches, authors and tags first in their dropdowns`

Read first: the register one level up; "Parent fork issues", #87 (Future work);
Webview UI Styling Guide (Reference), the entry on the dropdown widget.

## Touch

- `src/webview/dropdown.ts`
- `tests/webview/dropdown.test.ts`, and `remoteFilterDropdown.test.ts` if its order
  changes
- `media/dropdown.css`: only if you need it
- `docs/kb/040-reference/030-webview-ui-styling-guide.md`: one sentence at the
  dropdown widget
- `CHANGELOG.md`

## Why

With thousands of branches, the ones you selected are hard to find again when you
want to unselect one. The reporter has about 5,000.

## Steps

1. When a list with several choices opens, work out the order of the rows: first
   the entries that clear all others (**Show All**, and **None** in Remotes), then
   the selected ones, then the rest. Inside each part, keep today's order.
2. Draw the rows in that order. `data-id` stays the entry's own position in
   `options`, because clicks, the selection and the values all use it.
3. Keep that order until the list closes.

## Traps

- **`filter()` takes row number `i` for entry number `i`**
  (`this.optionsElem.children[i]`). With another order it would hide the wrong
  rows. Go by `data-id`.
- **Rows must not jump while the list is open.** Every click draws the whole list
  again, and each choice reloads the graph, which can call `setOptions()` while
  the list is still open. Remember the *values* that were selected at opening, and
  use those for the order, not the current selection.
- **`toggle()` doesn't draw the rows today**, it only filters them. Draw them when
  the list opens.
- The names in the closed field keep their order. `selectedNames()` sorts by
  position, so leave it alone.
- Hidden rows that are selected stay hidden while a filter is typed.
- The repository list allows one choice and shows a tree. Leave it out:
  `this.multiple` tells the two apart.

## Not in this slice

- The order of four groups that the issue describes, and any setting.
- Grouping a branch with its remote branches. Typing its name finds them
  together.

## Acceptance

- With `b` and `d` selected out of `a` to `e`, the list opens as Show All, b, d, a,
  c, e.
- Clicking `a` then selects it and moves no row. After closing and opening again:
  Show All, a, b, d, c, e.
- With Show All selected, the order is as today.
- Filtering, Enter and the button work as before in the new order.
- New options that arrive while the list is open don't move the first rows.
- The repository list looks the same as before.

## Checks

The commands are in the register.

## Report

Not started.
