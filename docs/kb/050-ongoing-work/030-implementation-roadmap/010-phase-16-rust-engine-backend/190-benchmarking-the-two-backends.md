---
summary: >-
  How `pnpm run bench:backends` works (`backends.bench.ts`, `GGL_BENCH_REPO`,
  `GGL_BENCH_BASELINE_ADDON`, `didEngineServeRead()`); `vitest bench` is gone
  in Vitest 5; first synthetic results (`2026-09-23`) and three-arm README
  measurements (`2026-11-29`, Git CLI vs v1.11.0 `1.0.32` vs current `1.0.33`
  on `git.git` and this repository).
---

# Benchmarking the two backends (`2026-09-23`)

`pnpm run bench:backends` times the same reads through the engine and through
the `git` CLI. Both sides are `createRepoReader()` with the backend preference
flipped — the extension's own seam, not a reimplementation of it — so a
difference it shows is a difference a user would feel.

- The benchmark is TypeScript (`tests/backend/engine/backends.bench.ts`)
  because it drives that seam; `scripts/bench-backends.mjs` only esbuilds and
  runs it. **The bundle must be CJS and must land inside the project**: the
  addon loader resolves `engine/native/...` relative to `__dirname`, which ESM
  does not have, and dependencies stay external so Node has to be able to
  resolve `node_modules` from wherever the bundle sits.
- `vitest bench` was tried first and abandoned: **Vitest 5 no longer exports
  `bench`**, only the CLI subcommand. Do not re-propose it without checking
  that export exists.
- The fixture is generated with `git fast-import` — 2,000 commits, 40
  branches, 120 tags in about a second, and identical every run so two runs
  compare. `GGL_BENCH_REPO` points it at a real repository instead;
  `GGL_BENCH_COMMITS` and `GGL_BENCH_RUNS` size the synthetic one.
- **Every row reports whether the engine actually served it**, via
  `resetEngineServedRead()`/`didEngineServeRead()`. Without that a decline
  reads as a `1.0x` speedup, because both columns are then timing the same CLI
  code. A `CLI fallback` verdict is a correct outcome for a declined shape, not
  a measurement.

**First results, and two of them want explaining before anyone quotes this
phase's performance case.** On the 2,000-commit fixture, engine serving every
row:

| operation | git CLI | engine | |
| --- | ---: | ---: | ---: |
| remote url | `53.2` | `0.0` | `1785x` |
| commit details | `7.6` | `0.2` | `33x` |
| commit comparison | `6.6` | `0.4` | `16x` |
| loadRepoInfo | `60.7` | `59.0` | `1.0x` |
| view load | `71.1` | `71.7` | `1.0x` |
| loadCommits (300) | `11.7` | `12.7` | `0.9x` |
| loadCommits (1000) | `15.8` | `22.6` | **`0.7x`** |

The single-object reads land where upstream's numbers predicted. The two that
matter most to a user do not:

- **`loadRepoInfo` is a wash**, and the likely reason is that the engine path
  composes an engine payload with **CLI fills** (slice 16.7's user-config
  read, among others), so the CLI half sets the floor. `didEngineServeRead()`
  answers true for the read as a whole and cannot see that, which is a limit
  of the instrument worth remembering.
- **`loadCommits` is slower, and worsens with page size** — `0.9x` at 300,
  `0.7x` at 1000. Candidates: the topological re-ordering window, and
  serialising a page across the Node-API boundary as JSON. Neither is
  confirmed.

**Do not treat these as the verdict on Phase 16.** They are one synthetic
repository with no remotes on one machine, and the fixture is deliberately
uniform in a way real history is not. But `loadCommits` is *the* hot path this
phase exists for, so the `0.7x` is the first thing to chase before `1.7.0`
ships — measure against a real repository with `GGL_BENCH_REPO` first, since a
fixture with 40 branches and no remotes may be flattering the CLI.

## Three-arm comparison and README numbers (`2026-11-29`)

