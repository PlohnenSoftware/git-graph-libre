---
summary: >-
  How `pnpm run bench:engines` (`scripts/bench-engines.mjs`, added
  `2026-11-29`) compares two engine addon builds on every timed `#[napi]`
  export, across a generated fixture and real repositories: one child process
  per build per round, interleaved, medians and p90, peak RSS, and an output
  comparison. The first run compared v1.12.0-pre.1 (`1404d37d`) with
  `73502ed1`: identical output everywhere, 3–8 % faster on average, gix
  commit loads 30–35 % faster, blame 1.5–1.6× faster than `git blame`. Open
  findings: `load_commit_file` slower on large files, and `author_stats`
  picking a different email between runs. The second run (`2026-12-16`,
  Windows) compared the shipped `1.0.34` with `2.0.0`: identical output on
  every export, `load_line_counts` 1.3–3.1× faster, peak RSS unchanged. The
  third (`2026-12-22`, Windows) checked `2.0.1` on gix `3a268c2` against the
  shipped `2.0.0`: identical output, about the same speed and memory. The fourth
  (`2026-12-23`) repeated it on gix `1535906`, which 1.12.4 ships: identical
  again. Names the one changed answer that no dataset can show. The fifth
  (`2026-12-24`, Windows) evaluated `status.rs` `thread_limit = Some(2)`
  (reverted: 1.32–2.19× slower on this repository) and `lto = "fat"` (kept:
  -6.03 % Windows addon size, 0.99× focused geometric mean, identical output).
---

# Benchmarking two engine builds (`2026-11-29`)

`pnpm run bench:engines` answers "is this engine build faster or slower
than that one, and does it return the same answers?". "Benchmarking the two
backends" (`bench:backends`) answers a different question: engine against
the Git CLI through the extension's seam.

```bash
pnpm run engine:build:release   # only if the local build is stale
pnpm run bench:engines -- \
  --a <baseline .node> \
  --fixture --repo <repository> [--repo <repository> ...] \
  --out <results.json>
```

- **Builds.** B defaults to the local build,
  `engine/native/<platform>/git-graph-libre.node`. A is required. A
  released build can come from an installed extension
  (`~/.vscode*/extensions/plohnensoftware.git-graph-libre-<version>/engine/native/<platform>/`)
  or from the release's VSIX (`gh release download <tag> -p '*.vsix'`, then
  `extension/engine/native/<platform>/`). Older builds name the file
  `git-graph.node`.
- **Environment.** `GGL_BENCH_A`, `GGL_BENCH_B` and `GGL_BENCH_REPOS` can
  replace the flags. Git is spawned by absolute path, which SonarQube's
  S4036 requires for anything outside `process.execPath`: the first of
  `/usr/bin/git`, `/usr/local/bin/git`, `/opt/homebrew/bin/git` and the Git
  for Windows path. `GGL_BENCH_GIT` overrides it. `--list` prints the plan, `--only <regex>` filters
  operations, and `--help` shows the rest. A run takes 5 rounds, 3 timed
  calls and 1 warm-up per operation by default.
- **Results.** A Markdown table goes to stdout and the full JSON to
  `node_modules/.cache/ggl-bench-engines/` or `--out`. The JSON holds the
  raw samples, per-operation RSS growth, build hashes and the read-only
  check. The directory is not `ggl-bench/`, because `bench:backends`
  deletes that one.
- **Files.**
  - `scripts/bench-engines.mjs`: the command line, the orchestration, the
    worker mode (the same script run with `--worker`), and the report.
  - `scripts/bench-engines-datasets.mjs`: the fixture and the per-repository
    arguments.
  - `scripts/bench-engines-lib.mjs`: pure helpers, typed by
    `scripts/bench-engines-lib.d.mts` and tested in
    `tests/backend/benchEnginesLib.test.ts`. The benchmark itself is not part
    of `pnpm run test`.

## Method

- **Coverage.** Every `#[napi]` export is timed except `engine_version`,
  `close_repository`, `close_all_repositories` and
  `open_repository_count`. `open_repository` is timed cold. An export
  missing from one build is reported as n/a. Where Git has an equivalent,
  that build's side is compared with Git instead: `load_blame` against
  `git blame --porcelain`, line by line.
