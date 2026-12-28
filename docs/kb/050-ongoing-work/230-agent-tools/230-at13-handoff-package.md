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
  - `d2560e80 G docs(agents): report the handoff package slice (AT13)`
  - `135b6c60 G fix(agents): show the work that HEAD hides in a handoff (AT13)`
  - this report's commit
- **Pull request:** none; this run does not push.
- **Changelog and docs:** "Handoff packages for coding agents" under
  `[Unreleased]`; README command list, command description and MCP tool list.
- **Files changed** (without this file): `handoff.ts` +929; `index.ts` +2;
  `brief.ts` +1/-1; `briefSections.ts` +9/-3; `conflicts.ts` +1/-1;
  `diffSummary.ts` +2/-2; `targetCheck.ts` +1/-1; `handoff.test.ts` +697;
  `cli.test.ts` +1; `mcp.test.ts` +2/-1; `README.md` +23/-2; `CHANGELOG.md` +5.
- **Tests added or changed:** `handoff.test.ts`, 39 tests, new; the command and
  tool lists in `cli.test.ts` and `mcp.test.ts`. `tests/backend/agent`: 393
  tests in 20 files after the change.
- **Review:** an independent Claude Opus review of `d2560e80` (passed on by the
  coordinating agent) found four must-fix points and several minor ones; fixed
  in `135b6c60`. 13 tests of that commit fail on the code before it.
- **Gates**, at `135b6c60`:
  - `vitest run --project backend tests/backend/agent` on Linux: 393 passed;
  - `handoff.test.ts` on Windows: 39 passed;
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
- **Left from the review:**
  - "contradictory cut counts in limits": not reproduced and no test. The one
    way found to get two counts for one list is the envelope's own 64 KiB cut on
    top of `handoff`'s; the lists' shares went from 54 to 50 KiB.
  - Squashed or copied commits are named as a limit, not judged.
  - A stopped `am` gets no `replay` part; `operation` shows its step.
- **Open questions / follow-ups** (outside this slice, not changed):
  - `brief`, `show`, `search` and `lost` fail on a commit dated far in the
    future;
  - `brief` and `conflict-packet` print a rebase's step unescaped;
  - `brief` fails on a `FETCH_HEAD` date out of range;
  - `redactText` looks quadratic.
