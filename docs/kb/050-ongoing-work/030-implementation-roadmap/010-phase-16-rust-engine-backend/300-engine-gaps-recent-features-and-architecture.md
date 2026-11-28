---
summary: >-
  Audit (`2026-11-28`) of GGL engine 1.0.33 gaps across recent features
  (Reflog tab, Worktrees, File History/Timeline, Blame, Interactive Rebase,
  Statistics) and architectural surfaces (SHA-256/reftable, duplicated routing
  and telemetry gaps, unwired N-API exports, handle lifecycle, cancellation,
  traversal scaling, encoding, and Rust license inventory).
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
| **One pruned/missing old commit anywhere declines the entire reflog (reproduced)** | `reflog.rs` (`visible_entries`) validates every entry across the whole file and returns `Unsupported` if *any* entry points to a missing object. On a temporary fixture with one pruned commit prepended before two valid commits, `git log -g` returned the 2 commits while `loadReflog(repo, "HEAD", 2, 0)` declined with `Unsupported: reflog: a reflog entry points at a missing object`. On long-lived repos after `git gc`, a single expired target forces every page load (including page 0) onto the CLI until that line expires. |
| **Full-object inflation and whole-file scan per page** | `reflog.rs` buffers the entire reflog file oldest-first on every page call (gix's reverse iterator uses a fixed 4 KiB buffer that fails on long lines) and calls `git.find_object(entry.new_oid)` for every unique OID across the whole file instead of `git.find_header(entry.new_oid)`, inflating full commit payloads just to confirm `Kind::Commit`. |
| **Broad declines in `reflog.rs`** | (1) **`refs/replace/*` (`has_replace_refs`):** unconditionally declines whenever any replace ref exists, even though GGL runs `gix 0.91.0` with native replace-ref support (and without checking `core.useReplaceRefs`). (2) **Missing/empty `logs/HEAD`:** declines instead of falling back to the checked-out branch's log under `HEAD@{N}` selectors. (3) **Symbolic refs other than `HEAD`:** declines instead of resolving to the target ref's log. (4) **Any malformed/blank line or non-UTF-8 identity/message** declines the whole read. (5) **Git < 2.46 `empty` vs `none`:** CLI needs `git reflog list` (Git 2.46+) and degrades to `empty` on older Git, whereas the engine distinguishes by file absence (`none`). |
| **Lost-commit scan (`lostCommits.ts`, F1-07)** | Intentionally CLI-only (`git fsck --unreachable` + `git log --no-walk --stdin`): same permanent non-goal as `includeUnreachableCommits` (`gix` has no unreachable-object `fsck` walk). |
| **Graph `includeReflog` (`graph.rs`)** | Recorded as a permanent non-goal in [010-non-goals-permanently.md](010-non-goals-permanently.md) before `reflog.rs` existed. Now that the engine reads reflogs in process, collecting reflog commit tips for show-all graph loads is technically feasible if the maintainer ever chooses to revisit that non-goal. |

## 2. Other recent feature surfaces

### Worktrees (`v1.10.0`, `worktrees.rs` and `worktreeStatus.ts`)
- **Relative worktree `gitdir` paths decline (Git 2.48+, reproduced):**
  `engine/native/core/src/worktrees.rs` requires `worktrees/<id>/gitdir` to be
  an absolute path. With `worktree.useRelativePaths=true` (Git 2.48+ /
  `extensions.relativeWorktrees`), Git writes a relative path such as
  `../../../../<wt>/.git`, and `listWorktrees` declines with
  `Unsupported: worktree list: worktrees/.../gitdir is not absolute`.
- **Other `list_worktrees` declines:** any single prunable (missing-folder)
  worktree, `--separate-git-dir` (common directory not named `.git`),
  submodules, or a worktree `HEAD` outside `refs/heads/` declines the entire
  worktree list to the CLI.
- **Live callers still bypassing engine `readWorktrees`:**
  `src/backend/queries/worktreeStatus.ts`,
  `src/backend/queries/rebaseRange.ts`, and
  `src/extension/commandManager.ts` (`listedWorktree`, used by Open/Add
  Worktree commands) still call CLI `loadWorktrees` directly instead of
  engine-first `readWorktrees`.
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

### Blame view (`F4-01–F4-08`; `F4-09` deferred)
- Intentionally CLI-only. BQ8 profiling (`2026-11-23`, recorded in
  [180-f4-09-engine-blame-read.md](../../../070-history/240-blame-view/180-f4-09-engine-blame-read.md))
  measured `gix blame` at **1.3–2.2× slower** than `git blame --porcelain`
  across both `git.git` and GGL files, while also lacking `-M`, `-C`,
  `--contents -`, and `.git-blame-ignore-revs`. Do not revisit unless a newer
  `gix-blame` changes the benchmark decisively.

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

### 3.1 Repository format coverage: SHA-256 and Reftable
- **SHA-256 (`extensions.objectFormat=sha256`, reproduced):**
  `engine/native/core/Cargo.toml` enables `gix`'s `"sha1"` feature only (no
  `"sha256"`), even though all recent TypeScript parsers (`reflog.ts`,
  `blame.ts`, `fileHistory.ts`, `rebaseRange.ts`, `rebasePrediction.ts`,
  `lostCommits.ts`) accept 40- and 64-character hex OIDs. Probing a SHA-256
  fixture against `1.0.33` failed `loadRepoInfo`, `loadReflog`, and
  `listWorktrees` with
  `NotARepository: ... Repository configuration could not be loaded`. Dual-backend
  reads fall back to the CLI because `NotARepository:` is a fallback prefix,
  but (1) the error kind misclassifies a valid repository as "not a repository"
  instead of `Unsupported`, and (2) engine-only Statistics fails outright.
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
  - No poison recovery on mutex locks (addressed in upstream `3cab4b4`).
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
- **Unbounded full-history header walks for `topo` and `author-date`:** R03
  measured 614 ms and 81 MB RSS on 150,000 commits (vs 1 ms windowed for
  `date`). Bounding with commit-graph generation numbers (as Git does) remains
  unimplemented.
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
- **Graph mailmap handling (`graph.rs`):** `load_commits` only checks
  `repo.root().join(".mailmap").exists()` (ignoring `mailmap.file`,
  `mailmap.blob`, and bare `HEAD:.mailmap`, unlike `stats.rs` F3-05), and
  `buildLoadCommitsOptions` pins `useMailmap: false`.

