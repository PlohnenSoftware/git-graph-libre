---
summary: >-
  F4-09: plain revision blame through the Rust engine, with the CLI as
  reference and fallback. Deferred `2026-11-23` (stock `gix` blame was
  1.3–2.2× slower than `git blame`), then done `2026-11-28` through
  `ggl-blame`, an in-tree fork of `gix-blame` with tail-trim parity,
  persistent line interning and changed-path Bloom filters: 0 mismatching
  lines against `git blame` on eight files, 0.85–1.67× its speed, and
  1.27–1.81× after the `2026-11-29` follow-up (opt-level 3 hot crates,
  multi-entry token and blob caches, no object cache, indexed overlap pass,
  a 16 MiB pack cache). An optional `loadBlame` export (no engine version
  bump), clean declines, and cross-backend parity tests.
---

# F4-09 — Optional: Rust engine blame read with parity tests

Status: done (`2026-11-28`), on `main` after release 1.11.0, through
`ggl-blame` rather than stock `gix` blame (Report, below). It had been
deferred on `2026-11-23`: BQ8's profiling found no speedup, since `gix` blame
was slower than `git blame` on every file measured (below).

**BQ8 profiling (`2026-11-23`, integrator).** Wall-clock time of
`git blame --porcelain -- <file>` (Git `2.56.1`, process start included)
against `gix blame <file>` built `--release` with `max-pure` from the engine's
own pin (gitoxide `f06f106`, the `Cargo.lock` source), same machine, warm
cache:

| Repository (commits) | File (lines) | `git blame` | `gix blame` |
| --- | --- | --- | --- |
| git.git (82,443) | `diff.c` (7,860) | 612 ms | 1,012 ms |
| git.git | `sequencer.c` (7,089) | 524 ms | 738 ms |
| git.git | `builtin/blame.c` (1,334) | 251 ms | 434 ms |
| git.git | `refs/files-backend.c` (4,116) | 315 ms | 400 ms |
| this repository (1,504) | `src/webview/main.ts` (9,212) | 84 ms | 140 ms |
| this repository | `src/extension/messageHandler.ts` (1,479) | 10 ms | 22 ms |

`gix` is 1.3–2.2 times slower in every case, so an engine read would make the
Blame tab slower, and BQ8's condition ("profiling on large files confirms a
meaningful speedup") is not met. A gitoxide checkout one month older
(`abdfc45`) measured the same within 5 %. The `git blame` side also already
handles `-M`, `-C`, `--contents -` and ignore-revs, which `gix` would decline.

Needs: F4-01

Model: Claude Sonnet (cheapest first; escalate one step on failure)

Read first: `AGENTS.md`; `docs/kb/README.md` in full and every *always read*
section; Multi-agent releases (Rules); the Blame view overview
(`070-history/240-blame-view.md`) for `BQ8`; "Blame view"
(`060-future-work/040-git-graph-plus-features-research-and-plan/040-blame-view.md`),
section 3; Phase 16 invariants, design rules, and non-goals
(`docs/kb/050-ongoing-work/030-implementation-roadmap/010-phase-16-rust-engine-backend/`);
and `src/backend/engine/reflog.ts` + `engine/native/core/src/reflog.rs` as the
exact template for an optional engine read.

Rules for every slice: implement from `gix` documentation and this project's
own patterns; never copy third-party code. Tests ship with behavior, using
real-Git fixtures in temporary directories only. Strict Biome on touched
TypeScript files, full Rust arm (`engine:fmt`, `engine:lint`, `engine:check`,
`engine:test`, `engine:build:release`, `engine:smoke`), no `var`, American
English, no new telemetry events or declarations. Do not bump versions or edit
`CHANGELOG.md`, `README.md`, or `NOTICE.md`; the integrator does. Report
Sonar: integrator.

## Touch

`engine/native/core/Cargo.toml` and `engine/Cargo.lock` (only if `gix` `0.90`
exposes a compatible `blame` / `gix-blame` feature without breaking existing
features — verify first; if `gix` `0.90` lacks the needed blame support or
introduces unacceptable compile/binary bloat, stop and report); new
`engine/native/core/src/blame.rs`; `engine/native/core/src/{lib,api,types}.rs`;
`engine/native/napi/src/lib.rs` (optional `loadBlame` export — do not bump
the engine protocol version so older binaries continue to fall back cleanly);
`src/backend/engine/addon.ts` (declare optional `loadBlame?`); new
`src/backend/engine/blame.ts` (`readBlame` engine-first wrapper mirroring
`src/backend/engine/reflog.ts`); new `tests/backend/engine/blameParity.test.ts`;
this slice file's Status and Report. Do **not** touch `src/webview/*`,
`l10n/*`, `package.json`, or `src/extension/messageHandler.ts` so this slice
can run cleanly beside UI slices (assembly wiring follows in `F4-08` or a
tiny `F4-09F` follow-up, exactly like `F1-09` / `F1-09F`).

