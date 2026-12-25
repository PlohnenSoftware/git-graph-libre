---
summary: >-
  PF8, small to medium, after PF3: a button **Open All Changes** in the header of
  a comparison that opens every changed file in VS Code's multi-file diff editor,
  through the command `vscode.changes`. Holds the command's arguments and the
  trap that VS Code reads every file at once. Read in VS Code 1.98's source, not
  tried yet.
---

# PF8 — Open All Changes for a comparison

Status: claimed by Muse Wonder Full 1.0 (muse) on 2026-12-25 16:05

Needs: PF3, which decides how VS Code reads old file versions

Upstream issue: an idea in the thread of
[#8](https://github.com/asispts/neo-git-graph/issues/8)

Branch: `feat/open-all-changes`

Pull request title: `feat(compare): open all changes of a comparison in one editor`

Read first: the register one level up; "Parent fork issues", #8 (Future work); PF3
and its report.

## Touch

- `src/webview/commitDetailsView.ts`: `renderComparisonHeader()`
- `src/webview/main.ts`: the listener beside
  `commitDetailsComparisonExternalDiff` (`:9589`), the message, the answer
- `src/types.ts`: the request and the response
- `src/extension/messageHandler.ts`: the handler, beside `viewDiff`
- `src/diffDocProvider.ts`: the limit on reads at the same time
- `src/extension/webviewL10n.ts`, all five `l10n/bundle.l10n*.json`
- `tests/webview/commitDetailsView.test.ts`,
  `tests/webview/messageHandler.test.ts`, `tests/backend/diffDocProvider.test.ts`
- `README.md`: the text on comparing commits; `CHANGELOG.md`

## Why

A comparison lists its files, and each one opens on its own. VS Code can show all
of them in one editor, as Source Control does. We don't use that anywhere.

## Steps

1. **Add the button** to the header of a comparison, beside **Swap comparison** and
   the one for the external diff tool, in the same style. Its name is "Open All
   Changes", as in VS Code. The octicon `versions` is already in our set.
2. **Send** the two refs and the list of changed files, as `viewDiff` does for one
   file.
3. **Open them** with
   `vscode.commands.executeCommand("vscode.changes", title, resources)`. Each entry
   of `resources` is `[label, left, right]`, three URIs:
   - `label`: the right one, or the left one if there is no right one;
   - an added file has `undefined` on the left, a deleted file on the right;
   - a renamed file has its old path on the left;
   - the working tree, `*`, is the file on disk, on whichever side it stands, as in
     `viewWorktreeDiff()`.

   The title names both sides as the single diff does (`formatRevisionLabel()`).
4. **Ask first above 200 files**, with the number.
5. **Limit the reads** in `DiffDocProvider` to six Git processes at a time, as our
   other Git clients do.

## Traps

- **VS Code reads every file when the editor opens**, not only the ones on screen
  (`_createModel()` in its `multiDiffEditorInput.ts`, 1.98.0). 300 files are up to
  600 reads at once. That is why steps 4 and 5 exist.
- **VS Code leaves out a file that it can't show as text**, without a word. A
  binary file is missing from the editor, but still in our list.
- The entries must have exactly three items. With two, the command refuses the
  whole list.
- A file of the working tree goes through `resolveRepoFilePath()`, which refuses a
  path outside the repository.
- Use the refs, never the labels, as the external diff tool does.

## Not in this slice

- The same button for the details of a single commit, or for uncommitted changes.
- Opening it in the GGL Diff tab.

## Acceptance

- Comparing two commits, a commit with HEAD, and a commit with the working tree
  each open one editor with all text files, in the order of our list.
- Added, deleted and renamed files show the right sides.
- After **Swap comparison**, the sides are swapped here too.
- 201 files ask first, 200 don't.
- A test shows that at most six Git reads run at the same time.
- If the command fails, an error dialog says so.
- Tried in a real VS Code, on the oldest version we support if you can.

## Checks

The commands are in the register.

## Report

Not started.
