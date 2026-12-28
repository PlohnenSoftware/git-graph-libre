---
summary: >-
  AT05, medium (idea 4): `diff` and `show` that list files with line counts
  first, give hunks on request within a size limit and mark what was left out.
---

# AT05 — Size-limited `diff` and `show`

Status: done — awaiting integration

Needs: AT01, AT02

Branch: `agent/AT05`

Pull request title: `feat(agents): add size-limited diff and show to ggl`

## Touch

- new: `src/agent/commands/{diff,show}.ts`, `src/agent/diffSummary.ts`
- `src/agent/commands/index.ts`; new: `tests/backend/agent/diff.test.ts`
- `README.md`, `CHANGELOG.md`

## Do

`diff` (work tree, `--staged`, or two revisions) and `show <rev>`: files with
status and counts (reuse `parseDiffFileChanges`), then `--path` hunks with a
cursor. Lock and generated files collapse to one line; moved blocks
(`--color-moved` is not parseable, so compare removed and added blocks) are
marked "likely moved". Untracked files are listed; their text only on request.

## Acceptance

Counts equal `git diff --numstat`; binary, rename, type change and a file over
the limit are marked; no textconv or external diff runs; the limit holds.

## Choices made

- **Plumbing, not `git diff`.** `git diff` rewrites the index to refresh it,
  even with `GIT_OPTIONAL_LOCKS=0`. `diff-files`, `diff-index` and `diff-tree`
  don't. Files that only look touched are dropped by comparing blob IDs.
  `diff.algorithm` is passed on, so the counts are those of `git diff
  --numstat` with rename detection on.
- **Own paging.** The envelope halves long lists without a cursor, so pages
  stay under it: 200 files, or 400 hunk lines and about 32 KiB. A cursor holds
  a hash of what it pages.
- **Lock and generated files** are judged by name only; `--full` shows them.
- **Moved blocks:** 3 lines or more with 20 letters and digits, exact text,
  across all files up to 20,000 changed lines.
- **`show`** defaults to `HEAD` and compares a merge with its first parent.

## Report

- **Agent / date:** Claude Sonnet 5.6, 2026-12-28
- **Branch and commits:** `agent/AT05`; see `git log agents..agent/AT05`
- **Pull request:** none; the target is `agents`
- **Changelog and docs:** `[Unreleased]` entry; README "Command line for coding
  agents"
- **Files changed:** new `src/agent/{diffSummary.ts,commands/diff.ts,commands/show.ts}`
  and `tests/backend/agent/diff.test.ts`; `src/agent/commands/index.ts`;
  command lists in `tests/backend/agent/{cli,mcp}.test.ts`; README, CHANGELOG
- **Tests added or changed:** `diff.test.ts`; agent tests: 102 passed, 1 skipped
- **Gates:** strict Biome on `src/agent` and `tests/backend/agent`; `tsc` on
  `src` and `tests`; `vitest run --project backend tests/backend/agent`;
  `node esbuild.js` and a smoke run of `out/ggl.js`; `kb:check`; Sonar:
  integrator
- **Acceptance:** counts equal `git diff --numstat` (staged, work tree,
  revisions): met; binary, rename, type change and a file over the limit are
  marked: met; no textconv or external diff runs: met; the limit holds: met
- **Deviations from the slice:** none
- **Open questions / follow-ups:** tried on Windows only. A path with a
  backslash in its name (possible on Linux) is listed with `/`, by the reused
  `parseDiffFileChanges`, and so `--path` can't open it.
