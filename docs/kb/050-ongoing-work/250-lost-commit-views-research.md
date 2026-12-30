---
summary: >-
  Research (`2026-12-28`, `main` `8931501e`, Git 2.98.0): what "Include
  reflog", "Include unreachable commits" and the Reflog tab's "Scan for Lost
  Commits…" run and can find, with a measured table. The gap the maintainer
  meant: commits held only by refs outside heads, tags and remotes. Being built
  since `2026-12-29` on `proto/engine-hidden-commits`: engine `2.0.5` finds all
  of them itself, and a parity test holds both backends to one answer; the page
  is built on `proto/hidden-page`. That also fixes the doubled stash rows. Since
  `2026-12-30` (`proto/hidden-backend`) the Deep Search finds all hidden commits,
  says which kind each is, and hidden remotes stay hidden on the CLI path. Still
  open: Reflog tab badges can all vanish.
---

# Lost and unreachable commits: what each view finds (`2026-12-28`)

Asked by the maintainer: "there is a little gap with showing unreachable
commits". The first step was research only; the findings below describe the code
as it was then. What was built since, and which findings it closes, is under
"Building it" at the end.

## What each one runs

| View | Where | Git commands | Code |
| --- | --- | --- | --- |
| **Include reflog** | Graph; Settings, `repository.includeReflog` | adds `--reflog` to the graph's `git log` | `buildLogArgs` in `src/backend/queries/loadCommits.ts` |
| **Include unreachable commits** | Graph; table-header menu and Settings, `repository.includeUnreachableCommits` | `git -c core.commitGraph=false fsck --unreachable --no-reflogs --no-progress --connectivity-only`, then the hashes as extra `git log` tips (on `--stdin` above 100) | `unreachableCommits.ts`, `loadCommits.ts` |
| **Scan for Lost Commits…** | Reflog tab | the same `fsck`, then `git log --no-walk=unsorted --ignore-missing --stdin` for date and subject; 30 s limit, cancellable | `lostCommits.ts` |
| **Reflog tab list and badges** | Reflog tab, one ref at a time | `git log -g` (twice per page), `git cat-file --batch-check`, `git rev-list … --not --branches --tags --remotes` | `reflog.ts`, `src/extension/reflogTab/reflogData.ts` |

Both graph toggles apply only while no Branches or Tags filter is set,
including a filter the graph applies on open. The engine declines both, so the
load goes to the Git CLI. The graph's `fsck` has no time limit, and its failure
shows only in the log.

## What each one finds

One throwaway repository, the real backend functions, the same result before
and after `git gc`.

| Commit | Default | Reflog | Unreachable | Scan | `HEAD` reflog |
| --- | --- | --- | --- | --- | --- |
| Reset away, amended, rebased away, left on a detached `HEAD`, deleted branch that was checked out | - | yes | yes | yes | yes |
| Deleted branch never checked out | - | - | yes | yes | - |
| Dropped stash | - | - | yes | yes | - |
| Made by `commit-tree` | - | - | yes | yes | - |
| Remote branch deleted and pruned | - | - | yes | yes | - |
| Only a deleted tag held it | - | - | yes | yes | - |
| Only `ORIG_HEAD` or `FETCH_HEAD` holds it | - | - | yes | yes | - |
| Reset away in another worktree | - | yes | yes | yes | that worktree's |
| Only a ref outside heads, tags and remotes (`refs/original/*`) | **-** | **-** | **-** | **-** | - |
| Live stash, not the newest (not lost) | stash row | stash row | stash row | **listed** | - |

## Findings

1. **The scan lists commits that are not lost.** `--no-reflogs` makes `fsck`
   ignore reflogs, so reflog-only commits and `stash@{1}` and older are
   listed. The panel says they are in no reflog and "will disappear
   permanently". Without `--no-reflogs`, `fsck` listed exactly the lost ones.
   The graph toggle shares `FSCK_UNREACHABLE_ARGS`; whether it should keep
   showing reflog-only commits is a separate decision.
2. **Stashes appear twice.** `insertStashNodes` adds a stash row although
   `git log` already returned that commit: older stashes with Unreachable,
   every stash with Reflog. Their "index on …" commits show too. The webview
   does not remove duplicates, and `commitLookup` keeps the later row.
