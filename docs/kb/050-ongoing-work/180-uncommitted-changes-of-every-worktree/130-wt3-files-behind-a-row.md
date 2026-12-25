---
summary: >-
  WT3, medium: a click on another worktree's row opens the staging panel for
  that worktree, to look at only, and a click on a file shows its diff. Holds
  the changed message and why it needs a request number, the panel without
  staging, how each kind of file opens, the tests and the traps.
---

# WT3 — The files behind a row

Status: claimed by Muse Wonder Full 1.0 (muse) on 2026-12-25

Needs: WT1, because the diffs of another folder set off that bug each time; WT2

Branch: `feat/wt3-worktree-change-files`, from the finished branch of WT2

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

Not started.
