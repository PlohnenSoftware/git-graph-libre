---
summary: >-
  Fifth upstream audit (`2026-12-24`) of `neophack/vscode-git-graph-rs`
  (`main` `22fdc23`, `dev` `20598b2`, 0 open PRs) against GGL engine `2.0.1`
  (`gix 1535906`): zero new upstream commits since `2026-12-16`; `LICENSE`
  (`9713a47f`) unchanged and 0/16 Mission markers hit; full audit of all
  remaining unincorporated items on `main` and all 21 non-Gerrit `native/`
  commits on `dev`, with licensing, non-malicious code, and incorporation
  verdicts. Confirmed upstream `GitoxideLabs/gitoxide` `main` (`3f41593f`)
  still calls `map_copy_read_only` in `gix-commitgraph` and `gix-index`.
---

# Upstream engine review (`2026-12-24`)

Audited GGL `main` at `78474f81` (v1.12.5, Rust engine `2.0.1` on
`GitoxideLabs/gitoxide` `main` `1535906`) against a fresh bare clone of
`neophack/vscode-git-graph-rs` and live GitHub API checks on `2026-12-24`.

## Upstream movement, licensing, and Mission check

- **Upstream tips:**
  - `origin/main` is at `22fdc23bab7f0b2b3b913ff277668a8a6f7bfb86`
    (`pushed_at: 2026-12-15T01:51:36Z`, latest tag `v1.0.33` at `cc1d713`) —
    **0 new commits** since the `2026-12-16` audit.
  - `origin/dev` is at `20598b239f001593349c22d5e5915bad95f4c292`
    (`2026-11-24`) — **0 new commits** since the `2026-11-28` audit.
  - Open pull requests on `neophack/vscode-git-graph-rs`: **0** (`[]`).
  - Open issues: **1** (`#28`, `2026-12-23`, "Option to disable data-loss
    confirmation" — UI-only, not engine).
  - Companion repository `neophack/git-graph-studio`: last pushed `2026-12-08`.
- **Root `LICENSE` verification:** Git blob SHA
  `9713a47f7a0c501617be175a5b87bc0f85cdf960` on **both** `main` and `dev`
  (identical to `2026-12-16`). `native/` remains MIT (`Copyright (c) 2026
  penghongxia`) with the standing Gerrit carve-out. `src/`, `web/`, and all
  `gerrit*` paths (`native/core/src/gerrit*`, `native/core/src/read/gerrit*`,
  `native/core/tests/gerrit*`) remain strictly excluded and were not read.
- **Mission one-way license check (`git grep -l`, both `main` and `dev`):**
  **0 matches across all 16 markers** — all 9 standing Mission markers
  (`truncateRefName`, `startRevealHighlight`, `parseGpgsigPresence`,
  `isMissingRemoteRefError`, `hexToOklch`, `createBundleTranslator`,
  `createViewFeatureReporter`, `ngg-reveal-highlight`, `git-graph-libre`) plus
  7 newer post-fork GGL markers (`ggl-blame`, `ggl-diff`, `ggl-core`,
  `ggl-node`, `blameHotspot`, `tabIconPaths`, `multiMerge`).
- **Gitoxide Windows mmap re-check (`2026-12-24`):** Checked
  `GitoxideLabs/gitoxide` `main` (`3f41593f`, `2026-12-23`) directly via GitHub
  API. Both `gix-commitgraph/src/file/init.rs` and `gix-index/src/file/init.rs`
  **still call `map_copy_read_only(&file)`**, so the drafted upstream gitoxide
  PR ([010-gitoxide-pr-draft-windows-readonly-mmap.md](010-gitoxide-pr-draft-windows-readonly-mmap.md))
  remains valid and unmerged upstream.
- **Non-malicious code check:** All inspected non-Gerrit `native/` and
  `Cargo.toml` diffs across `main` (`4950e5b..22fdc23`) and `dev`
  (`b5e0b1d..20598b2`) are pure Rust `gix`/Cargo/N-API/test code with zero
  network I/O, zero subprocess spawning, zero credential/environment
  exfiltration, and zero obfuscation.

## Full comparison table of remaining unincorporated `gg-rs` engine changes

Because `main` and `dev` have not moved since `2026-12-16`, this table audits
every remaining unincorporated non-Gerrit `native/` item across **both**
`main` (leftovers after GGL `2.0.0`/`2.0.1`) and **all 21** non-Gerrit
`native/` commits on `dev` (`d3e3d69..52a3a37`) against GGL engine `2.0.1`.

| Source & branch | Engine change | Status in GGL `2.0.1` | Licensing & clean-room | Non-malicious code | Worth incorporating? |
| --- | --- | --- | --- | --- | --- |
| `53d8bef` (`main`) | Windows commit-limit fix (`#19`): plain read-only `mmap` in `gix-commitgraph` + `gix-index` via vendored `third_party/` crates | `gix-pack` already fixed in GGL (`1535906`); `gix-commitgraph` & `gix-index` still use `map_copy_read_only` in upstream gitoxide `3f41593f` | MIT/Apache-2.0 (`gitoxide`); prefer upstream PR over vendoring | **Yes (clean)** | **Yes, via upstream gitoxide PR — Do NOT vendor.** Submit our drafted PR (`010-gitoxide-pr-draft-windows-readonly-mmap.md`) so GGL picks it up via normal `Cargo.lock` bump. |
| `9d25642`, `fdc4d79`, `172d72f` (`dev`) | `[workspace.lints]` (`unsafe_code = "forbid"` in pure core crates + 5 `clippy::pedantic` lints) and `cargo-deny` CI gate | GGL `engine/Cargo.toml` has no `[workspace.lints]` and no `cargo-deny` check (`ggl-core` already has 0 `.unwrap()`) | Clean Cargo/CI configuration (no code copying needed) | **Yes (clean)** | **Yes — High value, low risk.** Adopt `[workspace.lints]` (`unsafe_code = "forbid"` on `ggl-core`, `ggl-diff`, `ggl-blame`; scoped `allow` on `ggl-node`) and `cargo-deny` (also reinforces license compliance for the ~175 linked crates). |
| `c7c46cc` (`dev`) | Release profile `lto = "fat"` (vs GGL's `lto = "thin"`); drops `ts-rs`/`base64` | GGL uses `lto = "thin"` (no `ts-rs`/`base64` in GGL already) | Clean Cargo profile setting | **Yes (clean)** | **Benchmark first — Medium value.** Upstream measured `-5.0%` Windows `.node` size (`~1.5–2 MB` potential VSIX savings across all 6 shipped binaries). Measure `build:all` compile time and `bench:engines` speed first. |
| `2912c59` (`main`, un-taken knobs) | `status.rs` `thread_limit = Some(2)` and `OBJECT_CACHE_BYTES` `32 MiB -> 1 MiB` | GGL `2.0.0` took `borrow_uncached()`, compact Tokio runtime (6 blocking threads), and normalized LRU=16; left `status` unbounded and object cache at `32 MiB` | MIT (`neophack`); extend `engine/NOTICE.md` if adapted | **Yes (clean)** | **Benchmark first — Do not copy blindly.** Capping `status.rs` `thread_limit` prevents thread oversubscription on large working trees (measure via `bench:engines`); do not shrink `OBJECT_CACHE_BYTES` unless large-repo `ggl-blame` and 150k-commit walks show no regression. |
| `fac1cb9` (`dev`) | Canonical `git_dir` handle keying (1024-entry path memo), 10-minute idle handle eviction, `engineStats` | GGL `2.0.0` has `normalize_repo_key()` + LRU=16 + `ConfigStamp` + `Repo::is_gone()`, no symlink/8.3 dedup and no time-based idle eviction | MIT (`neophack`); extend notices if adapted | **Yes (clean)** | **Conditional / Low-medium priority.** Consider time-based idle eviction if long multi-repo sessions show packfile RSS pressure; preserve `ConfigStamp` and ensure any path memo never bypasses `Repo::is_gone()`. |
| `78794a9`, `35043b4`, `fa87d70`, `52a3a37` (`dev`) | Cooperative cancellation (`Cancel` token, single-mutex `RegistryState` fixing TOCTOU, bounded 64-entry pre-cancelled FIFO) | `ErrorKind::Cancelled` exists in GGL unused; TS drops stale responses by `requestId` without aborting Rust walks | MIT (`neophack`, `neo gg`); extend notices if adapted | **Yes (clean)** | **Defer until measured need.** Clean design after `52a3a37`, but requires N-API ABI additions (`requestId` + `cancel`) and engine version bump. Only build if rapid refreshes on 100k+ repos cause real CPU contention. |
| `2dd15d2` (`main`) | `submodule.rs` (`submodule_tree`) and `status::has_changes` early-exit dirty check | GGL has no Submodule Management UI; graph row needs exact `count_changes`; Worktrees popup dirty badge (`worktreeStatus.ts`) is still CLI-only | MIT (`neophack`); extend notices if adapted | **Yes (clean)** | **No for `submodule_tree` and `has_changes` (NO-GO — boolean cannot satisfy GGL's bounded count UI).** Instead build GGL's own `worktree_change_summary` after TS Option B cleanup; see [030-worktree-status-engine-assessment.md](030-worktree-status-engine-assessment.md). |
| `974255c`, `52a3a37` (`dev`) | Full-history topological `--date-order` (`walk_date_order_window`) + duplicate-tip dedup | GGL keeps windowed `date` walk (1 ms vs 614 ms / 81 MB on 150k commits) | MIT (`neophack`, `neo gg`) | **Yes (clean)** | **No as written.** Regresses cold open massively on large repos. Keep skewed-clock side-branch parity on backlog until commit-graph generation-number bounding is implemented. |
| `27fc59d`, `fac1cb9` (`dev`) | 64 MiB byte-budgeted incremental traversal cache + Criterion benches | GGL has windowed `date` walk and end-to-end `pnpm run bench:engines` | MIT (`neophack`) | **Yes (clean)** | **No for cache; Criterion unnecessary.** High invalidation complexity (worktrees, shallow, replace refs, stashes, author-date ineligible) for minimal gain over GGL's current path. |
| `d3ec237` (`main`) | Parallel direct-blob `diff::line_counts` bypassing `gix::diff::blob::Platform` | **Superseded** by GGL `2.0.0`'s own parallel `line_counts` (`070225d6`/`7c2af64c`) | MIT (`neophack`) | **Yes (clean)** | **No — GGL's version is strictly better.** GGL preserves `.gitattributes`, gitlink type changes, `byte_lines` numstat parity, and header-first `core.bigFileThreshold`. |
| `fa87d70`, `52a3a37` (`dev`, read hardening) | `search` ref-error propagation, `blob::file` 100 MiB cap + path escape guard, `annotate_refs` `strip_prefix`, `prepare_author_patterns`, `index_file_bytes` staged submodule | **Already covered (or stronger) in GGL `2.0.1`:** `search.rs` uses `read_refs(...)?`; `file_read.rs` enforces 64 MiB + stream `take(limit + 1)` + component allowlist; `graph.rs:373` uses `strip_prefix`; `blob::index_file` handles submodules | MIT (`neophack`, `neo gg`) | **Yes (clean)** | **No — Already covered in GGL.** (One small local follow-up spotted while checking: `search.rs:169` still passes raw `authors` to `log::commit_matches_author` per commit; pre-preparing author patterns inside `Scan` is a tiny clean GGL-side micro-optimization.) |
| `3251806`, `585301e`, `ad7567f`, `72ceb19`, `0b42ea1`, `9269a10`, `9f31258`, `473dfd5`, `1307be8`, `b586079`, `d3e3d69` (`dev`) | Single JSON request protocol + `ts-rs`, N-API 3 2-slot `unsafe` worker gate, `read/`+`model/` reorg, protocol/Gerrit fuzzers, musl/armhf selector, `gix 0.87 -> 0.90` | GGL targets VS Code 1.98+ (N-API 4 + Tokio `spawn_blocking`), uses per-export optionality (`ggl-diff`, `ggl-blame`, `reflog`, `worktrees`, `stats`), ships 1 universal Linux binary/arch (`elf.mjs`), and runs `gix 0.91` (`1535906`) | MIT (`neophack`); fuzz target `gerrit_meta.rs` excluded | **Yes (clean)** (non-Gerrit paths inspected) | **No — Architecturally incompatible or superseded.** |

## Relative priority against GGL's own engine backlog

Almost every remaining item on `gg-rs` is lower priority than GGL's own open
engine defects and roadmap items (see Near-Term Work Order and
[300-engine-gaps-recent-features-and-architecture.md](../300-engine-gaps-recent-features-and-architecture.md)):

1. **Windows main-worktree `\\?\C:\…` verbatim path bug** (`worktrees.rs`,
   failing 7 Rust parity tests on Windows since W03 — small fix, takes engine
   `2.0.2`).
2. **`ggl-blame` multi-path merge-rename bug** (same bug gitoxide fixed in
   `5913828f2`, affects `2.0.0` and `2.0.1` — `300-engine-gaps`, §2).
3. **Upstream `GitoxideLabs/gitoxide` PR for Windows read-only mmap** in
   `gix-commitgraph` and `gix-index` (`010-gitoxide-pr-draft-windows-readonly-mmap.md`,
   still unfixed in gitoxide `3f41593f`).
4. **Workspace lints (`unsafe_code = "forbid"` + pedantic clippy subset) and
   `cargo-deny`** (from `9d25642` above — cheap, permanent quality + license
   guardrail, plus generating `THIRD-PARTY-RUST.html`).
5. **SHA-256 repository support** (`gix` `"sha256"` feature + `search.rs`
   `4..=64` + `repository.rs` `open_error` classification) and **Reflog engine
   completeness** (`find_header`, missing-object skip, `grep`/entry-states).
6. **Optional quick benchmarks:** `lto = "fat"` (`c7c46cc`) and
   `status.rs` `thread_limit = Some(2)` (`2912c59`) via `pnpm run bench:engines`.

## Verification record

- Bare-cloned `https://github.com/neophack/vscode-git-graph-rs.git` into the
  session scratch directory; checked `gh api repos/neophack/vscode-git-graph-rs`
  (`pushed_at: 2026-12-15T01:51:36Z`), branches (`main` `22fdc23`, `dev`
  `20598b2`), open PRs (`0`), open issues (`#28`), and `neophack/git-graph-studio`
  (`pushed_at: 2026-12-08`).
- Verified unchanged `LICENSE` blob (`9713a47f7a0c501617be175a5b87bc0f85cdf960`)
  and `0/16` Mission marker hits on both `main` and `dev`.
- Inspected non-Gerrit `native/` and `Cargo.toml` diffs across `4950e5b..main`
  and `main..dev` against GGL `78474f81` (`engine/Cargo.toml`,
  `engine/native/core/Cargo.toml`, `engine/native/node/Cargo.toml`,
  `repository.rs`, `status.rs`, `graph.rs`, `search.rs`).
- Checked `GitoxideLabs/gitoxide` `main` (`3f41593f`) `gix-commitgraph` and
  `gix-index` `init.rs` via GitHub API: both still use `map_copy_read_only`.
- No Rust or TypeScript code was modified by this audit.
