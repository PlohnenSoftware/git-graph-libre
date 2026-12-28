---
summary: >-
  AT13, small (idea 15): one package for the next agent or person: purpose
  (supplied by the caller), base, commits, files, unfinished work and conflicts.
---

# AT13 — Handoff package

Status: done — awaiting integration

Needs: AT07, AT09

Branch: `agent/AT13`

Pull request title: `feat(agents): build a handoff package with ggl`

## Touch

- new: `src/agent/commands/handoff.ts`
- `src/agent/commands/index.ts`; new: `tests/backend/agent/handoff.test.ts`
- `README.md`, `CHANGELOG.md`

## Do

`handoff --purpose <text> [--base rev]`, composed from the other commands. No
purpose: refuse. Printed, never written to the repository. Say that uncommitted
work exists only on this machine.

## Acceptance

Each part's limit and failure shows; the purpose is marked as the caller's.

## Report

- **Agent / date:** Claude Sonnet 5.6, 2026-12-28 21:22. An earlier Claude
  Sonnet 5.6 run wrote the code, tests and README and CHANGELOG text and was
  interrupted; this run reviewed, verified and fixed them.
- **Branch and commits:** `agent/AT13`
  - `79d6d350 G docs(agents): claim the handoff package slice (AT13)`
  - `9d6409bd G feat(agents): build a handoff package with ggl (AT13)`
  - `e247ace6 G docs(agents): describe ggl handoff (AT13)`
  - `e99a946e G fix(agents): keep the handoff text whole for odd repository data (AT13)`
  - this report's commit
- **Pull request:** none; this run does not push.
- **Changelog and docs:** "Handoff packages for coding agents" under
  `[Unreleased]`; README command list, command description and MCP tool list.
- **Files changed** (without this file): `handoff.ts` +679; `index.ts` +2;
  `brief.ts` +1/-1; `briefSections.ts` +9/-3; `conflicts.ts` +1/-1;
  `diffSummary.ts` +2/-2; `targetCheck.ts` +1/-1; `handoff.test.ts` +515;
  `cli.test.ts` +1; `mcp.test.ts` +2/-1; `README.md` +19/-2; `CHANGELOG.md` +4.
- **Tests added or changed:** `handoff.test.ts`, 27 tests, new; the command and
  tool lists in `cli.test.ts` and `mcp.test.ts`. `tests/backend/agent`: 381
  tests in 20 files after the change.
- **Gates**, at `e99a946e`:
  - `vitest run --project backend tests/backend/agent` on Linux, Git 2.98.0:
    381 passed;
  - `handoff.test.ts` on Windows: 27 passed;
  - `tsc --noEmit` for `src`, `src/webview` and `tests` (Windows): passed;
  - strict Biome on the 10 touched TypeScript files: no findings;
  - `docs/kb/housekeeping.mjs --check`: passed;
  - l10n: not run, no translated string changed; Sonar: integrator.
- **Acceptance:**
  - each part's limit shows: met ("gives every part its share and names each cut
    with the real total", "limits each list by number too");
  - each part's failure shows: met ("leaves the others answered" for eight
    failing reads, the time limit, and a conflict check that did not run);
  - the purpose is marked as the caller's: met (`suppliedBy`, `note`, and a mark
    on every line of the text form).
- **Deviations from the slice:** small changes outside the Touch list, to reuse
  code instead of copying it: `attempt`, `outcomeOf`, `readFiles`,
  `readSettings` and `sideOf` are now exported, and `readCommits` takes an
  optional base and limit. `cli.test.ts` and `mcp.test.ts` name the new command.
- **Open questions / follow-ups:** the text forms of `brief`, `show`, `search`,
  `why` and `lost` convert commit dates the same way `handoff` did, so a commit
  dated past every date likely makes them fail too; not tried. The text form of
  `brief` prints a rebase's step unescaped.