`tests/backend/engine/backends.bench.ts` now takes an optional third arm via
`GGL_BENCH_BASELINE_ADDON=<path-to-old.node>` (bypassing the production version
check inside the benchmark only), alternates arms each round after an untimed
classification pass, and adds large-commit details, `readBlame` (on the largest
source file at `HEAD` under 1 MiB, or `GGL_BENCH_BLAME_FILE`), and Statistics
(`readAuthorStats` + `readActivityHeatmap`). A baseline lacking an export is
reported as `n/a`; a declined read is reported as `CLI fallback` rather than
timing the CLI under an engine label.

Reproduce (extract `extension/engine/native/<platform>/git-graph.node` from the
`v1.11.0` VSIX first):

```bash
GGL_BENCH_REPO=/path/to/git \
GGL_BENCH_BASELINE_ADDON=/path/to/v1.11.0/git-graph.node \
GGL_BENCH_RUNS=11 pnpm run bench:backends
```

**`git.git` (82,443 commits, `HEAD` `6de20f6092`, Git 2.56.1, 11 warm alternating runs, Linux x64) — quoted in `README.md`:**

| Operation | Git CLI | v1.11.0 (`1.0.32`) | Current (`1.0.33`) | Now vs 1.11.0 | Now vs CLI |
| --- | ---: | ---: | ---: | ---: | ---: |
| view load (repo info + first 250) | 623.6 ms | 568.8 ms | 528.6 ms | 1.1× | 1.2× |
| loadRepoInfo | 537.6 ms | 479.2 ms | 438.3 ms | 1.1× | 1.2× |
| load more (1,000 commits) | 63.9 ms | 47.0 ms | 44.1 ms | 1.1× | 1.4× |
| commit details (HEAD) | 7.25 ms | 1.41 ms | 1.23 ms | 1.1× | 5.9× |
| commit details (large, 338 files) | 34.9 ms | 29.4 ms | 25.0 ms | 1.2× | 1.4× |
| commit comparison (40 apart) | 32.9 ms | 26.2 ms | 23.5 ms | 1.1× | 1.4× |
| search all history (`"fix"`) | 520.2 ms | 522.5 ms | 465.7 ms | 1.1× | 1.1× |
| remote url | 1.84 ms | 0.05 ms | 0.06 ms | 0.9× | 30.0× |
| blame (`diff.c`, 7,860 lines) | 651.7 ms | n/a | 432.6 ms | — | 1.5× |
| statistics (authors + activity) | n/a | 460.1 ms\* | 444.7 ms | 1.0× | — |

**This repository (`git-graph-libre`, 1,902 commits, `HEAD` `789c2b760f`, Git 2.56.1, 11 warm alternating runs):**

| Operation | Git CLI | v1.11.0 (`1.0.32`) | Current (`1.0.33`) | Now vs 1.11.0 | Now vs CLI |
| --- | ---: | ---: | ---: | ---: | ---: |
| view load (repo info + first 250) | 45.3 ms | 30.2 ms | 28.7 ms | 1.1× | 1.6× |
| loadRepoInfo | 28.9 ms | 18.0 ms | 17.2 ms | 1.0× | 1.7× |
| load more (1,000 commits) | 23.5 ms | 25.2 ms | 23.3 ms | 1.1× | 1.0× |
| commit details (HEAD) | 7.41 ms | 2.69 ms | 2.59 ms | 1.0× | 2.9× |
| commit details (large, 64 files) | 11.4 ms | 5.09 ms | 5.06 ms | 1.0× | 2.2× |
| commit comparison (40 apart) | 793.4 ms | 879.4 ms | 882.0 ms | 1.0× | 0.9× |
| search all history (`"fix"`) | 68.9 ms | 18.3 ms | 16.7 ms | 1.1× | 4.1× |
| remote url | 1.78 ms | 0.05 ms | 0.05 ms | 1.0× | 36.9× |
| blame (`src/webview/main.ts`) | 131.9 ms | n/a | 76.2 ms | — | 1.7× |
| statistics (authors + activity) | n/a | 19.5 ms\* | 18.3 ms | 1.1× | — |

\* Engine `1.0.32` already exported `authorStats` (without `.mailmap`) and
`activityHeatmap`, so the harness timed them directly; the Statistics tab itself
did not ship in v1.11.0, so `README.md` marks that v1.11.0 cell `not in 1.11.0`.
v1.11.0 had no `loadBlame` export and served blame via the Git CLI.
