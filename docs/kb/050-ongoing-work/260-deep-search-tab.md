---
summary: >-
  Maintainer decision (`2026-12-30`): remove "Scan for Lost Commits…" from the
  Reflog tab; "Search full history" opens a new Deep Search tab, searched by the
  engine, that can include, highlight and filter hidden commits: those only a
  reflog, another ref or nothing holds. Holds the requirements, the contract,
  how the tab and the search are built (both `2026-12-30`), the hidden-commit
  settings, what an other ref is and can do (orphan `refs/remotes/*` included),
  the Subversion check and the open points.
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
email, date, subject, `unreachable`, `inReflog`, `heldByOtherRefs`, refs; plus
whether more results exist. Results are paged ("Load more"): today's search stops at 50.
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
   **Done `2026-12-30`** on `proto/hidden-backend`, see "The search as built".

## The tab as built (`2026-12-30`)

- **Seam.** `DeepSearchProvider` in `src/deepSearchTabTypes.ts` is the only way
  the tab gets a commit: `search(request, signal)` answers one page. The
  `openDeepSearch` assembly in `src/extension/messageHandler.ts` hands it to
  `deepSearch` of the repository reader (`src/backend/engine/index.ts`).
- **What the contract adds to the list above.** `inReflog` is null when unknown.
  A page can be partial: `error` says what is missing, and the tab shows it beside
  the commits it did get.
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

## The search as built (`2026-12-30`)

One read, served by the engine (`engine/native/core/src/deep_search.rs`,
`deepSearchPage` of the addon) or by the Git CLI
(`src/backend/queries/deepSearch.ts`). Both merge two lists of matching commits
by commit date and cut the page from the result:

- **History:** what the graph's filters show, in the order of `git log`: `HEAD`,
  branches, tags, remote branches, other worktrees' detached `HEAD`s and what
  the stashes were taken from; or the chosen branches and tags alone. It is read
  only until the page is full, so there is no limit to how far **Load more** goes.
- **Extras:** the stash commits (not with chosen branches), and on request the
  hidden commits.

| Commit | `unreachable` | `inReflog` | `heldByOtherRefs` |
| --- | --- | --- | --- |
| Shown by a normal graph, a stash included | false | null | - |
| Only a reflog holds it | true | true | - |
| Nothing holds it | true | false (null if Git cannot say) | - |
| Only another ref holds it | false | null | true |

- `includeUnreachable` and `onlyUnreachable` keep their names and mean all three
  kinds. Kinds and the labels of other refs are given only when one of them is set.
- The text is literal, in any case, and is looked for in the whole message, in
  `Name <email>` and at the start of the hash (from four digits).
- What Git keeps behind a live stash (its index and untracked files) is no
  result. Behind a dropped one it is, as unreachable.
- Commits that only Git's own bookkeeping holds (`refs/notes`, `refs/prefetch`,
  `refs/replace`) or only a remote the user hides are no results either.
- **A tracking ref of no configured remote** is another ref in every way, see
  "Other refs" below: it is listed as `remotes/origin/feature`, of type `other`.
- **Cancel** stops the engine's walk (`cancelDeepSearch`) or ends the Git
  processes (`src/backend/utils/gitStream.ts`).
- The list of hidden commits is kept while the refs, reflogs, stashes and objects
  stay as they are (engine), or the refs, `HEAD`s and `git count-objects` (CLI).
- A failure of one part leaves the other results in place, with the message in
  `error`. There is no time limit and no cap any more, so the page dropped the
  fields and texts that reported them.
- The engine leaves `--glob=` branch patterns, a history with a missing commit and
  a commit whose author or committer line it cannot split to Git. Git prints such
  a commit with the fields it can read; the CLI side takes 0 for a missing date.
- The tab hears of a changed repository setting (`registerRepoStateCallback` of
  `src/extension/repoManager.ts`), so "Show in Graph" asks only for what is off.

This replaced the full history search (`searchCommits`) and the lost-commit scan
(`loadLostCommits`) on both sides; their code is gone.

**Tests.** `tests/backend/engine/deepSearchParity.test.ts` holds both backends to
one answer: every kind, all filters, pages, commits of one second, linked
worktrees, stashes, removed remotes, partly pruned and damaged history, a
malformed author line, cancel.

**Measured** (this repository, 2,900 commits, 4,200 loose objects, release build):
a text 40 to 80 ms; all hidden commits 0.6 s the first time and 0.1 s after that.
The very first listing of the day took 26 s, once: probably an empty file cache,
as it reads every loose object's header. Cancel ended a search in 0.1 s.

