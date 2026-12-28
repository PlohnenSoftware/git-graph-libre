---
summary: >-
  AT06, small (idea 7): a short section about `ggl` for `AGENTS.md` or a skill,
  shown first and written after a click, inside markers.
---

# AT06 — Ready-made instructions

Status: claimed by Claude Sonnet 5.6 on 2026-12-28

Needs: AT04

Branch: `agent/AT06`

Pull request title: `feat(agents): write ggl instructions for coding agents`

## Touch

- new: `src/agent/instructions.ts`, `src/agent/commands/instructions.ts`
  (prints only), `src/extension/agentTools/writeInstructions.ts`
- `src/agent/commands/index.ts`, `src/extension/commandManager.ts`,
  `package.json`, `package.nls*.json`, `l10n/*.json`
- new: `tests/backend/agent/instructions.test.ts`; `README.md`, `CHANGELOG.md`

## Do

The text is built from the command registry. The VS Code command previews the
change, writes only after confirmation, replaces only between its own markers,
follows no symlink out of the workspace and keeps line endings.

## Acceptance

Running twice changes nothing; text outside the markers is byte-identical;
broken markers are reported and nothing is written.

## Report

Not started.
