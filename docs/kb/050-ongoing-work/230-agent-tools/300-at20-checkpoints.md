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
  by the folder's path, and another repository can be there now. If that one has
  the rule in its own file as well, it counts there too.
- Whether a lock is ours is asked by its path both times. A handle and a path can
  give another device for one file (Node 22.15 on Windows, so VS Code 1.101).
- Expiry runs after a save or a restore that is done, only for that worktree, and
  never for the checkpoints that this used or made. A list deletes nothing.
- A tree from a ref can come from anywhere: every path goes through Git's own
  check, and every blob is compared with the ID that was noted for it.
- The ref holds no path of this computer, because `push --mirror` publishes it.
- Not kept: file times, access lists, empty folders, repositories inside the
  worktree, the case of a name where Git doesn't notice it, and marks such as assume-unchanged, which are refused.

## Report

- **Agent / date:** Claude Opus 5.6 (`claude-opus-5-6`), 2026-12-30; first
  report 15:30, after the first review 17:30, after the second one 18:25,
  after the third one 19:16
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
  - `532b5f70 G` docs(kb): report the checkpoints slice after its review (AT20):
    the state of the second review
  - `0a182cb6 G` feat(agents): let a person revoke an accepted policy (AT20)
  - `e30c4f52 G` fix(checkpoints): let no expiry take the way back (AT20)
  - `dd58016d G` docs(kb): report the second review of the checkpoints slice
    (AT20): the state of the third review
  - `f19458ff G` fix(checkpoints): know our own lock on Node 22.15 (AT20)
  - `116a408f G` fix(checkpoints): name the way back that fits the cut-off restore
    (AT20)
  - `582a256d G` feat(agents): let a policy be revoked without trust (AT20)
  - `b3851ca7 G` docs(checkpoints): say when an accepted age counts for another
    repository (AT20)
  - the commit with this report
- **Pull request:** none; nothing was pushed
- **Changelog and docs:** `CHANGELOG.md` `[Unreleased]` "Checkpoints"; README:
  the feature list, the section "Checkpoints" (what is saved, not saved and
  refused, a restore that was cut off, and the `git push --mirror` warning),
  "Command line for coding agents", "Reach an open window", the `checkpoint`
  bullet, the MCP list, and the two rules and `ggl policy revoke` in "Safety
  policy"; Current Architecture
  names the new modules. The setting's description and the setup texts say that
  `ggl` can ask for a checkpoint
- **Files changed:** 59 files, +7,162/−119 before this report. New:
  `src/backend/checkpoint/` (`format`, `git`, `disk`, `contents`, `state`,
  `store`, `plan`, `apply`, `lock`, `unfinished`),
  `src/backend/actions/checkpoint.ts`,
  `src/backend/queries/checkpoints.ts`, `src/agent/commands/checkpoint.ts`,
  `src/extension/agentTools/checkpointDialog.ts`, `checkpointText.ts` and
  `checkpointUi.ts`. Changed: `policy.ts` (two rules), `commands/policy.ts`
  (`revoke`), `gitRunner.ts`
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
- **After the third review.** One must-fix, and three smaller points. Each change
  of code has a test that fails on `dd58016d`:
  - With Node 22.15.1 on Windows, so in VS Code 1.101 and 1.102, no restore worked
    and each left `index.lock` behind. `lstat` gives the device 0 there and an open
    handle the real one, and the two were compared. The lock is now asked by its
    path both times
  - After a second restore that was cut off, the message names the earlier way
    back only when that one was being restored, and else the new one
  - `ggl policy revoke` needs no trust, and then reads no file of the repository
  - The README no longer says that what was accepted for another repository in the
    same folder can never delete work: it can when the one there now has the rule
    in its own file too
