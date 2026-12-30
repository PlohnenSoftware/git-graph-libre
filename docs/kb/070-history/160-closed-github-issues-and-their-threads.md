---
summary: >-
  Record of the closed GitHub issues: the eight closed by `2026-11-04` (#2, #3,
  #7, #26, #30, #31, #32, #39), the six closed on `2026-11-06` (#36, #37, #38,
  #41, #45, #46), #40 resolved on `2026-12-05` with the opt-in toolbar Pull
  button, #67, #68, and #69 closed on `2026-12-13` in `v1.12.2`, #81, #83, #84,
  and #85 closed on `2026-12-16` in `v1.12.3`, #82 and #97 closed on
  `2026-12-22` and shipped in `v1.12.4`, and #110, #111 and #114 closed on
  `2026-12-24` and shipped in `v1.13.0`, and #174 (documentation), which closes
  with the pull request of the `website` branch. For each: what it asked,
  the proposals in its thread, how it was resolved, with its dates and closing
  commit, and where the work is recorded. Two loose ends remain: #31's untested
  Flatpak and Snap installs, and #4's suggested Rebase on remote branches.
---

# Closed GitHub issues and their threads (`2026-11-04`)

Read in full on `2026-11-04` with `gh issue view` (comments included) when
the open issues were documented under Future work in Open GitHub issues. Each
entry says what was asked, every proposal in the thread, the resolution, and
the section that records the work, by title. Numbers missing from this list
are pull requests.

**#2 — "Feature Request: Allow to merge remote branch"** (`yyjdelete`,
`2026-09-04`, closed `2026-09-05`). Merge appeared only in the context menu of
local branches; the request was to offer it on remote branches
(`origin/xxx`) too.

- Thread: the maintainer (`2026-09-04`) gave a workaround: merge the remote
  branch's newest commit instead. The effect is the same; only the generated
  merge message differs, and it can be amended.
- Resolution: PR #4 (the Copilot coding agent) added Merge to the
  remote-branch menu, merged `2026-09-05`, shipped in `v1.4.2`.
- Record: Pull request review — #4 and #5. That review left one suggestion
  open: the remote-branch menu still has no Rebase, though
  `git rebase origin/main` works.

**#3 — "Feature Request: Option for default value of fast-forward"**
(`yyjdelete`, `2026-09-04`, closed the same day). The request was a
configurable default for the merge and pull dialogs' no-fast-forward
checkbox (`dialog.merge.noFastForward`, `dialog.pullBranch.noFastForward`).

- Thread: none.
- Resolution: PR #5 (Copilot). The review found the settings declared but
  inert and wired them up; merged `2026-09-04`, shipped in `v1.4.2`.
- Record: Pull request review — #4 and #5.

**#7 — "Does not detect repositories in subfolders"** (`Arezim`,
`2026-09-20`, closed `2026-09-22`, labels `bug`, `invalid`). Repositories in
subfolders were not found when VS Code was opened in a parent folder
(1.6.1).

- Thread: none.
- Resolution: the reporter's own PR #9. `checkIsRepo()` answered true for any
  folder inside a work tree. The fix was corrected in review with
  `canonicalizePath()`, merged `2026-09-22`, and shipped in `v1.6.2`.
- Record: PR #9 — repository discovery, right diagnosis and a broken
  comparison.
- Not solved by it (`2026-12-24`): the default search depth is 0, so a folder of
  repositories is still not searched. Slice PF2 in "Slices from the parent fork's
  issues (`2026-12-24`)" (Ongoing work) will change that.

**#26 — "Feature: Diff two commits"** (`JFingerle`, `2026-10-16`, closed
`2026-10-20`). Two proposals in the issue:

1. select one commit, then Ctrl-click another;
2. right-click and choose "Compare with…", offering a commit SHA, a tag, or a
   branch (its head commit).

- Thread: the maintainer (`2026-10-20`) reported both shipped in 1.9.0:
  - Compare Selected Commits, older to newer;
  - Compare With…, taking a SHA, branch, tag or expression like `HEAD~2`,
    with suggestions as you type;
  - a "Comparing *base* → *compare*" header with Swap;
  - comparison with the working tree, and opening the comparison in
    `git difftool`.

  The reporter answered: "It works perfectly, thank you so much!"
