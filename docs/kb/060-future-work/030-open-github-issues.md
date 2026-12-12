---
summary: >-
  Register of the four open GitHub issues, read in full with `gh` on
  `2026-11-04` and updated on `2026-11-06`, `2026-12-05`, and `2026-12-13`.
  Untriaged (`2026-12-13`): #67 settings search, #68 existing-local-branch
  dialog offering no-op switch when already checked out, and #69 stale commit
  selection after branch double-click. On hold in the backlog, as a matter of
  taste: #42 lighter ref badge icons. #36, #37, #38, #41, #45 and #46 closed on
  `2026-11-06` and #40 resolved on `2026-12-05` (all under History). One
  subsection per open issue holds the thread, the verified facts and an agent
  assessment.
---

# Open GitHub issues (`2026-11-04`)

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

**Clean-room note.** Two threads point at the post-MIT Git Graph lineage,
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

Both may serve only as a behavioral or visual target. Never read, consult or
copy their code, CSS, SVGs or strings; design and word our own, as License
review of the graph and stash UI slices and the `vscode-git-graph-rs`
licensing verdict under Licensing require.

## To tackle (maintainer, `2026-11-04`; #46 `2026-11-05`)

All six issues from the `2026-11-04`/`2026-11-05` triage (#36, #37, #38, #41,
#45 and #46) closed on `2026-11-06` when `v1.10.0` ("The Worktrees") landed on
`main`. Their subsections, closing commits, and shipped slices are under History
in Closed GitHub issues and their threads.

## Untriaged open issues (audited `2026-12-13`)

Opened by `rbalet` after `v1.12.1`; awaiting maintainer triage.

| Issue | Opened by | Has a point? | Recommended direction (agent; details in the subsection) | Maintainer on GitHub |
| --- | --- | --- | --- | --- |
| [#67](https://github.com/PlohnenSoftware/git-graph-libre/issues/67) settings search | `rbalet`, `2026-12-07` | Yes | Add a case-insensitive filter input in the Settings modal's Extension tab matching `title`, `description`, `configKey`, and `key` across the 48 flat settings (pure webview, low risk) | No reply yet |
| [#68](https://github.com/PlohnenSoftware/git-graph-libre/issues/68) switch to branch "useless" | `rbalet`, `2026-12-10` | Split: Part 1 yes (bug), Part 2 no | Fix Part 1: when `existing === this.gitBranchHead`, say it is already checked out, omit "Switch to branch", and offer "Fast-forward to `<remoteRef>`" (primary) + "Create another branch…". Decline Part 2 (silent auto fast-forward on double-click conflicts with #39/#40/#45 explicit-action rule) | No reply yet |
| [#69](https://github.com/PlohnenSoftware/git-graph-libre/issues/69) wrong selection after change | `rbalet`, `2026-12-10` | Yes (minor UX bug) | Clear `selectedCommitHashes` on branch double-click / `checkoutBranchAction()`, and stop leaving a persistent single-row `commitSelected` highlight after closing a commit context menu (preserving explicit multi-selection) | No reply yet |

## On hold: backlog (maintainer, `2026-11-04`)

Matters of taste, parked until the maintainer picks them up again. Their
subsections keep the assessment and options for that day.

| Issue | Opened by | Has a point? | Recommended direction (agent; details in the subsection) | Maintainer on GitHub |
| --- | --- | --- | --- | --- |
| [#42](https://github.com/PlohnenSoftware/git-graph-libre/issues/42) lighter icons | `rbalet`, `2026-10-28` | Taste; partly | Ask which part reads as bulky. If pursued, build an opt-in light badge style of our own, contrast-checked for any `graphColors`. The model extension is no-derivatives licensed, so it is a visual target only | No reply yet |

Cross-issue links: #36 and #45 (closed) both wanted a per-branch upstream map.
#37, #38 and #45 (closed) met where a branch is checked out in another worktree,
and Git then refuses both checkout and delete. #68 is a direct follow-up to #45
(W24, Y14): its first part catches the missing `existing === this.gitBranchHead`
case, while its second part re-raises the silent auto-update request already
governed by the maintainer's principle across #39, #40 and #45 — each action
does what it says, and nothing is integrated without being asked for, so
fast-forward only, offered explicitly. #67's follow-up comment cites #40's
`showPullButton` setting as an example of why flat settings are hard to scan.