**Gate (`2026-12-30`, Windows, without the page's branch):** engine check, lint,
format, release build and smoke test, strict Biome, `package`, translations and
`kb:check` pass. Rust: 509 tests pass; only `weight_tables_match_v8` fails, as before
on Windows. Vitest: 4,696 pass, 30 fail, 72 are skipped. 26 of the 30 are known
Windows failures; the other four (`blameParity`, `gitPathRescan` twice, one remote
tag read in `messageHandler`) pass alone. The tests cover every line of the new
TypeScript files. Not run: SonarQube (no server was running), `kb:graph`,
`test:ext`, and anything on Linux or macOS.

**Gate of the merged branch (`2026-12-30`, Windows, `proto/engine-hidden-commits`):**
engine check, lint, format, release build and smoke test, strict Biome,
`package`, translations and `kb:check` pass. SonarQube is `OK`: new coverage
94.6 %, no new issues, no hotspots. Rust: 510 tests pass; only
`weight_tables_match_v8` fails. Vitest: 4,726 pass, 28 fail, 72 are skipped.
`origin/main` (`e89750a8`) on the same machine: 4,578 pass, 28 fail. 27 failures
are the same tests; the other one on each side is a `gitPathRescan` test, and
which of them fails changes from run to run. Not run: `kb:graph` (no
`graphify`), `test:ext`, and anything on Linux or macOS.

**Gate after orphan `refs/remotes/*` became other refs (`2026-12-30`, Windows):**
engine check, lint, format, release build and smoke test, strict Biome,
`package`, translations and `kb:check` pass. SonarQube is `OK`: new coverage
94.6 %, no new issues, no hotspots. Rust: 511 tests pass; only
`weight_tables_match_v8` fails. Vitest, one full run with coverage: 4,732 pass, 30
fail, 72 are skipped. 26 of the failures are on `main` (`7bd7a161`) too; the other
four (`blameParity`, `gitPathRescan` twice, one status read in
`worktreeHandlers`) pass when their files run alone. Not run: `kb:graph`,
`test:ext`, a running VS Code window, a real Subversion repository, and anything
on Linux or macOS.

## Open

- The details of a commit with a malformed author line (`details.rs`) still
  report the engine's error where Git would answer; so on `main`.
- The Reflog tab does not hear of a setting changed from the graph's header menu,
  as the Deep Search tab now does.
- The fallback of `deleteRemoteBranch` for a server that refuses the delete still
  runs `git branch -d -r`, which drops the settings of a local branch called
  `<remote>/<branch>`; so on `main`.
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

### Other refs (maintainer, `2026-12-30`, corrected after testing)

An orphan `refs/remotes/*` behaves **exactly like every other "other ref"**
(`refs/lt/*`, `refs/original/*`). It was first built to keep the type `remote`,
with a remote branch's badge and menu and a delete of its own; the maintainer
tested that and rejected it. Only the namespace is "remote", nothing else.

- **Type and name.** Both backends say `other`, named without `refs/`:
  `remotes/pr/172` beside `original/refs/heads/x`. The badge, the place in the
  **+N** overflow, the tooltip and the Deep Search label follow from the type.
- **Menu**, the same for all: Create Branch, **Delete Ref…**, compare, copy the
  full name. No checkout, merge, pull, fetch, push or pull request.
- **Delete Ref…** (`otherRef.delete`, message `deleteOtherRef`,
  `src/backend/actions/otherRef.ts`) runs
  `git update-ref --no-deref -d <full name>` and never contacts a server. The
  backend reads `git remote` and refuses a ref under `refs/heads/`,
  `refs/tags/`, Git's bookkeeping or a configured remote, the stash, and
  anything outside `refs/`. The dialog says that only this repository's ref goes
  and that commits only it holds become unreachable.
- **Not a branch anywhere.** Neither backend's branch list has them
  (`git branch --all` does; `loadBranches.ts` leaves them out), so they are not
  in the Branches dropdown, the compare suggestions or the merge dialog. A saved
  choice of one falls back to all branches. A `--glob` pattern still finds them.
- The rule is `ggl_fsck::other_refs` in the engine and `isOtherRef` of
  `src/backend/utils/remoteRefs.ts` for Git.

**UI built `2026-12-30` on `proto/hidden-ui`** (settings, labels, header menu,
Deep Search names, initial state and "Show in Graph", Subversion notice and
delete warning in `src/extension/subversionCheck.ts`). It needs from the
backend: the load option `includeOtherRefs`, and `heldByOtherRefs` on a
`DeepSearchCommit` that only other refs reach (absent, such a commit is not
marked and Show in Graph offers no setting).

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
- **Delete Ref…** on a `refs/remotes/*` other ref warns that `git svn fetch` may
  not bring it back (a deleted `origin/feature` did not return on the next
  fetch). Not for other namespaces: `git svn` writes no refs there.
- **Tests** need no Subversion: write the config entry and create the refs.
  Cases: both layouts recommend; `pr/*` without `svn-remote` does not; a
  normally cloned converted repository does not; already on or dismissed does
  not.
