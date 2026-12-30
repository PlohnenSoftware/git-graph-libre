---
summary: >-
  Maintainer decision (`2026-12-30`): remove "Scan for Lost Commits…" from the
  Reflog tab; "Search full history" opens a new Deep Search tab, searched by the
  engine, that can include, highlight and filter unreachable commits. Holds the
  requirements, the contract, what the interim search does not do and the open
  points. The tab is built (`2026-12-30`); the engine search is next.
---

# Deep Search tab (`2026-12-30`)

## Why

The Reflog tab's lost-commit list is small, has no search or preview, offers
only Create Branch, and becomes useless with hundreds of entries (456 in the
maintainer's repository). Telemetry: 13 of 1,810 installations ever opened the
Reflog tab (a scan itself is not recorded). The graph shows unreachable commits
but cannot search all of them or tell them apart.

## Requirements (maintainer)

1. Remove the lost-commit scan from the Reflog tab as it is now.
2. Full history search is done by the engine (Git CLI stays the fallback). By
   default it follows the graph's current setting: reachable commits, or
   reachable and unreachable ones. The Find box keeps searching what the graph
   has loaded.
3. "Search full history" opens a new **Deep Search** editor tab instead of the
   small result dialog. It looks like the old lost-commit list, at full window
   size, and reuses the existing commit list code and styles.
4. A context menu as rich as a Reflog tab entry's.
5. An **include unreachable** checkbox in the tab's top bar, like the Reflog
   tab's "Only in the reflog".
6. It starts ticked or unticked from the graph's state at the moment the search
   is opened.
7. Unreachable commits are highlighted in the results.
8. A filter to show only unreachable ones. With it ticked and an empty query,
   the tab lists every unreachable commit: the replacement for the old list.

## Definitions

- **Unreachable:** no ref reaches it. A reflog is not a ref, so reflog-only
  commits are unreachable; show which ones a reflog still holds (they survive
  until the entry expires).
- Commits held by a ref outside heads, tags and remotes are reachable: they are
  found when the checkbox is ticked (as the graph shows them), carry their ref
  badge and are not highlighted.
- Stashes are not highlighted as lost.

## Contract between page and search

Request: repository, query (may be empty), `includeUnreachable`,
`onlyUnreachable` (implies the first), page size and offset, and the filters
today's full history search sends. Result per commit: hash, parents, author,
email, date, subject, `unreachable`, `inReflog`, refs; plus whether more
results exist. Results are paged ("Load more"): today's search stops at 50.
The search can be canceled and shows progress.

## Also required by standing rules

Five-language strings, tests, the tab reports `tab.deepSearch` through
`createTabOpenReporter` (with `telemetry.json` and the README), README and
changelog (the scan's removal is user-facing), clean-room.

## Order of work

On branch `proto/deep-search`, on top of the hidden-commit page work.

1. **Tab** (requirements 1 and 3–8): remove the scan, moving its list code into
   the new tab rather than deleting and rewriting it. Build against the contract.
   **Done `2026-12-30`**, see below.
2. **Search** (requirement 2 and the data for 7 and 8), after the hidden-commit
   backend on `proto/engine-hidden-commits` is finished and merged in.

## The tab as built (`2026-12-30`)

- **Seam.** `DeepSearchProvider` in `src/deepSearchTabTypes.ts` is the only way
  the tab gets a commit: `search(request, signal)` answers one page. Step 2
  replaces `createInterimDeepSearchProvider` in the `openDeepSearch` assembly of
  `src/extension/messageHandler.ts` and deletes
  `src/extension/deepSearchTab/interimProvider.ts`.
- **What the contract adds to the list above.** `inReflog` is null when unknown.
  A page can be partial: `error`, `timedOut` and `cappedAt` say what is missing,
  and the tab shows each beside the commits it did get.
- **Shared code.** The tab uses the Reflog tab's stylesheet, document
  (`src/extension/commitTabHtml.ts`), commit menu (`src/webview/commitMenu.ts`
  and `src/extension/commitMenu.ts`) and recovery actions
  (`src/extension/recoveryActions.ts`).

### Decisions taken while building

- A search runs on Enter, the button or a checkbox, not on each keystroke: it
  reads the whole history.
- An empty text without **Only unreachable commits** runs nothing and says what
  to enter, instead of listing the history the graph already shows.
- The box starts from the graph's **Include unreachable commits** only. **Include
  reflog** alone does not tick it, although it shows some unreachable commits.
- The graph's branch, author and tag filters come along and are named under the
  bar. An author filter applies to every commit; branch, remote and tag filters
  say nothing about a commit no ref reaches.
- **Show in Graph** on an unreachable commit asks to turn on **Include
  unreachable commits** first, like the Reflog tab with its own setting.
- The results are a snapshot. A successful action from the menu searches again;
  a change in the repository does not, as the scan is too heavy for that.

### What the interim search does not do

It joins the old history search (`searchCommits`) and the lost-commit scan
(`loadLostCommits`). Step 2 has to close these before a release, or the README
and changelog must name them:

- It finds at most 200 commits on branches and tags per search, and says so.
- Canceling stops the scan, but the history search runs on unseen.
- It does not find commits held only by a ref outside heads, tags and remotes,
  or only by a detached `HEAD`.
- It returns no refs, so the page's ref badges never show.
- It leaves stashes out, dropped ones excepted.
- Every new search scans again. The scan stops after 30 seconds, and the tab
  then shows the other results.
- Only the history search can use the engine; the scan is Git CLI.

## Open

- The contract does not tell a commit that only a ref outside heads, tags and
  remotes reaches from any other reachable one, unless the ref points at it. So
  **Show in Graph** cannot offer the setting such a commit needs. Step 2 should
  add that when it finds them.

- Preview of a selected result (details and changed files) was not asked for in
  the list, though its absence was one complaint. Ask the maintainer.
