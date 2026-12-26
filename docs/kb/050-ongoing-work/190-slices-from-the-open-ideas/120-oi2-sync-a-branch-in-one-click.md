---
summary: >-
  OI2, medium, TypeScript only: Sync fetches one branch, then fast-forwards, pushes
  after a question, or lets the user choose rebase or merge. An opt-in Workflow
  Shortcut with a toolbar button and a menu item. Never forces, and undoes a rebase
  or merge that conflicts. Holds each state with its Git commands, all tried in test
  repositories, two dangers that ahead and behind don't show, the files, the traps
  and the tests.
---

# OI2 — Sync a branch in one click

Status: claimed by Muse Wonder Full 1.0 (muse) on 2026-12-26

Needs: —

Branch: `feat/sync-branch`

Pull request title: `feat(branches): sync a branch with its upstream in one click`

Read first: "Product Design and Workflow Shortcuts" (Rules); "Technical notes from
F-GitGraph", parts 4 and 9

## Touch

- `src/backend/queries/branchSyncState.ts`, new: fetch, then say where the branch
  stands
- `src/backend/actions/syncBranch.ts`, new: do the one thing that was chosen
- `src/backend/types/queries.types.ts`, `actions.types.ts`,
  `src/extension/messageHandler.ts`
- `src/webview/main.ts`, and `src/webview/syncBranch.ts`, new, for the dialogs'
  texts and inputs, as `pruneMerged` does it
- The setting: see "The setting"
- `l10n/` and `package.nls*.json`, five languages each; `README.md`;
  `CHANGELOG.md`

## Why

Bringing a branch up to date takes up to three actions today: Fetch, then Pull or
Rebase, then Push. The user has to know which of them fits. Sync looks first and
then does the one that fits.

## In short

It fetches that one branch, then:

| Where the branch stands | What happens |
| --- | --- |
| Same as the upstream | A short note: up to date |
| Behind | Fast-forward, without a question |
| Ahead | A question that names the remote and the number of commits, then push |
| Both have new commits | The user chooses rebase or merge, then push |
| The remote branch was rewritten | Nothing. A note says so |
| Pushes go to another remote | Never pushes. Fast-forward still works |

## Chosen, open to change by the maintainer

| Question | Choice |
| --- | --- |
| Setting? | `git-graph-libre.showSyncBranch`, off by default, under Workflow Shortcuts. Sync joins several commands, and by our rules the default has only single ones |
| Where? | A toolbar button for the checked-out branch, beside Pull. "Sync with origin/main…" in the menu of each local branch that has an upstream, below Pull |
| Fast-forward without a question? | Yes. The click asked for it, and nothing can get lost |
| Conflicts | **Sync undoes the rebase or merge**, names the files, and all is as before. Whoever wants to solve them uses Rebase or Merge from the menu. Our banner then helps with the rebase |
| Uncommitted changes | A fast-forward leaves them alone, or Git refuses. Rebase and merge need a clean worktree |
| Branch checked out in another worktree | Sync works there, and only when it is clean |
| Both have new commits, branch isn't checked out anywhere | A note: check it out first. Rebase and merge need a worktree |
| Preselected: rebase or merge? | What `git pull` would do: `branch.<name>.rebase`, then `pull.rebase`, else merge |

## Two dangers that ahead and behind don't show

Both came up while trying the cases, `2026-12-25`. Each would push something that
the user doesn't expect.

**1. Someone rewrote the remote branch.** A colleague removes the commit `shared2`
from the branch and forces a push. We still have it. The numbers then say "2
ahead, 1 behind", as in a normal case, and a merge with a push **brings the
removed commit back**. If they only removed it, the numbers say "1 ahead", and a
plain push brings it back.

Git can tell, because it remembers where `origin/x` stood before:

```text
git merge-base --fork-point refs/remotes/origin/x refs/heads/x     → commit F
git merge-base --is-ancestor F refs/remotes/origin/x               → 1: rewritten
```

