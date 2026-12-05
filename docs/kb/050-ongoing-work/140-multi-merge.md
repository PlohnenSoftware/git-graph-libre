---
summary: >-
  Maintainer request (`2026-12-05`, branch `multi-merge`): merge several
  source branches into a target as a chain of two-parent merges, oldest tip
  first, built off history with `merge-tree`/`commit-tree` and made part of
  history only by a final fast-forward of the target, so the whole operation
  is atomic. Decisions MM1–MM4 (the multi-selection merges the selected
  commits, ancestors left out), the Git facts verified, design, limits and
  verification. Ships in 1.12.1.
---

# Multi-merge (`2026-12-05`)

**Status:** implemented on the `multi-merge` branch (cut from `main` at
`66ac2169`), worked directly by the agent in the main checkout at the
maintainer's request, for release 1.12.1, which is not yet released
(maintainer, `2026-12-05`: its CHANGELOG entry goes under `[1.12.1]`).
Awaiting the maintainer's hands-on test; move this record to History when it
reaches `main`.

## Request

The maintainer showed a graph in which several dependabot branches were
merged one after another, each merge commit taking the previous one as its
first parent, so the lanes fold into one diagonal "ladder". They asked for a
Git Graph Libre option that produces that pattern:

1. The user names the source branches and one target branch.
2. Each source's tip commit is found, and the tips are sorted from oldest to
   newest.
3. The two oldest tips are merged into a merge commit; that merge commit is
   merged with the next oldest tip; and so on, until no tip is left.
4. The target branch is fast-forwarded to the last merge commit.
5. A conflict appears for the user to resolve. If the user cancels, the
   multi-merge must not have happened at all: the chain is built in object
   space outside history, and only the final fast-forward makes it part of
   history, which makes the operation atomic.

## Maintainer decisions (`2026-12-05`)

- **MM1 — target outside the sources: it joins the chain.** When the
  target's tip is not an ancestor of any selected source tip (the target
  moved after the sources were cut), a plain fast-forward to the last merge
  is impossible. The target's tip is then sorted in with the source tips by
  the same date and merged like them, so the chain always contains it and
  the final fast-forward always applies. When the target is already inside
  the sources (the dependabot case), nothing changes from the algorithm
  above. Rejected: refusing up front.
- **MM2 — conflicts are resolved in the user's own working tree.** Like a
  rebase: HEAD is detached on the off-history chain, the conflicted merge
  shows in Source Control and VS Code's merge editor, and a banner above the
  graph offers Continue and Abort. Abort restores the original checkout; no
  branch moves until the final fast-forward. Entering a conflict needs a
  working tree without tracked changes; clean merges need nothing. Rejected:
  a temporary worktree in another window.