- Record: Release 1.9.0 — "The Diff", slices D10–D15.

**#30 — "Graph shows no remotes (Fetch/Push hidden) when the user has no
global Git config file"** (`zamkorus`, `2026-10-17`, closed `2026-10-20`,
`bug`). Filed by the maintainer with a full diagnosis: `git config --list
--global` exits 128 when the file is absent. It gave a workaround
(`touch ~/.gitconfig`) and three proposed fixes:

1. on the CLI, an absent config file counts as empty config;
2. the engine no longer declines a read just because a file is absent;
3. the webview keeps loaded repository info on a partial error.

- Resolution: fixed in 1.9.0 along those lines. The closing comment adds
  that absence is decided from the file system, not from Git's possibly
  localized message, and that the tests set `GIT_CONFIG_GLOBAL` on both
  backends.
- Record: D60 — A missing global Git config keeps the remotes.

**#31 — "Add copyable diagnostics report, log-file access, and
result/decline-cause log entries"** (`zamkorus`, `2026-10-17`, closed
`2026-10-20`). Filed by the maintainer.

- Resolution: shipped in 1.9.0:
  - Copy Diagnostics Report, to the clipboard, an untitled document or a
    prefilled issue, with credentials redacted;
  - Open Log File and Copy Recent Log (2,000 lines in memory, mirrored to a
    file);
  - a session header, `[result]` lines, decline `cause=` fields and
    `[application]` lines in the log.
- **Loose end** from the closing comment: hand testing on Flatpak and Snap
  installs was not done, and reports from those were invited.
- Record: D01 and D61–D63, with D62F and D63F, under Release 1.9.0.

**#32 — "Source Control title-bar button opens the last active repo instead
of the clicked repository"** (`FelipRamis`, `2026-10-20`, closed the same
day). The issue proposed a fix: use the `SourceControl` argument's `rootUri`,
following the steps `openActiveEditorRepo` takes, and keep the old behavior
when there is no argument. The reporter had patched the 1.8.1 bundle locally
and confirmed it worked.

- Resolution: shipped in 1.9.0 along those lines. The known-root match is
  exact, so an undiscovered nested repository is not replaced by its parent.
- Record: Source Control title button repository selection.

**#39 — "feat: auto pull from checkout"** (`rbalet`, `2026-10-28`, closed
`2026-11-02` as a duplicate of #45). The request: double-clicking a branch
that is behind should pull automatically when there are no local changes.

- Thread: `cktgh` pointed out this is really a fast-forward-only merge. The
  maintainer would add it at most as an optional setting, because each GUI
  action should match one Git command. The reporter then showed their other
  tool's "Checkout the existing branch & pull changes" choice.
- The thread is recorded in full, with an assessment, in Issue #45: checking
  out a remote branch whose local branch exists, below in this record.

