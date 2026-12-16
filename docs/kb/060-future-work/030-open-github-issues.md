---
summary: >-
  Register of the six open GitHub issues, updated `2026-12-16`: #81, #83,
  #84 and #85 are released in 1.12.3 (unpushed) and move to History once
  GitHub closes them. Updated `2026-12-15` after auditing
  #81–#85 (and PR #86) and archiving closed #67–#69 (`v1.12.2`) to History.
  Decided to tackle (`2026-12-15`): #83 right-click worktree delete and #81
  non-destructive in-place refresh (universal UX), plus #84 push tag on
  creation (PR #86) and #85 auto-increment tag name as opt-in Workflow
  Shortcuts (`default: false`, under a new Workflow Shortcuts section of
  Extension settings). Parked on hold: #42 lighter ref badge icons and #82
  hide status strip under settings. One subsection per open issue holds the
  thread, the verified facts, and the recorded decision.
---

# Open GitHub issues (`2026-11-04`)

**Updated `2026-12-16`.** `#81`, `#83`, `#84` and `#85` are implemented on
`main` and released in 1.12.3, prepared on `2026-12-16` and not yet pushed.
They close on GitHub when `main` is pushed: `#84` through PR `#86`'s own
commit `93dffeb7` (`Closes …#84`), and `#81`, `#83` and `#85` through the
release commit's `Closes` lines, written after the release gate. Their
subsections stay here until GitHub has closed them, then move to History
with `git mv`, as for `#67`–`#69`. `#42` and `#82` stay on hold.

**Updated `2026-12-15`.** Archived `#67`, `#68`, and `#69` (all closed
`2026-12-13` via PRs `#79`, `#77`, `#76`, shipped in `v1.12.2`) to History
under Closed GitHub issues and their threads. Audited and triaged five new
open issues filed by `rbalet` on `2026-12-14` (`#81`–`#85`, plus open PR `#86`
for `#84`), establishing the standing **Product Design and Workflow Shortcuts**
rule under Rules (`020-rules/050-product-design-and-workflow-shortcuts.md`).
Six issues are open in total: `#81`, `#83`, `#84`, and `#85` (to tackle) and
`#42` and `#82` (parked on hold).

**Updated `2026-12-13`.** #37 (Git worktree support) closed on `2026-11-06`
(`eebb62c9`, shipped in `v1.10.0`) and its subsection moved to History under
Closed GitHub issues and their threads. Audited three new open issues filed by
`rbalet` in December: #67 (`2026-12-07`), #68 (`2026-12-10`), and #69
(`2026-12-10`). Four issues are open in total: #67, #68 and #69 (untriaged) and
#42 (on hold).

**Updated `2026-12-05`.** #40 was resolved with the opt-in
`git-graph-libre.showPullButton` toolbar setting (keeping Fetch read-only) and
its subsection moved to History under Closed GitHub issues and their threads.

**Updated `2026-11-06`.** GitHub closed #36, #38, #41, #45 and #46 when the
maintainer pushed `main`. Their subsections moved to History with `git mv`,
under Closed GitHub issues and their threads. The rest of this register is as
read on `2026-11-04`.

Every open issue of `PlohnenSoftware/git-graph-libre`, read in full on
`2026-11-04` with `gh issue list --state all`, `gh issue view` and the issue
timelines, including every comment and screenshot. Each subsection below
records what was asked, every proposal made in the thread and by whom, the
maintainer's replies, the code and Git facts checked while reading it, and an
agent assessment of each proposal.

**Decisions (maintainer, `2026-11-04`).** #36, #37, #38, #41 and #45 are to
tackle. #46, opened `2026-11-05`, was added to them the same day, with the
reporter's draft PR #47 that implements it. #40 and #42 are on hold in the backlog: they are matters of taste,
parked until the maintainer picks them up again. Each subsection's `Decision`
line records this. **How** to implement each issue is not decided yet: the
assessments below are recommendations, and the maintainer records the chosen
approach in the issue's subsection, answering its open questions.

Closed issues, with the proposals made in their threads, are in Closed GitHub
issues and their threads under History. The tracker table in Implementation
Roadmap lists open and closed issues together. When an issue closes, move its
subsection to History with `git mv` in the same change, as Order of this
document says. Numbers missing from the issue list are pull requests: GitHub
numbers both in one sequence.

**Clean-room note.** Several threads point at the post-MIT Git Graph lineage,
whose license forbids distributing derivative works:

- The "expected" dialogs in #45 and its duplicate #39 ("The name … is already
  used by another branch: Choose another branch name / Checkout the existing
  branch & pull changes") are screenshots of the reporter's other tool, by
  their wording mhutchie's Git Graph.
- #42 names "Git Branch & Tag Graph" (`Gxl.git-graph-3`, source
  `git-hub-tig/vscode-git-graph`) as its model. The license text shipped with
  its Marketplace package (`1.37.19`) reads "Copyright (c) 2019-2021,
  mhutchie / Copyright (c) 2022-2025, hansu / Copyright (c) 2025-present, gxl
  … Permission is NOT GRANTED to publish, distribute, sublicense, and/or sell
  derivative works of the Software."
