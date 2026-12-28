---
summary: >-
  RM4, small to medium: with Git's `worktree.useRelativePaths`, the engine
  can't list the worktrees, and four places ask the Git CLI although the
  engine could answer.
---

# RM4 — Worktrees with relative paths, and one way to list them

Status: done — awaiting integration

Needs: —

Branch: `perf/worktree-list`

Pull request title: `perf(worktrees): list worktrees with the engine everywhere`

Read first: Engine gaps (`030-implementation-roadmap/010-phase-16-rust-engine-backend/30
0-engine-gaps-recent-features-and-architecture.md`), section 2, Worktrees

## Touch

- `engine/native/core/src/worktrees.rs`: `linked_entry()`
- the callers that still use the CLI's `loadWorktrees` directly:
  `src/backend/queries/rebaseRange.ts`, `src/backend/queries/loadCommits.ts`,
  `src/backend/queries/uncommittedDetails.ts`, `src/extension/commandManager.ts`
- tests in `engine/native/core/tests/` and `tests/backend/`; `CHANGELOG.md`

## Chosen

- **Relative paths** (Git 2.48 and newer, `git worktree add --relative-paths`): a relative
  `gitdir` counts from the folder that holds the file, `worktrees/<id>/`. Print the path as Git
  prints it.
- **The callers take a reader**, as `loadBranches` and `worktreeStatus` do today
  (`readWorktrees?: WorktreeReader`), and the extension hands them the one that asks the engine
  first. The rules for trust stay: an unverified repository never reaches the engine.
- **`src/backend/actions/worktree.ts` stays on the CLI.** It checks right before it changes
  something, and there Git's own answer is the safe one.

## Tests

- Relative and absolute paths mixed, a moved repository, a locked worktree, a path with spaces and
  one with letters outside ASCII, engine against `git worktree list --porcelain -z`
- Each caller: with the engine, with `git-cli`, and in an unverified repository
- Skip the relative ones when the installed Git is older than 2.48

## The engine's version

Leave `2.0.3` as it is. It isn't released yet, so it may still change.

## Report

- **Agent / date:** RM4 slice agent, Claude Sonnet 5.6, 2026-12-28.
- **Branch and commits:** `perf/worktree-list` (the dispatch's name)
  - `59ff70c6 G docs(kb): claim the worktree list slice (RM4)`
  - `5f1430de G perf(worktrees): list relative worktree paths with the engine (RM4)`
  - `eb2d7c3e G perf(worktrees): hand every worktree read the engine-first reader (RM4)`
  - `7dc291d1 G docs(worktrees): describe relative worktree paths in the engine (RM4)`
  - `dc1d643b G test(worktrees): read only the route lines of the worktree list (RM4)`
  - `38751456 G style(tests): format the worktree route filters (RM4)`
  - the commit that holds this report
- **Pull request:** #170, ready for review.
- **Changelog and docs:** an entry under `[Unreleased]`, "Changed"; section 2 of
  "Engine gaps". `README.md` needs no change. Nothing added, renamed or
  summarized anew in the knowledge base, so the index stays.
- **Files changed** (`git diff --stat 81728a13`, without this report):
  `worktrees.rs` +58/-9, its tests +172/-8, `engine/index.ts`,
  `loadCommits.ts`, `rebaseRange.ts`, `uncommittedDetails.ts`,
  `commandManager.ts`, `messageHandler.ts`, four TypeScript test files (one new,
  `worktreeCallers.test.ts`), `CHANGELOG.md`, two knowledge base files.
- **Tests added or changed:** engine `worktrees.rs` 14 → 20 tests, 19 of them on
  each system (the test that
  expected a relative `gitdir` to decline is replaced). TypeScript: 3 in the new
  `worktreeCallers.test.ts`, 4 in `messageHandlerTrustGate.test.ts`, 3 in
  `commandManager.test.ts`, 1 in `worktrees.test.ts`. Without the change, 6
  engine tests and 9 of the caller tests fail (checked on Windows).
- **Gates:**
  - Linux, Git 2.98.0: 1,068 of 1,068 tests in 83 files (worktree, caller, query
    and action tests); `cargo test -p ggl-core` 398 passed, 0 failed; clippy
    with `-D warnings` and `fmt --check` clean; release build and smoke test OK.
  - Windows, Git 2.56.1: 212 of 221 tests in 10 files. The 9 failures are in
    `commandManager.test.ts`, the same 9 by name as on the base. The engine's
    worktree tests 19 of 19; clippy for `ggl-core` and `fmt --check` clean;
    release build and smoke test OK.
  - Type checks of `src`, `src/webview` and `tests`, strict Biome on the touched
    files and `kb:check` clean.
  - Not run: the whole suite, coverage, `pnpm run package`, `l10n:check` (no
    text changed). Sonar: integrator.
- **Acceptance:**
  - Relative and absolute paths mixed, a moved repository, a locked worktree, a
    space and letters outside ASCII, against `git worktree list --porcelain -z`:
    met.
  - Each caller with the engine, with `git-cli` and in an unverified repository:
    met. The graph load, the rebase range and the staging panel through the
    message handler, the commands through the command manager.
  - Relative tests skipped on Git older than 2.48: met in the code; no older Git
    was at hand to run it.
- **Deviations from the slice:**
  - `messageHandler.ts` and `engine/index.ts` pass the reader on, outside the
    *Touch* list. The forced Git reload gets none.
  - A relative `gitdir` still declines where the existing part of the path is
    spelled another way on disk (symlink, junction, another case), and on
    Windows where it is rooted without a drive. Git answers those.
  - The engine stays `2.0.4`, not the `2.0.3` the slice names.
- **Open questions / follow-ups:**
  - Git's `worktree.c` and `abspath.c` (GPL-2.0-only) were read to learn what
    Git prints. No code was copied or ported. The pull request's "Only code I
    wrote myself" box is left empty for the maintainer to decide.
