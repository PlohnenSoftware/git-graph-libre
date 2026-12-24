---
summary: >-
  F-GitGraph 1.4.0 (MIT) read on `2026-12-24` and its F# engine compared with
  ours. One idea is accepted, slice FG1: use Git's commit-graph file as a checked
  shortcut, about ten times faster in topological order. Three more ideas wait for
  the maintainer. Also lists what not to copy, and why.
---

# Ideas from F-GitGraph (`2026-12-24`)

F-GitGraph is a fork of our parent fork, at `ab72d92` (1.4.0), under MIT. Its code
may be reused if its copyright notice comes along (Licensing). It was read, not
run. None of our own markers is in it.

## The two engines

| | F-GitGraph | Ours |
| --- | --- | --- |
| Language, place | F#, a program of its own beside the extension | Rust, inside the extension's process |
| Does | Order, lanes and lines of the graph | Graph, details, diff, blame, search, statistics, reflog, worktrees |
| Reads through | Commit-graph file, then libgit2, then the Git CLI | gitoxide, then the Git CLI |
| Topological order | Its own: by generation, then date | The same as `git log --topo-order` |
| SHA-256 repositories | Yes, through the Git CLI | Not in the engine. The Git CLI takes over |
| Rows sent to the page | Only the visible ones and some around them | All that are loaded |

Its published 52 ms for 50,000 commits is the time to lay out a made-up graph. It
includes no reading of a repository.

## Ideas

| Idea | Size | Status |
| --- | --- | --- |
| Git's commit-graph file as a shortcut | Small | **Accepted (maintainer, `2026-12-24`)**, with two conditions: slice FG1 |
| Files in commit details with the icons of the user's icon theme | Medium | Open. We show one icon for every file |
| Draw only the visible rows | Large | Open. Measure first: `renderTable()` draws every loaded row again, and nobody knows what that costs |
| Ask Git for English wherever we read its messages | Small | Open. Found by reading, not reproduced |

The last one: `isMissingRemoteRefError()` looks for English words, but
`git push --delete` runs in the user's language. With a translated Git, deleting a
remote branch that is already gone probably shows an error.

## What not to copy

- **How it reads the commit-graph file.** It takes the file for the whole history
  when all branches are shown (`Storage.fs`, `readGraphWith`). Git doesn't update
  the file with every commit. In a test repository, the file lacked the two newest
  commits and still had one of a deleted branch.
- **The separate program**, with its own protocol, heartbeat and restarts. We don't
  need one.
- **Its search**, which covers the loaded rows only.
- The hexagon wheel, the sounds and the zooming avatars.

## Slices

| Slice | What | Needs | Status |
| --- | --- | --- | --- |
| FG1 | The commit-graph file as a checked shortcut | — | Ready |