- #84 and #85 attach cropped screenshots of another Git Graph extension's "Add
  tag to commit …" dialog (post-MIT Git Graph / `Gxl.git-graph-3`: circled
  `(i)` icons, pill buttons, `"Push to remote:"` checkbox, auto-populated
  `3.0.4`).

These may serve only as a behavioral or visual target. Never read, consult or
copy their code, CSS, SVGs or strings; design and word our own, as License
review of the graph and stash UI slices and the `vscode-git-graph-rs`
licensing verdict under Licensing require.

## To tackle — universal UX improvements (maintainer, `2026-12-15`)

Default UX improvements with no opt-in setting needed (per Product Design and
Workflow Shortcuts).

| Issue | Opened by | Decision & direction (details in subsection) |
| --- | --- | --- |
| [#83](https://github.com/PlohnenSoftware/git-graph-libre/issues/83) delete worktree on right click | `rbalet`, `2026-12-14` | **To tackle (default UX).** Add right-click worktree menu on detached `.worktreeHeadRef` pills and add `Remove Worktree…` to `branchWorktreeItems()`, reusing `confirmRemoveWorktree()` (zero backend changes) |
| [#81](https://github.com/PlohnenSoftware/git-graph-libre/issues/81) optimistic mutation | `rbalet`, `2026-12-14` | **To tackle (default UX; mechanism adjusted).** Decline client-side optimistic Git mutations; replace destructive `refresh(true)` (`renderShowLoading()`) after successful actions with a non-destructive in-place refresh (zero backend changes) |

## To tackle — opt-in Workflow Shortcuts (maintainer, `2026-12-15`)

Curated power-user shortcuts grouped under a new **Workflow Shortcuts** section
in the Settings modal's Extension tab, all **`default: false`** so the default
experience stays simple, obvious, and atomic for beginners (see Product Design
and Workflow Shortcuts; `showPullButton` from `#40` moves into this group too).

| Issue | Opened by | Decision & direction (details in subsection) |
| --- | --- | --- |
| [#84](https://github.com/PlohnenSoftware/git-graph-libre/issues/84) push tag to remote (+ [PR #86](https://github.com/PlohnenSoftware/git-graph-libre/pull/86)) | `rbalet`, `2026-12-14` | **To tackle (opt-in Workflow Shortcut, `default: false`).** Keep default Add Tag strictly local; expose PR #86's unchecked remote push checkboxes behind an opt-in setting (`dialog.addTag.showPushTargets`, `false`). Requires `rbalet` to check AGPL attestations on PR #86 and full local gate + SonarQube `OK` (PR #47 -> W26F pattern) |
| [#85](https://github.com/PlohnenSoftware/git-graph-libre/issues/85) tag auto name | `rbalet`, `2026-12-14` | **To tackle (opt-in Workflow Shortcut, `default: false`).** Add `dialog.addTag.autoIncrementName` (`false`) resolving the target commit's nearest ancestor tag via `git describe --tags --abbrev=0 <hash>`, bumping its trailing integer, skipping existing tags in `gitTags`, and auto-selecting the pre-filled text |

## Earlier completed triage batches

All six issues from the `2026-11-04`/`2026-11-05` triage (#36, #37, #38, #41,
#45 and #46) closed on `2026-11-06` in `v1.10.0`, #40 closed on `2026-12-05`
in `v1.12.1`, and #67, #68, and #69 closed on `2026-12-13` in `v1.12.2`. Their
subsections, closing commits, and shipped slices are under History in Closed
GitHub issues and their threads.

## On hold: backlog (maintainer, `2026-11-04` and `2026-12-15`)

Matters of taste or visual chrome with diagnostic tradeoffs, parked until the
maintainer picks them up again. Their subsections keep the assessment and
options for that day.

| Issue | Opened by | Has a point? | Recommended direction (details in subsection) |
| --- | --- | --- | --- |
| [#42](https://github.com/PlohnenSoftware/git-graph-libre/issues/42) lighter icons | `rbalet`, `2026-10-28` | Taste; partly | Parked (`2026-11-04`). Ask which part reads as bulky; if pursued, build an opt-in light badge style of our own, contrast-checked for any `graphColors` |
| [#82](https://github.com/PlohnenSoftware/git-graph-libre/issues/82) hide status strip under settings | `rbalet`, `2026-12-14` | Taste / tradeoff | Parked (`2026-12-15`). Strip already collapses on scroll when ready and carries degraded-engine cues (`Rust engine unavailable`, `Rust off`) plus Diagnostics/Log access; do not overload `#settingsBtn`. If revisited later, pair Settings-header version with a dedicated status-dot button beside `#settingsBtn` |

Cross-issue links: #36 and #45 (closed) both wanted a per-branch upstream map.
#37, #38, #45 (closed), and #83 meet where linked or detached worktrees appear
in the graph. #68 (closed) followed #45 on the `existing === gitBranchHead`
case while re-raising the silent auto-update rule from #39/#40/#45. #40
(closed), #67 (closed), #84, and #85 together motivate grouping the Extension
settings tab and introducing a dedicated **Workflow Shortcuts** section (all
`default: false`).
