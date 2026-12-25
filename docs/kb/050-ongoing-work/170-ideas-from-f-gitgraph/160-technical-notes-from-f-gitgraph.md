---
summary: >-
  How F-GitGraph (MIT, `ab72d92`) solves things we may build one day, with its
  file names, what is worth taking and where it goes wrong: rows drawn by
  window, the lines that cross a window, a row added after the layout, status
  and ahead/behind in one Git call, watching files, lanes and colors, search
  words, reading unusual repositories, loading details in batches, push, pull
  and committing from the graph. Reference for a later slice, not a plan.
---

# Technical notes from F-GitGraph (`2026-12-25`)

This is not a plan. It is a head start for whoever builds one of these.

Read at `ab72d92` (1.4.0), not run. The code is MIT and may be reused. Its
copyright line then goes into `NOTICE.md`, as the page one level up says. Paths
below are in its repository. Its engine is F#, the rest TypeScript.

| If you build | Read |
| --- | --- |
| Rows for other worktrees (WT2) | 3, 4, 5 |
| Sync a branch in one click (OI2) | 4, 9 |
| A better Find | 7 |
| Committing from the graph | 10 |

The commit-graph file is in FG1, the file icons are in FG2, and translated Git
messages are in FG4.

## 1. Drawing only the visible rows

We don't build this: the maintainer dropped it on `2026-12-25` (FG3). Parts 1 and 2 stay
as knowledge only.

`src/webview/lib/stores/graph-window.store.ts`,
`components/commit/CommitTable.tsx`

- The page knows the number of commits, the number of lanes and all hashes.
  Everything else comes for a window: the visible rows and 50 more on each side.
- While scrolling, it asks for the next window once fewer than 20 rows are left
  before the edge.
- **One request at a time.** While one is running, it remembers only the newest
  wish and sends that afterwards. Fast scrolling therefore never builds a queue.
  WT2 needs the same for its statuses.
- An empty row above and one below hold the place of all others, so that the
  scrollbar is right. That needs rows of a fixed height, 24 px.
- It scrolls to a commit by its row number times the row height, as the row may
  not exist.
- It loads the pictures of the authors in the window ahead of time. Otherwise they
  flicker while scrolling.

What it costs them, and would cost us: the details can't open between two rows.
Theirs lie over the table, and flip above the row near the bottom of the window.
Ours push the rows down (`config.grid.expandY`), so every row number times height
would have to count them.

## 2. Which lines belong to a window

`src/core-engine/Transport/Transport.fs`, `QueryRange`

A line belongs to the rows from `first` to `last` when its child is not below the
window and its parent is not above it:

```text
row(child) <= last  and  row(parent) >= first
```

This also catches lines that only pass through, with both ends outside. All
heights are then counted from the first row of the window.

Watch out: it tests every line of the history for each window. With 100,000
commits, sort the lines by their child's row first, or keep a list for each block
of rows.

## 3. A row added after the layout

`src/extension/sidecar/graph-data-bridge.ts`, `graph-merge.ts`

Its engine doesn't know about uncommitted changes. The extension adds that row
afterwards: row 0, lane 0. Everything else moves down by one row height. For the
finished SVG paths, it changes the text: the second number after `M`, the number
after `V`, and the second and fourth after `Q`. `H` stays.

This works for one row at the very top only. A row in the middle would need a new
lane and a longer line for everything that passes it. **Our WT2 adds its rows
before the layout**, so the layout does that itself.

## 4. Status, branch and ahead/behind in one call

`src/backend/queries/workspaceStatus.ts`, `syncStatus.ts`

```text
git -c core.quotepath=false status --porcelain=v2 --branch --untracked-files=all -z
```

The field counts include the marker at the start.

| Line starts with | Meaning |
| --- | --- |
| `# branch.head`, `# branch.upstream` | Branch and its upstream |
| `# branch.ab +2 -1` | 2 commits ahead, 1 behind |
| `1` | Changed file: 8 fields, then the path |
| `2` | Renamed or copied: 9 fields, the path, then **the old path as the next entry** |
| `u` | Conflict: 10 fields, then the path |
| `?` | New file |

- One Git call answers "what has changed" and "how far from the upstream". We ask
  for the first with v1 and don't show the second. OI2 needs it. The
  numbers are only as new as the last fetch.
- For a branch that isn't checked out, status can't tell. There,
  `git rev-list --left-right --count <branch>...<upstream>` prints two numbers:
  ahead, then behind.
- Watch out: a failed read turns into an empty text, which then means "clean".
  Ours says "unknown", and must keep doing so.
- Watch out: `all` lists each file of a new folder, thousands with a forgotten
  `node_modules`. We use `normal`.

## 5. Watching files

`src/extension/watchers/git-repo.watcher.ts`, `git-ref.watcher.ts`,
`util/coalescer.ts`

