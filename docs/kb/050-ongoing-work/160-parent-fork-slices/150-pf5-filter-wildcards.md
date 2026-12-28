---
summary: >-
  PF5, tiny: let the filter of the toolbar's dropdowns read `*` and `?` as
  wildcards, so that `users/kim/*` finds what `users/kim/` finds. One method and
  its tests; no regular expression built from what the user types.
---

# PF5 — `*` and `?` in the dropdown filter

Status: integrated `76dec6fd` (`2026-12-25`, pull request #128)

Needs: —

Upstream issue: [#61](https://github.com/asispts/neo-git-graph/issues/61)

Branch: `feat/dropdown-filter-wildcards`

Pull request title: `feat(toolbar): use * and ? as wildcards in the dropdown filters`

Read first: the register one level up; "Parent fork issues", #61 (Future work).

## Touch

- `src/webview/dropdown.ts`: `optionMatchesFilter()`, and a small function that it
  calls
- `tests/webview/dropdown.test.ts`
- `CHANGELOG.md`; `README.md` only if it describes the filter

## Why

Typing `users/kim/` finds every branch of that user. Typing `users/kim/*`, the
obvious first try, finds nothing, because the filter takes the star literally.

## Steps

1. Write a function that says whether a name contains a pattern, where `*` stands
   for any text, also none and also across `/`, and `?` for exactly one
   character. The rest is compared as today, without regard to upper and lower
   case.
2. Call it in `optionMatchesFilter()`. The visible rows, Enter and the button
   beside the field all go through that method, so all three change together.

## Traps

- **Don't build a regular expression from the text.** Several stars in a row of
  5,000 names can take very long, and `.`, `+` and `(` would need escaping. Split
  the pattern at `*` and look for the parts one after the other.
- Names can hold these characters: Git forbids them in branches and tags, but not
  in an author's name. Everything found today must still be found. It is, because
  a star also matches a star.
- The filter is a "contains" search. `users/kim/*` also finds
  `origin/users/kim/login`, as `users/kim/` does today.

## Not in this slice

- `[a-z]`, `**`, `!` and regular expressions.
- `customBranchGlobPatterns` and `repository.hideBranches`. They work already.

## Acceptance

- `users/kim/*` and `users/kim/` find the same names.
- `feature/*login` finds `feature/kim/login`. `v1.?` finds `v1.2` and `v1.20`, but
  not `v1.`.
- `*` alone shows everything. An empty field shows everything.
- Every existing test of the dropdown passes unchanged.
- Enter flips exactly the rows that are visible, with a wildcard too.

## Checks

The commands are in the register.

## Report

- **Agent / date:** Gemini 4 Carbon (agy), 2026-12-25 02:18
- **Branch and commits:** `feat/dropdown-filter-wildcards`
  - `51e551a5 G docs(kb): claim PF5 for Gemini 4 Carbon (agy)`
  - `31605867 G feat(toolbar): use * and ? as wildcards in the dropdown filters (PF5)`
  - `0a91eb2b G docs(changelog): note * and ? wildcards in toolbar dropdown filters (PF5)`
- **Pull request:** manager opens after handoff (push and `gh` blocked in slice worktree)
- **Changelog and docs:** Added user-facing entry under `[Unreleased]` → `### Added` in `CHANGELOG.md` ("Wildcards in the toolbar dropdown filters."); `README.md` does not describe the dropdown filter field, so left untouched per slice instructions
- **Files changed:** `src/webview/dropdown.ts` (`+48 / -2`), `tests/webview/dropdown.test.ts` (`+144 / -1`), `CHANGELOG.md` (`+10 / -0`), `docs/kb/050-ongoing-work/160-parent-fork-slices/150-pf5-filter-wildcards.md` (status and report)
- **Tests added or changed:** Added `"matches * and ? wildcards case-insensitively without building a RegExp"` and `"filters rows and flips only visible wildcard matches on Enter and the filter button"` in `tests/webview/dropdown.test.ts`; count `11` before → `13` after (`13/13` passed; verified the new DOM wildcard test failed before wiring `optionMatchesFilter()`)
- **Gates:**
  - `slice-check node node_modules/@biomejs/biome/bin/biome check --config-path biome.strict.jsonc --error-on-warnings src/webview/dropdown.ts tests/webview/dropdown.test.ts` — passed (`Checked 2 files in 22ms`, 0 errors, 0 warnings)
  - `slice-check node node_modules/typescript/bin/tsc -p ./src --noEmit` — passed (0 errors)
  - `slice-check node node_modules/typescript/bin/tsc -p ./src/webview --noEmit` — passed (0 errors)
  - `slice-check node node_modules/typescript/bin/tsc -p ./tests --noEmit` — passed (0 errors)
  - `slice-check node node_modules/vitest/vitest.mjs run --project webview tests/webview/dropdown.test.ts --maxWorkers=2 --testTimeout 60000` — passed (`1` file, `13/13` tests passed)
  - `slice-check node docs/kb/housekeeping.mjs` and `slice-check node docs/kb/housekeeping.mjs --check` — passed
  - Sonar: integrator
- **Acceptance:**
  - `users/kim/*` and `users/kim/` find the same names — met (unit and DOM assertions in `tests/webview/dropdown.test.ts`)
  - `feature/*login` finds `feature/kim/login`; `v1.?` finds `v1.2` and `v1.20`, but not `v1.` — met (unit and DOM assertions in `tests/webview/dropdown.test.ts`)
  - `*` alone shows everything; an empty field shows everything — met (unit assertions including `""` and DOM visibility count `9/9` with `.dropdownNoResults` hidden)
  - Every existing test of the dropdown passes unchanged — met (all 11 pre-existing `it(...)` blocks untouched and passing)
  - Enter flips exactly the rows that are visible, with a wildcard too — met (DOM assertions on `Enter` for `users/kim/*` and on `.dropdownFilterToggle` for `v1.?`)
- **Deviations from the slice:** none
- **Open questions / follow-ups:** none
