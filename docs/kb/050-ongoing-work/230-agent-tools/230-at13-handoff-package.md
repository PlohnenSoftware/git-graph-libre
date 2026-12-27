---
summary: >-
  AT13, small (idea 15): one package for the next agent or person: purpose
  (supplied by the caller), base, commits, files, unfinished work and conflicts.
---

# AT13 — Handoff package

Status: waiting on AT07, AT09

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

Not started.
