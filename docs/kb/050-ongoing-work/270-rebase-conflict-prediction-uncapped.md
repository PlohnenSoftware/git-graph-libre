---
summary: >-
  Implementation plan (`2027-01-02`, ready to build) for lifting the 20-commit
  rebase conflict-prediction cap in two slices: RP1 switches CLI prediction to
  one streaming `git merge-tree --stdin` process with a scratch object folder,
  cancellation, and uncapped replay (measured 359.6 ms for 200 commits on
  Windows, ~1.8 ms/commit); RP2 adds an in-process Rust engine path over
  `gix-merge` (`with_object_memory()`) with decline guards and cross-backend
  parity, keeping RP1 as the exact Git fallback.
---

# Rebase conflict prediction: uncapped CLI streaming and Rust engine (`2027-01-02`)

Status: planned (`2027-01-02`), ready to implement next.

## Why

Both the plain Rebase dialog (`OI5`) and the Interactive Rebase editor (`F2-08`)
cap conflict prediction at 20 commits (`DEFAULT_PREDICTION_PROBE_LIMIT = 20` in
`src/backend/queries/rebasePrediction.ts`), and `ggl conflicts --operation rebase`
uses the same cap (`REBASE_STEP_LIMIT = 20` in `src/agent/commands/conflicts.ts`).
On a longer branch — for example rebasing 231 commits — the user sees:

```text
Prediction: no conflicts predicted in the first 20 of 231 commits (capped)
```

The cap exists only because `predictRebaseConflicts()` currently spawns **one
separate `git merge-tree` child process per commit**, sequentially:

- On Windows, each `git.exe` spawn costs ~50–80 ms, so 20 commits takes ~1–2 s
  and 231 commits would take ~15–20 s.
- No `AbortSignal` / cancellation is wired into `predictRebaseConflicts()`, so
  reordering a row in the interactive editor or closing the Rebase dialog leaves
  older prediction runs spinning in the background.
- On the normal (non-proposed) path, every `git merge-tree --write-tree` step
  writes loose tree objects directly into `.git/objects/`, which stay until the
  next `git gc`.

## Measured baseline (`2027-01-02`, Windows)

Benchmarked on this repository (`HEAD~200..HEAD`, 200 real commits) against a
temporary `GIT_OBJECT_DIRECTORY` (zero writes to `.git/objects/`):

- **Single streaming process** (`git -c core.quotePath=false merge-tree
  --write-tree --stdin -z --name-only --no-messages`): **200/200 commits in
  359.6 ms** (~1.8 ms/commit).
- Confirmed that `git merge-tree --stdin` flushes each result immediately on
  stdout, so step `i`'s output tree OID can be fed straight into step `i + 1`
  over stdin of the **same** process.

## Verified `git merge-tree --stdin -z` wire format

Tested on real Git (`2027-01-02`) with both clean and multi-file conflicting
merges:

```text
Input line:      <merge-base> -- <accumulated-tree> <commit>\n
Clean record:    1\0<tree-oid>\0\0
Conflict record: 0\0<tree-oid>\0<file-1>\0<file-2>\0\0
```

**Critical trap:** the status token is **inverted** relative to non-`--stdin`
exit codes!

- Standalone `git merge-tree`: exit `0` = clean, exit `1` = conflict.
- Streaming `git merge-tree --stdin`: record status `"1"` = clean, `"0"` =
  conflict (and the process itself exits `0` at EOF).
- Every record — clean or conflicted — is terminated by `\0\0`.
- Passing a tree OID as `<merge-base>` and `<accumulated-tree>` requires Git
  2.45+, which is already the minimum enforced by `supportsMergeTreeMergeBase`.

## Two-slice plan

Implement **RP1 first**, then **RP2** on top of it. RP1 lifts the cap
immediately with 100% Git `merge-ort` accuracy and becomes the fast CLI fallback
that RP2 relies on.

---

### Slice RP1 — Uncapped streaming CLI (`git merge-tree --stdin`) + cancellation

**Goal:** Remove the 20-commit cap for normal rebases by streaming all steps
through one `git merge-tree --stdin` process with a scratch object directory and
cancellation on supersede/close.