## Task and acceptance

- **Profiling gate (before editing Rust):**
  - Benchmark `loadBlame` (`F4-01`) on `src/webview/main.ts` (~9,200 lines)
    and two medium files in this repository; record p50/p95 CLI timings in the
    Report. Proceed only if the CLI latency shows a real opportunity for an
    in-process speedup.
- **Engine design rules (Phase 16):**
  - Map engine results into `F4-01`'s exact `GitBlameResult` shape.
  - CLI (`loadBlame`) remains the reference and default fallback.
  - Decline (`Unsupported`) back to CLI whenever:
    - `backend() !== "auto"` or `!isVerified(repo)`
    - working-tree blame (`rev === null`) or unsaved buffer (`contents !== undefined`)
    - `-w` (if `gix-blame` differs on whitespace), `-M`, `-C`,
      `ignoreRevsFile`, or `ignoreRevs` are active
    - shallow clones, replace refs, submodules/gitlinks, binary/oversized
      files, or any case where `gix` could diverge from Git's blame output.
  - Release repository handles cleanly per handle-lifetime rules (no leaks).
  - Log route via `logBackendRoute("loadBlame", "backend=engine" | "backend=cli reason=...")`.
- **Cross-backend parity tests (`tests/backend/engine/blameParity.test.ts`):**
  - Compare `readBlame` (engine) vs `loadBlame` (CLI) hunk-for-hunk and
    line-for-line across real-Git temporary fixtures: linear history, merges,
    renames, root/boundary commit, non-ASCII paths and commit messages, empty
    file, linked worktree, and bare repository.
  - Verify every declined option (`rev === null`, `-M`, `-C`, `--contents`,
    `--ignore-rev`, unverified repo, `git-cli` setting) routes cleanly to CLI
    with identical output.
  - Record before/after benchmark numbers (CLI vs release-build engine) on
    this repository in the Report.

Run focused checks (full Rust arm: `pnpm run engine:fmt`, `pnpm run engine:lint`,
`pnpm run engine:check`, `pnpm run engine:test`, `pnpm run engine:build:release`,
`pnpm run engine:smoke`; plus `npx biome check --config-path biome.strict.jsonc --error-on-warnings`
on touched TS files, `pnpm run typecheck`,
`npx vitest run --project backend tests/backend/engine/blameParity.test.ts`,
and `node ./docs/kb/housekeeping.mjs --check`) and record each command and
result. Claim and changes are separate signed commits; never push.

## Report

**Done `2026-11-28` (maintainer's request; Gemini 4 Neon via `agy`, gated
and committed by Claude Opus 5.5).** The maintainer chose to fork rather
than wait for upstream: "copy over gix-blame to here; rename it to ggl-blame
and then apply fixes". The slice spec above (stock `gix` blame, no version
changes) is superseded where it differs.

- **`ggl-blame` (`engine/native/blame/`).** A workspace crate derived from
  `gix-blame` `0.21.0` at gitoxide `55b8042`, which is `MIT OR Apache-2.0`.
  Its license texts are kept beside it, and the provenance is in
  `NOTICE.md` and `engine/NOTICE.md`. The changes are the fixes the engine
  gaps audit measured ("Engine gaps: recent features and architecture",
  Blame view):
  - the 1 KiB common-tail trim for Myers as well as Histogram, matching
    Git's `xdi_diff()`, which fixes the 25 mismatching lines;
  - a persistent arena line interner, reused across commits (`file/arena.rs`);
  - a single linear `process_changes` pass;
  - a directory-tree lookup cache;
  - `previous` and `boundary` tracking for the porcelain shape;
  - a clean-room commit-graph `BIDX`/`BDAT` changed-path Bloom filter
    reader (`bloom.rs`) for single and split chains.

  Its dependencies are inherited from `[workspace.dependencies]` in
  `engine/Cargo.toml`, so one Dependabot bump of gitoxide moves `gix` and
  the sub-crates together.
- **Engine read.** `engine/native/core/src/blame.rs` (`load_blame`) and an
  optional `loadBlame` N-API export map the result into F4-01's
  `GitBlameResult`. It declines (`Unsupported`) for shallow clones, replace
  refs, `blame.ignoreRevsFile`/`blame.showRoot`, non-blob targets, non-UTF-8
  blobs or paths, unverified commit encodings, textconv, and unresolvable
  revisions. `Repo::borrow()` now also installs a 96 MiB
  `MemoryCappedHashmap` pack-delta cache (`pack-cache-lru-dynamic`, Git's
  `core.deltaBaseCacheLimit` default) on every borrowed handle. That cache
  serves every engine read, not only blame.
