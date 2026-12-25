---
summary: >-
  F-GitGraph 1.4.0 (MIT) read on `2026-12-24` and its F# engine compared with
  ours. Four slices are ready to build: FG1 Git's commit-graph file as a checked
  shortcut, with initial code on a branch; FG2 the icons of the user's icon theme;
  FG4 no reading of Git's translated messages; FG5 a faster Find. FG3 holds the
  measured cost of drawing every row. Also holds technical notes on how they solve
  things we may build later, and their weak spots, so that we don't copy them.
---

# Ideas from F-GitGraph (`2026-12-24`)

F-GitGraph is a fork of our parent fork, at `ab72d92` (1.4.0), under MIT. It was
read, not run. None of our own markers is in it.

Its code may be reused. Then its copyright line, "Fork (c) 2026-present LMO-LAB",
goes into `NOTICE.md` under "Incorporated MIT-licensed material". Its comments are
in Vietnamese; ours are in American English.

## The two engines

| | F-GitGraph | Ours |
| --- | --- | --- |
| Language, place | F#, a program of its own beside the extension | Rust, inside the extension's process |
| Does | Order, lanes and lines of the graph | Graph, details, diff, blame, search, statistics, reflog, worktrees |
| Reads through | Commit-graph file, then libgit2, then the Git CLI | gitoxide, then the Git CLI |
| Topological order | Its own: by generation, then date | The same as `git log --topo-order` |
| SHA-256 repositories | Yes, through the Git CLI | Not in the engine. The Git CLI takes over |
| Rows sent to the page | Only the visible ones and some around them | All that are loaded |

## Slices

The maintainer accepted FG1, FG2 and FG4 and asked for the measurement in FG3 on
`2026-12-24`, and asked for FG5 on `2026-12-25`.

| Slice | What | Size | Needs | Status |
| --- | --- | --- | --- | --- |
| FG1 | Git's commit-graph file as a checked shortcut | Medium | — | Part 1: ready, initial code on `perf/engine-commit-graph`. Part 2, author-date order: after it, with subslices by the implementer |
| FG2 | Files in commit details with the icons of the user's icon theme | Medium | — | Ready |
| FG3 | What drawing every row costs | — | — | Measured. Follow-up 1 is FG5; follow-up 2 is dropped |
| FG4 | Don't depend on the language Git speaks | Small | — | Ready |
| FG5 | Find marks rows without drawing the table | Small | — | Ready |

FG4 and FG5 first: both are small, and both repair something that is broken today.

"Technical notes from F-GitGraph" is not a slice. It says how F-GitGraph solves things
that we may build one day: ahead and behind in one Git call, watching files,
committing from the graph.

## Weak spots, and what not to copy

**Its engine**

- **It takes the commit-graph file for the whole history** when all branches are
  shown (`Storage.fs`, `readGraphWith`). Git doesn't update the file with every
  commit. In a test repository, the file lacked the two newest commits and still
  had one of a deleted branch.
- It doesn't check that file for damage, and it can't read one that is split into
  several parts.
- Its topological order differs from Git's, so its rows can't be compared with
  `git log`. Ours can, and our tests do.
- The published 52 ms for 50,000 commits is the time to lay out a made-up graph.
  Reading a repository isn't in it. Don't compare it with our timings.
- It is a separate program, with its own protocol, heartbeat and restarts, and has
  to be built for each platform. We don't need one.

**Its file icons**

- It lets the page read the folder of the icon theme. When the user changes the
  theme, that permission changes too, and VS Code then loads the whole page again.
- It ignores rules that name the parent folder, such as `system/win.ini`.
- In a remote window, it can miss a theme that is installed only on the user's own
  computer. So can ours: VS Code has no public way to see it. The file then keeps
  the plain icon.

**Its page**

- Its search covers the loaded rows only.
- It asks for English from Git in its engine's Git reader only, not in the
  extension.
- The hexagon wheel, the sounds and the zooming avatars.
