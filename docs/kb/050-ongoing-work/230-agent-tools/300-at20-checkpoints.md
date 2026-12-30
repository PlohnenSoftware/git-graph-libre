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
- "Unchanged" from Git is no proof of the same bytes: an edit can leave the size
  and the times as they were. A file's signature is taken before Git is asked, a
  save reads every file, and a restore reads each one again right before it
  replaces or removes it.
- A folder with a repository of its own is not ours, for a write and for a
  removal.
- `update-ref` always gets `--no-deref`: a ref below `refs/ggl/checkpoints/` can
  be another name for a branch.
- While a restore changes files, `index.lock` holds the ID of the checkpoint with
  what was there before, until the new index is in place.
- `ggl-unfinished-restore` in the worktree's Git folder lists the checkpoints that
  lead back from restores that did not end. It is written before the checkpoint is
  made and outlives the lock. An entry ends when its checkpoint is restored or
  deleted. While there is one, or the file can't be read, nothing of that worktree
  expires.
- An agent's words never stand in a dialog without quotation marks and without
  saying whose they are.
- Nothing expires unless a person has accepted a policy that says so and the
  worktree's own file says it too; the longer time counts. What was accepted goes
  by the folder's path, and another repository can be there now.
- Expiry runs after a save or a restore that is done, only for that worktree, and
  never for the checkpoints that this used or made. A list deletes nothing.
- A tree from a ref can come from anywhere: every path goes through Git's own
  check, and every blob is compared with the ID that was noted for it.
- The ref holds no path of this computer, because `push --mirror` publishes it.
- Not kept: file times, access lists, empty folders, repositories inside the
  worktree, the case of a name where Git doesn't notice it, and marks such as assume-unchanged, which are refused.

## Report

- **Agent / date:** Claude Opus 5.6 (`claude-opus-5-6`), 2026-12-30; first
  report 15:30, after the independent review 17:30
- **Branch and commits:** `agent/AT20`, rebased onto `agents` at `af168aee`, all
  signed
  - `ac442c13 G` docs(kb): claim the checkpoints slice (AT20)
  - `702d4cb8 G` docs(kb): split the checkpoints slice (AT20)
  - `7894caf3 G` feat(checkpoints): save and restore a worktree's uncommitted
    work (AT20)
  - `3bf9d9a4 G` test(checkpoints): keep the ref out of every view (AT20)
  - `3eee611e G` feat(checkpoints): ask before a checkpoint is saved or restored
    (AT20)
  - `5600f2aa G` docs(checkpoints): describe checkpoints and their limits (AT20)
  - `2beb4cda G` test(checkpoints): give each refusal a test of its own (AT20)
  - `ffca828a G` style(backend): leave two unrelated files as they were (AT20)
  - `e7a23a4f G` test(checkpoints): let each failing step of a restore have its
    test (AT20)
  - `6d3bc2d7 G` fix(checkpoints): keep a success when its message can't be
    shown (AT20)
  - `cb73a059 G` docs(kb): report the checkpoints slice (AT20): the state that
    was reviewed
  - `2604c330 G` feat(agents): give the safety policy rules for checkpoints
    (AT20)
  - `156496a1 G` fix(checkpoints): lose nothing to a change that Git has not seen
    (AT20)
  - `35d55de3 G` feat(checkpoints): follow the safety policy (AT20)
  - `bce6e76d G` test(checkpoints): make the lock tests independent of speed
    (AT20)
  - `39ced778 G` docs(checkpoints): describe the new refusals and the policy
    rules (AT20)
  - `f9bc5205 G` fix(checkpoints): name a file that can't be read (AT20)
  - the commit with this report
- **Pull request:** none; nothing was pushed
- **Changelog and docs:** `CHANGELOG.md` `[Unreleased]` "Checkpoints"; README:
  the feature list, the section "Checkpoints" (what is saved, not saved and
  refused, a restore that was cut off, and the `git push --mirror` warning),
  "Command line for coding agents", "Reach an open window", the `checkpoint`
  bullet, the MCP list and the two rules in "Safety policy"; Current Architecture
  names the new modules. The setting's description and the setup texts say that
  `ggl` can ask for a checkpoint
- **Files changed:** 57 files, +6,415/−93 before this report. New:
  `src/backend/checkpoint/` (`format`, `git`, `disk`, `contents`, `state`,
  `store`, `plan`, `apply`, `lock`), `src/backend/actions/checkpoint.ts`,
  `src/backend/queries/checkpoints.ts`, `src/agent/commands/checkpoint.ts`,
  `src/extension/agentTools/checkpointDialog.ts`, `checkpointText.ts` and
  `checkpointUi.ts`. Changed: `policy.ts` (two rules), `gitRunner.ts`
  (`runGuardedGit`: bytes in and out; Git started this way now gets a closed pipe
  as its input instead of the null device), the channel (`protocol.ts`,
  `client.ts`, `channelServer.ts`), `window.ts`, `windowNotes.ts` (now also holds
  `pickWindow`), `proposeRebase.ts`, `mcp.ts`, `instructions.ts`, `extension.ts`,
  `commandManager.ts`, `package.json` (three commands), and the five bundles and
  five `package.nls` files
