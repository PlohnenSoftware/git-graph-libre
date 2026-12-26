---
summary: >-
  What became of the open ideas for the graph and the engine, decided
  `2026-12-25`. Updated `2026-12-25` (`main` `d4a488d5`): OI1 and FG1 part 2
  are merged; OI2 and OI3 remain unstarted. Drawing only the visible rows is
  dropped. OI4, VS Code 1.101 as the minimum, was added `2026-12-26`.
---

# Slices from the open ideas (`2026-12-25`)

Status: in progress (`2026-12-25`, `main` `d4a488d5`). OI1 and FG1 part 2 are
merged; OI2 and OI3 are not started, OI4 is half done.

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
| VS Code 1.101 as the minimum, for our MCP server (`2026-12-26`) | Slice OI4, with the encodings in our tabs as its first use |
| Hide the Push All Tags button by default (`2026-12-26`) | Slice OI6, an opt-in shortcut like the Pull button |

## Slices

| Slice | What | Size | Needs | Priority |
| --- | --- | --- | --- | --- |
| OI1 | Let Git answer when there is a `grafts` file | Small | — | Normal; merged (`2026-12-25`) |
| OI2 | Sync a branch in one click | Medium | — | Normal; not started |
| OI3 | Measure the data sent to the page | Small | — | **Lowest. After everything else**; not started |
| OI4 | Require VS Code 1.101, and read other encodings in the Diff and Blame tabs | Medium | — | Normal, before the MCP server; the new minimum is done, the encodings not started |
| OI5 | Say in the plain Rebase dialog whether conflicts are likely | Small | — | Proposal; waits for the maintainer's answer to its look |
| OI6 | Push All Tags becomes an opt-in shortcut, hidden by default | Small | — | Next; asked for by the maintainer |

They don't depend on each other. OI1 changes the engine, OI2, OI4 and OI5
only TypeScript, OI3 nothing that is released.