- **TypeScript.** `src/backend/engine/blame.ts` (`readBlame`) is engine-first
  under `backend: "auto"` and a Git-verified repository. Working-tree blame,
  `contents`, `-w`/`-M`/`-C` and ignore-revs go to the CLI, and so does a
  missing, throwing or malformed engine answer. Each route is logged with
  `logBackendRoute("loadBlame", …)`. `createBlameSource` calls it.
  `EXPECTED_ENGINE_VERSION` stays `1.0.33`, because an older binary without
  `loadBlame` falls back to the CLI.
- **Parity.** `tests/backend/engine/blameParity.test.ts` compares the engine
  with the CLI on real-Git fixtures: HEAD, branches, revision expressions,
  folded paths, merges, renames and parent rewinds, single and split Bloom
  chains, non-ASCII paths and messages, mailmap, and empty, binary,
  too-large, unborn, bare and linked-worktree cases. It also checks every
  decline.
- **Benchmark (`2026-11-28`, release addon of the committed code).** Median
  of three warm runs with `JSON.parse` included, against
  `git blame --porcelain HEAD -- <file>`. Every blamed line matched Git's
  commit.

| Repository | File (lines) | `git blame` | engine | Speed |
| --- | --- | ---: | ---: | ---: |
| this repository (Bloom) | `src/webview/main.ts` (10,120) | 116.3 ms | 98.8 ms | 1.18× |
| this repository | `src/extension/messageHandler.ts` (1,756) | 15.6 ms | 15.7 ms | 0.99× |
| this repository | `src/extension/commandManager.ts` (994) | 7.9 ms | 6.6 ms | 1.19× |
| this repository | `src/backend/queries/blame.ts` (713) | 3.9 ms | 2.3 ms | 1.67× |
| git.git (no Bloom) | `diff.c` (7,860) | 630.1 ms | 711.4 ms | 0.89× |
| git.git | `sequencer.c` (7,089) | 557.5 ms | 528.0 ms | 1.06× |
| git.git | `builtin/blame.c` (1,334) | 239.3 ms | 282.3 ms | 0.85× |
| git.git | `refs/files-backend.c` (4,116) | 309.6 ms | 261.2 ms | 1.19× |

