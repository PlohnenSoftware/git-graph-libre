---
summary: >-
  RM7, small to medium, the rest of Phase 6: choose per repository which
  branches the graph shows when it opens, for example `main` and the checked-
  out one.
---

# RM7 — Choose the branches that the graph starts with

Status: claimed by Claude Sonnet 5.6 (Claude Code) on 2026-12-26 17:16

Needs: —

Branch: `feat/branches-on-load`

Pull request title: `feat(repositories): choose which branches the graph starts with`

Read first: Phase 6 (Future work); "A new setting, for PF9 and PF10"
(`160-parent-fork-slices.md`)

## Touch

- `src/types.ts`: the settings of one repository; `src/webview/repoOptions.ts`,
  `src/webview/settingsWidget.ts`
- `src/webview/main.ts`: `loadBranches()`, beside `showCurrentBranchByDefault`
- texts in all five languages; `tests/webview/`, `CHANGELOG.md`, `README.md`

## Chosen

- A repository setting **"Branches shown on load"**, in the repository's settings beside the other
  options for its view. Three choices: *as the extension's setting says* (default), *all branches*,
  *these branches*. The third shows a text field with names, separated by commas, and a box "and
  the checked-out branch".
- It counts when a repository is opened in the graph for the first time in a window, and when the
  user presses "Reset filters", if there is one. **A choice that the user made in this window wins**,
  also after a refresh and after the tab was hidden.
- A name that doesn't exist is skipped. If none exists, all branches are shown.
- Remote branches are written as Git writes them, `origin/main`.
- The setting goes with the export of the repository's settings, as its neighbors do.
- It is stored in the extension's state for the repository, like its neighbors, so old stored
  settings without it must work.

## Tests

The three choices, each with the global setting on and off; a detached HEAD; a branch that was
deleted; a hidden remote; the refresh and the restored tab; old stored settings.

## Report

Not started. The implementer fills in the report template from the slice protocol.
