---
summary: >-
  UI4, maintainer request of `2026-12-22`, no issue: the buttons that stage and
  unstage a file in the uncommitted-changes panel point left and right instead
  of up and down, at the pane the file moves to. Staged is the left pane, so
  unstage points right and stage points left. One line of code and its test.
---

# UI4 — Staging arrows left and right

Status: claimed by Gemini 4 Neon (agy) on 2026-12-22 22:38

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

Not started.
