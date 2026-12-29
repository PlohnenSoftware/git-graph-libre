---
summary: >-
  Maintainer report (`2026-12-29`): deleting the remote-tracking badge
  `pr/172` fails with "Unable to Delete Remote Branch" and Git's
  "'pr' does not appear to be a git repository". `refs/remotes/pr/172` is a
  GitHub pull-request head fetched from `origin` into a pseudo-remote
  namespace with no `remote.pr` behind it, but `parseRemoteBranchName`
  (`src/webview/refLabels.ts`) guesses the first name segment as the remote
  when no configured remote matches, so the menu offers a server delete on a
  remote that does not exist and `deleteRemoteBranch` pushes it unverified.
  Diagnosed, no fix yet; the scope decision (hide the bogus remote actions,
  or also offer a local-only delete of the tracking ref) is recorded here.
---

# Deleting an orphan remote-tracking branch (`2026-12-29`)

**Status:** reported by the maintainer on `2026-12-29` and diagnosed the same
day against this repository's own refs. No fix is written yet and no slice is
assigned; Near-Term Work Order lists it under "Known bugs without a slice".
Nothing in this record changes code, and no ref was modified while diagnosing
(the one Git write attempted was a `--dry-run` push, which fails before any
contact).

## Report and evidence

On the commit `34a87946218bc093030c0a2d42f429b54d7ebb5d` (the tip of pull
request #172's head), the badge `pr/172` offers **Delete Remote Branch…**.
Confirming it ends in the error dialog:

```text
Unable to Delete Remote Branch
fatal: 'pr' does not appear to be a git repository
fatal: Could not read from remote repository.

Please make sure you have the correct access rights
and the repository exists.
```

The maintainer's second observation is the tell: deleting an `agent/…`
branch works. The distinction is not the slash in the name but the namespace
the ref lives in, as `git for-each-ref` shows in this checkout:

```text
refs/heads/agent/AT10
refs/heads/agent/AT13
refs/heads/agent/AT18
refs/remotes/pr/171
refs/remotes/pr/172
```

The `agent/…` refs are local branches; `pr/172` is a remote-tracking ref.
Its reflog names its origin — a fetch of GitHub pull-request heads from
`origin` into a local `refs/remotes/pr/*` namespace:

```text
pr/172@{0} fetch -q origin pull/171/head:refs/remotes/pr/171 pull/172/head:refs/remotes/pr/172 main: storing ref
```

There is no remote behind that namespace: `git remote` lists only `origin`,
`sznorbert07` and `upstream`, and `git config` holds no `remote.pr` entry and
no fetch refspec writing into `refs/remotes/pr/`. So `pr` is an orphan
pseudo-remote: a bucket of tracking refs that only ever existed locally.

Running the exact command the delete builds reproduces the dialog byte for
byte (exit 128):

```text
git push --dry-run pr --delete refs/heads/172
fatal: 'pr' does not appear to be a git repository
fatal: Could not read from remote repository.
```

## Cause

Classifying the ref as a remote branch is correct and happens identically in
both backends: the CLI's `toGitRef` in `src/backend/queries/loadCommits.ts`
maps every `refs/remotes/…` record to `type: "remote"`, and
`engine/native/core/src/refs.rs` states the same rule ("Every
`refs/remotes/<remote>/…` entry is a remote branch"). `refs/heads/agent/AT10`
maps to `type: "head"` instead, gets the local branch menu, and deletes with
`git branch -d` — which is why the `agent/…` names never hit this bug.

The defect is one level down, in how a remote badge's display name is split
back into a remote and a branch. `parseRemoteBranchName` in
`src/webview/refLabels.ts` first tries each configured remote name as a
prefix (longest first, so a remote named `team/upstream` parses), but when
none matches it falls back to guessing that the segment before the first `/`
is the remote. For `pr/172` with remotes `origin`, `sznorbert07`, `upstream`
that guess returns `{ remote: "pr", branchName: "172" }`. The guess is pinned
by a test: `tests/webview/refLabels.test.ts` expects
`parseRemoteBranchName("origin/feature/menu", [])` to yield remote `origin`.

One caller already distrusts the guess: `checkoutBranchAction` in
`src/webview/main.ts` carries the comment "only trust a parse whose remote
is known" and re-checks `remoteNames.includes(parsedRemote.remote)`. The
context-menu builder `buildRemoteBranchContextMenu` does not: it treats any
non-null parse as a real remote and builds **Delete Remote Branch…**,
**Pull…** and **Fetch into Local Branch…** from it. The delete dialog
(`showDeleteRemoteBranchDialog`) then sends
`{ command: "deleteRemoteBranch", remote: "pr", branchName: "172" }`, and
`deleteRemoteBranch` in `src/backend/actions/branchRemote.ts` runs
`git push pr --delete refs/heads/172` without ever checking the remote
against `git remote` — although `loadRemoteNames` in the same file already
reads exactly that list for upstream resolution. The backend's own
`parseRemoteBranch` repeats the same first-segment fallback; it serves
`@{upstream}` resolution rather than this delete, so it is a latent twin of
the bug, not this instance.

Menu entries that use the ref name itself (Checkout, Merge, Create Archive,
Create Worktree) work on `pr/172`; only the entries that need a remote to
talk to are broken. `pr/171` in this checkout is affected identically, as is
any `refs/remotes/<name>/…` namespace whose `<name>` is not a configured
remote — the common way to get one is fetching `pull/<n>/head` (GitHub) or
`merge-requests/<n>/head` (GitLab) into a local bucket.

## What correct looks like, and the open scope decision

There is nothing on a server to delete: the pull-request head itself is
`origin`'s read-only `refs/pull/172/head`. An orphan tracking ref can only
be removed locally, with `git branch -dr pr/172` (or
`git update-ref -d refs/remotes/pr/172`). Two fix scopes, maintainer's
choice:

1. **Minimal — stop inventing remotes.** Apply the checkout path's trust
   check where remote actions are built, or make the parse strict (null
   when no configured remote matches) and update the pinned test. Every
   caller of the guess must be audited in the same slice:
   `buildRemoteBranchContextMenu` and `localBranchOfRef` in
   `src/webview/main.ts`, `groupCommitRefs` in `src/webview/refLabels.ts`
   (display grouping only), `src/webview/toolbarPull.ts`, and the backend
   twin `parseRemoteBranch`. `deleteRemoteBranch` should also refuse a
   remote that `loadRemoteNames` does not list, so no future caller can
   hand it an invented one. Under this scope `pr/172` keeps Checkout/Merge
   and loses the three broken entries — but the graph then offers no way to
   delete the badge at all.
2. **Complete — also offer the local-only delete.** When the tracking ref's
   namespace has no configured remote, offer a delete that removes only the
   local `refs/remotes/…` ref, worded so it cannot be mistaken for a server
   delete. This is the only scope under which the reported task ("remove
   `pr/172` from my graph") succeeds inside Git Graph Libre.

Tests the fix needs either way: an orphan case for the parser (`pr/172`
against `["origin", "upstream"]`), a webview case that the orphan badge's
menu carries no server action on an unknown remote, a backend case that an
unlisted remote never reaches `git push`, and — scope 2 only — a real-Git
case alongside the ones in `tests/backend/actions/branchRemote.test.ts`
proving the local delete removes `refs/remotes/pr/172` and nothing else.

## Diagnosis checks (`2026-12-29`)

Read-only, against this checkout at `main` (ahead 3, behind 0 after
`git fetch --all --prune`): `git for-each-ref` over `refs/heads` and
`refs/remotes`, `git remote`, the `remote.*` fetch/url config, the
`refs/remotes/pr/172` reflog quoted above, and the `--dry-run` push
reproduction. Code read: `src/webview/refLabels.ts`,
`src/webview/main.ts` (menu builder, delete dialog, checkout trust check),
`src/backend/actions/branchRemote.ts`, `src/backend/actions/branch.ts`,
`src/backend/queries/loadCommits.ts`, `src/backend/queries/loadBranches.ts`,
`src/backend/utils/remoteRefs.ts`, `tests/webview/refLabels.test.ts`.
Until the fix lands, the workaround is `git branch -dr pr/172` in a terminal.
