---
summary: >-
  Audit (`2026-11-28`) of GGL engine 1.0.33 gaps across recent features
  (Reflog tab, Worktrees, File History/Timeline, Blame + empirical gix-blame
  profiling and upstream PR effort estimate, Interactive Rebase, Statistics)
  and architectural surfaces (SHA-256 promoted to next roadmap item, reftable,
  pack-cache-lru-dynamic (enabled `2026-11-28`), duplicated routing and telemetry gaps,
  unwired N-API exports, handle lifecycle, cancellation, traversal scaling,
  encoding, and Rust license inventory).
---

# Engine gaps: recent features and architecture (`2026-11-28`)

Snapshot audited against GGL `main` at `0491a352` (engine `1.0.33`,
`gix 0.91.0` at `55b8042`). This document complements
[230-upstream-engine-review-first-pass.md](230-upstream-engine-review-first-pass.md)
(upstream `vscode-git-graph-rs` fixes) and updates the post-`2026-10-20`
picture beyond
[170-the-engine-surface-what-is-wired-what-was-removed-what-is.md](170-the-engine-surface-what-is-wired-what-was-removed-what-is.md).

## 1. Reflog gaps (Reflog tab F1-01–F1-09 and graph `--reflog`)

`engine/native/core/src/reflog.rs` (`load_reflog`, wired through
`src/backend/engine/reflog.ts` in F1-09/F1-09F) serves plain, unfiltered,
well-formed reflog pages in process (~2.4–3× faster than CLI on this
repository). Several real-world gaps remain around it:

