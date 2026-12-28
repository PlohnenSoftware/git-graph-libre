---
summary: >-
  OI5, small: the plain Rebase dialog says before the start whether the rebase
  will conflict, at which commit and in which files, with the calculation that the
  interactive rebase editor already has. Built `2026-12-28` with the proposed
  look (PR #168), which also raises the minimum Git version to 2.45. Holds the
  look, the trap (commits that Git skips) and the report.
---

# OI5 — Say before a rebase whether it will conflict

Status: integrated `77ecbf70` (`2026-12-28`, pull request #168)

The maintainer allowed this half of the dropped F2-09 to come back on its own and
asked what it would look like. On `2026-12-28` they asked for it to be built, with
the proposed look below.

Needs: —

Branch: `feat/oi5-rebase-dialog-prediction`

Pull request title: `feat(rebase): say in the Rebase dialog whether conflicts are likely`

Read first: F2-08 (Interactive rebase), which built the calculation and the line

## The look

The dialog **Rebase current branch onto** gets one line. Nothing else changes, and the
**Rebase** button always works. The line only informs.

```text
Are you sure you want to rebase the current branch onto main?

  [ ] Launch interactive rebase
  [x] Ignore date for non-interactive rebase

  !  Prediction: conflict at 3f2a91c: 2 files

                                     [ Rebase ]  [ Cancel ]
```

| Situation | The line, in the words that exist already |
| --- | --- |
| While it works | Prediction: checking for conflicts… |
| All fine | Prediction: no conflicts predicted |
| A conflict | Prediction: conflict at `3f2a91c`: 2 files |
| More than 20 commits | Prediction: no conflicts predicted in the first 20 of 34 commits (capped) |
| Git too old | Conflict prediction unavailable (requires Git 2.45 or newer) |

- Pointing at the conflict line, or clicking it, lists the files, as in the interactive
  rebase editor.
- With **Launch interactive rebase** ticked, the line disappears. The editor that opens
  next shows its own.
- The dialog opens at once and the line fills in later. It keeps its place from the
  start, so that no button moves under the mouse.

## Touch

- `src/backend/queries/`: a small query for the commits that the rebase will replay
- `src/backend/queries/rebasePrediction.ts`: the minimum Git version
- `src/extension/messageHandler.ts`, `src/backend/types/queries.types.ts`
- `src/webview/main.ts`: `showRebaseDialog()`
- `src/webview/rebaseEditor/prediction.ts`: share the line and its list of files
- `l10n/`, five languages: only the Git version in one text changes
- Tests, `CHANGELOG.md`

## Steps

1. **Ask Git which commits it will replay**, oldest first:
   `git rev-list --reverse --no-merges --right-only --cherry-pick <target>...HEAD`
2. Give them to `predictRebaseConflicts()` as `pick`, with the target as `base`.
3. Show the answer in the dialog. Drop it if the dialog was closed or opened again for
   another target.

## Traps

- **Git skips commits that are already in the target**, for example cherry-picked ones.
  The simple range `<target>..HEAD` still has them. That is what `--cherry-pick` with
  three dots is for.
- **The minimum is Git 2.45, not 2.40.** The calculation hands `merge-tree` a tree, and
  it accepts trees only since 2.45. Correct `supportsMergeTreeMergeBase()` and the text
  here. That also repairs the interactive rebase editor, where it is wrong today.
- It stays a prediction. Git's own rebase can differ in details, such as renames.

## What was tried (`2026-12-26`, Git 2.56.1)

A branch with three commits: one already in the target, one that conflicts, one that
doesn't. The command in step 1 left out the first. The prediction named the second and
its file. The real `git rebase` skipped the same commit and stopped at the same file.

## Acceptance

- The same repository as above gives the same answer, in a test with real Git.
- Every row of the table, in both color themes.
- Rebasing works while the check is still running, and when it fails.
- Closing the dialog leaves no answer behind that shows up in the next one.

## Report

- **Agent / date:** Claude Sonnet 5.6, 2026-12-28 00:12
- **Branch and commits:** `feat/oi5-rebase-dialog-prediction`, on `16fc058f`
  - `d07be285 G docs(kb): claim the Rebase dialog conflict prediction (OI5)`
  - `03b73ff0 G fix(rebase): require Git 2.45 for conflict prediction (OI5)`
  - `fc7b6df0 G feat(rebase): say in the Rebase dialog whether conflicts are likely (OI5)`
  - `03a92015 G docs(rebase): describe the Rebase dialog prediction (OI5)`
  - plus this report's commit
- **Pull request:** #168, ready for review
- **Changelog and docs:** an Added and a Fixed entry under `[Unreleased]`;
  `README.md` (feature list and the minimum Git version); this section.
- **Files changed** (before this report): 18 files, +520 / -60.
  `src/backend/queries/rebaseReplay.ts` is new.
- **The look:** the proposed one, adopted as written on the maintainer's request.
  The line keeps room for two lines, because the capped text wraps in the dialog's
  440px width, and it adds nothing to the dialog's width. The error case, which the
  table does not list, shows the editor's existing "Conflict prediction
  unavailable".
- **Tests:** `tests/backend/queries/rebaseReplay.test.ts` (4, real Git, among them
  the repository of "What was tried" compared with a real `git rebase`), 8 in
  `tests/webview/rebaseEditor/view.test.ts`, and new version rows in
  `rebasePrediction.test.ts`.
- **Gates:** strict Biome on the 14 touched source and JSON files, clean;
  `pnpm run package`, passed; `pnpm run l10n:check`, complete; focused Vitest,
  91 passed. `pnpm run test --maxWorkers=2`: 2,353 passed, 28 failed, 195 skipped.
  26 of the failures are the same on the base `16fc058f` (same test names, six
  files rerun there). The other two, in `gitPathRescan.test.ts`, failed only in the
  full run and passed 3 of 3 times alone. Not run: coverage, engine arm (no
  `engine/**` change). Sonar: integrator.
- **Acceptance:**
  - Same repository, same answer, with real Git: met (`rebaseReplay.test.ts`).
  - Every row of the table in both themes: met by headless Edge renders of the
    real dialog DOM and stylesheets, with approximated Dark and Light Modern
    colors. Not tried inside VS Code.
  - Rebasing works while the check runs and when it fails: met for the running
    check by a test; a failed check leaves the dialog's action untouched.
  - A closed dialog's answer does not show in the next one: met by a test.
- **Deviations from the slice:**
  - `git rev-list` also gets `--topo-order`, which Git's own rebase uses, so that
    clock skew can't reorder the replay.
  - Also touched: `media/rebase-editor.css`, and `README.md`.
- **Open questions / follow-ups:**
  - The overview table and Near-Term Work Order still call OI5 a proposal; they are
    the integrator's.
  - With `rebase.rebaseMerges` set, Git keeps merges, and the prediction still
    replays them as a straight line.
  - As in the editor, Escape with the file list open also closes the dialog.
