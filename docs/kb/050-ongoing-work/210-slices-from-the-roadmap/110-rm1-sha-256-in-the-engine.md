---
summary: >-
  RM1, medium, chosen by the maintainer on `2026-11-28` as the next roadmap
  item: the engine opens repositories whose object names are SHA-256. Today
  every read of such a repository goes to the Git CLI, and Statistics, which
  has no CLI path, fails.
---

# RM1 — SHA-256 repositories in the engine

Status: integrated `7ccb005a` (`2026-12-27`, pull request #162)

Needs: —

Branch: `feat/rm1-engine-sha256`

Pull request title: `feat(engine): read repositories with SHA-256 object names`

Read first: Engine gaps (`030-implementation-roadmap/010-phase-16-rust-engine-backend/30
0-engine-gaps-recent-features-and-architecture.md`), section 3.1

## Touch

- `engine/native/core/Cargo.toml`: the `sha256` feature of `gix`, and the same for `ggl-blame` in
  `engine/native/blame/Cargo.toml`
- `engine/native/core/src/search.rs`: `is_hash_like`, 4 to 64 characters
- `engine/native/core/src/repository.rs`: `open_error`. A format that the engine can't read is
  `unsupported`, not `not_a_repository`
- Every place in `engine/native/` and `src/` that takes 40 characters or 20 bytes for granted
- Tests in `engine/native/core/tests/` and `tests/backend/engine/`; `CHANGELOG.md`

## Known

- `src/backend/queries/commitSignatures.ts` has a pattern for 40 characters only
  (`commitHeaderRegex`). Most other patterns accept both lengths.
- Git writes the SHA-256 empty tree and the null object name with other lengths and values. Look
  for both as constants.
- The commit-graph file and the changed-path filters carry the hash version. Our own reader for
  the filters (`engine/native/blame`) must decline a version that it can't read.

## Tests

With real repositories from `git init --object-format=sha256`, engine against Git: the graph in
all three orders, commit details, a diff, Find by hash and by text, the reflog, worktrees, blame,
Prune Merged Branches and Statistics. The same once with a commit-graph file. SHA-1 stays the same.

## Measure and report

- the size of the built `.node` file, before and after
- time and memory of a full walk over a large SHA-1 history, before and after. Object names take
  more space in memory now. If it gets slower by more than 5 %, stop and report

## The engine's version

Leave `2.0.3` as it is. It isn't released yet, so it may still change.

## Report

- **Agent / date:** Muse Wonder Full 1.0 (muse), 2026-12-26 19:12
- **Branch and commits:** `feat/rm1-engine-sha256` (base `ecfbfa8e`)
  - `a68713cc G fix(engine): pass index mode to icase backing`
  - `5ba167b4 G feat(engine): read repositories with SHA-256 object names (RM1)`
  - `303559e5 G test(engine): prove SHA-256 reads against Git (RM1)`
  - `e6e4be58 G style(engine): rustfmt the SHA-256 tests (RM1)`
  - `b96dd44d G test(engine): type the SHA-256 parity cases plainly (RM1)`
  - plus the changelog and report commits on this branch
- **Pull request:** [#162](https://github.com/PlohnenSoftware/git-graph-libre/pull/162), draft, opened by the managing agent
- **Changelog and docs:**
  - `CHANGELOG.md`: an `[Unreleased]` → `Added` entry, "SHA-256 repositories in the Rust engine".
  - This slice file: `Status`, `Branch`, `Report`.
  - `README.md`: no change — it makes no object-format claim and no setting changed. Engine stays `2.0.3`, extension stays `1.14.0`.
- **Files changed:** 12 files (`git diff --stat ecfbfa8e..HEAD` before the docs commits: 11 files, `+735 / -12`; `CHANGELOG.md` and this file follow):
  - `engine/native/core/Cargo.toml` (`gix` + `ggl-blame` gain `sha256`; `engine/Cargo.lock` unchanged — `sha2` was already pinned as a transitive dependency)
  - `engine/native/core/src/search.rs` (`is_hash_like`, 4..=64), `engine/native/core/src/repository.rs` (`open_error`), `engine/native/core/src/status/summary.rs` (icase `Mode`, see Deviations)
  - `src/backend/queries/searchCommits.ts` (`{4,64}`), `src/backend/queries/commitSignatures.ts` (`commitHeaderRegex`, 40 or 64)
  - `engine/native/core/tests/sha256.rs` (new), `engine/native/core/tests/common/mod.rs` (`new_with_object_format`), `engine/native/blame/src/bloom.rs` (one test), `tests/backend/engine/sha256Parity.test.ts` (new), `tests/backend/queries/commitSignatures.gpgsig.test.ts` (one case)
- **Tests added or changed:**
  - `engine/native/core/tests/sha256.rs`: 5 tests on real `git init --object-format=sha256` fixtures against Git — graph in date/topo/author-date order, commit details, a two-commit diff, Find by full 64-char hash / 50-char prefix / text, reflog, worktrees, blame line by line, merged branches, Statistics (authors + heatmap); the same again after `git commit-graph write --reachable --changed-paths`; plus `NotARepository` for a plain directory and `Unsupported` for an unknown object format.
  - `engine/native/blame/src/bloom.rs`: a SHA-256 commit-graph's filters load and answer under `Kind::Sha256` and decline (`None`) under `Kind::Sha1` — the reader already keyed on the file's hash version; this pins it.
  - `tests/backend/engine/sha256Parity.test.ts`: 5 tests driving the reader seam on both preferences — graph in every order, details, Find (text, full hash, 50-char prefix), and Statistics — each equal to the CLI query with the engine serving.
  - `tests/backend/queries/commitSignatures.gpgsig.test.ts`: a 64-char `cat-file --batch` header case.
  - Audit behind "every place that takes 40 characters or 20 bytes for granted": every other pattern in `src/` already accepts 40 or 64; the empty tree is already format-aware (`rebasePrediction.ts`, value re-verified against Git); the engine's empty-tree and null-name uses all go through gix (`empty_tree()`, `is_null()`, `object_hash().null()`), `commit_graph.rs` parses nothing itself (gix `Graph`), and `bloom.rs` already declines a mismatched hash version.
- **Gates:**
  - `node engine/scripts/build-addon.mjs --release` + `engine/scripts/smoke-addon.mjs`: built, reports `2.0.3` (before and after).
  - `cargo fmt --manifest-path engine/Cargo.toml --all --check`: passed. `cargo clippy --manifest-path engine/Cargo.toml --workspace --all-targets -- -D warnings` (`CARGO_BUILD_JOBS=2`): passed.
  - `cargo test --manifest-path engine/Cargo.toml --workspace`: every suite passed except one environment failure — `worktree_status::a_change_that_a_clean_filter_hides_is_left_to_git` needs `tr`/`sh` on `PATH` for gix's filter driver; with `C:\Program Files\Git\usr\bin` on `PATH` the whole file passes (21/21). Unrelated to this slice (no status logic changed); SHA-1 behavior otherwise unchanged across the workspace.
  - `node node_modules/typescript/bin/tsc -p ./src --noEmit`, `-p ./src/webview`, `-p ./tests`: passed.
  - `node node_modules/@biomejs/biome/bin/biome check --config-path biome.strict.jsonc --error-on-warnings` on the four touched `.ts` files: passed.
  - `node node_modules/vitest/vitest.mjs run --project backend tests/backend/engine tests/backend/queries/commitSignatures.test.ts tests/backend/queries/commitSignatures.gpgsig.test.ts --testTimeout 60000 --maxWorkers 2`: 30 files, 566 tests, all passed.
  - `node scripts/check-l10n.js` and `node docs/kb/housekeeping.mjs --check`: run with the docs commits (no strings or sections changed).
  - Sonar: integrator. Coverage and the full TypeScript suite: integrator.
- **Acceptance:**
  - **SHA-256 repositories open in the engine and answer like Git** (graph 3 orders, details, diff, Find, reflog, worktrees, blame, Prune Merged Branches, Statistics, with and without a commit-graph file): met, by the tests above. Statistics no longer fails there.
  - **`open_error`: an unreadable format is `unsupported`, not `not_a_repository`:** met. Only gix's not-found class stays `NotARepository`; a trust refusal stays `Untrusted`; every other open failure (unknown object format probed with `extensions.objectformat=sha512`, which Git itself refuses) is `Unsupported`, so the CLI answers and the probe never reports "no repository".
  - **Size, before and after** (release `win32-x64-msvc` addon, same machine): 6,420,992 → 6,520,832 bytes (+99,840, +1.6%).
  - **Full SHA-1 walk, before and after** (`scripts/bench-engines.mjs`, baseline build vs this build interleaved on a generated packed 100,000-commit linear SHA-1 history without a commit-graph file, so search/statistics/blame walk it all): time unchanged — geometric mean 1.01× over the seven walk operations (5 rounds × 3 reps; search 0.96–1.02×, `author_stats` 1.00×, blame 0.98×), inside the 5% bound; every one of the 41 operations returned identical output. Peak RSS 138.6 → 160.3 MiB median (+21.7 MiB), all of it in `load_blame`'s history walk (90.6 → 112.2 MiB growth) — the larger `ObjectId` the slice predicted. The bound as written is on time ("slower"); the memory growth is recorded here for the maintainer rather than treated as a stop.
  - **Engine version stays `2.0.3`:** met; no version file touched.
- **Deviations from the slice:**
  - One compile fix the slice did not name (`a68713cc`, plus its rustfmt form in `5ba167b4`): the inherited pin `ff7613f` gives `gix-index`' `prepare_icase_backing` a `Mode` argument, so this branch did not compile at all before it. `Mode::Eager` reproduces the old call exactly (the previous pin built every table up front). No inherited commit was altered.
  - `engine/native/blame/Cargo.toml` needed no edit: its `sha256` feature was already defined; enabling it happens in `engine/native/core/Cargo.toml`, beside the `gix` one.
  - `a68713cc`'s subject carries no `(RM1)` suffix and no PR line (it was committed by the session harness between turns, signed, with the right co-author); left as history rather than rewritten. Every later commit follows the protocol.
- **Open questions / follow-ups:**
  - The blame walk's +22 MiB peak on a 100k-commit history (above) is the maintainer's call at integration; nothing in this slice can shrink gix's `ObjectId`.
  - `activity_heatmap` answers varied between processes on the bench fixture under both builds alike (bench harness note); pre-existing, untouched here.
  - Manual check for the maintainer: open a SHA-256 repository in VS Code and confirm the status strip reads the engine as serving (not the Git CLI fallback), and that Statistics opens there.
