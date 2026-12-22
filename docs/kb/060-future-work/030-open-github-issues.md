---
summary: >-
  Register of the three open GitHub issues, updated `2026-12-22`. To tackle,
  with slices ready: #97 worktree segment color (UI1), and #82, both the scroll
  flicker reported in its thread (UI2) and a setting that hides the status
  strip (UI3). On hold: #42 lighter ref badge icons. #81, #83, #84 and #85
  closed in `v1.12.3` and moved to History. One subsection per open issue
  holds the thread, the verified facts, and the recorded decision.
---

# Open GitHub issues (`2026-11-04`)

**Updated `2026-12-22`.** Every issue was read again with `gh`. Three are
open: `#97` (new, `2026-12-17`), `#82` (on hold, one new comment) and `#42` (on
hold, nothing new). GitHub closed `#81`, `#83`, `#84` and `#85` on `2026-12-16`,
when `main` was pushed for `v1.12.3`, and their subsections moved to History
under Closed GitHub issues and their threads. The new comment on `#82` reports
that the view flickers on scroll. It was reproduced, and it is a real bug,
separate from the layout request. The maintainer decided all three the same
day: fix `#97` and the flicker, add a setting for `#82`'s own request, and keep
`#42` on hold. Nothing is implemented yet; the slices are in "UI slices from
issues #82 and #97, and the staging arrows" (Ongoing work).

**Updated `2026-12-16`.** `#81`, `#83`, `#84` and `#85` were implemented on
`main` and released in 1.12.3. `#42` and `#82` stayed on hold.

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

## To tackle (maintainer, `2026-12-22`)

| Issue | Opened by | Has a point? | Decided direction (details in subsection) | Slice |
| --- | --- | --- | --- | --- |
| [#97](https://github.com/PlohnenSoftware/git-graph-libre/issues/97) worktree segment color | `rbalet`, `2026-12-17` | Yes, small | Paint the folder segment in the lane color, with a 1px divider, like the branch icon beside it and the "HEAD of worktree" pill. CSS only | UI1 |
| [#82](https://github.com/PlohnenSoftware/git-graph-libre/issues/82#issuecomment-7948965896) flicker on scroll (comment) | `sznorbert07`, `2026-12-22` | Yes, a real bug | Let the status strip and the stash list scroll out of view instead of folding them, so the top bar never changes height. For everyone, no setting | UI2 |
| [#82](https://github.com/PlohnenSoftware/git-graph-libre/issues/82) hide status strip under settings | `rbalet`, `2026-12-14` | Taste, with a tradeoff | A setting, on by default. Off hides the strip and shows status, version and component details inside the Settings popup. The hidden menu is lost then. No strip at the bottom | UI3 |

## Earlier completed triage batches

All six issues from the `2026-11-04`/`2026-11-05` triage (#36, #37, #38, #41,
#45 and #46) closed on `2026-11-06` in `v1.10.0`, #40 closed on `2026-12-05`
in `v1.12.1`, #67, #68, and #69 closed on `2026-12-13` in `v1.12.2`, and #81,
#83, #84, and #85 closed on `2026-12-16` in `v1.12.3`. Their subsections,
closing commits, and shipped slices are under History in Closed GitHub issues
and their threads.

## On hold: backlog (maintainer, `2026-11-04`, confirmed `2026-12-22`)

A matter of taste, parked until the maintainer picks it up again. Its
subsection keeps the assessment and options for that day.

| Issue | Opened by | Has a point? | Recommended direction (details in subsection) |
| --- | --- | --- | --- |
| [#42](https://github.com/PlohnenSoftware/git-graph-libre/issues/42) lighter icons | `rbalet`, `2026-10-28` | Taste; partly | Parked (`2026-11-04`; re-checked `2026-12-22`, unchanged). Ask which part reads as bulky; if pursued, build an opt-in light badge style of our own, contrast-checked for any `graphColors` |

Cross-issue links: #36 and #45 (closed) both wanted a per-branch upstream map.
#37, #38, #45, #83 (closed), and #97 meet where linked or detached worktrees
appear in the graph. #97 and #42 both concern the color and weight of ref
badges. #68 (closed) followed #45 on the `existing === gitBranchHead` case
while re-raising the silent auto-update rule from #39/#40/#45. #40, #67, #84,
and #85 (all closed) together motivated the grouped Extension settings tab
with its **Workflow Shortcuts** section (all `default: false`), shipped in
`v1.12.3`.
