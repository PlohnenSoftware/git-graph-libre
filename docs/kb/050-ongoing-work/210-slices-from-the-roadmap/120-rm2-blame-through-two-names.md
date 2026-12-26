---
summary: >-
  RM2, small, a wrong answer today: after a merge that joins two renamed files
  into one, the engine's blame gives some lines to the wrong commit. Known
  since `2026-12-23`, with a way to reproduce it.
---

# RM2 — Blame when lines reach a commit through two file names

Status: claimed by Muse Wonder Full 1.0 (muse) on 2026-12-26

Needs: —

Branch: `fix/engine-blame-two-names`

Pull request title: `fix(engine): blame lines that reach one commit through two file
names`

Read first: Engine gaps (`030-implementation-roadmap/010-phase-16-rust-engine-backend/30
0-engine-gaps-recent-features-and-architecture.md`), "Open since the start" under Blame
view

## Touch

- `engine/native/blame/src/file/function.rs`: `blame_suspect`, the queue and what it holds
- a parity test in `engine/native/core/tests/`; `CHANGELOG.md`

## The bug

`blame_suspect` takes the path of the commit's first hunk for all of its hunks. When some lines
come from `a.txt` and others from `b.txt` in the same commit, it applies the changes of one file to
the lines of the other.

To reproduce: commit `a.txt` and `b.txt` with 20 lines each. Change line 5 of the first and line 12
of the second in one commit. Rename each to `f.txt` on a branch of its own. Merge both, with `f.txt`
holding all 40 lines. `git blame` and the engine disagree on lines 5 and 12.

## The fix

Handle the hunks of one path at a time and put the commit back into the queue for the others.
gitoxide fixed the same mistake in `gix-blame` with `5913828f2`. It is MIT or Apache-2.0, and
`ggl-blame` is a fork of that crate, so its code may be used, with a note where it comes from.

## Tests

- The history above, engine against `git blame --porcelain`, with and without a commit-graph file.
  It must fail before the fix
- Three names instead of two, and two names where only one was changed
- The existing blame parity tests stay as they are and pass

Measure the eight files of F4-09's report before and after, if the repositories are there; if they
aren't, measure two large files of this repository. Blame must not get slower by more than 3 %.

## The engine's version

Leave `2.0.3` as it is. It isn't released yet, so it may still change.

## Report

Not started. The implementer fills in the report template from the slice protocol.
