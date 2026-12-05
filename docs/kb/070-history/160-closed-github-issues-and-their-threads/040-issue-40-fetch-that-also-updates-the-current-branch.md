---
summary: >-
  Closed on `2026-12-05` (`Closes PlohnenSoftware/git-graph-libre#40`): Fetch
  stays strictly read-only (`git fetch`), and VS Code's built-in status-bar
  pull/sync button remains the primary one-click path. As a narrow opt-in
  accommodation to the reporter's workflow preference, `git-graph-libre.showPullButton`
  (default `false`) adds a separate Pull button (`repo-pull` icon) beside Fetch
  reusing the existing Pull Branch dialog.
---

# Issue #40: fetch that also updates the current branch

**Closed on `2026-12-05`** (closing commit on `main`, awaiting push).
[Issue #40](https://github.com/PlohnenSoftware/git-graph-libre/issues/40),
"feat(fetch): auto pull", opened `2026-10-28` by `rbalet`, label
`enhancement`. The reporter closed it on `2026-10-30` to refile with more
detail and reopened it on `2026-10-31` without adding further details beyond
suggesting a setting. Parked on hold on `2026-11-04` as a matter of taste, and
resolved on `2026-12-05` by keeping Fetch untouched and adding a strictly
opt-in Pull toolbar button (`git-graph-libre.showPullButton`, default `false`).

## The request

"Clicking on fetch should also update the current Branch to his latest
version." The screenshot shows Git Graph Libre's toolbar Fetch button, marked,
and the dialog it opens: "Fetch from all remotes?", with ☐ Prune deleted
remote-tracking branches, ☐ Prune deleted tags, ☑ Fetch all tags.

## The thread

- `rbalet` (`2026-10-28`): offered to provide a pull request at the same time.
- `cktgh` (`2026-10-30`): "This should be a separate feature, clicking 'fetch
  button' should `fetch` and clicking a 'pull button' should `pull`."
- `rbalet` (`2026-10-30`): the explanation was too light; closing it, to
  reopen with more detail.
- `zamkorus` (maintainer, `2026-10-30`): Git Graph Libre has a Fetch button
  because VS Code has no dedicated one. VS Code's own status-bar button
  pulls, which per Git's documentation is a fetch followed by a merge.
  Fetching alone gives more flexibility, and as in issue #39, "keeping
  features explicit is the way to go". Pull requests are welcome, but talk
  about an idea first.
- `rbalet` (`2026-10-31`): used to the former Git Graph way of working, which
  "felt natural & faster"; "adding a new settings instead would be a good
  idea"; glad to contribute. Reopened the issue.

## Checked facts (`c47207e`, `2026-11-04`)

- `showFetchDialog()` (`src/webview/main.ts`) offers Prune, Prune tags
  and Fetch all tags. The last is pre-checked from the
  `repository.fetchTagsByDefault` setting. Submitting sends `fetchRemotes`
  and, when Fetch all tags is checked, a second `fetchTags` message.
- The checked-out branch can already be updated from its upstream
  (`updateBranchFromUpstream` and `pullBranch`,
  `src/backend/actions/branchRemote.ts`), and `showPullBranchDialog()` already
  exists in `src/webview/main.ts` behind branch context menus.

## Proposals and assessment

| Proposal | By | Assessment |
| --- | --- | --- |
| Fetch also updates the current branch | `rbalet` | Declined. In a graph view, fetching is valuable precisely because it changes nothing local: incoming commits appear and can be inspected before anything is integrated. A silent merge or rebase also breaks the rule that each action matches one explicit Git command. |
| Keep fetch and pull as separate actions | `cktgh`, maintainer | Adopted. Fetch stays strictly `git fetch`. |
| A setting that makes Fetch also pull, or replaces Fetch with Pull | `rbalet` / explored | Declined. Making the Fetch button depend on hidden configuration — or hiding Fetch altogether, which would remove access to multi-remote fetch, prune, and tag fetch — trades clarity for surprise. |
| Separate opt-in toolbar Pull button (default off) | maintainer (`2026-12-05`) | Adopted as the narrowest accommodation that preserves one-command-per-button clarity. VS Code's built-in status-bar pull/sync button remains the primary one-click path and makes a second toolbar button redundant for most workflows, so `git-graph-libre.showPullButton` defaults to `false` and adds no new backend Git code. |

## Resolution (`2026-12-05`)

- Added `git-graph-libre.showPullButton` (boolean, default `false`), wired
  through `src/config.ts`, `src/extension/webviewHtml.ts`,
  `src/extension/webviewToolbar.ts`, `src/webview/toolbarPull.ts`, and
  `src/webview/main.ts` (including live Settings Hub toggles), with localized
  strings in all five bundles (`en`, `nl`, `pl`, `zh-cn`, `zh-tw`).
- When enabled on a repository with remotes, `#pullBtn` renders beside
  `#fetchBtn` using the distinct Primer `repo-pull` octicon (leaving Fetch
  strictly read-only).
- Clicking `#pullBtn` reuses the existing `showPullBranchDialog()` and
  `pullBranch` backend action for the checked-out branch's configured remote
  upstream (honoring `dialog.pullBranch.noFastForward`), keeping the
  maintenance footprint minimal.
- On detached `HEAD`, bare repositories, or branches without a remote upstream
  (including branches tracking another local branch), the button stays visible
  but disabled with an explanatory tooltip.
- Telemetry's existing once-per-session changed-settings snapshot
  (`setting.showPullButton`) will show over time whether the setting draws
  adoption beyond this request.
