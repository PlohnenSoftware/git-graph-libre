---
summary: >-
  Done, ships in 1.13.0 (`2026-12-24`, PR #124): "Prune Merged
  Branches…" in the local branch menu. Holds what is never offered, which
  branches start unticked, why each branch gets its own `git branch -d`, the
  Git behavior that was tested (upstream or HEAD decides, not the target;
  letter case; symbolic branches; bare repositories), the engine's
  `merged_branches` read with its timings, and one open question. Since
  `2026-12-25` a checkbox also prunes branches of leftover worktrees with those
  worktrees: what must hold before a folder is deleted, and how `git branch -d`
  is forecast from the refs.
---

# Prune merged branches (`2026-12-24`)

**Status:** done, merged with #124, ships in 1.13.0. The query is
`src/backend/queries/mergedBranches.ts`, the deletion
`src/backend/actions/pruneMergedBranches.ts`, the wording of the dialogs
`src/webview/pruneMergedDialog.ts`.

## The rules

- **Never offered:** the target, every branch checked out here or in another
  worktree, symbolic branches and the branches they stand for, remote branches
  and tags. If the worktrees cannot be listed, nothing is offered.
- **Unticked at first:** branches named `main` or `master`, those that any
  remote's `HEAD` names (`origin/HEAD`), and the one that the HEAD of a bare
  main repository names. This holds for every target. Others, such as
  `develop`, start ticked. All of them can be ticked by hand.
- **Checked again before deleting.** The action reads the state from Git, not
  from the engine, and refuses what is no longer offered.
- **One `git branch -d -- <branch>` each, never `-D`.** With several names in
  one command, only Git's translated text would say which one failed.
- Branches that `repository.hideBranches` hides are listed like the others.

## Branches of leftover worktrees (maintainer, `2026-12-25`)

A checkbox, off at first, adds the merged branches that another worktree has
checked out. Ticking it shows them in a list of their own, each with its folder
and its own tick; default branches start unticked there too. The worktree is
removed with the existing `removeWorktree()`, without `--force` and without
unlocking, and then the branch goes with `git branch -d`.

- **The order of the questions.** Removing a worktree deletes a folder, so
  `src/backend/queries/mergedInWorktrees.ts` first makes sure that the branch can
  go afterwards. A worktree stays when it is locked, when `git branch -d` would
  refuse the branch, when it has uncommitted or untracked files, or when its
  changes cannot be read. The dialog names each one that stays, with the reason.
- **Only one linked worktree may hold the branch.** The main worktree, the one
  the graph shows, and a branch that two worktrees hold are never offered.
- **Asked again for each branch, right before it is removed.** If the worktree
  has left the branch by then, the branch goes alone and the worktree stays.
- **A folder that is already gone** has nothing to lose. `git worktree remove`
  clears its record, which otherwise still blocks `git branch -d`.
- **Ignored files go with the folder.** Git does not count them as changes, and
  the dialog says so.
- The report lists the removed worktrees, and the host forgets them as after any
  other removal, also when another branch was kept.

**The forecast.** `git branch -d` has no dry run, and for a checked-out branch it
names only the worktree as the reason. So its rule is applied to the refs: the
upstream decides if that ref exists, else HEAD. It is read with
`git for-each-ref --merged=<upstream or HEAD>`, from the refs that are printed,
because simple-git takes a silent exit code 1 for success. What is not printed
counts as not deletable. `tests/backend/queries/mergedInWorktrees.test.ts` then
runs the real `git branch -d` in nine situations and compares.

## What Git does (tested with 2.56.1 on Windows)

- `git branch -d` compares a branch with its upstream, or with HEAD if it has
  none or the upstream is gone. It never looks at the chosen target. So a
  branch merged into the target can be refused while another branch is checked
  out. The dialog says so then, and the report repeats it.
- `%(refname:short)` prints `heads/<name>` when a tag has the same name, so full
  names are read.
- Where file names ignore case, `git checkout Feature` leaves HEAD at `Feature`
  for the branch `feature`. Git then deletes `feature` although it is checked
  out, so names that no branch has exactly are compared without case.
- Git deletes a symbolic branch that HEAD goes through, and the branch that a
  bare repository's HEAD names. Both leave a HEAD without a commit.
- A branch that is being rebased in another worktree is listed as detached
  there. It is offered, and Git refuses it.
- `git worktree remove` without `--force` refuses changed and untracked files,
  but deletes ignored ones without a word. With `status.showUntrackedFiles` set to
  `no` it deletes untracked files too, so the changes are read with
  `--untracked-files=normal`.
- It does not follow a linked folder (a junction such as a shared
  `node_modules`): the files behind the link stay. The worktree's folder can stay
  behind with only the link in it.

## The engine

`merged_branches` (`engine/native/core/src/merged.rs`, engine `2.0.2`, export
optional) fills the dialog, and `git for-each-ref` answers whenever it declines.
One walk looks for all branches, newest commit first. With a commit-graph file
it leaves a line of history below the lowest generation still wanted.

Medians of 9 on 100,000 commits and 201 branches, 50 of them not merged, release
build, Windows x64:

| Commit-graph | Engine | Git (two commands) |
| --- | --- | --- |
| yes | 16 ms | 92 ms |
| no | 262 ms | 390 ms |

## Open

Should a branch that is merged into the target, but not into HEAD, be deletable
without checking out the target first? Git allows that only if it is told
another upstream for the one command. That goes around its check, so it needs
the maintainer's decision.
