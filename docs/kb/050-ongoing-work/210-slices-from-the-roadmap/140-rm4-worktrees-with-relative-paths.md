---
summary: >-
  RM4, small to medium: with Git's `worktree.useRelativePaths`, the engine
  can't list the worktrees, and four places ask the Git CLI although the
  engine could answer.
---

# RM4 — Worktrees with relative paths, and one way to list them

Status: claimed by Claude Sonnet 5.6 (RM4 slice agent) on 2026-12-28 15:03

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

Not started. The implementer fills in the report template from the slice protocol.
