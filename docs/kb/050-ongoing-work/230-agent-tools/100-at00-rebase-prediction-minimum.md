---
summary: >-
  AT00, tiny: conflict prediction in the rebase editor allows Git 2.40 to 2.44,
  where `merge-tree` refuses the tree it is given. Raise the minimum to 2.45.
---

# AT00 — Rebase prediction needs Git 2.45

Status: done — awaiting integration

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

- **Agent / date:** Claude Sonnet 5.6, 2026-12-28 04:19
- **Branch and commits:** `agent/AT00` — `06b83eaa G docs(kb): claim the
  rebase prediction slice (AT00)`, `620b0724 G fix(rebase): ask for Git 2.45 for
  conflict prediction (AT00)`, and the commit that adds this report.
- **Pull request:** none. The target is `agents`, which takes slices directly.
- **Changelog and docs:** an entry under `[Unreleased]` › Fixed; README's Git
  minimum; "Two problems in today's code" in the agent tools memorandum. The OI5
  page already says 2.45.
- **Claim checked:** Git 2.40.0's release notes add `merge-tree --merge-base`.
  Git 2.45.0's say that the three trees of the merge "only need to be trees, not
  necessarily commits". The first step passes `base^{tree}`.
- **Files changed** (`620b0724`, +55/−21): `rebasePrediction.ts` +9/−6 (and an
  SPDX header, counted in it), `queries.types.ts` +2/−2, its test +31/−3, the
  five l10n bundles one line each, `README.md` one line, `CHANGELOG.md` +3, the
  memorandum +4/−4.
- **Tests added or changed:** version rows for 2.44 (unsupported) and 2.45
  (supported), 2.40 now unsupported; two cases that run the default check with a
  stubbed `git --version`. `rebasePrediction.test.ts`: 24 passed.
- **Gates:** `vitest run tests/webview/rebaseEditor
  tests/backend/queries/rebasePrediction`: 81 passed in 6 files. Strict Biome on
  the three TypeScript files and five bundles: clean. `tsc --noEmit` on `src`,
  `src/webview` and `tests`: clean. `check-l10n.js`: complete.
  `housekeeping.mjs --check`: passed. Not run: the full test suite, coverage, the
  agent tests (no agent file changed), a bundle build; Sonar: integrator.
- **Acceptance:** 2.44 answers "unavailable": met with a stubbed version. 2.45
  predicts: the version check passes with a stubbed version, and the real-Git
  tests predict with Git 2.56.1. l10n complete: met.
- **Deviations from the slice:** none. No Git 2.44 or 2.45 binary was at hand.
- **Open questions / follow-ups:** none.