#### Scope & changes

1. **Streaming runner in `src/backend/queries/rebasePrediction.ts`:**
   - Replace per-commit `spawnMergeTree` / `probeSingleStep` with a single
     streaming `git merge-tree --write-tree --stdin -z --name-only --no-messages`
     session.
   - Parse `\0\0`-delimited records (`"1"` clean → feed returned `treeOid` as the
     next line's `<accumulated-tree>`; `"0"` conflict → close stdin and stop
     immediately with the conflicted commit hash and deduplicated file list).
   - Always use a temporary `GIT_OBJECT_DIRECTORY` +
     `GIT_ALTERNATE_OBJECT_DIRECTORIES` (reusing the existing `withScratchMergeTree`
     pattern) for **both** user plans and proposed plans so replaying 200+
     commits never writes orphan loose trees into `.git/objects/`. Keep
     `merge.renormalize=false` and merge-driver refusal scoped to `hardenedGit`
     (proposed plans) so user plans still match the user's own Git behavior.
   - Enforce a bounded total output cap (`MAX_OUTPUT_BYTES`) and a **wall-clock
     time budget** (default `15_000` ms) so a pathological 10,000-commit
     `--root` rebase cannot run forever; hitting the time budget (or an explicit
     caller `probeLimit`) cleanly kills the child process and returns
     `status: "capped"` with `probedCount` / `totalSteps`.
   - Remove the 20-commit default cap: `DEFAULT_PREDICTION_PROBE_LIMIT` is
     replaced by uncapped replay (bounded by the wall-clock time budget, or an
     optional explicit `probeLimit` for tests/callers).
2. **Cancellation from UI and host (`src/extension/messageHandler.ts`,
   `src/backend/queries/rebaseReplay.ts`, `src/extension/agentTools/proposals.ts`,
   `src/webview/rebaseEditor/prediction.ts`):**
   - Add optional `signal?: AbortSignal` to `RebasePredictionInput` and
     `PlainRebasePredictionInput`.
   - In `messageHandler.ts`, track one `AbortController` per active prediction
     slot (`rebasePrediction` and `rebaseDialogPrediction`): when a new request
     arrives (e.g., user drags another row or changes the rebase target) or a
     cancel/close message arrives (or the panel disposes), abort the previous
     controller, immediately killing the running `git merge-tree --stdin`
     process and cleaning up its scratch directory.
   - Check `src/webview/rebaseEditor/prediction.ts` (`destroy()`) and
     `src/webview/main.ts` (Rebase dialog close / checkbox toggle) so closing
     the dialog cancels any in-flight host prediction rather than only ignoring
     its late reply.
3. **Agent `ggl conflicts --operation rebase` (`src/agent/commands/conflicts.ts`,
   `src/agent/mergeTree.ts`):**
   - Reuse the `--stdin` streaming helper inside `withScratchObjects` so
     `ggl conflicts <rev> --operation rebase` also runs in one `git` process and
     drops the `REBASE_STEP_LIMIT = 20` cap (bounded instead by the agent's
     existing command time budget, reporting `status: "capped"` only when the
     time budget or an explicit cap is hit).
   - Update `README.md` (`conflicts <revision>` bullet, which currently says
     "replays at most 20 commits").
4. **UI & l10n (`src/backend/types/queries.types.ts`, `l10n/bundle.l10n*.json`):**
   - Keep `status: "capped"` and `rebase.predictionCapped` intact for runs that
     hit the time budget or an explicit `probeLimit` (no localization churn
     needed unless copy changes).
   - Update `probeLimit` in `GitRebasePredictionResult` to `number | null` (or
     keep the actual cap / `totalSteps` semantics clean and pinned by tests).

#### Traps to watch in RP1

- **Windows temp-dir cleanup:** keep `fs.rmSync(scratch, { recursive: true,
  force: true, maxRetries: 5 })` **after** the child process `close` event
  resolves, never before, because Windows locks pack/loose files while `git.exe`
  is still exiting.