- **After the second review.** Its two must-fixes were both about expiry. Each
  fix has a test that fails on `532b5f70` (22 fail there):
  - Expiry deleted the only way back from a restore that was cut off, once
    somebody had deleted `index.lock`, after a second crash, after a crash while
    the new index was written, and when the computer slept during a restore. A
    note in the worktree's Git folder now outlives the lock, and nothing of the
    worktree expires while it names a checkpoint. A person clears it by restoring
    or deleting each checkpoint that it names; the list marks them. Expiry runs
    after a save or a restore that is done, and spares what was just saved,
    restored or left. The test that expected the checkpoint to go with the lock is
    turned around
  - Another repository in the same folder lost its checkpoints to what was
    accepted for the first. The worktree's own `.ggl-policy.json` now has to hold
    the rule too, and the longer time counts, also over what the dialog said
  - Smaller: `ggl policy revoke`; a list that is closed deletes nothing; the
    dialog of a restore says how long the way back stays; a time that we would
    not have written makes nothing expire; the lock of another command that came
    in between is left alone, and the restore is undone; a restore also clears
    the half files that earlier ones left
- **After the first review.** Each fix has a test that fails on `cb73a059`:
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
    with a branch could delete work. It runs after a save or a restore in a
    window, not at a set time
  - It covers only the worktree that was saved or restored, since each worktree
    has a policy file of its own. The checkpoints of a worktree that is gone
    therefore stay until a person deletes them
- **Gates:** typecheck, strict Biome on the 55 touched files, `l10n:check`,
  `kb:check` and `node esbuild.js` pass. Sonar: integrator
  - Linux, both whole Vitest projects at `b3851ca7`, the last code change: backend
    3,374 passed, 3 failed, 64 skipped; webview 2,073 passed, 1 failed. The same
    four fail on `agents` at `af168aee` with the same engine binary
    (`mailmapParity`, `reflogParity`, `worktrees`, `commitDetailsFileIcons`). That
    binary is from 2026-12-28; a new one could not be built there offline. This
    slice changes no engine source
  - Windows, `tests/backend/agent` and `tests/backend/extension` at `b3851ca7`:
    1,117 passed, 20 skipped, 2 failed, both in `gitPathRescan.test.ts`
    ("finds repositories when git.path is a list…", "opens the graph on another
    repository…"). They fail in the same way on `agents` at `af168aee` (3 of 3
    runs of `tests/backend/extension`), and pass when that file runs alone. The
    whole projects were not run again on Windows after the reviews
  - Windows with Node 22.15.1, the lowest that VS Code 1.101 brings: the
    checkpoint and policy tests pass (267 passed, 8 skipped). A probe that
    restores twice, saves and runs `git add` passes on Electron 35.5.1 (it failed
    there before) and 37.2.3 and on Node 20.18.0, 22.15.1, 22.17.0, 22.18.0,
    22.19.0, 22.21.1 and 26.15.0. With Node 22.15.1, 14 of 14 restores that were
    killed halfway came back, and 11 of 11 that were killed while the new index
    was written
  - The probes of both reviews, from copies on Windows at `e30c4f52`. Those of the
    second review were adapted: the policy file is written as well, and a save
    follows the closed list, or nothing would expire at all. What is old and was
    not just used goes, as the rule asks; every way back, and everything that
    another repository or a changed file made go, stays. A checkpoint that was
    saved with the clock three days behind still goes at the next save under a
    rule of one day. A restore
    that was killed halfway came back in 25 of 25 tries, and the note was there
    each time. A second process that edits at a random moment lost none of 26
    edits (1 of 20 on `cb73a059`). Of 25 random round trips one ended with another
    case in a file's name, which Git had not noticed either; no byte was lost
  - Before the second review, at `39ced778`: 90 random round trips on Windows and
    120 on Linux, 25 edits by a second process and 14 killed restores on Linux,
    with no byte lost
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
  - The age is what the computer's clock says. A checkpoint that was saved while
    the clock was wrong can expire too early, but not in the job that made it
  - What is accepted for a folder still applies to another repository there, as
    AT10 made it. For its other rules that can only forbid
- **Not tried:** the dialogs in a real VS Code window (the tests use stand-ins
  for them), macOS, Git LFS itself, worktrees near the limits of 20,000 files and
  512 MiB, and a file that another program really keeps to itself on Windows (the
  tests stand in for the error)
- **For the integrator:** AT19 changes the same places: expect conflicts in
  `protocol.ts`, `client.ts`, `channelServer.ts`, `window.ts`, `windowNotes.ts`,
  `mcp.ts`, `instructions.ts`, `commands/index.ts`, `extension.ts`, the
  `package.nls` files, the README and the tests that count commands and tools
