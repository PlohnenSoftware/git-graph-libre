---
summary: >-
  AT12, medium (idea 16): what changed in refs, commits and files since the
  caller's last call, with only new, changed or gone uncommitted hunks.
---

# AT12 — Changes since the last call

Status: claimed by Claude Sonnet 5.6 on 2026-12-28 04:19

Needs: AT05

Branch: `agent/AT12`

Pull request title: `feat(agents): report what changed since the last ggl call`

## Touch

- new: `src/agent/snapshots.ts`, `src/agent/commands/changes.ts`
- `src/agent/commands/index.ts`; new: `tests/backend/agent/changes.test.ts`
- `README.md`, `CHANGELOG.md`

## Do

The answer carries a random token; the next call sends it. Snapshots hold IDs,
paths and hunk hashes, no file text, in the user's cache folder, owner only,
7 days and 50 per repository. A token is validated and never becomes part of a
path unchecked. An expired or unknown token gets a full answer that says so.

## Acceptance

New, changed and gone hunks, a rewritten branch, expiry, a wrong repository's
token, and two agents with their own tokens.

## Report

Not started.