| Gap | Current state and impact |
| --- | --- |
| **Search (`--grep-reflog`) bypasses the engine** | `src/backend/engine/reflog.ts` immediately routes any non-empty `request.grep` to the CLI because `load_reflog` takes no search string. Any search in the Reflog tab falls back to `git log -g --fixed-strings --regexp-ignore-case --grep-reflog=...`, looped in chunks up to `REFLOG_SEARCH_CAP`. |
| **Entry states (`loadReflogEntryStates`, F1-02) are 100% CLI-only** | Every Reflog page still spawns at least two Git processes (`git cat-file --batch-check` + `git rev-list --no-walk=unsorted ... --not --branches --tags --remotes`) even when `load_reflog` ran in process. With **Only in reflog** active (`src/extension/reflogTab/reflogData.ts`), it spawns chunked CLI batches across up to `REFLOG_SEARCH_CAP` entries. |
| **Reflog picker (`loadReflogRefs`, F1-05) is CLI-only** | `reflogData.ts` spawns `git for-each-ref --format=%(refname) refs/heads refs/stash` on tab open/refresh even though the engine already reads `refs/heads/` and `refs/stash`. |
| **Missing commits (closed by RM3, `2026-12-27`)** | `reflog.rs` leaves out an entry whose commit is gone, keeping the numbers, as Git 2.56.1 does, also when a commit-graph still lists it. It reads object headers only, and only up to one entry past the page. It still steps aside when the ref's own commit is missing, when an object cannot be read, and in a partial clone, where Git fetches such a commit. A commit with a readable header and a damaged body is shown, although Git fails on it. |
| **Whole-file scan per page** | `reflog.rs` still buffers the entire reflog file oldest-first on every page call (gix's reverse iterator uses a fixed 4 KiB buffer that fails on long lines). | anywhere declines the entire reflog (reproduced)** | `reflog.rs` (`visible_entries`) validates every entry across the whole file and returns `Unsupported` if *any* entry points to a missing object. On a temporary fixture with one pruned commit prepended before two valid commits, `git log -g` returned the 2 commits while `loadReflog(repo, "HEAD", 2, 0)` declined with `Unsupported: reflog: a reflog entry points at a missing object`. On long-lived repos after `git gc`, a single expired target forces every page load (including page 0) onto the CLI until that line expires. |
| **Full-object inflation and whole-file scan per page** | `reflog.rs` buffers the entire reflog file oldest-first on every page call (gix's reverse iterator uses a fixed 4 KiB buffer that fails on long lines) and calls `git.find_object(entry.new_oid)` for every unique OID across the whole file instead of `git.find_header(entry.new_oid)`, inflating full commit payloads just to confirm `Kind::Commit`. |
| **Broad declines in `reflog.rs`** | (1) **`refs/replace/*` (`has_replace_refs`):** unconditionally declines whenever any replace ref exists, even though GGL runs `gix 0.91.0` with native replace-ref support (and without checking `core.useReplaceRefs`). (2) **Missing/empty `logs/HEAD`:** declines instead of falling back to the checked-out branch's log under `HEAD@{N}` selectors. (3) **Symbolic refs other than `HEAD`:** declines instead of resolving to the target ref's log. (4) **Any malformed/blank line or non-UTF-8 identity/message** declines the whole read. (5) **Git < 2.46 `empty` vs `none`:** CLI needs `git reflog list` (Git 2.46+) and degrades to `empty` on older Git, whereas the engine distinguishes by file absence (`none`). |
| **Lost-commit scan (`lostCommits.ts`, F1-07; in the Deep Search tab since `2026-12-30`)** | CLI-only (`git fsck --unreachable` + `git log --no-walk --stdin`). Since engine `2.0.5` (`2026-12-29`), `ggl-fsck` has such a search and the graph uses it. **Closed `2026-12-30`:** the engine serves the whole Deep Search (`deep_search.rs`), and `cancelDeepSearch` stops a running one; `lostCommits.ts` is gone. |
| **Graph `includeReflog` (`graph.rs`), closed by engine `2.0.5` (`2026-12-29`)** | It was a permanent non-goal in [010-non-goals-permanently.md](010-non-goals-permanently.md). The engine now walks from the commits the reflogs name, and from the unreachable ones. |

## 2. Other recent feature surfaces

### Worktrees (`v1.10.0`, `worktrees.rs` and `worktreeStatus.ts`)
- **Relative worktree `gitdir` paths are listed (RM4, `2026-12-28`):** with
  `worktree.useRelativePaths=true` (Git 2.48+), `worktrees/<id>/gitdir` is
  relative and counts from that folder. `worktrees.rs` declines such an entry
  only where the existing part of the path is spelled another way on disk (a
  symlink, a junction, another case), and Git says what it prints then.
- **Other `list_worktrees` declines:** any single prunable (missing-folder)
  worktree, `--separate-git-dir` (common directory not named `.git`),
  submodules, or a worktree `HEAD` outside `refs/heads/` declines the entire
  worktree list to the CLI.
- **Callers of `readWorktrees` (RM4, `2026-12-28`):** the graph load's CLI path,
  the rebase range, another worktree's uncommitted changes and the worktree
  commands take the engine-first reader. The forced Git reload and the checks
  before a write (`actions/worktree.ts`, `actions/commit.ts`) stay on the CLI.
- **Worktree dirty-status popup (`worktreeStatus.ts`) is 100% CLI-only:**
  opening the Worktrees popup runs `loadWorktrees` (CLI), then calls
  `worktreeChanges` per worktree — which runs `git worktree list` *again* per
  worktree plus `git status --porcelain`. The engine already has
  `status::count_changes` and `status::is_dirty`, neither of which is wired
  here.

### File History (`F3-07`) and upcoming Timeline (`F3-08`)
- `src/backend/queries/fileHistory.ts` is 100% CLI-only
  (`git log --all --follow -- <path>`).
- The engine's `log.rs` supports exact-path filtering (`filter_paths`), not
  rename-following (`--follow`), has no dedicated file-history export, and
  currently lacks `./` and `\` path normalization (see `230-upstream-engine-review-first-pass.md`).
- **Gate mismatch to settle before F3-08:**
  [170-f3-08-timeline-provider.md](../../130-history-and-statistics/170-f3-08-timeline-provider.md)
  notes gating Timeline on the Statistics engine-only availability key, even
  though F3-07 currently runs purely on the CLI with no engine dependency.

### Blame view (`F4-01–F4-08`; `F4-09` done `2026-11-28` via `ggl-blame`; upstream `gix-blame` patch assessment `2026-11-28`)
- **Update (`2026-11-28`):** the findings below were acted on in-tree. `F4-09`
  serves plain revision blame through `ggl-blame` (`engine/native/blame`), a
  fork of `gix-blame` carrying the tail-trim fix, the arena interner, the
  linear pass, the directory-tree cache and a clean-room `BIDX`/`BDAT` reader.
  Its parity and benchmark numbers are in F4-09's Report. The bullets below
  are the audit as written. On `2026-11-29` the maintainer declined the
  upstream pull requests (PR 1–3 below), because they need upstream
  discussions. A follow-up instead fixed the five remaining causes in-tree.
  `ggl-blame` now beats `git blame` 1.27–1.81× on all eight files, with or
  without Bloom filters (F4-09's Report). The gap left is in gix-pack: it
  caches no delta bases, about 50 ms on `diff.c`. Until then the Blame view was CLI-only. BQ8 profiling (`2026-11-23`, recorded in
  [180-f4-09-engine-blame-read.md](../../../070-history/240-blame-view/180-f4-09-engine-blame-read.md))
  measured `gix blame` at **1.3–2.2× slower** than `git blame --porcelain`
  across `git.git` and GGL files. Note that `gix 0.91.0` (`55b8042`) *does*
  support uncommitted/buffer input via `gix_blame::Start::Contents`, while
  `-M`, `-C`, and `--ignore-rev` / `.git-blame-ignore-revs` remain absent
  upstream (those options would cleanly decline to CLI under `F4-09`).
- **Root-cause profiling of `gix-blame` (`55b8042`) vs `git/blame.c` (`6de20f6092`):**
  Instrumenting `gix_blame::file()` stage-by-stage on the six BQ8 benchmark
  files (warm cache, median of 3 runs, `gix` `max-performance` enabled with
  `core.deltaBaseCacheLimit=100m`, Myers diff algorithm) revealed that the
  bottlenecks are **not** primarily the naive loop scans (`pass_blame_from_to`
  was only `0.4–2.1%`, `tree_diff_without_rewrites` `1.2–11.0%`,
  `process_changes` `1.3–8.0%`). Instead, two factors dominate:
  1. **Per-commit blob line interning (`blob_intern`: `29.7–41.5%` on large files):**
     `gix-blame` creates a fresh `InternedInput::new(old, new)` on every
     modifying commit, tokenizing and hashing *both* files from scratch (each
     historical blob is hashed twice) and reallocating the interner hash table
     every commit. Worse, `gix-blame/src/file/function.rs:833` only applies
     `common_tail_bytes_to_trim` to `Algorithm::Histogram` — not `Myers`, even
     though Git's `xdi_diff()` (`xdiff-interface.c:127-128`) trims 1 KiB common
     tail blocks for *both* Myers and Histogram. Skipping tail-trim on Myers
     also caused **25 line-attribution mismatches across 32,275 blamed lines**
     against `git blame` (`diff.c`: 9, `sequencer.c`: 4, `builtin/blame.c`: 1,
     `refs/files-backend.c`: 3, `messageHandler.ts`: 8).
  2. **Root-tree ODB loads (`tree_odb_load`: `17.0–62.9%`) and missing
     changed-path Bloom filters (`BIDX`/`BDAT`):** `gix-commitgraph` does not
     parse `BIDX`/`BDAT` chunks at all. On `git.git` (whose commit-graph had no
     Bloom chunks), `git blame` beat `gix-blame` purely on diff/tree efficiency.
     On GGL (whose commit-graph *has* `BIDX`/`BDAT`), Bloom filters skipped
     `1,396/1,600` (`87.3%`) commits on `src/webview/main.ts` (`208.3 ms` →
     `136.2 ms`) and `1,437/1,558` (`92.2%`) commits on
     `src/extension/messageHandler.ts` (`106.7 ms` → `32.2 ms`).
  3. **Secondary overhead:** redundant full-repo `gix_diff::tree` after Loop 1
     already looked up `parent_entry_id` (`tree_diff_no_rw`: `1.2–11.0%`),
     O(hunks × changes) restart of `changes_iter` in `process_changes`
     (`1.3–8.0%`), `TreeRefIter::lookup_entry` copying the entire root tree into
     `buf2` on every lookup, no intermediate directory-tree cache, and
     `resource_cache.diff_cache` retaining every historical blob in memory for
     the lifetime of the blame call.
- **Empirical prototype results (`gix-blame`-only fixes, no Bloom filters):**
  Prototyping Patches 1+2 (tail-trim for Myers matching `xdi_diff()`, persistent
  arena line interner reusing previous blob tokens across common prefix/tail via
  existing `Diff::compute_with` / `Diff::postprocess_with`, skipping redundant
  `tree_diff_without_rewrites`, linear `process_changes` + per-commit hunk
  buckets, and intermediate dir-tree caching) dropped mismatches against
  `git blame` from **25 → 0 across all 32,275 lines** and already beat
  `git blame` on 5 of the 6 files:

| File (lines) | `git blame` (CG) | `git blame` (no CG) | `gix-blame` base | Proto (no Bloom) | Mismatches vs `git` |
| --- | ---: | ---: | ---: | ---: | :---: |
| `git.git/diff.c` (7,860, no Bloom) | 646.8 ms | 740.8 ms | 864.8 ms | **642.8 ms** (1.35×) | `9 → 0` |
| `git.git/sequencer.c` (7,089, no Bloom) | 574.8 ms | 633.9 ms | 615.1 ms | **447.9 ms** (1.37×) | `4 → 0` |
| `git.git/builtin/blame.c` (1,334, no Bloom) | 259.3 ms | 320.4 ms | 300.3 ms | **252.0 ms** (1.19×) | `1 → 0` |
| `git.git/refs/files-backend.c` (4,116, no Bloom) | 328.8 ms | 363.7 ms | 321.7 ms | **224.4 ms** (1.43×) | `3 → 0` |
| `GGL/src/webview/main.ts` (10,120, **Bloom**) | 136.2 ms | 208.3 ms | 148.9 ms | **90.0 ms** (1.65×) | `0 → 0` |
| `GGL/src/extension/messageHandler.ts` (1,756, **Bloom**) | 32.2 ms | 106.7 ms | 55.3 ms | **46.7 ms** (1.18×) | `8 → 0` |

- **Upstream `GitoxideLabs/gitoxide` patch effort estimate** (note
  `../gix/CONTRIBUTING.md` requires opening a GitHub Discussion before any PR
  expected to add/modify > ~500 SLOC, plus explicit AI disclosure when an AI
  posts via a human account; also rebase onto current `upstream/main` because
  `../gix` `7540f69bf` predates `55b8042`'s `gix_revision::Graph` refactor;
  never copy GPLv2 code from `../git` into MIT/Apache-2.0 `gix`):
  - **PR 1 — Parity fix + surgical tree-diff cleanup (~100–150 SLOC, ~0.5–1 day, no Discussion needed):**
    apply `common_tail_bytes_to_trim` to Myers as well as Histogram, reuse
    Loop 1's `parent_entry_id` to skip `tree_diff_without_rewrites`, drop
    `changes.clone()`, populate `CommitMetadata` in one lookup, deduplicate
    `PriorityQueue`, and short-circuit identical root trees.
  - **PR 2 — `gix-blame` hot-path perf (~250–380 SLOC, ~2–4 days, stays under ~500 SLOC):**
    persistent arena line interner + common-prefix/tail token reuse via public
    `Diff::compute_with`/`postprocess_with`, single-pass linear `process_changes`
    with per-commit hunk buckets, intermediate dir-tree lookup cache (avoiding
    `lookup_entry`'s root-tree copy), and bounded `resource_cache` memory.
    Together with PR 1, this already delivers the `1.18–1.65×` speedup and
    beats `git blame` on large files and non-Bloom repos.
  - **PR 3 — Changed-path Bloom filters (`BIDX`/`BDAT`, ~700–1,200 SLOC across
    `gix-commitgraph` + `gix-revision` + `gix-blame`, ~1–2 weeks, requires
    upstream Discussion first):** clean-room Murmur3-32 (v2 + v1 high-bit
    compatibility/fallback), `BIDX`/`BDAT` chunk parsing, bounds and split-chain
    mixed-settings validation, `verify.rs` coverage, SHA-1/SHA-256 fixtures, and
    `gix-blame` first-parent skip. Closes the remaining gap on small/cold files
    in Bloom-indexed repos (`messageHandler.ts` `46.7 ms` → ~`12–15 ms`) and
    also benefits future `gix` path-filtered log walks (`F3-07`).

**Open since the start, found `2026-12-23`: lines that reach one commit through
two file names.** After a merge that joins two renamed files into one, some lines
come from `a.txt` and some from `b.txt` in the same older commit.
`blame_suspect` (`engine/native/blame/src/file/function.rs`) takes the path of
the commit's first hunk for all of them, so it applies the changes of one file to
the lines of the other. To reproduce: commit `a.txt` and `b.txt` with 20 lines
each, change line 5 of the first and line 12 of the second in one commit, rename
each to `f.txt` on a branch of its own, and merge both with `f.txt` holding all
40 lines. `git blame` and the engine then disagree on lines 5 and 12, in the
published `2.0.0` as well. gix fixed the same mistake in `gix-blame` with
`5913828f2`: it handles the hunks of one path at a time and puts the commit back
into the queue for the others. Porting that takes a parity test with this history,
a look at the speed, and a new engine version.

### Interactive Rebase (`F2-01–F2-10`)
- `operationState.ts` reads `.git/rebase-merge` / `rebase-apply` files directly
  with Node `fs`, then spawns `git show -s` (stopped commit subject) and
  `git diff --name-only --diff-filter=U` (conflict list).
- `rebaseRange.ts` is 100% CLI (`rev-list`, `log`, `status`, and direct CLI
  `loadWorktrees`). Switching its worktree check to engine `readWorktrees` is
  low-hanging fruit; moving the full preflight to the engine is low priority
  unless interactive rebase open latency becomes noticeable.
- `rebasePrediction.ts` (`git merge-tree --write-tree --merge-base`, Git 2.40+)
  should stay CLI: reproducing Git's ORT conflict/rename semantics in `gix`
  carries high divergence risk for an already bounded (default 20-step)
  on-demand check.

### Statistics (`F3-01–F3-05`, engine-only)
- Wired (`author_stats` with F3-05 mailmap parity, `activity_heatmap`).
- Live bugs recorded in `230-upstream-engine-review-first-pass.md`: unborn
  repos fail as `unavailable / failed` instead of empty, shallow-boundary
  merges are skipped, and `time.seconds + offset` lacks saturating arithmetic.
- Because Statistics has no CLI fallback (decision TQ2), any repository format
  the engine cannot open (SHA-256, reftable) also lands on `unavailable / failed`.

### Longer-standing CLI-only reads on the main graph and popups
- **`loadBranches.ts` (hot path, runs on every graph load):** still spawns
  `git branch --list [--all]` + `git for-each-ref` for upstream tracking refs.
  The engine already scans local/remote branches in `refs.rs` (only upstream
  resolution is absent).
- **`uncommittedDetails.ts` (`*` staging panel):** CLI runs
  `git status --porcelain=v1 -z --untracked-files=normal` (keeping untracked
  directory collapsing). Engine `status.rs` flattens untracked directories via
  `UntrackedFiles::Files`, and `load_uncommitted_details` stays unwired.
- **Working-tree commit comparison (`*`):** declined to CLI in
  `src/backend/engine/index.ts` because `diff_against_worktree` omits line
  counts and lists untracked files `git diff <rev>` does not include.
- **`branchPushDefaults.ts`, `resolveRef.ts`, `remoteTags.ts`, `tagDetails.ts`,
  `commitSignatures.ts`:** all CLI-only; `remoteTags.ts` (network `ls-remote`)
  and `tagDetails.ts` / `commitSignatures.ts` (cryptographic signature
  verification) belong permanently on the CLI.

## 3. Architectural and cross-cutting engine gaps

### 3.1 Repository format coverage: SHA-256 (promoted to next roadmap item) and Reftable
- **SHA-256 (`extensions.objectFormat=sha256`, reproduced — next roadmap item, `2026-11-28`):**
  `engine/native/core/Cargo.toml` currently enables `gix`'s `"sha1"` feature
  only, even though `gix 0.91.0` already implements and QA-tests `"sha256"`
  across every read crate GGL uses (`gix-hash`, `gix-object`, `gix-odb`,
  `gix-pack`, `gix-ref`, `gix-commitgraph`, `gix-index`, `gix-diff`,
  `gix-status`, `gix-blame`), and all recent TypeScript parsers (`reflog.ts`,
  `blame.ts`, `fileHistory.ts`, `rebaseRange.ts`, `rebasePrediction.ts`,
  `lostCommits.ts`) already accept 40- and 64-character hex OIDs. Probing a
  SHA-256 fixture against `1.0.33` failed `loadRepoInfo`, `loadReflog`, and
  `listWorktrees` with
  `NotARepository: ... Repository configuration could not be loaded`, causing
  engine-only Statistics to fail outright. Planned slice scope:
  1. Add `"sha256"` to `gix` features in `engine/native/core/Cargo.toml` (pulls
     the `sha2` crate; `gix_hash::ObjectId` grows from 20 B to 33 B payload).
  2. Update `engine/native/core/src/search.rs:31-35` (`is_hash_like`) from
     `(4..=40)` to `(4..=64)` (the only hardcoded 40-char assumption found in
     `engine/native/core/src/` and `engine/native/node/src/`; also audit
     TypeScript engine seam callers for any 40-char checks).
  3. Fix `open_error` in `engine/native/core/src/repository.rs:163-170` to
     classify unsupported extensions/formats as `Error::unsupported` instead of
     `Error::not_a_repository`.
  4. Measure release `.node` binary size delta (`sha2` + dual-hash paths) and
     peak RSS/timing delta on large SHA-1 commit walks (from larger `ObjectId`).
  5. Add real-Git `git init --object-format=sha256` cross-backend parity tests
     for graph, details/diff, search, reflog, worktrees, and engine-only
     Statistics.
- **Reftable (`extensions.refStorage=reftable`):** `repository.rs` detects and
  declines reftable repos with `Unsupported` until upstream `gix` ships
  reftable support; dual-backend reads stay on CLI and engine-only Statistics
  cannot serve them.

### 3.2 Duplicated optional-export routing and manual dependency plumbing
- Six TypeScript modules (`src/backend/engine/reflog.ts`, `worktrees.ts`,
  `stagedFile.ts`, `stats.ts`, `diffTexts.ts`, and
  `src/extension/diffTab/engineSource.ts`) each repeat the same gating
  sequence (`backend() !== "auto"` → `!isVerified(repo)` → `loadEngineAddon()`
  → `typeof addon.<fn> !== "function"` → `try/catch` → `logBackendRoute`).
- Because `backend` and `isVerified` are threaded manually per call site, new
  features repeatedly miss production wiring (the W10 → W10F and F1-09 → F1-09F
  follow-ups, plus the three remaining CLI `loadWorktrees` callers noted above).
  Consolidating optional-read routing behind one shared helper or reader
  factory would remove the duplication and prevent unverified/unwired drift.

### 3.3 Telemetry and error-reporting blind spot on newer optional reads
- `didEngineServeRead()`, `didEngineDeclineRead()`, and `didEngineFailRead()`
  in `src/backend/engine/index.ts` only track the original `RepoReader` reads
  (`loadRepoInfo`, `loadCommits`, `commitDetails`, `commitComparison`,
  `searchCommits`, `getRemoteUrl`).
- Newer optional reads (`loadReflog`, `listWorktrees`, `loadIndexFile`,
  `diffTexts`, `authorStats`, `activityHeatmap`) write `[route]` lines to the
  Output channel only and never update the session flags. In addition,
  `loadReflog` and `listWorktrees` route *every* engine throw (genuine failures
  as well as declines) silently back to the CLI, unlike the graph reader's
  strict decline-only fallback rule.

### 3.4 Exported N-API surface drift and dead linker roots
Since the `2026-09-23` audit (`170-the-engine-surface...md`), the addon grew to
**35 `#[napi]` exports** in `engine/native/node/src/lib.rs`:
- **25 wired (18 required in `isEngineAddon` + 7 optional):** the original 18
  core exports plus optional `load_index_file`, `list_worktrees`,
  `load_reflog`, `diff_texts`, `author_stats`, `activity_heatmap`, and
  `repo_root` (wired in `src/backend/utils/repositoryProbe.ts`).
- **10 unwired in live extension flows (unstrippable linker roots in all 6
  shipped `.node` binaries):** `open_repository`, `load_uncommitted_details`,
  `count_uncommitted_changes`, `load_commit_bodies`, `load_commit_summaries`,
  `load_tag_details`, `new_path_of_renamed_file`, `submodules`,
  `count_commits_before`, and `diff_file_at_revisions` (wrapped and tested in
  `src/backend/engine/diffTexts.ts`, but `engineSource.ts` calls
  `loadCommitFile` + `diffTexts` separately).
- **`api::Engine` facade drift (`engine/native/core/src/api.rs`):** newer GGL
  modules (`reflog`, `worktrees`, `search_commits`, `line_counts`,
  `config_list`, `stash_details`) are called directly by `native/node` and are
  not exposed on `api::Engine`.

### 3.5 Handle lifecycle, cache deduplication, and cooperative cancellation
- **`RepoManager` (`engine/native/core/src/repository.rs`):**
  - ~~No poison recovery on mutex locks (addressed in upstream `3cab4b4`).~~
    Done `2026-12-05` with the `2026-11-28` candidate queue (engine `1.0.34`).
  - Keyed by raw caller path rather than canonical `git_dir`: opening the same
    repository through a symlink, Windows 8.3/case variant, or subdirectory
    creates duplicate handles and duplicate 32 MiB object caches.
  - No idle eviction: handles live until explicit `close_repository` /
    `close_all_repositories`, forcing callers like `reflogData.ts` to track
    `openedWorktrees` manually and call `releaseWorktrees()` on dispose.
- **No cooperative cancellation:** long-running Rust calls (`topo`/`author-date`
  full-history walks, `search_commits`, `author_stats`, `activity_heatmap`,
  large reflogs) run to completion on `napi::tokio::task::spawn_blocking` even
  after TypeScript supersedes them by `requestId`. (`ErrorKind::Cancelled`
  already exists in the error enum and N-API mapper, unused.)

### 3.6 Traversal ordering, scaling, and text decoding
- **Full-history header walks for `topo` and `author-date` without a
  commit-graph file:** R03 measured 614 ms and 81 MB RSS on 150,000 commits (vs
  1 ms windowed for `date`). Engine `2.0.3` (not released yet) bounds both
  orders by commit-graph generation numbers where Git keeps that file, as Git
  does: topological order on a walk gitoxide has (39 ms instead of 390 ms on
  150,000 commits with old tags), author-date order on this project's own walk
  in `log/author_date.rs` (about 60 ms instead of about 400 ms on the same size
  of history): slice FG1 in "Ideas from F-GitGraph" (`2026-12-25`). Without
  the file, and for first-parent-only loads, the full-history walk remains.
- **Two `date`-order parity divergences:** (1) filtered `date` walks are
  unranked (`log.rs`, recorded in `220-engine-upstream-integration.md`), and
  (2) windowed unfiltered `date` walks drop a skewed-clock side-branch child
  tip older than the window (reproduced in `230-upstream-engine-review-first-pass.md`).
  Show-all equal-date tie-breaking also uses engine tip order rather than Git
  ref order.
- **Encoding allowlist (`text.rs`):** CJK and Windows-125x encodings
  (`Shift_JIS`, `GBK`, `GB18030`, `Big5`, `EUC-JP`, `EUC-KR`, `Windows-1250`–`1252`,
  `KOI8-U`, `Mac Roman`) decline wholesale to the CLI; per-byte declining only
  the bytes where `encoding_rs` disagrees with `iconv` would bring most real
  commits back onto the engine.
- **Graph mailmap handling:** closed by RM8. The graph, details, author list
  and Find share the `Mailmap` of `stats.rs` when `repository.useMailmap` is
  on, and decline to the CLI only for an identity it cannot show as Git does.
  Left: with the setting off, the engine's author filter matches raw names,
  while `git log --author` also applies the mailmap (`log.mailmap` is on by
  default), so the two backends can differ there, and on the CLI an author
  that a mailmap renames matches nothing (the dropdown lists `%an`).

### 3.7 Diff parity, pack delta-base cache, `gix` pin, and binary license inventory
- **Missing pack delta-base LRU cache features (`engine/native/core/Cargo.toml`, observed `2026-11-28`):**
  `engine/native/core/Cargo.toml` enables `parallel` on `gix` but omits
  `pack-cache-lru-dynamic` and `pack-cache-lru-static` (which `gix`'s
  `max-control` / `max-performance` enables). During blame profiling on
  `git.git`, omitting `pack-cache-lru-dynamic` caused a **2.2–3.7× slowdown**
  on pack-heavy tree/blob reads (`diff.c`: `2,044 ms` vs `865 ms`;
  `builtin/blame.c`: `1,149 ms` vs `300 ms`; `main.ts`: `247 ms` vs `149 ms`).
  Evaluating `pack-cache-lru-dynamic` (with a sensible `core.deltaBaseCacheLimit`
  default) is a low-risk win for pack-heavy diff, stats, and traversal reads.
  **Enabled `2026-11-28` with F4-09:** `Repo::borrow()` installs a 96 MiB
  `MemoryCappedHashmap` (Git's `core.deltaBaseCacheLimit` default) on every
  borrowed handle, so every engine read gets it. It is filled lazily and freed
  when the handle drops. Worst case it is 96 MiB per concurrent read, and that
  memory has not yet been measured.
  **Measured and bounded `2026-11-29`.** The cap is per handle: gix runs
  the closure once per handle and again on every clone. It grows lazily and
  is freed on drop. Git's 96 MiB, by contrast, is one cache for the whole
  process. Only blame benefits. Commit loads, statistics, details and file
  reads showed no difference. Any cap from 4 MiB up gave back the whole
  2.7–3.5× blame speedup. Sixteen concurrent git.git blames peaked at
  3.2 GB with 96 MiB, against 1.87 GB with 16 MiB and 1.74 GB with no
  cache.
  Gix's own config-driven default needs its `max-performance` feature, which
  stays off, so `core.deltaBaseCacheLimit` used to be ignored. Now
  `Repo::open` reads it once:
  - unset gives 16 MiB (`PACK_CACHE_BYTES`);
  - 0 or less gives no cache (`MemoryCappedHashmap::new(0)` panics, so
    `borrow()` installs nothing);
  - any other value is capped at 16 MiB, because Git sizes its one
    process-wide cache by that key and here every request gets its own.

  Eight concurrent `diff.c` blames peaked at 1,480 MiB instead of
  2,235 MiB, at the same speed (`engine/native/core/tests/pack_cache_limit.rs`).
  A cache shared across handles bounded memory too, but it was slower under
  contention. What remains (about 100 MB per concurrent blame) is blame's
  own state, plus glibc keeping freed memory rather than returning it to
  the OS.
- **Temporary line-count shim & rename scoring (`diff.rs`):** `count_lines`
  keeps the D30b byte-line shim until `gix` ships terminator-preserving counts,
  and `gix` inexact-rename scoring still differs from Git's `diffcore-delta.c`
  hashed-chunk scoring (see `280-diff-parity-against-real-history-and-a-gix-myers-fix.md`).
- **GitHub `main` pin for `gix`:** `engine/Cargo.toml` depends on `gix` from
  GitHub `main` (`55b8042`) rather than a crates.io release.
- **Rust third-party notice inventory (`engine/NOTICE.md`):** generating
  `THIRD-PARTY-RUST.html` (`cargo-about`) for the ~175 statically linked Rust
  crates (Apache-2.0 §4(d) / Zlib / BSD-3-Clause attribution) is still recorded
  as a pending obligation before distributing binaries without it.

## 4. Suggested priority order

| Priority | Area | Concrete next slices |
| --- | --- | --- |
| **Next / High** | SHA-256 engine support (maintainer-selected `2026-11-28`) | Enable `gix` `"sha256"` feature in `engine/native/core/Cargo.toml`, widen `search.rs` `is_hash_like` to `4..=64` (audit TS seam too), classify unsupported open errors cleanly in `repository.rs`, measure `.node` size & `ObjectId` RSS delta, and add real-Git SHA-256 parity tests (also unblocking engine-only Statistics). |
| ~~**High**~~ Done `2026-12-05` (engine `1.0.34`) | Correctness & upstream-aligned quick fixes | Committed symlinks (`blob.rs`), Statistics unborn/shallow/overflow (`stats.rs`), status rename config (`status.rs`), `diff::line_counts` cache clear, poison-safe `RepoManager`, empty `HOME` fallback (`config.rs` + `gitConfigPaths.ts`), ~~and measure the RSS of the `pack-cache-lru-dynamic` cache~~ (done `2026-11-29`: 16 MiB per handle, honoring `core.deltaBaseCacheLimit`). All taken with the `hideBranches` feature; see the `2026-12-05` follow-up in [230-upstream-engine-review-first-pass.md](230-upstream-engine-review-first-pass.md). |
| **High** | Reflog engine completeness | (1) Switch `reflog.rs` validation to `find_header`, skip missing targets with preserved selector index (instead of declining the whole file), and drop the obsolete `has_replace_refs` decline. (2) Add engine-backed `load_reflog_entry_states` (or reachability check) and optional `grep` parameter to `load_reflog` so Reflog search and per-page badges stop spawning Git on every page. |
| **Medium** | Worktrees & shared routing | Support relative `worktrees/<id>/gitdir` (Git 2.48+) in `worktrees.rs`; route `worktreeStatus.ts`, `rebaseRange.ts`, and `commandManager.ts` through `readWorktrees`; unify the duplicated optional-addon routing gate; consider wiring `worktreeStatus` dirty counts to the engine. |
| **Medium** | ~~Upstream `gix-blame` PRs~~ (declined by the maintainer `2026-11-29`; fixed in-tree instead; offered in a discussion `2026-12-27` and declined by gitoxide) & core packaging | ~~Submit upstream `gitoxide` PR 1 (~120 SLOC: Myers tail-trim parity fix + skip redundant `tree_diff_without_rewrites`) and PR 2 (~300 SLOC: persistent arena interner + linear `process_changes` + dir-tree cache) — already beats `git blame` on 5/6 files with 0 mismatches; optionally start upstream Discussion for PR 3 (`BIDX`/`BDAT` Bloom filters, ~700–1,200 SLOC). `F4-09` shipped on the in-tree `ggl-blame` fork (`2026-11-28`); once these land, shrink `ggl-blame` back toward stock `gix-blame`.~~ Also prune genuinely dead unwired `#[napi]` exports, generate `THIRD-PARTY-RUST.html`, and evaluate canonical `git_dir` handle keying + idle eviction. |
| **Low / Conditional** | Performance & deferred surfaces | Engine `loadBranches` (with upstream resolution); commit-graph generation bounds for `topo`/`author-date` and skewed-clock `date`-order parity; cooperative cancellation (`Cancel`); engine arm for File History (`F3-07`) if profiling justifies it. |
| **Keep on CLI** | Permanent non-goals / high risk | All Git writes, `commitSignatures` / `tagDetails` verification, `remoteTags` (`ls-remote`), `lostCommits` (`fsck`; `includeUnreachableCommits` moved to the engine in `2.0.5`), `rebasePrediction` (`merge-tree`). |
