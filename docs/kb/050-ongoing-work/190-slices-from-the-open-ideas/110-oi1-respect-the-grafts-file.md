---
summary: >-
  OI1, small, a wrong graph today: Git still obeys `.git/info/grafts`, our engine
  ignores it, so the graph has other commits and lines than `git log`. The engine
  steps aside when the file has a line in it, as it does for reftable, and also
  when the file appears later. Holds what Git does with the file, the two places
  to change, the traps and the tests.
---

# OI1 — Respect Git's old `grafts` file

Status: done — awaiting integration

Needs: —

Branch: `fix/engine-grafts`

Pull request title: `fix(engine): let Git answer in a repository with a grafts
file`

Read first: `engine/native/core/src/repository.rs`; "One version, one binary"
(Rules)

## Touch

- `engine/native/core/src/repository.rs`: `from_gix()` (`:93`),
  `ConfigStamp::of()` (`:241`), a new helper beside `uses_reftable()` (`:291`)
- `engine/native/core/tests/grafts.rs`, new. Model: `tests/reftable.rs`
- `tests/backend/engine/`: one test that the graph comes from the Git CLI
- The engine's version, `CHANGELOG.md`

## Why

`.git/info/grafts` is Git's old way to give a commit other parents. Each line
names a commit and then its parents. People used it to join an imported history to
a new one, or to cut an old part off.

Git still obeys it. gitoxide doesn't know it, and so our engine doesn't either.
Checked `2026-12-25` with engine 2.0.2 and Git 2.56.1. Four commits, and one line
that makes `c1` the parent of `c4`:

| | Rows |
| --- | --- |
| Git | `c4 ← c1`, `c1` |
| Our engine | `c4 ← c3`, `c3 ← c2`, `c2 ← c1`, `c1` |

So the graph shows two commits that `git log` doesn't. By the code,
everything else in the engine that follows parents is wrong in the same way: the
diff of `c4`, Find, blame, the statistics, Prune Merged Branches. Only the graph was
tried. `git replace`, the newer way, works in the engine (`git_parity.rs`).

## What Git does with the file

All checked in a test repository, `2026-12-25`:

- It counts for every command: `log`, `show`, `diff HEAD^`, `blame`, `merge-base`.
  Only `git cat-file -p` shows the real parents.
- Git's rows are right with a commit-graph file present too: it doesn't use that then.
- **A linked worktree uses the file of the main repository** (`git rev-parse
  --git-path info/grafts`).
- Empty lines and lines that start with `#` do nothing. For a line it can't read,
  Git prints `error: bad graft data` and goes on. The other lines still count.
- Each command prints a hint to stderr that the file is deprecated, also when it
  is empty. The exit code is 0, and simple-git gives us only stdout, so our reads
  through the CLI are right.
- `git replace --convert-graft-file` turns the lines into replace refs and deletes
  the file. After that, the engine is right again.

## The fix

**1. Step aside when the file has a line in it.** `from_gix()` already does this
for reftable: it returns `Error::unsupported`, and TypeScript then asks the Git
CLI (`isEngineFallbackError()`, `src/backend/engine/index.ts:158`). Do the same
here:

```rust
if has_grafts(repo.common_dir()) {
    return Err(Error::unsupported(format!(
        "{} replaces parents in info/grafts, which this engine does not read",
        git_dir.display()
    )));
}
```

`has_grafts()` reads `info/grafts` in the *common* folder. It answers yes when a
line is neither empty nor starts with `#`. No file means no. A file that can't be
read means yes: Git then says what is wrong.

**2. Notice a file that appears later.** The engine keeps a repository open for
the whole session, and `from_gix()` runs only when it is opened. `ConfigStamp`
solves this for the configuration: it remembers size and time of some files, also
of missing ones, and the repository is opened again when one changes. Add the
grafts file to that list:

```rust
paths.push(repo.common_dir().join("info").join("grafts"));
```

With that, both directions work: a new file sends the next request to Git, and a
deleted one brings the engine back. The struct's name and comment then no longer
fit. Rename it, for example to `OpenStamp`.

## Chosen, open to change by the maintainer

- **The whole repository goes to Git, not only the reads that follow parents.**
  That is one place instead of about ten, and none can be forgotten. The price:
  two things have no Git version, so the Statistics and the engine's own diff tab
  aren't available in such a repository, as with reftable.
- **The engine doesn't learn to apply the file.** It would have to happen in every
  place that reads parents, for a feature that Git wants to remove.
- **No message to the user.** The log already names the reason, `backend=cli
  reason=engineDeclined kind=Unsupported`.

