---
summary: >-
  AT06, small (idea 7): a short section about `ggl` for `AGENTS.md` or a skill,
  shown first and written after a click, inside markers.
---

# AT06 — Ready-made instructions

Status: done — awaiting integration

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

- **Agent / date:** Claude Sonnet 5.6, 2026-12-28
- **Branch:** `agent/AT06` on base `30a63c90`; no pull request (target `agents`).
- **Built:** `ggl instructions [--skill]` prints the section, built from the
  command registry. **Write Agent Instructions** previews and writes it.
- **Choices, open to change:**
  - Targets are `AGENTS.md` and `.claude/skills/ggl/SKILL.md` at the top of a
    workspace folder.
  - The section lists the commands an MCP client may run; `trust` is left to
    the person. It is in English and names no launcher path.
  - `instructions` itself is not an MCP tool: an MCP client has the tool list.
  - The command works with `agentTools.enabled` off; the section says how to set
    `ggl` up when it is missing.
  - The preview is a diff editor with a notification, not a modal dialog, so it
    can be scrolled before answering.
  - Markers count only on a line of their own. A missing pair is added at the
    end; any other count or order is refused.
  - A link that stays inside the folder is written through.
- **Touch list:** kept, plus `tests/webview/commandManager.test.ts`, which
  lists every command ID. `src/extension.ts` is unchanged: the command loads
  its module itself.
- **Acceptance:** running twice changes nothing, text outside the markers is
  byte-identical, broken markers write nothing: each tested in
  `tests/backend/agent/instructions.test.ts`.
- **Gaps:** the preview and notification were not tried in a running VS Code
  (`createVsCodeInstructionsDeps` has no test). The nl, pl, zh-cn and zh-tw
  strings need a native reader. Coverage and Sonar: integrator.
