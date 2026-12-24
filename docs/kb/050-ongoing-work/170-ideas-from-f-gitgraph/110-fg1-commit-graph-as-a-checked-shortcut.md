---
summary: >-
  FG1, small to medium, engine only: with Git's commit-graph file, read only as
  much history as the page needs in topological order. 250 rows of 150,000 commits
  take 4 ms instead of 657 ms, with a walk that gitoxide already has. The normal
  traversal stays and takes over whenever the file is missing or fails a check.
  Holds the rules, the two checks, the limits, and what damaged files did.
---

# FG1 — The commit-graph file as a checked shortcut

Status: ready

Needs: —

Branch: `perf/engine-commit-graph`

Pull request title: `perf(engine): use Git's commit-graph file for topological order`

Read first: "Ideas from F-GitGraph", one level up; "Engine gaps: recent features
and architecture", 3.6 (Ongoing work, Phase 16).

## Conditions (maintainer, `2026-12-24`)

1. **The file is a support.** The normal traversal stays, and is used when the file
   is absent.
2. **We must be able to tell that the file isn't feeding us outdated or broken
   data.**

## Touch

- `engine/native/core/src/log.rs`: `walk_ranked()` and its caller
- `engine/native/core/src/reachable.rs`: it reads the file already, without the
  file check. Share one check
- `engine/native/core/src/repository.rs`: the place to keep the verdict
- a new `engine/native/core/tests/commit_graph.rs`
- `CHANGELOG.md`

`log/ranked.rs` stays as it is: it is the normal traversal.

## Why

In topological order, a commit may appear only after all its children. Today the
engine opens every commit of the history to be sure of that, before it shows the
first row.

Git keeps parents, dates and a *generation* for each commit in one file,
`objects/info/commit-graph`, or in several below `commit-graphs/`. A commit's
generation is always higher than its parents'. So a walk can stop as soon as no
commit further down can still be a child of one on the page. Git works like this,
and gitoxide has the same walk: `gix::traverse::commit::topo`.

Measured `2026-12-24` with the gitoxide version that we already use, engine
`2.0.2`, Windows, median of 5, opening the repository included:

| Topological order | Today | gitoxide's walk with the file |
| --- | --- | --- |
| 150,000 made-up commits, 250 rows | 657 ms | 4 ms |
| 150,000 made-up commits, 1,000 rows | 647 ms | 8 ms |
| Our own history, 2,268 commits, 250 rows | 58 ms | 39 ms |

The file check adds 23 ms to the first load. `git gc` writes the file by default. A
fresh clone usually has none.

## Where it may be used

Compared with `git log --all`, up to 2,000 rows (55 for the test with equal dates):

| View | Same order as Git? | Use it? |
| --- | --- | --- |
| Topological order | Yes, also with an outdated file and with equal dates | **Yes** |
| Topological order, first parent only | Git's own order changes with the file. Today we match Git without it | No |
| Date order | Not when many commits have the same date. Our own walk is right there | No. The first page takes 6 ms anyway |
| Author-date order | gitoxide doesn't have it | No. See "Open ideas for the graph and the engine" (Future work) |

## Can it be outdated?

An entry can't. A commit's hash covers its parents and dates, so they never
change. Only the *list* of commits gets old: new commits are missing, and commits
of deleted branches are still there. So:

- **Never take the list from the file.** Start from the branches and tags that Git
  has now, and use the file only to look up a commit that the walk has reached.
  gitoxide's walk does that.
- **A commit that isn't in the file is read from the repository.** It counts as
  newer than everything in the file.

What is left is a damaged or wrongly written file. The two checks are for that.

## Steps

1. **Get the file** with `commit_graph_if_enabled()`. It gives none when there is
   none, when `core.commitGraph` is off, in a shallow clone and with replaced
   commits. An error while opening it counts as no file.
2. **File check, once per file.** `Graph::verify_integrity()` checks the checksum,
   the generations and the dates. It takes 23 ms for 150,000 commits. Keep the
   verdict until the path, size or time of the file changes.
3. **Walk** with `topo::Builder`: the same start points as today,
   `Sorting::TopoOrder`, `Parents::All` and the checked file. Take commits from it
   until the page is full. An author or path filter works the same way, within
   today's limit for filtered walks.
4. **Page check, every time.** We read each commit of the page anyway. Compare its
   parents and committer date with what the walk said. This costs nothing
   measurable.
5. **On any failure**, throw the result away and use the normal traversal. Don't
   use that file again until it changes. Write one line to the log, and show
   nothing to the user.

## Traps

- gitoxide checks no checksum when it opens the file. Without step 2, one wrong bit
  put wrong rows on the page.
- The walk now depends on the generations too. Step 2 is what checks them, so never
  skip it for speed.
- When the file breaks in the middle of a walk, gitoxide goes on without it. That is
  correct, but it reads the whole history. Log it.
- A commit of the page that is in the file but not in the repository is a failure.
- In tests, compare with `git -c core.commitGraph=false log`. Git trusts the file
  without checking it, so it can show the same wrong rows. With replaced commits,
  use `--branches`: `--all` also starts from `refs/replace/`.
- The engine never writes. Don't create or refresh the file in the user's
  repository.

## What damaged files did

From an earlier prototype, which had the same two checks but read the whole history
from the file. The new walk was tested with an intact and an outdated file only, so
each row has to be tested again. 600 rows, topological and date order, compared with
Git without the file:

| File | Without the checks | With them |
| --- | --- | --- |
| None; intact; in several parts | Right | Right |
| Outdated: 25 newer commits, a deleted branch, a rewound branch | Right | Right |
| Cut in half; empty; one part missing | Right | Right, normal traversal |
| From another repository | Right | Right |
| Shallow clone; replaced commit | Right | Right, normal traversal |
| One wrong bit, on the page | **Wrong rows** | Right, by the file check |
| One wrong bit, far below | Right | Right, by the file check |
| Wrong date, with a new checksum | Right | Right, by the file check |
| Wrong parent, with a new checksum | **Wrong rows** | Right, by the file check |
| Forged so that everything fits, on the page | **Wrong rows** | Right, by the page check |
| Forged so that everything fits, far below | Right | Right, not noticed |

The last row is the limit. Someone would have to forge the file on purpose, and
could do so only with access to the `.git` folder.

`reachable.rs` serves **Prune Merged Branches**. A damaged file can't delete a
wrong branch there: the action asks Git again and uses `git branch -d`. It could
show a wrong suggestion, which the shared check prevents.

## Not in this slice

- Date order. For 10,000 rows, reading parents from the file took 80 ms instead of
  149 ms. That is a rare case, and it would need our own walk.

## Acceptance

- Each row of the table above is a test, with the rows equal to Git's. So are equal
  dates and first parent only.
- Without the file, the timings and the results are the same as today.
- With it, 250 rows of 150,000 commits in topological order take at most a twentieth
  of today's time, after the first load.
- The file check runs once for several loads, and again after the file changes.
- `merged.rs` passes, and has a new test with a damaged file.

## Report

Not started.
