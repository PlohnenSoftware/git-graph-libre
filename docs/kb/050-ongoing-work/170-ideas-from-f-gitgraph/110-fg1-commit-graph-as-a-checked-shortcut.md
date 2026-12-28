---
summary: >-
  FG1, engine and one log line: with Git's commit-graph file, topological order
  reads only as much history as the page needs, about 10 times faster in a large
  repository with old tags. One shared check guards all three readers of the
  file: the graph, blame and Prune Merged Branches. Initial code is on
  `perf/engine-commit-graph`; the slice still has to be finished. Holds the
  design file by file, how the walk works, the file format the tests need, each
  trap we hit, what damaged files did, the measurements, the limits, and an idea
  that would make it faster still. Part 2, after that: the same for author-date
  order. Its implementer writes the subslices first.
---

# FG1 — The commit-graph file as a checked shortcut

Status: integrated `fe37dfa6` (`2026-12-25`, pull request #136)

This page has two parts. All of it up to "Report" is part 1, topological order.
"Part 2: author-date order" is at the end and comes after part 1 is merged.

Needs: —

Branch: `perf/engine-commit-graph`, local, in the worktree `.ggl-wt/ggl-fg1`

Pull request title: `perf(engine): use Git's commit-graph file for topological order`

Read first: "Ideas from F-GitGraph", one level up; "Engine gaps: recent features
and architecture", 3.6 (Ongoing work, Phase 16).

## Conditions (maintainer, `2026-12-24`)

1. **The file is a support.** The normal traversal stays, and is used when the file
   is absent.
2. **We must be able to tell that the file isn't feeding us outdated or broken
   data.**

## Where to start

The branch holds three commits, and this page describes what they do:

| Commit | What |
| --- | --- |
| `perf(engine): use Git's commit-graph file for topological order` | The engine and its tests |
| `feat(log): say why a commit-graph file was ignored` | The log line |
| `chore(engine): raise the engine to 2.0.3, note the change` | Version and changelog |

What is left:

1. Rebase the branch onto `main`. Read the code with "Traps" beside it. Change what
   you would do differently: it is a first version, and nobody has reviewed it.
2. Run all engine tests. The whole workspace has not been run to its end; "Report"
   says what has. On Windows, the encoding tests alone take over 10 minutes in a
   debug build, so run the suites side by side.
3. Build the addon with `node engine/scripts/build-addon.mjs --release` and check it
   with `node engine/scripts/smoke-addon.mjs`. The loader refuses the old `2.0.2`.
4. Look at it in VS Code, in a large repository after `git commit-graph write
   --reachable`: right-click the table's header and choose **Topological Order**.
   Then damage the file and look for the log line.
5. The full gate with coverage and SonarQube, the pull request, and the maintainer's
   own look.

In that worktree, `node_modules` is a link to the one of the main checkout. Never run
`pnpm install` there. Before removing the worktree, remove the link with
`cmd /c rmdir node_modules`, so that nothing deletes the real folder through it.

## In short

| Situation | What runs |
| --- | --- |
| Topological order, file present and good | The walk with the file |
| No file; `core.commitGraph` off; shallow clone; replaced commits; a part missing | The normal traversal |
| File damaged or wrong | The normal traversal. The file is left alone until it changes |
| File outdated | The walk with the file. Commits it doesn't have are read from Git |
| Date order, author-date order, first parent only | The normal traversal, always |
| Date order with a filter, the search, the statistics, the author list, the count of commits above one | gitoxide's plain walk, with the file if it passed its check (`CommitGraphFile::rev_walk()`), otherwise without |

## Why

In topological order, a commit may appear only after all its children. Without
help, the engine has to open every commit of the history to be sure of that, before
it shows the first row.

Git keeps parents, dates and a *generation* for each commit in one file,
`objects/info/commit-graph`, or in several below `commit-graphs/`. A commit's
generation is always higher than those of its parents. So a walk knows when no
commit further down can still be a child of one on the page. Git works like this,
and gitoxide has the same walk: `gix::traverse::commit::topo`.

`git gc` writes the file by default. A fresh clone usually has none.

## What it brings

Measured `2026-12-25`, engine with this change, optimized build, Windows, median of
5. The two large histories are made up: one trunk with merged side branches. "First" is the first load after the file
changed, with the file check in it.

| 250 rows, topological order | Without the file | First | Later |
| --- | --- | --- | --- |
| 150,000 commits, a tag every 5,000 | 390 ms | 57 ms | 39 ms |
| 150,000 commits, no old tag or branch | 460 ms | 23 ms | 2 ms |
| 150,000 commits with tags, file knows only the older part | 390 ms | 182 ms | 165 ms |
| 1,000,000 commits, a tag every 5,000 | 3,100 ms | 602 ms | 416 ms |
| 1,000,000 commits, no old tag or branch | 3,100 ms | 231 ms | 3 ms |
| This repository, 2,269 commits | 43 ms | 34 ms | 35 ms |

- **Old tags decide.** The walk starts from every branch and tag. It has to count
  children down to the oldest of them, so with a tag from the first year it goes
  through nearly the whole file. Git does the same: `git log` takes 0.75 s on the
  1,000,000 commits with tags, and 0.06 s for the branches alone. Real repositories
  have old tags, so expect about 10 times, not 100. "An idea for later" is about this.
- The file check takes 21 ms for 150,000 commits and 228 ms for 1,000,000.
- Date order, our default, never touches the file. It takes 2 to 3 ms in the two
  large histories.

An earlier version of this slice promised 4 ms for 150,000 commits. That was
measured without old tags.

## Can the file be outdated?

An entry can't. A commit's hash covers its parents and dates, so they never
change. Only the *list* of commits gets old: new commits are missing, and commits
of deleted branches are still there. So:

- **Never take the list from the file.** Start from the branches and tags that Git
  has now, and use the file only to look up a commit that the walk has reached.
- **A commit that isn't in the file is read from the repository.** It counts as
  higher than everything in the file.

What is left is a damaged or wrongly written file. The two checks are for that.

## The two checks

**File check, once for each state of the file.** `Graph::verify_integrity()` checks
the checksum, that each generation fits those of the parents, and the dates. It
also refuses a file without generations, which some old versions of Git wrote.
gitoxide compares no checksum when it opens the file, so without this step a wrong
bit goes unnoticed. The verdict is kept in the repository handle, together with the
path, size and time of every file involved. When one of those changes, the check
runs again.

**Page check, every time.** The engine reads each commit of the page anyway. It
compares the parents and the committer date with what the file said. This costs
nothing measurable.

When either fails: throw the page away, use the normal traversal, and don't use
the file again until it changes. The user sees nothing. The log gets a line:

```text
[route] … operation=loadCommits backend=engine commitGraph=ignored reason=failedCheck
```

| `reason` | Meaning |
| --- | --- |
| `unreadable` | It doesn't open: cut off, empty, or not such a file |
| `failedCheck` | The file check found something |
| `contradicted` | The page check found something, or the commit itself is gone |
| `walkFailed` | gitoxide's walk ended with an error |

## What changes, file by file

All below `engine/native/core/` unless a full path is given.

| File | Change |
| --- | --- |
| `src/commit_graph.rs`, new | `CommitGraphFile`: opens the file, checks it, keeps the verdict. `Refusal`: the four reasons. `Usage`: counters for the log and the tests |
| `src/repository.rs` | `Repo` owns one `CommitGraphFile`, and `commit_graph_usage()` shows its counters |
| `src/log.rs` | `walk_with_file()` tries the file, `read_steps()` reads the page, `agrees()` is the page check. `walk()` falls back to `walk_ranked()` |
| `src/reachable.rs`, `src/merged.rs` | `reachable_from()` takes the `Repo` and asks for the checked file. Its own `usable_graph()` is gone |
| `src/blame.rs` | The revision graph and the changed-path filters use the checked file only |
| `engine/native/blame/src/bloom.rs` | `BloomIndex::open()` prefers the single file over the split one, like Git and gitoxide. Otherwise it could read one that nobody checked |
| `src/graph.rs`, `src/types.rs` | `GitCommitData.commit_graph_refused`, sent only when there is something to say |
| `src/backend/engine/commits.ts`, `index.ts` | Parse `commitGraphRefused` and write the log line. Only the four known words pass |
| `tests/commit_graph.rs`, new | Every row of the damage table, and the other readers |
| `tests/traversal_parity.rs` | Each generated topological history also runs with a half-outdated and a full file |
| Engine version | `2.0.3` in its four places ("One version, one binary"). `2.0.2` is released |

`src/log/ranked.rs` is untouched: it is the normal traversal.

## How a load goes

1. `walk()` prepares the filters as before. For topological and author-date order,
   and for date order without a filter, it calls `walk_with_file()` first.
2. `walk_with_file()` answers `None` at once unless the order is topological and
   all parents are followed.
3. `CommitGraphFile::checked()`:
   1. Take the *stamp*: path, size and time of `info/commit-graph` and of
      everything in `info/commit-graphs/`. No files: `None`.
   2. The same stamp was refused before: `None`, without opening anything.
   3. Open with `commit_graph_if_enabled()`. It gives none when the file is turned
      off, in a shallow clone, with replaced commits, and when a part is missing.
      An error means `unreadable`.
   4. Take the stamp again. If it changed, Git has just written a new file that
      nobody checked. Answer `None` this once.
   5. A stamp without a verdict: run the file check and keep the verdict.
4. Build the walk:

   ```rust
   topo::Builder::new(&git.objects)
       .with_tips(tips.iter().rev().copied())
       .sorting(topo::Sorting::TopoOrder)
       .parents(Parents::All)
       .with_commit_graph(Some(graph))
       .build()
   ```

5. `read_steps()` takes commits from the walk until the page is full. For each: read
   the commit, run the page check, apply the author and path filters, keep it. The
   limit for filtered walks, 250,000 commits, is the same as before.
6. Something was wrong: `refuse()` the stamp, clear `visited_parents`, answer
   `None`. `walk()` then runs the normal traversal, as if there were no file.

`visited_parents` has to be cleared, because a path filter uses it to connect the
rows. Entries of the failed attempt would connect them wrongly.

## Where it may be used

| View | Same order as Git? | Use it? |
| --- | --- | --- |
| Topological order | Yes: all 252 generated cases, each with a half-outdated and a full file | **Yes** |
| Topological order, first parent only | Git's own order changes with the file. Today we match Git without it | No |
| Date order | Not when commits have the same date. Our own walk is right there | No. It is fast without the file |
| Author-date order | gitoxide doesn't have it | Not in part 1. See "Part 2" at the end |

## Traps

Each of these cost us time or would have been a bug.

- **Hand over the tips in reverse.** gitoxide sorts them by date and takes them from
  the end, so among equal dates the last one given comes first. Git starts with the
  first. Without `.rev()`, all 12 histories with equal dates had another order than
  Git, while histories with different dates looked fine. Git's own order is the same with
  and without the file.
- **Don't keep the opened file.** It would go on showing what Git has replaced since.
  Keep the verdict only, and open the file again for each load; that is part of the 2
  ms. Git isn't in the way either: with the file open, `git commit-graph write` and
  `git gc` worked on Windows 11 with Git 2.56.
- **A test can pass on the wrong path.** The normal traversal gives right rows for
  every damaged file, so a test that compares only rows proves nothing about the
  file. Check `commit_graph_usage()` as well: `pages`, `checks`, `refusal`.
- **A missing part is not an error.** gitoxide reports it like a missing file. The
  rows are right, but there is no log line.
- **gitoxide can go on without the file.** If a parent's entry is broken in the
  middle of a walk, it starts again from the repository by itself. That is correct
  and slow. The file check prevents it, and we can't see it from outside.
- **Dates have 34 bits in the file.** A commit dated after the year 2514 comes back
  with another date. The page check notices, and that repository simply never uses
  the file while such a commit is on the page.
- **Compare with `git -c core.commitGraph=false log`.** Git trusts the file without
  checking it, so with a damaged one it shows the same wrong rows. With replaced
  commits, use `--branches`: `--all` also starts from `refs/replace/`.
- **The engine never writes.** Don't create or refresh the file in the user's
  repository.

## The file format, as far as the tests need it

Git documents it in `gitformat-commit-graph`. `GraphFile` in
`tests/commit_graph.rs` finds these places:

| Part | Content |
| --- | --- |
| Header, 8 bytes | `CGPH`, version, hash version, number of chunks, number of base files |
| Chunk table | 12 bytes each: a name of 4 bytes and an offset of 8. A name of zeros ends it |
| `OIDL` | The sorted hashes, 20 bytes each. The position here is the commit's number |
| `CDAT` | 36 bytes per commit: tree, 20; first parent, 4; second parent, 4; generation and date, 8 |
| `BDAT` | The changed-path filters, after 12 bytes of settings. Only with `--changed-paths` |
| Last 20 bytes | SHA-1 of everything before |

- A parent is stored as its number, not as its hash.
- Git makes the file read-only. On Windows, move it away before writing another.
- To forge an entry that passes the file check, swap a parent for another commit
  *with the same generation*, and calculate the checksum again. The test history
  forks into two branches for that.
- `git fast-import` on Windows refuses dates after 2106. Write such a commit with
  `git hash-object -t commit -w --literally --stdin`.

## What damaged files did

Compared with Git without the file, 6 rows and all rows. "Before" is what an early
version did without the checks.

| File | Before | Now | Noticed by |
| --- | --- | --- | --- |
| Good; in several parts | Right | Right, with the file | |
| Outdated: newer commits, a deleted branch, a rewound branch | Right | Right, with the file | |
| Turned off; shallow clone; replaced commit; a part missing | Right | Right, without | |
| Cut in half; empty | Right | Right, without | Opening |
| One wrong bit, on the page | **Wrong rows** | Right, without | File check |
| One wrong bit, far below | Right | Right, without | File check |
| Wrong date or parent, with a new checksum | **Wrong rows** | Right, without | File check |
| Forged so that everything fits, on the page | **Wrong rows** | Right, without | Page check |
| Forged so that everything fits, below the page | Right | Right, with the file | Page check, once a page gets there |
| A commit that only the file still has | | Right, without | Page check |
| A date after 2514 | | Right, without | Page check |
| Up to 3 random bytes changed, with a new checksum, 4,000 times | | Right, no crash | |
| Blame: wrong changed-path filters | **Blames the wrong commit** | Right, without | File check |
| Prune Merged Branches: a wrong parent | | Right, without | File check |
| Search, statistics, author list, count, filtered date order: a wrong parent | **Commits missing** | Right, without | File check |

The blame row was a bug before this slice: blame read the file unchecked. In the
test, wrong filters gave both lines of a file to the first commit. The last row was
one too: `git.rev_walk()` opens the file unchecked unless it is told otherwise.
**Start every plain walk with `repo.commit_graph.rev_walk()`.**

## Limits

- **A forgery made on purpose can go unnoticed.** Blame and Prune Merged Branches
  have the file check only. In the graph, a forged entry below the page could move a
  row on it. Someone would need access to the `.git` folder. Prune is safe anyway:
  it asks Git again and uses `git branch -d`.
- **The check can't see a file changed without a new size or time.** The page check
  still runs.
- It helps in topological order only, and only where the file exists.

## An idea for later: leave old tags for last

Not built. It would bring a repository with old tags close to the times without
them, 2 to 3 ms.

The walk takes the tips newest first. An old tag matters only once all newer lines
are used up, and a page of 250 rows rarely gets there. So:

1. Sort the tips by date, as the walk does. Split them into the newer ones and the
   older rest. Every tip of the rest has to be in the file. Let `g` be the highest
   generation in the rest.
2. Walk from the newer tips only.
3. A row whose generation is `g` or higher is certain. A child that only the rest
   can reach would have a higher generation than the row, but nothing the rest
   reaches is above `g`.
4. If the page would take a row below `g`, or the walk ends before the page is full,
   start again with all tips.

Filtered pages go deep, so they should use all tips from the start. A new branch
with few commits, such as `gh-pages`, has a low generation and a new date. It
belongs to the newer tips, and then the walk is as slow as today.

## Acceptance

✔ means that the initial code does it.

- Each row of the damage table has a test with rows equal to Git's. ✔
- Without the file, results and timings are as before. ✔
- With it, 250 rows of 150,000 commits take at most a fifth of the time, also with
  old tags, after the first load. ✔ (a tenth)
- The file check runs once for several loads, and again after the file changes. ✔
- Blame and Prune Merged Branches give the same answer with a damaged file. ✔
- All engine tests, the full gate, and a look at it in VS Code. Open

## Report

- **Agent / date:** Gemini 4 Neon (agy), `2026-12-25 14:30` (takeover after Claude Opus 5.5 was cut off while reading with no code changes; initial three commits by Claude Opus 5.6)
- **Branch and commits:** `perf/fg1-engine-commit-graph` (renamed from `perf/engine-commit-graph` during the run)
  - `039eb57c G perf(engine): use Git's commit-graph file for topological order` (initial code, Claude Opus 5.6)
  - `df5cf892 G feat(log): say why a commit-graph file was ignored` (initial code, Claude Opus 5.6)
  - `e3baa04e G chore(engine): raise the engine to 2.0.3, note the change` (initial code, Claude Opus 5.6)
  - `fd197989 G docs(kb): claim FG1 for Claude Opus 5.5 (agy)`
  - `c34fb647 G fix(graph): ensure commit graph refusal only for plain topological order`
  - `6549b25e G fix(engine): harden commit-graph check concurrency and edge-case tests (FG1)`
  - `679a7e03 G test(engine): cover all refusal words, add SPDX header, clarify changelog (FG1)`
  - `b7a879b3 G style(engine): format blame and commit_graph tests with rustfmt (FG1)`
  - `ea8aee46 G docs(kb): mark FG1 part 1 done and record verification report (FG1)`
  - then the pull request number, and `fix(engine): check the commit-graph file in every history walk (FG1)` from the manager's review (Claude Opus 5.6)
- **Pull request:** #136, ready for review
- **Changelog and docs:** Updated `CHANGELOG.md` under `[Unreleased]` (`Changed` for faster topological order with commit-graph files on engine `2.0.3`; `Fixed` for checking commit-graph files before graph, Blame, and Prune Merged Branches reads and logging topological-load refusals in the output channel). Updated `Status` and `Report` in this slice file (Part 2 left untouched).
- **Files changed:** 22 files changed against `4973d353` before this report commit (`+1483 / -86`):
  - `CHANGELOG.md` (+16)
  - `docs/kb/050-ongoing-work/170-ideas-from-f-gitgraph/110-fg1-commit-graph-as-a-checked-shortcut.md` (Status and Report)
  - `engine/Cargo.toml` (+1/-1), `engine/Cargo.lock` (+4/-4), `engine/package.json` (+1/-1), `src/backend/engine/addon.ts` (+4/-1)
  - `engine/native/blame/src/bloom.rs` (+21/-10)
  - `engine/native/core/src/blame.rs` (+13/-9), `engine/native/core/src/commit_graph.rs` (+236), `engine/native/core/src/graph.rs` (+7/-2), `engine/native/core/src/lib.rs` (+1), `engine/native/core/src/log.rs` (+136/-8), `engine/native/core/src/merged.rs` (+1/-1), `engine/native/core/src/reachable.rs` (+9/-16), `engine/native/core/src/repository.rs` (+9), `engine/native/core/src/types.rs` (+4)
  - `engine/native/core/tests/commit_graph.rs` (+899), `engine/native/core/tests/traversal_parity.rs` (+71/-19)
  - `src/backend/engine/commits.ts` (+14/-4), `src/backend/engine/index.ts` (+6)
  - `tests/backend/engine/commits.test.ts` (+12), `tests/backend/engine/reader.test.ts` (+25/-1)
- **Tests added or changed:**
  - `engine/native/core/tests/commit_graph.rs`: 23 integration tests (17 from initial code + 6 added in review: filtered date walks/authors/`count_commits_before` under a damaged file, `load_commits` refusal gating on `only_follow_first_parent` and clearing on file removal, damaged split commit-graph layer, generation-less file, octopus-merge `EDGE` chunk parity and forged 3rd parent, blame ignoring a poisoned split chain when a single file exists; both bug-fix tests verified failing before their fixes and passing after). Initial code also ran `GGL_FUZZ_ROUNDS=4000` (default run exercises 60 rounds).
  - `engine/native/core/src/commit_graph.rs`: 2 unit tests for concurrent `verify_integrity` / page-check refusal preservation and stale-stamp isolation (`ggl-core --lib` 24 → 26).
  - `engine/native/blame/src/bloom.rs`: added single-file-over-split-chain precedence assertion to `real_git_commit_graph_single_and_split_filters_work` (`ggl-blame` 15 tests).
  - `engine/native/core/tests/traversal_parity.rs`: topological generated histories also run with half-outdated and full commit-graph files (14 tests).
  - `tests/backend/engine/commits.test.ts` and `tests/backend/engine/reader.test.ts`: cover all four whitelisted `commitGraphRefused` words (`unreadable`, `failedCheck`, `contradicted`, `walkFailed`) and route logging; added SPDX header to `reader.test.ts`.
- **Gates:**
  - Rust formatting, check, lint (on `b7a879b3`, `CARGO_BUILD_JOBS=2`): `cargo fmt --all --check` pass; `cargo check --workspace --all-targets` pass; `cargo clippy --workspace --all-targets -- -D warnings` pass (0 warnings).
  - Rust unit and integration tests (Windows 11, Git 2.56, on `b7a879b3`, run one target at a time):
    - `ggl-core --lib`: 26 passed, 0 failed; `ggl-core --doc`: 1 passed, 0 failed; `ggl-node`: 3 passed, 0 failed; `ggl-blame --features sha1`: 15 passed, 0 failed.
    - `ggl-core` integration targets: `api` (1), `blame_attributes` (3), `bounded_reads` (7), `commit_graph` (23), `config_and_blob` (11), `git_parity` (18), `gitlink_content` (5), `graph_and_diff` (36), `line_counts_parallel` (5), `linked_worktree` (10), `log_and_refs` (23), `merged` (4), `pack_cache_limit` (3), `queries` (24), `ref_errors` (4), `reflog` (14), `reftable` (2), `remote_ref_parity` (5), `search` (13), `stats` (25), `untrusted` (7), `worktree_status` (21), `worktrees` (13) — all passed, 0 failed.
    - `ggl-core --test traversal_parity`: **run by the manager on `b7a879b3`**, 14 passed, 0 failed (89 s).
    - `ggl-diff`: 73 passed, 1 failed (`heuristic_sequence_optimizations::tests::weight_tables_match_v8`, known pre-existing Windows MSVC `pow` finding in `docs/kb/050-ongoing-work/140-windows-test-suite-findings.md`, unrelated to FG1).
    - `encoding_parity` (Rust) and `encodingParity.test.ts` (TS): not run — left to the manager on Windows (>10 minutes).
  - Release addon build & smoke: `node engine/scripts/build-addon.mjs --release` built `native/win32-x64-msvc/git-graph-libre.node` (6.1 MB); `node engine/scripts/smoke-addon.mjs` passed (`engineVersion() 2.0.3`).
  - TypeScript: `tsc -p ./src --noEmit`, `tsc -p ./src/webview --noEmit`, `tsc -p ./tests --noEmit` all pass; strict Biome (`biome.strict.jsonc --error-on-warnings`) on all 5 touched TS files passes (0 warnings/errors); Vitest backend (`addon.test.ts`, `commits.test.ts`, `reader.test.ts`, `parity.test.ts`, `blameParity.test.ts`, `mergedBranches.test.ts`, `--maxWorkers=2 --testTimeout 60000`) passed 6 files, 217/217 tests against the built `2.0.3` addon.
  - Knowledge base housekeeping: `node docs/kb/housekeeping.mjs` and `--check` (verified before final commit).
  - After the review fix, on the final code (manager): `cargo fmt --check` and `cargo clippy --workspace --all-targets -- -D warnings` pass; `ggl-core --lib` (26), `commit_graph` (23), `log_and_refs` (23), `graph_and_diff` (36), `git_parity` (18), `queries` (24), `search` (13), `stats` (25), `merged` (4), `blame_attributes` (3), `linked_worktree` (10), `bounded_reads` (7) and `traversal_parity` (14) pass; release addon and smoke test pass; 8 backend engine test files pass, 236 tests. The search and statistics assertions fail on the old `search.rs` and `stats.rs`.
  - Not run (manager-owned): encoding test suites, full Vitest suite, coverage, SonarQube (`Sonar: integrator`), and manual verification in VS Code.
- **Acceptance:**
  - Each row of the damage table has a test with rows equal to Git's: **met** (`commit_graph.rs`, 23/23 passed, plus additional split-layer, generation-less, and octopus-merge `EDGE` tests).
  - Without the file, results and timings are as before: **met** (unchanged `ranked.rs` normal traversal; `the_other_orders_never_use_the_file` and `without_a_usable_file_the_normal_traversal_answers` pass; `parity.test.ts` passes).
  - With it, 250 rows of 150,000 commits take at most a fifth of the time, also with old tags, after the first load: **met** (measured in the initial code: 39 ms vs 390 ms, 10x faster; unchanged walk algorithm).
  - The file check runs once for several loads, and again after the file changes: **met** (`every_page_size_is_right_and_the_file_is_checked_once`, `an_outdated_file_does_not_show_in_the_rows`, `a_forged_file_that_fits_together_is_noticed_on_the_page`, `git_can_replace_the_file_while_the_repository_is_open`).
  - Blame and Prune Merged Branches give the same answer with a damaged file: **met** (`a_damaged_file_does_not_change_a_blame`, `blame_ignores_a_poisoned_split_chain_when_a_single_file_exists`, `a_damaged_file_does_not_change_the_merged_branches`, `merged.rs`, `blame_attributes.rs`, `blameParity.test.ts`, `mergedBranches.test.ts`).
  - All engine tests, the full gate, and a look at it in VS Code: **partially met** — all non-encoding Rust engine tests, `rustfmt`, `clippy`, release addon build/smoke, typechecks, strict Biome, and 6 engine Vitest suites pass; encoding suites, full suite, coverage, SonarQube, and manual VS Code inspection remain for the manager.
- **Deviations from the slice:**
  - Review fixes added beyond the initial commits: (1) `git.rev_walk(...)` opens the commit-graph file unchecked by default. The agent first turned the file off in `log.rs` (`collect_window`, `count_commits_before`, `authors`). The manager's review then measured the count of commits above one, in 150,000 commits: 118 ms on `main`, 752 ms without the file. So these walks now get the checked file through `CommitGraphFile::rev_walk()`, 127 ms. `search.rs` and `stats.rs`, outside the Touch list, had the same unchecked read and use it too; (2) gated `GitCommitData.commit_graph_refused` in `graph.rs` on `!options.only_follow_first_parent`; (3) tightened `CommitGraphFile::checked` locking/concurrency so a concurrent `verify_integrity` cannot overwrite a page-check refusal or a newer stamp's verdict, and checked the stamp in `blame.rs` after `BloomIndex::open` to close the TOCTOU window; (4) simplified `reachable.rs` to drop `.expect()`; (5) added missing SPDX header to `tests/backend/engine/reader.test.ts` and clarified `CHANGELOG.md` wording on output-channel logging.
  - Branch was renamed from `perf/engine-commit-graph` to `perf/fg1-engine-commit-graph` during the run.
- **Open questions / follow-ups:**
  - Manager to run `encoding_parity`, `encodingParity.test.ts`, full test suite, coverage, SonarQube, and manual VS Code check.

## Part 2: author-date order

Status: integrated `16f91119` (`2026-12-25`, pull request #142)

Branch: `perf/fg1p2-engine-author-date-order`. A pull request of its own: `perf(engine):
use Git's commit-graph file for author-date order`

The maintainer made this a part of FG1 on `2026-12-25`.

### First: write your own subslices

**Whoever builds this part cuts it into subslices before writing code.** This page
gives the goal, the facts and the traps. It doesn't give the cut on purpose: that
depends on how part 1 looks when it is merged. Do this:

1. Read part 1 as merged, `log/ranked.rs`, and all of this part.
2. Put a table with your subslices under "Subslices" below, named FG1.1, FG1.2 and
   so on, and commit it to the knowledge base before the first line of code.
3. Each subslice is one signed commit that passes all engine tests by itself. It
   says what it changes, which files, which test proves it, and what it doesn't
   do.
4. The first one must not change any result or timing. Speed comes only when the
   tests that compare with Git run on the new walk too.
5. Report under each subslice when it is done. If you find that the cut was wrong,
   change the table and say why.

The cut has to answer these questions:

- Does the new walk stand beside `ranked.rs`, or does `ranked.rs` learn to work
  without the whole history? The second gives one place for the rules on equal
  dates.
- Does topological order stay with gitoxide's walk, or move to the new one too?
  Our own could also cover first parent only. Decide by measuring, not in the
  first subslice.
- Where does the page check go, so that both walks use the same one?

#### Subslices

Cut decisions (implementer, `2026-12-25`, after reading part 1 as merged and
`log/ranked.rs`): the new walk stands beside `ranked.rs` in its own module, so
`ranked.rs` stays the unchanged normal traversal and its ready-set ordering
(author date, then the order in which commits became ready) is reused, not
copied. Topological order stays on gitoxide's walk; moving it, and with it
first-parent-only coverage, is decided by measuring later and is not part of
this cut, so author-date order with `first_parent_only` also keeps the normal
traversal until then. The page check moves onto one shared page-step shape in
`log.rs`, so the topological walk and the new walk feed the same
`read_steps()` and the same check.

| Subslice | What | Files | Proven by | Status |
| --- | --- | --- | --- | --- |
| FG1.1 | One page-step shape and one page check for every walk with the file: `read_steps()` takes steps that carry the parents and committer date the file stated (or that the commit was read without it). The topological walk is rewired onto it unchanged. Does not change any result or timing, and does not enable author-date order. | `engine/native/core/src/log.rs` | The existing `commit_graph` and topological `traversal_parity` tests, with `commit_graph_usage()` unchanged (pages, checks, refusals) | done |
| FG1.2 | The author-date walk beside `ranked.rs`: generation-bounded counting of children from the checked file (`CommitGraphFile::checked()`, `Graph::lookup()`/`commit_at()`, `Commit::ancestry_generation()`; no usable generation means the normal traversal), commits outside the file read from the repository and counted above every generation, author dates read only when a commit becomes ready, start commits sorted by committer date newest first in the order given, parents readied in the order a commit lists them. Plain author-date order only: first-parent-only and every other order keep their current paths, and topological order stays on gitoxide's walk. A refusal in this order is reported by `load_commits` like one in topological order. | `engine/native/core/src/log/author_date.rs` (new), `engine/native/core/src/log.rs`, `engine/native/core/src/graph.rs`, `engine/native/core/src/log/ranked.rs` (ready-set shared) | `author_date_order_matches_git_on_generated_histories` and the two author-date page tests, each also with a half-outdated and a full file with `usage.pages` proving the file was used; a good-file author-date page in `commit_graph.rs` | done |
| FG1.3 | The rest of the author-date proof, fixing what it exposes: the damage table for this order, many commits with the same author date and different committer dates and the reverse, author and path filters against the 250,000 limit, a parent listed twice, and a commit that cannot be read taking the normal traversal. Does not claim speed yet. | `engine/native/core/tests/commit_graph.rs`, `engine/native/core/tests/traversal_parity.rs`, the files of FG1.2 only for a fix a new test proves | The new cases pass against `git -c core.commitGraph=false log --author-date-order`, and each damage case checks `commit_graph_usage()` so it cannot pass on the normal traversal by accident | done |
| FG1.4 | Measurement and the words around it: 250 author-date rows of a generated 150,000-commit repository with old tags before and after, the release addon build and smoke check, the changelog, and this page's report. The engine stays at `2.0.3`, which is not released yet. | `CHANGELOG.md`, this page, knowledge base pages the change makes wrong | The recorded timings, `bench:engines` evidence where it applies, and the focused gates listed in the report; the generated repository is deleted afterwards | done |

### Why

In this order, a commit also comes only after all its children. Among those that
may come next, the one with the newest author date is first. Today the engine
reads the whole history before the first row: 648 ms for 150,000 commits, where
date order takes 2 to 3 ms.

Part 1 doesn't help, because gitoxide's walk has topological and committer-date
order only. `walk_with_file()` answers `None` here.

### How it can work

Git does it this way too. The counting comes from the commit-graph file, the
author dates from the commits themselves, because **the file doesn't have the
author date**.

1. **Count children only as deep as needed.** A child always has a higher
   generation than its parent. Keep a queue of reached commits, highest generation
   first. A commit that isn't in the file counts as higher than all others. Take
   commits from it, and add one to the count of each parent. When everything left
   in the queue is at or below the generation of `P`, then the count of `P` is
   final.
2. **Start.** Count down to the lowest generation among all branches and tags.
   Those with a count of 0 are ready.
3. **Next row.** Take the ready commit with the newest author date. For each of
   its parents, make sure that the count is final, and take one off. At 0 the
   parent is ready.
4. **Read an author date only when a commit becomes ready.** That is the page,
   plus the few that wait beside it.

What to expect: about the time of topological order with old tags, 40 to 60 ms
instead of 648. This is an estimate. Step 2 has to go down to the oldest tag, as
there.

**"Leave old tags for last" doesn't work here.** An old commit can have the newest
author date, and then belongs at the very top. The test
`the_author_date_page_holds_the_commits_git_puts_on_it` has such a case.

### What to use

| For | Use |
| --- | --- |
| The checked file | `CommitGraphFile::checked()` from part 1. Never open the file another way |
| A commit's place in the file | `Graph::lookup()`, `commit_at()` |
| Its generation | `Commit::ancestry_generation()`. It picks the right one of Git's two kinds for the whole file. `None` means that it can't be used: take the normal traversal |
| Parents and committer date | `iter_parents()`, `committer_timestamp()` |
| An example of the counting | `gix-traverse/src/commit/topo/iter.rs`: `compute_indegrees_to_depth()`, `expand_topo_walk()`. MIT or Apache-2.0. It is private, so we can't call it |

Git's own version is in its `revision.c`. **Don't copy or translate it:
`GPL-2.0-only` doesn't fit our license** ("SPDX license identifiers"). Its
documentation is fine.

### Equal dates

The rules must stay those of `ranked.rs`, which match Git's: the commit that was
ready first comes first. By reasoning, not yet tested, the new walk gives the same
order when:

- the starting commits are sorted by *committer* date, newest first, and those
  with the same date stay in the order they were given in
- parents become ready in the order in which the commit lists them

### Traps

- All traps of part 1 count here too, above all: compare with `git -c
  core.commitGraph=false log --author-date-order`, and check
  `commit_graph_usage()`, or the test passes on the normal traversal.
- **The page check must stay.** It compares parents and committer date of each
  row. The author date is read from the commit, so the file can't get it wrong.
- **Don't cut by date.** A rebased or imported commit has a new author date and an
  old committer date, or the other way round.
- A commit that lists the same parent twice counts twice, and is taken off twice.
  `ranked.rs` does it like that.
- A commit that can't be read is left out by `ranked.rs`. In the new walk, take
  the normal traversal instead.
- With an author or path filter, the walk can go very deep. The limit of 250,000
  commits counts here too.

### Tests

- `author_date_order_matches_git_on_generated_histories` and the two tests for
  author-date pages after it (`traversal_parity.rs`), each also with a
  half-outdated and a full file, as part 1 does for topological order.
- The damage table of part 1, for this order.
- Many commits with the same author date and different committer dates, and the
  reverse.

### Acceptance

- Same rows as Git in all cases above, and the file was really used.
- 250 rows of 150,000 commits with old tags take at most a fifth of today's time
  after the first load.
- No change in results or timings without the file, and in the other orders.
- All engine tests, `bench:engines`, the full gate, and a look at it in VS Code.

### Report

- **Agent / date:** Muse Wonder Full 1.0 (muse), `2026-12-25 16:17`
- **Branch and commits:** `perf/fg1p2-engine-author-date-order`
  - `19564567 G docs(kb): cut FG1 part 2 into subslices (FG1P2)`
  - `c618d686 G refactor(engine): share the commit-graph page step (FG1P2)` (FG1.1)
  - `90592cb5 G perf(engine): use the commit-graph file for author-date order (FG1P2)` (FG1.2)
  - `929a2c32 G test(engine): cover author-date order against a damaged file (FG1P2)` (FG1.3)
  - `c114bab3 G docs: note faster author-date order (FG1P2)` (FG1.4)
  - then this report commit, and the pull request number below
- **Pull request:** #142, ready for review
- **Changelog and docs:** `CHANGELOG.md` under `[Unreleased]` (`Changed`: author-date order opens faster with a commit-graph file on engine `2.0.3`, about 60 ms instead of about 400 ms for 150,000 commits with old tags; the damaged-file entry under `Fixed` now names author-date loads in the output-channel line). The traversal note in "Engine gaps: recent features and architecture" (3.6) no longer calls author-date order an open idea. The subslices table and this report. `README.md` needed no change: no setting, surface or documented number changed. The engine stays at `2.0.3` in all four places, which is not released yet.
- **Files changed:** 9 files against `55cba7fd` before this report commit (`+1004 / -77`): `CHANGELOG.md` (+9/-2 with the touched line), `docs/kb/050-ongoing-work/030-implementation-roadmap/010-phase-16-rust-engine-backend/300-engine-gaps-recent-features-and-architecture.md`, this slice page, `engine/native/core/src/graph.rs` (+1/-1), `engine/native/core/src/log.rs`, `engine/native/core/src/log/author_date.rs` (new, +398), `engine/native/core/src/log/ranked.rs`, `engine/native/core/tests/commit_graph.rs`, `engine/native/core/tests/traversal_parity.rs`. `engine/native/core/src/repository.rs` was not touched. No TypeScript source changed: the output-channel line already prints any `commitGraphRefused` the engine sends.
- **Tests added or changed:** `commit_graph` 23 → 29 tests (every author-date page size with the file checked once; filtered author-date pages; the damage table for this order — unopened/empty, wrong bits, resealed wrong entries, a forged entry on and below the page, a commit only the file still has, an outdated file, a split file and a missing part, a damaged split layer, no generations, a forged octopus `EDGE` parent, a date the file cannot hold, random damage also judged in author-date order; a parent listed twice; an unreadable commit outside the file taking the normal traversal with no refusal recorded; refusal reporting now also for plain author-date loads). `traversal_parity` 14 → 15 tests (generated author-date histories and the two author-date page tests now also with a half-outdated and a full file, each asserting `usage.pages`; new `author_date_order_matches_git_when_one_date_is_always_the_same`; the path-filtered author-date page also with the file). With the author-date walk disabled for one run, `every_author_date_page_size_is_right_and_the_file_is_checked_once` fails (`checks` 0 instead of 1), so the new tests cannot pass on the normal traversal; the walk was restored.
- **Gates:** all through `slice-check`, one at a time, `CARGO_BUILD_JOBS=2`. Rust: `cargo fmt --all --check` pass; `cargo clippy --workspace --all-targets -- -D warnings` pass; `ggl-core --lib` 26 passed; `commit_graph` 29 passed; `traversal_parity` 15 passed (111 s); `log_and_refs` 23, `graph_and_diff` 36 and `git_parity` 18 passed. Release addon: `node engine/scripts/build-addon.mjs --release` built, `node engine/scripts/smoke-addon.mjs` passed (`2.0.3`). TypeScript: `tsc -p ./src --noEmit` and `tsc -p ./tests --noEmit` pass; backend Vitest (`addon`, `commits`, `reader`, `parity`, `--maxWorkers=2`) 192 passed, 2 failed — both `parity` repoInfo-config "carries includes" cases, which fail identically with the baseline addon in place, so they are pre-existing on this machine and outside this slice. Knowledge base housekeeping and `--check` pass. Measurement on a generated repository of 150,074 commits (150,000 trunk, a merged side commit every 2,000, a tag every 5,000) in the temp folder, deleted afterwards, release addons before/after through `loadCommits`: author-date page of 250 rows, same rows in every run, side by side first 578.3 ms and median of 7 at 399.2 ms before, first 75.0 ms and median 56.7 ms after; with the file moved away 395.1 ms before and 391.4 ms after; topological 43.3 ms to 42.0 ms and date order 5.1 ms to 5.0 ms (medians). Limited `bench:engines` (`--only load_commits`, 1 round, 2 reps) on that repository: 4 operations, every output identical, geometric mean 0.98x. Not run, left to the manager: the encoding suites, the remaining engine suites and the full test suite, coverage, SonarQube, and a look in VS Code. Sonar: integrator.
- **Acceptance:**
  - Same rows as Git in all cases above, and the file was really used: **met** (`traversal_parity` 15/15 and `commit_graph` 29/29, with `usage.pages`/`checks` asserted, against `git -c core.commitGraph=false log --author-date-order` where the file is damaged).
  - 250 rows of 150,000 commits with old tags take at most a fifth of today's time after the first load: **met** (median 56.7 ms against 399.2 ms before, about one seventh; first loads 75.0 ms against 578.3 ms in the same side-by-side series).
  - No change in results or timings without the file, and in the other orders: **met** (rows identical before/after in every measured order; without the file 391.4 ms against 395.1 ms; topological and date medians within run variance; `bench:engines` outputs identical).
  - All engine tests, `bench:engines`, the full gate, and a look at it in VS Code: **partially met** — the focused suites, the release build and a limited `bench:engines` run pass as listed; the full gate and the VS Code look remain for the manager.
- **Review by the manager (Claude Opus 5.6), 2026-12-25:** found and fixed one
  gap: the committer date of a starting commit was taken from the file without
  a check when that commit was not on the page itself. With a date the file
  cannot hold (after the year 2514, or before 1970) and equal author dates, the
  page began with the wrong commit. The walk opens every commit that becomes
  ready anyway, so it now compares the whole entry there, which costs nothing.
  `commit_graph` has 30 tests now, and the new one fails without the fix.
  **Topological order has the same gap** (part 1, on `main`): there a check
  costs one more read per branch and tag, so it is left as it is.
  Compared with the engine of `main` on 121 random repositories (many equal
  dates, the file covering a part of the history or all of it, one and two
  generation numbers): 3,872 pages, no difference, and every whole list equal
  to Git's. Times for 150,000 commits, best of 4, before and after: 250 rows
  458 and 76 ms, 50,000 rows 735 and 426 ms, an author without commits 742 and
  637 ms, so no case became slower. After the fix: fmt, clippy, all suites
  listed above, release build and smoke check pass. **Tried in a real VS Code**
  (1.152.0-insider): **Author Date Order** from the column menu shows the rows
  Git shows, and with one wrong bit in the file the rows stay right and the
  output channel says `commitGraph=ignored reason=failedCheck`.
- **Deviations from the slice:** The cut recorded under Subslices: the walk stands beside `ranked.rs` reusing its `Ready` ranking; topological order stays on gitoxide's walk, and plain author-date only — first-parent-only author-date loads keep the normal traversal, as first-parent topological loads do, until moving topological order is decided by measuring. A commit in the file with no usable ancestry generation and a commit outside the file that cannot be read take the normal traversal without refusing the file (`FileWalkFailure::Unusable`), where the slice only names the outcome. The 250,000 filtered-walk limit is the shared `read_steps` bound and is exercised by the filtered cases, not by a dedicated at-the-boundary history. Facts that differed from the slice text: `Commit::ancestry_generation()` returns a result in the pinned gitoxide and its key is ordered through `topological_level()`/`corrected_commit_date()`; the part 2 branch is `perf/fg1p2-engine-author-date-order`, not the name the page held.
- **Open questions / follow-ups:** Manager to run the encoding suites, the full test suite, coverage, SonarQube, and the VS Code check (a large repository after `git commit-graph write --reachable`, **Author-Date Order**, then a damaged file and its log line). Later, by measuring: whether topological order and first-parent-only loads should move to this walk.
