---
summary: >-
  AT20, large (idea 23): save one worktree's staged, unstaged and untracked work
  to a ref of our own and restore it, each after a click, refusing when unsafe.
---

# AT20 — Checkpoints

Status: done — awaiting integration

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

- **Agent / date:** Claude Opus 5.6 (`claude-opus-5-6`), 2026-12-30 15:30
- **Branch and commits:** `agent/AT20`, from `agents` at `c09f3d85`, all signed
  - `7af2d58b G` docs(kb): claim the checkpoints slice (AT20)
  - `20bb60c7 G` docs(kb): split the checkpoints slice (AT20)
  - `4d0b1985 G` feat(checkpoints): save and restore a worktree's uncommitted
    work (AT20)
  - `706ac158 G` test(checkpoints): keep the ref out of every view (AT20)
  - `716720a9 G` feat(checkpoints): ask before a checkpoint is saved or restored
    (AT20)
  - `e71feb06 G` docs(checkpoints): describe checkpoints and their limits (AT20)
  - `75a7adef G` test(checkpoints): give each refusal a test of its own (AT20)
  - `15d12aee G` style(backend): leave two unrelated files as they were (AT20)
  - `1d04c126 G` test(checkpoints): let each failing step of a restore have its
    test (AT20)
  - `c44df9bf G` fix(checkpoints): keep a success when its message can't be
    shown (AT20)
  - the commit with this report
- **Pull request:** none; nothing was pushed
- **Changelog and docs:** `CHANGELOG.md` `[Unreleased]` "Checkpoints"; README:
  the feature list, the new section "Checkpoints" (what is saved, not saved and
  refused, and the `git push --mirror` warning), "Command line for coding
  agents", "Reach an open window", the `checkpoint` bullet and the MCP list;
  Current Architecture names the new modules. The setting's description and the
  setup texts say that `ggl` can ask for a checkpoint
- **Files changed:** 52 files, +5,104/−87 before this report. New:
  `src/backend/checkpoint/` (`format`, `git`, `disk`, `state`, `store`, `plan`,
  `apply`), `src/backend/actions/checkpoint.ts`,
  `src/backend/queries/checkpoints.ts`, `src/agent/commands/checkpoint.ts`,
  `src/extension/agentTools/checkpointDialog.ts`, `checkpointText.ts` and
  `checkpointUi.ts`. Changed: `gitRunner.ts` (`runGuardedGit`: bytes in and out;
  Git started this way now gets a closed pipe as its input instead of the null
  device), the channel (`protocol.ts`, `client.ts`, `channelServer.ts`),
  `window.ts`, `windowNotes.ts` (now also holds `pickWindow`),
  `proposeRebase.ts`, `mcp.ts`, `instructions.ts`, `extension.ts`,
  `commandManager.ts`, `package.json` (three commands), and the five bundles and
  five `package.nls` files
- **Tests added or changed:** new `checkpoint.test.ts` (round trips),
  `checkpointRefusals.test.ts` (refusals, and a restore that fails at each
  step), `checkpointViews.test.ts` (the ref is in no view),
  `checkpointDesk.test.ts` (from `ggl` or a palette command through the channel
  to real Git) and `checkpointUi.test.ts`. Changed: `channel`, `proposals`,
  `cli`, `mcp`, `gitPathRescan` and `commandManager` tests, for the new
  dependency, command and count of commands (27 to 30)
- **Gates:** typecheck, strict Biome on the touched files, `l10n:check`,
  `kb:check` and `node esbuild.js` pass. Sonar: integrator
  - Linux, both whole Vitest projects at `1d04c126`: backend 3,280 passed,
    3 failed, 64 skipped; webview 2,073 passed, 1 failed. The same four fail on
    `agents` at `c09f3d85` with the same engine binary (`mailmapParity`,
    `reflogParity`, `worktrees`, `commitDetailsFileIcons`). That binary is from
    2026-12-28; a new one could not be built there offline. This slice changes
    no engine source. At `c44df9bf`, `tests/backend/agent` and
    `tests/backend/extension`: 1,043 passed, 4 skipped, none failed
  - Windows, the whole backend project at `75a7adef`, with an engine built from
    this branch: 3,255 passed, 7 failed, 84 skipped. Three were tests of this
    slice (one reached the time limit and disturbed the next two); since
    `1d04c126` that file passes (28 passed, 1 skipped). The other four are three in `gitPathRescan`
    and one in `remoteTags`, which failed in the same way in a full run of
    `c09f3d85`; that run was stopped once it had shown this. Alone,
    `gitPathRescan` passes on both. `commandManager.test.ts` has the same 9
    failures on both. The rest of the webview project was not run on Windows
  - A Windows run seemed to hang for 9 hours: the computer slept from 05:43 to
    14:44. No test was waiting for anything
- **Acceptance:**
  - Round trips are byte-exact with line-ending and filter settings, or refused:
    met. `checkpoint.test.ts` compares every byte, the index and `git status`
    for `core.autocrlf`, `eol`, mixed line ends, a clean and smudge filter and
    `working-tree-encoding`
  - Each refusal is tested: met, in `checkpointRefusals.test.ts`, and for what
    changes between the dialog and the click in `checkpointDesk.test.ts`
  - The ref never appears in graph, search or Statistics: met for Git and for
    the engine, in `checkpointViews.test.ts`
  - No engine source change: met
- **The warnings from the review of AT19:** no hook runs and no filter; stray
  `GIT_*` variables and replace refs change nothing; what is staged, unstaged
  or untracked is saved before a restore and never overwritten when it could not
  be; the state is read again under `index.lock` and each file right before it
  is touched; nothing after the work can turn a success into a failure. Each has
  a test
- **Deviations:**
  - `loadCommits.ts` and `engine/commits.ts` are unchanged. The ref leads to a
    tree, so no walk over all refs finds a commit in it
  - A third command, Delete Checkpoint, since the refs would otherwise stay for
    good. An agent can't ask for it
  - The channel keeps version 2: a window without this slice answers that it
    does not know the request
- **Not tried:** the dialogs in a real VS Code window (the tests use stand-ins
  for them), macOS, Git LFS itself, and worktrees near the limits of 20,000
  files and 512 MiB
- **Open questions:**
  - The safety policy (AT10) has no rule for checkpoints, so none is applied.
    `permitted` in `checkpointDialog.ts` is the place for one
  - Checkpoints never expire. Is a limit wanted?
  - Proposed rebases and checkpoint requests count their pauses and their limit
    of 5 in 10 minutes separately
  - AT19 changes the same places: expect conflicts in `protocol.ts`,
    `client.ts`, `channelServer.ts`, `window.ts`, `windowNotes.ts`, `mcp.ts`,
    `instructions.ts`, `commands/index.ts`, `extension.ts`, the `package.nls`
    files, the README and the tests that count commands and tools
