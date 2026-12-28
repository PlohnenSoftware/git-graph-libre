---
summary: >-
  AT09, medium (ideas 13 and 14): is it in the target (also squashed or
  copied), which branches hold it, and what would a branch contribute.
---

# AT09 — Ancestry and contribution

Status: claimed by Claude Sonnet 5.6 on 2026-12-28

Needs: AT07

Branch: `agent/AT09`

Pull request title: `feat(agents): answer ancestry and contribution questions with ggl`

## Touch

- new: `src/agent/commands/{ancestry,contribution}.ts`
- `src/agent/commands/index.ts`; new: `tests/backend/agent/ancestry.test.ts`
- `README.md`, `CHANGELOG.md`

## Do

`merge-base --is-ancestor`, `for-each-ref --contains`, `rev-list
--left-right --count`, `cherry`. Squashed: a trial merge through AT07 that
leaves the target's tree as it is, reported as "likely". Net change needs Git
2.38.

## Acceptance

Merged, rebased, cherry-picked, squashed, shallow ("unknown", not "no") and
unrelated histories each have a real-Git test.

## Report

Not started.
