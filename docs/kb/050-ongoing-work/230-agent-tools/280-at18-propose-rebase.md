---
summary: >-
  AT18, medium (ideas 21 and 22): an agent proposes a rebase list, our editor
  opens it, the person starts it, and a moved HEAD or ref refuses the plan.
---

# AT18 — Propose a rebase

Status: ready (starts after AT16, which changes the same manifest and translation files)

Needs: AT17

Branch: `agent/AT18`

Pull request title: `feat(agents): let an agent propose a rebase for you to confirm`

## Touch

- new: `src/agent/commands/proposeRebase.ts`, `src/agent/proposal.ts`,
  `src/extension/agentTools/proposals.ts`
- `src/agent/channel/protocol.ts`, `src/agent/commands/index.ts`,
  `src/types.ts`, `src/extension/messageHandler.ts`, the rebase editor's files
  under `src/webview/`, `l10n/*.json`
- new tests under `tests/backend/agent/` and `tests/webview/`; `README.md`,
  `CHANGELOG.md`

## Do

The proposal is the data of `src/backend/rebase/todo.ts`, checked with
`validateTodo`. It can't set `sequenceEditor`, a command or an `exec` line;
message text goes only where the editor already puts it. The dialog says an
agent proposed it and shows every field. HEAD, base and refs are recorded and
checked again at Start; the README says Git can't lock files, so a gap stays.
An accepted policy (AT10) applies. Nothing starts without the click.

## Acceptance

A moved HEAD, a changed ref, a closed dialog, a second proposal and injected
verbs are each refused and tested.

## Report

Not started.
