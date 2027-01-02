---
summary: >-
  Now (`2026-12-31`): release 1.15.2 is prepared and tagged locally on `main`
  as `v1.15.2` (unpushed, per maintainer request), shipping Deep Search and
  hidden commits (#177, engine `2.0.5` on gitoxide `fed0e3ff` and `wasm-bindgen`
  `0.2.131`), the documentation website (#174), the toolbar scroll-padding fix
  (#186), and the redesigned PR-tip CI/CD gate + SonarQube branch-plugin
  integration (#187) with active `Require CI on main` ruleset `30940871`.
  Earlier (`2026-12-30`): 1.15.1 published (`v1.15.1`). Open issues: `#120`
  (Option D pending) and `#42` (on hold). Earlier records follow, newest first.
always_read: true
---

# Near-Term Work Order

**Planned next (`2027-01-02`): uncapped rebase conflict prediction (RP1 + RP2).**
Plan recorded in "Rebase conflict prediction: uncapped CLI streaming and Rust
engine" (`270-rebase-conflict-prediction-uncapped.md`, Ongoing work): RP1 lifts
the 20-commit cap by streaming `git merge-tree --stdin` in one process with a
scratch object directory and cancellation (measured 359.6 ms for 200 commits on
Windows); RP2 layers an in-process Rust engine path over `gix-merge`
(`with_object_memory()`) with decline guards and real-history parity, keeping
RP1 as the CLI fallback. Three small maintainer decisions are listed at the end
of the plan.

**Release 1.15.2 (`2026-12-31`), prepared and tagged locally on `main` as
`v1.15.2` (not pushed).** Extension `1.15.2`, engine `2.0.5` (built on
`gitoxide` `fed0e3ff` and `wasm-bindgen` `0.2.131`; `stats.rs` adapted for
`TrustedPath<'_>`). Ships Deep Search tab and hidden commits in the engine
(#177, #175), the documentation website (#174, with Node 26 Dockerfile `pnpm`
install fix), the toolbar 8 px padding fix when `#statusStrip` scrolls out of
view (#186), and the redesigned PR-tip CI/CD workflow with full caching,
extension-host tests, website checks, release pre-gate, and SonarQube
(`communityBranchPlugin@26.12.0`) (#187), enforced on `main` by GitHub ruleset
`30940871` (`Require CI on main`). Verified via PR #187 CI run `52869957585`
(all 9 jobs green, ~4,800 Vitest tests + 59 extension-host tests + full Linux
Rust workspace + Docs website container smoke test + SonarQube PR gate) and
`main`-branch SonarQube `ZAM` `OK` under both `1.15.1` and `1.15.2`. Push
`main` and `v1.15.2` when ready to publish.

**Documentation website (`2026-12-30`), merged as pull request #178 (closes #174).** Record: "Website" (Reference).

**Hidden commits in the engine (`2026-12-29`), merged as pull request #177
(`2026-12-30`), unreleased.** The branch names below are from before the merge. Engine `2.0.5`
serves graphs with reflog and unreachable commits, and **Include unreachable
commits** also draws commits that only another ref holds. Backend and tests:
`proto/engine-hidden-commits`; page: `proto/hidden-page`. Record, with the gate:
"Lost and unreachable commits: what each view finds" (Ongoing work). On top of it
(`2026-12-30`), also not merged: `proto/hidden-backend`, with other refs as an option
of their own and the engine's Deep Search, and `proto/hidden-ui`, with the settings.
All of these, `proto/deep-search` and the fix of #175 are merged into
`proto/engine-hidden-commits` for one pull request (`2026-12-30`); its gate is `OK`.
Record: "Deep Search tab" (Ongoing work).

**Release 1.15.1 (`2026-12-30`), published, tagged `v1.15.1`.** Extension
`1.15.1`, engine `2.0.4` (unchanged). It holds the ref badge overflow setting
of #120 (pull request #172, its first part), the two dropdown arrow fixes and
the dialog fixes of pull request #173. SonarQube was `OK` on `e89750a8`, the
last code change (coverage 97.2 %, no new issues). 28 TypeScript tests failed
on Windows in that run; they were not compared by name with `origin/main`.
The redundant remote `HEAD` setting of #120 is still to do.

**Release 1.15.0 (`2026-12-28`), published.** Tagged `v1.15.0` at `8931501e`;
extension `1.15.0`, engine `2.0.4`. The two macOS verification legs had no
runner yet when the release went out, which the gate allows. The generated notes
miss #167, #169 and #170; the maintainer chose to leave them. The section below
records the work before the release.

**Since 1.14.0 (`2026-12-28`, `main`, unreleased).** Extension `1.14.1`, engine `2.0.4`.
70 commits on `main` after `v1.14.0`. Checked on `2026-12-28` against the merged
pull requests and the commits on `main`.

- **Merged:** RM1 (SHA-256 repositories in the engine, #162), RM2 (blame through
  two names, #163), RM3 (a reflog with gone commits, #166), RM6 (repository order,
  #161), RM7 (branches shown on load, #164), RM8 (mailmap setting, #167), OI5 (the
  Rebase dialog says whether conflicts are likely, #168), and the blame ignore toggle
  on Git 2.98 (#169). RM5 was merged on `2026-12-26` (#153).
- **RM4** (worktrees with relative paths) is merged as `ac9872fe`.
- **Next:** the release. OI3 is measured: plan the fingerprint next, not the
  short form (see its page).
- **Release notes:** `main` was rewritten after #167 and #169 merged, so their merge
  commits are no longer on `main`. The next release's generated notes will probably
  miss these two lines, and whoever publishes must add them by hand:
  "feat(graph): add a setting that uses the repository's mailmap" (#167) and
  "fix(blame): honor ignore-revisions toggle on Git 2.98" (#169).
- **Gate (`2026-12-28`, `ac9872fe`, Linux):** build, types, strict Biome,
  translations, knowledge base and the engine checks passed. All 4,528 TypeScript
  tests passed with a 60 s limit; a few time out at 5 s on the slow laptop.
  Coverage: 91.74% statements, 94.11% lines. SonarQube failed with 10 complexity
  findings, fixed in `863d611a`, `a2ff2d15` and `384ad093`, after which the gate
  passed (Rust tests 492 passed; TypeScript unchanged).
- **Agent tools:** they continue on the `agents` branch.

**Known bugs without a slice (`2026-12-29`):**

- The Staged folder tree still shows list bullets. The reset in
  `media/commit-details.css` names only `#commitDetailsFilesBody`, the Unstaged pane.
- With `repository.useMailmap` off, filtering by an author whom a mailmap renames
  finds nothing on the Git CLI (reported in RM8).
- In bare repositories with Git 2.98, the engine and Git can blame differently
  ("Linux test-suite findings", Ongoing work).

**After 1.14.0 (`2026-12-27`, `main`, unreleased).** Extension `1.14.1`, engine `2.0.4`:

- **Blame.** Renames, binary files, and files that were a symlink or a submodule now
  match `git blame`; see "Blame offered to gitoxide, and declined".
- **Cargo.** gitoxide moved from `3dbdcc6e` to `03a94632`, plus `proc-macro2`,
  `sirocco` and `syn`. No code had to change.
- **Node.** Indirect packages, and the pinned pnpm from 12.3.4 to 12.31.0 for
  GHSA-jg5c-8mvg-5wph (critical, pnpm 12 before 12.10.0). `@types/vscode` stays at 1.101,
  the oldest VS Code we support.
- **Left open.** `pnpm audit` still lists 13 advisories (2 high, 11 moderate), all in
  development tools: `domutils` and `css-what` through `@vscode/l10n-dev`, `glob` and
  `minimatch` through `@vscode/test-cli`, `@vscode/l10n-dev` and `ovsx`. The fixes are new
  major versions that those tools don't accept yet. Nothing of it is in the packaged
  extension.

**Release 1.14.0 (`2026-12-26`), tagged `v1.14.0`.** Everything merged since
`v1.13.1`, the first release that needs VS Code 1.101. Before the tag:

- **Cargo dependencies.** gitoxide moved from `3f41593f` to `3dbdcc6e`. Its
  `tree_with_rewrites()` now takes a function that gives the blob cache, which
  changed one call in `ggl-blame`. Engine `2.0.3` was never released, so it kept
  its number.
- **Telemetry.** Every feature added since 1.12 was checked. Three signals were
  missing and are in 1.14.0; see "Telemetry" (Reference).
- **Gates on this Windows computer.** Clippy, format, engine tests, type checks,
  strict Biome, translations, all TypeScript tests with coverage, and SonarQube.
  26 tests fail here, the same as before; see "Windows test-suite findings".

**Updated `2026-12-26` (`main` at `6e942f3f`, before release 1.14.0).** Six pull requests
landed one by one, by the procedure in "Multi-agent releases" (Rules): RM5 (two
safety guards, #153), OI2 (sync a branch in one click, #152), OI6 (Push All Tags is
an opt-in shortcut, #155), PF10 (formatted commit messages, #150), OI4 (other
encodings in the Diff and Blame tabs, #154) and F3-08 (VS Code's Timeline, #151).
PF8 and WT3 landed before them. That completes "Slices from the parent fork's
issues" and "Uncommitted changes of every worktree".

Next are RM1 to RM4 and RM6 to RM8 from "Slices from the roadmap (`2026-12-26`)".
None of them is started. OI5 waits for the maintainer's answer to its look, and OI3
comes last and needs a server.

**Before that, `2026-12-25` (`main` at `d4a488d5`, unreleased past `v1.13.0`).**
Merged onto `main`: PF1–PF7, PF9, FG1 (parts 1 and 2, engine `2.0.3`), FG2,
FG4, FG5, WT1, WT2, OI1, MM6 (multi-merge sort date), CFG (included Git config
identity), pruning merged branches of leftover worktrees, and the detailed
`#120` memorandum (Future work). `src/webview/contributors.ts` now also lists
`Gemini 4 Hydrogen`, `Gemini 4 Carbon`, and `Gemini Helium` under Antigravity.
Unbuilt on that day: PF8 and WT3 (claimed only, no code merged), PF10 (last), OI2,
OI3 (lowest priority), and open GitHub issues `#120` (`sznorbert07`) and `#42`
(on hold).

**The parent fork's issues (`2026-12-24`).** All 28 issues of
`asispts/neo-git-graph` were checked against ours. Most are solved here or don't
affect us. The memorandum, "Parent fork issues (`2026-12-24`)" (Future work),
recommends eight pieces of work, one of them our #120.

**Decided the same day.** The maintainer accepted all of it, and three smaller
ideas. The work is written down as ten slices, PF1 to PF10, in "Slices from the
parent fork's issues (`2026-12-24`)" below in this group. None is started, and the
agent isn't chosen yet. **PF1 comes first**, because it is a bug: some valid
`git.path` values, or a last-used repository that is gone, stop the extension from
starting.

**Also ready (`2026-12-24`)**, in "Ideas from F-GitGraph": FG4, a small fix for
lost commits that a translated Git hides; FG2, file icons from the user's icon
theme; and FG1, a faster topological order and a check that keeps a damaged
commit-graph file out of the graph, blame and Prune Merged Branches. FG1 has initial
code on `perf/engine-commit-graph` (`2026-12-25`). New on `2026-12-25`: FG5, a faster
Find that no longer starts Git with each key.

**The open ideas are decided (`2026-12-25`)**, in "Slices from the open ideas": OI1, a small
fix for a wrong graph in repositories with Git's old `grafts` file; OI2, syncing a branch
in one click, as an opt-in shortcut. Faster author-date order is part 2 of FG1. Drawing
only the visible rows is dropped. **OI3 comes after everything else:** it only measures
whether the data sent to the page matters over Remote-SSH.

**WT1 is a bug that can lose work (`2026-12-25`)**, found while planning. Showing an old
version of a file from another repository through the Git CLI moves our shared Git client
into that repository. The next stage, reset or clean in the graph then runs there. One
line fixes it. It is in "Uncommitted changes of every worktree", which also plans a row in
the graph for each worktree with changes (WT2, WT3).

**Release 1.13.0 (`2026-12-24`), tagged `v1.13.0`, pushed and published.** It
ships the pruning of merged branches
(#124), multi-merges in the Reflog tab (#123), worktree changes counted by the
engine (#122), links to parent commits (#119) and the fixes #112, #113, #115 and
#121. With them:

- **SonarQube (#125).** The 43 open issues above Info are fixed, and so are five
  that the first scan of the result found. The five Info ones (S1135) stay: they
  take "todo" in comments about Git's rebase todo list for an open task.
- **Dependencies.** gitoxide `1535906` → `3f41593f` (6 commits), napi 3.18, Biome
  2.6.12, `@napi-rs/cli` 3.13.0 and `@vscode/test-electron` 4.0.0, which needs
  Node 24.5. Engine `2.0.2` and extension 1.13.0 were never released, so both
  keep their numbers. The engine builds before and after return identical output
  on all 44 operations of `bench:engines`, at about the same speed.
- **Credits.** Checked: every author and agent since 1.12.5 was already listed.
- **Tests on Windows.** 26 TypeScript tests fail, the same 26 as on `main` before
  these changes ("Windows test-suite findings").

**Audit (`2026-12-24`, on `main` `78474f81`, v1.12.5):**

- **Open pull requests** ("Open pull requests review (`2026-12-24`)", Ongoing
  work): three PRs by first-time contributor `sznorbert07`, all passing AGPL
  licensing, SSH signature, clean-room, and non-malicious code checks.
  `#112` (closes `#111`, hidden-column `colspan`) and `#115` (closes `#114`,
  fractional-zoom sticky gap) are recommended to merge after the maintainer's
  full gate + SonarQube `ZAM` (trivial conflict in `CHANGELOG.md` and
  `030-webview-ui-styling-guide.md`, keep both). **`#113` (`repositoryProbe`
  broken-gitfile test) must NOT be merged as-is**: it breaks on Git 2.56.1
  because Git changed the broken-gitfile error wording between 2.53 and 2.56;
  request changes to fix `src/backend/utils/repositoryProbe.ts` alongside a
  cross-version assertion.
- **Open issues** ("Open GitHub issues", Future work): `#110` (clickable
  parent hashes in commit details) has a clean design proposal from
  `sznorbert07` awaiting maintainer go-ahead — recommended to accept with
  edge-case review notes; `#111` and `#114` are addressed by PRs `#112` and
  `#115`; `#42` remains parked on hold.
- **Upstream `gg-rs` engine** ("Upstream engine review (`2026-12-24`)", Phase
  16): zero new upstream commits on `main` (`22fdc23`) or `dev` (`20598b2`)
  since `2026-12-16`; `LICENSE` unchanged and `0/16` Mission markers clean.
  Highest-value remaining upstream takeaways are submitting our drafted
  `GitoxideLabs/gitoxide` Windows read-only `mmap` PR (still unfixed in
  gitoxide `3f41593f`), adopting `[workspace.lints]` (`unsafe_code = "forbid"`)
  + `cargo-deny` (`9d25642`), and optionally benchmarking `lto = "fat"` and
  `status.rs` `thread_limit = Some(2)`.

**On `main` after 1.12.4 (`2026-12-23`):** a setting that an update added can't
be saved until the window is reloaded; the graph now says so and offers **Reload
Window** ("Settings reach the webview twice", Current Architecture). Updated
development dependencies raise the version to 1.12.5, tagged `v1.12.5` locally;
merging #109 and pushing the tag are the maintainer's. The engine is unchanged and stays `2.0.1` (One version, one binary).

**Release 1.12.4 (`2026-12-23`), tagged `v1.12.4`, pushed and published.** It ships the four UI slices of `2026-12-22`, one
agent each and handed off by pull request, all in the merge `21728d25`: UI1
paints the worktree segment in the branch's color (#97), UI2 stops the flicker
on scroll (#82), UI3 adds a setting that hides the status strip (#82), and UI4
points the staging arrows left and right. With them come gix `1535906` in engine
`2.0.1` (One version, one binary) and 28 repaired tests on Windows. The
maintainer pushed the merge on `2026-12-22`, which closed #82 and #97. Register:
"UI slices from issues #82 and #97, and the staging arrows" (History). Gate: the
`2026-12-22` entry in Current Architecture.

**gix moved again before publishing (`2026-12-23`).** On top of the first release
commit, `646823bc`, the maintainer merged Dependabot's #99 and #102
(`751dbc5a`, 199 gitoxide commits, only `engine/Cargo.lock` changes) and asked
for a review, for fixes and for the tag to move. The numbers stay, because
1.12.4 was never released (One version, one binary). The engine's source needed
no change, and every operation returns what the published `2.0.0` returns
("Benchmarking two engine builds"), with one exception. In repositories with
`status.showUntrackedFiles=no` the engine now counts untracked files, as the CLI
path always did; `git_parity.rs` pins it. The engine check on GitHub had failed
on `646823bc`. That was a race between two tests and not gix, and it is fixed
("Two environment facts recorded while doing this", History).

Still open after it, each waiting for the maintainer:

- the engine's `\\?\C:\…` path for the main worktree on Windows (since W03;
  "Windows test-suite findings"), a small fix that takes a new engine version;
- blame with the engine names the wrong commit for a few lines after a merge that
  joins two renamed files ("Engine gaps", Blame view);
- the list bullets in the Staged folder tree, and "Rebase and merge", which our
  rules ask for and GitHub has turned off (both in the register, "Found while
  preparing, in no slice");
- Dependabot opens several pull requests for one gitoxide update ("Dependabot
  and the branch ruleset", Reference).

**Release 1.12.3 (`2026-12-16`), tagged `v1.12.3`, pushed and published.**
It ships issues #81 (in-place refresh after graph actions), #83 (Remove
Worktree from the graph's right-click menus), #84 (opt-in push targets in Add
Tag, PR #86) and #85 (opt-in auto-incremented tag names), opt-in push targets
in Create Branch, grouped Extension settings with the Workflow Shortcuts
section, and Rust engine `2.0.0`: the `2026-12-16` upstream takes (compact
Tokio runtime, uncached metadata reads, normalized and LRU-bounded handles)
plus parallel line counts, renumbered from `1.0.34` so it reads apart from
upstream's `1.0.x` ("Renames and relicensing since these notes were
written"). The maintainer chose the patch number, following 1.12.1 and
1.12.2. Gate and measurements: "Windows test-suite findings (`2026-12-16`)"
(Ongoing work), the version-advance entry in Current Architecture, and the
`2026-12-16` runs in "Benchmarking the two backends" and "Benchmarking two
engine builds".

**Release 1.12.1 (`2026-12-05`), tagged `v1.12.1` on `main` (push pending
the maintainer).** It carries multi-merge (merge several branches or selected
commits as a chain of two-parent merges or as one octopus merge, built off
history and fast-forwarded at the end; record "Multi-merge" under History,
decisions MM1–MM5), the opt-in Pull button (#40) and Remotes dropdown, and the
Dependabot bumps the maintainer merged with it in one octopus merge
(`17b46455`): gitoxide `3bf152f`, `@types/node`, `tsc-alias`,
`actions/setup-node` `7.2.0`. The maintainer made that merge with
multi-merge's own octopus mode: the parents run oldest first, `main` is not
among them because every source contained it, and `main`'s reflog reads
`multi-merge: fast-forward main`.

**Next engine roadmap additions (`2026-11-28`):** Enable SHA-256 repository
support in the Rust engine (`gix` `"sha256"` feature, `search.rs` `4..=64`
hash check, `repository.rs` `open_error` classification, size/RSS check, and
SHA-256 parity tests, also unblocking engine-only Statistics); see
[300-engine-gaps-recent-features-and-architecture.md](030-implementation-roadmap/010-phase-16-rust-engine-backend/300-engine-gaps-recent-features-and-architecture.md)
for the full SHA-256 slice scope, upstream `vscode-git-graph-rs` candidates
([230-upstream-engine-review-first-pass.md](030-implementation-roadmap/010-phase-16-rust-engine-backend/230-upstream-engine-review-first-pass.md)),
`pack-cache-lru-dynamic` evaluation, and the empirical `gix-blame` upstream PR
assessment (Myers tail-trim parity fix + interner/blame optimizations ahead of
revisiting `F4-09`).

**Done (`2026-11-28`) on `main`, after release 1.11.0:**

- `F4-09`: plain revision blame through the engine, using `ggl-blame`, an
  in-tree fork of `gix-blame` with the audited fixes. It finds the same
  commit as `git blame` on every line of eight measured files, at 0.85–1.67×
  its speed. Record: the slice's Report under "Blame view" (History).
- The Rebase dialog's interactive checkbox opens the visual editor, and the
  separate "Interactive Rebase…" menu items are gone. This supersedes IQ3
  ("Interactive rebase", integration log).
- The incremental `SPDX-License-Identifier` rule (Licensing).

**Done (`2026-11-29`) on `main`:**

- `ggl-blame` performance follow-up. Opt-level 3 for the hot crates,
  multi-entry token and blob caches, the object cache off for blame, and an
  indexed overlap pass. It now beats `git blame` 1.27–1.81× on all eight
  files (F4-09's Report).
- The pack cache is bounded at 16 MiB per handle and honors
  `core.deltaBaseCacheLimit` ("Engine gaps", 3.7).
- No SonarQube cognitive-complexity finding is left in the engine.
- The crates are renamed to `ggl-*` and the addon to `git-graph-libre.node`
  ("Renames and relicensing since these notes were written").
- The Components popup's two log links each sit on their own line (Phase 10).
- The Statistics tab carries the Git Graph Libre logo like every other tab, and
  a test now lists every tab; the standing rule is "Every Git Graph Libre tab
  carries the logo" (Reference).
- One "Create Autosquash Commit…" entry replaces the commit menu's three
  Create Fixup, Squash and Reword entries, and its commit subjects name the
  commit by its hash by default (Interactive rebase register, `2026-11-29`).
- Blame hotspot color schemes and `git-graph-libre.blame.heatScheme`
  (`6512dd03`): 22 OKLCH color schemes plus the F4-04 default dark/light ramp
  consolidated into `media/blame-tab/blame-schemes.css` (removed from
  `media/tokens.css`), header color-scheme selector, and a
  `git-graph-libre.blame.heatScheme` setting carrying the default live while
  supporting temporary per-tab overrides ("Blame view", History, `2026-11-29`).
- **Release 1.12.0 prepared and tagged (`v1.12.0`, `2026-11-29`)** on `main`,
  unpushed: ships visual interactive rebase (F2-01..F2-08, F2-10, editor-only
  entry, single Create Autosquash Commit… dialog), engine-only Statistics tab
  (F3-01..F3-05, GGL tab icon), Show File History (F3-07), Rust engine `1.0.33`
  with `ggl-blame` (F4-09) and bounded 16 MiB pack cache, Blame hotspot color
  schemes, deep commit reveal (`e80550c9`), and stacked Components popup log
  links (`abeaed7a`). Still open on the Git Graph+ line: F3-08 (Timeline,
  merged `2026-12-26`),
  `tab.statistics` telemetry (added `2026-12-26`), graph-layout loop guard for unordered commits,
  and F2-09 (deferred, IQ8; dropped `2026-12-26`).

The maintainer declined the upstream gitoxide pull requests: they need
upstream discussions. One was opened after all on `2026-12-27`, and gitoxide's
maintainer answered "No" ("Blame offered to gitoxide, and declined", Ongoing
work). Still open:

- ~~The gitoxide MIT notice for `ggl-blame` is only in `engine/NOTICE.md`,
  which the VSIX does not ship.~~ Done `2026-11-29`: `LICENSE.mit`
  (shipped) has a gitoxide section covering `ggl-blame` and the linked
  `gix` crates.
- gix-pack does not cache delta bases (about 50 ms on `diff.c`), which only
  gitoxide can fix.

**Now (`2026-11-23`): `main` carries the Git Graph+ line.** The maintainer
tagged and pushed `v1.11.0` (`bb6e4037`), reset local `main` to `gg-plus/next`
(interactive rebase F2-01 to F2-08 and F2-10, statistics F3-01 to F3-05, File
History F3-07) and merged `v1.11.0` into it; the integrator resolved the
seventeen conflicts keeping both sides (`486600af`, not pushed) and
fast-forwarded `gg-plus/next` to it. Open on that line: F3-08 (Timeline),
the Statistics tab's open telemetry (`tab.statistics`), a guard for the graph
layout's endless loop on unordered commits (found by F3-07), and F2-09
(deferred, IQ8; dropped `2026-12-26`). The line break between the Components popup's two log
links, which ran together (Phase 10, added `2026-11-23`), is done (below).

**Done (`2026-11-23`): release 1.11.0 "Looking Back", tagged `v1.11.0`.** "Release 1.11.0 — Looking Back" (History) holds
the scope (everything on `main` since v1.10.0, the finished Reflog tab and the
finished Blame view, popup fixes optional), the maintainer's answers for a
long autonomous run, and slices T1, P1 and R90. Interactive rebase and the
history/statistics view continue on `gg-plus/next` and do not ship in 1.11.0.

**Done (`2026-11-23`): Blame view (GitHub-inspired with hotspot coloring), in
release 1.11.0.** Prepared beside the Git Graph+ phases as Feature 4
(`040-blame-view.md` under Future work). Its record is "Blame view" (History,
`240-blame-view.md`): slices `F4-01` to `F4-08` integrated; the optional engine
slice `F4-09` was deferred on `BQ8` profiling and is done since `2026-11-28`
(below).

**Fixed (`2026-11-23`): unreachable-commits scan broke graph load on a stale
commit-graph.** Slice U1 (integrated `0a94f150`) runs the scan with
`-c core.commitGraph=false` through a separated-stream runner, keeps a
failed scan from replacing the graph, and feeds many extra tips to
`git log --stdin`. The record is "Unreachable-commits scan breaks graph load
on stale commit-graph" (History).

**Done (`2026-11-12`): popup defects.** The maintainer asked for a visual
review of every popup and context menu, the worktree ones first. The context
menus are fixed, and every item V1–V11 is done (P1 and P1b, in release 1.11.0).
The record is "Popup and context-menu visual review" (History), with the cause
and the fix of each item.

**Now (`2026-11-08`).** Two threads, both waiting for the maintainer:

- The Engine upstream integration (History) brought R01–R09 to `main`
  as engine `1.0.32`, gated `OK` and unpushed; every planned slice and its
  follow-ups are integrated. Its "Follow-ups and notes for the maintainer"
  hold what is left for later slices: a faster bounded walk for exact
  author-date and topo orderings, per-byte encoding declines, and two
  pre-existing divergences.
- "Git Graph+ features: research and slice plan" (Future work) researched
  the Reflog tab, interactive rebase and a timeline. On `2026-11-09` the
  maintainer ordered the reflog slices; they are done as "Reflog tab"
  (History). Rebase and the timeline wait for later releases.

**Next (`2026-11-04`): release 1.10.0 "The Worktrees".** The maintainer made
worktrees the next release: "full worktree support", not only what the
issues ask. It is to analyze the engine's part, include the to-tackle
issues, and refresh the Cargo dependencies, including gix from GitHub. The
plan is the section Release 1.10.0 — "The Worktrees" under History (released as v1.10.0):
- 28 slices in six waves, each with its facts, steps, files and acceptance,
  plus the release slice W90;
- its agent protocol and integrator procedure;
- decisions Y1–Y24, of which only Y2 (gix from GitHub) is answered;
- the Git worktree facts verified on `2026-11-04`, and the engine analysis.

Ready without a decision: W00, W01, W02, W04, W05, W06 and W08. Answering
the decisions releases the rest.

**Issues to tackle (`2026-11-04`), all planned in that release.** The
maintainer's decision of `2026-11-04` on the seven open GitHub issues:

- **To tackle:**
  - #36: push dialog default remote and Set upstream;
  - #37: show Git worktrees;
  - #38: remove a leftover worktree that blocks a branch;
  - #41: whole-row checkbox hit area in dialogs;
  - #45: checking out a remote branch whose local branch exists, including
    `cktgh`'s confirmed bug in the suggested local name;
  - #46 (added `2026-11-05`): show which remotes hold a tag. The reporter,
    `rbalet`, already implemented it in the draft PR #47 (one commit,
    `a109e9a`, which carries `Closes PlohnenSoftware/git-graph-libre#46`).

  All six are planned in release 1.10.0:
  - #36 as W25;
  - #37 as W02–W04, W10–W12 and W30–W33;
  - #38 as W20 and W21;
  - #41 as W06;
  - #45 as W05 and W24;
  - #46 as W26, which reviews PR #47 and lands it per decisions Y23 (when
    remotes are contacted) and Y24 (how it merges).

  Each closes through the commit that completes it, per the standing rule
  Closing issues from commits (`2026-11-05`), modeled on `a109e9a`.
- **On hold, in the backlog**, as matters of taste: #40 (fetch that also
  updates the current branch) and #42 (lighter ref badge icons).

#38, #40, #41, #42 and #45 were opened by `rbalet` after the `2026-10-27`
audit below, together with #39 (auto pull on checkout), closed on
`2026-11-02` as a duplicate of #45. **How** each is implemented is settled
through the release's decisions (Y-series). Every issue's thread, the facts
checked and the assessment of each option are in Open GitHub issues under
Future work. Small, clearly correct starting points: #45's name bug (W05,
one line with tests) and #41 (W06, one CSS rule).

**Earlier next (`2026-10-27`, post-`1.9.0`):** `v1.9.0` ("The Diff") shipped on
`2026-10-20` (`31e0169`), closing issues `#26`, `#30`, `#31`, and `#32`. Two
new GitHub enhancement issues are open and were acknowledged by the maintainer
on `2026-10-27` for the upcoming release (`1.10.0`, targeted for the first
half of November):

1. **[Issue #36](https://github.com/PlohnenSoftware/git-graph-libre/issues/36)
   (Phase 9) — Push dialog defaults:** pre-select the branch's configured
   upstream remote instead of hardcoded `origin` (with a fallback / default
   remote setting when no upstream is configured), and uncheck **Set upstream**
   (`--set-upstream`) by default.
2. **[Issue #37](https://github.com/PlohnenSoftware/git-graph-libre/issues/37)
   (Phase 18) — Git worktree support:** show which branches and detached
   commits are checked out in which worktrees in the graph, with CLI and
   Rust-engine parity, sibling worktree discovery/switching, and branch-action
   awareness.
3. **Remaining roadmap & post-`1.9.0` items to weigh for `1.10.0`:** D90 step 7
   housekeeping (move the `1.9.0` section to History), Phase 9's repository
   dropdown ordering preference, Phase 6's initial branches on load, Phase 2's
   docked-bottom commit details mode, Phase 10's text/mailmap/encoding items,
   and Phase 16's remaining upstream engine candidates (topo seeding, encoding,
   remote-ref special cases).

**Earlier (`2026-10-18`, shipped `2026-10-20`):** release 1.9.0 "The Diff", under Ongoing work, with
its slices, agent protocol and decisions. It supersedes the diff-related
items below.

**Earlier next (`2026-10-16`), awaiting the maintainer:** what remains of the
upstream engine review's ranked candidates. Landed the same day, each in
its own signed commit on `feat/engine-author-date-status`: config
staleness (`a17048e`, correcting the 16.8 record), tags of trees and blobs
(`7982c4a`), the shallow-clone boundary (`358f8eb`), status counts
(`bcde994`) and the replace-ref decline (`00ce508`) — candidates 1–4 and 8.
Signatures then left the graph load, with the Hidden menu's one-off CLI
reload and engine-failure telemetry, gated the same day (see that record
under Phase 16). Still open, in ranked order: topo seeding (#5, could lift
the `topoOrdering` decline), numstat completeness (#6), encoding handling
(#7) and the remote-ref special cases (#9). Numstat (#6) is now measured
against real history, and its fixes are ranked in "Diff parity against real
history, and a gix Myers fix" (`2026-10-18`) under Phase 16, along with
two CLI stash bugs and the merge question. Each fix needs a parity case,
and taking upstream code also needs the `LICENSE.mit` and
`engine/NOTICE.md` updates. `1.8.1` (Author Date through the engine, the
status indicator) is done and gated; see its record under Phase 16.

**Current priority (`2026-09-22`): Phase 16, the Rust engine backend**, on the
`rusty` branch, which is where `1.7.0` is being assembled. The engine's source
and history are merged under `engine/`, and since 16.3 the extension reads
through it wherever it is available and allowed to; the phase
plan cuts the wiring into slices 16.1–16.9, and **16.1 (a gate for the Rust
side) came first** — nothing else can be verified until `cargo check`,
`cargo test`, `cargo clippy` and `cargo fmt` are part of the documented gate,
because `sonar.sources` and Biome's allowlist both miss `engine/` entirely.
Slice 16.1 is done (`2026-09-22`: `engine:*` scripts, `engine.yml` CI,
`sonar.exclusions`, gate-order docs) and so is 16.2 (local addon build plus
smoke test, debug binary loading with `engineVersion()` `1.0.24`); 16.3 is
done too (the seam, the `backend` setting, `remoteUrl` on the reader with a
parity table, and `view.engineBackend` telemetry); 16.4 is done as well
(`loadRepoInfo` through the reader: engine head/tags/stashes with CLI
fills, parity byte-for-byte, `loadBranches` untouched).
**16.5 (`loadCommits`) is done** (`2026-09-22`: pre-call declines plus
post-call HEAD/unborn reroutes, seam mapping with two gated CLI fills,
`topo` declined over a measured tie-break difference, byte-for-byte parity
with the served flag; the two fills were deleted on `2026-09-23` once the
engine carried tag signatures and symbolic remote HEADs itself, taking
`loadCommits` from `0.8x` to `1.5x`). **16.6 (commit details, comparison, line counts) is
done** (`2026-09-23`: eager whole-list counts fill, merges/`*`/blank/stash
reroutes, file content through the provider with binary CLI fallback,
parity over renames/copies/binary/root/unborn/dirty plus file bytes).
**16.7 (the remaining reads) is done** (`2026-09-23`: the user-config
fill from `config_list` with whole-read rollback, parity over plain,
include-carrying and missing-global cases, every other candidate
declined with its reason recorded). **16.8 (handle lifetime and post-write freshness) is done**
(`2026-09-23`: warm handles proven fresh against external writes by
probe, so no write-time bust — only leak prevention via removal and
deactivation closes, with a no-accumulation test). **16.9
(per-platform packaging) is done** (`2026-09-23`: native-build matrix
for six triples, seven VSIXs — six platform plus the universal
CLI-only fallback — release shape preserved, universal `272.52 KB`
and linux-x64 `37.63 MB` measured, remaining platform sizes pending
the first tag push, which also proves the remote CI matrix).

Maintainer-set priority (`2026-08-25`): **the Immediate TODOs bug backlog below
comes before every phase item.** BUG-1 through BUG-6 were reported against
`v1.3.0` and root-caused the same day; work them in the slice order recorded at
the end of that section. Nothing in the phase list starts until that backlog is
closed or the maintainer explicitly redirects.

**Current priority (`2026-09-09`): the graph/stash UI slices** in the section
below — checkboxes, remote sub-label restyle, stash-list move, graph stash
rows, then the stash-display choice and the create-branch checkout default —
before any other remaining phase item. All six are implemented and committed
on `AIdev`, unpushed, awaiting the release gate.

**Backlog closed `2026-08-25`** — all six entries fixed and gated; per-entry
implementation records with Sonar task ids are in the backlog section below.
Deferred to the maintainer: the BUG-4 tag-graying re-check (path 3, the
signed-vs-unsigned pill tint, is a design question if it still reads as gray),
and the untrusted-workspace observation recorded under BUG-5.

Earlier priorities (`2026-07-03`): Phases 12, 13, and 14 are complete.
Phase 15 (tag surfaces) completed `2026-07-29` and shipped as `v1.1.1`.

1. Run baseline checks on `AI-dev` at the start of the session.
2. Work the Immediate TODOs backlog: BUG-3, then BUG-1 + BUG-6, then BUG-5,
   then BUG-4, then BUG-2. All maintainer decisions are recorded in the entries
   (`2026-08-25`); nothing in the backlog is blocked on an answer.
3. Phases 12, 13, and 14 are complete; see their implementation records.
4. Then continue the remaining partial phases:
   docked-bottom commit details (Phase 2), graph stash rows (Phase 7),
   arbitrary two-commit/ref comparison and external directory diff
   (Phase 8), repository dropdown ordering (Phase 9), text
   rendering/tag signatures/mailmap/encoding (Phase 10).
