---
summary: >-
  Register of the open GitHub issues, updated `2026-12-25` with the detailed
  memorandum on `#120`. Two are open: `#120` (ref badges that don't fit hide
  the commit message and block clicks; accepted, design decided, `sznorbert07`
  is building it, Option B first; detailed memorandum in its subsection) and `#42` (lighter ref
  badge icons, on hold). `#110`, `#111` and `#114` closed with their pull
  requests and moved to History.
---

# Open GitHub issues (`2026-11-04`)

**Updated `2026-12-28`.** `sznorbert07` built the first part of `#120`, the "+N"
collapse, on `fix/ref-badge-overflow`. It is not merged; the memorandum records
the choices made. The second setting, for a remote's `HEAD`, follows.

**Updated `2026-12-24`, after 1.13.0 was published.** The maintainer accepted
`#120` and settled its design in the thread; see "Accepted: #120" below. The
parent fork has the same bug ("Parent fork issues (`2026-12-24`)").

**Updated `2026-12-24`, for 1.13.0.** GitHub closed `#110`, `#111` and `#114`
when pull requests #119, #112 and #115 were merged. Their subsections moved to
History under Closed GitHub issues and their threads. `sznorbert07` opened
`#120` the same day: when a commit's ref badges don't fit in the Description
column, the browser hides the first one that doesn't fit and everything after it, the message included, and
the empty space ignores clicks. The report names a cause and offers options,
among them shrinking the badges or collapsing them into "+N". It carries
`needs-discussion` and waits for the maintainer. It is not in 1.13.0.

**Updated `2026-12-24`.** Every open issue was audited with `gh issue list`
and `gh issue view` against `main` (`78474f81`, v1.12.5). Four issues are
open: three newly opened on `2026-12-23` by `sznorbert07` (`#110` enhancement
with a working-prototype design proposal awaiting alignment, `#111` bug with
linked PR `#112`, and `#114` bug with linked PR `#115`) plus `#42` (on hold,
still no new comments). See their entries in History and the paired PR review in
"Open pull requests review (`2026-12-24`)" (Ongoing work).

**Updated `2026-12-22`, after the merge.** The maintainer pushed `main` with
the slices UI1 to UI3, and GitHub closed `#82` and `#97`. Their subsections
moved to History under Closed GitHub issues and their threads. One issue is
open: `#42` (on hold).

**Updated `2026-12-22`.** Every issue was read again with `gh`. Three were
open: `#97` (new, `2026-12-17`), `#82` (on hold, one new comment) and `#42` (on
hold, nothing new). GitHub closed `#81`, `#83`, `#84` and `#85` on `2026-12-16`,
when `main` was pushed for `v1.12.3`, and their subsections moved to History
under Closed GitHub issues and their threads. The new comment on `#82` reports
that the view flickers on scroll. It was reproduced, and it is a real bug,
separate from the layout request. The maintainer decided all three the same
day: fix `#97` and the flicker, add a setting for `#82`'s own request, and keep
`#42` on hold. The slices are in "UI slices from issues #82 and #97, and
the staging arrows" (History).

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

## Earlier completed triage batches

All six issues from the `2026-11-04`/`2026-11-05` triage (#36, #37, #38, #41,
#45 and #46) closed on `2026-11-06` in `v1.10.0`, #40 closed on `2026-12-05`
in `v1.12.1`, #67, #68, and #69 closed on `2026-12-13` in `v1.12.2`, #81, #83,
#84, and #85 closed on `2026-12-16` in `v1.12.3`, #82 and #97 closed on
`2026-12-22` and shipped in `v1.12.4`, and #110, #111 and #114 closed on
`2026-12-24` and shipped in `v1.13.0`. Their subsections, closing commits, and
shipped slices are under History in Closed GitHub issues and their threads.

## Accepted: #120, ref badges that don't fit (maintainer, `2026-12-24`)

Detailed memorandum, code facts, hidden traps, and open implementation
decisions D1–D13: [Issue #120: ref badges that don't fit hide the commit message
and block clicks](030-open-github-issues/070-issue-120-ref-badge-overflow.md)
(`2026-12-25`, checked against `main` `639d41c7`).

[#120](https://github.com/PlohnenSoftware/git-graph-libre/issues/120), opened `2026-12-24` by
`sznorbert07`: when a commit's badges don't fit, the commit message disappears and
the empty space ignores clicks. `sznorbert07` will build it after the holidays, in
one pull request or two. What the maintainer decided in the thread:

- **One setting with three values** for badges that don't fit.
  - *Prioritized*, the default: they collapse into "+N" and the message keeps some
    room. The checked-out branch stays visible first, then local branches, then
    remote ones, then tags and worktree HEADs.
  - *In order*: also "+N", but the badges keep their order and the last ones
    collapse.
  - *Off*: no "+N". Badges that fit stay whole, and the space after "…" shows the
    start of the message. "…" does nothing by itself: a click on it or on the
    message opens commit details.
- **"+N" opens a popover** with a click, Enter or Space. The badges in it keep
  their context menu and double-click checkout. It has a tooltip, and Escape or a
  click outside closes it.
- **A second setting, off by default**, hides a remote's `HEAD` badge when the
  branch it points to is visible on the same commit.

## On hold: backlog (maintainer, `2026-11-04`, confirmed `2026-12-22`)

A matter of taste, parked until the maintainer picks it up again. Its
subsection keeps the assessment and options for that day.

| Issue | Opened by | Has a point? | Recommended direction (details in subsection) |
| --- | --- | --- | --- |
| [#42](https://github.com/PlohnenSoftware/git-graph-libre/issues/42) lighter icons | `rbalet`, `2026-10-28` | Taste; partly | Parked (`2026-11-04`; re-checked `2026-12-22` and `2026-12-24`, unchanged). Ask which part reads as bulky; if pursued, build an opt-in light badge style of our own, contrast-checked for any `graphColors` |

Cross-issue links: #36 and #45 (closed) both wanted a per-branch upstream map.
#37, #38, #45, #83 and #97 (all closed) meet where linked or detached worktrees
appear in the graph. #97 and #42 both concern the color and weight of ref
badges. #68 (closed) followed #45 on the `existing === gitBranchHead` case
while re-raising the silent auto-update rule from #39/#40/#45. #40, #67, #84,
and #85 (all closed) together motivated the grouped Extension settings tab
with its **Workflow Shortcuts** section (all `default: false`), shipped in
`v1.12.3`.