- **Arguments.** They come from each repository with read-only Git
  commands:
  - the `HEAD` hash, a commit with many changed files, a merge, the largest
    file at `HEAD`, a rename, a tag;
  - a stash and worktrees, taken from the fixture when the repository has
    none (marked `[fixture]`);
  - the page sizes the extension really uses (250, 750).
- **Fixture.** A deterministic repository built with `git fast-import`. It
  has 2,007 commits by 5 authors, merges, a 20,000-line file with churn, a
  300-file commit, a rename, annotated tags, 2 stashes, 2 linked worktrees,
  a `HEAD` reflog and a dirty tree. The benchmark therefore runs anywhere.
- **Timing.** Each build runs in its own child process per round, never
  both in one process. Rounds alternate A, B, A, B to cancel load drift.
  Medians and p90 come from the pooled samples. The verdict column needs a
  change of more than 10 % *and* more than 0.3 ms, because sub-millisecond
  rows have a few percent of noise. Peak RSS is `VmHWM` at process exit.
- **Output comparison.** Both builds' answers are compared as JSON,
  ignoring key order. A call whose output varies from process to process in
  both builds is first compared with itself, so that drift is not mistaken
  for a difference between builds. Examples are the "now" timestamp of the
  uncommitted row and set-like arrays.
- **Read-only check.** Each real repository's git directory is snapshotted
  before and after the run, and nothing is written to it.

## First run: v1.12.0-pre.1 against `73502ed1`

A is the engine shipped in pre-release v1.12.0-pre.1 (`1404d37d`, engine
`1.0.33`). Its sha256, `3cf6be2c…`, matches the release asset in
`git-graph-libre-1.11.9001.vsix`. B is the build of `73502ed1`. Datasets:
the fixture, this repository (1,902 commits, Bloom filters), git.git (82,443
commits, no Bloom filters) and gitoxide (17,011 commits).

- **Output.** Identical for every operation both builds answer, on all four
  datasets. Only `load_blame` is new in B.
- **Speed.** The geometric mean of B/A is 0.94 on the fixture, 0.97 on this
  repository, 0.97 on git.git and 0.92 on gitoxide. Most changes are 5–10 %
  gains, from the opt-level 3 hot crates. The largest are on gitoxide:
  - `load_repo_info` 61.8 → 39.9 ms;
  - `load_commits` (250) 144 → 97 ms;
  - `search_commits` 243 → 184 ms.
- **Blame** against `git blame --porcelain`, with 0 mismatching lines:

| Dataset | Lines | `git blame` | engine |
| --- | ---: | ---: | ---: |
| fixture | 20,000 | 62.9 ms | 39.1 ms |
| this repository | 10,061 | 117 ms | 71.1 ms |
| git.git | 7,860 | 637 ms | 424 ms |
| gitoxide | 15,205 | 171 ms | 108 ms |

- **Peak RSS.** Both builds are about 60–67 MiB after the addon loads. B's
  higher peak comes almost entirely from `load_blame`, which A lacks: +72 MiB
  on the fixture, +125 MiB on git.git, +48 MiB on gitoxide. Every other
  operation grows memory about equally in both builds.

The full tables are in the run's JSON and Markdown output. Rerun the
command above to regenerate them.

## Findings to follow up

- **`load_commit_file` is slower in B on large files.** It is 1.13–1.37×
  slower on 1–2 MiB blobs, about +0.6 to +0.8 ms, and 1.28–1.47× in a
  focused rerun. `load_index_file` is 1.18–1.20× slower on gitoxide and
  git.git. The pack cache is ruled out: with `core.deltaBaseCacheLimit=0`
  the ratio stayed 1.5×. Suspects are the gix bump to `55b8042`
  (`bbda1bd1`), the opt-level 3 overrides, and the `ggl-core` changes.
  Bisecting with this benchmark (`--only load_commit_file`) would settle
  it. The user-visible cost is under 1 ms per file.
- **`author_stats` is not deterministic for people with several
  addresses.** On git.git and gitoxide, the email shown for such a person,
  and the row order in git.git, change from run to run. Both builds do this,
  so it predates `1404d37d`. It points to an unordered map in the mailmap
  canonicalization of `stats.rs` and needs a deterministic tie-break. Until
  that is fixed, the benchmark treats those fields as volatile, which could
  hide a real difference in them between builds.
