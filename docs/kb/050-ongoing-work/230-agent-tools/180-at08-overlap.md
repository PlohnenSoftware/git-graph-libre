---
summary: >-
  AT08, medium (idea 10): which other worktrees and branches change the same
  files or lines, uncommitted work included.
---

# AT08 — Overlap warning

Status: claimed by Claude Sonnet 5.6 on 2026-12-28 04:05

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

Not started.
