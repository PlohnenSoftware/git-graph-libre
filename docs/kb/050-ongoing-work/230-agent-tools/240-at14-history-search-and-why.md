---
summary: >-
  AT14, medium (ideas 18 and 19): search history for added or removed text,
  code at a revision and a file through renames; explain why a line is here.
---

# AT14 — Search history, and why a line is here

Status: claimed by Claude Sonnet 5.6 on 2026-12-28 04:04

Needs: AT01, AT02

Branch: `agent/AT14`

Pull request title: `feat(agents): search history and explain lines with ggl`

## Touch

- new: `src/agent/commands/{search,why}.ts`
- `src/agent/commands/index.ts`; new: `tests/backend/agent/{search,why}.test.ts`
- `README.md`, `CHANGELOG.md`

## Do

Git CLI: `log -S`, `log -G`, `grep <rev>`, `log --follow`, `blame --porcelain -M
-C` (reuse `parseBlamePorcelain`). Fixed strings by default. Time limit and
result limit with a cursor. A cut search and a followed file say what can be
missing; moved lines are "likely".

## Acceptance

Patterns that start with `-` stay patterns; a slow regex ends at the timeout;
refs under `refs/ggl/` are not searched.

## Report

Not started.