3. **Reflog badges can all vanish, silently.** `readUnreachable` puts
   `--no-walk` before `--not`, which cancels it, so `rev-list` also prints
   unreachable ancestors and the parser rejects the page. Always with a stash
   ref (its index commit); on `HEAD` after moving to commits made elsewhere and
   back. "Only in the reflog" is then empty. `--no-walk=unsorted` as the last
   word before `--` gave the right output. `statesFor` drops the error. Seen
   on Git 2.98.0; not tried on an older Git.
4. **History search never finds a lost or reflog-only commit**, by hash or
   message, whatever the toggles say: `searchCommits` walks branches, tags and
   remotes only and drops any hit outside that walk.
5. **Hidden remotes are walked on the CLI path.** `remoteExcludeArgs` writes
   `--exclude=refs/remotes/<r>/*`, which `--remotes` never matches; `<r>/*`
   does. Both toggles force the CLI path. Tests pin the wrong argument
   (`loadCommits/list.test.ts`, `searchCommits.test.ts`).
6. **Include reflog ignores "Show remote branches: off" and hidden branches**,
   because `--reflog` also reads their reflogs.
7. **No view shows commits held only by other refs.** Git counts them as
   reachable, and the graph walks no such ref.
8. An unreachable commit has no mark in the graph.

## The gap the maintainer meant: commits held only by other refs

Maintainer (`2026-12-28`): finding 7 is the gap. A tool may keep a backup under
its own ref, such as `refs/original/*`, and then nothing here can discover it.
This repository has such a namespace (`refs/lt/`), though on that day all its
commits were on branches too.

**Why the toggles skip the engine.** `loadCommitsDecline` sends the whole
load to the CLI, because the engine cannot *find* these commits: it has no
`fsck` and refuses reflog tips. Phase 16 recorded both under "Non-goals,
permanently". That reason covers finding, not drawing. Measured (`2026-12-28`,
installed 1.14.0, engine `2.0.3`): given the hashes from `fsck`, or from
`git rev-list --no-walk --reflog`, the engine returned the same commits,
parents and order as the CLI, on the test repository and on this one. The test
passed them in `branches`, which is the filtered mode, so a real change needs a
new option for extra tips in Show All, and a new engine version.

| This repository, 250 commits (median of 7) | All CLI | Git's search | Engine walk |
| --- | ---: | ---: | ---: |
| Unreachable | 131 ms | 102 ms | 12 ms |
| Reflog | 45 ms | 25 ms | 12 ms |

**This gap has nothing to do with that rule:** neither backend starts from any
ref outside `HEAD`, heads, tags and remotes (and the stash and worktree tips).

**Tested way to draw them** (a repository with eleven custom namespaces):

```text
git log … --exclude=refs/heads/* --exclude=refs/tags/* --exclude=refs/remotes/*
  --exclude=refs/stash --exclude=refs/notes/* --exclude=refs/prefetch/*
  --exclude=refs/replace/* --all
```

It adds exactly the tool and backup refs, passes over a ref to a tree, and does
not bring back nested branch or remote names. `refs/stash` has its own rows;
notes, prefetch and replace refs are Git's own bookkeeping.

**Proposed, not decided.** Draw them when **Include unreachable commits** is on,
each labeled with its ref name (a fourth `GitRef` type), and let history search
find them. With the extra-tips option above, the same load could draw them, the
unreachable and the reflog commits through the engine. That would change the
Phase 16 non-goals, so the maintainer decides.

## Could the engine do it all itself? Prototype (`2026-12-28`)

