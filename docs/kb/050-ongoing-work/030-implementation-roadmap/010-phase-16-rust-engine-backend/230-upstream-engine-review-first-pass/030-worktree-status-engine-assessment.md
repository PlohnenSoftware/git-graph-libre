---
summary: >-
  Architectural assessment (`2026-12-24`) of moving `worktreeStatus.ts` (the
  Worktrees popup's uncommitted-changes badge) onto the Rust engine: why
  `gg-rs` `2dd15d2`'s boolean `status::has_changes` is NO-GO for GGL's
  exact-count UI contract, why a purpose-built GGL engine export
  (`worktree_change_summary`) IS worthwhile after TypeScript Option B cleanup,
  and the five concrete design invariants required (ephemeral `Repo::open`,
  `UntrackedFiles::Collapsed`, Rust-side `should_interrupt` deadline,
  bounded `thread_limit`, and TS concurrency cap of 2). Implemented the same day
  (engine `2.0.2`): what was built, which reads are left to Git, and one open
  item, that on Windows a repository with symbolic links always goes to Git.
---

# Worktree status engine assessment (`2026-12-24`)

Evaluated whether `src/backend/queries/worktreeStatus.ts` (the Worktrees
popup's dirty-status badge, introduced in Y20(a)) should move onto the Rust
engine — both specifically via `vscode-git-graph-rs` `2dd15d2`'s
`status::has_changes` and generally via a purpose-built GGL engine export.

## 1. Why `gg-rs` `2dd15d2` (`status::has_changes`) is NO-GO

- **Contract mismatch:** `WorktreePopup` (`src/webview/worktreeList.ts:169-192,
  340-352`) renders exact bounded counts (`"{0} uncommitted changes"` /
  `"{0}+ uncommitted changes"` up to `MAX_WORKTREE_CHANGES = 20`) across all
  five localization bundles. `gg-rs` `2dd15d2`'s `status::has_changes` is a
  boolean early-exit check that cannot produce counts without changing the UI
  contract.
- **No timeout / cache safety:** `2dd15d2` opens handles through `RepoManager`
  (polluting the LRU=16 cache with every inspected sibling worktree) and has no
  interrupt deadline.

## 2. Current TypeScript / CLI bottlenecks (Option B cleanup)

Inspecting `src/backend/queries/worktreeStatus.ts` and
`src/backend/actions/worktree.ts` revealed three avoidable CLI inefficiencies
that should be fixed in TypeScript regardless of the engine:

1. **Redundant `git worktree list` per sibling (`2K - 1` spawns):**
   `worktreeStatus()` calls `loadWorktrees()` once, then `statusOf()` calls
   `worktreeChanges()`, which calls `listWorktrees()` again for every single
   worktree path. Separating per-worktree status reading eliminates `K - 1`
   redundant spawns immediately.
2. **Wave-chunked concurrency head-of-line blocking:**
   `mapSequential(chunked(paths, 3), ...)` stalls an entire wave of 3 until its
   slowest worktree finishes or times out. Replacing it with `evalPromises`
   (`src/backend/utils/promise.ts`) provides a true sliding concurrency window.
3. **Unkillable `Promise.race` timeouts:**
   `withTimeout` races `simple-git`'s `raw()` against `setTimeout`, leaving
   timed-out `git status` child processes running in the background. Spawning
   via `gitRunner.ts` with `config.gitPath()` and killing the child on timeout
   terminates hung worktree probes cleanly.
4. **Explicit `--untracked-files=normal`:**
   Passing `--untracked-files=normal` aligns CLI behavior with the engine on
   repos with `status.showUntrackedFiles=no` while still collapsing large
   unignored directories (such as `node_modules/`).

## 3. Verdict on a general purpose-built engine implementation: GO (after Option B)

A purpose-built GGL engine export (`worktree_change_summary(path, limit,
timeout_ms) -> { count, truncated }`) is worthwhile — especially on Windows
where spawning `git.exe` per sibling worktree incurs substantial process
overhead (~30–80 ms/spawn) — **provided** all five invariants below hold:

| Invariant | Reason |
| --- | --- |
| **Prerequisite: fix Windows `\\?\` & slash normalization in `worktrees.rs`** | `fs::canonicalize` currently produces `\\?\C:\…` with backslashes on Windows, failing 7 Rust worktree parity tests. Fixing `worktrees.rs` unblocks routing `worktreeStatus.ts`'s top-level listing through `readWorktrees`. |
| **Ephemeral `Repo::open(path)` + `borrow_uncached()`** | Never touch `RepoManager` (prevents 20 sibling worktrees from evicting the 16-slot LRU cache). `Repo::open` enforces `bail_if_untrusted(true)` (`Untrusted:` CLI fallback) and does not walk upward to a parent repo if a worktree directory vanished. Decline bare repos (`git.workdir().is_none()`) with `Unsupported`. |
| **`UntrackedFiles::Collapsed` + accurate bounded count (`limit + 1`)** | Matches `git status --porcelain -z --untracked-files=normal` so unignored directories like `node_modules/` collapse to 1 entry instead of enumerating tens of thousands of files (unlike `status.rs`'s existing `UntrackedFiles::Files`). Deduplicate `TreeIndex` + `IndexWorktree` per path while preserving `deleted_and_untracked` (`git rm --cached` on disk = 2 entries); because total porcelain line count is monotonically non-decreasing as items arrive, stopping once `total > limit` is exact. |
| **Real Rust-side deadline (`should_interrupt`) + `thread_limit = Some(2)`** | `gix`'s status iterator polls `should_interrupt(&AtomicBool)` every ~25 ms (`gix/src/status/iter/mod.rs`). Enforcing `timeout_ms` via an interrupt flag with clean RAII waiter teardown returns `ErrorKind::Cancelled` (mapped directly to `UNKNOWN` in TS without a second CLI retry) so stalled disks cannot hang Tokio threads indefinitely. |
| **Engine concurrency cap = 2 in TypeScript** | `engine/native/node/src/lib.rs` configures `max_blocking_threads(6)`. Capping worktree popup engine probes at 2 concurrent calls leaves 4 blocking threads free for `loadCommits`, `loadBlame`, and `stats`. Keep bare/prunable/unlisted filtering in TypeScript before dispatch. |

## 4. Implementation (done, `2026-12-24`)

Built on branch `feat/worktree-status-engine`. Phase 1, the TypeScript cleanup,
was merged first (`185e3460`). Phase 2 is in engine `2.0.2`.

- **Core:** `engine/native/core/src/status/summary.rs`, tested against
  `git status` in `engine/native/core/tests/worktree_status.rs`. All five
  invariants above hold. The deadline is a closure given to gix's
  `should_interrupt`, so there is no waiter thread to clean up.
- **TypeScript:** `src/backend/engine/worktreeStatus.ts`. The cap of 2 counts
  over all requests, and a slot is free only once the engine's call has ended.
  A worktree that finds no slot goes to Git (`reason=busy`). A second timer,
  500 ms after the engine's own limit, covers a thread stuck in the system.
- **CLI:** `runGitWithTimeout` kills the whole process tree. `child.kill()`
  leaves what Git started running on Windows. The read sets
  `GIT_OPTIONAL_LOCKS=0`, because a killed `git status` leaves `index.lock`.

**Distinct paths can merge, contrary to the table above.** Git also pairs renames
in the working tree: a missing file with one that `git add -N` marked, or with
one that has a conflict. So the scan stops early only above the limit plus the
number of such files.

**Left to Git** (`Unsupported`), because gix answers differently: a sparse
index, `status.renames=copies`, a possible rename in the working tree, a
submodule that Git may ignore, and a change that a clean filter hides. The last
one is a file whose size changed while its filtered content did not
(`nbstripout`): Git prints ` M`, gix nothing.

**Open: symbolic links on Windows.** The clean-filter rule goes by gix's counters
of files that were compared by content and found equal. Windows reports size 0
for a link, so gix compares every link on every scan. Git for Windows also
configures the LFS filter for the whole system. Together, a repository with
links, such as this one (`CLAUDE.md`, `CODEX.md`), always goes to Git. So does a
worktree with files saved without a change, until its index is refreshed. The
answers are right, only the speed is lost. Proposed fix: decline only for a file
that `must_apply_clean_filter()` names and whose size is not the index's.

**Other known gaps:** `status.renameLimit` is not honored, gix can't interrupt a
running filter or a submodule's scan, and `count_changes` (the graph's
Uncommitted row) still has the parity differences listed above.
