---
summary: >-
  Upstream engine audits through `22fdc23` (`origin/main`, re-verified
  `2026-12-24`) and `20598b2` (`origin/dev`, unchanged since `2026-11-28`).
  All `2026-12-05` candidates were taken as engine `1.0.34`, and the
  `2026-12-16` selections (`borrow_uncached`, compact Tokio runtime,
  normalized LRU=16 `RepoManager`, GGL-designed parallel `line_counts`)
  shipped as engine `2.0.0` in 1.12.3. The fifth audit (`2026-12-24`,
  subsection `020-upstream-engine-review-2026-12-24.md`) confirmed zero new
  upstream commits, unchanged `LICENSE`, and `0/16` Mission markers, and
  audited all remaining `main` leftovers and all 21 non-Gerrit `dev` commits
  against engine `2.0.1` (`gix 1535906`), confirming `gix-commitgraph` and
  `gix-index` still use `map_copy_read_only` in upstream gitoxide `3f41593f`.
---

# Upstream engine review, first pass (`2026-10-16`)

At the maintainer's request, upstream's engine was audited for fixes worth
taking. Only `native/` was read, per the licensing verdict.

- **Where upstream is.** Tip `6357ec1` (`2026-09-30`, "bump version to
  1.0.26"). There are 23 commits after our `f93e8b2` baseline, and 8 touch
  `native/`. `gerrit.rs` is untouched since the baseline, and the root
  `LICENSE` is unchanged — `native/` is still MIT, by penghongxia. All 29
  `native/` commits of the imported range are in our history.
- **No new tainted port**, but some `ff4aafe` comments describe their
  TypeScript CLI backend ("trimmed as the CLI backend trims `%B`"). Reword
  those in terms of git when porting, as with `types.rs`. Taking any upstream
  commit means extending the `LICENSE.mit` roster date range and the boundary
  recorded in `engine/NOTICE.md` in the same change.
- **Upstream's `1.0.25` and `1.0.26` are different code from ours.** The
  version numbers collide; our line is independent of theirs.
- **Upstream did not add `use_author_date`.** Their graph rows always carry
  the committer date, so this project's `1.0.25` is its own work.

Historical candidates as of `2026-10-16`. Every row was reproduced against
our then-built addon, except where noted. None was ported at that time; the
`2026-11-08` follow-up below records current findings and supersedes this
table for implementation planning:

| # | Source | Bug in our engine | Value |
| --- | --- | --- | --- |
| 1 | ours (prompted by `5e25de8`'s message) | The handle reads config once, so remotes go stale after a remote edit. Suggested fix: reopen when `.git/config` or the global and XDG config mtimes change, which also catches terminal edits. Upstream closed handles from their own TypeScript instead. | high |
| 2 | `ff4aafe` `all_tips` | A tag naming a tree or blob stops `authors()` early (git.git and linux both carry one), truncating the author filter | high |
| 3 | `ff4aafe` shallow | At a shallow boundary, commit details and line counts fail with a genuine error (no CLI fallback), and the graph shows a missing parent | high |
| 4 | `ff4aafe` `status.rs` | The uncommitted count differs from the CLI: `add -N` 0 vs 1, `rm --cached` 1 vs 2, `status.renames=false` 1 vs 2 | high/medium |
| 5 | `ff4aafe` topo | Topological order seeded oldest-first; git seeds newest-first (`prio_queue_reverse`). A scratch build with upstream's ~6-line fix matched `git log --topo-order`, so the 16.5d6 explanation may be a misdiagnosis. Our parity table has not been run against it. | medium (could lift the `topoOrdering` decline) |
| 6 | `ff4aafe` `diff.rs` | Numstat misses a last line gaining its newline, submodule line counts, and empty-file renames | medium |
| 7 | `ff4aafe` `text.rs` | Non-UTF-8 commits ignore the `encoding` header; a subject after leading blank lines is lost | medium/low |
| 8 | `ff4aafe` | `refs/replace/*` is honored backwards by gix 0.88 — decline when any exist | medium/low |
| 9 | ours | The engine drops remote branches containing `/changes/` (a Gerrit leftover) and classifies `<remote>/…/tags/…` as tags; the CLI shows both as remote branches. Remove both special cases rather than port upstream's narrowing. Corrected `2026-11-08`: only the `/changes/` half holds. Since W26J (`2026-11-06`) the CLI also shows `<remote>/…/tags/<t>` as a `<remote>/<t>` tag, by the maintainer's decision, so that classification stays on both backends. | medium |

Not worth taking: the JSON `dispatch` layer and the `fileBytes` hex-viewer
exports (an unstrippable export and a `base64` dependency for a surface
nothing uses); single-file diff headers (`load_commit_file_diff` is unwired);
and `tag_details` and mailmap in `author_stats`, until the Statistics tab
exists.

## Follow-up review (`2026-11-08`)

Reviewed GGL `main` at `9a3281e`, engine source and installed local addon
`1.0.31`, against freshly fetched source `origin/main` at
`c9be390a2dbd0f174c74d8f9b078ae9b1ac79ccf` (`2026-10-31`). The source checkout
itself remains at `6357ec1`; it is 22 commits behind that remote ref. Three
of those commits touch `native/`: `8accdd1`, `f007528`, and `634ca6c`.
No upstream code was incorporated by this review.

The source root LICENSE has no changes since `6357ec1`. The existing
licensing verdict still defines the review boundary: inspect native patches,
exclude Gerrit source/tests and the restricted host/webview implementation.
A filename-only grep of the fetched tree for all nine Mission markers
returned no matches. Both newer large commits also touch Gerrit and restricted
layers, so importing either whole commit is inappropriate. Adapt selected
native hunks and their tests, with provenance/notices updated when adopted.

Recommended candidates, in implementation priority order:

| Source | Candidate | Current evidence and qualification |
| --- | --- | --- |
| `f007528` | Propagate ref-read failures in `graph.rs` | Both `repo_info` and `load_commits` still use `read_refs(...).unwrap_or_default()`. A temporary corrupt `packed-refs` fixture made the addon return empty branches, null HEAD and `error: null`; Git returned a fatal error. Small, high-value correction. Preserve our error-routing contract: genuine Git errors need not automatically fall back. Per-entry errors discarded inside `refs.rs` are a separate concern. |
| `634ca6c` | Bound blob/index/working-file reads before allocation | Our `blob.rs` loads full blobs without a size cap. The diff tab's disk read also reads the whole file before applying `maxFileSize`. Upstream checks object headers / file metadata against 100 MiB. Adapt to our limit policy (the diff tab CLI read caps at 64 MiB), rather than copying that constant. A metadata check alone does not bound a file that grows during the read. Source inspection only; no huge-file stress run. |
| `634ca6c` | Correct author-date page selection | Confirmed with 301 commits: a side tip with newest author date but old committer date comes first in Git; our addon instead starts at `c300`, having cut its window by committer date. Upstream walks all reachable commits to count children before choosing the author-date page. Benchmark CPU/memory and retain first-parent/shallow/worktree coverage before adoption; the upstream change only addresses unfiltered walks. This concerns ordering, separately from the date column already implemented here. |
| `ff4aafe` | Encoding-aware commit metadata and subject handling | Still absent: no `text.rs`, `read_commit` uses raw identity strings and `message.summary()`. An ISO-8859-1 fixture yielded `café` from Git and `caf�` from our addon. Adapt across graph, details, bodies, search and authors. Check Git output-encoding settings and unsupported labels; upstream's encoding_rs fallback is not universal Git encoding parity. |
| `f007528` | Gitlink content for revision/index reads | Confirmed: our revision reader reports the gitlink missing; the index reader expects a blob and errors on a commit object. Upstream returns `Subproject commit <hash>\n`. Useful for diff display, but explicitly align the CLI/display contract: this synthetic text is diff semantics, not necessarily raw `git show <rev>:<path>` output. |
| `ff4aafe` | Reverse initial ready-set seeding for topo order | Still missing in our `log::order`; the TS adapter still declines topo. Worth a focused parity experiment to remove that fallback, not enough evidence by itself to lift it. The previous pass tested a scratch build; this pass inspected the patch/current source, without rebuilding it. |
| `f007528` | First-parent path filtering | Confirmed fixture: Git lists `merge`, `base`; addon lists only `base`. Our `touches_paths` still compares every parent. Lower product priority because `buildLoadCommitsOptions` pins `filterPaths: []`. |
| `634ca6c` | Allocation reductions | Precompute author-match patterns once per walk; build the ref-annotation lookup once; avoid formatting remote prefixes per ref. Applicable but lower priority; no performance claim measured here. |

Do not take blindly:

- `8accdd1`'s symbolic remote HEAD correction: our `refs.rs` already resolves
  symbolic refs. Its title mentions SHA-256, but the native patch adds no
  SHA-256 support; that title is not an engine feature to import.
- Working-tree UTF-8/path hardening in `8accdd1`/`634ca6c`: our Rust library
  facade `Engine::file` still has the older behavior, but the live GGL Diff
  route already validates paths and decodes UTF-8 strictly in
  `src/extension/diffTab/engineSource.ts`. File size remains a live gap.
  Upstream's lexical path check is not symlink containment.
- `634ca6c`'s stash-base tips under branch filters: our CLI deliberately
  inserts stash rows only when their base is already on the selected page.
  Taking this engine change alone would break parity / branch-filter behavior.
- `f007528`'s regex history-search fix: our literal `search_commits` replaced
  that upstream `search_history` implementation.
- JSON dispatch and raw-byte exports: remain unused here. Old numstat,
  shallow-boundary, non-commit-tag and status candidates have been addressed
  here; the replace-ref workaround was superseded by our newer gix.
- Remote names containing `/changes/` remain a separate local cleanup
  candidate from the previous review. Our engine still hides them, the CLI
  does not, and upstream's Gerrit-oriented policy is not the desired
  replacement. The `/tags/` classification is not a candidate: W26J
  (`2026-11-06`) made both backends show those refs as `<remote>/<tag>`
  tags (corrected `2026-11-08`, when R06 found it).

Verification: refreshed both repositories' remote refs, inspected native-only
changes and current GGL call sites, and ran isolated Git fixtures through the
existing Linux x64 addon using `/tmp/ggl-upstream-review.cjs`. The final run's
fixtures are `/tmp/ggl-engine-review-mzQn8z` (temporary evidence, not durable
artifacts). Reproduced author-date selection, corrupt refs, revision/index
gitlinks, ISO-8859-1 metadata and first-parent path filtering. The addon reports
1.0.31 and agrees with the inspected source behavior; it was not rebuilt in
this review. No implementation changes, full gate, commit or push. Next slice:
ref-error propagation with regression tests, then bounded reads.

Documentation checks: `node docs/kb/housekeeping.mjs --check` and
`git diff --check` passed. `pnpm run kb:check` and `pnpm run kb:graph`
could not start because pnpm could not open its store operation lock on
the read-only filesystem. The equivalent direct KB check passed; graph
artifacts were not refreshed. The review note remains uncommitted.

## Follow-up review (`2026-11-28`)

Reviewed GGL `main` at `0491a352` (engine `1.0.33`, `gix 0.91.0` at
`55b8042`; the `2026-11-08` candidates above were already integrated as
slices R01–R09 in [220-engine-upstream-integration.md](../../../070-history/220-engine-upstream-integration.md),
followed by Statistics mailmap parity in F3-05) against freshly fetched
upstream refs in `/home/zam/Desktop/prog/_GGL/vscode-git-graph-rs`:

- **`origin/main` at `c217533880b05f2cc1a04422e42b32fa784d08d4`**
  (`2026-11-26`, tag `v1.0.29`): 12 commits after `c9be390`, 5 touching
  `native/`: `b66a718`, `a05e9b4`, `364db90`, `3cab4b4`, and `c217533`.
- **`origin/dev` at `20598b239f001593349c22d5e5915bad95f4c292`**
  (`2026-11-24`): active refactor/hardening branch, 21 non-Gerrit `native/`
  commits ahead of `origin/main` (`d3e3d69` through `52a3a37`).

No upstream code was incorporated by this review.

**Licensing and Mission check:** the upstream root `LICENSE` is unchanged on
both `origin/main` and `origin/dev`; `native/` remains MIT (Copyright 2026
penghongxia) with the standing Gerrit carve-out. A filename-only grep of both
fetched trees for all nine Mission markers returned zero matches. Only
non-Gerrit paths under `native/` were inspected (`-- native/ ':!native/core/src/gerrit*' ':!native/core/src/read/gerrit*' ':!native/core/tests/gerrit*'`).
Both `b66a718` and `c217533` also touch Gerrit and restricted host/webview
layers, so neither commit may be merged as a whole. Adapt only clean
non-Gerrit `native/` hunks and update `LICENSE.mit`, `NOTICE.md`, and
`engine/NOTICE.md` in the same change.

### Recommended candidates from `origin/main` (small, targeted slices)

In implementation priority order, verified against GGL engine `1.0.33`
source and reproduced against `engine/native/linux-x64/git-graph.node`:

| Source | Candidate | Current GGL `1.0.33` evidence and adoption notes |
| --- | --- | --- |
| `b66a718` | Read committed symlinks (`120000`) in `blob::blob_at` | **Reproduced (live bug):** `engine/native/core/src/blob.rs` checks `entry.mode().is_blob()`, which is false for symlinks (`EntryKind::Link`). On a plumbing `120000` entry, `git show <hash>:link.txt` and `loadIndexFile` return `"a.txt\n"`, while `loadCommitFile` fails with `NotFound`. This forces CLI fallback in `DiffDocProvider` and `engineSource.ts`, and causes `diff_file_at_revisions` (`engine/native/node/src/diff_wire.rs`, which treats `NotFound` as empty text) to diff symlinks as empty files. Change to `entry.mode().is_blob_or_symlink()` and add a plumbing `120000` test (cross-platform, no symlink privileges needed). |
| `b66a718`, `c217533` (+ `Shallow` in `stats.rs`) | Statistics fixes: empty/unborn repos, shallow-boundary merges, and timestamp overflow | **Reproduced (live bug in Statistics tab F3-01–F3-05):** (1) On an empty/unborn repo, `authorStats` and `activityHeatmap` return `NotFound: The repository has no commits`, which `src/backend/engine/stats.ts` turns into `{ state: "unavailable", reason: "failed" }` instead of empty arrays for the `stats.empty` UI state (`git shortlog -sne --all --no-merges` prints empty). (2) On a `--depth=1` shallow clone whose tip is a merge commit, `git shortlog -sne --all --no-merges` counts `1`, whereas GGL `stats.rs` returns `[]` because it checks `commit.parent_ids().count() > 1` instead of `Shallow::of(&git).parents(&commit).len() > 1` (upstream's `stats.rs` already uses `Shallow`). (3) Use `time.seconds.saturating_add(i64::from(time.offset))` in `activity_heatmap` so corrupt timestamps near `i64::MIN`/`i64::MAX` cannot overflow/panic. **GGL caveat:** keep `log::all_tips` returning `NotFound` (`src/backend/engine/repoInfo.ts` relies on `authors` failing on unborn branches), and handle `ErrorKind::NotFound` in `stats.rs` while still preserving `stash_tip` and `other_worktree_heads`. |
| `b66a718`, `364db90` | Status rename config (`copies`, boolean spellings, `track_empty`) and `RD` deleted-rename path | **Reproduced (live bug in `Uncommitted Changes (N)` row):** (1) With `status.renames=copies` and `diff.renames=false`, `git status --porcelain` reports `1` line while `countUncommittedChanges` returns `2` (`config.boolean("status.renames")` misses `"copies"` and falls through to `diff.renames=false`). Take `364db90`'s `config.boolean(key).or_else(|| config.string(key).map(|_| true))` rather than `b66a718`'s `== b"false"` check so `no`/`off`/`0`/`FALSE` also work; verify against Git how invalid values behave. (2) A staged empty-file rename (`git mv empty.txt empty_moved.txt`) counts `2` in `countUncommittedChanges` vs `1` in Git because `status.rs` uses `TrackRenames::AsConfigured` / `Rewrites::default()` (`track_empty: false`) instead of `TrackRenames::Given(diff::rewrites())` (`track_empty: true`). (3) **Library surface (unwired in TS):** for a staged rename deleted in the worktree (`RD`), `loadUncommittedDetails` reports `oldFilePath: "a.txt", newFilePath: "b.txt", type: "D"` instead of `"a.txt"` on both sides (`git diff HEAD --name-status` prints `D a.txt`). Apply to `status::uncommitted_changes` and `diff::diff_against_worktree`. |
| `b66a718` | Clear per-file resource cache in `diff::line_counts` | **Source inspection (live in Commit Details / Commit Comparison):** `engine/native/core/src/diff.rs` reuses one `gix::diff::blob::Platform` across every requested path in `line_counts` without clearing it between files. Calling `cache.clear_resource_cache_keep_allocation()` at the end of each counted file matches gix's own diff-statistics loop, prevents stale slot state across `count_against_gitlink` calls, and avoids retaining populated resource entries across large multi-file commits. Evaluate `clear_resource_cache()` as well if shrinking backing capacity after a single huge blob matters. |
| `3cab4b4` (also `fac1cb9`) | Poison-safe mutexes in `RepoManager` | **Source inspection (live resilience):** all five `self.repos.lock().unwrap()` calls in `engine/native/core/src/repository.rs` (`get`, `cached`, `close`, `close_all`, `open_count`) permanently poison the process-wide handle cache if any request panics while holding the lock. Replace with a small helper using `unwrap_or_else(|e| e.into_inner())`. |
| `b66a718` | Empty `HOME` fallback and Windows UNC prefix handling in `config.rs` | **Reproduced (live on Windows in `configList`):** setting `HOME=""` with `USERPROFILE` populated returns `{}` from `configList(repo, false)` instead of reading `%USERPROFILE%\.gitconfig`. Filter `!value.is_empty()` on both `HOME` and `USERPROFILE` in `engine/native/core/src/config.rs`, and apply the matching fix to the TypeScript mirror `src/backend/utils/gitConfigPaths.ts` (`process.env.HOME ?? process.env.USERPROFILE` stops on `""`). Also strip `\\?\UNC\` to `\\` before stripping `\\?\` in `config::submodule_root` (unwired in TS). |
| `b66a718` | Low-priority / unwired consistency fixes (`graph.rs`, `details.rs`, `log.rs`) | (1) **`show_stashes` + `--glob=` in `graph.rs`:** TS (`src/backend/engine/commits.ts`) already declines `--glob=` and strips stash rows when `showStashes` is false, but `graph::load_commits` still reads `refs/stash` and pushes `stash.base_hash` into walk tips even when `showStashes` is false (GGL's CLI skips stashes altogether there). Adding `show_stashes` (serde default `true`) avoids wasted work and stops unreachable stash bases from leaking; refusing `--glob=` in `graph::resolve_tips` matches `count_commits_before`. (2) **Lightweight tag encoding in `details::tag_details` (unwired in TS):** reproduced — a lightweight tag on an ISO-8859-1 commit returns `caf<U+FFFD>` (lossy UTF-8 replacement) because `tag_details` still uses `message_raw()?.to_string()` instead of `ensure_utf8_output` + `CommitText::of(&commit)`. (3) **`filter_paths` normalization in `log.rs` (unwired in TS):** reproduced — `./sub/a.txt` and `sub\a.txt` return `0` commits vs `1` for `sub/a.txt`, and `authors: Some(vec![])` matches nothing. Currently `loadCommits` pins `filterPaths: []` and F3-07 File History uses the CLI query `src/backend/queries/fileHistory.ts`; normalize separators and leading `./` if File History moves onto the engine. |

### Longer-term / architectural candidates from `origin/dev` (not yet on upstream `main`)

These require explicit architectural review and benchmarking rather than direct
porting:

| Source | Candidate | Assessment for GGL |
| --- | --- | --- |
| `974255c`, `52a3a37` | Topological `--date-order` collection (`walk_date_order_window`) | **Reproduced divergence:** when a non-`HEAD` branch tip (`side-pinned`, date `1600000000`) is a child of `HEAD` (`c270`, date `1700001270` over 270 commits), `git log --all --date-order` puts `side-pinned` first, while GGL's windowed `CommitOrdering::Date` drops `side-pinned` from the page; because `HEAD` is still present, the TS `HEAD`-missing CLI fallback (`src/backend/engine/index.ts`) does not trigger. **Trade-off:** `974255c` counts every reachable commit's children even for plain `date` order, which regresses cold open on a 150k-commit history from ~1 ms to ~614 ms / 81 MB (per R03's measurement). Do **not** remove the `Date` window without commit-graph generation-number bounding or incremental caching + large-repo benchmarks. Keep the skewed-clock side-branch fixture for GGL's `date`-order parity backlog (alongside the pre-existing filtered `date`-order note in `220-engine-upstream-integration.md`). |
| `fac1cb9` | Canonical `git_dir` handle keying and 10-minute idle eviction in `RepoManager` | Shares one handle and 32 MiB object cache across symlinks, Windows 8.3 paths, and subdirectories (bounded path-to-key memo, cap 1024) and evicts unused repos after 10 minutes while keeping in-flight `Arc<Repo>` alive. If adopted, preserve GGL's `ConfigStamp` freshness check and `Repo::is_gone()` vanished-linked-worktree eviction (ensure a cached memo entry never bypasses `is_gone()`). |
| `78794a9`, `35043b4`, `fa87d70`, `52a3a37` | Cooperative cancellation (`Cancel` token, single-mutex `RegistryState`, bounded 64-entry pre-cancelled FIFO) | `ErrorKind::Cancelled` already exists in GGL, and TS currently discards stale graph/stats replies by `requestId` without unwinding in-flight Rust walks. Useful if full-history `topo`/`author-date` walks, `search_commits`, or `stats` cause wasted CPU on rapid refreshes; defer until a measured need justifies the N-API ABI addition (`requestId` + `cancel`). Note `52a3a37`'s single-mutex `RegistryState` fixes a TOCTOU race in the original `78794a9` design. |
| `27fc59d`, `fac1cb9` | Incremental traversal cache (64 MiB byte-budgeted LRU) | High complexity (invalidation around shallow boundaries, linked worktrees, replacement refs, and stashes); only worth evaluating if `Date` ordering drops its window or large-repo refresh latency becomes a bottleneck. |
| `c7c46cc` | Fat LTO (`lto = true` vs `lto = "thin"`) | Upstream measured ~5.1% smaller `.node` output on Windows. Worth a quick size-vs-compile-time check across our 6 release targets in `engine/Cargo.toml` before adopting. |

### Do not take or already covered in GGL `1.0.33`

- **`reject_replace_refs()` / `uses_replace_refs()` (`b66a718`, `c217533`):**
  upstream `origin/main` is still on `gix 0.87`/`0.88`, where `core.useReplaceRefs`
  is inverted. GGL already runs `gix 0.91.0` (`55b8042`), which supports
  replacement objects natively (`engine/native/core/tests/git_parity.rs` pins
  both `core.useReplaceRefs=true` and `false`).
- **`config_list` linked worktree `common_dir()` (`b66a718`):** already in
  GGL `engine/native/core/src/config.rs` (since W07).
- **Encoding-aware author filter (`b66a718`):** already in GGL
  `engine/native/core/src/log/authors.rs` via `CommitText` (R04/R08), with a
  stricter Git-verified allowlist that declines to the CLI instead of silently
  guessing.
- **`walk_author_date_window` duplicate-tip deduplication and `shown` set
  removal (`b66a718`, `a05e9b4`, `c217533`):** GGL's `log/ranked.rs`
  deduplicates tips on `Discovery::see` (`index_of`) and seeds from unique
  `visited` indices, so duplicate tips cannot double-count parents or stall
  the walk.
- **`working_tree_path` `RootDir`/`Prefix` guard (`c217533`):** GGL
  `engine/native/core/src/file_read.rs` already uses an allowlist
  (`Component::Normal | Component::CurDir`) and bounds the read stream itself
  (`take(limit + 1)`).
- **`index_file_bytes` staged submodule (`b66a718`, `52a3a37`),
  `commit_file_diff` rename+recreate (`b66a718`), and `dispatch.rs` `"close"`
  (`b66a718`):** GGL excludes raw-byte hex-viewer exports, `commit_file_diff`
  (replaced by Phase 17 `git-graph-diff`), and `dispatch.rs`. GGL's
  `blob::index_file` already handles staged submodules (`is_submodule()`), and
  `close_repository` already drops handles without opening the repo.
- **`origin/dev` N-API 3 single-request `protocol.rs` + `ts-rs` (`3251806`)
  and 2-slot `unsafe` worker gate (`585301e`, `52a3a37`):** upstream built
  those for N-API 3 (VS Code 1.38–1.39 compatibility) and because N-API 3
  `AsyncTask` runs on libuv's 4-thread pool. GGL targets VS Code `1.98+`,
  already runs all async engine calls on `napi::tokio::task::spawn_blocking`
  (`engine/native/node/src/lib.rs`, never blocking libuv), and relies on
  per-export optionality for GGL-only surfaces (`diffTexts`, `listWorktrees`,
  `loadReflog`, `searchCommits`, `authorStats`, `activityHeatmap`).
- **`origin/dev` `gix 0.87 -> 0.90` (`d3e3d69`):** GGL is already ahead on
  `gix 0.91.0`.
- **`gerrit.rs`, `read/gerrit/**`, `tests/gerrit*`, `src/`, `web/`:**
  excluded by the standing licensing verdict; never inspect or copy.

Verification: fetched `origin` in `/home/zam/Desktop/prog/_GGL/vscode-git-graph-rs`,
verified unchanged `LICENSE` and zero matches across all nine Mission markers
on both `origin/main` and `origin/dev`, inspected all non-Gerrit `native/`
diffs since `c9be390` against GGL `1.0.33` source, and reproduced the symlink,
empty-repo stats, shallow-merge stats, `status.renames=copies`, empty-file
staged rename, `RD`, skewed-clock side-branch `date`-order, empty-`HOME`,
lightweight-tag encoding, and `filter_paths` cases directly against
`engine/native/linux-x64/git-graph.node` (`1.0.33`) using temporary `/tmp`
Git fixtures (removed after the run). No Rust or TypeScript code was modified
in this review.

For GGL's own engine gaps across recent features (Reflog, Worktrees, File
History/Timeline, Blame, Interactive Rebase, Statistics) and architectural
surfaces (SHA-256/reftable, routing/telemetry, unwired exports, handle
lifecycle, cancellation), see
[300-engine-gaps-recent-features-and-architecture.md](300-engine-gaps-recent-features-and-architecture.md).

## Follow-up review (`2026-12-05`)

Reviewed GGL `main` at `8dd1ab14` (release 1.12.1, engine `1.0.33`, gitoxide
`3bf152f`) against freshly fetched upstream refs in
`/home/zam/Desktop/prog/_GGL/vscode-git-graph-rs`:

- **`origin/main` at `4950e5b`** (`2026-12-04`, tag `v1.0.31`): 18 commits
  after `c217533`, only 3 touching `native/`: `cbd7c04`, `1a3d623`, and
  `5c3cada` (6 files, 109 insertions, 31 deletions, of which most is tests).
- **`origin/dev` at `20598b2`**: unchanged since the `2026-11-28` review, so
  its longer-term table above still stands as written.

No upstream code was incorporated by this review.

**Licensing and Mission check:** the upstream root `LICENSE` is unchanged
since `c217533`; `native/` remains MIT with the standing Gerrit carve-out,
and none of the three new commits touches a Gerrit path. A filename-only
grep of both fetched trees for all nine Mission markers returned zero
matches. Upstream's workspace version is now `1.0.31` (theirs, not ours) and
it is still on `gix 0.87.1`, so GGL remains ahead. One new author appears:
`cbd7c04` is by Kai Richardson, so taking any of its code also extends the
`LICENSE.mit` roster and the `engine/NOTICE.md` boundary in the same change,
as every upstream take does.

### The three new `native/` commits

| Source | Change | Verdict for GGL |
| --- | --- | --- |
| `1a3d623` | Stash bases tip the walk only in Show All, not under a branch filter (their issue #18: a stash on `dev` resurrected `dev` while only `qa` was selected) | **Code not needed; take the test.** GGL already has exactly these semantics on both backends, verified live (below): engine `graph::resolve_tips` pushes stash bases only in the `None` (Show All) arm (`engine/native/core/src/graph.rs`), and the CLI splices a stash row only above a base already on the page (`insertStashNodes` in `src/backend/queries/loadCommits.ts`). This is the behavior the `2026-11-08` review already recorded as GGL's deliberate parity rule when declining `634ca6c`'s opposite change; upstream has now converged on it. What GGL lacks is a regression test: its engine tests cover the Show All stash row (`hangs_a_stash_row_off_the_commit_it_was_taken_from`) but no branch-filtered stash case. Adapt upstream's `a_stash_does_not_resurrect_a_hidden_branch_under_a_branch_filter` (qa filter excludes dev tip, stash hash and every stash row; dev filter still splices its stash row) into `engine/native/core/tests/graph_and_diff.rs`. Small, cheap, and it pins a parity rule both backends rely on. |
| `cbd7c04` | New `git-graph-rs.repository.hideBranches` setting (their #17): name/glob patterns hide local and remote branches from the graph, labels and dropdown; the checked-out branch is exempt. Engine side: `hide_branches` on `RefReadOptions`/`LogOptions`, matched in `read_refs` with `gix::glob::wildmatch`, remotes matched as `*/<pattern>`; CLI side uses `git log --exclude=` | **A product feature, not an engine fix — maintainer decision, do not port the hunk on its own.** GGL has no `hideBranches` setting. Its nearest surfaces are the per-view branch filter dropdown and `customBranchGlobPatterns` (inclusion presets spelled `--glob=`, permanently declined by the engine and served by the CLI; see Non-goals). Adopting this means a full slice: a `repository.hideBranches` setting, CLI `--exclude=` parity, webview dropdown/label filtering, localization, and only then the small engine hunk. Two upstream limits to design around if it is adopted: their standalone `api.rs` surface passes `hide_branches: Vec::new()` (only their `dispatch.rs`, which GGL does not carry, threads it), and under an explicit branch selection the patterns filter labels but not walk tips, since `resolve_tips` walks the named branches directly. Hiding also only removes tips and labels: commits still reachable from a shown branch remain, unlabeled, which matches `git log --exclude` semantics. |
| `5c3cada` | rustfmt 1.11 argument-list collapse in `graph_and_diff.rs` | **Nothing to take.** Formatting only, in a test GGL does not have (it formats the test `1a3d623` rewrote). GGL pins its toolchain in `rust-toolchain.toml`, so upstream's floating-stable CI surprise does not apply here. |

The other 15 commits in the range (submodule dialog, webview and host work,
version bumps, host test fixes) touch no `native/` path; by the licensing
verdict their `src/` and `web/` diffs were not read.

### The `2026-11-28` candidates are still open and still outrank this delta

GGL's engine is still `1.0.33`; since `2026-11-28` it gained only the
`ggl-*` rename, the `ggl-blame` performance work and the gitoxide bump to
`3bf152f`. None of the `2026-11-28` recommended candidates has landed, and
source checks on `8dd1ab14` confirm each is still present: `blob.rs` still
requires `entry.mode().is_blob()` (symlinks unreadable, re-reproduced
below), `stats.rs` still counts merges with `commit.parent_ids().count()`
and returns `NotFound` on an unborn repository, `status.rs` still reads
`status.renames` with `config.boolean(...)` alone and tracks renames
`AsConfigured`, `diff.rs` still never clears the per-file resource cache in
`line_counts`, all five `RepoManager` locks in `repository.rs` still
`lock().unwrap()`, and `config.rs` still stops at an empty `HOME`. The
implementation order from `2026-11-28` (symlinks, statistics, status
renames, diff cache, poison-safe locks, empty `HOME`) remains the queue;
the only addition this pass makes is the stash/branch-filter regression
test, which can ride along with any of them.

Verification: fetched `origin` in
`/home/zam/Desktop/prog/_GGL/vscode-git-graph-rs`, confirmed the unchanged
`LICENSE` and zero matches across all nine Mission markers on `origin/main`
and `origin/dev`, read all three non-Gerrit `native/` diffs against GGL
`1.0.33` source, and ran `/tmp/ggl-ggrs-review.cjs` against the installed
`engine/native/linux-x64/git-graph-libre.node` (`1.0.33`). Its fixture
mirrors upstream's issue #18 (branches `qa` and `dev`, a stash taken on
`dev`): filtered to `qa` the engine returned only the `qa` tip and the root
(no `dev` tip, no stash hash, no stash row), filtered to `dev` it spliced
the stash row above the `dev` tip, and Show All returned both branches with
the stash row — upstream's newly fixed semantics, already GGL's behavior.
The same probe re-reproduced the `2026-11-28` symlink bug on a plumbing
`120000` entry: `git show HEAD:link.txt` and `loadIndexFile` return
`"a.txt"`, while `loadCommitFile` fails with `NotFound`. No Rust or
TypeScript code was modified in this review; this note is uncommitted.

**Taken immediately after this review (`2026-12-05`, maintainer's
request):** both regression tests from `1a3d623` —
`a_stash_does_not_resurrect_a_hidden_branch_under_a_branch_filter` and
`a_stash_off_the_filtered_history_stays_out_of_a_filtered_graph` — adapted
by hand into `engine/native/core/tests/graph_and_diff.rs`, grouped after
`hangs_a_stash_row_off_the_commit_it_was_taken_from`, with their comments
reworded in this project's terms (the upstream issue number named as
upstream's, the comparison backend named as the CLI backend) and a source
comment naming `1a3d623`. Provenance was recorded in the same change, as
the earlier takes did: a third-review paragraph in `engine/NOTICE.md`, the
commit added to the adapted-from list in `NOTICE.md`, and the `neophack`
roster range in `LICENSE.mit` extended to `2026-12-04`. No engine code
changed. Checks run: the two new tests pass focused (`cargo test -p
ggl-core --test graph_and_diff a_stash_`, 5 of 5), and the full Rust arm
passes (`pnpm run engine:fmt`, `engine:check`, `engine:test` — every suite
green, `graph_and_diff` 33 of 33 — and `engine:lint`). Everything else in
this review — `hideBranches` and the `2026-11-28` candidate queue — was
left undecided at the maintainer's request. (Committed by the maintainer
as `d545a711`.)

**The rest, implemented the same day (`2026-12-05`, maintainer's request)
as engine `1.0.34`.** Every recommended candidate from the `2026-11-28`
tables above and the `hideBranches` feature, each adapted by hand with its
own failing-first test where the behavior is observable, and recorded in
`engine/NOTICE.md`, `NOTICE.md` and the `LICENSE.mit` roster (Kai
Richardson added for `cbd7c04`; `neo gg` for `364db90`; the `penghongxia`
range extended for `3cab4b4`):

- Committed symlinks read as their target text (`blob::blob_at` on
  `is_blob_or_symlink()`); plumbing-`120000` test in `config_and_blob.rs`.
- Statistics: `log::every_tip_or_empty` (the `all_tips` refusal kept for
  its other callers) makes both reads answer empty on a commitless
  repository; merges are judged by `Shallow::parents`; the heatmap's
  local-time sum saturates. Fixtures: unborn repository, `--depth 1`
  shallow clone with a merge tip against `git shortlog`, and a crafted
  commit whose author seconds sit at the i64 edge (overflow-panicked the
  old code in debug builds).
- Status renames: every boolean spelling git accepts plus `copy`/`copies`
  in any letter case enable pairing (verified against git 2.56.1, which
  fatals on any other non-boolean value — the engine declines those as
  `Unsupported` instead of guessing); the pairing is spelled once in
  `diff::rewrites()` (`track_empty: true`, replacing two literals and
  `Rewrites::default()`); the `RD` record keeps the source path on both
  sides. `diff_against_worktree` needed no change: it layers on
  `uncommitted_changes`.
- `diff::line_counts` drains its resource cache per counted file
  (`clear_resource_cache_keep_allocation()`).
- `RepoManager` locks recover from a panicked holder through one
  `lock_repos()` helper, pinned by a unit test that poisons the map.
- An empty `HOME` falls through to `USERPROFILE` in `config.rs` and in the
  TypeScript mirror `gitConfigPaths.ts`; a canonical UNC path keeps its
  `\\server\share` spelling (`strip_verbatim_prefix`, unit-tested, since
  this platform cannot produce one).
- A lightweight tag on an encoded commit decodes through `CommitText`.
  Note the oracle: `git log` re-encodes, while `for-each-ref %(contents)`
  prints the raw bytes (verified byte for byte), so the CLI tag-details
  view still shows the lossy form for such a commit today. The engine
  export is unwired in TypeScript; wiring it would want the CLI side
  aligned in the same slice.
- Path filters normalize `./` and Windows separators once in `log::walk`,
  and an empty author list filters nothing.
- `LogOptions.show_stashes` (serde default `true`, threaded from the
  route's opt-in): git's own default keeps stash rows, and a hidden-stash
  load now reads no stashes at all, so neither rows nor bases leak. A
  branch filter spelled `--glob=` declines in `graph::resolve_tips`.
- `repository.hideBranches` (new setting, names/globs, all five locales):
  hidden branches lose their labels and walk tips on show-all loads and
  their entry in the Branches dropdown, on both backends, with the
  checked-out branch always kept. Engine: `hide_branches` on
  `RefReadOptions`/`LogOptions`, matched with `gix::glob::wildmatch`,
  remotes through `*/<pattern>` built once per scan. CLI: `--exclude=`
  (and the star-slash remote form) on the show-all walk, label filtering
  in `toGitRef` (the ref format gained `%(HEAD)` so the checked-out
  exemption is exact), list filtering in `loadBranches`, and one shared
  matcher in `src/backend/utils/hiddenBranches.ts` whose semantics were
  checked against real `git log --exclude` (including that a pattern
  naming the remote itself does not hide that remote's branch).
  Cross-backend parity cases (`hiddenBranches=feature`, and the
  checked-out `main` named by a pattern) agree byte for byte.

Not taken, unchanged from the review: the replacement-object refusals
(GGL's pinned gix applies replacements natively), everything outside
`native/`, and the longer-term `origin/dev` table (full-history
date-order collection, canonical handle keying with idle eviction,
cooperative cancellation, the traversal cache, fat LTO), which still
wants its own design and measurements. The engine version moved to
`1.0.34` (`engine/Cargo.toml`, `engine/package.json`,
`EXPECTED_ENGINE_VERSION`) because the TypeScript side now relies on the
new options; the local addon was rebuilt (`engine:build`, smoke `OK` at
`1.0.34`) so the parity suites run the new binary. Checks run: the full
Rust arm (`engine:fmt`, `engine:check`, `engine:lint`, `engine:test` —
every workspace suite green), `pnpm run typecheck`, strict Biome on the
touched TypeScript files, `pnpm run test` (2,072 backend + 1,554 webview
tests, all passing, after the two handler-test config fakes gained the
`hideBranches` accessor), `pnpm run package`, `pnpm run l10n:check`
(100% in all five locales), and `kb:index`/`kb:check`. Not run: coverage
and SonarQube, which belong to the maintainer's pre-commit gate. The
change is uncommitted for the maintainer, who commits it under the usual
source-naming convention with `Co-authored-by` trailers for the upstream
authors.

## Follow-up review (`2026-12-16`)

Reviewed GGL `main` at `a167a8e1` (engine `1.0.34`, `gix 0.91.0` at
`99660380` from `GitoxideLabs/gitoxide` `main`) against a fresh bare fetch of
`neophack/vscode-git-graph-rs`:

- **`origin/main` at `22fdc23`** (`2026-12-15`, tags `v1.0.32` at `ed0787e`
  and `v1.0.33` at `cc1d713`): 11 commits after `4950e5b`, 4 touching
  `native/`: `2912c59`, `d3ec237`, `53d8bef`, and `2dd15d2` (all authored by
  `neophack <pep3309531@163.com>`).
- **`origin/dev` at `20598b2`** (`2026-11-24`): unchanged since the
  `2026-11-28` review, so its longer-term table above still stands.

No Rust or TypeScript code was modified by this review.

**Licensing and Mission check:** the upstream root `LICENSE` is unchanged on
both `origin/main` and `origin/dev`; `native/` remains MIT (`Copyright (c)
2026 penghongxia`) with the standing Gerrit carve-out, and none of the 4 new
commits touches a Gerrit path (`native/core/src/gerrit*`,
`native/core/src/read/gerrit*`, `native/core/tests/gerrit*`). A filename-only
grep (`git grep -l`) of both fetched trees for all nine Mission markers
returned `0` matches. All four commits also touch restricted `src/` or `web/`
paths (verified by top-level directory names only; those diffs were not read),
so none may be merged whole; adapt only clean `native/` hunks by hand and
extend `engine/NOTICE.md`, `NOTICE.md`, and `LICENSE.mit` (`neophack` date
range to `2026-12-10`) when adopted. Upstream's workspace version moved to
`1.0.33` (independent of GGL's `1.0.34`) and `53d8bef` upgraded upstream from
`gix 0.87` to `gix 0.91`.

### Audit of the four new `native/` commits

| Source | Change | Verdict and GGL `1.0.34` evidence |
| --- | --- | --- |
| `2912c59` | Idle-memory & handle-footprint hardening: `Repo::borrow_uncached()`, `#[napi_derive::module_init]` compact Tokio runtime (`1` worker, `4` blocking threads, `15 s` keep-alive), `normalize_repo_key()` + LRU cap in `RepoManager`, `OBJECT_CACHE_BYTES` `32 MiB -> 1 MiB`, `status` `thread_limit = Some(2)` | **Recommended selectively (high value, low risk on the clean pieces).** Source verified against GGL `1.0.34`: (1) `engine/native/node/src/lib.rs` has no `#[napi_derive::module_init]` custom Tokio runtime, so every VS Code window spawns Tokio's default multi-thread runtime (1 worker/core + up to 512 blocking threads) for `spawn_blocking` at line 463 — adopting a bounded runtime cuts multi-window stack and arena overhead, especially on Windows. (2) `engine/native/core/src/repository.rs` has only `Repo::borrow()`, which installs both a 32 MiB object cache and a 16 MiB pack delta-base cache on every request handle, even for pure ref/config/stash/status/worktree/reflog reads (`config.rs`, `refs.rs`, `stash.rs`, `status.rs`, `worktrees.rs`, `reflog.rs`, `remote_names`). Adding `borrow_uncached()` for metadata reads (and restricting `PACK_CACHE_BYTES` to `blame` / heavy object reads, as `repository.rs:25` already notes *"Only blame benefits"*) is a clean win. (3) `RepoManager` currently keys an unbounded `HashMap<PathBuf, Arc<Repo>>` on raw paths, so different slash/case spellings on Windows duplicate handles and miss `close()`; adopt `normalize_repo_key()` while preserving GGL's `ConfigStamp` freshness and `Repo::is_gone()` vanished-worktree eviction. **Caveats — do not copy blindly:** upstream's `MAX_OPEN_REPOS = 2` is too small for multi-repo / linked-worktree workspaces (use a higher cap such as `8`–`16`, or measure), and do **not** cut `OBJECT_CACHE_BYTES` from `32 MiB` to `1 MiB` without benchmarking `ggl-blame` and 150k-commit `log/ranked.rs` walks first. Measure `status.rs` `thread_limit = Some(2)` against large working trees before capping. |
| `53d8bef` | Windows commit-limit fix (`#19`): upgrade `gix` `0.87 -> 0.91` (picks up `GitoxideLabs/gitoxide#3044` for `gix-pack`) and vendor patched `gix-commitgraph` `0.43.0` + `gix-index` `0.59.0` under `third_party/` switching `map_copy_read_only(&file)` (`PAGE_WRITECOPY`) to plain read-only `map(&file)` | **Partially already fixed in GGL; remaining `gix-commitgraph`/`gix-index` gap confirmed — fix via upstream gitoxide rather than vendoring.** Verified directly in GGL's local Cargo checkout of pinned `gitoxide` `99660380`: (1) **`gix-pack` `0.78.0` is already fixed** (`gix-pack/src/lib.rs:77-80` uses `#[cfg(windows)] MmapOptions::new().map(&file)`), so packfiles (the 1.3 GB culprit) do not charge Windows commit limit in GGL. (2) **`gix-commitgraph/src/file/init.rs:233` and `gix-index/src/file/init.rs:100` still call `map_copy_read_only(&file)`**, so large monorepo indexes and commit-graphs still charge their size to the Windows commit limit per open window. Because GGL already tracks `GitoxideLabs/gitoxide` `branch = "main"` (and carries the D30 upstream-gix track), prefer checking gitoxide `main` / opening an upstream gitoxide PR mirroring `#3044`'s `#[cfg(windows)] map(&file)` rather than vendoring two entire crates under `third_party/`. (3) GGL already opens engine handles lazily (no eager `openRepository` call in `src/`) and already targets `gix 0.91`, so the `53d8bef` `native/` diff itself needs nothing ported. |
| `d3ec237` | Parallel direct-blob `diff::line_counts` (`count_pairs` over up to 16 scoped threads + `blob_counts_by_id` bypassing `gix::diff::blob::Platform`) | **Defer / do not port as written.** Good speedup idea for large loose-object commits, but upstream's implementation has four regressions/gaps against GGL `1.0.34` (`engine/native/core/src/diff.rs`): (1) drops `gitlink_type_change` / `count_against_gitlink` (file ↔ submodule type changes); (2) bypasses `.gitattributes` per-path `binary` / `-diff` / `diff.<driver>.algorithm`; (3) reads the full blob (`find_object`) into memory before checking `large_file_threshold` instead of checking object headers first (GGL R02); and (4) must explicitly tokenize with `gix::diff::blob::sources::byte_lines` on `gix 0.91` to preserve numstat line-ending parity (D30b), and bound thread fan-out so it does not oversubscribe a compact Tokio blocking pool. Only adopt as a GGL-designed optimization if all four invariants are preserved and benchmarked. |
| `2dd15d2` | New `native/core/src/submodule.rs` (`submodule_tree`, parallel submodule status walk) and `status::has_changes` early-exit helper | **Do not take.** GGL has no Submodule Management dialog (`src/` has no submodule UI surface) and its graph row requires exact `count_changes`, not a boolean dirty check. Revisit only if GGL adds a Submodule Management feature later. |

Verification: bare-cloned `https://github.com/neophack/vscode-git-graph-rs.git`
into the session scratch directory, confirmed unchanged `LICENSE` and `0/9`
Mission marker matches on both `main` (`22fdc23`) and `dev` (`20598b2`),
inspected all four non-Gerrit `native/` diffs (`2912c59`, `d3ec237`, `53d8bef`,
`2dd15d2`) plus the `53d8bef` `third_party/` `MmapOptions` lines against GGL
`1.0.34` source and the local Cargo checkout of pinned `gitoxide` `99660380`.
No Rust or TypeScript code was modified in this review; this note is
uncommitted pending maintainer decision on which candidates to schedule.

### Taken as engine `2.0.0` (`2026-12-16`, release 1.12.3)

The same day the recommended pieces landed on `main`, each adapted by hand
from the clean `native/` hunks with `Co-authored-by: neophack`, and the
notices extended in `e0725709` (`engine/NOTICE.md`, `NOTICE.md`,
`LICENSE.mit`):

- `214f50cb`: `Repo::borrow_uncached()` for the metadata reads (config,
  refs, stash, status, worktrees, reflog, remote names, single-revision
  resolution); `OBJECT_CACHE_BYTES` stays 32 MiB for the heavy walks, as the
  caveat above asked, and the 16 MiB pack delta-base cache moves to
  `Repo::borrow_for_blame()`.
- `8b07bd3e`: `normalize_repo_key()` and an LRU-bounded `RepoCache` with
  `MAX_OPEN_REPOS = 16` (not upstream's 2), keeping `ConfigStamp` freshness
  and `Repo::is_gone()` eviction.
- `17dea66f`: a compact Tokio runtime in `#[napi_derive::module_init]`: 1
  worker, 6 blocking threads (upstream: 4), 15 s keep-alive.
- `070225d6` and `7c2af64c`: not upstream's `d3ec237` but a GGL design
  that keeps all four invariants named in its row: entries collected during
  the tree walk, batches of at least 8 counted on up to 8 scoped threads,
  each with its own handle and diff resource cache, so `.gitattributes`,
  gitlink type changes, `byte_lines` numstat parity and the header-first
  `core.bigFileThreshold` check hold. A parity suite
  (`engine/native/core/tests/line_counts_parallel.rs`) checks it against
  `git diff --numstat`.

Not taken: the `OBJECT_CACHE_BYTES` cut and the `status` thread cap
(unmeasured), `53d8bef`'s vendored crates and `2dd15d2`. The release
numbered the engine `2.0.0` (maintainer request, `2026-12-16`) so that
Git Graph Libre's engine reads apart from upstream's `1.0.x`; see
"Renames and relicensing since these notes were written". Measurements against the shipped `1.0.34` are in "Benchmarking two engine
builds" and "Benchmarking the two backends".

## Follow-up review (`2026-12-24`)

Recorded in its own subsection to keep file size readable:
[Upstream engine review (`2026-12-24`)](230-upstream-engine-review-first-pass/020-upstream-engine-review-2026-12-24.md).
Confirmed `origin/main` (`22fdc23`) and `origin/dev` (`20598b2`) have zero new
commits since `2026-12-16` (`0` open PRs, `LICENSE` unchanged, `0/16` Mission
markers hit), audited all remaining `main` leftovers and all 21 non-Gerrit
`native/` commits on `dev` against GGL engine `2.0.1` (`gix 1535906`), and
re-verified that upstream `GitoxideLabs/gitoxide` `main` (`3f41593f`) still
calls `map_copy_read_only` in `gix-commitgraph` and `gix-index`.
