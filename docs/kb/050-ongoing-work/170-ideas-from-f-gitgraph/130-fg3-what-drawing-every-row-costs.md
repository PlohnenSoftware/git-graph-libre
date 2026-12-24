---
summary: >-
  FG3, measured `2026-12-24`: we draw every loaded row again on each change. Up to
  1,000 rows that is fine, except in Find, where every key redraws the whole table
  (84 ms at 1,000 rows, 483 ms at 5,000). Changing only the marked rows takes
  16 ms and 43 ms. Proposes that small fix now, and drawing only visible rows
  later, if at all.
---

# FG3 — What drawing every row costs

Status: measured `2026-12-24`. Nothing is built. Both follow-ups below wait for the
maintainer.

## Question

F-GitGraph draws only the visible rows. We draw every loaded row, and draw them all
again on each change (`renderTable()`, `renderGraph()`). Is that a problem?

## Result

Milliseconds until the new picture is ready. An empty change already takes up to
7 ms, the wait for the next frame.

| Loaded rows | First drawing | Refresh with a new commit | **Each key in Find** | Next match | Open a commit | Scrolling, slow frames |
| --- | --- | --- | --- | --- | --- | --- |
| 60, about one screen | 19 | 10 | 9 | 7 | 8 | 7 |
| 250, the first page | 41 | 25 | 25 | 23 | 11 | 7 |
| 1,000, after one "load more" | 142 | 93 | **84** | 88 | 27 | 7 |
| 2,500 | 330 | 234 | **221** | 223 | 57 | 9 |
| 5,000 | 651 | 487 | **483** | 440 | 115 | 17 |
| 10,000 | 1,396 | 1,020 | **970** | 936 | 294 | 37 |

- **Scrolling is fine up to 5,000 rows.** At 10,000 it stutters.
- **Find is the weak spot.** It redraws everything for each key and for each step
  to the next match, with no pause in between. From about 100 ms, typing feels
  slow. On a computer four times slower, one key takes 133 ms at 250 rows and
  431 ms at 1,000.
- **Most of the time is the browser's**, not our script's: at 2,500 rows, about
  50 ms script, 55 ms styles and 80 ms layout. Faster script wouldn't help much.
- Columns that the user has resized make a key a little cheaper: 73 ms instead of
  84 ms at 1,000 rows.
- Memory isn't a reason to change: 19 MB of script memory at 10,000 rows. That
  leaves out what the browser itself needs for the 151,000 nodes.

## Follow-up 1, recommended: Find marks rows without drawing

Small. A key in Find changes only which rows carry `findMatch` and
`findMatchActive`. Changing just those classes on all rows took:

| Loaded rows | Today | Only the classes |
| --- | --- | --- |
| 250 | 25 ms | 10 ms |
| 1,000 | 84 ms | 16 ms |
| 5,000 | 483 ms | 43 ms |
| 1,000, computer four times slower | 431 ms | 41 ms |

Finding the matches (1 ms at 2,500 rows) and scrolling to one (7 ms) come on top.

How: `updateFindQuery()`, `navigateFind()` and `clearFind()` call a new function
that changes the classes, instead of `renderTable()` and `renderGraph()`.

Traps:

- `renderTable()` resets `pendingTableRender`. The new function must not.
- Stash rows carry the classes too.
- `renderCommitRow()` must keep setting them, for every other redraw.
- Opening and closing the Find bar changes the height of the top bar. Check that
  the graph still lines up with the rows.

## Follow-up 2, not now: draw only the visible rows

Large. It would make every number above look like the 60-row line. But a page has
250 rows at first and 1,000 after one "load more", and without Find those are fast
enough. What it would put at risk:

- the code that finds a commit's row in the page: signatures, avatars, selection,
  keyboard, details, reveal
- column widths, which the browser takes from all rows
- screen readers, which would see only part of the table

Look at it again if pages of 5,000 rows become common. Showing a commit that is far
down can load such a page: each try doubles the number of rows.

## How it was measured

- The real page: `src/webview/main.ts` built for production, with the real `media/`
  styles and toolbar, in headless Edge 159. VS Code uses the same browser engine.
- Our own history, 2,213 commits, repeated under other hashes up to 10,000.
  Default settings, 1400 × 900 window, Core i7-11800H, Windows 11.
- Median of 5 changes (3 or 4 for opening a commit, one first drawing), in two runs
  that differed by less than 10% nearly everywhere. The table shows their mean.
- "Slow frames" is the time that 95% of the frames stay below.
- A refresh must use `requestId: null`. The page ignores an answer that it didn't
  ask for, and the measurement then shows 7 ms.
- Not measured: a real VS Code window, avatars, the signature column.
