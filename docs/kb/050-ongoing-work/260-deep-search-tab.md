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

## Hidden commits (maintainer, `2026-12-30`, agreed after a five-way discussion)

Replaces "include unreachable" wherever this page says it of a view.

**Hidden commits** are what a normal graph does not show: reflog-only commits,
unreachable commits, and commits held only by **other refs** (refs outside
heads, tags and the remote-tracking refs of a **configured** remote; so
`refs/remotes/pr/*` with no remote `pr` is an other ref).

Settings, all off by default, with per-repository overrides like the two
existing ones; no view configures them:

| Setting | Label | Shows |
| --- | --- | --- |
| `repository.includeReflog` (unchanged) | Show reflog commits | reflog commits |
| `repository.includeOtherRefs` (new) | Show commits held only by other refs | other refs |
| `repository.includeUnreachableCommits` (key kept) | Show all hidden commits | all three |

- **Graph header menu:** one item, **Show all hidden commits**, toggling the
  third setting for the repository. Ticked only when that setting is on; with a
  partial setting on it is unticked and those commits stay drawn.
- **Deep Search:** **Include hidden commits** and **Only hidden**, always all
  three kinds. Include starts ticked if any of the three settings is on. Ticking
  never changes settings. Each hidden row says which kind it is.
- **Show in Graph** turns on the narrowest setting that shows the commit.
- Orphan remote-tracking refs keep the local delete of #175.

## Subversion check

`git svn` writes `refs/remotes/origin/*` or `refs/remotes/git-svn` and
configures no Git remote, so under the rule above its branches are other refs.
Checked with real `git svn` (Debian bookworm, `2026-12-30`), in both layouts.

- **Trace:** an `svn-remote.<name>.url` entry in the repository's config.
  `git-svn-id:` lines in messages are **not** a trace: a normal clone of a
  converted repository has them and a normal `origin`.
- **Recommend** once per repository, when there is a trace, some
  `refs/remotes/*` are hidden and other refs are off: "This repository tracks
  Subversion, so its branches count as other refs." **Show other refs** (that
  repository only) / **Not now**.
- **Delete** of such a ref warns that `git svn fetch` may not bring it back (a
  deleted `origin/feature` did not return on the next fetch).
- **Tests** need no Subversion: write the config entry and create the refs.
  Cases: both layouts recommend; `pr/*` without `svn-remote` does not; a
  normally cloned converted repository does not; already on or dismissed does
  not.
