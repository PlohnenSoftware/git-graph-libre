---
summary: >-
  Decided (`2026-12-15`, to tackle — universal UX improvement, in-place refresh
  rather than client-side optimistic Git state); `rbalet`, `2026-12-14`, label
  `enhancement`: stop reloading the entire page on branch changes and similar
  actions. Verified: `refreshGraphOrDisplayError()` in `src/webview/main.ts`
  calls `gitGraph.refresh(true)`, which calls `renderShowLoading()` and wipes
  the graph, table, footer, and stash slot to a loading spinner on every
  mutation, while `RepoFileWatcher` already uses non-destructive
  `refresh(false)`.
---

# Issue #81: optimistic mutation / full-page reload on actions

**Open.** [Issue #81](https://github.com/PlohnenSoftware/git-graph-libre/issues/81),
`feat: optimistic mutation`, opened `2026-12-14` by `rbalet`, label
`enhancement`. **Decision (maintainer, `2026-12-15`): tackle as a universal UX
improvement (no setting) by replacing the destructive post-action loading wipe
with a non-destructive in-place refresh; decline full TanStack-style optimistic
client-side Git mutations.**

## The request

"Implement optimistic mutation. For a lot of actions, when we're doing them,
the entire page is reloading. I understand fetching again on changes, and I
think it to be helpful, but there is not, in my opinion, any need to reload
everything on branch changes."

Proposed solution: apply the best-path result optimistically in the webview and
revert locally if the action errors (citing TanStack Query's optimistic-updates
pattern).

## The thread

No comments yet.

## Checked facts (`210aca0c`, `2026-12-15`)

- **Why the entire page visibly reloads on every action:**
  - `handleActionResponse()` (`src/webview/main.ts:9752`) routes almost every
    mutation through `refreshGraphOrDisplayError()`
    (`src/webview/main.ts:9988`–`:9995`), which calls `gitGraph.refresh(true)`.
  - `refresh(true)` (`src/webview/main.ts:1853`–`:1864`) immediately calls
    `this.renderShowLoading(l10n.statusRefreshingGraph)`
    (`src/webview/main.ts:7950`–`:7960`), which clears `#commitGraph`, replaces
    `#commitTable` with a centered `Loading...` spinner, empties `#footer`,
    clears `#stashListSlot`, collapses `expandedCommit`, and forces
    `this.revalidateRemoteTags()` (triggering background `git ls-remote` reads
    even on a local `checkoutBranch`).
  - By contrast, `RepoFileWatcher` already calls `gitGraph.refresh(false)`
    (`src/webview/main.ts:9828`), which leaves the existing graph and table on
    screen while fetching updated branches and commits in the background.
    However, `webviewBridgeFactory()` (`src/extension/webviewBridge.ts:12`–`:19`)
    mutes the watcher during actions, so actions always hit `refresh(true)`.
  - `requestLoadBranchesAndCommits()` (`src/webview/main.ts:1976`–`:1987`) also
    serializes `loadBranches` before `loadCommits` (two sequential IPC hops),
    and `renderTable()` rebuilds the full table DOM (`innerHTML`).
- **Why full client-side optimistic Git mutation is unsafe:**
  - Git writes can fail on dirty working trees, hooks, worktree locks, or
    merge/rebase conflicts. Rendering a fake checked-out branch before Git
    finishes risks a follow-up action running against the wrong `HEAD` or
    snapping back after the user has started editing files.
  - With the in-process Rust engine serving hot reads in milliseconds, the
    jarring UX is overwhelmingly the full-screen `renderShowLoading()` wipe,
    not the read latency itself.

## Proposals and assessment

| Proposal | By | Assessment |
| --- | --- | --- |
| Full TanStack-style optimistic UI updates with local rollback across Git actions | `rbalet` | **Decline mechanism.** Too fragile and risky for Git mutations (hooks, conflicts, dirty trees, worktrees, and concurrent terminal/VS Code writes). |
| Non-destructive in-place refresh after successful mutations (no `renderShowLoading()` DOM wipe, preserve scroll and still-visible expanded commit, scope `revalidateRemoteTags()` to tag/remote/fetch/push actions) | agent | **Adopted (`2026-12-15`).** Fixes the actual full-page reload flash for all users with zero backend changes and keeps Git as the single source of truth. |

## Implementation notes

- Keep `refresh(true)` (full loading screen) for explicit user-triggered hard
  refresh (`#refreshBtn`), repository switches, and recovery from error states.
- Introduce a non-destructive post-action refresh path (e.g. soft/in-place
  refresh) in `refreshGraphOrDisplayError()`: dismiss the action dialog, pulse
  the status strip while refreshing, keep the table/graph/scroll position on
  screen, preserve `expandedCommit` when still present (and refresh its details
  when uncommitted changes changed), and only call `revalidateRemoteTags()` for
  actions that can affect tags or remotes.