- **`activity_heatmap` returns its cells in an order that varies between
  processes**, in both builds. The cells themselves are identical.
- **`load_line_counts` for 421 paths across 40 commits** takes 850–877 ms
  and about 113 MiB on this repository, in both builds. That cost was
  already there before.

## Second run: v1.12.2 `1.0.34` against `2.0.0` (`2026-12-16`)

Run for release 1.12.3 on the maintainer's Windows 11 laptop (16 cores,
Node `26.15.0`), idle, with the default 5 rounds. A is the
`win32-x64-msvc` binary of the installed v1.12.2 extension (engine
`1.0.34`, sha256 `a747ace4…`); B is the release build of the bumped tree
(engine `2.0.0`, sha256 `c123d435…`), which adds the `2026-12-16`
upstream takes and the parallel `line_counts` ("Upstream engine review,
first pass"). Datasets: the fixture, this repository (2,005 commits) and
git.git (83,281 commits, `HEAD` `2b8f67cf02`).

- **Output.** Identical for every one of the 44 operations on all three
  datasets; both builds export the same set. The read-only guard found both
  real repositories' git directories unchanged.
- **Speed.** Geometric mean of B/A: 0.96 on the fixture, 0.97 on this
  repository, 0.95 on git.git. Clear gains only where `2.0.0` changed work:

| Dataset | `load_line_counts` vs parent | `load_line_counts` 40 apart |
| --- | ---: | ---: |
| fixture | 2.16 → 1.95 ms (300 paths) | 7.34 → 5.70 ms (339 paths) |
| this repository | 5.77 → 4.57 ms (127 paths) | 34.1 → 14.1 ms (62 paths) |
| git.git | 6.67 → 3.67 ms (38 paths) | 29.6 → 9.52 ms (89 paths) |

  On this repository `load_repo_info` and `load_refs` are about 12 %
  faster. Two sub-millisecond rows read slower there: `compare_commits`
  (40 apart) 4.33 → 5.09 ms and `load_index_file` 1.92 → 2.29 ms. Neither
  repeats on git.git or the fixture, so they are worth one focused rerun
  (`--only`) before anyone chases them.
- **Blame** against `git blame --porcelain`, 0 mismatching lines in either
  build: fixture 20,000 lines (138 ms Git, 66.2 ms B), this repository
  11,280 lines (296 ms, 182 ms), git.git `diff.c` 7,853 lines (1,193 ms,
  784 ms).
- **Peak RSS** is unchanged within 1 MiB on every dataset (about 48 MiB
  after the addon loads; peaks 120, 145 and 250 MiB). The benchmark runs one
  process with one repository, so it cannot show what `2.0.0` saves: fewer
  runtime threads per VS Code window, no 32 MiB object cache on handles that
  only read metadata, and at most 16 open handles. `load_line_counts`
  (62 paths) grew the peak less in B (6.5 against 10.1 MiB), so the per-thread
  handles of the parallel counter do not cost memory there.

## Third run: v1.12.3 `2.0.0` against `2.0.1` (`2026-12-22`)

A check of the gix update from `9966038` to `3a268c2`, which also replaced
`zlib-rs` with `sirocco`. Same laptop, 2 rounds of 3 timed runs. A is the binary
of the installed v1.12.3 extension (sha256 `415fa5bd…`), B a local release build
of `2.0.1` (sha256 `2302d419…`). Datasets: the fixture and this repository
(2,040 commits).

- **Output.** Identical for every one of the 44 operations on both. Blame
  against `git blame --porcelain`: 0 mismatching lines out of 20,000 and 11,335.
- **Speed.** Geometric mean of B/A: 0.91 on the fixture, 0.96 on this
  repository. The few slower rows differ by 0.3 to 3 ms. CI cross-builds A on
  Linux, while B was linked by MSVC on the laptop, so small differences either
  way may come from the build and not from gix.
- **Peak RSS** is the same within 0.2 MiB (121 and 147 MiB).

## Fourth run: `2.0.0` against `2.0.1` on gix `1535906` (`2026-12-23`)

The same check for the gix that 1.12.4 ships, 199 commits newer than the third
run's. Same laptop, datasets and settings, the same A. B is the local release
build with sha256 `639eef17…`. A third dataset is gitoxide itself (18,221
commits, 1,754 merges), with 2 rounds of 1 timed run while other tests ran, so
only its output counts.

- **Output.** Identical for all 44 operations on the first two and for the 43
  that apply to gitoxide. Blame against `git blame --porcelain`: 0 mismatching
  lines out of 20,000, 11,335 and 17,151.
- **Speed.** Geometric mean of B/A: 0.93 on the first two, no operation slower.
  The same caution about the two linkers applies. The reads that walk all of
  gitoxide's history were timed again on their own against the third run's build,
  which differs only in gix: 0.97 to 1.01 times.
- **Peak RSS** is the same within 1.3 MiB (121 and 122 MiB on the fixture, 146
  MiB on this repository).

**One answer did change, and no dataset can show it.** gitoxide `e5f3bb8d2`
made an explicit request for untracked files win over
`status.showUntrackedFiles=no`. In a small repository with that setting, one
changed file and four untracked ones, `2.0.0` and the build of the third run
count 1, while this build and the CLI path (`git status -u`) count 5. So a
repository with this setting now gets the full walk for untracked files on every
load, as it already did with the CLI backend. Commits and tags that end after
their headers, and ignored folders, which gix also handles differently now, gave
the same answers in all three builds.

## Fifth run: `status.rs` `thread_limit = Some(2)` and `lto = "fat"` (`2026-12-24`)

Evaluated two performance/footprint knobs from the fifth upstream engine review
on the Windows 11 laptop (16 cores, Node `26.15.0`, Rust `1.98.1`) against a
clean local `lto = "thin"` release baseline (`6,625,792` bytes, clean build
`94.37 s` / `1m 24s` cargo, sha256 `f79086dc…`, containing the 10-minute idle
handle eviction and pre-prepared search author-pattern changes). Datasets: the
generated fixture (`2,007` commits) and this repository (`2,060` commits).

- **`status.rs` `thread_limit = Some(2)` (reverted).** Identical output on all
  44 fixture and 43 repository operations (`6,625,792` bytes, incremental
  release build `57.84 s`). In a 7-round (35-sample) focused interleaved run on
  the five status-bearing operations:
  - On the small fixture (~350 files): faster across the board (`0.55–0.89×`,
    geomean `0.62×`, peak RSS `54.6 -> 51.4 MiB`), avoiding Windows thread-spawn
    overhead.
  - On this repository: **slower on every single operation** (`1.32–2.19×`,
    geomean `1.54×`, peak RSS `58.0 -> 55.4 MiB`): `load_commits (250)`
    `69.3 -> 91.3 ms` (`1.32×`), `compare_commits (HEAD..worktree)`
    `40.3 -> 58.7 ms` (`1.46×`), `load_uncommitted_details` `40.4 -> 56.4 ms`
    (`1.40×`), `count_uncommitted_changes (untracked)` `40.0 -> 59.8 ms`
    (`1.49×`), and `count_uncommitted_changes (tracked)` `26.3 -> 57.7 ms`
    (`2.19×`). Reverted because capping status threads hurts real NTFS working
    trees.
- **`lto = "fat"` vs `lto = "thin"` (kept).** Clean release build took
  `179.75 s` (`2m 47s` cargo, `+85.4 s` vs `lto = "thin"`). The `win32-x64-msvc`
  addon shrank from `6,625,792` to `6,226,432` bytes (**`-399,360` bytes /
  `-6.03 %`**). Output was 100 % identical across all 44 fixture and 43
  repository operations, with 0 blame mismatches out of `20,000` and `11,356`
  lines. In a 7-round (35-sample) focused interleaved run across seven hot
  operations (`load_commits (250)`, `load_commit_file`, `load_index_file`,
  `load_blame`, `diff_texts`, `search_commits (term)`,
  `count_uncommitted_changes (untracked)`), geometric mean was **`0.99×`** on
  both the fixture and this repository (0 slower, 7 same on each; on this
  repository `load_blame` `237 -> 227 ms`, `diff_texts` `431 -> 410 ms`,
  `search_commits (term)` `38.4 -> 36.1 ms`,
  `count_uncommitted_changes (untracked)` `33.1 -> 31.0 ms`), and peak RSS was
  unchanged within `0.4 MiB` (`119.6 -> 119.3 MiB` fixture,
  `157.3 -> 156.9 MiB` repo). Kept.
