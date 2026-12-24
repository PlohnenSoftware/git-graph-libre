---
summary: >-
  Memorandum (`2026-12-24`) on all 28 issues of the parent fork
  `asispts/neo-git-graph`, 18 open and 10 closed: does each one affect us, is
  it solved here, and is it worth doing. 16 need nothing here, 3 are weak
  ideas, and 9 leave work, led by a `git.path` bug that stops our activation.
  Decided by the maintainer the same day: the work is written down as slices PF1
  to PF10 (Ongoing work). Nothing is built yet.
---

# Parent fork issues (`2026-12-24`)

The maintainer asked for a memorandum on
[the issues of our parent fork](https://github.com/asispts/neo-git-graph/issues):
does each one affect us, does it make sense, do we already have it, and what do
we think of it. All 28 were read with their comments and checked against `main`
at `0a8ffe11` (1.13.0). No code was changed.

**Decided (maintainer, `2026-12-24`).** Everything in the list below is accepted,
the optional parts included. So are three ideas from further down: color by type
(#86), a whole comparison in one editor (#8) and a test for `\r` (#80). Our avatars
stay (#84). The work, the decisions and the choices still open are in "Slices from
the parent fork's issues (`2026-12-24`)" (Ongoing work). The slices are what to
build from, and this memorandum is the background.

**Issue numbers here are upstream's.** Ours are written "our #120".

## Worth doing, in this order

1. **Accept every valid `git.path` (#89).** Slice PF1. A bug in ours too, and
   the worst one in this list: some paths stop the extension from starting.
   Small.
2. **Badges that hide the commit message (#64).** This is our #120, already
   decided, and `sznorbert07` will do it after the holidays. Nothing to add.
3. **Find repositories in subfolders by default (#85, #10).** Slice PF2. Medium.
4. **Show old file versions in the right encoding (#57).** Slice PF3. Medium.
   Closes the encoding item of Phase 10.
5. **Add Keep to the reset dialogs (#60).** Slice PF4. Small.
6. **Wildcards in the dropdown filter (#61).** Slice PF5. Tiny.
7. **Selected branches first in the dropdown (#87).** Slice PF6. Small.
8. **Markdown in commit details (#53).** Slice PF10, after everything else.
   Already open in Phase 10, and only as an opt-in.

## All 28 at a glance

| Issue | State there | Here | Does it have a point? | To do |
| --- | --- | --- | --- | --- |
| [#8](https://github.com/asispts/neo-git-graph/issues/8) select several commits, compare them | Open | Solved | Yes | One idea: PF8 |
| [#9](https://github.com/asispts/neo-git-graph/issues/9) some tags don't show | Open | Not affected | Yes, if real; never reproduced | Nothing |
| [#10](https://github.com/asispts/neo-git-graph/issues/10) can't switch to submodules | Open | Submodules solved, **nested repositories not** | Yes | PF2 |
| [#11](https://github.com/asispts/neo-git-graph/issues/11) stashes | Open | Solved | Yes | Nothing |
| [#14](https://github.com/asispts/neo-git-graph/issues/14) message at every start | Closed | Not affected | Yes | Nothing |
| [#32](https://github.com/asispts/neo-git-graph/issues/32) graph colors from the theme | Closed | Missing | Weak | Nothing |
| [#34](https://github.com/asispts/neo-git-graph/issues/34) translations | Closed | Solved | Yes | Nothing |
| [#40](https://github.com/asispts/neo-git-graph/issues/40) a language setting | Closed | Missing, on purpose | Weak | Nothing |
| [#50](https://github.com/asispts/neo-git-graph/issues/50) no button to open the graph | Closed | Solved | Yes | Nothing |
| [#51](https://github.com/asispts/neo-git-graph/issues/51) the browser's menu covers ours | Closed | Not affected | Yes | Nothing |
| [#52](https://github.com/asispts/neo-git-graph/issues/52) stashes, duplicate of #11 | Closed | Solved | Yes | Nothing |
| [#53](https://github.com/asispts/neo-git-graph/issues/53) Markdown in commit messages | Open | **Missing** | Half | PF10, opt-in |
| [#55](https://github.com/asispts/neo-git-graph/issues/55) toolbar layout breaks | Closed | Not affected | Yes | Nothing |
| [#57](https://github.com/asispts/neo-git-graph/issues/57) diffs ignore `files.encoding` | Open | **Affected** | Yes | PF3 |
| [#59](https://github.com/asispts/neo-git-graph/issues/59) search | Open | Solved | Yes | Nothing |
| [#60](https://github.com/asispts/neo-git-graph/issues/60) `git reset --keep` | Open | **Missing** | Yes | PF4 |
| [#61](https://github.com/asispts/neo-git-graph/issues/61) globs in the branch list | Open | Mostly solved, **small gap** | Yes | PF5 |
| [#62](https://github.com/asispts/neo-git-graph/issues/62) checked-out branch in bold | Closed | Decided otherwise | A matter of taste | Nothing |
| [#63](https://github.com/asispts/neo-git-graph/issues/63) rebase from the graph | Open | Solved | Yes | Nothing |
| [#64](https://github.com/asispts/neo-git-graph/issues/64) long branch names hide the message | Closed | **Affected** (our #120) | Yes | Planned |
| [#80](https://github.com/asispts/neo-git-graph/issues/80) `\r` in a message hides later commits | Open | Not affected | Yes | A test: PF7 |
| [#82](https://github.com/asispts/neo-git-graph/issues/82) graph lines run over the text | Open | Not affected | Yes | Nothing |
| [#84](https://github.com/asispts/neo-git-graph/issues/84) avatars | Open | Solved | Yes | Nothing; ours stay |
| [#85](https://github.com/asispts/neo-git-graph/issues/85) folder full of repositories | Open | **Affected** | Yes | PF2 |
| [#86](https://github.com/asispts/neo-git-graph/issues/86) avatars and colored messages from a fork | Open | Avatars solved, open row already colored | Weak | One idea: PF9 |
| [#87](https://github.com/asispts/neo-git-graph/issues/87) remotes of selected branches first | Open | Mostly solved, **small gap** | Half | PF6 |
| [#88](https://github.com/asispts/neo-git-graph/issues/88) reopen the tab after a restart | Open | Solved | Yes | Nothing |
| [#89](https://github.com/asispts/neo-git-graph/issues/89) `git.path` breaks repository detection | Open | **Affected** | Yes, with the wrong diagnosis | PF1, first |

## The nine that leave work

### #89: a custom `git.path` breaks repository detection

**Has a real point, but the report explains it wrongly.** The reporter had AI
help, and says that simple-git passes the path on as a `-c` option. It does not:
simple-git 3.36.0, the version upstream locks, runs the path as the command. The
attached patch ignores `git.path`, which breaks everyone who needs it. What
does fail is simple-git's check of the path: theirs refuses even a space, as in
`C:/Program Files/Git/cmd/git.exe`.

**Ours is affected too.** simple-git 4.3.0 takes spaces, but three kinds of
value still fail:

- **A path with characters other than ASCII letters, digits, single spaces and
  `. _ ~ -`**, such as `C:/Program Files (x86)/Git/cmd/git.exe`, or one inside a
  user folder like `C:/Users/Jozé`. simple-git throws in `gitClientFactory()`,
  and nothing around that call in `activate()` catches it. Our real `activate()`,
  run with such a path, registers 0 of its 24 commands, so neither the graph nor
  the startup screen can open.
- **An empty value**, which VS Code reads as "not set". `config.gitPath()` only
  replaces `null`, so `""` reaches simple-git, which throws in that same call.
- **A list of paths**, which VS Code allows for `git.path`; it uses the first
  one that works. `config.gitPath()` passes the list on as if it were one path.
  With two paths, the second becomes Git's first argument, so every check fails
  and no repository is found. An empty list, or three and more paths, make
  simple-git throw, and then nothing starts either.

**The same call has a second problem, found while writing the slice.** It also
gets the repository used last. If that folder is gone, simple-git throws, and the
extension doesn't start in that workspace, whatever `git.path` says. PF1 fixes
both and holds the table of all cases.

**Fix:**

- Treat an empty value as not set. Resolve a list to its first working path, and
  fall back to `git` when none works. VS Code does much the same, so its own Git
  keeps working where we fail.
- Pass `unsafe: { allowUnsafeCustomBinary: true }` in `createSimpleGit()`. Both
  example paths work with it. It is safe here: `git.path` is a machine setting,
  so a repository can't set it, and VS Code runs the same program itself.
- Let `activate()` survive a bad path and show the startup screen.
- Add a test for each case. There is none today.

### #64: long branch names hide the commit message

**Has a point, and it is our #120.** Rendered 1000 px wide, a commit with two
long branch names shows only "…": no badge and no message. The maintainer
accepted our #120 on `2026-12-24` and chose the design (Open GitHub issues).
Upstream's fix, `8a63e399`, caps the badges at half the column, much like the
option A that the maintainer turned down, so there is nothing to port. "Upstream
review, second pass" listed that commit as something we already had. That was
wrong and is corrected there.

### #85 and #10: repositories in subfolders and inside each other

**#85 has a point.** Opening a folder full of repositories gives an error
instead of a choice. Ours finds none either, because `maxDepthOfRepoSearch` is
0 by default. We recover better: the startup screen has a **Search depth** field,
searches again and remembers the value for the workspace. But VS Code's own Git
looks one level down by default (`git.repositoryScanMaxDepth` is 1), so Source
Control lists repositories that our graph says aren't there. One of our own users
asked for this in our #7 (`2026-09-20`). It was closed with PR #9, which fixed a
different bug, so a folder of repositories still isn't searched by default.

**#10 is solved for submodules**, since 1.4.2. One comment asks for the same
with an ordinary repository inside another one. A scan never finds that, at any
depth (tried 0, 1, 2 and 5): once a folder is a repository, only its submodules
are looked at. **Add Git Graph Repository** works around it.

**Fix both together** in `searchDirectoryForRepos()`
(`src/backend/utils/repoSearch.ts`):

- Make the default depth 1, and skip `node_modules`, as VS Code does.
- Look for a `.git` entry before starting Git. Today every folder costs a Git
  process: 200 folders took 2.4 s at depth 1, and 70 ms with that check first.
  Bare repositories have no `.git`, but we don't open those today either.
- Keep looking below a repository while there is depth left. The
  `view.submoduleRepo` telemetry then counts such repositories as submodules, as
  it already does for those added by hand, so adjust it in the same change.

### #57: diffs ignore the file's encoding

**Has a point.** With both backends, a Shift-JIS script and a Latin-1 text file
come out with "�" in place of their characters. `DiffDocProvider` gives VS Code
finished text that was always read as UTF-8, so VS Code never gets to apply
`files.encoding`, neither the global value nor one for a single language. The GGL
Diff tab, going by its code, calls such a file binary.

**Fix:** give VS Code the raw bytes through a read-only file system provider, as
its own Git extension does. VS Code then decodes them by the user's settings.
That is better than the "file encoding setting" still open in Phase 10, because
it needs no setting. For the GGL Diff tab, `vscode.workspace.decode()` would do
the same, but it came with VS Code 1.100 and we support 1.98. Neither was tried.
PF3 also covers a bug found on the way: the diff of a file with `#` in its path is
empty.

### #60: `git reset --keep`

**Has a point, and we lack it.** Our dialogs offer Soft, Mixed and Hard. Only
Hard also moves the files to the other commit, and it throws away every
uncommitted change. `--keep` moves them too but keeps those changes. If a changed
file is in the way, Git refuses and changes nothing. Checked with Git 2.56.1;
staged changes come out unstaged.

This is the safe version of what many people use Hard for, so it needs no
setting. **To do:** add it to `GitResetMode`, to the dialogs of the graph and the
Reflog tab, to the Reflog tab's check of the value, and to all five languages.
Git's refusal must reach the user in words they understand. `--merge`, which the
reporter advises against, isn't worth adding.

### #61: globs in the branch list

**Has a point, and we mostly have it.** `customBranchGlobPatterns` puts
`users/timmmm/*` in the Branches dropdown, `repository.hideBranches` hides by
pattern, and typing `users/timmmm/` and pressing Enter selects every match. But
typing `users/timmmm/*`, the obvious first try, finds nothing, because the
filter takes the star literally. **To do:** let `optionMatchesFilter()` in
`src/webview/dropdown.ts` read `*` and `?` as wildcards. A few lines and a test.

### #87: remotes of the selected branches first

**Has half a point.** The reporter has about 5,000 branches and wants a branch
together with its remote ones. Here, typing the name and pressing Enter selects
them all at once. We don't move selected entries to the top, though, so in a
list that long they are hard to find again. That part is worth doing for
everyone. The four-part order that the issue describes, behind a setting, is too
much for what it gives.

### #53: Markdown in commit messages

**Has half a point.** Commit bodies are often lists (ours hold 860 lines that are
list items or headings), so formatting would help in commit details. In the rows
it wouldn't: 15 of our 2,206 subjects contain a backtick. Commit messages also
aren't written as Markdown: `__init__` would turn bold, and `src/*.ts lib/*.ts`
would lose its stars. So: commit details only, after everything above, and off by
default. The reporter wants it on, with a setting that turns it off.

## Solved, or not a problem here

- **#8, select and compare commits.** Ctrl/Cmd-click and Shift-click select,
  **Compare Selected Commits** compares two, and **Compare With…** takes any
  branch, tag or SHA. One idea in the thread is worth a thought: open a whole
  comparison in VS Code's multi-file diff editor. Its command, `vscode.changes`,
  exists in 1.98, and we don't use it anywhere. Accepted, slice PF8.
- **#9, some tags don't show.** Tags such as `Some/Label` and
  `ci/build/2026.12.24` all show here, loose or packed, on a branch or off it,
  with both backends.
- **#11 and #52, stashes.** A list, rows in the graph, and apply, pop, drop and
  create branch, all on by default. One comment calls them clutter:
  `repository.showStashes` hides them.
- **#14, a message at every start.** We show none. The nearest thing is our
  telemetry question, which on purpose comes back until it is answered.
- **#34, translations.** English, Dutch, Polish, and Simplified and Traditional
  Chinese.
- **#50, no button.** We have one in the status bar and one in the Source Control
  title. A comment suggested the editor's tab strip, then agreed that Source
  Control is the better place.
- **#51, the browser's menu covers ours.** The context menus of the graph, the
  Reflog tab and the Blame tab all suppress it first.
- **#55, toolbar layout.** At widths from 492 to 1876 px, no control overlaps
  another or leaves the window.
- **#59, search.** Ctrl/Cmd+F or the toolbar, through the whole history.
- **#62, checked-out branch in bold.** The maintainer rejected bold labels on
  `2026-08-25`. The branch has a colored border, and
  `repository.boldCheckedOutCommit` makes the message bold. Don't propose it
  again.
- **#63, rebase from the graph.** **Rebase current branch here…** on commits and
  branches, plain or interactive.
- **#80, `\r` in a message.** Both backends still show every commit, but no test
  covers it. Slice PF7 adds one. The thread links to the source of post-MIT Git
  Graph. Don't open that link (Licensing).
- **#82, lines over the text.** Upstream's lines overlap until a column is
  resized. Ours don't: with nine branches side by side and no column ever
  resized, the text starts after the graph.
- **#84, avatars.** `fetchAvatars`, off by default because it asks others about
  the authors: GitLab gets the email address, GitHub a commit ID, and Gravatar,
  the fallback, a hash of the address. Upstream dropped avatars and is now
  asked to bring them back. "Upstream review, second pass" left the maintainer
  the question of whether to drop ours. Decided on `2026-12-24`: they stay.
- **#88, reopen the tab.** `restoreTabOnStartup`, on by default.

## Not worth doing

- **#32, graph colors from the theme.** Theme authors would have to define a
  dozen colors for one extension, and hardly any will. Upstream refused for the
  same reason. If we ever want this, let `graphColors`, which takes fixed colors
  only, accept the ones VS Code's own graph has (`scmGraph.foreground1` to `5`).
- **#40, a language setting.** The reporter got no Chinese in Trae, an editor
  built on VS Code. Mostly that was because upstream hadn't released its Chinese
  yet. An extension should follow the editor's language. Ours can be switched for
  one session, and on purpose that isn't saved ("Temporary language switcher").
  Think again if users of such an editor come to us.
- **#86, avatars and colored commit messages from a fork.** We have avatars.
  Their messages aren't colored: neither the GIF in the issue nor the code of
  their latest release, 1.4.0, colors any message text. The row under the mouse
  glows in its branch color, inside the graph column only, and the open row gets
  a stronger glow and a purple frame. Our open row already takes its branch
  color, so there is nothing to port.
  - **One idea, accepted by the maintainer (slice PF9):** color only
    the type word (`feat`, `fix`, `docs`), with the colors that the Reflog tab
    uses for its actions (`--ngg-reflog-kind-*`). 1,933 of our 2,208 subjects
    start with such a word, and 129 of upstream's 233. It needs a setting, off by
    default. The place is `renderCommitRow()` in `src/webview/main.ts`.
  - **Don't color the whole message by branch.** Text this small needs a contrast
    of 4.5:1. On a dark background (`#1f1f1f`) none of our 12 default branch
    colors reaches it, and on white only five do.
  - **The fork is now a product of its own**, F-GitGraph: MIT, 150 commits ahead
    of upstream, with an engine in F#, on the VS Code Marketplace since
    `2026-10-06`. None of our license markers is in its code. It asks Gravatar or
    GitHub for the picture of every author it shows, and its `fetchAvatars`
    setting no longer turns that off. Its README describes staging parts of a
    file and interactive rebase, but its code has neither yet.

## Upstream itself

`upstream/main` is at `f8ed5df0` (`2026-09-08`), and `v0.6.0` (`2026-08-25`) is
the last release. Upstream's README says that it takes few outside pull requests
while the project is being rebuilt, so don't wait for fixes from there.

The license check from Mission came back clean: every marker returned 0, and
their `LICENSE` is still MIT. Six commits have landed since the last one reviewed,
`86be522`. This memorandum doesn't review them, so the next upstream review still
starts at `86be522`.

## How it was checked

- **Run with our own code, on Windows with Git 2.56.1:** #9, #10, #57, #61, #80,
  #85, #87 and #89 on throwaway repositories, on both backends where they differ.
  For #89 the real `activate()` ran against a stand-in for the `vscode` module;
  for the empty value, only `gitClientFactory()`.
- **Rendered with the real webview in headless Edge:** #55, #64, #82 and #84.
- **Only Git's part tried:** #60.
- **Read in the code, not run:** everything else, #51 included. F-GitGraph's
  code was read at `ab72d92` and never run.
- **Not done:** nothing was tried in a running VS Code, on macOS or on Linux.