`F` is the last state of the remote branch that ours is built on. Normally it is
still part of the remote branch. Checked: right in the rewritten case, in the one
with a removed commit and in a normal one. If the first command finds nothing
(exit code 1, for example because the remote branch's reflog is gone), go on as
normal.

Sync then does nothing and says that the remote branch was rewritten. It must not
advise our Rebase: `git rebase origin/x` replays `shared2` too, and brings it back.
Tried on the same example:

| Command | Own commits afterwards |
| --- | --- |
| `git rebase origin/x` | `mine` and `shared2` |
| `git rebase --fork-point origin/x`, `git pull --rebase` | `mine` |

The note can name two ways that work today: an interactive rebase that drops the
removed commits, or Pull with its force option, which gives up the user's own commits
too. Offering `--fork-point` in Sync would be a good next step, but not in this slice.

**2. Pushes go to another remote.** With a fork, a branch often follows
`upstream/main`, but is pushed to `origin`. Sync would push to the original
project. `branchPushDefaults()` (`src/backend/queries/branchPushDefaults.ts:27`)
already reads both names. If they differ, Sync only fast-forwards. When there is
something to push, it says that this branch is pushed elsewhere, and to use Push.

## How it works

Two messages, as in Prune Merged Branches: read first, then ask or act.

**1. `branchSyncState`, a query.** It gets repository, branch and `requestId`. The
page shows "Fetching origin/main…" meanwhile. Steps:

1. Read upstream and push remote in one call:

   ```text
   git for-each-ref --format=%(refname)%00%(upstream)%00%(upstream:remotename)%00
     %(upstream:remoteref)%00%(push:remotename) refs/heads/<branch>
   ```

   (One line.) Take the row whose full name matches. `refs/heads/a` also lists
   `refs/heads/a/b`.
2. No upstream, or the remote is `.` (the upstream is a local branch): stop with
   that reason.
3. Find the worktree that has the branch, from `git worktree list --porcelain -z`
   (`parseWorktreeList()`).
4. `git fetch <remote> <remoteref>`, with the full name `refs/heads/…`. That moves
   `origin/x` and brings no tags.
5. If it fails: `git ls-remote --exit-code <remote> <remoteref>`. Exit code 2
   means that the branch is gone on the remote. With any other, show the error of
   the fetch.
6. `git rev-list --left-right --count refs/heads/<b>...<upstream>` prints ahead,
   then behind.
7. If ahead isn't 0: the check for a rewritten branch.
8. If both aren't 0: is the worktree clean, is another operation in progress
   (`rebaseStateDirOf()`, `otherOperationOf()` in `operationState.ts`), and which
   files would conflict in a merge? For the last one:

   ```text
   git -c core.quotePath=false merge-tree --write-tree -z --name-only --no-messages
     refs/heads/<b> <upstream>
   ```

   Exit code 1 means conflicts. It touches no file. `parseMergeTreeOutput()`
   (`rebasePrediction.ts`) reads the answer. It needs Git 2.38; without it, leave
   this out.

The answer holds the state, both numbers, the remote's names, the folder of the
worktree, and **the hashes of both tips**.

**2. What the page does with it**

| State | Page |
| --- | --- |
| Up to date, or a reason to stop | `showInfoDialog()` |
| Behind | Sends `syncBranch` at once |
| Ahead | "Push 3 commits to origin/main?" |
| Both | "main has 2 new commits, origin/main has 5." A choice of rebase or merge, with "Merging would conflict in: …" when known. Button: "Sync and push" |

**3. `syncBranch`, an action.** It gets branch, method (`fastForward`, `push`,
`rebase` or `merge`) and the two hashes. It reads the tips again first. If one has
moved, it stops: "The branch has changed meanwhile. Sync again."

| Method | Commands |
| --- | --- |
| `fastForward`, checked out | `git -C <folder> merge --ff-only <upstream>` |
| `fastForward`, not checked out | `git fetch . <upstream>:refs/heads/<b>`. Local, no network. Git refuses anything but a fast-forward |
| `push` | `git push --porcelain <remote> refs/heads/<b>:<remoteref>` |
| `rebase` | `git -C <folder> rebase <upstream>`, then push |
| `merge` | `git -C <folder> merge --no-edit <upstream>`, then push |

After a failed `rebase`: read the files with `git diff --name-only --diff-filter=U
-z`, then `rebase --abort`. The same for `merge`, with `merge --abort`. Only abort
what this action started: check for the state folder (`rebase-merge`,
`rebase-apply`) or `MERGE_HEAD`, because Git may have refused before it began.

If the push is refused after a rebase or merge, someone else was faster. The local
result stays, and the message says: "Rebased, but not pushed: origin/main has new
commits. Sync again."

Both parts use the Git CLI only, so the engine's version doesn't change.

## The setting

`showPullButton` shows every place that a new one needs:

| File | Line of `showPullButton` |
| --- | --- |
| `package.json`; `package.nls.json` and its four translations | 906; 141 |
| `src/config.ts`, `src/types.ts` | 232, 359 |
| `src/extension/webviewHtml.ts`, `src/webview/global.d.ts` | 100, 53 |
| `src/webview/settingsGroups.ts` | 35 |
| `src/webview/main.ts` | 3040, 10239 |
| `README.md` | 270 |
| Tests: `config`, `manifest`, `graph`, `remoteFilterDropdown`, `settingsSearch` | |

The menu item needs no entry in `contextMenuActionsVisibility`: it shows only when
the setting is on.

## Steps

One commit each, with its tests:

1. The query, and its tests with real repositories.
2. The action, and its tests.
3. The setting.
4. The menu item and the dialogs. `requestMergedBranches()` and
   `loadMergedBranches()` (`main.ts:6339`) show how to ask, wait, and drop an
   answer that nobody waits for any more. Put the item into
   `appendBranchRemoteItems()` (`:6277`).
5. The toolbar button. `resolveToolbarPullState()` (`src/webview/toolbarPull.ts`)
   already says when there is no upstream, no branch or no worktree. Share it,
   don't copy it.
6. README, changelog, translations.

Register the action with `registerAction()` (`messageHandler.ts:863`). It then has
telemetry, log and error dialog like all others. Its title goes into the table at
`main.ts:10304`.

## Traps

- **Never `--force`, and no `--force-with-lease` either.** After a rebase onto the
  upstream, a normal push is enough.
- **The branch can have another name on the remote.** `pushBranch()` pushes the
  same name. Sync needs `<local>:<remote>`.
- **Don't look for words in Git's messages.** Git translates them (FG4). Exit
  codes, state folders and `!` at the start of a line of `push --porcelain` are
  enough. A refused push looks like this, with exit code 1:

  ```text
  !	refs/heads/both:refs/heads/both	[rejected] (non-fast-forward)
  ```

- **A branch gone on the remote still exists here.** After the failed fetch,
  `origin/x` is still there with its old commit, and the numbers would say "up to
  date".
- **`git fetch . a:b` refuses a branch that is checked out** in any worktree. Then
  only `merge --ff-only` in that folder works.
- **`git fetch . a:b` and `merge --ff-only` differ in what they protect.** The
  first moves only the name. The second also changes the files, and stops when it
  would overwrite one with changes.
- **`git -C`, not `.cwd()`** for another worktree. `.cwd()` moves the shared
  client for good (WT1). `readWorktreeChanges()`
  (`src/backend/actions/worktree.ts:390`) does it right.
- **Rebase drops the user's own merge commits**, unless `rebase.rebaseMerges` is
  set. Say so in the dialog when there are any (`git rev-list --merges --count
  <upstream>..<branch>`).
- **Leave the user's Git hooks on.** No `--no-verify`. A hook that refuses the
  push is a normal error.
- Pull and Push run without a time limit, and the user can close the waiting
  dialog. An answer that comes later must open nothing.

## Tests

Backend, with real repositories: a bare one as server, two clones. Model:
`tests/backend/actions/branchRemoteWorktrees.test.ts`.

- Each row of the table under "In short".
- Another name on the remote; a local upstream; no upstream; a branch gone on the
  remote.
- A rewritten remote branch, and one that only lost its last commit: **no push, in
  both.**
- Conflict in rebase and in merge: HEAD, branch, index and files are as before,
  and the message names the files.
- Branch in another worktree: clean, and with changes. The shared client still
  answers from its own repository afterwards.
- Someone pushes between question and answer: the push is refused, nothing is
  forced.
- The local branch moves between question and answer: nothing happens.
- Run some of them with Git speaking another language (FG4 says how).

Page: which dialog comes for which state, that "behind" asks nothing, that an old
answer opens nothing, and that button and item are absent without the setting.

## Not in this slice

- Numbers for ahead and behind on the branch labels.
- Syncing all branches at once.
- Solving conflicts inside Sync.
- Repairing a branch whose remote was rewritten.
- A first push of a branch without an upstream. That is Push.

## Acceptance

- With the setting off, nothing in the page changes.
- With it on, one click on the button brings a branch that is behind up to date.
- No case pushes without a question, and none forces.
- After every failure the message says what is still as before and what isn't.
- The full gate, and a look at it in VS Code with a real remote.

## Report

Not started.
