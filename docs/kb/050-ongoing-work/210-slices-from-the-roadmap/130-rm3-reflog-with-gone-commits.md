---
summary: >-
  RM3, medium: one commit in a reflog that Git has cleaned up already sends
  every page of that reflog to the Git CLI. The engine then skips such an
  entry, as Git does, and reads less to check the others.
---

# RM3 — A reflog with commits that are gone

Status: integrated `48ab8924` (`2026-12-27`, pull request #166)

Needs: —

Branch: `perf/engine-reflog`

Pull request title: `perf(engine): read a reflog although some of its commits are gone`

Read first: Engine gaps (`030-implementation-roadmap/010-phase-16-rust-engine-backend/30
0-engine-gaps-recent-features-and-architecture.md`), section 1

## Touch

- `engine/native/core/src/reflog.rs`: `visible_entries`, `has_replace_refs` and its caller
- `engine/native/core/tests/`, `tests/backend/engine/`; `CHANGELOG.md`

## Chosen

- **A missing commit is skipped**, and the entries after it keep their numbers (`HEAD@{5}` stays
  `HEAD@{5}`). First check what Git really does, with real repositories: `git log -g` with a missing
  commit at the start, in the middle and at the end, for `HEAD` and for a branch, with and without a
  commit-graph file. Copy that exactly. In every case where Git fails or stops, the engine still
  steps aside.
- **Checking reads the header only** (`find_header`), not the whole commit.
- **Only entries up to the end of the page are checked**, if the answer stays the same. If the
  answer needs a total count, say so in the report and leave it.
- **Replace refs**: gitoxide knows them. Take the check out only if a parity test with
  `git replace` shows the same rows as Git. If it doesn't, the check stays.

Everything else that makes the engine step aside today stays.

## Measure and report

A reflog of 20,000 entries: the first page before and after, with the engine and with Git.

## The engine's version

Leave `2.0.4` as it is. It isn't released yet, so it may still change. (`2.0.3`
shipped in `v1.14.0`.)

## Report

- **Agent / date:** Claude Sonnet 5.6, 2026-12-27 23:37
- **Branch and commits:** `feat/rm3-reflog-recovery`, base `f2321bdb`:
  - `834a97dc G docs(kb): claim the reflog slice (RM3)`
  - `237a5bd5 G perf(engine): skip reflog entries whose commit is gone (RM3)`
  - `674d46e0 G test(engine): expect the engine to serve a reflog with a lost commit (RM3)`
  - `29712fc3 G docs: note the reflog change in the changelog and engine gaps (RM3)`
  - this report, committed after them
- **Pull request:** #166, ready for review once this report is pushed.
- **Changelog and docs:** an entry under `[Unreleased]`, the module comment in `reflog.rs`,
  the gaps table in "Engine gaps", and this report.
- **Files changed** (`git diff --stat`, without this file): `CHANGELOG.md` +8/−0, `300-engine-gaps-recent-features-and-architecture.md` +2/−1, `src/reflog.rs` +81/−25, `tests/reflog.rs` +147/−13, `reflogParity.test.ts` +14/−10.
- **Tests added or changed:** Rust `tests/reflog.rs`, 14 before, 20 after: a missing commit
  (oldest, middle, newest; `HEAD` and a branch; with and without a commit-graph), a ref whose
  own commit is missing, a partial clone, a damaged object, replace refs, and entries past the
  page. TypeScript: the missing-commit case now expects the engine to serve.
- **Gates:**
  - `cargo test -p ggl-core --test reflog`: 20 passed.
  - `engine:check`, `engine:lint`, `engine:fmt`: pass.
  - `cargo test --workspace`: stopped at `ggl-diff`'s `weight_tables_match_v8`, the failure in
    "Windows test-suite findings". `ggl-diff` and `ggl-node` run with `--no-fail-fast`: only
    that test fails.
  - `engine:build:release` and `engine:smoke`: pass, `2.0.4`.
  - Vitest, `reflogParity.test.ts` and `queries/reflog.test.ts`: 117 passed.
  - `pnpm run package`: pass. Strict Biome on the touched test file: clean.
  - `housekeeping.mjs --check`: pass.
  - Not run: the whole TypeScript suite, coverage. Sonar: integrator.
- **What Git 2.56.1 does** (`git log -g`, temporary repositories):
  - A missing commit is skipped and the numbers stay, also when a commit-graph lists it.
  - Tree, blob and tag entries are skipped too. The engine still declines on them, as before.
  - A missing ref tip or a corrupt object makes Git fail. The engine declines.
  - In a partial clone Git fetches a missing commit from the promisor and shows it.
  - With replace refs Git prints the original hash but takes type and existence from the
    replacement, and fails if the replacement is missing.
- **Acceptance:**
  - Git checked with real repositories first: met for the list above. It was written before
    the check could run (an earlier session lacked permissions), then checked.
  - Missing commit skipped: met.
  - Header only: met (`try_find_header`).
  - Stop at the page end: met, one shown entry past it for `has_more`. No total count is
    needed. A non-commit entry older than that no longer declines; Git skips it, so the rows
    are the same.
  - Replace refs: the check **stays**. With it removed, the engine served a page where Git
    fails (replacement missing), and a handle opened before `git replace` gave other rows.
- **Measurement** (20,000 entries, first page of 200, release builds, Windows 11, median of
  11 runs; "git" is the query's two `git log -g` passes):

  | | Engine before | Engine after | Git |
  | --- | --- | --- | --- |
  | All commits present | 34.3 ms | 13.4 ms | 131.4 ms |
  | One commit gone | 34.3 ms to decline, then Git | 13.7 ms | 130.2 ms |

- **Deviations from the slice:**
  - Branch `feat/rm3-reflog-recovery`, as dispatched, not `perf/engine-reflog`.
  - The engine stays `2.0.4`: the base already had it, unreleased, not the `2.0.3` named above.
  - Added a step aside for partial clones, which the slice does not mention.
  - A commit with a readable header and a damaged body is now shown, although Git fails on
    it. This follows from checking the header only.
  - `pnpm install --frozen-lockfile` was not run; the prepared dependencies were used.
- **Open questions / follow-ups:** the base holds 9 commits of `main` that were not on GitHub,
  so #166 lists them until `main` is pushed.
