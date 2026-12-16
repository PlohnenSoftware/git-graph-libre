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
  W03), which also fails 7 Rust worktree parity tests, and `ggl-diff`'s
  `powf`-based weights differ from V8 under the MSVC runtime. Recommended
  fixes, `--no-fail-fast` for the Rust arm, and a Windows CI leg.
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
  `tests/backend/queries/reflog.test.ts` set their own 10 s `beforeAll`
  timeout, so they can still time out in a full run; both pass alone.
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
hash of `diff_weight` over 0..=130 (`424c9966…`) differs from V8's
(`894a1dba…`); `Math.pow(x, 1.5)` alone and the threshold still match.
`diff_weight` uses `f64::powf`, which calls the platform's `pow`, and the
MSVC runtime rounds some composite results differently from glibc and V8.
`engine/native/diff` is unchanged since v1.12.2, so this predates the
release too. Effect: on Windows the GGL Diff tab's sequence heuristics can,
in rare ties, weigh a split differently from VS Code. Fix: compute the
weights with the ported V8 math (`v8_math.rs`) instead of `powf`.

## The `\\?\` main-worktree path (product bug, open)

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
Rust tests and the 4 TypeScript tests above are its acceptance. It changes
engine output that TypeScript relies on, so it bumps the engine version
(`2.0.1`).

## Follow-ups

- Fix the `\\?\` path (above). Not done in 1.12.3: the release was prepared
  unattended, and the bug predates it.
- Compute `ggl-diff`'s `diff_weight` with the V8 math port (above).
- Run the Rust arm with `cargo test --no-fail-fast` (or add the flag to
  `engine:test`), so one failing target cannot hide the crates after it.
- Make the POSIX-only tests portable: `os.tmpdir()` instead of `/tmp`,
  separator-agnostic path assertions, platform guards for file names
  Windows forbids.
- Calibrate real-Git test timeouts for Windows, or cut spawns per test,
  instead of raising them globally.
- Add a Windows leg running `pnpm run test` and `engine:test` to CI, so
  these do not wait for a release gate on a Windows machine.
