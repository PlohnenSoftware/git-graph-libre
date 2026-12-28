---
summary: >-
  Research (`2026-12-28`, `main` `8931501e`, Git 2.98.0): what "Include
  reflog", "Include unreachable commits" and the Reflog tab's "Scan for Lost
  Commits…" run and can find, with a measured table. Found: the scan also lists
  reflog-only commits and live stashes; stash rows are doubled with either
  toggle on; Reflog tab badges can all vanish; history search never finds a
  lost commit; hidden remotes are not hidden on the CLI path. The gap meant:
  commits held only by refs outside heads, tags and remotes; a fix is proposed. Nothing is fixed
  yet; the maintainer decides what to do.
---

# Lost and unreachable commits: what each view finds (`2026-12-28`)

Asked by the maintainer: "there is a little gap with showing unreachable
commits". First step, research only. No code was changed.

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
`engine/`. One engine test fails there by design,
`declines_graphs_that_include_reflog_commits`. It adds one module (now in `native/fsck`) of about 140
lines (other refs, reflog commits, and a search of the object database for
unreachable commits), fed into Show All. It matched `git` and `fsck` on six
repositories: the test ones, a shallow clone, a clone with alternates, this one
and gitoxide's (225,000 objects). All three on, the graph had Git's commits and
parents; two repositories ordered equal timestamps differently.

| Search, median of 9 | `fsck` | Prototype |
| --- | ---: | ---: |
| This repository | 126 ms | 114 ms |
| gitoxide | 1,005 ms | 423 ms |

Still to do for a real change: the extra-tips options and the two declines
(`loadCommitsDecline`, `graph.rs`), with their tests and a new engine version;
labels for other refs (engine, TypeScript, webview, and the CLI path); keeping
only commit ids in memory (the prototype keeps every object's); tests for
partial clones, SHA-256 and damaged repositories. The addon can give a call a
time limit (as `worktree_change_summary` does) but cannot abort a running one,
so moving the Reflog tab's scan needs that for its Cancel button. The CLI code
stays as the fallback. Searching with reflogs counted as roots matched `fsck` without
`--no-reflogs`, which is the fix for finding 1.

## Building it: paused (`2026-12-29`)

The maintainer approved the build. Paused to let the usage quota reset.

**Done, compiles, not yet tested:** `ggl-fsck/src/hidden.rs` hardened and wired
into `graph.rs`: one `include_unreachable_commits` option covers unreachable
commits and other refs (named in the new `GitCommit.others`), and the reflog
refusal is gone. On the maintainer's commit `625379ab`, before this, 497 engine
tests passed and 1 failed (the refusal test, expected).

**Found while reading the code, to be proven by tests:**

- The walk stops at the first missing object, so a hidden commit with a missing
  parent would silently cut the graph short. The engine now hands that load, and
  a failed search, to the CLI.
- `objects.iter()` does not look for new pack files on a repository kept open.
  A lookup that misses makes `gix` look again.
- A stash reached by a hidden tip is marked in place and TypeScript strips the
  mark, losing its row. Stash commits are now left out of the hidden tips. The
  CLI path draws the same stash twice and needs the same rule.

**Next, in order:**

1. `ggl-core/tests/hidden_commits.rs`: reflog, unreachable against `fsck`, other
   ref labels, one row per stash, worktree, `git replace --graft`, missing
   parent, shallow clone, and the pack written after opening. Replace
   `declines_graphs_that_include_reflog_commits`.
2. TypeScript: drop both declines (`commits.ts`, `GraphLoadDecline`, their route
   texts in five bundles), send `includeUnreachableCommits`, map `others` to a
   `GitRef` type `"other"`; on the CLI path add other refs and the stash rule.
3. Page: the label (icon `bookmark`, add it to `generate-octicons.js`), menu with
   create branch, compare and copy name, CSS, `package.nls` description.
4. Engine `2.0.5` and extension `1.15.1` (gitoxide moved to `5ead4faa`), the
   Phase 16 non-goals page, changelog, README, then the full gate.

Left alone: hidden remotes on the CLI path, history search, the Reflog tab.

## How to repeat it

The scripts were in a session scratch folder and are not kept. Node 26 can load
`src/backend` directly with a `module.registerHooks` resolver for `@/` and the
extensionless imports; only `simple-git` is needed from npm. Isolate Git with
`GIT_CONFIG_GLOBAL` and `GIT_CONFIG_NOSYSTEM=1`.