In this repository, whose commit-graph has Bloom filters, the engine is as
fast as `git blame` or faster. On git.git, which has none, it is mixed:
`diff.c` and `builtin/blame.c` are 11–15 % slower than `git blame`. The
audit's scratch prototype matched `git blame` on `diff.c` (642.8 ms against
646.8 ms), so the integrated build has ground to recover there. Open: that
gap on Bloom-less repositories, and the upstream gitoxide pull requests
(PR 1 and PR 2 in the audit), which would let `ggl-blame` shrink back
toward stock `gix-blame`.
- **SonarQube.** The gate is `OK` after the GGL-written functions were split
  under the cognitive-complexity limit (`bloom.rs`, `arena.rs`,
  `process_changes_linear`, `find_blob_entry_cached`, `Mailmap::load`, and
  the payload parser in `blame.ts`). Two complexity findings remain open on
  purpose: `process_change` (`file/mod.rs`) and `file()`
  (`file/function.rs`, 221). Both are gix-blame's own structure. Splitting
  them would move the fork away from upstream just as the plan is to
  upstream the fixes and shrink back toward stock `gix-blame`.
  **Superseded `2026-11-29`:** the maintainer will not send these fixes
  upstream, because that needs upstream discussions ("i wont do these prs
  because it requires opening discussions"). So `ggl-blame` is a fork that
  is meant to diverge. Both functions were split up for SonarQube (below).

**Follow-up (`2026-11-29`), after studying Git's own blame.** A research
agent profiled `ggl-blame` with `std::time` counters and an instrumented
scratch build of Git, read only for ideas (Git is GPL-2.0-only; nothing
was copied). It found where the time goes. On `diff.c`, Git spends 201 ms
in path-limited tree diffs and 311 ms hashing both files' lines for every
diff. It reads 1,622 blobs at about 15 µs each, its Myers search takes
11 ms, and passing blame chunks takes 2.5 ms. It caches nothing across
diffs and walks every commit. `ggl-blame` lost time in five places, all
fixed, with every function kept under SonarQube's complexity limit:

- **Build profile.** The workspace's opt-level `"s"` also covered the hot
  path. Fourteen crates now build at opt-level 3 (`engine/Cargo.toml`):
  `ggl-blame`, `ggl-core`, `gix-imara-diff`, `gix-diff`, `gix-object`,
  `gix-pack`, `gix-odb`, `gix-hash`, `gix-revwalk`, `gix-commitgraph`,
  `zlib-rs`, `hashbrown`, `foldhash` and `memchr`. They are 12–17 %
  faster on long histories, and the addon grows from 5.44 to 5.76 MB.
- **Object cache.** gix's 32 MiB object cache made each read about 30 %
  slower in a walk that reads each object about once. `read_blame`
  switches it off on its own handle only.
- **Token cache.** The token cache had one slot, so on `diff.c` 1,078 of
  1,775 diffs re-tokenized the newer blob. It is now `OidLru`
  (`file/lru.rs`), an oldest-first cache capped at 2^18 tokens.
- **Blob reads.** Every diff read both blobs through the gix-diff
  Platform: 3,550 reads where Git does 1,622. `BlobReader`
  (`file/function.rs`) now sends only the first diff of each (path,
  previous path) pair through the Platform. Later diffs read from a
  16 MiB blob cache or the object database. A blob that fails the content
  checks (a NUL byte in the first 8,000 bytes, or larger than
  `core.bigFileThreshold`) goes back through the Platform for that diff.
  This is exact because gix reads attributes once per request, from the
  current index. A `.gitattributes` that changes across history therefore
  cannot change the outcome, and a text diff driver still lets NUL bytes
  through (`engine/native/core/tests/blame_attributes.rs`).
- **Overlap fallback.** The fallback replayed every change for each
  overlapping hunk, O(hunks × changes), and it ran in 574 of 1,775 calls.
  `ChangeIndex` (`file/mod.rs`) now binary-searches the first change that
  can touch a hunk, carrying the offset accumulated so far.

Two optional micro-fixes were tried and dropped. A `memmem` tree-entry
scan can be fooled by names that contain the target. A fast path inside
unchanged ranges had nothing left to save.

Interleaved medians of 9 runs, release addon, 0 mismatching lines:

| Repository | File (lines) | before | after | `git blame` | Speed vs Git |
| --- | --- | ---: | ---: | ---: | ---: |
| git.git (no Bloom) | `diff.c` (7,860) | 716.0 ms | 436.0 ms | 650.5 ms | 1.49× |
| git.git | `sequencer.c` (7,089) | 529.6 ms | 327.7 ms | 575.9 ms | 1.76× |
| git.git | `builtin/blame.c` (1,334) | 282.7 ms | 191.4 ms | 247.5 ms | 1.29× |
| git.git | `refs/files-backend.c` (4,116) | 274.6 ms | 178.2 ms | 323.1 ms | 1.81× |
| this repository (Bloom) | `src/webview/main.ts` (10,120) | 89.1 ms | 69.9 ms | 122.5 ms | 1.75× |
| this repository | `src/extension/messageHandler.ts` (1,756) | 15.1 ms | 12.8 ms | 16.3 ms | 1.27× |
| this repository | `src/extension/commandManager.ts` (994) | 6.9 ms | 6.1 ms | 8.2 ms | 1.34× |
| this repository | `src/backend/queries/blame.ts` (713) | 2.7 ms | 2.6 ms | 4.1 ms | 1.58× |

Peak RSS for one git.git `diff.c` blame fell from 300 to 249 MB.

- **Adversarial check.** An independent reviewer found no regression
  against the `2026-11-28` build and no mismatch with `git blame` in any
  case the engine did not decline. Its coverage:
  - about 300 fuzzed histories: merges, branches, renames back and forth,
    duplicate-heavy and 24,000-line files, CRLF, missing final newlines,
    blames at older revisions;
  - a 200,000-case property test of `ChangeIndex`;
  - 58 hand-built cases, including `.gitattributes` flipping between
    text, binary and `-diff` (16 declined, the same as before);
  - 40 files sampled from git.git.
- **SonarQube.** `file()` became `BlameWalk`, a struct with about twenty
  short methods. `process_change` became `HunkPass`. The four older
  findings in `ggl-core` (`refs.rs` `read_refs` and `read_remote_refs`,
  `log.rs` `rewrite_parents`, `search.rs` `search_commits`) were split the
  same way. The project now has no rust:S3776 finding. The gate is `OK`
  with 0 new issues.
- **What remains is in gitoxide.** gix-pack caches only the final object of
  a delta chain, never the full or intermediate bases. Each blob read
  therefore costs about 50 µs where Git pays about 15, roughly 50 ms on
  `diff.c`. Only a gitoxide change can fix that, and the maintainer will
  not open one, so it is recorded here as a known limit.
- **Behavior already different from Git, unchanged here.** `git blame`
  applies textconv by default. The engine declines when a textconv driver
  is active, so the CLI answers those files.
