---
summary: >-
  AT11, small (idea 12): for a running merge, rebase or cherry-pick, the files,
  base and both sides by name, the commits behind each and the valid next steps.
---

# AT11 — Conflict packet

Status: claimed by Claude Sonnet 5.6 on 2026-12-28 03:40

Needs: AT01, AT02

Branch: `agent/AT11`

Pull request title: `feat(agents): describe a running conflict with ggl`

## Touch

- new: `src/agent/commands/conflictPacket.ts`
- `src/agent/commands/index.ts`; new: `tests/backend/agent/conflictPacket.test.ts`
- `README.md`, `CHANGELOG.md`

## Do

Sides from `ls-files -u -z`, operation from `operationState.ts` (it lists no
conflicts for a plain merge, so don't rely on it for that). Name the sides by
branch and commit, never "ours" or "theirs", which a rebase swaps. Contents on
request, size-limited. Steps are text; nothing runs.

## Acceptance

Merge, rebase, cherry-pick, revert, delete/modify and binary conflicts.

## Report

Not started.
