---
summary: >-
  AT15, medium (idea 20): find lost commits in the reflog, stashes and
  unreachable objects by path, message or time.
---

# AT15 — Lost work finder

Status: claimed by Claude Sonnet 5.6 on 2026-12-28

Needs: AT01, AT02

Branch: `agent/AT15`

Pull request title: `feat(agents): find lost work with ggl`

## Touch

- new: `src/agent/commands/lost.ts`
- `src/agent/commands/index.ts`; new: `tests/backend/agent/lost.test.ts`
- `README.md`, `CHANGELOG.md`

## Do

Reuse the parsers of `queries/reflog.ts` and `queries/lostCommits.ts`; the scan
keeps `-c core.commitGraph=false` and its time limit. Recovery is a suggested
command as text. Only what Git still has can be found, and `limits` says so.

## Acceptance

A reset-away commit, a dropped stash and an amended commit are found by each
filter; a cut scan says so.

## Report

Not started.