**Closed on `2026-11-06`.** The maintainer pushed `main` (at `43c2b56`, as the
release 1.10.0 record notes, followed by `eebb62c9` for #37), and GitHub closed
the six issues below from the integrator's gated closing lines, under the rule
in Closing issues from commits. Each entry links its subsection, which keeps
the thread and the assessment as they were when the issue was open.

**#36 — "Updating push dialog box to better align with default git behavior"**
(`cktgh`, `2026-10-26`, closed `2026-11-06`). The Push Branch dialog pre-checked
`origin` and Set upstream, where plain `git push` uses Git's push remote and
sets upstream only when asked.

- Thread: `zamkorus` (`2026-10-27`) agreed it would be fixed in the upcoming
  release.
- Resolution: shipped in 1.10.0 as W25 (`decdf71`). Gated and closed by
  `613fbb4` (`2026-11-05`), on the push of `main` (`2026-11-06`).
- Record: [Issue #36: push dialog default remote and Set upstream](160-closed-github-issues-and-their-threads/010-issue-36-push-dialog-default-remote-and-set-upstream.md).

**#37 — "Feature Request: Git worktree support"** (`KristjanESPERANTO`,
`2026-10-26`, closed `2026-11-06`). Show which branches are checked out in
which Git worktrees.

- Thread: `zamkorus` (`2026-10-27`) placed it on the roadmap for the upcoming
  release.
- Resolution: shipped in `v1.10.0` ("The Worktrees") as the release's core
  (W02–W04, W10–W12, W30–W33, plus follow-ups W22F, W23, W34, W50, W51).
  Gated and closed by `eebb62c9` (`2026-11-06`, integrating W33). Subsection
  moved from Open GitHub issues to History on `2026-12-13`.
- Record: [Issue #37: show Git worktrees](160-closed-github-issues-and-their-threads/020-issue-37-show-git-worktrees.md).

**#38 — "feata: delete worktree"** (`rbalet`, `2026-10-28`, closed
`2026-11-06`). A force-delete button on "Unable to Delete Branch", for a branch
that a leftover agent worktree still held.

- Thread: no comments.
- Resolution: shipped in 1.10.0 as W20 (`83f5821`), which explains why a branch
  checked out elsewhere cannot be acted on, and W21 (`88ed629`), which adds
  worktree removal (`--force` only after a second confirmation), stale-entry
  removal, repair and prune. Gated and closed by `f983598` (`2026-11-05`), on
  the push of `main` (`2026-11-06`).
- Record: [Issue #38: remove a leftover worktree that blocks a branch](160-closed-github-issues-and-their-threads/030-issue-38-remove-a-leftover-worktree-that-blocks-a-branch.md).

**#40 — "feat(fetch): auto pull"** (`rbalet`, `2026-10-28`, resolved
`2026-12-05`). Clicking Fetch should also update the current branch.

- Thread: `cktgh` and the maintainer kept fetch and pull separate (VS Code's
  status-bar button already pulls; Fetch stays explicit and read-only); the
  reporter reopened on `2026-10-31` suggesting a setting.
- Resolution: Fetch remains strictly `git fetch`. As a small opt-in
  accommodation without altering Fetch or adding default toolbar clutter,
  `git-graph-libre.showPullButton` (default `false`) exposes a separate Pull
  button beside Fetch (`repo-pull` icon) that reuses the existing Pull Branch
  dialog and `pullBranch` action for the checked-out branch's upstream.
  Prepared on `main` (`2026-12-05`, awaiting push) with `Closes` for #40.
- Record: [Issue #40: fetch that also updates the current branch](160-closed-github-issues-and-their-threads/040-issue-40-fetch-that-also-updates-the-current-branch.md).

**#41 — "feat(modal/ux): wide selection"** (`rbalet`, `2026-10-28`, closed
`2026-11-06`). Clicking anywhere on a checkbox's row should toggle it.

- Thread: no comments. The maintainer re-answered the scope on `2026-11-05`:
  every popup, not only modal dialogs.
- Resolution: W06 (`af7ff04`) for the dialog rows, and W06F (`0c1437e`) for every
  popup. Gated and closed by `31417ec` (`2026-11-05`), on the push of `main`
  (`2026-11-06`).
- Record: [Issue #41: whole-row checkbox hit area in dialogs](160-closed-github-issues-and-their-threads/050-issue-41-whole-row-checkbox-hit-area-in-dialogs.md).

**#45 — "fix(checkout remote branch): Allow one click switch and pull when checkout on remote branch with existing local is attempted"** (`rbalet`,
`2026-11-02`, closed `2026-11-06`, label `bug`). Checking out a remote branch
whose local branch exists ended in Git's "already exists", and the suggested
name dropped path segments.

- Thread: `cktgh` confirmed the name bug; the maintainer called the rest a
  feature. The duplicate #39 was closed into it (above).
- Resolution: W05 (`659d095`) pre-fills the full branch name with
  `parseRemoteBranchName()`; W24 (`65725f7`) offers switch, switch and
  fast-forward (`--ff-only`), or another name. Gated and closed by `6f815c5`
  (`2026-11-06`), on the push of `main` the same day.
- Record: [Issue #45: checking out a remote branch whose local branch exists](160-closed-github-issues-and-their-threads/070-issue-45-checking-out-a-remote-branch-whose-local-branch-exists.md).

**#46 — "feat(tag): origine"** (`rbalet`, `2026-11-05`, closed `2026-11-06`).
Show which remotes hold a tag.

- Thread: none. The reporter opened draft PR #47 the same day, with one commit,
  `a109e9a`, which carries the closing line.
- Resolution: PR #47 was reviewed and landed as a plain merge (`a93ddc7`, Y24),
  with its later update `dc1886c` merged at `d1bc642`. Its behavior was
  refined by W26F (`43ac7e9`), W26G (`697423e`, the `repository.showTagRemotes`
  setting, default `origin`) and W26H (`d607144`, the hardened remote read).
  GitHub marked PR #47 merged on `2026-11-06` (`13:30:05Z`), and `a109e9a`'s
  line closed the issue when `main` was pushed.
- Record: [Issue #46: show which remotes hold a tag](160-closed-github-issues-and-their-threads/080-issue-46-show-which-remotes-hold-a-tag.md).

**Closed on `2026-12-13` (`v1.12.2`).**

**#67 — "feat(settings): search"** (`rbalet`, `2026-12-07`, closed
`2026-12-13`). Add search/filtering across the Settings modal's 48 Extension
settings.

- Resolution: PR #79 (`e96a4f57`), shipped in `v1.12.2`. Added a live
  case-insensitive filter in the Extension tab matching title, description,
  `configKey`, `key`, and enum values.
- Record: [Issue #67: settings search](160-closed-github-issues-and-their-threads/090-issue-67-settings-search.md).

**#68 — "fix(branch-already-exists): switch to branch is \"useless\""**
(`rbalet`, `2026-12-10`, closed `2026-12-13`, `bug`). Double-clicking a remote
branch whose local counterpart was already checked out offered no-op "Switch
to branch" as primary; also asked for silent auto fast-forward.

- Resolution: PR #77 (`ccd12979`), shipped in `v1.12.2`. Omitted the no-op
  switch and promoted fast-forward to primary when `existing === gitBranchHead`;
  declined silent auto fast-forward per the explicit-action rule.
- Record: [Issue #68: existing-local-branch dialog offers no-op switch on checked-out branch](160-closed-github-issues-and-their-threads/100-issue-68-branch-already-exists-switch-useless.md).

**#69 — "fix: wrong selection after change"** (`rbalet`, `2026-12-10`, closed
`2026-12-13`, `bug`). After double-clicking a branch to check it out, an
unrelated commit row stayed highlighted as selected.

- Resolution: PR #76 (`baa33048`), shipped in `v1.12.2`. Cleared stale commit
  row selection after branch checkout and commit context menus while preserving
  explicit multi-selection.
- Record: [Issue #69: stale commit row selection survives branch double-click](160-closed-github-issues-and-their-threads/110-issue-69-wrong-selection-after-change.md).

**Closed on `2026-12-16` (`v1.12.3`).** GitHub closed these four when the
maintainer pushed `main`. Their subsections moved here on `2026-12-22`.

**#81 — "feat: optimistic mutation"** (`rbalet`, `2026-12-14`, closed
`2026-12-16`). Stop reloading the whole page after branch changes and other
actions.

- Thread: no comments.
- Resolution: `32c8f689` and `06279aa5`, shipped in `v1.12.3`. The graph
  refreshes in place after a successful action. Optimistic client-side Git
  state was declined as unsafe.
- Record: [Issue #81: optimistic mutation / full-page reload on actions](160-closed-github-issues-and-their-threads/120-issue-81-optimistic-mutation.md).

**#82 — "style(status): hide under settings"** (`rbalet`, `2026-12-14`, closed
`2026-12-22`). Take the status strip away and show its content in Settings.

- Thread: `sznorbert07` (`2026-12-22`) reported that the strip disappears on
  scroll and makes the whole view flicker, and asked to keep it, to move it to
  Settings or to the bottom, or to make it configurable.
- Resolution: two pull requests, merged in `21728d25`, in `v1.12.4`. #107
  (`420927f5`, `14800a55`) stops the flicker for everyone: the strip and the
  stash list scroll out of view instead of folding. #104 (`d1090efe`,
  `d68bbb29`) adds `showStatusStrip` (`true`); off shows status, version and
  component details in Settings → Extension.
- Record: [Issue #82: hide status strip under settings](160-closed-github-issues-and-their-threads/125-issue-82-hide-status-under-settings.md),
  with the answer for the thread, which the maintainer has yet to post.

**#83 — "feat(worktree): delete"** (`rbalet`, `2026-12-14`, closed
`2026-12-16`). Delete a worktree that an agent left open from the graph's
right-click menu.

- Thread: no comments.
- Resolution: `4115b8b3`, shipped in `v1.12.3`. Detached worktree pills open
  their own menu, and a branch held by another linked worktree offers
  `Remove Worktree…`.
- Record: [Issue #83: delete worktree from graph right-click menu](160-closed-github-issues-and-their-threads/130-issue-83-worktree-delete-context-menu.md).

**#84 — "feat(tag): push to remote"** (`rbalet`, `2026-12-14`, closed
`2026-12-16`). Push a new tag to remotes directly from the Add Tag dialog.

- Thread: no comments on the issue. The reporter opened PR #86 the same day
  and closed it on `2026-12-16`, after the maintainer had explained the plan.
- Resolution: PR #86's commit `93dffeb7` was merged unchanged and put behind
  `dialog.addTag.showPushTargets` (`false`) by `f74eee3e`, shipped in
  `v1.12.3`. GitHub shows the pull request as closed, not merged.
- Record: [Issue #84: push tag to remote on creation (and PR #86)](160-closed-github-issues-and-their-threads/140-issue-84-push-tag-on-creation.md).

**#85 — "feat(tag): auto name"** (`rbalet`, `2026-12-14`, closed
`2026-12-16`). Pre-fill the name of a new tag by counting up from the previous
one.

- Thread: no comments.
- Resolution: `a0932fca`, shipped in `v1.12.3` behind
  `dialog.addTag.autoIncrementName` (`false`).
- Record: [Issue #85: auto-increment tag name in Add Tag](160-closed-github-issues-and-their-threads/150-issue-85-tag-auto-name.md).

**#97 — "style(worktree): color"** (`rbalet`, `2026-12-17`, closed
`2026-12-22`). The folder segment on a branch that is checked out in another
worktree stays blue instead of taking the branch's color.

- Thread: no comments.
- Resolution: pull request #105 (`321eda92`), merged in `21728d25`, shipped in
  `v1.12.4`. The segment uses the lane color with a 1px divider.
- Record: [Issue #97: worktree segment color on branch badges](160-closed-github-issues-and-their-threads/160-issue-97-worktree-segment-color.md).

**Closed on `2026-12-24` (`v1.13.0`).** All three were opened by `sznorbert07`,
who also wrote the pull requests.

**#110 — "Make parent hashes in the commit details view clickable, to jump to the
parent commit"** (`2026-12-23`). Resolution: PR #119. Record:
[Issue #110: clickable parent hashes in commit details](160-closed-github-issues-and-their-threads/170-issue-110-clickable-parent-hashes.md).

**#111 — "Opening commit details shrinks the Description column and leaves an
empty strip on the right"** (`2026-12-23`, `bug`). Resolution: PR #112. Record:
[Issue #111: opening commit details shrinks Description column](160-closed-github-issues-and-their-threads/180-issue-111-details-shrinks-description-column.md).

**#114 — "fix(toolbar): commits show through a thin gap above the column headers
at some zoom levels"** (`2026-12-23`, `bug`). Resolution: PR #115. Record:
[Issue #114: thin see-through gap above column headers at fractional zoom](160-closed-github-issues-and-their-threads/190-issue-114-toolbar-sticky-header-gap.md).

**#174 — "feat: docs"** (`rbalet`, `2026-12-29`, `enhancement`). The reporter found
**Issue Linking** in the settings and no explanation of it anywhere. They asked for
linked documentation, AI-generated if need be, to search for a feature.

- Thread: the maintainer (`2026-12-29`) agreed to work on it.
- Resolution: the website of the `website` branch, whose pull request closes the
  issue: a guide to issue linking, and pages with every feature, setting and
  command, with a search. The README links to it. It goes online with the next
  stable release, after the maintainer's one-time setup.
- Not built: links from the extension's own settings to the pages.
- Record: Website (Reference).
