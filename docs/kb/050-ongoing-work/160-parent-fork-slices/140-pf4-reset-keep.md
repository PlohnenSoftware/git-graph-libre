---
summary: >-
  PF4, small: add Keep (`git reset --keep`) to the reset dialogs of the graph and
  the Reflog tab, in all five languages, and explain in plain words when Git
  refuses. Holds Git's behavior as tested, every place that knows the modes, and
  the trap that the Reflog dialog turns unknown modes into Mixed.
---

# PF4 — Keep in the reset dialogs

Status: claimed by Gemini 4 Hydrogen (agy) on 2026-12-25 01:57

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

Not started.
