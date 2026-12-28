---
summary: >-
  PF4, small: add Keep (`git reset --keep`) to the reset dialogs of the graph and
  the Reflog tab, in all five languages, and explain in plain words when Git
  refuses. Holds Git's behavior as tested, every place that knows the modes, and
  the trap that the Reflog dialog turns unknown modes into Mixed.
---

# PF4 — Keep in the reset dialogs

Status: integrated `76dec6fd` (`2026-12-25`, pull request #127)

Needs: —

Upstream issue: [#60](https://github.com/asispts/neo-git-graph/issues/60)

Branch: `feat/reset-keep`

Pull request title: `feat(reset): add Keep, which moves to the commit and keeps your uncommitted changes`

Read first: the register one level up; "Parent fork issues", #60 (Future work).

## Touch

- `src/backend/types/git.types.ts:202` (`GitResetMode`) and
  `src/backend/types/actions.types.ts:167`
- `src/backend/actions/commit.ts`: `requireResetMode()` and `resetToCommit()`
- `src/webview/main.ts`: `showResetCommitDialog()`, and the cast at `:4510`
- `src/reflogTabTypes.ts`: `ReflogResetMode` (`:250`), the check of the value
  (`:338`), the labels (`:419`)
- `src/webview/reflogTab/dialogs.ts`: `openResetBranchDialog()`
- `src/extension/webviewL10n.ts:743`,
  `src/extension/reflogTab/reflogTabPanel.ts:477`, all five
  `l10n/bundle.l10n*.json`
- `tests/backend/actions/commit/reset.test.ts`, `tests/webview/rendering.test.ts`,
  and in `tests/webview/reflogTab/`: `rowModel`, `reflogData`, `view`,
  `fixtures.ts`
- `CHANGELOG.md`

## Why

Our dialogs offer Soft, Mixed and Hard. Only Hard also moves the files to the
other commit, and it throws away every uncommitted change. Keep moves them and
keeps those changes, so it is the safe version of what many people use Hard for.

What Git does, tested with 2.56.1:

| Case | Result of `git reset --keep` |
| --- | --- |
| A changed file is the same in both commits | Moves, and the change stays |
| That change was staged | Moves, and the change stays but is no longer staged |
| A changed file differs between the two commits | Refuses with exit code 128, and nothing changes |
| In the middle of a merge | Refuses with exit code 128, and nothing changes |

## Steps

1. **Add `keep`** to both mode types and both checks.
2. **Offer it in both dialogs**, between Mixed and Hard. Mixed stays selected.
   English text: "Keep - Move files to the commit, but keep uncommitted changes".
   Translate it into the other four languages, in the style of the entries around
   it.
3. **Explain a refusal.** Git's own words are "error: Entry 'a.txt' not uptodate.
   Cannot merge." When a Keep reset fails, `resetToCommit()` throws a translated
   text with Git's words below it: "Nothing was changed. This usually means that
   a file with uncommitted changes also differs between the two commits. Commit
   or stash your changes first." Both dialogs show the error of this function, so
   one place is enough. `stepFailure()` in `src/backend/actions/branch.ts` shows
   how a backend file loads `@/l10n` only when it is needed.

## Traps

- **The Reflog dialog turns anything it doesn't know into Mixed**
  (`dialogs.ts:402`). If that line is forgotten, Keep silently runs a Mixed reset.
- **Don't look for Git's text** to choose the explanation. Git may answer in the
  user's language.
- **Reset Changes**, the dialog for uncommitted changes, must not get Keep: a Keep
  reset to HEAD does nothing. Its type is "every mode except soft", which would
  now let Keep in. Change it to `"mixed" | "hard"`.
- `tests/webview/reflogTab/rowModel.test.ts:380` uses `keep` as its example of a
  mode that is refused. Use `merge` there.

## Not in this slice

- `git reset --merge`. The reporter advises against it too.
- A setting.
- A second question before Keep, as Hard has in the Reflog tab. Keep loses
  nothing.

## Acceptance

- Both dialogs list Soft, Mixed, Keep and Hard, with Mixed selected.
- Choosing Keep runs `git reset --keep <commit>`, from both dialogs.
- A backend test with a real repository covers the first three rows of the table,
  and checks after the refusal that the commit and the files are the same as
  before.
- The error dialog shows our explanation and Git's words, in both places.
- `check-l10n.js` reports everything complete.

## Checks

The commands are in the register.

## Report

- **Agent / date:** Gemini 4 Hydrogen (agy), 2026-12-25 02:20
- **Branch and commits:** `feat/reset-keep` —
  - `ba5768c8 G docs(kb): claim PF4 for Gemini 4 Hydrogen (agy)`
  - `8071e260 G feat(reset): support keep mode and explain refusals (PF4)`
  - `1e5ef244 G feat(reset): offer Keep mode in graph and Reflog reset dialogs (PF4)`
  - `03e365ee G docs(changelog): document Keep reset mode (PF4)`
  - report and status commit (HEAD)
- **Pull request:** none (manager opens the pull request)
- **Changelog and docs:** `CHANGELOG.md` (`[Unreleased]` entry under `### Added` for Keep mode and refusal explanation); no `README.md` update needed
- **Files changed:** 21 files (+284 / -31 before this report): `CHANGELOG.md` (+10), `docs/kb/050-ongoing-work/160-parent-fork-slices/140-pf4-reset-keep.md` (+1/-1), `l10n/bundle.l10n.json` (+2), `l10n/bundle.l10n.nl.json` (+2), `l10n/bundle.l10n.pl.json` (+2), `l10n/bundle.l10n.zh-cn.json` (+2), `l10n/bundle.l10n.zh-tw.json` (+2), `src/backend/actions/commit.ts` (+30/-7), `src/backend/types/actions.types.ts` (+1/-1), `src/backend/types/git.types.ts` (+2/-1), `src/extension/reflogTab/reflogTabPanel.ts` (+3), `src/extension/webviewL10n.ts` (+1), `src/reflogTabTypes.ts` (+6/-2), `src/webview/main.ts` (+2/-1), `src/webview/reflogTab/dialogs.ts` (+7/-8), `tests/backend/actions/commit/reset.test.ts` (+108/-4), `tests/webview/reflogTab/fixtures.ts` (+1), `tests/webview/reflogTab/reflogData.test.ts` (+35), `tests/webview/reflogTab/rowModel.test.ts` (+15/-2), `tests/webview/reflogTab/view.test.ts` (+23/-2), `tests/webview/rendering.test.ts` (+29/-2)
- **Tests added or changed:** `tests/backend/actions/commit/reset.test.ts` (4 -> 7 tests: identical-file keep, staged-file unstaged keep, refusal explanation and unchanged files); `tests/webview/reflogTab/reflogData.test.ts` (+1 test for Keep recovery and refusal via `runAction`); `tests/webview/reflogTab/rowModel.test.ts` (accept `keep`, reject `merge`); `tests/webview/reflogTab/view.test.ts` (assert `soft`/`mixed`/`keep`/`hard` order and direct `keep` action); `tests/webview/rendering.test.ts` (assert `Reset Changes` stays `mixed`/`hard` and `Reset current branch` offers `soft`/`mixed`/`keep`/`hard` with `mixed` selected and submits `keep`)
- **Gates:**
  - `biome check --config-path biome.strict.jsonc --error-on-warnings` on all touched `.ts`/`.json` files: passed (0 errors)
  - `tsc -p ./src --noEmit`, `tsc -p ./src/webview --noEmit`, `tsc -p ./tests --noEmit`: passed
  - `scripts/check-l10n.js`: passed (1,203 `bundle.l10n` keys, 163 `package.nls` keys, 100% across all 4 locales)
  - `vitest --project backend tests/backend/actions/commit/reset.test.ts tests/backend/actions/stash.test.ts`: 2 files, 12/12 passed
  - `vitest --project webview tests/webview/rendering.test.ts tests/webview/reflogTab/rowModel.test.ts tests/webview/reflogTab/reflogData.test.ts tests/webview/reflogTab/view.test.ts`: 4 files, 198/198 passed
  - `docs/kb/housekeeping.mjs` and `--check`: passed
  - Sonar: integrator
- **Acceptance:**
  - Both dialogs list Soft, Mixed, Keep, Hard with Mixed selected: met (`src/webview/main.ts`, `src/webview/reflogTab/dialogs.ts`, `tests/webview/rendering.test.ts`, `tests/webview/reflogTab/view.test.ts`)
  - Choosing Keep runs `git reset --keep <commit>` from both dialogs: met (`src/backend/actions/commit.ts`, `src/webview/main.ts`, `src/webview/reflogTab/dialogs.ts`, `src/reflogTabTypes.ts`)
  - Backend real-Git test covers the first three rows and verifies commit and files unchanged after refusal: met (`tests/backend/actions/commit/reset.test.ts`, 12/12 backend tests pass)
  - Error dialog shows explanation and Git's words in both places: met (`resetToCommit()` throws translated `error.resetKeepFailed` + Git output; verified in `reset.test.ts` and `reflogData.test.ts`)
  - `check-l10n.js` reports everything complete: met (100% across all locales)
- **Deviations from the slice:** none
- **Open questions / follow-ups:** none (non-English translations in `bundle.l10n.{nl,pl,zh-cn,zh-tw}.json` can be reviewed by native speakers if desired)
