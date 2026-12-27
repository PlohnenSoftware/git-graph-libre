---
summary: >-
  AT19, large (ideas 21 and 22): an agent proposes a commit with exact hunks, a
  new dialog shows it, and it is committed through an index of its own.
---

# AT19 — Propose a commit

Status: waiting on AT18

Needs: AT18

Branch: `agent/AT19`

Pull request title: `feat(agents): let an agent propose a commit for you to confirm`

## Touch

- new: `src/agent/commands/proposeCommit.ts`,
  `src/backend/actions/commitProposal.ts`, `src/webview/proposalDialog.ts`
- `src/agent/proposal.ts`, `src/agent/channel/protocol.ts`,
  `src/agent/commands/index.ts`, `src/extension/agentTools/proposals.ts`,
  `src/types.ts`, `src/extension/messageHandler.ts`, `src/webview/main.ts`,
  `media/dialogs.css`, `l10n/*.json`
- new tests; `README.md`, `CHANGELOG.md`

## Do

Split into subslices first (backend, dialog, wiring) and record them here. A
temporary index from HEAD, the shown hunks applied with `apply --cached`, then
an ordinary `git commit`, so hooks and signing run as the person's own. What the
person had staged stays staged. Refuse during a running operation, on a moved
HEAD or a changed file, and for hunks that don't apply. The message and every
hunk are shown before the click.

## Acceptance

The commit holds exactly the shown hunks; the person's other staged and unstaged
work is byte-identical; line endings and filters are tested.

## Report

Not started.
