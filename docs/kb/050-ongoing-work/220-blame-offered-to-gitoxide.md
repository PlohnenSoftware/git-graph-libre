---
summary: >-
  `ggl-blame` was offered to gitoxide on `2026-12-27` in discussion #3434, and
  gitoxide's maintainer declined the same day, so it stays our own AGPL fork.
  Holds the offer, the answer, what it means for the license, and the blame
  work done for our own sake in engine `2.0.4`: a rename search that follows one
  file, binary files, symlinks, two wrong answers, a wrapper in `ggl-core` for
  what only we refuse, how Git behaves, and a test on random histories.
---

# Blame offered to gitoxide, and declined (`2026-12-27`)

Status: the offer is closed. The work below was asked for by the maintainer on `2026-12-27` and is
done directly on `main` (engine `2.0.4`, unreleased).

## The offer

The maintainer had the discussion
[GitoxideLabs/gitoxide#3434](https://github.com/GitoxideLabs/gitoxide/discussions/3434)
opened on `2026-12-27`. It offered `ggl-blame` either as a replacement for `gix-blame`, or
beside it first, to be renamed to `gix-blame` once the old one is deleted. It also offered our
tests, and it answered issue
[#3413](https://github.com/GitoxideLabs/gitoxide/issues/3413) about blame problems.

## The answer

Byron, gitoxide's maintainer, answered on `2026-12-27`
([comment](https://github.com/GitoxideLabs/gitoxide/discussions/3434#discussioncomment-20805405)).
The whole answer is:

> No

It gives no reason and doesn't say whether smaller pull requests would be welcome. The maintainer
thanked them, and the discussion is closed.

## What follows

- `ggl-blame` stays our own fork, `AGPL-3.0-or-later AND (MIT OR Apache-2.0)`: our changes are
  AGPL, and what came from `gix-blame` keeps its own license. The maintainer had offered our
  changes under MIT only if gitoxide welcomed a pull request, so nothing is relicensed and the open
  question about Apache-2.0 is moot. AGPL code still may not go out into an MIT project (Mission).
- **The MIT offer has lapsed (maintainer, `2026-12-27`).** Only the maintainer can make a new one.
  No agent offers, relicenses or contributes any part of our changes elsewhere, tests included,
  not even if gitoxide asks later: pass such a request on to the maintainer.
- Don't open pull requests or new discussions there about our blame unless the maintainer asks.
  That is again the state of `2026-11-29`, when the maintainer decided against upstream pull
  requests (F4-09, and Engine gaps).
- gitoxide may still fix some of the same problems on its own. Open there on `2026-12-27`: #3417
  (common tail of a diff) and #3432 (memory of the diff cache), neither of them ours.

## The work

It started as preparation for a pull request, but each part also improves our own blame. After the
answer, each of the three Claude subagents was asked whether to go on or stop; all three went on.

| Part | What changed |
| --- | --- |
| Renames (#3413, case 5) | `ggl-blame` looks for the source of the blamed file only (`file/rename.rs`). It used to match every added file of the commit with every deleted one, which was slow and could give our source to another file |
| Binary files (#3413, case 2) | Files with `-diff`, `binary`, NUL bytes in an older version, or above `core.bigFileThreshold` are compared line by line |
| Symlinks and submodules | `ggl-blame` blames a symlink's target. A path that was of another kind in the parent is new, without a rename search |
| The wrapper | `ggl-core`'s `blame/refusals.rs` holds what only we refuse: symlinks as the requested file, `textconv`, `diff.indentHeuristic=false` |
| Random histories | `tests/blame_random_histories.rs` compares blame with Git on generated repositories |

Two of these were wrong answers nobody had noticed: `ggl-core` never saw a `textconv` driver, although
its documentation said it declined, and it ignored `diff.indentHeuristic=false`, as `gix-blame` does.

## How Git behaves

Found by running Git 2.56.1, never by reading its source (GPL-2.0-only).

- Every added file is followed to its own best source, even if two of them share it. A deleted file
  with the same name wins from 75 % on, unless several deleted files have that name; empty ones count.
- `diff.renameLimit` and `diff.renames=false` don't matter to blame.
- In a merge, a parent that has the identical content under another name takes all lines, before any
  other parent is compared.
- A file that replaces a directory can be followed into it. One that replaces a symlink or a
  submodule is new, even if an identical file was deleted elsewhere.
- A renamed symlink is followed only if its target is unchanged.
- `textconv` is applied to older names by their own attributes. A path without a `diff` attribute uses
  the driver called `default`, if there is one.

## Known limits

- `textconv` on an older name is seen only if a line passed through that name, or if it is a line's
  `previous`. A rename in a later parent of a merge that hands over no line is missed.
- Any `attr.tree` or `GIT_ATTR_SOURCE` declines when a `textconv` driver is configured.
- No hunk can have more than one suspect any more, so `multi_hunks` in `function.rs` looks like dead
  code. It is still there.

## Random histories

Each theme (lines and merges, renames, kinds of entries, binary files) builds its repositories with
one `git fast-import` each. Commit, original line, file name, `boundary` and `previous` must match.

```bash
cargo test --manifest-path engine/Cargo.toml -p ggl-core -p ggl-blame --test blame_random_histories -- --nocapture
```

`GGL_BLAME_FUZZ_SEEDS` sets how many repositories each theme builds, `GGL_BLAME_FUZZ_FIRST_SEED` where
to start, and `GGL_BLAME_FUZZ_KEEP=1` keeps those with a failure. Before the changes, 22 of 364
answers about renames differed, and 125 other questions were refused. Afterwards, 240 other repositories
(seeds 5000 to 5059) gave 4,349 equal answers and no difference.

## Measurements

Release builds of engine `2.0.3` and `2.0.4` on the maintainer's Windows laptop, interleaved medians in
milliseconds. The answers are the same everywhere except for `a.lock`, which `2.0.3` declined.

| File | `2.0.3` | `2.0.4` | Runs |
| --- | --- | --- | --- |
| #3413, case 5: `new.txt`, renamed among 900 deleted and 900 added files | 767.4 | 6.0 | 7 |
| #3413, case 2: `a.lock` with `-diff` | declined | 21.4 | 7 |
| git.git `Makefile` | 837.9 | 771.7 | 25 |
| git.git `diff.c` | 938.0 | 934.8 | 7 |
| git.git `refs/files-backend.c` | 331.4 | 310.4 | 7 |
| gitoxide `Cargo.toml` | 151.1 | 138.0 | 25 |
| `package.json` here | 62.8 | 62.3 | 25 |

`git blame` takes about 80 to 90 ms for each of the first two. Git for Windows always configures a
`textconv` driver, so every blame there now reads the attributes; that cost doesn't show.