## Traps

- **Not in `Shallow::parents()`**, though all parents of the graph go through it.
  Blame, the commit-graph walk of FG1 and `merged.rs` read parents without it.
- **Don't look for the file in `git_dir()`.** In a linked worktree that is
  `.git/worktrees/<name>`, and Git doesn't look there.
- `GIT_GRAFT_FILE` can name another file. Leave it out: our Git processes don't
  receive that variable either (`ALLOWED_GIT_ENVIRONMENT`,
  `src/backend/gitClient.ts`).
- The file isn't watched (`watchedCommonFiles`, `src/repoFileWatcher.ts:17`). The
  graph shows the change at the next refresh. That is enough.
- Without a cached handle, each request looks for the repository again, as with
  reftable. That costs little beside the Git process that follows.
- FG1 has its own check of Git's commit-graph file. It never runs here, because
  the repository doesn't open.

## Tests

Rust, `tests/grafts.rs`:

- A file with one graft: `Unsupported`.
- The same from a linked worktree.
- Only comments, empty lines, or an empty file: opens as usual.
- Through `RepoManager`: open the repository and read it, write the file, read
  again: `Unsupported`. Delete the file, read again: works. **This test fails when
  only step 1 is done.**
- After `git replace --convert-graft-file`, the rows are the same as in `git log`.

TypeScript, with the real engine: rows and parents of `loadCommits` are those of
`git log --format='%H %P'`, and the CLI answered.

## Engine version

2.0.2 is released, so this needs a new number, in all places that "One version,
one binary" lists. If FG1 or another change has already raised it and that number
isn't released yet, keep it.

## Acceptance

- The example above shows two rows, and the log names the CLI.
- Writing and deleting the file while the graph is open works after a refresh.
- `bench:engines` shows no change in a repository without the file.

## Report

- **Agent / date:** Claude Sonnet 5.5 (agy), 2026-12-25 15:25. Taken over from
  Gemini 4 Carbon (agy), which had only read and changed nothing.
- **Branch and commits:** `fix/oi1-engine-grafts` — `0d94146d G fix(engine): let
  Git answer in a repository with a grafts file (OI1)`; the TypeScript test,
  the changelog entry and this report follow in later signed commits.
- **Pull request:** opens once main is pushed (`slice-pr` answered "Queued").
- **Changelog and docs:** entry under Fixed in `[Unreleased]`. No other page
  describes the changed behavior.
- **Files changed:** `engine/native/core/src/repository.rs` (`from_gix()`
  declines, new `has_grafts()` and `grafts_path()`, `ConfigStamp` renamed
  `OpenStamp` and stamps `info/grafts`), `engine/native/core/tests/grafts.rs`
  (new), `tests/backend/engine/grafts.test.ts` (new), `CHANGELOG.md`.
- **Tests added or changed:** Rust `grafts.rs`, 5 tests (graft declined;
  linked worktree; comments and empty file open; file comes and goes through
  `RepoManager`; after `--convert-graft-file`). TypeScript `grafts.test.ts`,
  1 test. With the stamp line removed, the `RepoManager` test fails
  ("the cached handle must not be reused"); restored afterwards. The
  TypeScript test was not run against an engine without step 1.
- **Gates:** `cargo test -p ggl-core --test grafts` 5 passed; rustfmt check
  clean; clippy `-D warnings --workspace --all-targets` clean; release addon
  built, smoke OK at 2.0.3; vitest backend `grafts.test.ts` 1 passed; Biome
  strict on the new test clean; `tsc -p ./tests` run.
- **Review by the manager (Claude Opus 5.6), 2026-12-25:** the files are now
  stamped before `info/grafts` is read, so that a file written in between is
  noticed at the next request. After that change: rustfmt and clippy clean;
  the library tests of `ggl-core` and `ggl-node` and 24 Rust test files pass;
  release addon rebuilt, smoke OK. TypeScript: `grafts`, `parity`, `reader`,
  `linkedWorktree` and `lifecycle`, 125 of 127 pass. The two that fail
  (`parity.test.ts`, "config carries includes") fail on `main` without OI1 too,
  on Windows only: they write a path with backslashes into a Git config file.
  Not run: the encoding suites, `bench:engines`, coverage, SonarQube, a try in
  VS Code.
- **Acceptance:** the example shows two rows and the CLI answers: met (Rust and
  TypeScript tests). Write and delete while open: met (`RepoManager` test).
  `bench:engines`: not run.
- **Deviations from the slice:** engine version kept at 2.0.3 (FG1, not
  released), as the run brief says.
- **Open questions / follow-ups:** none.
