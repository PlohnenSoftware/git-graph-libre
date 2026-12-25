---
summary: >-
  What became of the open ideas for the graph and the engine, decided
  `2026-12-25`. Three slices: OI1 the old `grafts` file, which the engine ignores
  today; OI2 syncing a branch in one click; OI3, last and with the lowest priority,
  measuring the data sent to the page. Faster author-date order is part 2 of FG1.
  Drawing only the visible rows is dropped.
---

# Slices from the open ideas (`2026-12-25`)

Status: planned. No code has been changed.

On `2026-12-25`, the maintainer decided what happens to each open idea for the
graph and the engine:

| Idea | Decision |
| --- | --- |
| Respect Git's old `grafts` file | Slice OI1 |
| Sync a branch in one click | Slice OI2 |
| Faster author-date order | Part 2 of FG1. Whoever builds it writes the subslices |
| Send less data to the page | Slice OI3: measure only |
| Draw only the visible rows (FG3, follow-up 2) | Dropped |
| Uncommitted changes of every worktree | Slices WT1 to WT3, planned the same day |

## Slices

| Slice | What | Size | Needs | Priority |
| --- | --- | --- | --- | --- |
| OI1 | Let Git answer when there is a `grafts` file | Small | — | Normal. It is a wrong graph, but a rare one |
| OI2 | Sync a branch in one click | Medium | — | Normal |
| OI3 | Measure the data sent to the page | Small | — | **Lowest. After everything else** |

They don't depend on each other. OI1 changes the engine, OI2 only TypeScript, OI3
nothing that is released.
