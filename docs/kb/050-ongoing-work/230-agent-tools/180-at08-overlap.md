---
summary: >-
  AT08, medium (idea 10): which other worktrees and branches change the same
  files or lines, uncommitted work included.
---

# AT08 — Overlap warning

Status: done — awaiting integration

Needs: AT05

Branch: `agent/AT08`

Pull request title: `feat(agents): warn about overlapping changes with ggl`

## Touch

- new: `src/agent/changeSets.ts`, `src/agent/commands/overlap.ts`
- `src/agent/commands/index.ts`; new: `tests/backend/agent/overlap.test.ts`
- `README.md`, `CHANGELOG.md`

## Do

Change set of this worktree against the others and against named branches
(20 worktrees and branches at most). Every worktree path comes from Git's own
list and passes the trust check of the same common dir. Paths are certain;
renames and line overlap say "likely"; binary files are paths only.

## Acceptance

Staged, unstaged, untracked and committed overlap are found; a missing or locked
worktree is named in `limits`; no index is written anywhere.

## Report

- **Agent / date:** Claude Sonnet 5.6, 2026-12-28.
- **Branch and commits:** `agent/AT08` — `d200d914 G` claim, then the feature
  with its tests, README and changelog, then this report.
- **Pull request:** none; an `agents` target is integrated directly.
- **Changelog and docs:** `[Unreleased]` entry; README, "Command line for coding
  agents".
- **Files changed:** `src/agent/changeSets.ts` and
  `src/agent/commands/overlap.ts` (new), `src/agent/commands/index.ts`,
  `tests/backend/agent/overlap.test.ts` (new), `cli.test.ts` and `mcp.test.ts`
  (the expected tool list gained the command), `README.md`, `CHANGELOG.md`,
  this file.
- **Choices made here** (open to change):
  - Each comparison is pairwise, from the merge base of this HEAD and the other
    side. With no common commit only uncommitted work is compared, without lines.
  - Named branches are one argument, `--branches`, separated by spaces (Git
    allows no space in a branch name). Only local and remote branches.
  - A named branch checked out in another worktree is compared through that
    worktree. Named ones come first under the limit of 20.
  - A locked worktree whose folder is there is compared, and named in `limits`.
  - A listed folder must resolve to itself and to the same common Git folder, so
    one that lost its `.git` file does not answer for the repository around it.
  - Lines "likely overlap" when two hunks touch or cross in the base version.
    Untracked, conflicted, binary and added-by-both files are "unknown", as is a
    file where a side has no hunk (a mode change, or an undone change).
  - Limits: 100 shared files listed per comparison, lines of 200 files in one
    answer, 10 line spans a file.
- **Gates:** `vitest run --project backend tests/backend/agent --testTimeout
  60000`: 11 files, 134 passed, 1 skipped. Strict Biome on the six touched
  `.ts` files: clean. `tsc --noEmit` for `src`, `src/webview` and `tests`:
  clean. `node esbuild.js`: built. `kb:check`: passed. `l10n:check` not run
  (no extension string changed). Sonar: integrator.
- **Real run:** the built bundle on this repository (Windows, 11 other
  worktrees, a temporary trust list) answered in 7.7 s, before the line checks
  were made to run four at a time.
- **Acceptance:** staged, unstaged, untracked and committed overlap found; a
  missing and a locked worktree named in `limits`; every worktree's index
  byte-identical after a run with stat-dirty files. Each met by a test on a real
  repository.
- **Not tested:** submodules, symlinks, type changes, a partial clone, SHA-256,
  several merge bases, the 100 and 200 file limits, a worktree Git refuses for
  its owner, Linux.
- **Deviations from the slice:** none beyond the two test files above.
- **Follow-ups:** the time grows with the number of worktrees, one `status`
  each; branches that were squash-merged still count as changing their files.
