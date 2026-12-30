---
summary: >-
  AT19, large (ideas 21 and 22): an agent proposes a commit with exact hunks, a
  new dialog shows it, and it is committed through an index of its own.
---

# AT19 — Propose a commit

Status: claimed by Muse Code (muse-wonder-full-1.0) on 2026-12-30 01:00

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

### Subslices (recorded 2026-12-30)

- **S1 Backend data and command.** `src/agent/proposal.ts` gains the commit
  proposal (`CommitProposal`, per-file hunks against HEAD) with the strict
  parser both sides share, and a patch builder that is the only way hunks
  become Git input. `src/agent/channel/protocol.ts` gains the
  `propose-commit` request (protocol 3). New
  `src/agent/commands/proposeCommit.ts` (`ggl propose-commit`) records HEAD,
  branch and the HEAD entries of the proposed files, refuses during a running
  operation, checks that the patch applies to a scratch index from HEAD, and
  sends it to the one window with the worktree open. Registered in
  `src/agent/commands/index.ts`; `batch` never asks a person, MCP marks it as
  asking one.
- **S2 Commit action.** New `src/backend/actions/commitProposal.ts` runs the
  click: a temporary index (`GIT_INDEX_FILE` under the per-worktree Git
  folder) seeded from the recorded HEAD with `read-tree`, the shown patch
  applied with `apply --cached`, the tree compared, then an ordinary
  `git commit` on that index (`-F` file, `--cleanup=verbatim`, no
  `--no-verify`, no signing override), so hooks and signing are the person's
  own. The real index is never the commit's index; after a successful commit,
  entries that held only the old HEAD are moved to the new HEAD, entries with
  staged work keep their blob. Work-tree files are never written.
- **S3 Window desk and policy.** `src/extension/agentTools/proposals.ts`
  takes commit proposals on the same one-at-a-time desk as rebases (busy,
  pause and rate rules shared): on arrival it re-reads HEAD, branch, the
  operation state and the HEAD entries itself, re-checks the patch on a
  scratch index, and applies the AT10 policy through `checkStep`
  (`operation: "commit"`) on arrival and again at the click — an error or
  `policyAllows: false` refuses. The rebase desk's own policy wiring is left
  to its slice. Outcomes reuse `window proposal --id`.
- **S4 Dialog and wiring.** New `src/webview/proposalDialog.ts` renders the
  commit dialog (worktree, branch, full HEAD, editable message, every file
  and hunk in full with hidden characters written out, armed Commit button).
  `src/types.ts`, `src/extension/messageHandler.ts`,
  `src/extension/webviewPanel.ts` and `src/webview/main.ts` carry it like the
  rebase proposal; `media/dialogs.css` styles it; `l10n/*.json` and
  `src/extension/webviewL10n.ts` hold its strings. Hunks come from the desk's
  record at the click, never from the page; the page sends only the id, the
  message as left, and whether it was edited.
- **S5 Tests and docs.** New `tests/backend/agent/commitProposals.test.ts`
  and `tests/webview/proposalDialog.test.ts`, updates to the channel, CLI and
  MCP lists; `README.md` and `CHANGELOG.md`.

## Acceptance

The commit holds exactly the shown hunks; the person's other staged and unstaged
work is byte-identical; line endings and filters are tested.

## Report

Not started.
