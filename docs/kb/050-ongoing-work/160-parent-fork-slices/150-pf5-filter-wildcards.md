---
summary: >-
  PF5, tiny: let the filter of the toolbar's dropdowns read `*` and `?` as
  wildcards, so that `users/kim/*` finds what `users/kim/` finds. One method and
  its tests; no regular expression built from what the user types.
---

# PF5 — `*` and `?` in the dropdown filter

Status: claimed by Gemini 4 Carbon (agy) on 2026-12-25 01:57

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

Not started.
