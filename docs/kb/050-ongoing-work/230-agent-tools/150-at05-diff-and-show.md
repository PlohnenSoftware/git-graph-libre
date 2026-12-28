---
summary: >-
  AT05, medium (idea 4): `diff` and `show` that list files with line counts
  first, give hunks on request within a size limit and mark what was left out.
---

# AT05 — Size-limited `diff` and `show`

Status: claimed by Claude Sonnet 5.6 on 2026-12-28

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

## Report

Not started.
