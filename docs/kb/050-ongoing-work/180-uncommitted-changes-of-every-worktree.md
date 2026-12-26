---
summary: >-
  In progress (`2026-12-26`, `main` `be512645`): WT1 and WT2 are merged; WT3 is
  done and awaits integration (#147). A row of uncommitted changes in the graph for each
  worktree that has some. Holds the design, the choices the maintainer can
  still change, and why the setting is off by default.
---

# Uncommitted changes of every worktree (`2026-12-25`)

Status: in progress (`2026-12-26`, `main` `be512645`). WT1 and WT2 are merged;
WT3 is done and awaits integration (#147).

Today, the graph has one row "Uncommitted Changes", for the worktree that is open.
Work that waits in another worktree shows only as a number in the Worktrees list.
With this, each worktree with changes gets a row in the graph, right above the
commit it is on:

```text
○  Uncommitted Changes (2)                      the open worktree, as today
●  main   Fix the header
│ ●  [folder] ggl-fg1   Uncommitted Changes (5)     another worktree
├─╯
●  feature   Add the parser
```

## Slices

| Slice | What | Size | Needs | Status |
| --- | --- | --- | --- | --- |
| WT1 | Reading an old file version must not move the Git client | Small, **a bug today** | — | Merged |
| WT2 | The rows in the graph, and the setting | Medium | — | Merged |
| WT3 | A click shows the row's files, to look at only | Medium | WT1, WT2 | Awaiting integration |

WT1 is worth doing now, whatever happens to the others.

## Chosen, and open to change by the maintainer

1. **A setting, off by default:** `repository.showWorktreeChanges`. Decision Y20
   (`2026-11-05`) says that other worktrees are read only when the Worktrees list
   opens, and W51's acceptance says "Nothing runs on an ordinary refresh". With
   the setting on, each refresh starts one `git status` for each other worktree.
   Off by default keeps Y20 for everybody who doesn't ask for more.
2. **The row stands above its own commit**, not at the top of the graph. The line
   stays short, and ten worktrees don't push the newest commits off the screen.
   The price: changes on an old commit are seen only after scrolling there.
3. **Only worktrees with changes get a row.** A clean one has none, and neither
   has one that couldn't be read. The Worktrees list still says "unknown" for it.
4. **Look, don't touch.** Staging, stashing, resetting and cleaning stay with the
   open worktree. "Switch Graph" in the row's menu makes the other one the open
   one.
5. **No count above 20**, as in the Worktrees list. The row then says "20+".

## The design in short

- **The page adds the rows, not the engine or `loadCommits`.** The graph appears
  first, as fast as today; the rows come when the statuses do. So the engine keeps
  its version, and both ways of loading the graph need no change.
- **It builds on what exists.** `worktreeStatus` already reads many worktrees at
  once, with a time limit, through the engine or Git. Stash rows already show how
  to put an extra row above a commit.
- **The row must never be mistaken for the open worktree's row.** Reset and Clean
  act on the open worktree. A mix-up would delete the wrong files. WT2 lists what
  keeps the two apart.

## What it costs

- `git status` took 70–78 ms per worktree in this repository, on Windows. Three
  run at a time, or two with the engine. The graph doesn't wait for them.
- A row on a commit that already has a line above it takes one more lane, for one
  row. Stash rows do the same.

## What we can take from F-GitGraph

F-GitGraph (MIT) has only the one row, for the open worktree. Its way to add it is
in "Technical notes from F-GitGraph", with what is good and what isn't. In short:
we can't use its row, because it only works at the top of the graph. We can use
how it holds back requests, and its counter for muting the file watcher.

## Rules for all three

- Paths of worktrees never go into telemetry.
- The path in a message from the page is never trusted. The extension looks it up
  in Git's own list of worktrees first (`findWorktree()`).
- Every text in five languages: `l10n/bundle.l10n*.json` and `package.nls*.json`.