- **MM3 — entry points: the local branch menu ("Multi-Merge into This
  Branch…") and the multi-selection menu ("Multi-Merge Selected
  Commits…", renamed from "…Branches…" by MM4).** Rejected: a toolbar
  button.
- **MM4 — from the multi-selection, the selected commits are the sources
  (maintainer, `2026-12-05`, added mid-work).** Every selected row is merged
  as a commit, whether or not a branch points at it, except a commit that
  another selected commit already contains (an ancestor of it), which is
  left out. Git computes that set itself: `git merge-base --independent`
  drops duplicates and every input reachable from another input (verified:
  `main` given beside two branches cut from it came back dropped). The same
  filter applies to branch sources from the branch menu, because an ancestor
  branch adds nothing to the chain but a redundant merge commit. A selected
  commit that is the tip of a branch is still named by that branch in the
  merge message (local before remote-tracking); otherwise it is named as
  `commit '<hash>'`, which `git fmt-merge-msg` formats as `git merge` would
  (`Merge commit '<a>'; commit '<b>'`).

## Git facts verified (`2026-12-05`, Git 2.56.1, scratch repositories)

- `git merge-tree --write-tree -z --name-only --no-messages A B` exits `0`
  with the merged tree for a clean merge and `1` with the tree plus the
  conflicted paths for a conflicting one, touching neither index nor working
  tree. It computes the merge base itself (2.38+).
- **`git commit-tree` ignores `commit.gpgSign`**: with `commit.gpgsign=true`
  and a `gpg.program` that logs its calls, `commit-tree` wrote an unsigned
  commit without calling it. `commit-tree -S` signs, with the key from
  `user.signingkey` (the logged call was `--status-fd=2 -bsau <key>`). This
  repository requires signed commits (Commit signing), so the chain passes
  `-S` whenever `commit.gpgSign` is true.
- `git fmt-merge-msg --into-name <target>` turns FETCH_HEAD-shaped lines on
  stdin (`<oid>\t\tbranch 'x' of .`, `remote-tracking branch 'origin/x' of
  .`) into exactly the title `git merge` writes: `Merge branches 's1' and
  's2'`, `Merge branch 's1', remote-tracking branch 'origin/x' into
  feature`, the ` into <target>` suffix dropped for `main`/`master` by
  `merge.suppressDest`, and the `merge.log` shortlog appended when that is
  configured. `git merge --no-ff --no-edit s1 s2` on a branch `tmpm` wrote
  `Merge branches 's1' and 's2' into tmpm`, the same shape.
- On a detached HEAD at an off-history merge commit, `git merge --no-ff -m
  <msg> <commit>` stops with `MERGE_HEAD`, `MERGE_MSG` (our message plus a
  `# Conflicts:` comment) and unmerged paths; after resolving and staging,
  `git commit --no-edit` writes the two-parent merge with our message, still
  detached.

## Design (`2026-12-05`)

**The chain** (`src/backend/actions/multiMerge.ts`, `startMultiMerge`):

1. Refuse before touching anything: Git older than 2.38, a multi-merge,
   rebase, merge, cherry-pick or revert already in progress, a target that
   does not exist or that another worktree has checked out.
2. Resolve the sources: a branch (`refs/heads/<x>` or `refs/remotes/<x>`) to
   its tip; a selected commit to itself, named by the branch the webview
   labeled it with only while that branch still points at it. Duplicates
   collapse to the first.
3. Keep what `git merge-base --independent` returns (MM4), then drop what
   the target already contains (`merge-base --is-ancestor <tip> <target>`).
   Nothing left is the error "Everything selected is already merged".
4. If no remaining tip contains the target's tip, add the target's tip as a
   commit of the chain (MM1).
5. Sort oldest first by the graph's own `dateType` (author date by default,
   `%at`/`%ct`), ties by name.
6. Fold: `merge-tree --write-tree <chain> <tip>`, then `commit-tree -p
   <chain> -p <tip> -m <message> [-S]` for each clean merge. The first merge
   names both of its commits when the oldest is a source (`Merge branches 'a'
   and 'b'`); when the oldest is the target it names only the other, as a
   plain merge into the target would. Messages come from `git fmt-merge-msg
   --into-name <target>`.
7. Fast-forward: with the target checked out here, `git merge --ff-only
   <last>` (refuses over conflicting local changes, so the operation stays
   atomic); with it checked out nowhere, `git update-ref -m "multi-merge:
   fast-forward <target>" refs/heads/<target> <last> <old>`, which moves it
   only if it still holds its old tip. In both cases the target must still be
   at the tip it had when the multi-merge began.

**A conflict** (MM2). The first stop needs a working tree without changes to
tracked files ("… Nothing was changed." otherwise). It writes the record
`$GIT_DIR/ggl-multi-merge/state.json` (`src/backend/multiMerge/state.ts`:
target and its old tip, the original checkout, signing, the stopped merge's
first parent, commit and message, the commits still to merge, step and
total), detaches HEAD at the chain so far, and runs `git merge --no-ff
--no-log -m <message> <commit>`, which leaves `MERGE_HEAD` and the conflict
for Source Control and the merge editor. If Git merges anyway (a `rerere`
resolution), the chain simply goes on. Any failure in that first stop
unwinds to the original checkout and removes the record.