- **Broken pipe / early conflict / bad OID:** if `git merge-tree --stdin` exits
  early with a fatal error (bad hash, missing object, exit 128/129), handle
  `EPIPE` on `child.stdin` cleanly and surface stderr as `status: "error"` (or
  `"unavailable"` on exit 129).
- **Large ranges in `readFirstParents`:** `git log --no-walk=unsorted ... <hashes>`
  can hit Windows' 32 KiB command-line limit above ~500 hashes — pass the hashes
  on `--stdin` when `uniqueHashes.length > 100` (same pattern already used by
  `loadCommits.ts` from slice U1).
- **Partial stdout chunks:** a single `data` event can split mid-OID or hold
  multiple `\0\0` records; buffer as `Buffer` chunks (or UTF-8 decoder) and loop
  on `\0\0` boundaries.
- **Non-ASCII paths:** keep `-c core.quotePath=false` and decode UTF-8 from
  raw `Buffer` boundaries (not `chunk.toString("utf8")` per chunk, which can
  split multi-byte UTF-8 characters across chunk boundaries!).

#### Tests & acceptance for RP1

- `tests/backend/queries/rebasePrediction.test.ts`:
  - Unit tests for `--stdin -z` framing parser (clean `"1"`, single/multi-file
    conflict `"0"`, non-ASCII paths, split multi-byte UTF-8 chunks, malformed
    records).
  - Real-Git tests: 30+ commit clean rebase (no longer capped!), conflict at
    commit 25+ (caught and named accurately!), explicit small `probeLimit` still
    returns `"capped"`, `AbortSignal` aborts cleanly and cleans up the scratch
    object directory, zero new objects written to `.git/objects/`, >100 commits
    using `readFirstParents` `--stdin` path.
- `tests/backend/queries/rebaseReplay.test.ts` &
  `tests/backend/agent/conflicts.test.ts`: >20 commit rebase completes uncapped
  and matches real `git rebase`.
- `tests/backend/extension/rebaseEditorHandler.test.ts`: superseding request
  aborts the prior signal.
- `tests/webview/rebaseEditor/prediction.test.ts` & `view.test.ts`: dialog
  close / destroy emits cancel and ignores stale replies.

---

### Slice RP2 — Rust engine `gix-merge` path + cross-backend parity

**Goal:** Run rebase conflict prediction entirely in-process inside the Rust
engine (`gix-merge` + `with_object_memory()`) for sub-100 ms live feedback while
editing large interactive rebases and to unlock prediction on Git < 2.45, while
falling back cleanly to RP1's `git merge-tree --stdin` for any unsupported
repository feature.

#### Scope & changes

1. **Cargo feature & binary-size check (`engine/native/core/Cargo.toml`):**
   - Add `"merge"` to `gix` features (pulls in `gix-merge`; `blob-diff`,
     `attributes`, `gix-worktree`, `gix-filter`, `gix-diff`, `gix-object` are
     already linked).
   - Measure Windows & Linux release addon size delta before committing.
2. **Core implementation (`engine/native/core/src/rebase_predict.rs`):**
   - Clone a thread-local `gix::Repository` from `Repo::borrow()` and call
     **`repo.with_object_memory()`** so every intermediate merged tree and blob
     stays strictly in RAM (**zero disk writes**).
   - Call `gix_merge::tree(...)` directly in a loop over non-dropped entries,
     allocating `diff_resource_cache_for_tree_diff()` and
     `merge_resource_cache(...)` **once** and reusing them across every step.
   - For each step: resolve the commit's first-parent tree (or empty tree for a
     root commit, honoring `Shallow::of(&git)`), merge
     `(ancestor_tree, accumulated_tree, commit_tree)`, check
     `stop: &AtomicBool` before each step (returning `Error::cancelled()`),
     and stop at the first step with unresolved conflicts (collecting sorted,
     deduplicated conflicted paths matching `git merge-tree --name-only`).
   - Finalize the merged tree editor into `with_object_memory()` to obtain the
     next step's `accumulated_tree` OID.
