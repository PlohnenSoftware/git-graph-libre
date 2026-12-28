---
summary: >-
  RM2, small, a wrong answer today: after a merge that joins two renamed files
  into one, the engine's blame gives some lines to the wrong commit. Known
  since `2026-12-23`, with a way to reproduce it.
---

# RM2 — Blame when lines reach a commit through two file names

Status: integrated `0ebcbbc1` (`2026-12-27`, pull request #163)

Needs: —

Branch: `fix/engine-blame-two-names`

Pull request title: `fix(engine): blame lines that reach one commit through two file
names`

Read first: Engine gaps (`030-implementation-roadmap/010-phase-16-rust-engine-backend/30
0-engine-gaps-recent-features-and-architecture.md`), "Open since the start" under Blame
view

## Touch

- `engine/native/blame/src/file/function.rs`: `blame_suspect`, the queue and what it holds
- a parity test in `engine/native/core/tests/`; `CHANGELOG.md`

## The bug

`blame_suspect` takes the path of the commit's first hunk for all of its hunks. When some lines
come from `a.txt` and others from `b.txt` in the same commit, it applies the changes of one file to
the lines of the other.

To reproduce: commit `a.txt` and `b.txt` with 20 lines each. Change line 5 of the first and line 12
of the second in one commit. Rename each to `f.txt` on a branch of its own. Merge both, with `f.txt`
holding all 40 lines. `git blame` and the engine disagree on lines 5 and 12.

## The fix

Handle the hunks of one path at a time and put the commit back into the queue for the others.
gitoxide fixed the same mistake in `gix-blame` with `5913828f2`. It is MIT or Apache-2.0, and
`ggl-blame` is a fork of that crate, so its code may be used, with a note where it comes from.

## Tests

- The history above, engine against `git blame --porcelain`, with and without a commit-graph file.
  It must fail before the fix
- Three names instead of two, and two names where only one was changed
- The existing blame parity tests stay as they are and pass

Measure the eight files of F4-09's report before and after, if the repositories are there; if they
aren't, measure two large files of this repository. Blame must not get slower by more than 3 %.

## The engine's version

Leave `2.0.3` as it is. It isn't released yet, so it may still change.

## Report

- **Agent / date:** Muse Wonder Full 1.0 (muse), 2026-12-26 20:24
- **Branch and commits:** `fix/rm2-engine-blame-two-names` (the worktree branch the
  manager prepared; this file's planned branch name above differs) —
  `8baa00c0 G test(engine): blame after merging renamed files against git (RM2)`;
  `e719a8e2 G fix(engine): blame lines that reach one commit through two file names (RM2)`;
  `e1aa25d2 G perf(engine): keep the two-name blame check off the common path (RM2)`;
  `34631716 G docs(changelog): note the blame fix for merged renamed files (RM2)`;
  plus the commit that adds this report. Every commit names
  `PR PlohnenSoftware/git-graph-libre#163` and shows `G` in
  `git log --format='%h %G? %s'`. The starting claim commit `25ac7ef1` already
  named this agent and model, so no new claim was needed.
- **Pull request:** #163, draft (opened by the manager)
- **Changelog and docs:** a Fixed entry under `[Unreleased]` in `CHANGELOG.md`
  ("Blame after a merge that joins renamed files into one"). `README.md` needs
  no change: it adds no setting, and its blame description is what the fix makes
  true for this history. No other knowledge base section besides this report.
- **Files changed:** against the starting tip `25ac7ef1` — `CHANGELOG.md` +7,
  `engine/native/blame/src/file/function.rs` +34/−2,
  `engine/native/core/tests/blame_two_names.rs` +222 (new), and this slice file
  (status and report). The engine version stays `2.0.3`; `engine/Cargo.toml` and
  the lock file are untouched.
- **Tests added or changed:** new `engine/native/core/tests/blame_two_names.rs`
  with 3 parity tests (none before): two names with and without a commit-graph
  file (`commit-graph write --reachable --changed-paths`), three names, and two
  names where only one file was changed in the shared edit commit. Each builds
  the history with the `git` CLI and compares every line's commit with
  `git blame --porcelain`, plus spot checks on the root and edit commits. All 3
  failed before the fix (with two names the engine credited `b.txt`'s edited
  line position in both halves and `a.txt`'s edit to the root; with only one
  file changed it credited no line to the edit commit at all) and pass after it.
- **Gates:** Sonar: integrator. Run in this worktree (Windows, `-j 2`):
  `cargo test -p ggl-core --test blame_two_names` — 3 passed (failed before the
  fix, see above); `cargo test -p ggl-blame --features sha1` — 15 passed;
  `cargo test -p ggl-core -p ggl-blame -- --test-threads=2` — 362 passed, 1
  failed (`worktree_status::a_change_that_a_clean_filter_hides_is_left_to_git`,
  pre-existing and unrelated, below); `cargo check --workspace --all-targets`
  and `cargo clippy --workspace --all-targets -- -D warnings` — pass;
  `cargo fmt --all --check` — clean on the committed tree; release addon built
  with `node engine/scripts/build-addon.mjs --release` and
  `node engine/scripts/smoke-addon.mjs` — OK, `engineVersion() 2.0.3`;
  `tsc -p ./src`, `./src/webview`, `./tests` (`--noEmit`) — pass; backend blame
  suites (`blameParity`, `queries/blame`, `blameHotspot`,
  `--testTimeout 60000 --maxWorkers 2`) — 68 passed; webview blame suites — 59
  passed, 3 failed (Windows path separators in `blameTabPanel.test.ts`,
  pre-existing, below); `node scripts/check-l10n.js` — 100% in every bundle;
  `node docs/kb/housekeeping.mjs --check` — run with this report. No TypeScript
  or JSON file changed, so strict Biome has no touched file to check. The full
  integration gate, coverage, and SonarQube belong to the integrator.
- **Performance:** the F4-09 repositories (git.git) are not part of this
  worktree, so per this slice's fallback two large files of this repository
  were measured instead: `src/webview/main.ts` (11,963 lines) and
  `tests/webview/rendering.test.ts` (5,602 lines). Release addons built from
  the code before and after the fix (otherwise identical), interleaved rounds
  in one child process per build per round, 10 rounds × 10 timed runs after 3
  warmups (100 samples per build and file), medians. Two runs of the final
  build: `main.ts` 293.32 → 294.57 ms (1.0043×) and 266.64 → 266.25 ms
  (0.9985×); `rendering.test.ts` 94.87 → 97.60 ms (1.0288×) and
  87.02 → 86.85 ms (0.9980×); the blame output of both builds is byte-identical
  on both files. Blame therefore did not get slower by more than 3 %; the
  spread between runs is of the same size as the difference. An earlier
  measurement against the first version of the fix read up to 1.035× on one
  file, which is why `e1aa25d2` keeps the per-hunk name check to an option test
  on the common path. Addon size 6,420,992 → 6,423,040 bytes.
- **Acceptance:** the two-name history against `git blame --porcelain`, with and
  without a commit-graph file, failing before the fix — met (first new test);
  three names, and two names where only one was changed — met (second and
  third new tests); the existing blame parity tests stay as they are and pass —
  met (`blame_attributes` 3, `commit_graph` 30 including its two blame tests,
  `ggl-blame` unit tests 15, the backend TypeScript blame suites 68, and the
  rest of the `ggl-core` suite apart from the one pre-existing failure below);
  not slower by more than 3 % — met (measurements above); engine version left
  at `2.0.3` — met.
- **Deviations from the slice:** two, both from the inherited starting tip.
  First, the committed tree of that tip does not compile: the inherited gix
  `ff7613f` merge gave `prepare_icase_backing` a `Mode` argument that
  `engine/native/core/src/status/summary.rs` does not pass yet. To run the core
  tests and build the addon at all, a one-line `Mode` adaptation was used
  locally and uncommitted during verification only (both `Lazy` and `Eager`
  behave the same in the one failing test below), then removed again, so it is
  in no commit here; `git status` was empty before the documentation commits.
  The integrator's gix adaptation for the release will cover that call site.
  Second, `worktree_status::a_change_that_a_clean_filter_hides_is_left_to_git`
  fails on this tip with the engine answering a Git-kind error ("Could not
  compare worktree file") where the test expects it to count or decline. It
  fails identically with either `Mode`, in a test file and engine area this
  slice does not touch (nothing in `git diff 25ac7ef1..HEAD` outside the two
  blame files), so it is recorded here for the integrator instead of being
  fixed inside RM2. The 3 webview failures are the known Windows separator
  expectations (`/extension/...` against `\extension\...`) in files this slice
  does not touch ("Windows test-suite findings").
- **Open questions / follow-ups:** for the integrator — adapt the
  `prepare_icase_backing` call to gix `ff7613f` when landing the gix update,
  look at the clean-filter worktree status failure above, run coverage and
  SonarQube, and raise the engine version with the release (`2.0.3` has since
  shipped, so the next number is integration work).