Yes. The prototype is on branch `proto/engine-hidden-commits` (the
maintainer's `origin`, not GitHub), for review and not for release; run it with
`cargo run --release -p ggl-fsck --features sha1,sha256 --example hidden --
<repository>` for the search and `cargo run --release -p ggl-core --example
hidden_graph -- <repository> 250` for the graph, from
`engine/`. It adds one module (now in `native/fsck`) of about 140
lines (other refs, reflog commits, and a search of the object database for
unreachable commits), fed into Show All. It matched `git` and `fsck` on six
repositories: the test ones, a shallow clone, a clone with alternates, this one
and gitoxide's (225,000 objects). All three on, the graph had Git's commits and
parents; two repositories ordered equal timestamps differently.

| Search, median of 9 | `fsck` | Prototype |
| --- | ---: | ---: |
| This repository | 126 ms | 114 ms |
| gitoxide | 1,005 ms | 423 ms |

Still to do then for a real change (done since, except the Reflog tab's scan; see
"Building it"): the extra-tips options and the two declines
(`loadCommitsDecline`, `graph.rs`), with their tests and a new engine version;
labels for other refs (engine, TypeScript, webview, and the CLI path); keeping
only commit ids in memory (the prototype keeps every object's); tests for
partial clones, SHA-256 and damaged repositories. The addon can give a call a
time limit (as `worktree_change_summary` does) but cannot abort a running one,
so moving the Reflog tab's scan needs that for its Cancel button. The CLI code
stays as the fallback. Searching with reflogs counted as roots matched `fsck` without
`--no-reflogs`, which is the fix for finding 1.

## Building it (`2026-12-29`)

The maintainer approved the build. The engine, the TypeScript backend and the
tests are on `proto/engine-hidden-commits`; the page is on `proto/hidden-page`
(the badge, its menu, the setting's description, changelog and README). Neither
is merged.

**What it does now.** `ggl-fsck` searches for the commits, and one engine option
each turns on reflog and unreachable commits. **Include unreachable commits** also
draws the commits that only another ref holds, and labels them with that ref's
name without `refs/` (`GitRef` type `"other"`). The Git CLI path does the same, so
findings 2 and 7 are closed. A load goes to the CLI if the engine can't read what
it searches, if a commit it found has a missing parent, or, as before, if `HEAD`
is not on the page.

**One answer from both backends.**
`tests/backend/engine/hiddenCommitsParity.test.ts` compares them on fixtures with a
commit for each way to go out of sight, in every order, with filters and pages, in a
linked worktree, a packed, a shallow, a partial, a SHA-256 and a damaged repository.
It found these, all fixed:

| Found | Side | Fix |
| --- | --- | --- |
| A commit that only another worktree's private ref holds was hidden | Engine | It counts as unreachable, as for `git fsck` |
| Right after `git gc`, the refs were read before the new pack was seen | Engine | It looks for new packs first |
| A merge could come after one of its other parents with **Follow First Parent Only** | Engine, also without the toggles | The order counts every parent on the page |
| Lost commits of one second could be out of order with an author filter | Engine | Such a load is ranked like the others |
| A stash commit that a branch holds had two rows | CLI, also without the toggles | It is a plain commit row |
| A stash whose base no branch holds was not drawn | CLI, also without the toggles | The base is a tip, as in the engine |
| One lost commit with a missing parent emptied the whole graph | CLI | The graph is loaded again without the commits it searched for |
| Commits of one second came in another order | Both | Both start from the same commits in the same order |

Three real repositories gave the same commits, labels and order on both sides, for
every combination of the toggles, with 250 and with 3,000 commits.

**Known limits.**

- Right after `git gc`, a load *without* the toggles can still miss the new pack for
  a moment; the CLI answers then. That is older than this work.
- With a commit-graph file, Git itself orders **Follow First Parent Only** by
  first parents alone, so a merge may come after its other parent there. The
  engine keeps the order Git has without the file.

**Left alone then:** findings 1, 3, 4, 5, 6 and 8 (the scan's list, the badges of
the Reflog tab, history search, hidden remotes on the CLI path).

**Closed on `proto/hidden-backend` (`2026-12-30`):** 1 and 4, by the Deep Search,
which replaced the scan and the history search ("Deep Search tab"); and 5, as
`remoteTipArgs` in `src/backend/utils/remoteRefs.ts` now names the remotes to walk.
Commits that only another ref holds got a load option of their own,
`includeOtherRefs`; `includeUnreachableCommits` implies it and the reflog. Refs of no
configured remote under `refs/remotes/` count among them. Findings 3, 6 and 8 are
still open.

**Gate (`2026-12-30`, `e7bee840`, Windows, without the page):** strict Biome,
`package`, translations, the release build and its smoke test pass. Vitest with
coverage: 4,610 pass, 29 fail, 72 are skipped. 27 of the 29 also failed on `main` in
the 1.15.1 run; the other two (`blameParity`, `gitPathRescan`) depend on timing and
pass alone. Rust: check, lint and format pass, 505 tests pass, and only
`weight_tables_match_v8` fails, as before on Windows. SonarQube: `OK`, no new issues,
97.9 % coverage of new code. `kb:graph` and `test:ext` were not run, nor anything on
Linux or macOS.

## How to repeat it

The scripts were in a session scratch folder and are not kept. Node 26 can load
`src/backend` directly with a `module.registerHooks` resolver for `@/` and the
extensionless imports; only `simple-git` is needed from npm. Isolate Git with
`GIT_CONFIG_GLOBAL` and `GIT_CONFIG_NOSYSTEM=1`.