3. **Mandatory upfront decline rules (fall back to RP1 CLI):**
   - **Partial clones** (`extensions.partialclone` / promisor remote — cannot
     lazy-fetch missing blobs/trees).
   - **Custom merge drivers** (`merge.<name>.driver` configured — user plans
     decline to CLI so Git runs the driver; proposed plans already refuse with
     `"unavailable"` / `mergeDriver`).
   - **Clean/smudge / `merge.renormalize` / textconv / custom attributes**
     where `gix-merge` diverges from Git (check empirically during the parity
     sweep and decline every divergent config).
   - **Large binary blobs** (`merge=binary` or size above a safety cap, e.g.
     `core.bigFileThreshold` / 64 MiB) — gitoxide's `crate-status.md` notes
     `gix-merge` loads `merge=binary` blobs into memory.
   - **Submodule/gitlink conflicts & missing/corrupt objects:** verify exact
     behavior vs `git merge-tree`; decline to CLI on any error or unsupported
     case rather than guessing.
   - **Reftable & `info/grafts`:** already declined at `Repo::open`.
4. **N-API & TypeScript seam:**
   - Export `predict_rebase_conflicts` + `cancel_rebase_prediction` from
     `engine/native/node/src/lib.rs` (same cancellation pattern as
     `deep_search_page` / `cancel_deep_search`).
   - Wire into `src/backend/engine/addon.ts` and `src/backend/engine/index.ts`
     (honoring `backend: "auto" | "git-cli"`, repository verification, route
     logging `[route] ... backend=engine`, and silent fallback to RP1 CLI on
     `Unsupported`).
   - Note for plain Rebase dialog (`OI5`): either compute the cherry-pick replay
     list via CLI first and hand entries to the engine, or let the engine solve
     `predict_rebase_conflicts` once entries are resolved.
   - Bump engine version in all 4 places per `One version, one binary` and
     rebuild the release addon + smoke test.

#### Parity gate & benchmarks (blocking before enabling RP2 by default)

Because gitoxide's own `crate-status.md` flags `gix-merge`'s tree-merge state
machine as complex and partially untested, RP2 must pass a **real-history
cross-backend parity suite** before landing:

- Synthetic fixtures (`tests/backend/engine/rebasePredictionParity.test.ts` +
  Rust `engine/native/core/tests/rebase_predict.rs`):
  - Clean 50+ commit chains, reorders, drops, squashes, fixups, `--root`
    rebases.
  - Content conflicts, multi-file conflicts, non-ASCII paths, rename/modify and
    rename/rename conflicts, delete/modify conflicts, file/directory conflicts,
    executable mode changes, symlinks, submodules, binary files, SHA-256 repos.
  - Decline paths: partial clones, custom merge drivers, `merge.renormalize`,
    shallow clones, missing objects.
  - Cancellation (`cancel_rebase_prediction`) mid-run.
- Real-history sweep: replay slices of 50–300 commits from this repository and
  `git.git` through both `gix-merge` and RP1's `git merge-tree --stdin` and
  assert **0 mismatches** on clean/conflict verdict, first conflicting commit,
  and conflicted file paths (turning any verified `gix-merge` bug into an
  explicit decline rule).
- Benchmark: record Windows medians for 20, 200, and 500 commits (CLI per-step
  baseline vs RP1 `--stdin` vs RP2 `gix-merge`) and release addon binary size
  delta.

## Decisions to confirm before starting

1. **Safety bound after removing the 20-commit cap (RP1):** wall-clock time
   budget only (e.g., 15 s in the extension, 10 s in `ggl` — recommended, since
   ~200 commits takes ~0.36 s), or time budget plus a high commit ceiling (e.g.,
   1,000 commits)?
2. **Agent `ggl conflicts --operation rebase` (RP1):** lift `REBASE_STEP_LIMIT =
   20` together with the extension UI (recommended), or keep a separate cap for
   agent calls?
3. **RP2 rollout:** keep RP1 (`--stdin`) as the permanent CLI fallback and wire
   RP2 (`gix-merge`) under `backend: "auto"` once the real-history parity sweep
   shows 0 mismatches and binary-size delta is acceptable?
