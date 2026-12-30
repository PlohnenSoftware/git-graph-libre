---
summary: >-
  AT20, large (idea 23): save one worktree's staged, unstaged and untracked work
  to a ref of our own and restore it, each after a click, refusing when unsafe.
---

# AT20 — Checkpoints

Status: claimed by Claude Opus 5.6 (claude-opus-5-6) on 2026-12-30 05:10

Needs: AT18

Branch: `agent/AT20`

Pull request title: `feat: add checkpoints with one-click restore`

Read first: "Checkpoints need care" in the memorandum; AD5

## Touch

- new: `src/backend/actions/checkpoint.ts`, `src/backend/queries/checkpoints.ts`,
  `src/agent/commands/checkpoint.ts`,
  `src/extension/agentTools/checkpointDialog.ts`
- `src/agent/channel/protocol.ts`, `src/agent/commands/index.ts`, the ref reads
  in `src/backend/queries/loadCommits.ts` and its engine filter in
  `src/backend/engine/commits.ts`, `package.json`, `package.nls*.json`,
  `l10n/*.json`
- new tests; `README.md`, `CHANGELOG.md`

## Do

Split into subslices first and record them here. Both snapshots stay reachable
from `refs/ggl/checkpoints/`; that ref stays out of every "all refs" view.
Warn that `push --mirror` would publish it, with never-committed files. Ignored
files are never saved. Save the present state before a restore. Refuse for
conflicts, changed submodules, index flags, another worktree's checkpoint or a
file in the way.

## Acceptance

Round trips are byte-exact with line-ending and filter settings, or refused;
each refusal is tested; the ref never appears in graph, search or Statistics.
If an engine source change is needed, stop: it needs its own slice.

## Report

Not started.
