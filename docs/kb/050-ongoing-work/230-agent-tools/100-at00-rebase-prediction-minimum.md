---
summary: >-
  AT00, tiny: conflict prediction in the rebase editor allows Git 2.40 to 2.44,
  where `merge-tree` refuses the tree it is given. Raise the minimum to 2.45.
---

# AT00 — Rebase prediction needs Git 2.45

Status: claimed by Claude Sonnet 5.6 on 2026-12-28 04:19

Needs: —

Branch: `agent/AT00`

Pull request title: `fix(rebase): ask for Git 2.45 for conflict prediction`

Read first: "Two problems in today's code" in the agent tools memorandum

## Touch

- `src/backend/queries/rebasePrediction.ts`, `src/backend/types/queries.types.ts`
- `l10n/bundle.l10n.json` and its `nl`, `pl`, `zh-cn`, `zh-tw` files
- `tests/backend/queries/rebasePrediction.test.ts`; `README.md`, `CHANGELOG.md`

## Do

First confirm from Git's release notes that `merge-tree` accepts a tree as
`--merge-base` only from 2.45; try a 2.44 binary if one is at hand. Then raise
the minimum, the comments and the message. If the claim is wrong, stop.

## Acceptance

2.44 answers "unavailable", 2.45 predicts; l10n complete.

## Report

Not started.
