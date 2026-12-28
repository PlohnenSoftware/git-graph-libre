---
summary: >-
  AT10, medium (ideas 9 and 11): advice before a commit, push, reset or rebase,
  with a policy file that binds our tools only and can't change unnoticed.
---

# AT10 — Safety check and policy

Status: claimed by Claude Sonnet 5.6 (AT10 slice agent) on 2026-12-28

Needs: AT09

Branch: `agent/AT10`

Pull request title: `feat(agents): check risky Git steps against a safety policy`

## Touch

- new: `src/agent/policy.ts`, `src/agent/commands/{check,policy}.ts`
- `src/agent/commands/index.ts`; new: `tests/backend/agent/check.test.ts`
- `README.md`, `CHANGELOG.md`

## Do

`.ggl-policy.json` at the top level: protected branches, forbidden force
operations, dirty-tree rules; a strict schema that only restricts. The person
accepts its hash with `ggl policy accept` (terminal confirmation, stored beside
the trust list). A changed or removed file keeps the accepted rules and says so.
`check` answers with reasons and warns when staged lines differ from the disk.
It never says "safe", only "no reason found". Making AT18 to AT20 obey the
policy belongs to those slices.

## Acceptance

Each rule and each tamper case is tested; a broken file refuses, not allows.

## Report

Not started.
