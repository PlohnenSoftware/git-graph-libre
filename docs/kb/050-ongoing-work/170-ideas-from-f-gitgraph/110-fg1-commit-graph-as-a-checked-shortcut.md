---
summary: >-
  FG1, small to medium, engine only: take parents and dates from Git's
  commit-graph file in topological order, about ten times faster. The normal
  traversal stays and takes over whenever the file is missing or fails a check.
  Holds the rules, the two checks, and what missing, outdated and damaged files
  did to a prototype.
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

- `engine/native/core/src/log/ranked.rs`: `see()` and `discover()`
- `engine/native/core/src/log.rs`: `walk_ranked()` and its caller
- `engine/native/core/src/reachable.rs`: it reads the file already, without the
  file check. Share one reader and one check
- `engine/native/core/src/repository.rs`: the place to keep the verdict
- a new `engine/native/core/tests/commit_graph.rs`
- `CHANGELOG.md`

## Why

Topological order needs the parents and dates of the whole history, and today the
engine opens every commit for them. Git keeps both in one file,
`objects/info/commit-graph`, or in several below `commit-graphs/`. `git gc` writes
it by default. A fresh clone usually has none.

Prototype, engine `2.0.2`, Windows, 250 rows, median:

| Repository | Today | With the file |
| --- | --- | --- |
| Git's own history, 86,827 commits | 493 ms | 42 ms |
| Made up, 150,000 commits | 623 ms | 63 ms |
| Ours | 99 ms | 90 ms |

## Can it be outdated?

An entry can't. A commit's hash covers its parents and dates, so they never
change. Only the *list* of commits gets old: new commits are missing, and commits
of deleted branches are still there. So:

- **Never take the list from the file.** Start from the branches and tags that Git
  has now, and use the file only to look up a commit that the walk has reached.
- **A commit that isn't in the file is read as today.**

What is left is a damaged or wrongly written file. The two checks are for that.

## Steps

1. **Look up** the parents and the committer date in the file, as `Reader` in
   `reachable.rs` does. `commit_graph_if_enabled()` gives no file when there is
   none, when `core.commitGraph` is off, in a shallow clone and with replaced
   commits. An error while opening it counts as no file.
2. **File check, once per file.** `Graph::verify_integrity()` checks the checksum,
   the generations and the dates. It takes 23 ms for 150,000 commits. Keep the
   verdict until the path, size or time of the file changes.
3. **Page check, every time.** We read each commit of the page anyway. Compare its
   parents and committer date with what the file said. This costs nothing
   measurable.
4. **On any failure**, throw the walk away and do the normal one. Don't use that
   file again until it changes. Write one line to the log, and show nothing to the
   user.
5. **Use the file only where it pays:** always in topological order; in date order
   only for large pages (10,000 rows took 80 ms instead of 149 ms). The first page
   in date order takes 4 ms, less than the file check. Author-date order can't use
   it, because the file has no author dates.

## Traps

- gitoxide checks no checksum when it opens the file. Without step 2, one wrong bit
  put wrong rows on the page.
- A parent that can't be read from the file is a failure. Don't skip it.
- A commit of the page that is in the file but not in the repository is a failure
  too.
- In tests, compare with `git -c core.commitGraph=false log`. Git trusts the file
  without checking it, so it can show the same wrong rows. With replaced commits,
  use `--branches`: `--all` also starts from `refs/replace/`.
- The engine never writes. Don't create or refresh the file.

## What the prototype did

600 rows, in topological and in date order, compared with Git without the file:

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

## Acceptance

- Each row of the table above is a test, with the rows equal to Git's.
- Without the file, the timings and the results are the same as today.
- With it, 150,000 commits in topological order take at most a fifth of today's
  time.
- The file check runs once for several loads, and again after the file changes.
- `merged.rs` passes, and has a new test with a damaged file.

## Report

Not started.