- **It counts how often the watcher was muted.** Only when the last action ends
  does it listen again, after 1.5 seconds. Ours is a yes or no (`muted` in
  `src/repoFileWatcher.ts`): of two actions at the same time, the first one to end
  switches the watcher on during the second. Read in the code, not tried. The
  result would be one refresh too many. A counter is a small change, worth making
  when WT2 touches that file.
- It waits 150 ms for more changes before it refreshes, we wait 750 ms.
- It ignores folders such as `node_modules`, `dist`, `bin`, `out` and `packages`.
  Don't copy the list: many repositories have tracked files in `packages`. If we
  ever need one, ask Git (`git check-ignore`).
- Watch out: it looks for `.git/HEAD` and `.git/refs` below the folder. In a
  linked worktree, `.git` is a file, so it sees no change of a branch there. Ours
  asks for the real folders (`resolveGitDirs()`).

## 6. Lanes, colors and lines

`src/core-engine/Graph/Graph.fs`

- **Lanes.** Walk the rows from the top. Each lane remembers the commit it waits
  for. A commit takes the leftmost lane that waits for it, and frees the others.
  If none does, it takes the leftmost free lane. Its first parent keeps the lane,
  each further parent gets a free one. This is one pass, without looking back.
- **Colors.** The next color in the round, but skipping those in use by other
  lanes at that moment. So neighbors differ as long as there are fewer lanes than
  colors. Ours takes the first color that is free from that row on
  (`getAvailableColor()`, `src/webview/graph.ts:698`), so the first colors appear
  far more often.
- **Where a line bends.** To a merge's further parent: at the child's row. For a
  branch that starts: at the parent's row. Then the vertical part always runs in
  the lane of the branch it belongs to, and takes that branch's color.

## 7. Search words

`src/webview/lib/stores/search.store.ts`

`author:anna hash:3f2 fix parser`: words with a field, all must match. `author:`
looks in name and address, `hash:` at the start of the hash, other words in title
and body. Rows that don't match are dimmed. More in FG5.

Watch out: a name with a space can't be searched, as there are no quotes.

## 8. Reading unusual repositories

`src/core-engine/Storage/Storage.fs`, `GitCliReader.fs`

It tries three ways, one after the other: the commit-graph file, libgit2, the Git
CLI. The last one also reads SHA-256 repositories and those with the newer
`reftable` format:

```text
git -c core.quotepath=false rev-list --topo-order --timestamp --parents --exclude=refs/stash --all
```

- One line per commit: time, hash, parents. That is all the lines of a graph need,
  in one call.
- `--exclude` must stand before `--all`.
- A branch name is refused when it is empty or starts with `-`, and it is followed
  by `--`.
- It reads the error output while it reads the normal one. Reading them one after
  the other can block Git forever when one of them fills up.
- It sets `LC_ALL=C` and `GIT_TERMINAL_PROMPT=0`, so that the errors are in
  English and nothing waits for a password.

## 9. Details in batches; push and pull

`src/backend/queries/commitMetadata.ts`, `src/extension/mutator/gitCliMutator.ts`

- **Batches.** `git log --no-walk` with up to 150 hashes per call, because Windows
  allows 32,767 characters per command. We do the same for signatures, with 200.
- **Pull** always says `--rebase` or `--no-rebase`, so the user's Git settings
  can't change what the button does.
- **Push** can use `--force-with-lease`, never a plain `--force`.
- After a failure, it looks for words such as `CONFLICT` and `[rejected]` and
  shows a sentence of its own. Don't copy that: Git translates some of them (FG4).
  A conflict is certain when `status --porcelain=v2` has `u` lines. For a push,
  `--porcelain` marks a refused branch with `!`.

## 10. Committing from the graph

`src/webview/lib/stores/staging.store.ts`, `gitCliMutator.ts`

We can stage files, change the last message and create autosquash commits, but the
staging panel has no ordinary commit. If we ever add one:

- **Changing the last commit** (`--amend`) is offered only while it hasn't been
  pushed: no upstream, or at least one commit ahead.
- Switching that on fills in the old message and keeps the user's own draft.
  Switching it off brings the draft back.
- An empty message together with staged files means "add these, keep the message"
  (`--amend --no-edit`).
- The counter for the title turns amber above 50 characters and red above 72.
- The button says what it does: "Commit 3 files".
- It uses Git itself, so signing, hooks and LFS work. Our rule is the same.
- `git restore --staged` needs Git 2.23. Before that, `git reset --`.
- Watch out: "commit and push" reports a failed push like a failed commit, though
  the commit exists.

## What we should not copy

See "Weak spots" one level up. In addition, a separate program for the engine,
with its own protocol, brings restarts, a heartbeat and builds for each platform.
Everything above works without it.
