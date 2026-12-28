---
summary: >-
  WT3, medium: a click on another worktree's row opens the staging panel for
  that worktree, to look at only, and a click on a file shows its diff. Holds
  the changed message and why it needs a request number, the panel without
  staging, how each kind of file opens, the tests and the traps.
---

# WT3 — The files behind a row

Status: integrated `493459ba` (`2026-12-26`, pull request #147)

Needs: WT1, because the diffs of another folder set off that bug each time; WT2

Branch: `feat/wt3-worktree-change-files`, from `main` at `6602cf18` (WT1 and
WT2 merged; this corrects the earlier line, which named WT2's branch)

Pull request title: `feat(worktrees): show the changed files of another worktree`

Read first: the page one level up, and WT2, part 3.

Line numbers are those of `44e4824f`. Without a file name, they are in
`src/webview/main.ts`.

## 1. The message

Today, `uncommittedDetails` (`src/backend/types/queries.types.ts:241`) asks with
the repository only, and the answer doesn't say what it belongs to. With several
rows, a slow answer for one worktree could fill the panel of another. New:

```ts
request:  { requestId: number; repo: string; worktree: string | null }
response: UncommittedDetailsResult & { requestId: number; worktree: string | null }
```

`null` is the open worktree. The page sends this message in three places (`:9218`,
`:9292`, `:9402`). Move them into one function, and drop every answer except the
one to the newest request.

**In the extension** (`src/backend/queries/uncommittedDetails.ts`, handler
`messageHandler.ts:1488`), when `worktree` isn't `null`:

1. Look the path up with `findWorktree(await listWorktrees(...), path)`, as
   `worktreeChanges()` (`src/backend/actions/worktree.ts:406`) does.
   `findWorktree()` isn't exported yet. Not listed, stale or bare: an error, never
   an empty list.
2. Run `git -C <listed path> status --porcelain=v1 -z --untracked-files=normal`
   through `runGitWithTimeout()`. It brings the time limit, and doesn't write to
   the index.
3. Read the answer with `parseStatusEntries()`, which is there.

Only the open worktree's panel may count for the present telemetry (`:1493`).

## 2. The panel

It is the present staging panel without staging. `uncommittedView` gets a field
`worktree: string | null`.

- **Find the row by the view.** `showUncommittedDetails()` (`:9231`) and
  `restoreUncommittedDetails()` (`:9286`) look for `tr.unsavedChanges`. Write one
  function that returns that row, or the row of the view's worktree. Compare
  `dataset` values in a loop, as `findAnyRowByHash()` (`:8444`) does. A path
  inside a CSS selector breaks at quotes and backslashes.
- **The click.** `toggleUncommittedDetails()` (`:9201`) closes any open panel. A
  click on another row must close the old panel **and** open the new one.
- **No staging.** `renderUncommittedDetailsRowHtml()`
  (`src/webview/uncommittedDetailsView.ts`) gets `readOnly`: no buttons, no
  `draggable`, no place to drop. Also stop in `moveUncommittedPaths()` (`:9486`)
  when the view belongs to another worktree. It sends `repo: this.currentRepo`, so
  a file dropped there would be staged in the wrong worktree.
- Keep the panel directly after its row. `expandedRowId()` (`:4323`) reads the row
  from that place, to make room in the graph.
- When the row disappears, close the panel.
- Folders, list or tree, height and the two sections work as they are.

## 3. A click on a file

This is new. **In today's staging panel, a click on a file does nothing.** There
are only buttons and dragging.

| Kind | Message | What the user sees |
| --- | --- | --- |
| Changed | `viewDiff` | Committed version beside the file on disk |
| Deleted | `viewDiff`, type `D` | The committed version alone |
| Renamed | `viewDiff` with the old path | Old file beside the new one |
| New file | `openFile` | The file. `viewDiff` would show an empty left side |
| New folder (`sub/`) | Nothing, and it doesn't look clickable | |

The `viewDiff` message:

```ts
{
  command: "viewDiff",
  repo: worktree.path,        // not this.currentRepo
  commitHash: worktree.head,
  oldRef: worktree.head,
  newRef: "*",                // the file on disk
  oldFilePath: file.oldPath ?? file.path,
  newFilePath: file.path,
  type
}
```

`viewWorktreeDiff()` (`messageHandler.ts:218`) uses `repo` for both sides, so the
right side is the file in the other folder, and can be edited. The left side is
read from the other folder too. The engine doesn't take it, because only the
listed repositories are verified, so the Git CLI reads it. **That is the path of
WT1's bug.**

Files need a click, Enter and Space, a focus ring and `role="button"`, as in the
commit details.

## Tests

- `tests/backend/queries/uncommittedDetails.test.ts`, with real Git: the files of
  a linked worktree, with a space and an umlaut in the path; a folder that isn't a
  worktree is refused; the open worktree still works.
- `tests/webview/uncommittedDetails.test.ts`: two rows, answers in the wrong
  order; a click on the second row while the first is open; a refresh keeps the
  panel; the row disappears.
- `tests/webview/uncommittedDetailsView.test.ts`: `readOnly` has no button and
  nothing to drag.
- **No `stageFiles` or `unstageFiles` leaves the page** while another worktree's
  panel is open, even when a drop is faked.
- Each row of the table in part 3, by its message.

## Not in this slice

- Staged and unstaged changes of one file apart. Both open the committed version
  beside the file on disk.
- The same click for files in the open worktree's panel. It would be useful and is
  nearly free after this slice. Ask the maintainer.
- The files inside a new folder.

## Acceptance

- Three worktrees with changes: each row shows its own files, also when clicked
  quickly one after the other.
- A file opened from there and edited is saved in that worktree.
- After looking at diffs of another worktree, staging in the open one stages in
  the open one. Checked with `backend` set to `git-cli`, too.

## Report

- **Agent / date:** Muse Wonder Full 1.0 (muse), 2026-12-26 01:10 (work
  started 2026-12-25, paused from outside, finished on the maintainer's word;
  `main` moved in between and the branch was left as it is, unrebased)
- **Branch and commits:** `feat/wt3-worktree-change-files` —
  `e4c1bb9d G feat(worktrees): render the uncommitted panel read-only (WT3)`;
  `cc56b245 G feat(worktrees): show the changed files of another worktree (WT3)`;
  `b78ea0c3 G test(worktrees): prove staging stays in the open worktree (WT3)`;
  `7224ce49 G fix(worktrees): keep read-only folders from starting a drag (WT3)`;
  `8f73103d G docs(worktrees): document the files behind a row (WT3)`;
  the report commit that holds this text; the pull-request commit follows
- **Pull request:** #147, opened with `slice-pr`. The branch kept its name,
  `feat/wt3-worktree-change-files`, because it already held the slice ID
- **Changelog and docs:** the `[Unreleased]` → Added entry WT2 wrote for the
  rows now also says that clicking a row lists its files and clicking a file
  shows its diff or opens it; `README.md`'s Worktrees bullet says the same.
  No new setting and no new user-visible string, so no package or bundle text
  and no `check-l10n` run
- **Files changed:** 18 files, +874/−85 against `6602cf18` before this
  report. By area: message and backend (`src/backend/types/queries.types.ts`,
  `src/backend/queries/uncommittedDetails.ts` (+49/−7, SPDX line added),
  `src/backend/actions/worktree.ts` (only `findWorktree()` exported),
  `src/extension/messageHandler.ts`); page (`src/webview/main.ts` +179/−35,
  `src/webview/uncommittedDetailsView.ts`, `media/commit-details.css`); 9
  test files; `CHANGELOG.md` and `README.md`
- **Tests added or changed:** 11 new `it` blocks: 3 real-Git in
  `tests/backend/queries/uncommittedDetails.test.ts` (8 → 11: a linked
  worktree's files with a space and an umlaut in its path, a refused folder,
  a stale entry; the same test reads the open worktree clean); 1 real-Git
  proof in `tests/backend/diffDocProvider.test.ts` (27 tests run, staging
  stays in the open worktree after the panel read and the diff's left side,
  on the `git-cli` backend); 2 in `tests/webview/uncommittedDetailsView.test.ts`
  (10 → 12: the open-action table, `readOnly` rendering); 5 in
  `tests/webview/worktreeChangesRow.test.ts` (8 → 13: each kind's message,
  answers in the wrong order with two other rows, a faked drop sending no
  `stageFiles`/`unstageFiles`, refresh and row disappearance, Enter on the
  row). The faked-drop test was shown to fail with the
  `moveUncommittedPaths()` guard removed for one run, then the guard was put
  back. Protocol-shape updates only (no test added or removed) in
  `tests/webview/uncommittedDetails.test.ts` (21, plus a stale-answer
  assertion inside its first test), `findMarks`, `hiddenColumnSpan`,
  `inPlaceRefresh` and `messageHandler` tests
- **Gates:** every test file that imports a touched file, in groups through
  `slice-check` (57 webview files importing `main.ts`/`messageHandler.ts`,
  6 more reading the touched CSS, 6 backend files): all passed except the
  failures below. Counts from the runs: backend `uncommittedDetails` 11,
  `diffDocProvider` 27, `rebaseEditorHandler` 3; backend worktree group
  (stage, worktree, worktreeStatus, worktrees) 78 passed, 6 skipped, 1 suite
  failed (`worktreeStatus through the built engine`: no built `.node` addon
  exists in this worktree, so the engine tests cannot start — nothing here
  touches the engine). Webview: `uncommittedDetailsView` 12,
  `uncommittedDetails`/`findMarks`/`hiddenColumnSpan`/`inPlaceRefresh` 71,
  `worktreeChangesRow` 13, `messageHandler` 66 passed and 2 skipped, CSS
  readers 140, and groups of the remaining importing files with 141, 98, 90,
  189 and 68 passed. Failures, all pre-existing on this computer and none in
  a file this slice changed: `worktreeHandlers` 6 path-separator failures
  (the known Windows ones), `reflogAssembly` 2 and
  `messageHandlerTrustGate` 2, both `reason=engineUnavailable` from the same
  missing addon. `tsc -p ./src`, `./src/webview` and `./tests` all clean;
  strict Biome clean on the touched code and CSS files (15 checked; it
  prints only the schema-version note every run prints). Whole suite and coverage: not
  run, per the brief. Sonar: integrator
- **Acceptance:**
  - Three worktrees with changes, each row showing its own files when
    clicked quickly one after the other: met in tests — two other rows plus
    the open one, answers arriving in the wrong order, the slow one dropped,
    a second click swapping the one panel, a refresh keeping it, its row
    going away closing it. Not tried by hand in VS Code (below)
  - A file opened from there and edited is saved in that worktree: met by
    construction and by message test — `viewDiff`'s right side is that
    worktree's file on disk (`repo` is its path), and `openFile` opens it
    there. The saving itself was not tried in an editor
  - After diffs of another worktree, staging in the open one stages in the
    open one, also with `backend` set to `git-cli`: met with real Git
    (`diffDocProvider` test above: shared client still answers from the open
    worktree, its index holds the staged file, the linked one's does not)
- **Deviations from the slice:**
  - The WT3 panel tests live in `tests/webview/worktreeChangesRow.test.ts`,
    not `uncommittedDetails.test.ts` as the slice lists them: that file
    boots once, shared, with `showWorktreeChanges: false`, so no worktree
    row ever appears in it, while the row file boots isolated per test with
    the setting on (WT2 moved a test the same way). The stale-answer drop
    for the open row is asserted in `uncommittedDetails.test.ts`
  - The other-worktree read lists worktrees with `loadWorktrees()` from the
    queries, as `worktreeStatus()` does, instead of the private
    `listWorktrees()` wrapper in the actions; only `findWorktree()` was
    exported, as the slice says
  - The file-open decision is a pure helper, `getWorktreeFileOpenAction()`
    in `uncommittedDetailsView.ts`, beside `getStagingDropAction()`; a copy
    (`C`) opens like the rename it is shown as, a type change (`T`) as its
    own type, everything else as `M`
  - A stale answer that is an error is dropped silently with the answer
    itself, so no error dialog appears for a panel that is no longer open
  - Line numbers in the slice are from `44e4824f` and had drifted (for
    example the handler is at `messageHandler.ts:1519`); the code was
    followed by function name where they differed, as the brief allows
- **Open questions / follow-ups:**
  - A try by hand is owed in real VS Code (nobody could start it in this
    run): three worktrees with changes, click each row quickly; open a
    changed, a deleted, a renamed and a new file from another worktree's
    panel and save an edit there; stage in the open worktree right after,
    also with `git-graph-libre.backend` set to `git-cli`; keyboard only
    (Enter and Space on the row and on a file, focus ring visible); light,
    dark and high-contrast themes; remove or clean a worktree while its
    panel is open
  - The slice's own open point stands: the same file click for the open
    worktree's panel — the maintainer decides

## Manager review

Tried on 2026-12-26 in VS Code 1.101.0 on Windows, once with the engine and once
with `git-cli`, in a repository with three worktrees that all had changes (one
with a space and an "ä" in its path). The results were the same:

- Six fast clicks on the three rows end with the files of the last one.
- Changed, deleted, renamed and new files open as the table says (the new one was
  opened with Enter). A new folder opens nothing.
- An edit saved in the diff is written in that worktree only.
- Staging in the open worktree after all this stays there. The other two are
  untouched.
- A worktree that becomes clean loses its row and its panel.
- The panel is easy to read in the light, dark and high-contrast themes, and the
  focus frame around a file shows in light and high contrast (engine only).

Not tried: macOS, Linux, and removing a worktree while its panel is open.
