---
summary: >-
  Untriaged (audited `2026-12-13`); `rbalet`, `2026-12-10`, label `bug`:
  double-clicking a remote branch whose local counterpart is already checked out
  opens the "Local branch already exists" dialog with "Switch to branch" as the
  primary button, which is a no-op; also asks to auto fast-forward without a
  dialog when there are no local changes. Verified: `showExistingLocalBranchDialog()`
  in `src/webview/main.ts` checks `otherWorktreePath(existing)` but not
  `existing === this.gitBranchHead`. Assessment: split verdict — Part 1 is a
  real bug (omit "Switch to branch" and offer "Fast-forward to <remoteRef>"
  primary + "Create another branch…"); Part 2 conflicts with the maintainer's
  standing explicit-action policy (#39/#40/#45, Y14).
---

# Issue #68: existing-local-branch dialog offers no-op switch on checked-out branch

**Open.** [Issue #68](https://github.com/PlohnenSoftware/git-graph-libre/issues/68),
`fix(branch-already-exists): switch to branch is "useless"`, opened `2026-12-10`
by `rbalet`, label `bug`. Follow-up to issue #45 (W24, decision Y14).
**Decision: untriaged (audited `2026-12-13`).**

## The request

"In the linked image, if I click on 'Switch to branch', nothing happen."

Steps to reproduce:

1. Double-click on the remote branch name.
2. Select "Switch to branch".

Expected behavior (two separate requests):

1. Remove the "Switch to branch" option, as it is not useful in this case.
2. Additional note: if there are no uncommitted local changes, run "Switch and
   fast-forward" directly without showing the dialog, and only show the dialog
   when the user has uncommitted local changes.

The attached screenshot (`1436x795`) shows row 1 with remote branch
`origin/fix/issue-1176-translate-directive-dynamic-key` (1 commit ahead) and
row 2 with the **currently checked-out** local branch
`fix/issue-1176-translate-directive-dynamic-key` (hollow `HEAD` dot). The
"Local branch already exists" modal is open with three buttons: green primary
**Switch to branch** ("Use the local branch without updating it"), **Switch and
fast-forward** ("Switch to the branch and fast-forward to
`origin/fix/issue-1176-translate-directive-dynamic-key`"), and **Create another
branch…**.

## The thread

No comments yet.

## Checked facts (`aac50e76`, `2026-12-13`)

- **Bug confirmed.** `showExistingLocalBranchDialog()`
  (`src/webview/main.ts:7915`–`:7983`) checks
  `const worktreePath = this.otherWorktreePath(existing)` (`:7921`) so a branch
  held by *another* worktree gets Open Worktree + Create another branch…, but it
  never checks `existing === this.gitBranchHead` (already checked out in the
  *current* worktree).
- When `existing === this.gitBranchHead`, the dialog still renders
  `existingBranchMessage()` ("A local branch named `…` already exists",
  `src/webview/main.ts:525`–`:546`) and puts **Switch to branch** first as the
  primary button (`:7950`–`:7963`). Clicking it sends `checkoutBranch`
  (`git checkout <current>`, `src/backend/actions/branch.ts:118`–`:130`), which
  exits 0 with no visible change.
- Clicking **Switch and fast-forward** sends `checkoutAndFastForward`
  (`src/backend/actions/branch.ts:88`–`:116`), which runs
  `git checkout <existing>` (a redundant no-op when already on `HEAD`) followed
  by `git merge --ff-only <target>`.
- Note that when `existing !== this.gitBranchHead` (the user is currently on a
  different branch), **Switch to branch** is still genuinely useful (switching
  to an older local branch without advancing it, e.g. to inspect or rebase
  locally).
- On Part 2 (silent fast-forward without a dialog when the working tree is
  clean):
  - This repeats the same automatic-update request already declined in #39
    ("feat: auto pull from checkout", closed as duplicate of #45) and #40
    ("feat(fetch): auto pull"). In both threads the maintainer recorded the
    standing principle: each GUI action does what it says, and nothing silently
    moves or integrates a branch unless the user explicitly asks for it.
  - Even with a clean working tree, `--ff-only` can fail if the local branch is
    ahead of or diverged from the remote ref, and a user double-clicking a remote
    ref may intentionally want **Create another branch…** rather than moving
    `HEAD`.

## Proposals and assessment

| Proposal | By | Assessment |
| --- | --- | --- |
| Remove "Switch to branch" when the existing local branch is already checked out | `rbalet` | **Real bug — good point.** Offering "Switch to branch" as the green primary button for the branch that is already `HEAD` is a genuine oversight in W24. When `existing === this.gitBranchHead`: say the branch is already checked out, omit "Switch to branch", promote a fast-forward action (**Fast-forward to `<remoteRef>`**, running `--ff-only` without the "Switch and" wording) to primary, and keep **Create another branch…**. Keep **Switch to branch** unchanged whenever `existing !== this.gitBranchHead`. |
| Skip the dialog and fast-forward automatically on double-click when there are no uncommitted changes | `rbalet` | **Decline.** Conflicts with the standing explicit-action principle established in #39, #40, and #45 (Y14); silently mutating `HEAD` on a double-click removes the "Create another branch…" path and does not account for diverged or ahead local branches. |
| Bonus edge case: `existing === this.gitBranchHead` and local already points at the exact same commit as `remoteRef` | agent | Worth checking while fixing Part 1: if local `HEAD` is already at the same commit hash as `remoteRef`, even fast-forward is a no-op, so only **Create another branch…** (or an informational note) makes sense. |

## Open questions for the maintainer

- Confirm fixing Part 1 (`existing === this.gitBranchHead` branch in
  `showExistingLocalBranchDialog()` and `existingBranchMessage()`, plus skipping
  the redundant `git checkout` or reusing `checkoutAndFastForward`) while
  declining Part 2 (no silent auto fast-forward)?
- Should the fix also detect when `existing === this.gitBranchHead` is already
  at the same commit as `remoteRef` (no-op fast-forward)?
