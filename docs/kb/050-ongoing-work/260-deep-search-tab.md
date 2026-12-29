---
summary: >-
  Maintainer decision (`2026-12-30`): remove "Scan for Lost Commits…" from the
  Reflog tab; "Search full history" opens a new Deep Search tab, searched by the
  engine, that can include, highlight and filter unreachable commits. Holds the
  requirements, the order of work and the open points. Being built.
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
2. **Search** (requirement 2 and the data for 7 and 8), after the hidden-commit
   backend on `proto/engine-hidden-commits` is finished and merged in.

## Open

- Preview of a selected result (details and changed files) was not asked for in
  the list, though its absence was one complaint. Ask the maintainer.
