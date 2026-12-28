---
summary: >-
  AT07, medium (idea 8): would a merge, cherry-pick or rebase conflict, without
  touching the work tree, index or object folder.
---

# AT07 — Conflict check before merging

Status: claimed by Claude Sonnet 5.6 on 2026-12-28 12:00

Needs: AT00, AT01, AT02

Branch: `agent/AT07`

Pull request title: `feat(agents): check for conflicts before merging with ggl`

Read first: "What was checked" in the memorandum;
`src/backend/queries/rebasePrediction.ts`

## Touch

- new: `src/agent/mergeTree.ts`, `src/agent/commands/conflicts.ts`
- `src/agent/commands/index.ts`; new: `tests/backend/agent/conflicts.test.ts`
- `README.md`, `CHANGELOG.md`

## Do

`git merge-tree --write-tree` with `GIT_OBJECT_DIRECTORY` on a temporary folder
and `GIT_ALTERNATE_OBJECT_DIRECTORIES` on the real one; delete the folder after.
Git 2.38 merge, 2.40 cherry-pick, 2.45 rebase (20 steps at most, stops at the
first conflict). Decline when a `merge.*.driver` is configured. Reuse
`parseMergeTreeOutput` and `parseGitVersion`.

## Acceptance

The object folder, index and work tree are unchanged; conflicts without hunks
(rename and delete) are reported; an old Git answers "unavailable"; `limits`
says commits only and that a real rebase can differ.

## Report

Not started.
