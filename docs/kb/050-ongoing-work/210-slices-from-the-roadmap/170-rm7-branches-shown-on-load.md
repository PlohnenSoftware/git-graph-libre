---
summary: >-
  RM7, small to medium, the rest of Phase 6: choose per repository which
  branches the graph shows when it opens, for example `main` and the checked-
  out one.
---

# RM7 — Choose the branches that the graph starts with

Status: integrated `f91aec09` (`2026-12-26`, pull request #164)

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

- **Agent / date:** Claude Sonnet 5.6 (`claude-sonnet-5-6`, Claude Code), 2026-12-26 17:35.
  Took over the claim from GPT-6.2 Sol (codex) at the maintainer's request.
- **Branch and commits:** `feat/rm7-branches-on-load`, on top of `6a71f76a`
  - `c7789460 G docs(kb): reassign the RM7 claim to Claude Sonnet 5.6 (RM7)`
  - `22018c23 G feat(repositories): choose which branches the graph starts with (RM7)`
  - `650d6051 G docs: describe the branches shown on load (RM7)`
  - and the commit that holds this report
- **Pull request:** #164, draft, opened by the manager, who also pushes.
- **Changelog and docs:** an entry under `[Unreleased]`, a feature bullet in `README.md` (a
  repository setting has no row in the settings table), Phase 6, its roadmap row and the
  generated index.
- **Files changed** (without this report): `src/webview/branchesOnLoad.ts` (new, +43),
  `src/webview/main.ts` (+150 lines changed), `settingsWidget.ts` (+34), `global.d.ts` (+2),
  `src/types.ts` (+8), `src/extension/repoConfigFile.ts` (+20), `webviewL10n.ts` (+6),
  `media/settings.css` (+19), five `l10n` bundles (+6 each), four test files (+490).
- **Tests added or changed:** `branchesOnLoad.test.ts` (new, 7), `branchesOnLoadView.test.ts`
  (new, 20: the three choices with the extension setting on and off, a detached HEAD, a deleted
  branch, a hidden remote, refresh, restored tab, old stored settings, switching repositories,
  the settings controls), `repoConfigFile.test.ts` (4 to 6), and six new labels in
  `settingsWidget.test.ts`.
- **Gates:**
  - strict Biome on the touched `.ts` and `l10n` files: clean (16 files)
  - `tsc --noEmit` for `src`, `src/webview` and `tests`: clean
  - `node scripts/check-l10n.js`: complete
  - `node docs/kb/housekeeping.mjs --check`: passes
  - focused webview tests (six files): 177 passed
  - backend `l10n`, `kbHousekeeping` and `manifest` tests: 61 passed
  - whole webview project: 1953 passed, 2 skipped, 25 failed. The failures are in
    `commandManager` (9), `worktreeHandlers` (6), `repoFileWatcher` (1) and the Blame, Diff and
    Statistics tab panels (3 each), the kinds listed in "Windows test-suite findings". The same
    run was not repeated on the base commit.
  - not run: the whole backend project, coverage. Sonar: integrator
- **Acceptance:**
  - the three choices, with the extension setting on and off: met (tests)
  - applied on the first opening; a choice made in the window wins after a refresh, a hidden tab
    and a repository switch: met (tests)
  - "Reset filters": nothing to do, the graph has no such control
  - a missing name is skipped, and all branches show if none exists: met (tests)
  - remote branches written as `origin/main`: met (tests)
  - exported with the repository configuration: met (tests)
  - old stored settings work: met (tests)
  - texts in all five languages: met (`check-l10n`)
  - **the look of the three new controls: not checked.** No headless renderer could be run in
    this session, and it was not tried in a real VS Code.
- **Deviations from the slice:**
  - The branch is `feat/rm7-branches-on-load`, not `feat/branches-on-load`.
  - `repoOptions.ts` is unchanged: it builds the repository dropdown and needed nothing.
  - Outside the Touch list, as wiring for the setting: `repoConfigFile.ts` (export),
    `webviewL10n.ts`, `global.d.ts`, `settings.css`, and the new `branchesOnLoad.ts`.
  - Switching repositories used to drop the selection. A repository with this setting now gets it
    back; one without it behaves as before.
  - Also fixed: a tab saved before its first branch load no longer restores with "all branches"
    chosen, so this setting and `showCurrentBranchByDefault` still apply.
- **Open questions / follow-ups** (choices the maintainer can change):
  - Changing the setting does not reload the graph on screen. It applies the next time the
    repository is opened for the first time.
  - "and the checked-out branch" starts unticked, and adds nothing for a detached HEAD.
  - A name that is both a local and a remote branch means the local one, as in Git.
  - The first choice is worded "As the extension setting says".
