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

## Subslices

1. **Format and save.** One ref leads to a tree, not to a commit. The tree holds
   `checkpoint.json`, `details.json`, `index/` and `worktree/`. `git log --all`,
   `rev-list --all` and the engine pass over a ref that leads to no commit, so
   it stays out of every "all refs" view, also in other programs. HEAD's commit
   is only named. A file is stored as the bytes on disk, without filters; a
   clean CRLF file is its LF blob and a note, so that a repository with
   `core.autocrlf` does not store all its files again.
2. **Restore.** Under `index.lock`: read the present state, compare it with what
   the dialog showed, save it, look at each file again right before touching it,
   and put the new index in place last. Everything before that can be undone.
3. **Dialogs.** Palette commands to save, restore and delete. A request from
   `ggl` first shows a notification that takes no focus, then the same dialog.
4. **Command and channel.** `ggl checkpoint` lists; `save` and `restore` ask the
   window. The number of the request is the number of the checkpoint it makes.
5. **Docs and checks.**

## Rules

- What the present state's checkpoint could not hold is never overwritten or
  removed. Untracked files that a checkpoint does not know stay.
- A tree from a ref can come from anywhere: every path goes through Git's own
  check, and every blob is compared with the ID that was noted for it.
- The ref holds no path of this computer, because `push --mirror` publishes it.
- Not kept: file times, access lists, empty folders, repositories inside the
  worktree, and marks such as assume-unchanged, which are refused.

## Report

Not started.