### 3.7 Diff parity, `gix` pin, and binary license inventory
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
| **High** | Correctness & upstream-aligned quick fixes | Committed symlinks (`blob.rs`), Statistics unborn/shallow/overflow (`stats.rs`), status rename config (`status.rs`), `diff::line_counts` cache clear, poison-safe `RepoManager`, empty `HOME` fallback (`config.rs` + `gitConfigPaths.ts`). |
| **High** | Reflog engine completeness | (1) Switch `reflog.rs` validation to `find_header`, skip missing targets with preserved selector index (instead of declining the whole file), and drop the obsolete `has_replace_refs` decline. (2) Add engine-backed `load_reflog_entry_states` (or reachability check) and optional `grep` parameter to `load_reflog` so Reflog search and per-page badges stop spawning Git on every page. |
| **Medium** | Worktrees & shared routing | Support relative `worktrees/<id>/gitdir` (Git 2.48+) in `worktrees.rs`; route `worktreeStatus.ts`, `rebaseRange.ts`, and `commandManager.ts` through `readWorktrees`; unify the duplicated optional-addon routing gate; consider wiring `worktreeStatus` dirty counts to the engine. |
| **Medium** | Core architecture & packaging | Classify SHA-256 repos as `Unsupported` (or evaluate enabling `gix`'s `sha256` feature); prune genuinely dead unwired `#[napi]` exports (or wire what we want); generate `THIRD-PARTY-RUST.html`; evaluate canonical `git_dir` handle keying + idle eviction preserving `ConfigStamp`/`is_gone()`. |
| **Low / Conditional** | Performance & deferred surfaces | Engine `loadBranches` (with upstream resolution); commit-graph generation bounds for `topo`/`author-date` and skewed-clock `date`-order parity; cooperative cancellation (`Cancel`); engine arm for File History (`F3-07`) if profiling justifies it; re-profile `gix-blame` (`F4-09`) only after upstream changes. |
| **Keep on CLI** | Permanent non-goals / high risk | All Git writes, `commitSignatures` / `tagDetails` verification, `remoteTags` (`ls-remote`), `lostCommits` / `includeUnreachableCommits` (`fsck`), `rebasePrediction` (`merge-tree`). |
