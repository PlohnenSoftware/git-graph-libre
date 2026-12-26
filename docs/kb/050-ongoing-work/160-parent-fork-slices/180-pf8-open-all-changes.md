---
summary: >-
  PF8, small to medium, after PF3: a button **Open All Changes** in the header of
  a comparison that opens every changed file in VS Code's multi-file diff editor,
  through the command `vscode.changes`. Holds the command's arguments and the
  trap that VS Code reads every file at once. Merged with #146 and tried in
  VS Code 1.101; one fix followed.
---

# PF8 — Open All Changes for a comparison

Status: merged (#146), one fix after it (see "Manager review")

Needs: PF3, which decides how VS Code reads old file versions

Upstream issue: an idea in the thread of
[#8](https://github.com/asispts/neo-git-graph/issues/8)

Branch: `feat/pf8-open-all-changes`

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
- **VS Code calls a file renamed when the paths of its two addresses differ**
  (`diffEditorItemTemplate.ts`, 1.101.0). An old version beside the file on disk
  therefore needs the path on disk in its address (`encodeDiffDocUri()`).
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

- **Agent / date:** Muse Wonder Full 1.0 (muse), 2026-12-25 20:57
- **Branch and commits:** `feat/pf8-open-all-changes` —
  `a3d49de0 G feat(diff): limit old-version reads to six at a time (PF8)`;
  `c8943a84 G feat(compare): open a comparison with vscode.changes (PF8)`;
  `b748d0d3 G feat(compare): add Open All Changes to the comparison header (PF8)`;
  `6ed826fd G docs(compare): describe Open All Changes (PF8)`;
  `0945f3d8 G style(compare): meet strict Biome in the new tests (PF8)`;
  plus this report's commit.
- **Pull request:** #146
- **Changelog and docs:** one entry under Added in `[Unreleased]`
  (**Open all changes of a comparison in one editor.**); README's
  "Compare anything" text now names **Open All Changes**. No knowledge
  base section describes the comparison header, so none needed updating.
- **Files changed:** `src/diffDocProvider.ts` +32/−1 (six-read limit);
  `src/extension/messageHandler.ts` +129/−1 (`viewComparisonChanges`
  beside `viewDiff`: three-part `vscode.changes` entries, title, the
  above-200 question); `src/types.ts` +23 (`ComparisonFileChange`,
  request and response, both unions); `src/webview/commitDetailsView.ts`
  +7/−1 (the header button, `versions` octicon);
  `src/webview/main.ts` +39 (listener, `openAllComparisonChanges()`, the
  reply); `src/extension/webviewL10n.ts` +2 and each of the five
  `l10n/bundle.l10n*.json` +3 (`detail.openAllChanges`,
  `dialog.viewComparisonChanges.confirm`,
  `error.unableToOpenAllChanges`); `README.md` +3/−1; `CHANGELOG.md` +6;
  `tests/backend/diffDocProvider.test.ts` +78;
  `tests/webview/commitDetailsView.test.ts` +64;
  `tests/webview/messageHandler.test.ts` +249; this file's status,
  branch line and report. Only the slice's *Touch* files, their tests,
  README and CHANGELOG.
- **Tests added or changed:** `diffDocProvider.test.ts` 26 → 27 (the
  read-limit test: started 10 reads before the fix, 6 after, and one
  finished read starts exactly one more); `messageHandler.test.ts`
  66 → 72 passed, 2 skipped (six new: exact `vscode.changes` arguments
  for changed/added/deleted/renamed files in order with the naming
  side; swapped refs; working-tree files from disk on both sides; the
  outside-repository refusal and an empty comparison; a failing
  command; 200 files unasked against 201 asking, dismissed and
  confirmed); `commitDetailsView.test.ts` 39 → 43 (the button in the
  rendered header and absent for plain details; in the booted graph,
  the click's request by refs with the files, the working-tree
  sentinel, silence on a turned-down question, and the error dialog on
  a failed open).
- **Gates:** TypeScript clean for `./src`, `./src/webview` and
  `./tests`; strict Biome clean on all 14 touched TypeScript and
  bundle files (the config schema-version note predates this slice);
  backend `diffDocProvider` 27 passed; webview `messageHandler` +
  `commitDetailsView` 115 passed, 2 skipped; `check-l10n.js` 100% in
  all languages; knowledge-base housekeeping after this report. The
  `vscode.changes` arguments were checked against the slice (title,
  then entries of exactly three parts); the command is a VS Code
  built-in with no typed API in `@types/vscode` 1.98.0, matching
  `engines.vscode` `^1.98.0`, so the tests pin exactly what is passed
  to it. Sonar: integrator.
- **Acceptance:**
  - Two commits, a commit with HEAD, and a commit with the working
    tree each open one editor with all text files, in our list's order:
    met as far as tests reach — one `vscode.changes` call with every
    listed file in order is asserted for each shape; the editor itself
    is a hand check below. Binary files are sent too, and VS Code
    leaves them out of the editor, as the slice's trap records.
  - Added, deleted and renamed files show the right sides: asserted
    (no left side, no right side, old path on the left).
  - After **Swap comparison** the sides are swapped here too: the
    button sends the open (already swapped) comparison's refs and
    files, and swapped refs are asserted to swap every side.
  - 201 files ask first, 200 don't: asserted, with the number in the
    question and both answers covered.
  - At most six Git reads at the same time: asserted; the test failed
    with 10 concurrent reads before the limit.
  - If the command fails, an error dialog says so: asserted on both
    ends (the failed reply, and the **Unable to Open All Changes**
    dialog in the booted graph).
  - Tried in a real VS Code: **not met** — nobody could run VS Code in
    this session; the tests replace the `vscode` module. The manager
    must try by hand, in a real VS Code (the oldest supported, 1.98,
    if possible): **Open All Changes** on a comparison of two commits,
    on **Compare with HEAD**, and on **Compare with Working Tree**,
    checking that one editor opens with every text file in the list's
    order and that a binary file is silently missing from it; added,
    deleted and renamed files showing the right sides; the same after
    **Swap comparison**; a comparison just above 200 files asking
    first (both answers) and one at 200 opening at once; that the
    editor's title names both sides; and that a non-UTF-8 file (PF3)
    reads correctly inside the multi-file editor on both backends.
- **Deviations from the slice:** (1) The above-200 question is VS
  Code's own modal warning from the host (the pattern
  `extensionSettingsFile` uses for its import), since the slice does
  not say where it is asked; the reply carries `canceled` so a
  dismissal shows no error. (2) The editor title is built from the
  refs, per the trap "Use the refs, never the labels", so where a
  single `viewDiff` title shows a picked branch name, this title shows
  the abbreviated hash (`HEAD` stays `HEAD`, being the compare ref
  itself). (3) The read limit wraps the whole version read — engine
  call and CLI fallback in one slot — not only spawned Git processes;
  the bound is the same six. (4) A file whose working-tree path leaves
  the repository is left out of the editor, and an empty result (also
  an empty comparison) answers as a failed open; the slice is silent
  on both. (5) The slice's line numbers predate PF3's merge; places
  were found by function name (`renderComparisonHeader`, the listener
  beside `commitDetailsComparisonExternalDiff`). (6) The three new
  texts are translated in all five bundles by this agent, not copied
  from English.
- **Open questions / follow-ups:** the hand checks above, before this
  is called done in a release. Nothing else is open.

## Manager review

Tried on 2026-12-26 in VS Code 1.101.0 on Windows, once with the engine and once
with `git-cli`. The results were the same:

- Two commits, a commit with `HEAD`, and a commit with the working tree each open
  one editor. Its title names both sides.
- Added, deleted and renamed files show the right sides, also after **Swap
  comparison**. A Latin-1 file reads correctly on both sides.
- 200 files open at once. 201 files ask first; **Cancel** opens nothing and shows
  no error, and the other button opens all 201.
- A binary file is missing from the editor, as the trap above says. The title
  still counts it.
- **Found and fixed:** in a comparison with the working tree, every changed file
  was marked "R", as if it had been renamed. Branch
  `fix/pf8-changed-files-look-renamed`; tried again, and only the renamed file
  has the "R" now.

Not tried: macOS, Linux, and a VS Code newer than 1.101.
