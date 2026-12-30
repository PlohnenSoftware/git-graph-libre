---
summary: >-
  Issue #175 (`2026-12-29`), fixed on `fix/175-orphan-remote-ref`
  (`2026-12-30`), merged into `proto/engine-hidden-commits`, not into `main`:
  `parseRemoteBranchName` took the first segment
  of `pr/172` for a remote, so the menu offered a server delete on a remote that
  does not exist. A ref of no configured remote now gets no server action, and the
  backend refuses a remote delete for an unconfigured remote. Since then such a
  ref is an other ref with the menu of one, **Delete Ref…** included.
---

# Deleting an orphan remote-tracking branch (`2026-12-29`)

**Status:** fixed `2026-12-30` on `fix/175-orphan-remote-ref`, merged into
`proto/engine-hidden-commits`, not into `main`, and not pushed. See "The fix" below. The report, diagnosis and scope options that
follow describe the code before it.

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

## The fix (`2026-12-30`)

**Superseded in part, the same day:** the ref no longer has a remote branch's
badge and menu, nor a **Delete Remote-Tracking Branch…** of its own. It is an
other ref, and **Delete Ref…** runs the same command on the full ref name. See
"Other refs" in [the Deep Search page](260-deep-search-tab.md). The strict parse
and the refusal in `deleteRemoteBranch` stay as described here.

Both scopes of the diagnosis were built (the strict parse and the local delete).

- `parseRemoteBranchName` returns null unless a configured remote, longest name
  first, is a prefix, so remote names with slashes still parse. That covers all
  its callers: an orphan ref is no longer grouped under a local branch's badge
  as remote `pr`, stands for no local branch, and checkout suggests its full
  name, as before.
- Its badge's menu keeps Checkout, Merge, Create Archive and Create Worktree
  (which now suggests `pr/172` for folder and branch, not `172`), and offers
  **Delete Remote-Tracking Branch…** instead of the server delete, Pull, Fetch
  into local branch and Create Pull Request. The entry follows the
  `remoteBranch.delete` visibility switch. It sends
  `deleteRemoteTrackingBranch`, which runs
  `git update-ref --no-deref -d refs/remotes/<ref>`. Not `git branch -d -r`: that
  also removes the `branch.<ref>` settings (upstream, description) of a local
  branch with the same name. The dialog says that commits only this ref holds
  become unreachable.
- `deleteRemoteBranch` reads `git remote` and refuses a remote that is not
  listed before it pushes. This also covers the Delete Branch dialog's
  "delete on remote".
- The backend twin `parseRemoteBranch` lost the same guess: a local upstream
  such as `feature/base` made **Pull** on a local branch run
  `git fetch feature …`. It now fails with "Unable to parse upstream branch".

A ref that a configured remote's own fetch refspec writes into another
namespace (`refs/remotes/pr/*` from `origin`) counts as orphan too. Deleting it
is local, and the next fetch of that remote brings it back.

Not tried: the menu and dialog in a running VS Code window.
