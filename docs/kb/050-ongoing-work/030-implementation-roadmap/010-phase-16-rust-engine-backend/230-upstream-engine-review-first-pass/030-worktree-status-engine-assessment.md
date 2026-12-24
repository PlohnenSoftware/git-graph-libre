---
summary: >-
  Architectural assessment (`2026-12-24`) of moving `worktreeStatus.ts` (the
  Worktrees popup's uncommitted-changes badge) onto the Rust engine: why
  `gg-rs` `2dd15d2`'s boolean `status::has_changes` is NO-GO for GGL's
  exact-count UI contract, why a purpose-built GGL engine export
  (`worktree_change_summary`) IS worthwhile after TypeScript Option B cleanup,
  and the five concrete design invariants required (ephemeral `Repo::open`,
  `UntrackedFiles::Collapsed`, Rust-side `should_interrupt` deadline,
  bounded `thread_limit`, and TS concurrency cap of 2).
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

## 4. Implementation tracking

- Assigned to headless Claude Code (`claude-opus-5-6`, `--effort max`) on
  branch `feat/worktree-status-engine` (`Phase 1` TypeScript Option B cleanup,
  followed by `Phase 2` Rust engine implementation + Windows `worktrees.rs`
  fix + cross-backend parity tests), handed off via pull request.