- **Continue** (`continueMultiMerge`) commits the open merge with `git commit
  --no-edit` (refused while unmerged paths remain), or accepts a merge the
  user committed themselves (HEAD's parents are the recorded pair), or runs
  a merge the user aborted by hand again. It refuses uncommitted changes
  left beside the resolution, then builds the rest of the chain off history
  as above; a later conflict stops the same way. When the chain is done it
  records `phase: "finishing"`, restores the original checkout and
  fast-forwards; if the fast-forward fails, the record stays and Continue
  retries it.
- **Abort** (`abortMultiMerge`) runs `git merge --abort` if a merge is open,
  checks out the original branch (or detached commit) again and removes the
  record. No branch moved, so nothing else needs undoing; the chain's
  commits are unreachable and go with `git gc`.

**The webview.** The branch menu item opens a checklist of every other local
and remote-tracking branch (no `origin/HEAD` aliases), with a filter, which
waits for two ticks. The multi-selection item (two or more real commit rows)
lists the commits and a target select, the checked-out branch first, and
offers only local branches no other worktree holds. Both send
`multiMerge { target, sources }`. `loadOperationState` reports the record
first, as `multiMerge` beside the unmerged paths; the rebase banner's slot
then shows `multiMergeBanner.ts`, which shares the rebase banner's classes,
conflict list, `(n of m)` progress and Continue/Abort strings ("one name and
one shape"). The new `checklist` dialog input (`src/webview/dialogChecklist.ts`)
is general: a filter field over a capped, scrolling block of `.checkRow`
rows whose value is the ticked values joined by newlines. Visibility
switches: `branch.multiMerge`, `commit.multiMergeSelection`.

## Known limits

- Clean merges are written by `commit-tree`, so no `pre-merge-commit`,
  `prepare-commit-msg` or `commit-msg` hook runs for them; a resolved
  conflict is committed by `git commit`, which runs the commit hooks as
  usual. Running hooks for every merge would need every merge in a working
  tree, which the off-history design avoids on purpose.
- Merges and the fast-forward of a target checked out here leave the
  working tree's untracked files alone, like `git merge`; a conflict stop
  still needs tracked changes committed or stashed first.
- Git 2.38 or newer (`merge-tree --write-tree`); older Git refuses up front.

## Verification (`2026-12-05`)

- `tests/backend/actions/multiMerge.test.ts`, 18 real-Git cases: the ladder
  with oldest-first ordering by date (not name), a target checked out
  nowhere (`update-ref`, reflog message, HEAD untouched), remote-tracking
  names, MM1 (target joins the chain), MM4 (an ancestor among the selected
  commits left out, a commit named by its branch or by hash), "already
  merged", another worktree's target, old Git, signing through a fake
  `gpg.program` (`gpgsig` present), a conflict stop (`MERGE_HEAD`, detached
  HEAD, target unmoved, the banner state), Continue after staging, Continue
  after the user's own commit, a second stop later in the chain, Continue
  over unmerged paths refused, Abort back to the original checkout, a
  conflict over local changes refused with nothing changed, and a second
  start refused while one is stopped.
- `tests/backend/multiMerge/state.test.ts` (record round trip and ten
  malformed records read as none), `tests/backend/utils/gitRunnerExitCodes.test.ts`
  (`runGitAllowingExitCodes`), `tests/webview/multiMergeDialog.test.ts` and
  `tests/webview/multiMerge.test.ts` (both entry points, the checklist's
  filter and blocking note, the visibility switch, the payloads, and the
  banner's Continue and confirmed Abort).
- Rendered headlessly (Qt WebEngine under `xvfb-run`, the real `media/*.css`,
  DOM snapshots taken from the real webview in jsdom; Dark Modern token
  values typed in rather than read from VS Code). The first render caught a
  real defect: the form cell's `white-space: nowrap` laid every checklist
  row on one line and scrolled the block sideways; the rows are now
  block-level flex boxes. The banner matches the rebase banner.
