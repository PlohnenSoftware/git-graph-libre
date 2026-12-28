---
summary: >-
  AT18, medium (ideas 21 and 22): an agent proposes a rebase list, our editor
  opens it, the person starts it, and a moved HEAD or ref refuses the plan.
---

# AT18 — Propose a rebase

Status: claimed by Claude Opus 5.6 on 2026-12-28 17:06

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

## Design

Written before the code.

**The way of a proposal.**

1. `ggl propose-rebase` reads the plan with the strict parser of
   `src/agent/proposal.ts` (known verbs and fields only), records HEAD, the
   branch and the base with Git, and checks the plan with `validateTodo`.
2. It asks every open window whether it has this very worktree open. None or
   several: it says so and sends nothing.
3. The one window gets the plan as data. `src/extension/agentTools/proposals.ts`
   parses it again, looks the worktree up among its own, reads HEAD, branch, base,
   upstream and the commits itself, and compares. Nothing the sender claims is
   used as a fact.
4. The graph shows our rebase editor with the plan, unless a dialog is open there.
   The window answers "shown" with a number for the proposal, and hangs up.
5. The click sends the number and the plan as the person left it. The window
   checks everything again, and only then runs the existing rebase. Base and range
   come from its own record, not from the page.
6. `ggl window proposal --id <id>` asks later what became of it.

**What happens to a proposal when...**

| ... | Result |
| --- | --- |
| another one is shown, checked or running | the second is refused as busy; none waits in a queue |
| any dialog is open in the graph, such as the person's own rebase | refused as busy; the dialog is not touched, and the tab doesn't come to the front |
| a rebase, merge, cherry-pick or revert is in progress | refused |
| there are uncommitted changes | shown; Start waits for the person's choice to stash them, as in their own rebase. Changes that appear later refuse the click |
| the person closed one | a pause of 30 seconds; at most 5 are shown in 10 minutes |
| the graph refreshes while it is shown | it stays |
| the tab is closed, the window reloads or the graph's page is rebuilt | closed, and its number starts nothing any more |
| the setting is turned off | it is taken off the screen, and says why |

**No start by accident.** The dialog can appear while the person types. It takes
no focus from another part of VS Code, Start is off for the first second, and
Ctrl+Enter and the letter keys do nothing until the person is in the list.

## Report

Not started.