- **Tests added or changed:** new `checkpoint.test.ts` (round trips),
  `checkpointRefusals.test.ts` (refusals, and a restore that fails at each
  step), `checkpointRaces.test.ts` (other programs at the same time, and a
  restore that is cut off), `checkpointViews.test.ts` (the ref is in no view),
  `checkpointDesk.test.ts` (from `ggl` or a palette command through the channel
  to real Git) and `checkpointUi.test.ts`. Changed: `check.test.ts` for the two
  rules; `channel`, `proposals`, `cli`, `mcp`, `gitPathRescan` and
  `commandManager` tests, for the new dependency, command and count of commands
  (27 to 30)
- **After the independent review.** Each fix has a test that fails on `cb73a059`:
  - An edit of the same size right after Git had looked was written over, or
    removed, and no checkpoint had it. Files are now looked at before Git, read
    in full for a save, and read again right before they are replaced or
    removed. A filter that keeps the size and is no longer configured is covered
    too
  - A restore removed a tracked file in a folder that had become a repository,
    and could not bring it back. Refused before anything is touched
  - Deleting a symbolic ref deleted the branch it led to (`--no-deref` now); an
    agent's description passed for the dialog's own words (quoted and attributed
    now); a save went ahead while another Git command had the index (it waits a
    moment and is refused now)
  - Smaller: the temporary file is private until it has its own permissions;
    permissions alone are restored; only known fields of `checkpoint.json` go
    on; one broken ref blocks nothing; a restore has the limits of a save; a
    failed or cut-off restore names the checkpoint that leads back; a file that
    can't be read is named
- **Decisions of the maintainer:** the safety policy can forbid checkpoints
  (`forbidCheckpoints`), and checkpoints never expire unless it asks for that
  (`expireCheckpointsAfterDays`). Rate limits stay separate. How they were read:
  - `forbidCheckpoints` keeps agents from asking, and not the person from using
    the palette, since the policy "binds only Git Graph Libre's own tools for
    agents"
  - Expiry counts only when a person has accepted it: otherwise a file that came
    with a branch could delete work. It runs when checkpoints are used in a
    window, not at a set time, and covers every worktree
- **Gates:** typecheck, strict Biome on the 53 touched files, `l10n:check`,
  `kb:check` and `node esbuild.js` pass. Sonar: integrator
  - Linux, both whole Vitest projects at `39ced778`: backend 3,348 passed,
    3 failed, 64 skipped; webview 2,073 passed, 1 failed. The same four fail on
    `agents` at `af168aee` with the same engine binary (`mailmapParity`,
    `reflogParity`, `worktrees`, `commitDetailsFileIcons`). That binary is from
    2026-12-28; a new one could not be built there offline. This slice changes
    no engine source
  - Linux, `tests/backend/agent` and `tests/backend/extension` at `f9bc5205`, the
    last code change: 1,111 passed, 4 skipped, none failed
  - Windows, the same two folders at `39ced778`: 1,094 passed, 19 skipped, none
    failed; the checkpoint tests again at `f9bc5205`: 109 passed, 8 skipped, none
    failed. The whole projects were not run again on Windows after the review
  - The reviewer's probes, from a copy. A second process that edits at a random
    moment lost 1 of 20 edits on `cb73a059` (Windows), and now none of 30 on
    Windows and none of 25 on Linux. A restore that was killed halfway came back
    in 14 of 14 tries on each. Random round trips, 90 on Windows and 120 on
    Linux: every byte and index entry came back. On Windows one file had another
    case in its name, which Git had not noticed either, and `git status` called
    one file changed that it had called clean before, with the same bytes and
    the same index entry
- **Acceptance:**
  - Round trips are byte-exact with line-ending and filter settings, or refused:
    met. `checkpoint.test.ts` compares every byte, the index and `git status`
    for `core.autocrlf`, `eol`, mixed line ends, a clean and smudge filter and
    `working-tree-encoding`
  - Each refusal is tested: met, in `checkpointRefusals.test.ts` and
    `checkpointRaces.test.ts`, and for what changes between the dialog and the
    click in `checkpointDesk.test.ts`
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
- **Known limits:**
  - A save reads every file: about 1 s for the 1,511 files of this repository,
    5 s the first time
  - Between the last look at a file and the rename or removal there is a moment
    that no check covers
  - An older `ggl` refuses a policy file with the new rules, as every unknown key
- **Not tried:** the dialogs in a real VS Code window (the tests use stand-ins
  for them), macOS, Git LFS itself, worktrees near the limits of 20,000 files and
  512 MiB, and a file that another program really keeps to itself on Windows (the
  tests stand in for the error)
- **For the integrator:** AT19 changes the same places: expect conflicts in
  `protocol.ts`, `client.ts`, `channelServer.ts`, `window.ts`, `windowNotes.ts`,
  `mcp.ts`, `instructions.ts`, `commands/index.ts`, `extension.ts`, the
  `package.nls` files, the README and the tests that count commands and tools
