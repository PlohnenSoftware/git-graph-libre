---
summary: >-
  Status table for every phase (audited `2026-07-03`, kept in sync with each
  phase's `Status:` line), then Phase 16, the active phase; open and completed
  phases have their own sections.
always_read: true
---

# Implementation Roadmap

Phase status overview (audited `2026-07-03` after Phase 14 verification;
per-phase `Status:` lines below carry the same verdicts — update both
together):

| Phase | Status |
| --- | --- |
| 0 Guardrails and baseline | Complete |
| 0.5 Backend robustness | Complete |
| 1 UI/UX foundation refresh | Complete |
| 2 Commit details UX | Partial — docked-bottom details mode remains |
| 3 Commit hash display | Complete |
| 4 Find, search, keyboard navigation | Complete |
| 5 Branch, tag, and author filters | Complete |
| 6 Repo settings and view options | Complete — the branches shown on load (RM7) integrated as `f91aec09` (`2026-12-26`, pull request #164) |
| 7 Stash management | Complete — actions, stash list panel, and graph stash rows done |
| 8 Comparison and multi-select | Complete in `1.9.0` (`2026-10-20`) — compare-with-HEAD, multi-select, arbitrary two-commit and ref-to-ref comparison ([issue #26](https://github.com/PlohnenSoftware/git-graph-libre/issues/26), D10–D13), working-tree comparison (D14), and external directory diff (D15) done; the section is in History (`2026-11-05`) |
| 9 Repository and remote management | Complete — remotes-gated fetch, upstream-aware push/pull, remotes CRUD, add/remove repo, full-path tooltips, no-global-config remotes ([issue #30](https://github.com/PlohnenSoftware/git-graph-libre/issues/30), `1.9.0`), and SCM title-bar repo selection ([issue #32](https://github.com/PlohnenSoftware/git-graph-libre/issues/32), `1.9.0`) done, and push dialog defaults that follow Git ([issue #36](https://github.com/PlohnenSoftware/git-graph-libre/issues/36), W25, `1.10.0`) done; the repository dropdown ordering preference (RM6, `repository.order`) integrated as `36902a5e` (`2026-12-26`, pull request #161), so the phase is complete |
| 10 Advanced history, text, integrations | Partial — issue links, config export, archive, commit and tag signature status (Phase 15), staging panel (`1.5.0`), working-tree comparison and external directory diff (`1.9.0`), and copyable diagnostics/logs ([issue #31](https://github.com/PlohnenSoftware/git-graph-libre/issues/31), `1.9.0`) done; PF10 adds opt-in formatting in commit details; other file encodings are read since PF3 (old file versions in VS Code's editors) and OI4 (GGL Diff and Blame tabs); emoji, inline commit bodies and code review remain; names from `.mailmap` (RM8, `repository.useMailmap`) integrated as `d079a362` (`2026-12-28`, pull request #167); the Components popup's two log links, which ran together (`2026-11-23`), each sit on their own line since `2026-11-29` |
| 12 Toolbar dropdown name truncation and find row | Complete |
| 13 Settings hub: tabbed widget, color editor, settings export | Complete |
| 14 Reveal highlight: persistent blink and configurable color | Complete |
| 15 Tag surfaces: signed-tag distinction and remote tag deletion | Complete |
| 16 Rust engine backend | In progress (`2026-10-20`) — 16.1–16.9 shipped in `v1.8.0`; Author Date and the status indicator in `1.8.1`; type changes, numstat parity, gix `0a49d46` upgrade, staged-file export, and diff-read route logging shipped in `1.9.0`; topo seeding, encoding and the `/changes/` remote-ref case integrated on `main` as engine `1.0.32` (`2026-11-08`, Engine upstream integration, unreleased); upstream gix PR posting (D30) open; gix moved to 0.91 (gitoxide `main` `00e62ee`, `11aec54b`, `2026-11-23`) for release 1.11.0, engine still `1.0.32`; release 1.10.0 planned the gix 0.90 and Cargo refresh (W01) and the worktree engine slices (W03, W07, W12, W40, W41); engine `1.0.33` in 1.12.0, `1.0.34` in 1.12.2, and `2.0.0` in 1.12.3 (`2026-12-16`: leaner runtime and caches, parallel line counts, renumbered apart from upstream `vscode-git-graph-rs`); engine `2.0.1` in 1.12.4 (`2026-12-23`: gix `1535906`) |
| 17 VS Code's diff algorithm in the engine | Shipped in `1.9.0` (`2026-10-20`) — 17.0–17.8 via D20–D22 (22a–22j) and the GGL Diff tab D40–D47; 58/58 fixtures exact incl. moves, five-arm parity recorded at 17.6 (git.git, this repo, gitoxide); open: D5's CI WebAssembly wiring and D48's display half |
| 18 Git worktree support | Done in `v1.10.0` (`2026-11-08`): every slice of release 1.10.0 "The Worktrees" integrated, including W22F, W23, W33, W34, W50 and W51; the record is "Release 1.10.0 — The Worktrees" (History); popup polish finished in release 1.11.0 (P1 and P1b, V1–V11) |
| Reflog tab (Git Graph+ Feature 1) | Done in `v1.11.0` (prepared `2026-11-23`, release commit `74ff94fe`, not yet tagged): every planned slice F1-01 to F1-09F integrated, F1-06 as squash `953d4f55`; the record is "Reflog tab" (History) |
| Blame view (Git Graph+ Feature 4) | Done in `v1.11.0` (prepared `2026-11-23`, release commit `74ff94fe`, not yet tagged): slices F4-01 to F4-08 integrated; optional F4-09 (Rust engine blame read), deferred on BQ8 profiling, done on `main` `2026-11-28` through the `ggl-blame` fork of `gix-blame` (after 1.11.0); the record is "Blame view" (History) |
| UI slices from issues #82 and #97, and the staging arrows | Done in `v1.12.4` (`2026-12-23`): UI1 to UI4, one agent and one pull request each; the record is "UI slices from issues #82 and #97, and the staging arrows" (History) |
| Slices from the parent fork's issues | Complete (`2026-12-26`): PF1 to PF10 merged on `main`, released in `v1.14.0`; "Slices from the parent fork's issues (`2026-12-24`)" (Ongoing work) |
| Immediate TODOs bug backlog (BUG-1 … BUG-6, `2026-08-25`) | Complete (`2026-08-25`; see the per-entry implementation records) |

## GitHub Issues Tracker (`gh issue list`, audited `2026-11-04`; #46 added `2026-11-05`; #36, #37, #38, #41, #45 and #46 closed `2026-11-06`; #40 resolved `2026-12-05`; #67–#69 closed `2026-12-13`; #81–#85 triaged `2026-12-15`; #81, #83, #84 and #85 closed `2026-12-16`; #97 added `2026-12-22`; #82 and #97 closed `2026-12-22`, released in 1.12.4 `2026-12-23`; #110, #111 and #114 closed `2026-12-24`, released in 1.13.0; #120 added `2026-12-24`; #174 added `2026-12-30`)

One row per issue. Each open issue's thread, the facts checked and an agent
assessment of every proposal are in its subsection of Open GitHub issues
(Future work); the closed issues' threads are in Closed GitHub issues and
their threads (History). Numbers not listed are pull requests.

| Issue | State | Title | Roadmap Phase / Record | Target / Release |
| --- | --- | --- | --- | --- |
| [#2](https://github.com/PlohnenSoftware/git-graph-libre/issues/2) | Closed | Feature Request: Allow to merge remote branch | History: Pull request review — #4 and #5 | Shipped in `v1.4.2` |
| [#3](https://github.com/PlohnenSoftware/git-graph-libre/issues/3) | Closed | Feature Request: Option for default value of fast-forward | History: Pull request review — #4 and #5 | Shipped in `v1.4.2` |
| [#7](https://github.com/PlohnenSoftware/git-graph-libre/issues/7) | Closed | Does not detect repositories in subfolders | History: Pull request review — #8 and #9 (PR #9) | Shipped in `v1.6.2` |
| [#26](https://github.com/PlohnenSoftware/git-graph-libre/issues/26) | Closed | Feature: Diff two commits | Phase 8; Release 1.9.0 (D10–D13) | Shipped in `v1.9.0` |
| [#30](https://github.com/PlohnenSoftware/git-graph-libre/issues/30) | Closed | Graph shows no remotes (Fetch/Push hidden) when the user has no global Git config file | Phase 9; Release 1.9.0 (D60) | Shipped in `v1.9.0` |
| [#31](https://github.com/PlohnenSoftware/git-graph-libre/issues/31) | Closed | Add copyable diagnostics report, log-file access, and result/decline-cause log entries | Phase 10; Release 1.9.0 (D01, D61–D63) | Shipped in `v1.9.0` (Flatpak/Snap hand testing still open) |
| [#32](https://github.com/PlohnenSoftware/git-graph-libre/issues/32) | Closed | Source Control title-bar button opens the last active repo instead of the clicked repository | Phase 9; History: Source Control title button repository selection | Shipped in `v1.9.0` |
| [#36](https://github.com/PlohnenSoftware/git-graph-libre/issues/36) | Closed | Updating push dialog box to better align with default git behavior | Phase 9; History: Issue #36: push dialog default remote and Set upstream | Shipped in 1.10.0 (pushed to main `2026-11-06`), W25 |
| [#37](https://github.com/PlohnenSoftware/git-graph-libre/issues/37) | Closed | Feature Request: Git worktree support | Phase 18; History: Issue #37: show Git worktrees | Shipped in `v1.10.0` (closed `2026-11-06` by `eebb62c9`) |
| [#38](https://github.com/PlohnenSoftware/git-graph-libre/issues/38) | Closed | feata: delete worktree | Phase 18; History: Issue #38: remove a leftover worktree that blocks a branch | Shipped in 1.10.0 (pushed to main `2026-11-06`), W20 and W21 |
| [#39](https://github.com/PlohnenSoftware/git-graph-libre/issues/39) | Closed (duplicate of #45) | feat: auto pull from checkout | Issue #45: checking out a remote branch whose local branch exists | Closed `2026-11-02` |
| [#40](https://github.com/PlohnenSoftware/git-graph-libre/issues/40) | Closed | feat(fetch): auto pull | Phase 9; History: Issue #40: fetch that also updates the current branch | Shipped in `v1.12.1` (`fbef8d8c`): opt-in `showPullButton` toolbar setting |
| [#41](https://github.com/PlohnenSoftware/git-graph-libre/issues/41) | Closed | feat(modal/ux): wide selection | History: Issue #41: whole-row checkbox hit area in dialogs | Shipped in 1.10.0 (pushed to main `2026-11-06`), W06 and W06F |
| [#42](https://github.com/PlohnenSoftware/git-graph-libre/issues/42) | **Open** | design(icon): lighter | Issue #42: lighter ref badge icons | On hold, backlog (`2026-11-04`, a matter of taste) |
| [#45](https://github.com/PlohnenSoftware/git-graph-libre/issues/45) | Closed | fix(checkout remote branch): Allow one click switch and pull when checkout on remote branch with existing local is attempted | Phase 9 (proposed); History: Issue #45: checking out a remote branch whose local branch exists | Shipped in 1.10.0 (pushed to main `2026-11-06`), W05 and W24 |
| [#46](https://github.com/PlohnenSoftware/git-graph-libre/issues/46) | Closed | feat(tag): origine | Tag surfaces (Phase 15 follow-up); History: Issue #46: show which remotes hold a tag | Shipped in 1.10.0 (pushed to main `2026-11-06`), W26 with W26F, W26G and W26H; PR [#47](https://github.com/PlohnenSoftware/git-graph-libre/pull/47) (`a109e9a`) |
| [#67](https://github.com/PlohnenSoftware/git-graph-libre/issues/67) | Closed | feat(settings): search | Phase 13 follow-up; History: Issue #67: settings search | Shipped in `v1.12.2` (`e96a4f57`, PR [#79](https://github.com/PlohnenSoftware/git-graph-libre/pull/79)) |
| [#68](https://github.com/PlohnenSoftware/git-graph-libre/issues/68) | Closed | fix(branch-already-exists): switch to branch is "useless" | Phase 9 / #45 follow-up; History: Issue #68: existing-local-branch dialog offers no-op switch on checked-out branch | Shipped in `v1.12.2` (`ccd12979`, PR [#77](https://github.com/PlohnenSoftware/git-graph-libre/pull/77)) |
| [#69](https://github.com/PlohnenSoftware/git-graph-libre/issues/69) | Closed | fix: wrong selection after change | History: Issue #69: stale commit row selection survives branch double-click | Shipped in `v1.12.2` (`baa33048`, PR [#76](https://github.com/PlohnenSoftware/git-graph-libre/pull/76)) |
| [#81](https://github.com/PlohnenSoftware/git-graph-libre/issues/81) | Closed | feat: optimistic mutation | History: Issue #81: optimistic mutation / full-page reload on actions | Shipped in `v1.12.3` (`32c8f689`, `06279aa5`): non-destructive in-place refresh after mutations |
| [#82](https://github.com/PlohnenSoftware/git-graph-libre/issues/82) | Closed | style(status): hide under settings | History: Issue #82: hide status strip under settings | Shipped in `v1.12.4`: PR [#107](https://github.com/PlohnenSoftware/git-graph-libre/pull/107) fixes the scroll flicker reported in its thread; PR [#104](https://github.com/PlohnenSoftware/git-graph-libre/pull/104) adds `showStatusStrip` (`default: true`) |
| [#83](https://github.com/PlohnenSoftware/git-graph-libre/issues/83) | Closed | feat(worktree): delete | Phase 18 follow-up; History: Issue #83: delete worktree from graph right-click menu | Shipped in `v1.12.3` (`4115b8b3`): detached `.worktreeHeadRef` menu + `Remove Worktree…` on held branches |
| [#84](https://github.com/PlohnenSoftware/git-graph-libre/issues/84) | Closed | feat(tag): push to remote | Phase 15 follow-up; History: Issue #84: push tag to remote on creation (and PR #86) | Shipped in `v1.12.3`: PR [#86](https://github.com/PlohnenSoftware/git-graph-libre/pull/86)'s commit (`93dffeb7`) merged unchanged and gated behind `dialog.addTag.showPushTargets` (`default: false`, `f74eee3e`) |
| [#85](https://github.com/PlohnenSoftware/git-graph-libre/issues/85) | Closed | feat(tag): auto name | Phase 15 follow-up; History: Issue #85: auto-increment tag name in Add Tag | Shipped in `v1.12.3` (`a0932fca`): `dialog.addTag.autoIncrementName` (`default: false`) |
| [#97](https://github.com/PlohnenSoftware/git-graph-libre/issues/97) | Closed | style(worktree): color | Phase 18 follow-up; History: Issue #97: worktree segment color on branch badges | Shipped in `v1.12.4` (`321eda92`, PR [#105](https://github.com/PlohnenSoftware/git-graph-libre/pull/105)) |
| [#110](https://github.com/PlohnenSoftware/git-graph-libre/issues/110) | Closed | Make parent hashes in the commit details view clickable, to jump to the parent commit | Phase 2 follow-up; History: Issue #110: clickable parent hashes in commit details | Shipped in `v1.13.0`, PR [#119](https://github.com/PlohnenSoftware/git-graph-libre/pull/119) |
| [#111](https://github.com/PlohnenSoftware/git-graph-libre/issues/111) | Closed | Opening commit details shrinks the Description column and leaves an empty strip on the right | Phase 1/2 bug; History: Issue #111: opening commit details shrinks Description column | Shipped in `v1.13.0`, PR [#112](https://github.com/PlohnenSoftware/git-graph-libre/pull/112) |
| [#114](https://github.com/PlohnenSoftware/git-graph-libre/issues/114) | Closed | fix(toolbar): commits show through a thin gap above the column headers at some zoom levels | UI2 follow-up bug; History: Issue #114: thin see-through gap above column headers at fractional zoom | Shipped in `v1.13.0`, PR [#115](https://github.com/PlohnenSoftware/git-graph-libre/pull/115) |
| [#120](https://github.com/PlohnenSoftware/git-graph-libre/issues/120) | **Open** | fix(graph): commit message disappears and the row stops responding to clicks when ref badges don't fit | Phase 1 follow-up bug; Future work: Open GitHub issues | Accepted, design decided (`2026-12-24`); `sznorbert07` is building it, the "+N" collapse is built on a branch (`2026-12-28`) |
| [#174](https://github.com/PlohnenSoftware/git-graph-libre/issues/174) | Closes with the pull request of the `website` branch | feat: docs | Website (Reference); History: Closed GitHub issues and their threads | The next stable release: documentation website, after the maintainer's one-time setup |
