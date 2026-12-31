---
summary: >-
  Record (`2026-12-16`, release 1.12.3): the first full gate run on the
  maintainer's Windows laptop. The TypeScript suite times out under Windows
  `git` spawn costs (160 failures at the default 5 s, 99 of them timeouts);
  with 60 s timeouts 61 tests in 20 files still fail, the identical set a
  v1.12.2 export fails with the shipped engine `1.0.34`, so none is a
  regression. They are test-portability gaps (separators, `/tmp`, POSIX-only
  file names, file locks, CRLF, watcher timing) plus one product bug: the
  engine reports the main worktree's path as `\\?\C:\…` on Windows (since
  W03), which also fails 7 Rust worktree parity tests. One more Rust test
  expects the rounding of Linux's `pow`; the product is right. Update
  `2026-12-22`: 28 of the 61 pass after a first round of test changes, and the
  maintainer then stopped that work. Update `2026-12-24`: the `\\?\` path is
  fixed in engine `2.0.2`, and with it the 7 Rust and 4 TypeScript tests; 29
  TypeScript tests still fail. Recommended fixes, `--no-fail-fast` for the Rust
  arm, and a Windows CI leg.
---

# Windows test-suite findings (`2026-12-16`)

Release 1.12.3's gate ran on the maintainer's Windows 11 laptop (Intel Core
i7-11800H, 16 GB, Git `2.56.1.windows.2`, Node `26.15.0`, rustc `1.98.1`)
instead of the Linux machine earlier releases used. It is the first full
gate recorded on Windows; work on this machine since v1.12.2 had run only
targeted suites. Everything below was run on `main` at `304223d5` (version
`1.12.2`, engine `1.0.34`), before the release bump, with the release-built
addon in `engine/native/win32-x64-msvc/`.

## TypeScript suite

- **Default settings**, on an idle machine: 160 failed, 3,629 passed, 79
  skipped (269 files). 99 are `Test timed out in 5000ms` and 2 are hook
  timeouts at 10 s. Run while `engine:test` compiled and ran, 299 failed.
  Each `git` spawn costs about 40–70 ms on Windows (Phase 16's goal
  paragraph), and the real-Git tests make hundreds of them.
- **With `--testTimeout=60000 --hookTimeout=60000`** (diagnosis only; the
  suite's own timeouts were not changed): 61 failed, 3,728 passed, 79
  skipped, in 20 files. `tests/backend/engine/remoteTagParity.test.ts` and
  `tests/backend/queries/reflog.test.ts` can still time out in a full run, in
  a `beforeAll` hook at 10 s; both pass alone. Vitest does not hand
  `--hookTimeout` on to the projects in `vitest.config.ts` (corrected
  `2026-12-22`; this note first said that the two files set the limit).
- **Against v1.12.2.** The same 20 files, run with the same timeouts in a
  `git archive v1.12.2` export (with its locked dependencies and the
  `1.0.34` binary shipped in the installed v1.12.2 extension), fail the
  identical 61 tests. No failure is a regression of 1.12.3, and every test
  added since v1.12.2 (Create Branch push targets, `nearestTag`, Add Tag push
  and auto-name, grouped settings) passes.
- **Causes**, by what the assertions show:
  - **Path spelling.** Expectations built with `path.join` (`C:\…`) against
    values Git or the code spell `C:/…`, and the reverse: worktree actions
    and handlers, `repositoryProbe` (`safe.directory` entries), interactive
    rebase in a linked worktree (`\worktrees\`), `repoSearch`, the four tab
    panels' `localResourceRoots` and script URIs, and `commandManager`.
  - **POSIX-only fixtures.** `commandManager.test.ts` calls
    `mkdtemp('/tmp/ngg-command-manager-XXXXXX')`; `commitDetails/get` writes
    a file named `a<TAB>b.txt`; `repositoryProbe` makes a directory named `*`;
    `canonicalizePath` expects the filesystem root `/`. Windows cannot do
    these.
  - **File locks and watching.** `EPERM` removing temporary repositories in
    `worktreeStatus`, and `createRepoWatcher` discovery (four tests) not
    seeing the `.git` events in time.
  - **Line endings.** `remoteTags` "parses CRLF output from Git".
  - **The engine bug below** (`engine/worktrees.test.ts`, three tests, and
    `messageHandlerTrustGate`'s engine worktree reader).

## Rust arm

`engine:fmt`, `engine:check` and `engine:lint` are clean. `engine:test`
passes 283 tests and fails 7, all in `engine/native/core/tests/worktrees.rs`:
the main worktree's path comes back as `\\?\C:\Users\…\.tmpXXXX` where `git
worktree list --porcelain` prints `C:/Users/…/.tmpXXXX`. Linked worktrees
match, because their paths come from the `gitdir` files Git writes.

`cargo test` stops at the first failing test target, so that run never
reached `ggl-diff`, `ggl-node` or the doc tests. Run separately (`cargo test
--workspace --exclude ggl-core --no-fail-fast`, then `-p ggl-core --doc`),
they pass 93 tests and fail one: `ggl-diff`'s
`heuristic_sequence_optimizations::tests::weight_tables_match_v8`, whose
hash of `diff_weight` over 0..=130 is `894a1dba…` instead of the expected
`424c9966…`; `Math.pow(x, 1.5)` alone and the threshold still match.
`diff_weight` uses `f64::powf`, which calls the platform's `pow`, and the
MSVC runtime rounds some results differently from glibc.
`engine/native/diff` is unchanged since v1.12.2, so this predates the
release too.

**Corrected `2026-12-22`: only the test is tied to Linux, and the product needs
no change.** This note first recommended computing the weights with the ported
V8 math (`v8_math.rs`). That would not help, because V8 calls the platform's
`pow` as well: `424c9966…` is V8's result on Linux, while Node 26 and VS Code
Insiders on Windows give `1dbe347c…`. The three differ in the last bits only.
No pair of inputs comes closer to the threshold than 0.000139, about 9.5
million rounding steps, so the difference can't change a diff.

## The `\\?\` main-worktree path (product bug, fixed `2026-12-24`)

**Fixed in engine `2.0.2`.** `worktrees.rs` now takes the prefix off and prints
forward slashes, for drive and network paths, with unit tests. All 13 tests in
`tests/worktrees.rs` pass on Windows, and so do the 4 TypeScript tests. The rest
of this section is the finding as it was written.

`list_worktrees` (`engine/native/core/src/worktrees.rs`) takes the common
dir through `std::fs::canonicalize`, which on Windows always returns the
extended-length form (`\\?\C:\…`, or `\\?\UNC\server\share\…`), and derives
the main worktree from it. The engine has done this since W03 (1.10.0); the
only change to the file since v1.12.2 is `borrow()` becoming
`borrow_uncached()`. The v1.12.2 run above shows the same value through the
TypeScript reader with the shipped `1.0.34`. On Windows the Worktrees list,
the current-worktree match and anything comparing that path with the CLI's
therefore see a differently spelled main worktree whenever the engine serves
the list.

Recommended slice: after canonicalizing, strip the verbatim prefix (`\\?\`
to a drive path, `\\?\UNC\` to `\\`) and print forward slashes, as Git does,
in one helper with unit tests for drive, UNC and already-plain paths; the 7
Rust tests and the 4 TypeScript tests above are its acceptance. It takes a new
engine version, as every engine change does (One version, one binary).

## Update (`2026-12-22`)

The maintainer asked for the failing tests to be fixed, then stopped the work
after the first round so that the time went to the quality gate. That round is
committed:

- **Limits.** `vitest.config.ts` allows 60 s for a test and for a hook, on
  Windows only, so `pnpm run test` needs no flags there any more. In a full run
  with coverage, 47 tests took longer than 5 s; the slowest took 11.4 s.
- **28 of the 61 tests pass.** `gitPath()` in `tests/backend/helpers.ts` spells
  an expected path as Git does. `removeDir()` tries again while a Git process
  that is just ending still holds the folder. The file name with a tab is made
  from Git objects, and the folder named `*` is left out on Windows.
- **33 still fail:** `worktreeHandlers` 6, `commandManager` 9, the four tab
  panels 12, `repoFileWatcher` 1, `remoteTags` 1, and the 4 that the engine bug
  above causes (`engine/worktrees` 3, `messageHandlerTrustGate` 1).
- **One test can fail on any system.** `blameParity`, "declines cleanly to CLI
  for every unsupported flag, setting, and repository shape", blames
  uncommitted text twice, and Git stamps such lines with the current second. It
  failed in 2 of 3 full runs that evening, when the two reads fell on either
  side of a full second. The engine takes no part in it.
- **Rust.** On gitoxide `3a268c2`, `cargo test --workspace --no-fail-fast`
  passes 360 tests and fails the same 8 as before. On `1535906`
  (`2026-12-23`, one test more) it passes 361 and fails the same 8.
- **`pnpm run test:ext`** (`2026-12-23`, VS Code 1.151.1): 48 pass, 6 fail.
  Three need a `/tmp` folder. Two are cleanup hooks that can't delete a folder
  still in use, which also skips the rest of their suites. The last one would
  fail on any system: `repoManager.test.ts` replaces the settings with an object
  that lacks `backend()`, which the code has called since `82408a6d`
  (`2026-10-17`). No workflow runs these tests, so it went unnoticed.
- **Packaging.** `vsce package` calls `npm`, which this laptop doesn't have. An
  `npm.cmd` that contains `@pnpm %*`, put first on the `PATH` for that one call,
  is enough.

## Update (`2026-12-24`)

With engine `2.0.2` and the worktree status work on `main` `312d4e37`:

- **Vitest:** 3,898 pass, 29 fail, 72 are skipped. The 29 are the ones listed
  above, without the 4 that the engine bug caused.
- **Rust:** `cargo test --workspace --no-fail-fast` passed 391 tests before the
  rebase onto that `main`, and failed only `weight_tables_match_v8`.

## Update (`2026-12-27`)

Extension `1.14.1` and engine `2.0.4`, with updated dependencies:

- **Vitest:** 4,450 pass, 27 fail, 72 are skipped. 26 of the 27 are known: `commandManager` 9,
  `worktreeHandlers` 6, the Blame, Diff and Statistics panels 9, `repoFileWatcher` 1, `remoteTags` 1.
- **The other one depends on timing.** Three tests in `gitPathRescan.test.ts` ("activate startup with
  real git client and discovery") find the startup screen instead of the graph when the computer is
  busy. The file passed 3 of 3 runs alone. With eight copies at once it failed in 15 of 16 runs, and on
  the released v1.14.0 in 7 of 8, so it isn't new. Not looked into: whether only the test opens the
  graph too early, or a user can hit it as well.
- **Rust:** only `weight_tables_match_v8` fails.

## Follow-ups

- Make `weight_tables_match_v8` independent of the platform's `pow` (above).
- Run the Rust arm with `cargo test --no-fail-fast` (or add the flag to
  `engine:test`), so one failing target cannot hide the crates after it.
- Find out why `gitPathRescan` sees the startup screen on a busy computer (above).
- Make the remaining tests portable: `os.tmpdir()` instead of `/tmp`,
  separator-agnostic path assertions, platform guards for file names
  Windows forbids.
- Take the clock out of `blameParity` (above).
- ~~Give the settings in `tests/extension/repoManager.test.ts` a `backend()`, and
  run `test:ext` in CI (above).~~ Done `2026-12-31`: `repoManager.test.ts` now
  stubs `backend`, `repositoryOrder`, and `worktreesOutsideWorkspace`, and
  `.github/workflows/ci.yml` runs `xvfb-run -a pnpm run test:ext` with a cached
  `.vscode-test` binary.
- Cut the `git` starts per test. The limits for Windows are set since
  `2026-12-22` (above).
- Add a Windows leg running `pnpm run test` and `engine:test` to CI, so
  these do not wait for a release gate on a Windows machine.
