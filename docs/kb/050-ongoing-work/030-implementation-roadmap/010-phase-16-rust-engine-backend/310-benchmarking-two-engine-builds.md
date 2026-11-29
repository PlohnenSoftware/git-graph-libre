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
  picking a different email between runs.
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
