# Changelog

All notable changes to this extension are documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

### Added

- **A Worktree Board.** **Show Worktree Board** opens a tab with one row per
  worktree: branch, local changes, ahead and behind, last commit or checkout,
  a stopped operation, and which worktrees change the same files or likely the
  same lines. It only reads.
- **A `ggl` command for coding agents (first step).** `ggl brief` reports a
  repository's branch, upstream, changed files, running operation, stashes,
  worktrees and last commits as text or JSON, without VS Code and without
  writing anything. It reads only repositories you allowed with `ggl trust`.
  See **Command line for coding agents** in the README.
- **Set up `ggl` from VS Code.** Turn on `git-graph-libre.agentTools.enabled`
  (off by default) and `ggl` is on the path of new VS Code terminals, and VS
  Code's agents are offered its read-only MCP server. **Set Up Agent Tools**
  lets you tick the repositories of your workspace that `ggl` may read, and
  shows what to copy for agents in other terminals.
- **Ready-made instructions for coding agents.** **Write Agent Instructions**
  adds a short section about `ggl` to `AGENTS.md` or a skill file, after showing
  you the change. `ggl instructions` prints the same text.
- **An MCP server and batches for coding agents.** `ggl mcp` offers `brief` and
  the new `batch` to agents that speak the Model Context Protocol. `batch` asks
  up to 10 questions about one repository at once, and one that fails leaves the
  others answered.
- **Size-limited `diff` and `show` for coding agents.** `ggl diff` and
  `ggl show` list changed files with their line counts first, then give one
  file's hunks a page at a time, holding lock and generated files back and
  marking blocks that likely only moved.
- **Conflict details for coding agents.** `ggl conflict-packet` describes a
  stopped merge, rebase, cherry-pick or revert: the conflicted files, both sides
  by branch and commit, the commits behind each, file contents on request and
  the commands that continue or abort. It only reads.
- **Conflict check for coding agents.** `ggl conflicts` says whether a merge,
  cherry-pick or rebase would conflict, and in which files, before it is run.
  It looks at commits only and changes nothing in the repository.
- **Ancestry and contribution for coding agents.** `ggl ancestry` says whether
  a commit or branch is in a target, also when it was rebased, cherry-picked or
  squashed, and which branches and tags hold it. `ggl contribution` shows what
  it would still add. An answer that isn't certain says "likely" or "unknown".
- **A safety check for coding agents.** `ggl check` says what speaks against a
  commit, push, reset or rebase before it is run: work that would be lost,
  staged lines that differ from the file on disk, or a rule of your own. Rules
  come from a `.ggl-policy.json` in the repository, such as protected branches
  and no forced pushes. You accept them with `ggl policy accept`, and after that
  changing or removing the file doesn't loosen them; `ggl policy revoke` takes
  that back. They bind only `ggl`, not Git itself. See **Safety policy** in the
  README.
- **Handoff packages for coding agents.** `ggl handoff --purpose <text>` prints
  what the next agent or person needs: your purpose, the base, the commits and
  files since it, unfinished work and whether the base would conflict. It says
  what likely exists only on this machine, including a stopped rebase's branch
  and work put aside by autostash, and writes nothing.
- **Overlap warnings for coding agents.** `ggl overlap` tells which other
  worktrees, and which branches you name, change the same files as this
  worktree, uncommitted work included, and whether the changed lines likely
  overlap. It only reads.
- **"What changed since my last call" for coding agents.** `ggl changes` lists
  the refs, commits and files that changed since the caller last asked, and of
  the uncommitted work only the new, changed and gone parts.
- **History search and "why is this line here" for coding agents.** `ggl search`
  finds the commits that added or removed a text, the lines of one revision that
  hold it, or the commits of a file through its renames. `ggl why` gives the
  commits behind lines of a file, with their messages, and says when a line
  likely moved there from somewhere else. Both only read.
- **`ggl` can find an open VS Code window.** `ggl window status` tells whether a
  window has the repository open. While `git-graph-libre.agentTools.enabled` is
  on, each window with a trusted workspace listens on a pipe or socket of this
  computer, protected by a random token, and answers only about repositories
  you trusted. See **Reach an open window** in the README for what that
  protects against and what not.
- **An agent can propose a rebase for you to confirm.** `ggl propose-rebase`
  sends a plan (every commit after a base, with `pick`, `reword`, `edit`,
  `squash`, `fixup` or `drop`; the list can also come from a file or from
  standard input, and a merge commit can only be dropped) to the open window
  that has the worktree open, where the Interactive Rebase editor shows it as
  an agent's proposal, with its worktree. Nothing runs until you click
  **Start Rebase**, and the window checks HEAD, the branch, the base and the
  upstream again at that click: a plan made for another state is refused and
  starts nothing. A second proposal while one is open, or while any other
  dialog is open, is refused too. `ggl window proposal --id` says what became
  of a plan. Showing one runs no program of the repository: its conflict
  prediction writes only to a temporary folder and is unavailable where a
  merge driver is configured. The setting's description and the setup question
  now say that `ggl` can reach open windows in this way.
- **Checkpoints.** **Save Checkpoint** keeps a worktree's staged, unstaged and
  untracked work without changing a file, and **Restore Checkpoint** puts it
  back byte for byte, after saving what is there now. **Delete Checkpoint**
  removes one. Ignored files are not saved, and what can't be kept exactly is
  refused. A coding agent can list checkpoints with `ggl checkpoint` and ask you
  to save or restore one; only your click does it. Checkpoints are refs below
  `refs/ggl/checkpoints/`, which no graph, search or statistics shows, and which
  only `git push --mirror` would publish, with files that were never committed.
  They never expire, unless a safety policy that you accepted and that is still
  in the worktree sets an age with `expireCheckpointsAfterDays`;
  `forbidCheckpoints` in it keeps agents from asking. See **Checkpoints** in the
  README.
- **An agent can propose a commit for you to confirm.** `ggl propose-commit`
  sends a commit (its message and exact hunks against HEAD; both can also come
  from files or from standard input) to the open window that has the worktree
  open, where a dialog shows the message, which you can change, and Git's own
  diff of the tree the hunks make in full, symbolic links and executable files
  named as such. Nothing is committed until you click **Commit**, and the
  window checks HEAD, the branch, the files in HEAD, your staged work and your
  safety policy again at that click: a commit made for another state, one whose
  hunks no longer apply, or one whose files already hold work you staged is
  refused and commits nothing. It is an ordinary `git commit`, so your hooks
  and signing run as for your own, and a warning names anything in it that
  differs from what was shown. What you have staged in other files stays
  staged; in a repository with commit hooks, commit or unstage it first,
  because the commit is refused beside it.
  `ggl window proposal --id` says what became of it, with the new commit's ID
  once it is done.
- **Lost work finder for coding agents.** `ggl lost` lists stashes, dropped
  ones too, and commits that no branch, tag or other ref holds any more, such as
  reset-away and amended ones, filtered by path, message or time, each with the
  command that brings it back. It only reads.

## [1.15.2] - 2026-12-31

### Added

- **Deep Search tab.** **Search full history** in the Find box now opens an
  editor tab with a search over the whole history. It finds commits by message,
  author or hash, loads the results page by page, and can be canceled.
  **Include hidden commits** adds reflog commits, unreachable commits and
  commits held only by other refs; it starts ticked when the graph shows any of
  these. They are highlighted, and each says which kind it is. **Only hidden**
  without a search text lists all of them. Right-click a
  result to create a branch or tag, check it out, copy its hash, show it in the
  graph, or reset the current branch to it.
- **Commits held only by other refs.** The new setting
  `repository.includeOtherRefs`, **Show commits held only by other refs**,
  draws the commits that only a ref outside branches, tags and the
  remote-tracking branches of a configured remote holds on to, such as a tool's
  backup under `refs/original/*`. **Show all hidden commits** draws them too.
  Each one is labeled with that ref, marked with a bookmark and a dashed border
  so it reads as no branch or tag. Its menu creates a branch at the commit,
  compares it, copies the full ref name, or deletes the ref. **Delete Ref…**
  removes it in your repository only, and says that commits only this ref holds
  can be lost.

- **Subversion repositories.** `git svn` configures no Git remote, so its
  branches are other refs. The extension notices such a repository and offers,
  once, to show them, and warns before deleting one of those branches that
  `git svn fetch` may not bring it back.
- **Documentation website.**
  [git-graph-libre.plohnensoftware.download](https://git-graph-libre.plohnensoftware.download)
  lists every feature, setting and command, with a search, and explains how to
  set up issue linking. It follows the stable releases
  ([#174](https://github.com/PlohnenSoftware/git-graph-libre/issues/174)).

### Changed

- The settings are now named **Show reflog commits**, **Show commits held only
  by other refs** and **Show all hidden commits** (the former **Include
  unreachable commits**, which keeps its key `includeUnreachableCommits`). The
  last one shows all three kinds of hidden commits.
- **Remote-tracking branches without a remote are now other refs.** When no
  remote `<x>` is configured, a `refs/remotes/<x>/…` ref, such as
  `refs/remotes/pr/172`, is no longer taken for a remote branch. The graph hides
  it, and the commits that only it holds, and the Branches dropdown does not list
  it. To see it, turn on **Show commits held only by other refs** (or **Show all
  hidden commits**): it then reads `remotes/pr/172` and has the badge and the
  menu of any other ref.
- The Rust engine now serves graph loads with **Include reflog** and
  **Include unreachable commits** on.
- **Full history search has its own tab.** The results used to be a dialog that
  stopped at 50 matches. The history button now also works with an empty Find
  box, and the **Search Git Graph Commits** command opens the tab directly.
- **Rust engine and dependencies.** The Rust engine is now `2.0.5` (built on
  updated `gitoxide` `fed0e3ff` and `wasm-bindgen` `0.2.131`), serving hidden
  commits and Deep Search natively.

### Removed

- **Scan for Lost Commits… in the Reflog tab.** The Deep Search tab replaces it:
  tick **Only hidden**. The list has the whole window and can be
  searched. It now also includes the commits that only the reflog holds, and
  says so on each.

### Fixed

- **Toolbar padding when the status strip scrolls away.** Once the status strip
  scrolled out of view, the toolbar's dropdowns sat only 4px below the top edge
  of the panel and looked clipped. The toolbar now keeps even 8px padding above
  and below its controls.
- A stash whose base is on no branch is drawn.
- A stash commit that a branch holds is drawn once.
- A damaged unreachable commit no longer empties the graph.
- **Follow First Parent Only** lists a merge before its other parents.
- **Remote-tracking branches without a remote.** A badge such as `pr/172`, from
  a pull request head fetched into `refs/remotes/pr/`, was taken for a branch
  of a remote called `pr`, so deleting it failed with "'pr' does not appear to
  be a git repository". When no configured remote has that name, the menu no
  longer offers **Delete Remote Branch…**, **Pull Branch…** and **Fetch into
  local branch…**. **Delete Ref…** removes the ref in your repository and touches
  nothing on a server
  ([#175](https://github.com/PlohnenSoftware/git-graph-libre/issues/175)).

## [1.15.1] - 2026-12-30

### Fixed

- **Arrows of the selection fields.** The arrow of a selection field in the
  settings, the dialogs, the interactive rebase editor, and the Blame and Reflog
  tabs now points up while its list is open, as it does in the Branches, Authors
  and Tags dropdowns. It no longer overlaps a long value.
- **Dropdown arrows in high contrast.** With a Windows contrast theme on, the
  arrows of the Branches, Authors and Tags dropdowns were solid boxes. They are
  arrows again.
- **Branch and tag badges that don't fit.** When a commit had more badges than
  the Description column has room for, its message disappeared and the empty
  space beside the badges ignored clicks. The badges that don't fit now collapse
  into **+N**, and the message keeps its place. Click **+N** to see the others,
  with the same menus and double-click checkout. The checked-out branch stays
  visible longest, then local branches, remote branches, worktree HEADs and
  tags. The first badge always stays; if it is wider than the column, its name
  is cut. Set `git-graph-libre.repository.refBadgeOverflow` to `inOrder` to keep
  the first badges instead, or to `off` for a plain "…" without a button.
  Thanks to @sznorbert07
  ([#120](https://github.com/PlohnenSoftware/git-graph-libre/issues/120)).
- **Typing in dialogs opened with the mouse.** A dialog that starts with a text
  field, such as **Edit** under Issue Linking, now puts the caret in that field.
  Before, the focus stayed on the button, so you had to click the field first.
- **Enter in dialogs opened with the mouse.** After clicking **Fetch**, **Pull**
  or another button, pressing Enter did not confirm the dialog, because the
  button behind it still had the keyboard focus. Enter now confirms, and the
  focus returns to the button when the dialog closes.
- **Issue linking keeps what you enter.** If the issue pattern or URL template is
  wrong, the dialog now stays open with your text and says why. Before, it closed
  and dropped what you typed. The pull request dialog does the same.
- **Settings saved after switching tabs.** The repository name, issue linking and
  pull request settings are now applied if you leave the graph tab and come back
  while their dialog is open. Before, the old value stayed on screen and could
  replace the new one at the next change.

## [1.15.0] - 2026-12-28

### Added

- **Conflicts before a rebase.** The **Rebase** dialog now says whether the
  rebase is likely to conflict, at which commit and in which files (Git 2.45 or
  newer). It is a prediction and only informs: the Rebase button always works.
- **Names from the mailmap.** Turn on `git-graph-libre.repository.useMailmap`
  to show people's names and email addresses as the repository's `.mailmap`
  says, in the graph, the commit details and comparisons, the author filter and
  Find. Pictures follow the shown address. It reads the same sources as Git
  (`.mailmap`, `mailmap.blob`, `mailmap.file`, and the committed `.mailmap` of
  a bare repository). Off by default. The Blame and Reflog tabs are not changed.
  Find it in **Settings → Extension**.
- **Repository order.** `git-graph-libre.repository.order` sets the order of the
  repository list: by full path (`path`, the default and the order until now), by
  the name the list shows (`name`), or with the repository you opened last first
  (`lastUsed`). Worktrees and nested repositories stay below their repository.
  Find it in **Settings → Extension**.
- **Choose the branches that the graph starts with.** In a repository's
  settings, **Branches shown on load** can follow the extension setting (the
  default), show all branches, or show the branches you name, such as
  `main, origin/main`, with the checked-out branch if you like. It applies when
  you first open the repository in the graph. What you pick in the Branches
  dropdown afterwards stays, also when you switch to another repository and
  back. A name that doesn't exist is skipped, and if none exists, all branches
  are shown. It is part of the exported repository configuration.
- **SHA-256 repositories in the Rust engine.** Repositories created with
  `git init --object-format=sha256` are now read by the built-in engine like
  SHA-1 repositories: the graph, commit details and comparisons, Find by hash
  or text, the Reflog tab, worktrees, blame, and Prune Merged Branches all run
  in process instead of going through the Git command line, and the
  engine-only Statistics tab works there too. A repository whose format the
  engine cannot read is now handed to Git as unsupported instead of being
  reported as no repository at all.

### Changed

- **Worktrees with relative paths.** With Git's `worktree.useRelativePaths`
  (Git 2.48 or newer), the built-in Rust engine now lists the worktrees itself
  instead of handing every list to the Git CLI. The worktree commands, the
  interactive rebase and the uncommitted changes of another worktree now ask the
  engine for that list too.
- **Reflogs with commits that are gone.** A reflog that names a commit Git has
  already cleaned up is now read by the built-in Rust engine, which leaves that
  entry out and keeps the numbers of the others. Before, one such commit sent
  every page of that reflog to the Git CLI. A partial clone still goes to Git,
  which can fetch such a commit.
- **Blame reads more files itself.** The Rust engine (`2.0.4`) now also answers
  for files with `-diff` or `binary` in `.gitattributes`, files that had binary
  content in an older version, and files that were a symlink or a submodule
  earlier. They used to go through the slower Git command line.
- **Blame past large renames is faster.** For a file that was renamed in a commit
  with hundreds of other added and deleted files, the engine now looks for the
  old name of that file only.
- **Dependencies.** The Rust engine (`2.0.4`) moves to gitoxide `03a94632`, which
  brings a newer library for decompressing Git objects. Contributors now build
  with pnpm 12.31.0, which fixes a security problem in pnpm itself.

### Fixed

- **Blame with Git 2.98.** Git 2.98 applies a repository's
  `.git-blame-ignore-revs` without being asked, so turning the file off in the
  Blame tab changed nothing. Off now means off.
- **Conflict prediction on Git 2.40 to 2.44.** The interactive rebase editor
  needs Git 2.45 for its prediction. On these older versions it now says so,
  where it used to try and fail.
- **Blame after a merge that joins renamed files into one.** When a merged
  file's lines last changed in one commit under two different file names,
  engine blame could credit some of those lines to the wrong commit. It now
  follows each name on its own, as `git blame` does.
- **Blame across renames.** Engine blame could stop at a rename, or follow the
  wrong file, when several files in the same commit looked alike or when a merge
  brought in the rename. It now picks the same file as `git blame`.
- **Blame with `textconv` or `diff.indentHeuristic=false`.** Engine blame ignored
  these two Git settings and could credit lines to the wrong commit. Such files
  are now handed to Git.

## [1.14.0] - 2026-12-26

Sync a branch in one click, follow a file in VS Code's Timeline, and see what
is uncommitted in your other worktrees. Large repositories open faster, on Rust
engine 2.0.3. This release needs VS Code 1.101 or newer.

### Added

- **Formatted commit messages.** Turn on **Format Commit Messages**
  (`git-graph-libre.commitDetails.formatMessage`, off by default) to show
  lists, headings, code, bold text, and links in commit details.
- **File history in VS Code's Timeline view.** On VS Code 1.145 or newer, when
  the Rust engine is active, Git Graph Libre registers as a source in the
  Explorer's **Timeline** view for files inside a Git repository. Each entry
  shows the commit subject, author, and timestamp, loads older commits page by
  page across renames, and reveals the commit in Git Graph Libre when clicked.
  To compare two versions of the file, Ctrl/Cmd-click two entries, right-click,
  and choose **Compare Selected**. This also works across a rename and uses
  your editor's `files.encoding` setting. On older VS Code versions, such as
  1.101, nothing changes and no error is shown.
- **File and folder icons from your VS Code icon theme.** Commit details and
  commit comparisons now show changed files and folders with the icons of your
  file icon theme (`workbench.iconTheme`). Image themes such as Material Icon
  Theme and font themes such as Seti both work, with their light and
  high-contrast variants. The details open at once with the default icons, and
  the theme's icons follow. Changing the icon theme or the color theme updates
  them without reloading the graph. Without an icon theme, or if it cannot be
  read, the default icons stay.
- **Color commit types in the graph.** Turn on
  `git-graph-libre.repository.colorCommitTypes` (**Settings → Extension → Graph
  Appearance → Color Commit Types**, off by default) to color a Conventional
  Commits type (`feat`, `fix`, `docs`, `test`, `refactor`, or `perf`) at the
  start of a commit message, in the colors of the Reflog tab. The scope, the
  `!`, and the rest of the message keep the normal text color, and muted rows
  stay muted.
- **Keep mode in the Reset dialogs.** **Reset current branch** in the graph and
  **Reset Current Branch to Here…** in the Reflog tab now offer **Keep**
  (`git reset --keep`) between **Mixed** and **Hard**. It moves the files to the
  target commit and keeps your uncommitted changes; staged changes come out
  unstaged. If Git refuses because an uncommitted file differs between the two
  commits, the error dialog explains why nothing changed and shows Git's message
  below.
- **Wildcards in the toolbar's dropdown filters.** In the filters of the
  repository, Branches, Authors, Tags, and Remotes dropdowns, `*` now matches
  any text, including none and across `/`, and `?` matches one character. The
  filter still finds its text anywhere in a name and ignores case:
  `feature/*login` finds `feature/kim/login`, and `v1.?` finds `v1.2` and
  `v1.20`. Pressing Enter or clicking **Invert selection** toggles the matching
  rows.
- **See other worktrees' uncommitted changes in the graph.** Turn on
  `git-graph-libre.repository.showWorktreeChanges` (off by default) and each
  worktree that has uncommitted changes gets a row in the graph, above the
  commit it is on, showing its folder and how many changes it has. The row
  follows commits and checkouts in that worktree, staging included, and
  opens a menu to go to that worktree. Clicking the row lists that
  worktree's changed files, to look at only, and clicking a file shows its
  diff or opens it, so you can read and edit in that worktree without
  switching first. Nothing is staged, reset or cleaned from it.
- **Choose the date a multi-merge sorts by.** Both multi-merge dialogs have a
  new **Sort by** list with the commit date and the author date. It starts with
  the date that the graph is sorted by at that moment, or with the commit date
  in topological order. Until now, the author date was used by default even
  where the graph is in commit date order, so a rebased branch could be merged
  out of place, with lines crossing the chain.
- **Selected entries first in the dropdowns.** When you open the Branches,
  Authors, Tags, or Remotes list, the entries you selected are at the top,
  after Show All. Rows do not move while the list is open.
- **Prune merged branches of leftover worktrees.** **Prune Merged Branches…**
  has a new checkbox that also lists the merged branches that other worktrees
  have checked out, and removes those worktrees together with their branches.
  It is off at first. A worktree is removed only if it is not locked, has no
  uncommitted or untracked files, and Git can delete its branch afterwards
  without force. Otherwise both stay, and the dialog says why.
- **Open all changes of a comparison in one editor.** A comparison's
  header has a new **Open All Changes** button beside **Swap comparison**.
  It opens every changed file in VS Code's multi-file diff editor. Added,
  deleted and renamed files show the right sides, also against the working
  tree and after swapping sides. Above 200 files it asks first, because
  VS Code reads every file at once.
- **Sync a branch with its upstream in one click.** Turn on
  `git-graph-libre.showSyncBranch` (**Settings → Extension → Workflow
  Shortcuts → Show Sync Branch**, off by default) for a **Sync** button
  in the graph toolbar and **Sync with origin/…** in a local branch's
  menu. Sync fetches that one branch, then fast-forwards it, or asks
  before it pushes, rebases, or merges. It never pushes without asking
  and never forces. A conflicting rebase or merge is undone, so the
  branch, the index, and your files stay as they were. A remote branch
  that was rewritten is never pushed to, because that would bring back
  commits that were removed there.

### Changed

- **Git Graph Libre now needs VS Code 1.101 or newer.** Until now it was 1.98.
  In an older VS Code you keep the last version that works there, and get new
  ones again once you update VS Code. The same goes for editors built on it,
  such as VSCodium and Cursor.
- **Repositories in subfolders are found by default.** `maxDepthOfRepoSearch`
  now defaults to `1` instead of `0`, so a workspace folder that contains
  repositories lists them without extra configuration. A depth you have set
  stays. The search also continues inside the repositories it finds, up to that
  depth, skips `node_modules`, and starts Git only for subfolders with a `.git`
  entry. Declared submodules are still found at any depth.
- **Topological order opens faster in large repositories.** Where Git keeps a
  [commit-graph file](https://git-scm.com/docs/commit-graph), which `git gc`
  writes by default, the Rust engine (`2.0.3`) reads only as much history as the
  page needs. A history of 150,000 commits with old tags opens in about 40 ms
  instead of 390 ms. Without the file, nothing changes.
- **Author-date order opens faster in large repositories.** The Rust engine
  (`2.0.3`) now reads only as much history as an author-date page needs where
  Git keeps a commit-graph file, as it already did for topological order. A
  history of 150,000 commits with old tags opens in about 60 ms instead of
  about 400 ms. Without the file, nothing changes.
- **Faster Find in the graph.** Typing in Find, stepping between matches, and
  clearing Find now only change the highlights on the rows that are already
  there, instead of redrawing the whole table and graph on every key.
- **The Push All Tags toolbar button is hidden by default.** It is now an
  opt-in shortcut like the Pull button. Turn on
  `git-graph-libre.showPushAllTagsButton` in **Settings → Extension →
  Workflow Shortcuts** to show it again. **Push Tag** in a tag's menu is
  unchanged.
- **Telemetry counts three more things, if you allowed it.** Opening the
  Statistics tab, **Open All Changes** in a comparison, and a click on our
  entry in the Timeline view are now counted, each as a fixed name and whether
  it worked. No file, commit, or repository is sent. Nothing is sent at all
  unless you agreed to telemetry.
- **Dependencies.** The Rust engine (`2.0.3`) moves to gitoxide `3dbdcc6e`.

### Fixed

- **A repository with a `.git/info/grafts` file now shows the same graph as
  `git log`.** Git still obeys that old file and gives commits other parents,
  but the Rust engine did not read it, so the graph showed commits and lines
  that Git does not. The Rust engine (`2.0.3`) now hands such a repository to
  the Git CLI, also when the file is added or removed while the graph is open. The Statistics tab and
  the engine's own diff tab are not available there. You can turn the file into
  the newer replace refs with `git replace --convert-graft-file`.
- **Showing an old file version of another repository no longer moves Git
  there.** When the Git CLI read a file version of another repository, for
  example from a Blame tab or a restored diff tab, the graph's Git client stayed
  in that repository's folder. The next stage, reset, or clean in the graph then
  ran there, and could change or delete files in the wrong repository. The Git
  CLI reads the file when `git-graph-libre.backend` is set to `git-cli`, when
  there is no engine for your platform or it fails, for a repository Git has not
  confirmed yet, and for binary files. The folder now applies only to reading
  that file.
- **Starting with any valid `git.path`, or after the last repository
  disappears.** The extension could fail to start, with none of its commands
  available, when `git.path` was empty, a list of paths, or a path with
  characters such as parentheses, brackets, or accents (for example
  `C:/Program Files (x86)/Git/cmd/git.exe`), or when the last-used repository
  folder had been deleted, moved, or disconnected. `git.path` now works as in VS
  Code's own Git extension: the first existing path of a list is used, and the
  startup screen names a single path that is missing. Changing it takes effect
  immediately. A missing repository folder is skipped with a line in the log.
- **A damaged commit-graph file no longer leads to wrong results.** The Rust
  engine (`2.0.3`) now checks that file before it uses it, for the graph, the
  search, the statistics, the author list, **Blame**, and **Prune Merged
  Branches…**, and reads the commits themselves if something is wrong with it.
  When a graph load in topological or author-date order ignores the file, the
  Git Graph Libre output channel says why.
- **Working with a translated Git.** Some Git packages, for example on Linux,
  print their messages in your language, such as German, French, Polish,
  Spanish, or Chinese. With those, scanning for lost or unreachable commits now
  finds them instead of returning an empty list. Deleting a remote branch that
  is already gone on the remote succeeds and removes its remote-tracking branch.
  Checking a folder without a repository with the Git CLI says "not a
  repository" instead of reporting an access error.
- **Deleting a remote branch that shares its name with a remote tag.** The
  branch is now deleted by its full name, `refs/heads/<branch>`, and the tag
  stays untouched.
- **Find with the staging panel open, on an error screen, or on stash rows.**
  Typing or stepping in Find no longer runs `git status` again, which made the
  open panel of uncommitted changes flicker, and no longer draws the previous
  commits over a load error. It now scrolls to matching stash rows too.
- **Old file versions use your VS Code encoding.** Diffs, **View File at
  Revision** and **Compare with Working Tree** now hand VS Code the
  file's raw bytes, so your `files.encoding` setting, also one set for
  a single language, decodes them. Shift-JIS, Latin-1 and similar
  files show their characters instead of replacement marks, and a
  comparison with the working tree marks only the lines that changed.
- **The GGL Diff and Blame tabs read other encodings too.** Shift-JIS,
  Latin-1 and similar files show their text instead of counting as
  binary or showing replacement marks, as your `files.encoding` setting
  says. In the Blame tab, unsaved changes to such a file now mark only
  the edited lines as uncommitted.
- **Diffs open for paths with special characters.** A file whose path
  contains `#`, `?` or `%`, and a repository in a folder whose name
  contains `&`, now show their diff and old versions instead of an
  empty document.
- **Your name and email from an included config file now show.** Git
  can include one config file in another (`[include]`), and the
  settings panel did not follow that, so a name or email set in the
  included file was shown wrong or not at all. Both are now read as
  Git reads them. Such a value cannot be removed in the panel,
  because it is not in the file the panel edits. Trying now says so
  and names the value that stayed, and the other value is still
  removed.
- **Commits out of parent order no longer freeze the graph tab.** If a
  commit's parent appears above it in the loaded list, the graph now leaves
  that upward line out and keeps the rows in place instead of hanging. Push
  actions also refuse an unknown push mode instead of falling back to
  `--force`.

## [1.13.1] - 2026-12-24

A heads-up for older VS Code versions ahead of the planned move to VS Code
1.101, on Rust engine 2.0.2, which is unchanged in this release.

### Added

- **Deprecation warning on older VS Code versions.** On VS Code below 1.101,
  the extension now shows a warning at startup: release 1.14.0 is planned to
  require VS Code 1.101 or newer, so it will not install there. Please update
  VS Code to keep receiving Git Graph Libre updates. Hosts on 1.101 or newer
  never see the warning.

## [1.13.0] - 2026-12-24

Prune the branches you have merged, step from a commit to its parents, and see
multi-merges in the reflog, on Rust engine 2.0.2.

### Added

- **Prune local branches merged into a branch.** Right-click a local branch and
  choose **Prune Merged Branches…** to list every local branch that is merged
  into it, tick the ones to delete, and remove them together. Branches named
  `main` or `master`, and any that a remote calls its default, start unticked.
  A branch that is checked out, here or in another worktree, is never offered,
  and the dialog names it. Only `git branch -d` is used, never a forced
  deletion: Git still keeps a branch with commits that its upstream or, without
  one, the checked-out branch lacks. The others are deleted all the same, and a
  report says which were kept and why. The Rust engine (`2.0.2`) finds the
  merged branches where it can, without starting Git for it. Hide the item with
  `"branch": {"pruneMerged": false}` in `contextMenuActionsVisibility`.
- **Multi-merge entries recognized in the Reflog tab**
  ([#123](https://github.com/PlohnenSoftware/git-graph-libre/pull/123)).
  Multi-merge operations now record their mode (`chain`, `lane`, or `octopus`)
  in Git's reflog and appear in the Reflog tab under their own **Multi-merge**
  action (also available in the action filter) with a converging three-dot
  marker and a mode pill instead of a gray **Other** entry. Earlier
  `multi-merge: fast-forward` entries already in a repository's reflog are
  recognized as **Multi-merge** / **Fast-forward** too
- **Go to a parent commit from the commit details**
  ([#110](https://github.com/PlohnenSoftware/git-graph-libre/issues/110),
  [#119](https://github.com/PlohnenSoftware/git-graph-libre/pull/119)).
  Each hash after **Parents** in the commit details is now a link: click it,
  or focus it and press Enter or Space, to open that commit's details. A
  parent that isn't loaded yet, or is hidden by a filter, is found the way
  **Show in Graph** finds a commit. The open details stay in place until the
  parent's replace them, the view scrolls once, and the parent row blinks
  briefly. On a stash, only the commit it was taken from is a link: its other
  parents hold the stash's index and untracked files and are not in the graph.
  Thanks to @sznorbert07

### Changed

- **Rust engine memory, commit search, and binary size (engine `2.0.2`).**
  Idle repository handles in the Rust engine are now evicted after 10 minutes
  of inactivity so long multi-repository sessions release unused packfile
  mappings, author-filtered commit searches prepare their author patterns once
  per walk instead of per commit, and release builds enable full link-time
  optimization (`lto = "fat"`), trimming the Windows x64 addon binary by about
  6% (~390 KiB) with identical outputs and no runtime regression
- **Worktree changes counted by the Rust engine (engine `2.0.2`).** The
  Worktrees popup now lets the engine count each worktree's uncommitted
  changes, without starting a Git process for it. The count stops at 20 changes
  and after 5 seconds, and two worktrees at most are read at a time. Git still
  answers wherever its result could differ, such as with a sparse index or, on
  Windows, in a repository with symbolic links and a configured filter, and
  whenever the engine is turned off or not available

- **Dependencies.** The Rust engine (`2.0.2`) moves to gitoxide `3f41593f` and
  napi 3.18. Updated development tools, among them Biome 2.6.12, `@napi-rs/cli`
  3.13.0 and `@vscode/test-electron` 4.0.0

### Fixed

- **The graph scrolling behind popups and dialogs.** Scrolling past the top or
  bottom of the Settings popup, the Worktrees popup, or a modal dialog, or with
  the pointer over its backdrop, scrolled the graph underneath. The graph now
  stays where it is until the modal is closed. Thanks to @sznorbert07
- **Column widths when commit details open**
  ([#111](https://github.com/PlohnenSoftware/git-graph-libre/issues/111),
  [#112](https://github.com/PlohnenSoftware/git-graph-libre/pull/112)). With a
  column hidden, as Signature is by default, and resized columns, opening a
  commit's details or the uncommitted changes shrank the Description column and
  left an empty strip on the right. The columns now keep their widths. Thanks
  to @sznorbert07
- **Gap above the column headers**
  ([#114](https://github.com/PlohnenSoftware/git-graph-libre/issues/114),
  [#115](https://github.com/PlohnenSoftware/git-graph-libre/pull/115)). At some
  zoom levels, such as 150%, a thin line of the graph showed between the
  toolbar and the column headers while scrolling. The two now meet without a
  gap. Thanks to @sznorbert07
- **Broken and malformed `.git` gitfile probing on Git 2.54+**
  ([#113](https://github.com/PlohnenSoftware/git-graph-libre/pull/113)).
  Repository probing now recognizes Git 2.54+'s updated broken and malformed
  gitfile messages as definitive Git access errors without consulting the Rust
  engine. Thanks to @sznorbert07
- **Worktrees popup status checks.** Reading uncommitted-change badges in the
  Worktrees popup now lists worktrees once instead of once per sibling, runs
  with sliding-window concurrency, terminates timed-out Git child processes
  cleanly, and reports untracked files even when `status.showUntrackedFiles` is
  set to `no`. **Remove Worktree** names those files too, because Git deletes
  them without a warning under that setting
- **The main worktree's path on Windows.** The Rust engine returned it as
  `\\?\C:\repo`, where Git prints `C:/repo`. Both now give the same path, also
  for a repository on a network share

## [1.12.5] - 2026-12-23

A clear message and a **Reload Window** button when a setting from an update can't
be saved yet, on Rust engine 2.0.1.

### Changed

- **Contributors.** The Contributors tab lists
  [neophack](https://github.com/neophack) and penghongxia once, under neophack,
  because they are the same person
- **Dependencies.** Updated development tools, among them TypeScript 7.1.2 and
  `@primer/octicons` 19.44.0. The Rust engine stays at `2.0.1`

### Fixed

- **Changing a new setting right after an update.** If you only restarted the
  extensions after updating, saving a setting that the update added could fail
  with "is not a registered configuration". The message now says that the window
  has to be reloaded, and has a **Reload Window** button. The same goes for
  importing settings

## [1.12.4] - 2026-12-23

A setting to hide the status strip, no more flicker while scrolling, worktree
labels in the branch's color, and staging arrows that point to the pane a file
moves to, on Rust engine 2.0.1.

### Added

- **A setting to hide the status strip**
  ([#82](https://github.com/PlohnenSoftware/git-graph-libre/issues/82),
  `git-graph-libre.showStatusStrip`, default `true`). Turn it off to hide the
  status strip above the graph. **Settings → Extension** then shows the live
  status, the version and the component details, with both of their links, at
  the top instead. With the strip off, engine warnings no longer show on the
  graph, and the hidden menu behind the version is not available. Thanks to
  @rbalet for the request

### Changed

- **Dependencies.** The Rust engine is `2.0.1`, built on a newer gitoxide
  snapshot (`gix` and its sub-crates at `1535906`, from `9966038`), which
  decompresses Git objects with `sirocco` in place of `zlib-rs`. The
  development dependency `@vscode/test-cli` was updated. From this release on,
  every dependency update raises the version of both the extension and the
  engine, so one engine version is always the same binary on a given platform.

- **Tests on Windows.** 28 tests that failed only on Windows now pass there,
  and the test suite allows for Windows' slower `git`. This concerns
  contributors only.

### Fixed

- **Flicker while scrolling the graph**
  ([#82](https://github.com/PlohnenSoftware/git-graph-libre/issues/82)).
  Scrolling down from the top no longer makes the graph jump back and forth or
  lose part of the scroll. The status strip and the stash list now move out of
  view with the page instead of folding away, while a busy or failed status
  stays in view. Commit details opened from the top of the graph are no longer
  cut off when there are stashes. Thanks to @sznorbert07 for the report

- **Worktree color on branch labels**
  ([#97](https://github.com/PlohnenSoftware/git-graph-libre/issues/97)). The
  folder segment on a branch checked out in another worktree now uses the
  branch's color, set off by a thin divider, instead of the editor theme's
  badge color. It matches the branch icon beside it and the detached worktree
  pills. Thanks to @rbalet for the report

- **Stage and unstage arrows.** The arrows on files in the uncommitted-changes
  panel now point left and right, toward the pane the file moves to, instead of
  up and down.

- **Number of uncommitted changes.** In repositories where Git's
  `status.showUntrackedFiles` is `no`, the Rust engine left untracked files out
  of the number on the *Uncommitted Changes* row. It now counts them, as the Git
  CLI backend always did.

## [1.12.3] - 2026-12-16

Opt-in Workflow Shortcuts for pushing a new tag or branch and for naming the
next tag, grouped Extension settings, worktree removal from the graph's
right-click menus, and an in-place refresh after graph actions, on Rust engine
2.0.0, which is leaner and counts changed lines in parallel.

### Added

- **Grouped Extension settings and Workflow Shortcuts.** The Extension tab of
  the Settings popup now groups settings into seven sections (*Graph &
  Appearance*, *Commits, Staging & Diff*, *Repository, Branches & Worktrees*,
  *Dialogs*, *Blame*, *Workflow Shortcuts*, and *Engine, Telemetry & Advanced*)
  so related controls stay together and live search hides empty sections. The
  **Workflow Shortcuts** section collects opt-in click-saving conveniences
  (all disabled by default, explicit when enabled), starting with
  `git-graph-libre.showPullButton` and the tag and branch creation shortcuts
  below.

- **Remove worktrees from graph right-click menus**
  ([#83](https://github.com/PlohnenSoftware/git-graph-libre/issues/83)).
  Detached worktree pills on commit rows now open a worktree context menu
  (**Open Worktree**, **Switch Graph to Worktree**, **Remove Worktree…**),
  and right-clicking a branch held by another linked worktree offers
  **Remove Worktree…** directly alongside the existing worktree actions.
  Thanks to @rbalet for the request

- **Push targets in the Add Tag dialog**
  ([#84](https://github.com/PlohnenSoftware/git-graph-libre/issues/84),
  `git-graph-libre.dialog.addTag.showPushTargets`, default `false`). Opt-in
  Workflow Shortcut that reveals unchecked remote checkboxes under a
  **Remotes** group in **Add Tag**. The tag is always created locally first;
  any checked remotes are pushed afterward, and a push failure leaves the
  local tag intact, refreshes the graph, and reports **Unable to Push Tag**.
  Thanks to @rbalet for the request and the pull request
  ([#86](https://github.com/PlohnenSoftware/git-graph-libre/pull/86))

- **Auto-increment tag name in the Add Tag dialog**
  ([#85](https://github.com/PlohnenSoftware/git-graph-libre/issues/85),
  `git-graph-libre.dialog.addTag.autoIncrementName`, default `false`). Opt-in
  Workflow Shortcut that looks up the commit's nearest reachable ancestor tag
  (`git describe --tags --abbrev=0`), increments its trailing number while
  skipping any tag name that already exists (for example `v1.2.3` to
  `v1.2.4` or `1.2.3.rc-1` to `1.2.3.rc-2`), and pre-selects the text so
  typing replaces it immediately. Thanks to @rbalet for the request

- **Push targets in the Create Branch dialog**
  (`git-graph-libre.dialog.createBranch.showPushTargets`, default `false`).
  Opt-in Workflow Shortcut that reveals unchecked remote checkboxes and a
  **Set upstream** option (locked off when more than one remote is checked)
  in **Create Branch**. The branch is always created locally first; a push
  failure leaves the local branch intact, refreshes the graph in place, and
  reports **Unable to Push Branch**.

### Changed

- **Non-destructive in-place refresh after graph actions**
  ([#81](https://github.com/PlohnenSoftware/git-graph-libre/issues/81)).
  Completed graph mutations now refresh branches, commits, and repository
  metadata in place instead of wiping the table, graph, stash list, and
  footer to a loading spinner — preserving scroll position and any
  still-visible expanded commit details, restoring the status strip when the
  commit list is unchanged, and revalidating remote tags only after actions
  that can affect tags or remotes. Thanks to @rbalet for the request

- **Rust engine 2.0.0: leaner and faster underneath.** Every read answers
  exactly as engine `1.0.34` did, on the same Node-API surface; only the cost
  changed. Each VS Code window now runs the engine on a compact Tokio runtime
  (one worker, at most six blocking threads, 15 s keep-alive) instead of a
  worker per core and up to 512 blocking threads. Metadata reads (config,
  refs, stashes, status, worktrees, reflog, remote names) no longer allocate
  the 32 MiB object cache, and the 16 MiB delta-base pack cache is reserved
  for blame. Open repositories are keyed by a normalized path, so on Windows
  two spellings of the same folder share one handle and close together, and at
  most 16 stay open, the least recently used closing first. The `+N/−M` line
  counts of a commit or comparison with many changed files are counted on up
  to eight threads, with `git diff --numstat` parity kept for attributes,
  submodule type changes, line endings and large files: on this project's
  measurements a 40-commit comparison opens 2–2.6× faster. The engine is
  numbered 2.0.0 to tell Git Graph Libre's engine apart from the `1.0.x`
  engine of `vscode-git-graph-rs` it descends from; the runtime, uncached
  reads and handle keys are adapted from that project's commit `2912c59`
  (MIT, neophack).

- **Dependencies.** Updated npm and Cargo dependencies.

## [1.12.2] - 2026-12-13

Hide branches from the graph by name or glob, search the Extension settings,
add Explorer files to `.gitignore`, and holiday greetings with seasonal tab
icons, on Rust engine 1.0.34.

### Added

- **Hidden branches** (`git-graph-libre.repository.hideBranches`, default
  `[]`). Branch names or glob patterns (for example `gh-pages` or
  `dependabot/*`) that the graph leaves out entirely: no labels, no history
  walked from them, and no entry in the Branches dropdown. The checked-out
  branch is always shown.

- **Settings search** ([#67](https://github.com/PlohnenSoftware/git-graph-libre/issues/67)).
  The Extension tab of the Settings popup gains a search box that filters its
  settings live — whitespace-separated terms that must all match a setting's
  title, description, key, or listed values — with a match count, an empty
  state when nothing matches, and Ctrl/Cmd+F routed to it while the popup is
  open. The query survives the tab's re-renders and clears when the popup
  closes.

- **Add to .gitignore from the Explorer**
  (`git-graph-libre.explorer.addToGitignore`, default `true`). Right-click
  files or folders, multi-selection included, to append root-anchored
  patterns to the right repository's `.gitignore` — nested repositories,
  submodules and worktrees resolve to their own root — with duplicate
  detection across anchored, unanchored and directory forms and the file's
  line endings preserved. Set the setting to `false` to remove the menu
  entry.

- **Holiday greetings.** On eleven days a year — Christmas (Dec 24–26), New
  Year (Dec 31–Jan 1), Valentine's Day (Feb 14), Easter (Good Friday to
  Easter Monday) and Halloween (Oct 31) — one non-modal toast per holiday
  period suggests a break from coding. **Never Show Again** silences only
  that holiday period and resets by itself at the next one. During the same
  windows every Git Graph Libre tab carries a seasonal variant of the logo
  (a gold star, a party hat, a heart, an Easter egg, or a jack-o'-lantern);
  the grey tab-icon theme is unchanged, and suppressing a greeting also
  drops its seasonal icon for that period.

### Changed

- **Multi-merge chains step diagonally.** Each merge in a chain now takes the
  picked tip as its first parent, so the chain draws as a diagonal ladder in
  its own lanes and colors instead of stacking in lane 0 like repeated merges
  into one branch. The previous single-lane parent order stays available as a
  third dialog mode behind `git-graph-libre.dialog.multiMerge.showLaneMode`
  (default `false`), and octopus merges gain a **Reverse parent order**
  option.

- **Dependencies.** The Rust engine is `1.0.34`, built on a newer gitoxide
  snapshot (`gix` and its sub-crates at `a7f25d2`, from `3bf152f`), carrying
  the upstream-review fixes (committed symlinks, status rename configuration
  and rename/delete paths, Windows `HOME`/UNC config paths, poison-safe
  repository locks) and the engine side of hidden branches. npm and Cargo
  dependencies were updated.

### Fixed

- **"Local branch already exists" offered a no-op switch**
  ([#68](https://github.com/PlohnenSoftware/git-graph-libre/issues/68)).
  Checking out a remote branch whose local counterpart is already checked out
  in the current worktree now says so, drops the useless **Switch to branch**,
  and offers **Fast-forward** to the remote tip as the primary action, beside
  **Create another branch…**.

- **A stale commit stayed selected after a branch checkout**
  ([#69](https://github.com/PlohnenSoftware/git-graph-libre/issues/69)). A
  row selected by right-click kept its highlight across a branch double-click
  checkout; checking out a branch and closing a commit context menu now clear
  that temporary selection.

## [1.12.1] - 2026-12-05

Multi-merge, which merges several branches or commits at once as a tidy chain
of merges or as one octopus merge, plus an opt-in Remotes dropdown and an
opt-in Pull button for the graph toolbar.

### Added

- **Multi-merge.** Merge several branches or commits into one branch as a
  chain of ordinary two-parent merges, so the graph shows one tidy "ladder"
  instead of a fan of parallel merges. Right-click a local branch and choose
  **Multi-Merge into This Branch…** to tick the branches to merge, or
  Ctrl/Cmd-select the commits in the graph and choose **Multi-Merge Selected
  Commits…** to merge exactly those (a commit another selected one already
  contains is left out). The tips are merged oldest first, the two oldest
  together and then each newer one into the result, and the target branch is
  fast-forwarded to the last merge. The chain is built outside history, so
  nothing changes until that fast-forward: a conflict stops in your working
  tree for you to resolve with VS Code's merge editor, and a banner above the
  graph offers **Continue** or **Abort**, which leaves everything as it was.
  Merge messages are the ones `git merge` would write, and the merges are
  signed when `commit.gpgSign` is set. Choose **Merge as: One octopus merge**
  in either dialog to write a single merge commit instead, whose parents are
  the same commits, oldest first; conflicts stop and resume the same way,
  which plain `git merge` with several branches cannot do. Needs Git 2.38 or
  newer.

- **Remotes dropdown for the graph toolbar** (`git-graph-libre.remotesControl`,
  default `"checkbox"`). The toolbar keeps showing only the quick **Show
  Remote Branches** checkbox by default; set the setting to `"dropdown"` to
  show a **Remotes** multi-select dropdown instead, offering **Show All**, any
  combination of configured remotes, or **None (local only)**. Both controls
  stay synchronized with the Repository Settings popup's remote visibility
  (Hide) controls, which keep working either way.

- **Optional Pull button in the graph toolbar** (`git-graph-libre.showPullButton`,
  default `false`, [#40](https://github.com/PlohnenSoftware/git-graph-libre/issues/40)).
  Adds a separate Pull button beside Fetch (leaving Fetch strictly read-only)
  that opens the Pull Branch dialog for the checked-out branch's upstream and
  disables itself with an explanation on detached `HEAD`, bare repositories, or
  branches without an upstream.

### Changed

- **Dependencies.** The Rust engine is built on a newer gitoxide snapshot
  (`gix` and its sub-crates at `3bf152f`, from `55b8042`); its version stays
  `1.0.33`. Development dependencies `@types/node` and `tsc-alias` and the
  `actions/setup-node` CI action (`7.2.0`) were updated.

## [1.12.0] - 2026-11-29

Built-in visual interactive rebase with conflict prediction and an in-progress
rebase banner, an engine-powered Statistics tab and File History, plain
revision blame running on the Rust engine, 22 selectable Blame hotspot color
schemes, and deep-history commit reveal.

### Added

- **Built-in visual interactive rebase.** Checking **Launch interactive
  rebase** in the Rebase dialog (from a commit or branch context menu) opens
  the **Interactive Rebase** editor inside the graph instead of a terminal.
  Commits in the range are listed oldest first with `pick`, `reword`, `edit`,
  `squash`, `fixup` and `drop` actions, drag-and-drop and keyboard reordering
  (`Shift+Up`/`Shift+Down`, single-key `p`/`r`/`e`/`s`/`f`/`d` actions,
  `Ctrl+Enter` or `Cmd+Enter` to start, and **Reset** to restore), and inline
  message editors for `reword` commits and `squash` groups. An **Autosquash
  fixup!, squash!, and amend! commits** toggle defaults from Git's
  `rebase.autoSquash` setting and arranges `fixup!`, `squash!` and `amend!`
  (`fixup -C`) commits in the editor, matching both hash prefixes and subjects.
  Before starting, the editor offers **Stash and reapply local changes
  (--autostash)** when the working tree has uncommitted tracked changes (and
  reports autostash conflicts if reapplying fails), warns and requires an
  acknowledgment before rewriting published commits, notes merge commits that
  will be flattened, prompts before starting a range of more than 500 commits,
  and blocks starting when the branch is checked out in another worktree or
  another operation is in progress. A debounced conflict check previews the
  planned todo (up to the first 20 commits by default, requiring Git 2.40 or
  newer) and names the first predicted conflicting commit and its files in a
  popover, labeled as a prediction.

- **An in-progress rebase banner.** While a rebase is in progress in the
  repository (whether started from Git Graph Libre or from the command line,
  including in linked worktrees), a banner above the graph shows the current
  step and stopped commit, lists any conflicted files, explains what to do next
  at an `edit` or conflict stop, and offers **Continue** (blocked while
  unmerged paths remain, without staging files silently), **Skip** and
  **Abort** (with confirmation).

- **Create Autosquash Commit…** A commit's context menu gains **Create
  Autosquash Commit…** (hideable through
  `contextMenuActionsVisibility.commit.createAutosquash`), opening one dialog
  to create a `fixup`, `squash` or `reword` commit referencing the target by
  **Hash** (the default, following `shortHashLength` and lengthened by Git as
  needed to stay unambiguous) or **Subject** (`git commit --fixup`, `--squash`
  and `--fixup=reword:`). The dialog shows the staged-change count and a live
  preview of the commit message to be written; `fixup` and `squash` require
  staged changes, while `reword` creates an empty commit (`--allow-empty
  --only`) that leaves staged changes staged.

- **A Statistics tab.** **Show Statistics**, from the Command Palette or the
  graph toolbar, opens a tab (carrying the Git Graph Libre icon) with a
  **Contributors** list — ranked by non-merge commit count with relative bars
  and percentage shares, applying `.mailmap`, `mailmap.blob` and `mailmap.file`
  to match `git shortlog -sne --all --no-merges` — and a 7 × 24 **Commits by
  weekday and hour** heatmap across all refs (in each author's local time,
  excluding merges). Results are cached per repository, refresh when the
  repository changes, and can be reloaded with **Refresh**. The tab reads only
  from the Rust engine (never falling back to the Git CLI) and is hidden from
  the toolbar and Command Palette when the engine is unavailable or disabled.

- **Show File History.** **Show File History**, from the Command Palette and
  the editor and Explorer file context menus, lists commits touching a file
  across all refs (up to 50 by default, following renames with `git log
  --follow`, including in linked worktrees) in the search results dialog.
  Picking a commit reveals it in the graph, clearing active filters if needed.

- **Color schemes for Blame hotspot coloring.** Adds 22 selectable OKLCH color
  schemes beside the default slate-to-amber palette (`Blue Orange (ICB)`,
  `Cool`, `Cyan Hot`, `Gem`, `Glow`, `Green Fire Blue`, `HiLo`, `Inferno`,
  `Magenta Hot`, `Magma`, `Orange Hot`, `Physics`, `Plasma`, `Red Hot`,
  `Royal`, `Sepia`, `Smart`, `Thal`, `Thallium`, `Thermal`, `Viridis` and
  `Yellow Hot`), each tuned for both dark and light themes. A **Color scheme**
  menu in the Blame tab's header (hidden when hotspot mode is **Off**) switches
  the active palette and remembers per-tab overrides across reloads. The new
  `git-graph-libre.blame.heatScheme` setting chooses the default scheme
  (default `"default"`) and updates open Blame tabs live when changed.

### Changed

- **Plain revision blame runs on the Rust engine.** Under `backend: "auto"` on
  a Git-verified repository, plain revision blame in the Blame view now runs
  through the Rust engine (`ggl-blame`, an in-tree fork of `gix-blame`) with
  line-for-line parity against `git blame` and faster execution. Working-tree
  and unsaved-buffer blame, `-w`/`-M`/`-C` options, ignore-revs, shallow
  clones, replace refs, textconv filters and non-UTF-8 files continue through
  the Git CLI.

- **Drop Commit, Drop Selection and Squash Selection run through interactive
  rebase.** Dropping multiple commits now runs a single interactive rebase
  instead of one per commit and works for non-contiguous selections anywhere in
  `HEAD`'s history. Squashing a selection now works for any contiguous
  single-parent chain in `HEAD`'s history (not only chains ending at `HEAD`),
  preserves the oldest selected commit's author, runs Git hooks as a real
  rebase (removing the **Bypass Git hooks** checkbox from the squash selection
  dialog), and hands conflicts or hook pauses off to the in-progress rebase
  banner.

- **Interactive rebase uses the built-in editor instead of a terminal.** The
  Rebase dialog's **Launch interactive rebase** checkbox now opens the visual
  interactive rebase editor rather than spawning `git rebase -i` in an
  integrated terminal.

- **The Rust engine, notices and dependencies.** The Rust engine is now
  `1.0.33` (addon renamed from `git-graph.node` to `git-graph-libre.node`,
  crates `ggl-*`), built on an updated `gix` snapshot with hot crates compiled
  at `opt-level = 3`, a per-handle pack delta-base cache bounded at 16 MiB that
  honors Git's `core.deltaBaseCacheLimit`, and `.mailmap` resolution in
  `author_stats`. `LICENSE.mit` (shipped in the VSIX) now includes the gitoxide
  MIT notice covering `ggl-blame` and the linked `gix` crates, and `README.md`
  adds a performance table comparing the Git CLI, the v1.11.0 engine and the
  current engine. Upgraded `simple-git` from `3.36.0` to `4.1.0`.

### Fixed

- **Show Commit in Graph reaches older commits and cold-started tabs.**
  Revealing a commit from the Blame view (**Show Commit in Graph**), the Reflog
  tab (**Show in Graph**), search results or Jump to HEAD no longer drops the
  request when the graph tab had to open first, and no longer stops with
  "Unable to show selected commit" when the commit is older than the currently
  loaded page. The graph holds the reveal request until ready and loads
  progressively larger pages without intermediate redraws until the commit is
  found; past 50,000 commits it asks before searching further (doubling the
  prompt limit on **Yes**, and restoring the previous page size on **Cancel**,
  Escape or dismissal).

- **The Components popup's log links sit on separate lines.** **Copy
  diagnostics report** and **Open log file** in the status strip's Components
  popup previously ran together on one line; each now sits on its own line.

## [1.11.0] - 2026-11-23

"Looking Back": a Blame view that shows who last changed each line of a file
and steps back through its history, and a Reflog tab that shows where `HEAD`
and each branch have been and recovers commits that nothing else holds any
more.

### Added

- **A Blame view.** **Show Blame for Current File**, from the Command Palette,
  opens a tab that groups a file's lines by the commit that last changed them,
  like GitHub's blame view. Each group shows the commit's summary, author,
  hash and date, in the graph's hash length and date format. The commit column
  can be resized and keeps its width per repository, uncommitted lines are
  marked, and hovering a commit highlights all of its lines. **Show Blame** is
  also in the editor, Explorer and Source Control context menus, and **Show
  Blame at Commit** and **Show Blame Before Deletion** are in a commit's file
  menu in the graph; the `contextMenuActionsVisibility` setting can hide those
  two. The tab works in linked worktrees and bare repositories, explains
  untracked, empty, binary and too-large files, and blames an unsaved file's
  live text with an "Unsaved buffer" note and a **Blame HEAD** button. It
  refreshes as the working tree and `HEAD` change, without losing its scroll
  position.

- **Hotspot coloring in the Blame view.** Each group has a heat rail that runs
  from cool for older commits to warm for newer ones, with an Older-to-Newer
  legend in the tab header. The mode menu chooses how the heat is scored:
  **Age** (the default) ranks commits by date across the file, **Calendar**
  uses fixed bands from the last day to two years, **Churn** favors commits
  that own many separate hunks in the file and recent ones among them, and
  **Off** removes the heat. The chosen mode is kept when the tab reloads.

- **Rewinding and options in the Blame view.** A hunk that has an earlier
  version offers **View blame prior to this change**, which shows the file's
  blame as it stood just before that change and follows renames; it is not
  offered for uncommitted lines, and it is disabled on a file's first commit.
  **Back**, **Forward** and **Latest** step through the revisions you have
  viewed, and the tab title names the one you are on. The header has toggles
  for **Ignore whitespace (-w)**, **Detect moved lines (-M)** and **Detect
  copied lines (-C)**. When the repository has a `.git-blame-ignore-revs`
  file, it is applied automatically, and a chip turns that off. Commits
  ignored for the session appear as chips you can remove, with **Clear all**.
  **Find in blame** (Ctrl+F, or Cmd+F on macOS) steps through the lines whose
  text, author, summary or hash match what you type.

- **A commit popover in the Blame view.** Clicking a hunk's commit opens its
  details: the full message with issue links, the author and committer, the
  full hash and date, and the avatar when one is already cached. The popover
  and a hunk's right-click menu offer **Show Commit in Graph**, **Open in GGL
  Diff**, **View blame prior to this change**, **Ignore Commit (This Session)**,
  **Copy Commit Hash to Clipboard** and **Copy Commit Message to Clipboard**,
  and a line number opens the file at that line with **Open File at Line**.

- **A Reflog tab.** **Show Reflog**, from the Command Palette or the graph
  toolbar, opens a tab that lists the `HEAD` reflog page by page: each entry's
  index, commit, date, action and sub-action (such as a rebase's pick, squash
  or abort) and message, as Git recorded it. Actions are colored by kind, and
  each entry says whether its commit is still on a branch or tag, is only in
  the reflog, or no longer exists, so lost work is easy to spot. The tab uses
  the graph's hash length, date format and words, its columns fit the tab
  without sideways scrolling (Message takes the spare width, and on a narrow
  tab the other columns shorten first), they can be resized and keep their
  widths per repository, it refreshes when the repository changes, and with the Rust engine it reads the reflog without starting Git.
  A search finds the entries whose message contains the text you type, across
  up to 5,000 entries. Filters narrow the list by action, choose which reflog
  to show (`HEAD`, a local branch or the stash), and show only the entries
  whose commit is only in the reflog. The ref picker also lists the HEAD of
  each other worktree, read in that worktree, and a bare repository shows its
  branch reflogs with a note that Git keeps no HEAD reflog there by default.
  Each entry can be recovered with **Create Branch Here…**, **Create Tag
  Here…**, **Check Out (Detached)**, **Copy Hash**, **Show in Graph** (which
  offers to turn on **Include reflog** for a commit that is only in the
  reflog) or **Reset Current Branch to Here…**, which uses the usual reset
  dialog: mixed by default, and hard only after a second confirmation. An
  entry whose commit no longer exists cannot be recovered, and the tab says
  so.

- **Scan for lost commits, on request.** **Scan for Lost Commits…** in the
  Reflog tab lists the commits that no branch, tag or reflog reaches. The scan
  shows its progress, can be canceled and stops after 30 seconds. Its results
  warn that these commits disappear when Git runs garbage collection, and
  **Create Branch Here…** saves any of them to a new branch without moving
  HEAD.

### Changed

- **Usage telemetry counts tab opens and Copy Path.** The anonymous usage
  data now also records whether the Reflog, GGL Diff and Blame tabs opened
  without errors, and whether Copy Path in the Worktrees list worked. Nothing
  about their content is sent, and it follows the same telemetry setting as
  the rest of the extension's data.

- **A shorter menu header for a branch checked out in another worktree.** Its
  context menu still opens with "Checked out in another worktree", but no
  longer lists that worktree's path and state below it. The branch badge's
  worktree marker shows where the branch is checked out when you hover it,
  and the Worktrees list names every location.
- **That menu groups the worktree's actions.** Open Worktree, Lock or Unlock,
  Move, and for a missing folder Remove Stale Worktree Entry and Repair, plus
  Prune Stale Worktrees, now sit together at the top under its header,
  followed by the branch's own actions. A stray divider between Push Branch
  and Delete Branch is gone too.
- **The Topological commit ordering runs on the Rust engine.** It always went
  through Git before, because the engine ordered some histories differently;
  it now matches `git log --topo-order` exactly.
- **Moving a worktree can pick its new home with the folder selector.** The
  Move Worktree dialog had only a text field. Its Browse button now opens
  the same folder selector as Create Worktree: choose the folder to move
  into and the worktree keeps its folder name there, because the new folder
  must not exist yet. The path stays editable, so a move can still rename
  the folder, and nothing moves until you confirm.

- **The Worktrees popup's rows use icon buttons.** Every row has the same
  shape, and **Copy Path**, **Lock**, **Unlock**, **Move** and **Remove** are
  icon buttons at the top right of the row, each with a tooltip. A detached
  HEAD has its own icon.

- **Create Worktree's dialogs are clearer.** The folder dialog is wider, and
  its field shows the end of a long path. The lock reason appears only once
  **Lock** is ticked. After a worktree is created, its next steps are one-click
  choices, and Cancel does nothing.

- **Create Worktree on a branch another worktree holds.** That branch's menu
  now opens Create Worktree instead of a second Open Worktree, with the two
  choices Git allows there: a new branch from it, the default, or a detached
  HEAD at its tip.

- **The Diff, Reflog and Blame tabs have the Git Graph Libre icon.** They show
  the same tab icon as the graph, in the light or dark version that the
  `tabIconColorTheme` setting picks. The icon is set when a tab opens, so a
  changed setting applies to tabs opened afterwards.

- **Traditional Chinese says 存放庫 for "repository" everywhere.** Some
  strings used 儲存庫 and others 存放庫; all now use 存放庫, the term VS Code's
  own Traditional Chinese strings use.

### Fixed

- **Include unreachable commits no longer breaks the graph.** On a repository
  with a stale commit-graph file, checking **Include unreachable commits**
  replaced the graph with "Unable to load Git Graph" and a long dump of
  `unreachable ...` lines. The graph now loads and shows the unreachable
  commits the scan finds, and a failed scan never replaces the graph. A large
  set of unreachable commits no longer runs into Windows' command-line length
  limit.
- **Context menus line up.** A menu's header now starts where its items'
  text starts, its rule matches the dividers below it, and check marks sit
  in their own slot, so checked, unchecked and plain items share one text
  column. An action hidden by the context-menu settings no longer leaves a
  stray divider behind, and the worktree actions of a remote branch whose
  local branch is checked out in another worktree form their own group, as
  they already did for a local branch.
- **Popups no longer overflow on long paths.** A worktree path, branch name or
  Git message too long for a popup scrolled it sideways, for example after
  creating a worktree. It now wraps inside the popup, in every dialog, the
  Worktrees list and menu headers. The Delete Branch dialog for a branch held
  by another worktree is also shorter. It names the worktree by its folder,
  with the full path on hover and in the option that removes it. Its removal
  checkbox must be ticked before the branch can be deleted.
- **Commit text in other encodings.** With the Rust engine, a commit recorded
  in another encoding (`i18n.commitEncoding`, for example ISO-8859-1) showed
  garbled names and messages, and a subject after blank lines was lost. The
  engine now decodes it as Git prints it, and hands encodings it cannot
  match exactly to Git.
- **Author Date ordering shows the right first page.** With the Author Date
  commit ordering, a commit authored recently but committed long ago could
  be missing from the first page. The engine now ranks the whole history, as
  Git does, which takes longer on very large repositories.
- **The GGL Diff tab and large files.** A file above 64 MiB is reported as
  too large instead of being read whole, or shown empty when read through
  Git.
- **Submodules in the GGL Diff tab** show the `Subproject commit` line `git
  diff` shows, instead of an empty side.
- **A repository whose refs cannot be read** shows Git's error instead of an
  empty graph.
- **Remote branches under `changes/`** are shown with the Rust engine too, as
  Git always showed them.
- **Worktree dialogs and their text.** The status shown while a worktree is
  created, removed, pruned or checked no longer ends in dots that the dialog
  already adds. A dialog without inputs no longer shows an empty table, and a
  list in a dialog scrolls in a block of its own. Error text wraps beside the
  error icon, not under it. Remove Worktree's button reads **Remove** instead
  of **Yes**, and a checkbox whose label runs to two lines keeps its box beside
  the first line.
- **The remote checkout prompt.** It has a clearer title, shows an invalid
  branch name's error under its field, and names the folder of a worktree that
  holds the branch, with the full path on hover.

The Rust engine is now `1.0.32`. Its fixes adapt parts of upstream commits
`f007528`, `634ca6c` and `ff4aafe` of `neophack/vscode-git-graph-rs`; see
`engine/NOTICE.md`.

## [1.10.0] - 2026-11-08

"The Worktrees": every Git worktree of a repository, seen and managed from
the graph, with tag badges that say which remote holds a tag and push and
checkout defaults that follow Git.

### Added

- **See where each branch is checked out.** A branch checked out in another
  worktree carries a folder segment on its badge, and its tooltip and menu
  header name that worktree's folder and path, and whether it is locked or
  missing. A commit that another worktree has checked out as a detached
  HEAD, which no branch reaches, now appears in the graph as a marked row.
  Thanks to @KristjanESPERANTO for the request
  ([#37](https://github.com/PlohnenSoftware/git-graph-libre/issues/37)).

- **A Worktrees list.** The new Worktrees button in the toolbar lists the
  repository's worktrees, each with its branch or detached HEAD and whether it
  is the main, current, locked, missing or bare one. From the list you can
  open a worktree in a new window or this one, switch the graph to it, copy
  its path, remove it, repair one that was moved by hand, create a worktree,
  and prune stale entries after a preview
  ([#37](https://github.com/PlohnenSoftware/git-graph-libre/issues/37)).

- **See which worktrees have local changes.** When the Worktrees list
  opens, each other worktree is checked once for uncommitted changes, and
  its row says "clean", how many local changes it has, or "changes unknown"
  when the check could not finish. Nothing is checked on a refresh
  ([#37](https://github.com/PlohnenSoftware/git-graph-libre/issues/37)).

- **Lock, unlock and move a worktree.** From the Worktrees list, or a
  branch held by another worktree: Lock Worktree… with an optional reason,
  Unlock, and Move Worktree… to a new folder. A locked worktree is never
  moved by force; it is unlocked first, by choice. After a move, the
  repository list and the graph follow the new path
  ([#37](https://github.com/PlohnenSoftware/git-graph-libre/issues/37)).

- **Open a worktree from the graph.** A branch checked out in another
  worktree offers **Open Worktree…**: open it in a new window or this one,
  add it to the workspace, reveal it in the file manager, or switch the graph
  to it. **Git Graph Libre: Prune Stale Worktrees…** is also in the Command
  Palette
  ([#37](https://github.com/PlohnenSoftware/git-graph-libre/issues/37)).

- **Create a worktree from the graph.** **Create Worktree…** on a branch, a
  remote branch, a commit or a tag opens one dialog: the folder (defaulting to
  a `<repo>.worktrees` folder beside the repository), what to check out — the
  branch itself, a new branch (a remote branch's new local branch tracks it),
  or a detached HEAD — and an optional lock with a reason. A branch already
  checked out in another worktree is refused up front, offering that worktree
  instead. Afterwards it asks whether to open the new worktree in a new
  window, add it to the workspace, switch the graph to it, or do nothing, and
  remembers the last choice, across a reload of the graph too. The folder
  has a Browse button, and a new `repository.worktreePathTemplate` setting
  changes the default folder: `${repo}` and `${branch}` are filled in, and a
  relative path is taken from the repository's parent folder
  ([#37](https://github.com/PlohnenSoftware/git-graph-libre/issues/37)).

- **Worktrees in the repository dropdown.** A repository's worktrees are
  listed together under it, labelled with their branch, including worktrees
  nested inside it. With the new setting
  `git-graph-libre.repository.worktreesOutsideWorkspace` (on by default),
  linked worktrees outside the workspace are listed too, marked "outside
  workspace", and added when chosen. When Git refuses several worktrees of
  one repository for ownership, a single confirmation lists every folder to
  trust
  ([#37](https://github.com/PlohnenSoftware/git-graph-libre/issues/37)).

- **Bare repositories with worktrees.** In the bare-clone-plus-worktrees
  layout, the repository dropdown shows the bare repository as a header
  ("<folder> · bare repository") above its worktrees. Selecting the
  header opens nothing, since a bare repository has no working tree to graph
  ([#37](https://github.com/PlohnenSoftware/git-graph-libre/issues/37)).

- **Free a branch that a leftover worktree blocks.** Delete Branch on a branch
  checked out in another worktree now offers to remove that worktree first, then
  deletes the branch. A worktree with uncommitted or untracked files is removed
  only after a second confirmation that lists them, a locked worktree is
  unlocked first and never forced twice, and a stale entry whose folder is gone
  is removed with no warning. The branch menu also gains Repair Worktree (for a
  worktree moved by hand) and Prune Stale Worktrees, which previews what it
  removes. Thanks to @rbalet for the request
  ([#38](https://github.com/PlohnenSoftware/git-graph-libre/issues/38)).

- **Checking out a remote branch whose local branch exists asks what to do.**
  Checkout Branch on a remote branch used to end in Git's "a branch named …
  already exists" whenever the local branch was already there. It now finds
  that branch first — by the name it would create, or because a local branch
  already tracks the remote branch under another name — and offers to switch
  to it, switch and fast-forward it to the remote branch (fast-forward only,
  never a merge, and no network), or create a branch with another name. A
  branch checked out in another worktree offers that worktree instead.
  Thanks to @rbalet for the request and @cktgh for the analysis in the
  duplicate report
  ([#45](https://github.com/PlohnenSoftware/git-graph-libre/issues/45)).

- **Tag badges say which remote holds the tag.** A tag badge gains a remote
  segment when that remote holds the identical tag object, checked in the
  background with `git ls-remote`, without prompts, and with an unreachable
  remote reported as unknown rather than absent. The new setting
  `git-graph-libre.repository.showTagRemotes` chooses `"origin"` (the
  default: only `origin` is checked and shown), `"all"` (every remote) or
  `"off"` (no remote is contacted, and badges look as before), and takes
  effect without a reload. Thanks to @rbalet for the request and the pull
  request ([#46](https://github.com/PlohnenSoftware/git-graph-libre/issues/46),
  [#47](https://github.com/PlohnenSoftware/git-graph-libre/pull/47)).

### Changed

- **Branch actions know about worktrees.** For a branch checked out in
  another worktree, Checkout becomes Open Worktree…, and Pull and Fetch into
  Local Branch, which Git refuses there, are no longer offered; the menu
  header says why. Rename says that the other worktree follows the new name
  ([#37](https://github.com/PlohnenSoftware/git-graph-libre/issues/37)).

- **The Rust engine** is built on gix 0.90 with refreshed dependencies. It
  now refuses any repository Git itself does not trust, and every read it
  serves is proven to match Git on linked worktrees: authors and statistics
  count other worktrees' HEADs, as `git log --all` does, and a worktree that
  was removed or moved is no longer read from a stale handle.

- **A click opens the status popup at once.** Clicking the status dot or the
  "Ready" text beside it shows the Git, Rust engine and graph-load details
  without the hover pause, and every click works, not only the first. The
  popup stays open while the pointer is over the dot or the popup, and closes
  once it leaves.

### Fixed

- **Merge lines continue beyond the loaded history.** A merge could show only
  one parent connection when its other parent fell outside the loaded page,
  even though commit details listed both. Each unloaded parent now keeps a
  continuation line, which connects to its commit after loading more history.
  Only a parent that more history can bring gets one: with Follow First
  Parent Only, a merge's other parents get none, and an author filter draws
  none. Thanks to @Arezim for the fix
  ([#51](https://github.com/PlohnenSoftware/git-graph-libre/pull/51)).

- **The existing-branch checkout dialog is easier to scan.** Switch,
  fast-forward and create-another-branch actions have aligned rows with
  short labels and explanations. Long branch names wrap within the popup,
  and its title and Cancel button stay visible while the choices scroll.

- **Checking out a remote branch suggests its full name.** The name in the
  prompt was the last path segment, so `origin/feat/admin-gui` suggested
  `admin-gui`, and the next checkout of that branch failed because a branch
  with that name already existed. It now suggests `feat/admin-gui`. Thanks to
  @cktgh for diagnosing it and @rbalet for reporting it
  ([#45](https://github.com/PlohnenSoftware/git-graph-libre/issues/45)).

- **A checkbox toggles from anywhere on its row, in every popup.** Only the
  box and its text reacted before; a click on the rest of the row, right of
  the text, did nothing. Now the whole row is the click target in the dialogs
  and for each boolean setting in the Settings popup's Extension tab. Locked
  checkboxes still refuse the change and keep their explanation. Thanks to
  @rbalet for the request
  ([#41](https://github.com/PlohnenSoftware/git-graph-libre/issues/41)).

- **The Push Branch dialog starts from what `git push` would do.** It
  pre-checks the remote that a plain push uses: the branch's `pushRemote`,
  then `remote.pushDefault`, then its upstream's remote, then `origin`.
  Set upstream is ticked only for a branch with no upstream yet. Set upstream
  was ticked for every push before, and with several remotes checked, tracking
  ended on whichever one was pushed last; it now goes to the first remote
  only, the pre-checked one. Thanks to @cktgh for the request
  ([#36](https://github.com/PlohnenSoftware/git-graph-libre/issues/36)).

- **A graph opened on a linked worktree refreshes.** Commits, checkouts and
  fetches made outside the extension were missed in a linked worktree, and
  every graph missed another worktree checking out, being locked, added or
  removed. Both are watched now
  ([#37](https://github.com/PlohnenSoftware/git-graph-libre/issues/37)).

- **A linked worktree shows its repository's identity.** Its local
  `user.name` and `user.email`, which Git reads from the repository's shared
  config, were missing on the Rust engine path; both backends now agree.

- **Telemetry no longer counts a nested worktree as a submodule.** A linked
  worktree placed inside its main worktree was reported as submodule use.

## [1.9.0] - 2026-10-20

"The Diff": compare any two points in history, a diff tab of Git Graph
Libre's own, and diff details that match Git.

### Added

- **Compare any two commits.** Ctrl/Cmd-click two commits, right-click, and
  choose **Compare Selected Commits**. The comparison view that "Compare
  with HEAD" already used opens between them, older to newer. Thanks to
  @JFingerle for asking for this
  ([#26](https://github.com/PlohnenSoftware/git-graph-libre/issues/26)).
- **Compare with anything that names a commit.** **Compare With…** in the
  commit, branch and tag context menus takes a commit SHA, a branch, a tag
  or an expression such as `HEAD~2`, suggesting `HEAD` and the loaded
  branches and tags as you type, and compares with it. A name that doesn't
  resolve to a commit gets a clear error rather than an empty comparison.
  This is the second half of
  [#26](https://github.com/PlohnenSoftware/git-graph-libre/issues/26).
- **A comparison says what it compares.** Its details read "Comparing
  *base* → *compare*", with branch or tag names where they're known, and
  the diff tabs it opens carry the same labels. A **Swap** button turns the
  comparison around.
- **Compare a commit with the working tree.** **Compare with Working Tree**
  lists every file that differs between a commit and the files on disk, as
  `git diff <commit>` does. Each file's diff shows the working copy on the
  right.
- **Open a comparison in your own diff tool.** **Open in External Diff
  Tool**, in a comparison's header, hands both sides to the tool set in
  Git's `diff.tool` (Meld, Beyond Compare, KDiff3, …) through
  `git difftool --dir-diff`. With no tool configured, it tells you how to
  set one instead of failing silently.
- **The GGL Diff tab.** A side-by-side diff tab of Git Graph Libre's own.
  The Rust engine reads both sides in process and diffs them with a Rust
  port of VS Code's own diff algorithm, so lines and characters are
  highlighted as VS Code's diff editor highlights them. It follows your
  `diffEditor.ignoreTrimWhitespace`, `maxComputationTime`, `maxFileSize`
  and `hideUnchangedRegions.*` settings, so with
  `diffEditor.hideUnchangedRegions.enabled` on, unchanged regions collapse
  and expand there as well. `F7` and `Shift+F7` move between changes, and
  long files stay fast because only the visible rows are drawn. The tab
  stays loaded in the background, so later opens are quicker.
  - **Open in GGL Diff** appears on each changed, staged and untracked file
    in VS Code's Source Control view, as an inline icon and in its
    right-click menu.
  - **Open in GGL Diff** is also in the file context menu in commit
    details and comparisons, beside **View Diff**, and can be hidden
    through `contextMenuActionsVisibility`. A plain click on a file still
    opens VS Code's diff editor.
  - The tab is offered only where the Rust engine is running. Without it,
    the Source Control icon doesn't appear, and the commit-details entry
    opens VS Code's diff editor instead.
- **Type changes are shown.** A file that became a symbolic link, or
  stopped being one, used to drop out of file lists on both backends. It
  now appears with its own "Type changed" badge and opens like a modified
  file.
- **Open the log file, or copy its recent lines.** **Open Log File** opens
  the current window's Git Graph Libre log in an editor, and **Copy Recent
  Log** copies its last 200 lines, so a bug report no longer needs the log
  folder found on disk. Both are in the Command Palette, beside **Show
  diagnostics** on the startup screen, and in the Hidden menu. The log
  stays on your machine; nothing is sent.
- **Copy a diagnostics report.** **Git Graph Libre: Copy Diagnostics
  Report** puts what a bug report needs in one place: editor, extension,
  operating system, Git, the Rust engine and which backend answered, the
  names of the settings you changed (never their values), your
  repositories and their remotes, and the recent log. Copy it to the
  clipboard, open it as a document to review first (with folder names
  only, if you prefer), or open a prefilled GitHub issue. Credentials in
  URLs are redacted, no config contents are included, and nothing is sent
  until you paste or submit it yourself. **Show Diagnostics** now writes the
  same report, and the status popup links to it and to the log
  ([#31](https://github.com/PlohnenSoftware/git-graph-libre/issues/31)).
- **The log explains a failure on its own.** Each window's log now opens
  with what the extension runs with: versions, platform, time zone offset,
  backend, Git and the engine. Every graph and repository-info load writes
  a result line with counts and any error, a read the engine hands to Git
  says exactly why, and an error the webview received or a failure screen
  it showed is recorded too. Counts and fixed names only, with credentials
  redacted.
- **A Contributors tab.** The settings popup gains a third tab thanking
  everyone who built Git Graph Libre and the projects it grew from: the
  original Git Graph and the neo-git-graph fork, both MIT-licensed, and the
  MIT-licensed Rust engine, each era with its people. It also names the AI
  agents that co-authored commits in cooperation with them.
- **Every diff read names its backend.** Git Graph Libre's output now logs
  a line, with a file count, whenever the Rust engine serves file text,
  commit details or a comparison. Until now only reads that went to the Git
  command line left a trace
  ([#31](https://github.com/PlohnenSoftware/git-graph-libre/issues/31),
  the diff-read part).

### Changed

- **The settings popup is called Settings.** It holds extension settings as
  well as the repository's, so the gear button and the popup no longer say
  "Repository Settings".
- **Merge commits are compared with their first parent.** Their details
  list the files the merge changed against its first parent and say so
  ("Changes compared with the first parent"). The command line used to
  list the second parent's files as changed too, and their diffs opened
  with both sides identical. Both backends now agree, so merge commits no
  longer send commit details to the command line.
- **Repositories that use `git replace` stay on the engine.** The Rust
  engine handed every read in such a repository to the Git command line,
  because the library it uses (gitoxide's `gix`) applied replacements
  wrongly. It now reads them itself, with results checked against Git.
  `gix` now comes from gitoxide's repository at a pinned commit that
  carries this and the two fixes above, ahead of its next release.
- **Licensing notices for VS Code's diff algorithm.** The port is a
  translation of MIT-licensed code from Microsoft's VS Code. `NOTICE.md`
  and `LICENSE.mit` now carry Microsoft's notice, and the engine declares
  its license as `AGPL-3.0-or-later AND MIT AND BSD-3-Clause`. The
  BSD-3-Clause part covers the port of fdlibm's logarithm, which keeps the
  diff identical to the one VS Code computes.

### Fixed

- **Stash details on the Git command line.** A stash's files were listed
  once per stash parent, so some appeared two or three times, a file from
  outside the stash could appear, and an untracked file showed as deleted.
  They're now listed once, as `git stash show --include-untracked` lists
  them. The engine was already right.
- **Untracked files in a stash.** They're marked as untracked, and their
  diff and file view open the stashed copy; both used to open empty. Their
  line counts also appear on the engine path.
- **Line counts that match Git.** The engine's `+N/−M` now agrees with
  `git diff --numstat`. Lines are counted with their line endings, empty
  files are followed through renames as Git follows them, submodule
  changes count as Git counts them, and the diff underneath matches Git's
  own (across the last 500 commits of Git's repository, every file's
  counts agree).
- **Renames in large commits.** A commit that moves and edits many files at
  once, with more than a thousand deleted-and-added pairs, listed them as
  separate adds and deletes on the engine. They are now paired as renames,
  as Git pairs them.
- **Headers stay put while you scroll.** The settings popup's title row and
  close button, and the Summary and Files section headers in commit
  details, comparisons and the staging panel, now stay in place while their
  content scrolls beneath them.
- **Remotes stay visible without a global Git config.** On a machine with
  no `~/.gitconfig` (a fresh container, VM or user account), the graph hid
  Fetch and Push All Tags and emptied the author and tag filters and the
  stash list, as if the repository had no remote. A missing config file
  now just means no global identity, on both backends
  ([#30](https://github.com/PlohnenSoftware/git-graph-libre/issues/30)).
- **The Source Control title button opens the repository you clicked.**
  With several repositories in the Source Control view, the Git Graph Libre
  button in a repository's title bar opened the last active repository's
  graph. It now opens that repository, or switches an open graph to it.
  Thanks to @FelipRamis for the report and the suggested fix
  ([#32](https://github.com/PlohnenSoftware/git-graph-libre/issues/32)).

## [1.8.1] - 2026-10-17

### Added

- **The status indicator says what is working.** Rest the pointer on the
  status dot and its text for a moment, or focus it with the keyboard, and a
  popup lists the Git command line (with its version), the built-in Rust
  engine (its version and build, or why it is not running), and which of the
  two answered the last graph load — and if it was the command line, why.
- **A platform where the engine cannot start says so.** When the engine is
  missing, fails to load, or comes from a different build, the indicator turns
  amber and reads "Ready (Rust engine unavailable)". The extension keeps
  working fully through the Git command line, as before; only the speed
  differs. Choosing `"git-cli"` for `backend` is a choice rather than a fault,
  so it stays green.
- **The output channel records whether the engine started.** Each time the
  graph is built, Git Graph Libre's output names the engine's version and
  build, or the reason it is unavailable.
- **A repository Git refuses for its ownership can be trusted from the
  graph.** Git turns away a repository whose folder belongs to another user
  (its `safe.directory` check) — common in containers, WSL and shared drives
  — and the graph used to report that as "no Git repository". It now names
  the problem, separately from VS Code's own Workspace Trust and from a
  missing Git, and offers **Trust this repository in Git**. A confirmation
  shows the exact entry first: only that one directory, spelled the way Git
  reports it, is added to your global `safe.directory` list — never `*`, a
  wildcard, or a parent folder. Where another repository in the workspace did
  open, **Git Graph Libre: Trust Repository in Git…** in the Command Palette
  offers the same.
- **The graph recovers in the tab you already have open.** Once trust is
  granted — from the graph or from any terminal — or Git or the search depth
  is fixed, the open tab notices within seconds and shows the graph, with no
  window reload and no reopening.
- **Graph tabs come back after a restart.** An open graph tab is restored with
  its window, like any other editor tab. The new
  `git-graph-libre.restoreTabOnStartup` setting (on by default) turns that off.
- **A startup screen that says what it actually found.** When no graph can be
  shown, the screen lists what was observed instead of one generic guess: the
  Git command line with its version or the error it gave, each repository
  folder as found, not found, or not verifiable, and what the Rust engine
  detected — even with Git missing, in which case it also says that Git is
  still needed for everything the command line does. The same component
  details as the status indicator's popup are shown underneath.
- **No repository yet is an empty state, with a fix on the spot.** When the
  workspace simply has no repository at the current search depth, the screen
  says so plainly and lets you raise the search depth and search again right
  there; the depth is saved for this workspace only.
- **Diagnostics follow every request.** Git Graph Libre's output now logs each
  Git command and each Rust engine call a request made, how long it took and
  whether it worked, and why a read went to the command line instead of the
  engine — with a request id, so lines from overlapping requests can be told
  apart. Credentials stay redacted, and none of this is sent anywhere.
- **Telemetry counts failure screens.** With telemetry accepted, each distinct
  failure screen that appears (Git trust required, Git unavailable,
  repository access failed, graph load failed) is counted once, and the
  no-workspace and no-repository screens once each as empty states — the
  category only, never a path or an error message. Polling or retrying the
  same screen does not count again. See the README's Telemetry section.

- **Reload once with the Git CLI, from the Hidden menu.** The menu behind a
  double right-click on the version can now reload the graph once through
  the Git command line, whatever the `backend` setting says — an escape
  hatch for when the Rust engine's answer is in doubt. The setting itself
  is left alone, and the status popup names the reload as the reason the
  command line answered. (Forcing the command line permanently remains
  `git-graph-libre.backend: "git-cli"`.)
- **Show diagnostics, from the Hidden menu.** The same menu also opens Git
  Graph Libre's output — every Git command and engine call, with timings and
  why each read went where it did — exactly as the startup screen's **Show
  diagnostics** button does, so it is one click away while a graph is open
  too.
- **Telemetry can now see the engine failing.** Beside the existing
  once-per-session "the engine served a read" signal, the extension records
  — each at most once per session, and only with telemetry accepted — that
  the engine could not start (which of five fixed reasons, nothing else),
  that it failed a read, that it handed a read back to the command line,
  and that the one-off CLI reload above was used. See the README's
  Telemetry section for the full list of what is sent.

### Changed

- **Author Date no longer sends the graph to the Git command line.** With
  `dateType` at its default, `"Author Date"`, every graph load used to skip
  the engine; the engine now reports author dates itself, so the default
  configuration gets the faster path. The dates shown are the same ones as
  before, which is checked against `git` on a history whose author and commit
  dates disagree.
- **The Rust engine reads only repositories Git has accepted.** The engine
  would open a repository Git refuses for its ownership. It is now offered
  a repository only after Git confirmed it can read it; until then, and as
  soon as a read sees Git refuse it, the command line answers instead, which
  reports the refusal rather than quietly working around it. The status
  popup names this as the reason when it applies.
- **The installed extension drops engine binaries for other platforms.**
  The one published package carries the Rust engine for every platform
  (about 33 MB of binaries once installed); on first activation the
  extension now deletes the ones your machine can never load, keeping
  only your platform's. Nothing changes about what you download or how
  updates arrive — a new version simply prunes itself again.
- **One Rust engine for every Linux, glibc and musl alike.** Linux used to
  get two engine builds per architecture, one for glibc systems and one for
  musl systems such as Alpine. It now gets one, which runs on both — from
  glibc 2.28 (Debian 10, Ubuntu 20.04, RHEL 8 and later) to Alpine — so the
  package is about 4 MB smaller. Nothing to do on your side; the engine
  behaves exactly as before on every system.
- **A switched-off engine now shows on the status strip.** With
  `git-graph-libre.backend: "git-cli"` the strip used to read plain
  "Ready" with the same filled green dot as a running engine, and only
  the hover popup told the two apart. It now shows the green as a hollow
  ring reading "Ready (Rust off)", so an accidental switch-off is
  discoverable at a glance — still not the amber of an engine that
  failed to start, because choosing the command line is not a fault.
- **The signature column no longer holds up the graph.** Signature
  verification runs GPG once per signed commit, so the page now renders at
  once with the column pending and the signatures fill in as they are read.
  Showing the column no longer sends the whole load to the Git command
  line either: the Rust engine serves those loads, and verification stays
  on the command line where it belongs.

### Fixed

- **The graph no longer stays stuck after a passing load error.** A refresh
  that brought back the same commits after an error kept the error screen
  up, because an unchanged list skipped redrawing; the graph now redraws
  whenever the commit table is not on screen.
- **Commits at the edge of the loaded window no longer pose as roots.**
  The square marker meant "root commit", but any commit whose parents
  were below the loaded page (or outside the current filter) got one
  too, so a partially loaded history looked full of root commits. The
  square is now reserved for commits git itself reports parentless;
  a commit whose parents simply are not loaded yet keeps its circle.

## [1.8.0] - 2026-10-16

There is no 1.7.0 release. That version number opened the Rust engine line
and was analyzed during development but never tagged or published, so its
work ships here as 1.8.0 — the same call as 1.4.3 and 1.5.1 before it. The
sequence is v1.6.2 → v1.8.0.

Thanks to Thomas KT Chan (@cktgh) for these pull requests:

- [#22](https://github.com/PlohnenSoftware/git-graph-libre/pull/22): context
  menu scrolling
- [#23](https://github.com/PlohnenSoftware/git-graph-libre/pull/23):
  multi-select quick toggling
- [#24](https://github.com/PlohnenSoftware/git-graph-libre/pull/24): the
  `--no-commit` option
- [#25](https://github.com/PlohnenSoftware/git-graph-libre/pull/25): Enter
  confirms dialogs

### Fixed

- **A context menu taller than the window stays inside it and scrolls.**

### Added

- **Enter confirms a dialog.** In any dialog with a primary action, such as
  Create Branch, pressing Enter does the same thing as clicking that button.
  Enter inside a message box still inserts a line break.
- **The branch, author, and tag filters can flip every matching row at
  once.** Enter in the filter box, or the check button beside it, checks each
  visible row that is unchecked and unchecks each visible row that is checked.
- **Cherry Pick, Revert, and Pull can stage the changes without committing.**
  The dialog has the same option the merge dialog uses.
- **Searching history is about eight times faster**, and no longer starts four
  `git` processes for one search. Measured on a real 1,036-commit repository:
  62 ms to 8 ms. What it matches is unchanged — the same literal text search
  over messages, the same author and commit-hash matching, in the same order.
- **The graph opens roughly four times faster.** Measured on a real
  1,036-commit repository: the work behind opening the view went from 69 ms to
  16 ms, reading the branch, tag, remote and stash lists from 60 ms to 8 ms,
  and loading a page of commits from 12 ms to 8 ms. Loading commits no longer
  starts a `git` process at all.
- **The engine is about 1.4 MB smaller per platform**, after removing code
  that could never be reached — around 10 MB off the download.
- **A built-in Git engine, so the graph stops waiting on `git` processes.**
  Reading a repository — opening the graph, loading a page of commits, opening
  commit details, comparing two commits, reading a file at a revision — now
  happens inside the editor process against the repository's object database,
  instead of starting a `git` process and parsing what it prints. The
  repository stays open for the session, so the cost that used to be paid on
  every read is paid once.
- **`backend`** (`"auto"` or `"git-cli"`, default `"auto"`) chooses between
  that engine and the previous behavior. `"git-cli"` is a complete opt-out:
  the engine is not even loaded.

### Changed

- **"Load more" now loads 750 commits at a time instead of 100**, and the graph
  opens with 250 rather than 300. The first page appears a touch sooner, and
  scrolling further into history pauses roughly seven times less often.
  `initialLoadCommits` and `loadMoreCommits` remain configurable if you want
  the old behavior.

### Fixed

- **Searching for text containing `(` or `[` no longer fails the Find
  dialogue.** A query with an unbalanced bracket made Git reject the search
  outright and the dialogue reported an error instead of results. Author
  matching is unchanged otherwise — it still matches names and email addresses,
  ignoring case.
- **Signed tags keep their badge, and `origin/HEAD` keeps its label**, without
  the extension running extra `git` commands to find either out. Both are now
  read directly from the repository along with everything else on the row. A
  lightweight tag pointing at a signed commit is correctly *not* marked as a
  signed tag, matching `git` itself.
- **The author filter lists everyone who has contributed**, not only the people
  whose commits are reachable from the branch you have checked out. Anyone whose
  work is on another branch — a remote branch you have fetched but not checked
  out, say — was silently missing from the dropdown.

### Changed

- **Everything that the engine cannot answer exactly is still answered by
  `git`, and that is deliberate rather than temporary.** Recovered history
  (`repository.includeReflog`, `repository.includeUnreachableCommits`),
  commit signature status, custom branch glob patterns, Author Date, topo
  ordering, and every operation that writes to the repository all keep the
  behavior they had in 1.6.2 — the extension decides which side answers
  before it asks, so these never silently change. Every read is implemented
  twice and the two are tested against each other on real repositories.
- **A platform without the engine loses nothing but the speed.** The engine
  is compiled for Windows, macOS and Linux on x64 and arm64, including Alpine
  and other musl-based systems. The one desktop platform without a compiled
  engine is 32-bit ARM, where the extension installs the same and runs
  entirely on `git` — as does any installation where the component fails to
  load.
- **The engine is built reproducibly.** The compiler version is pinned in the
  repository and the build erases the machine-specific paths that would
  otherwise end up inside the binary, so the same source produces the same
  bytes wherever it is built. Anyone can rebuild what ships with one command
  and compare.
- **There is still one download.** The release carries every platform's
  engine in a single package and each installation uses the one it can run,
  so installing by hand means picking one file rather than matching your
  processor and operating system against a list. The package is
  correspondingly larger than 1.6.2's.

See [engine/NOTICE.md](engine/NOTICE.md) for what the engine is, where it came
from, and the license terms it arrived under.

## [1.6.2] - 2026-09-22

### Fixed

- **A repository's own subfolders are no longer offered as separate
  repositories.** The check behind repository discovery asked Git whether a
  path was *inside* a working tree, which is true of every subfolder of one.
  A folder created inside an already-open repository — `src/`, `internal/`,
  `web/` and the like — could therefore be registered as a repository in its
  own right in the dropdown, and stayed there, because the same check also
  backed the periodic validation that would otherwise have dropped it. It now
  asks for the working tree's root and compares that instead. Both paths are
  reduced to a canonical form first, so a repository opened through a symlink,
  on a Windows drive letter whose case differs, or with a trailing separator
  is still recognized. Thanks to [Arezim](https://github.com/Arezim), who
  contributed this fix in
  [#9](https://github.com/PlohnenSoftware/git-graph-libre/pull/9).

### Changed

- The README's licensing link pointed at a document that had never been in the
  repository. It now points at [NOTICE.md](NOTICE.md), which carries the
  licensing strategy and the provenance of the incorporated MIT material, and
  at [LICENSE.mit](LICENSE.mit), which carries the preserved MIT notices and
  the per-era contributor rosters.
- A development test fixture built a real repository with tag signing disabled
  but commit signing left alone, so on a machine configured to sign every
  commit it waited on an interactive passphrase prompt rather than running.
  Nothing about the extension changes. Thanks to
  [Arezim](https://github.com/Arezim), who contributed this fix in
  [#8](https://github.com/PlohnenSoftware/git-graph-libre/pull/8).

## [1.6.1] - 2026-09-17

### Changed

- Releases are published to the [Open VSX Registry](https://open-vsx.org)
  again, alongside the VS Code Marketplace, so VSCodium, Cursor, Gitpod and
  Eclipse Theia can install the extension from their own registry. Both
  publishes use the same VSIX that is attached to the GitHub release, and
  either is skipped when its token is not configured. No change to the
  extension itself — this release exists to put 1.6.0's feature set on the
  second registry.
- Development toolchain updated to current releases (Biome 2.5.13, Vitest
  5.0.1, vsce 4.0.0, jsdom 30, esbuild 0.28.2). `@types/vscode` stays pinned to
  the declared `engines.vscode`, so the minimum supported VS Code is unchanged
  at 1.98.

## [1.6.0] - 2026-09-10

Stashes now appear in the graph itself, uncommitted changes group into folders
you can stage in one drag, and the dialogs were rebuilt on a single control
system. Includes everything prepared for 1.5.1, which was never released.

### Added

- **Stashes appear as rows on the graph.** Each stash renders directly above
  the commit it was taken from, marked with a ring-and-dot node, a stash
  badge, its message, date, and hash. Clicking one opens read-only commit
  details, right-click gives the same stash menu as the list, find matches its
  selector, message, and hash, and ArrowUp/ArrowDown steps onto it. Gated on
  the existing per-repo "Show stashes" toggle.
- **Choose where stashes appear.** `repository.stashDisplay` (`"table"`,
  `"graph"`, or `"both"`, default `"both"`) selects whether stashes show in
  the list above the graph, as rows on the graph, or both. It is scoped by the
  per-repo "Show stashes" toggle, so turning that off still hides them
  everywhere.
- **Uncommitted changes group into folders, and a folder stages in one drag.**
  The Staged and Unstaged panes show a folder tree instead of a flat list,
  with collapsible folders that follow the existing "compact folders" setting.
  Drag a folder to the other pane to stage or unstage everything under it in a
  single action. A collapsed folder stays collapsed across the refresh each
  staging action triggers.
- **Choose how uncommitted changes are listed.**
  `uncommittedChanges.fileViewMode` (`"tree"` or `"list"`, default `"tree"`)
  switches that panel between the folder tree and the flat path list it had
  before. Right-click the uncommitted-changes row for a checked "Group by
  folder" item, or set it in the settings hub.
- **The create-branch dialog can check the new branch out for you.**
  `dialog.createBranch.checkout` (default `true`) pre-checks "Check out", so
  creating a branch and switching to it is one action instead of two. Clearing
  the checkbox creates the branch without moving `HEAD`.

### Changed

- **The stash list moved out of the footer to above the graph.** It sits
  between the status strip and the toolbar, and folds away once you scroll —
  the same treatment the readiness strip gets, so the toolbar and column
  headers keep the space.
- **Every popup shares one title and one width.** The opening line of a
  dialog is now a title — a step up in size with real space beneath it,
  instead of the message and the first field sitting on consecutive lines —
  and all popups share a baseline width, so opening a confirmation after a
  form no longer resizes the panel under your pointer.
- **Dialogs share one control system.** Fields use the same 28px control
  metric and 4px radius as the toolbar, on one row rhythm, with labels aligned
  to their control instead of floating above it. Checkbox labels sit beside
  their box on a full-width row, form dialogs keep a stable width instead of
  resizing per field, focus rings clear the input border instead of doubling
  it, and buttons are equal-width with a visible keyboard focus ring.
- **Checkboxes are drawn by the extension instead of the platform.** Every
  checkbox keeps its native behavior and now renders from one shared rule set
  on VS Code's own checkbox tokens, marked by a check mark rather than a fill,
  with hover, focus, disabled, mixed, high-contrast, and reduced-motion
  states.
- **Push dialogs group their remote checkboxes under a "Remotes" heading.**
  Cloning a fork with the `gh` CLI creates a remote literally named
  `upstream`, which put "Push to upstream" directly beside "Set upstream" —
  `git push -u`, a different thing pointing at a different repository. The
  remote rows now sit under a labelled, indented group, so a remote reads as a
  remote. Applies to Push Branch, Push Tag, and Push All Tags.
- **Remote segments of a grouped branch badge read as part of the badge.** The
  divider between the local name and each abbreviated remote name is drawn
  from the badge foreground rather than the neutral border.
- **The output channel has warning and error levels.** Repository scans log a
  one-line summary naming the Git binary and search depth, so a scan that
  comes back empty because `git.path` points at something unusable says so
  instead of failing silently.

### Fixed

- **Changing the `git.path` setting now re-scans workspace repositories.**
  The new binary was adopted for later Git calls, but repositories found with
  the old one were never revalidated, so a corrected path left a stale or
  empty repository list until reload.
- **The graph stayed aligned for commit details but not the staging panel.**
  Opening a commit's details stretches the graph so the commits below stay
  level with their rows; opening the uncommitted-changes panel did not, and
  every dot below it drifted. Both panels now expand the graph the same way.
- **The stash marker's ring was never drawn.** Its lane color was set as an
  SVG presentation attribute, which CSS outranks, so the rule that gives every
  node a background-colored halo repainted the ring invisible — only the inner
  dot showed. The ring is also smaller with a thicker band, so it reads at the
  default row height.
- **Create Branch from Stash shows the "Check out" checkbox, locked on.** It
  had no checkbox at all, unlike the other create-branch dialogs.
  `git stash branch` always checks the new branch out, so the option cannot be
  turned off — the row is now where you expect it, in its forced state, with a
  question mark and a bubble explaining why. This is the standing treatment
  for any setting Git does not let you choose.

### Telemetry

- Two new once-per-session signals, both a yes/no about a feature being
  *shown* and carrying nothing else: `view.stashRows` when a stash row
  appeared in the graph, and `view.uncommittedTree` when the staging panel
  actually grouped changes into folders. Both are recorded only when the
  feature took effect. Nothing about which repositories, branches, or files
  you have is sent; see the Telemetry section of the README for the complete
  list, which `code --telemetry` also reports.

## [1.5.0] - 2026-09-07

### Added

- **The uncommitted-changes row now opens a staging view.** Clicking it (or
  pressing Enter or Space on it) replaces the commit summary and file list
  with **Staged** and **Unstaged** panes. Drag a file from one pane to the
  other to stage (`git add`) or unstage (`git reset`) it — a whole pane is the
  drop target, so the empty space under the last row and a collapsed pane both
  accept a drop — and every row also carries a stage or unstage button for
  working without dragging. The panes share the commit details panel's resize
  handle, so mouse and keyboard resizing behave exactly as they do there, and
  the row itself takes the selection tint and accent bar while its panel is
  open. A folder that is untracked as a whole appears as a single row and
  stages as a whole, the way `git status` reports it. Staging refreshes the
  graph and both panes together, and a failure is reported like every other
  action.
- **Every setting in the settings hub now has a real name, in your language.**
  The Extension tab used to label each setting with its raw configuration key —
  `commitDetails.fileViewMode` — and show its description in Visual Studio
  Code's language rather than the graph's. Each of the 35 settings now carries
  a proper title translated into all five languages, and the full key is still
  there on hover for when you need to paste it into `settings.json`.
- **Merge is now offered on remote branch labels.** Right-clicking a remote
  branch such as `origin/main` shows **Merge into current branch…** beside the
  actions that were already there, using the same dialog and the same options
  as merging a local branch — so a remote branch no longer has to be fetched
  into a local one first just to merge it. Like every other context-menu
  action it can be switched off through
  `git-graph-libre.contextMenuActionsVisibility` (as `remoteBranch.merge`),
  and it is enabled by default. Requested in
  [#2](https://github.com/PlohnenSoftware/git-graph-libre/issues/2).
- **New settings `git-graph-libre.dialog.merge.noFastForward` (default `true`)
  and `git-graph-libre.dialog.pullBranch.noFastForward` (default `false`)**:
  they control whether **Create a new commit even if fast-forward is possible**
  starts ticked. The merge setting covers both merge dialogs — merging a branch
  and merging a commit — and the pull setting covers the pull-branch dialog.
  Both defaults reproduce the values those dialogs used to hardcode, so nothing
  changes until you set one. Localized in all five languages and available in
  the settings hub's Extension tab. Requested in
  [#3](https://github.com/PlohnenSoftware/git-graph-libre/issues/3).
- **Opening the staging view is now covered by the optional usage telemetry**,
  alongside the other features that work by *showing* something rather than
  being invoked. One yes/no signal is recorded at most once per session: that
  the staging panel was opened. Only the fixed event identifier is sent —
  nothing about which files or repositories were staged — and, as always,
  nothing at all is sent unless you have accepted telemetry.

### Changed

- **The webview stylesheets are now split by component.** The single
  `media/main.css` file has been divided into eight focused stylesheets —
  tokens, page shell, commit table, commit details, ref labels, toolbar,
  settings hub, and dialogs — loaded in the same order, so the rendered graph
  is unchanged. Only the file layout changed, to make future style work easier
  to review.
- **The repository now builds with pnpm 12.** `packageManager` pins
  `pnpm@12.3.4` and the workspace file uses pnpm 12's `allowBuilds` key in
  place of `onlyBuiltDependencies`. This concerns contributors only; the
  packaged extension is unaffected.

### Fixed

- **Color tints now mix in `oklab` instead of `sRGB`.** All seven
  `color-mix()` tints in the graph — row selection, the staging drop
  highlight, the signature badges, and the ref and reveal accents — mix a
  color toward transparency, and only a rectangular color space holds the hue
  exact while doing so. Tinted surfaces now stay the color they are derived
  from instead of drifting as they fade.
- **The settings hub follows the graph's language.** Switching the graph's
  language left the Extension tab in Visual Studio Code's language, because
  the setting descriptions are resolved on the extension side and nothing told
  that side which language the graph was showing.
- **A regional display language now finds its translation.** The settings hub
  matched Visual Studio Code's display language against a filename directly,
  so an editor reporting something like `pl-PL` found no `package.nls.pl-PL`
  file and dropped straight to English instead of falling back to Polish. It
  now uses the same exact → base → English order Visual Studio Code itself
  uses.
- **Changing any setting in the settings hub no longer breaks every context
  menu in the graph.** Saving a setting made the extension send its whole
  settings list back to the graph, and the graph took the stored value of
  `contextMenuActionsVisibility` — which is an empty object until you
  customize it — as the complete list of which actions are visible. Every
  right-click after that did nothing: on a commit, on a branch, on a tag, on
  the table header. Reloading the graph fixed it until the next setting change.
  The stored value is now filled in with the defaults on arrival, the same way
  it already was when the graph first opened.

## [1.4.2] - 2026-09-03

### Added

- **Git submodules show up as repositories of their own.** Repository
  discovery now reads the `path` entries declared in a repository's
  `.gitmodules`, checks that each one stays inside its parent and really is a
  Git repository, and adds it alongside the parent — nested submodules
  included. The repository dropdown keeps the plain names and draws each
  submodule indented under its parent with a connector, so the structure is
  visible without the paths being spelled out. `.gitmodules` is not watched
  live: a submodule added or removed while the window is open appears on the
  next repository scan, such as after reloading the extension. Thanks to
  [Kristjan ESPERANTO](https://github.com/KristjanESPERANTO), who contributed
  this feature in [#1](https://github.com/PlohnenSoftware/git-graph-libre/pull/1).
- **Submodule use is now covered by the optional usage telemetry**, alongside
  the other features that work by *showing* something rather than being
  invoked. Two yes/no signals are recorded at most once per session: that a
  discovered submodule was listed in the repository dropdown, and that the
  graph was actually opened on one. The repository paths those answers are
  derived from are compared inside the extension and never sent — nothing is
  recorded about which repositories or submodules you have — and, as always,
  nothing at all is sent unless you have accepted telemetry.

### Fixed

- **Submodule paths are normalized like every other repository path.** A
  discovered submodule's path is now stored with forward slashes, matching the
  rest of the extension; on Windows it would otherwise have been recorded with
  backslashes, which the parent/child comparisons do not match.

## [1.4.1] - 2026-09-03

### Fixed

- **Annotated tags can be created without a message.** The Add Tag dialog now
  labels the annotated message as optional and accepts it when empty.
  Lightweight tags continue to hide the field, and their action payload cannot
  carry a message.

## [1.4.0] - 2026-09-03

### Added

- **A language switcher behind a double right-click on the version** in the
  status strip above the graph. Picking a language re-renders the graph in it
  for that tab only — nothing is saved, and closing the tab restores the
  language Visual Studio Code is set to. The menu itself is always in English,
  so it stays usable when the interface is in a language you cannot read.
- **Every place that asks about telemetry now links to what is actually sent.**
  The consent notification has a **What Is Sent?** button, the screen shown
  while the question is open carries the same link, and the setting in the
  settings UI links there too.
- **Telemetry now records which translation you are reading**, alongside the
  language Visual Studio Code is set to. Only the two language identifiers are
  sent; the pair is what matters, since a display language with no matching
  translation is a request for one that does not exist yet.
- **Fetch tags from selected remotes.** Tags previously only reached your
  repository as a side effect of git's default tag-following during a fetch,
  so a tag pushed to a remote after you already had its commits stayed
  invisible until something else dragged it in. A new **Fetch Tags** action on
  the tag context menu runs `git fetch --tags` against the remotes you tick,
  with an optional prune that deletes local tags the remote no longer has. The
  toolbar Fetch dialog also gained a **Fetch all tags** checkbox that does the
  same across every remote.
- **Push All Tags**, a new toolbar action next to Fetch, pushes every local tag
  (`git push --tags`) to the remotes you tick, with the same bypass-hooks and
  force/force-with-lease options as the branch push dialog. Like Fetch, the
  button only appears once the repository has a remote.
- **Push Tag now asks where to push.** The dialog lists every configured remote
  as its own checkbox — your default push remote pre-ticked — and offers the
  bypass-hooks and push-mode options, instead of silently pushing to `origin`.
- **A dedicated view for repositories with no commits.** A freshly initialized
  repository used to show the same "No commits to show for this branch" row as
  a filter that matched nothing, which gave no hint about which situation you
  were in. It now gets a centered view with a graph icon, a heading, and a
  prompt to create your first commit, and the branch, tag, author, and remote
  branch filters are hidden while it shows, since none of them can do anything
  yet. The view only appears for a genuinely empty repository, so no
  combination of filters can trigger it.
- **Anonymous usage telemetry**, so development can be aimed at the features
  people actually use. It records which command or action ran and whether it
  succeeded, plus a once-per-session note of which settings you have changed
  from their defaults — only *that* they were changed, never what to. File
  names, paths, workspace and repository names, remote URLs, branch and tag
  names, commit hashes and messages, author identities, and your installed
  extension list are never sent, and the receiving service stores no IP
  addresses. Data goes to a small self-hosted service, not a third-party
  analytics provider. **Nothing is sent until you choose**: the new
  `git-graph-libre.telemetry.enabled` setting starts at `unset`, which sends
  nothing, and only `enabled` turns collection on. The extension asks on
  activation and again on each graph open until you answer — dismissing the
  notification is not an answer — and accepting while Visual Studio Code's own
  `telemetry.telemetryLevel` is off tells you that switch wins and offers to
  open it. Refusing is a single click on **Reject and Don't Show Again**, which
  stops both the sending and the asking for good. While the question is open the
  graph is replaced by a screen saying what is being waited for, with a **Set
  now** button that brings the notification back if it was dismissed; answering
  either way — including refusing — opens the graph. Alongside commands and actions,
  two features that work by *showing* something are recorded once per session
  when they actually take effect: recovered history appearing in the graph, and
  a signed tag being there to badge. `code --telemetry` shows the full
  declaration. See the README for details.
- **New setting `git-graph-libre.repository.fetchTagsByDefault`** (default
  `true`): controls whether the **Fetch all tags** checkbox in the toolbar
  Fetch dialog starts ticked.
- **New setting `git-graph-libre.repository.boldCheckedOutCommit`** (default
  `false`): opt-in bold rendering of the checked-out commit's message, so the
  commit you are sitting on stands out in the Description column.
- **New setting `git-graph-libre.repository.muteMergeCommits`** (default
  `false`): opt-in dimming of merge commit messages as a reading aid.
- All three new settings are localized in English, Dutch, Polish, Simplified
  Chinese, and Traditional Chinese, and are available in the settings hub's
  Extension tab.
- **Dutch (`nl`) localization**, covering the full interface and every setting
  description — the same coverage the other languages have.

### Changed

- The status bar above the graph — the readiness text and the version — is no
  longer selectable text, and shows a normal pointer instead of a text cursor.
  It is chrome, like the graph's column headers, and an I-beam there only
  invited selections that meant nothing.

- **Merge commits now render at full contrast by default.** Merge-commit
  dimming was previously hardcoded and unconditional; it is now gated on the
  new `repository.muteMergeCommits` setting, so existing users will notice
  merge rows getting brighter unless they enable the setting.
- **No commit message is bold by default any more.** The checked-out commit's
  message was previously bolded unconditionally; that emphasis is now gated on
  the new `repository.boldCheckedOutCommit` setting, which is off, so by
  default every row's message reads at the same weight. Bold is also scoped to
  the commit message alone — branch and tag labels are never bolded, and the
  checked-out branch continues to be marked by its graph-colored border rather
  than by weight.
- **Fetch now brings tags along by default.** The toolbar Fetch dialog's new
  **Fetch all tags** checkbox starts ticked, so a plain Fetch also runs
  `git fetch --tags` against every remote — tags pushed after you already had
  their commits now arrive without a separate step, at the cost of a little
  extra work per fetch. Set `repository.fetchTagsByDefault` to `false` to go
  back to ticking the box per fetch.
- **Switching away from the graph tab and back is now instant.** The graph
  panel keeps its state while hidden instead of being torn down and rebuilt, so
  returning to the tab no longer reloads the webview — no reload flash, no
  re-fetch, and your scroll position is kept. (Filter selections and the
  expanded commit already survived the reload; they are now kept without one.)
  A re-shown panel refreshes its repository list and graph data in place.
- **The Add Tag dialog is clearer about tag types.** The type option now reads
  **Lightweight (unsigned)**, choosing it hides the Message row and explains
  that a lightweight tag is a plain ref with no tag object — so it carries no
  message and cannot be signed — and an annotated tag with an empty message is
  rejected instead of being created.

### Fixed

- **Branch and tag labels no longer turn gray on muted rows.** Muting — from
  either the new merge-commit dimming or the existing
  `repository.muteCommitsNotAncestorsOfHead` — now applies only to the commit
  message text inside the Description cell; branch and tag labels keep
  full-contrast text in every theme.
- **A lightweight tag stays lightweight when `tag.gpgSign` is set.** With that
  git config enabled, creating a lightweight tag quietly produced a signed,
  annotated tag object and popped open your editor to ask for a tag message —
  neither of which you asked for. Lightweight tag creation now passes
  `--no-sign`, so it always produces a plain ref and never opens an editor.
  Annotated tags are unchanged and keep following your git signing
  configuration (`tag.gpgSign`, `tag.forceSignAnnotated`, `user.signingkey`,
  `gpg.format`).
- **Pushing a tag no longer assumes a remote named `origin`.** The push was
  hardcoded to `origin`, so a repository whose remote is named anything else
  could not push tags at all, and a repository where a branch and a tag share a
  name failed with an ambiguous-refspec error. Tags are now pushed as
  `refs/tags/<name>` to each remote you select, which is unambiguous by
  construction.
- **Cherry-pick and Revert now work on a root commit.** On a commit with no
  parents both actions opened the merge parent-selection dialog with nothing to
  select, leaving no way to proceed. A root commit now takes the same plain
  confirmation as any single-parent commit; only real merges still ask which
  parent to use. Drop remains unavailable on a root commit, because the rebase
  it performs needs a parent to rebase onto.
- **The status bar item appears again in a folder with no Git repository.** The
  extension only activated when it found a repository at the workspace root, so
  the "No Git repository found — watching for one" eye added in 1.1.0 could
  never actually be shown, and one of the two activation triggers never matched
  anything. The extension now activates once VS Code has finished starting up.
- **Tag creation and tag pushes are recorded in the extension's output
  channel.** Both ran outside the git command log, so they were missing from the
  log you would reach for when reporting a problem with them.

## [1.3.0] - 2026-08-06

### Changed

- **Root commits now render as squares** instead of circles. A commit with no
  parents (the original, oldest commit of a history) is drawn as a small square
  node, visually distinguishing a history's origin from the circular commit
  nodes above it. Merge commits and all other commits keep their circle shape.
- **A root commit no longer trails a line below it.** In repositories with more
  than one root (parallel histories), a non-bottom root previously had a stray
  vertical line continuing downward as if it had a parent. The graph layout now
  terminates each branch at its root, so only the bottom-most root sits at the
  base of a column.

## [1.2.1] - 2026-07-31

### Added

- **The extension version is now shown in the status strip**, right-aligned as
  e.g. `v1.2.1`, while the readiness indicator and status text stay on the
  left. The version is read from the extension's `package.json`, threaded
  through the webview panel build, and HTML-escaped before embedding. A new
  localized `ui.version` label ships for `en`, `pl`, `zh-cn`, and `zh-tw`.

## [1.2.0] - 2026-07-29

### Fixed

- **SSH-signed commits are no longer shown as unsigned** in the Signature
  column. `git log %G?` reports `N` for commits it cannot verify — which
  includes SSH-signed commits when no `gpg.ssh.allowedSignersFile` is
  configured — so they were indistinguishable from genuinely unsigned commits
  and displayed as `—` Unsigned. The loader now probes the commit object's
  `gpgsig` header (a single batched `git cat-file --batch` over only the
  ambiguous commits) and reclassifies those that carry a signature as
  signed-but-**Unverifiable** (`?`), regardless of signature type (SSH, GPG, or
  x509). Verified and genuinely unsigned commits are unchanged. The probe adds
  no extra git calls when the Signature column is hidden or every commit
  verifies cleanly.

## [1.1.2] - 2026-07-29

### Changed

- **Signed-tag visual refined**: the tag icon now keeps its commit-color
  background (restored), and a separate verified badge sits flush against it
  on the signature-status green, sized as in 1.1.1. Signed tags share the
  default neutral border with every other ref so all tags read consistently;
  the green verified badge — not the border — carries the signature
  distinction.
- **Commit signature column**: a valid (signed) commit now shows the verified
  symbol inside a filled signature-status green circle, unifying the look with
  the signed-tag badge.

## [1.1.1] - 2026-07-29

### Added

- **Signed tags are visually distinct**: an annotated tag whose object carries a
  signature now renders with a verified badge, a tinted label, and a "signed tag"
  tooltip in the graph, using the same color family as the commit signature
  column. Lightweight tags have no tag object and are never marked. Detecting the
  signature is free — it rides along on the existing `for-each-ref` call and does
  not run signature verification, which stays in the tag details popup.
- **Delete a tag on selected remotes**: the Delete Tag dialog now lists every
  configured remote as its own opt-in checkbox and deletes the tag there after
  removing it locally. `refs/tags` has no per-remote tracking refs, so a remote
  that never had the tag is treated as success rather than an error, and the tag
  is deleted by its full `refs/tags/` ref so a same-named branch is never hit.
- **Tag details popup redesigned**: the popup now lays out tag metadata
  (type, object, target, tagger, date, signature, message) in a structured
  two-column grid instead of a squeezed inline block, with a predictable width
  so hashes and long messages are no longer cramped. It also offers one-click
  **Copy Tag Name**, **Copy Object Hash**, and **Copy Tag Message** actions.

### Changed

- The tag details popup now colors the signature line by status (valid, bad or
  failed, unknown, unsigned), matching the new signed-tag badge.
- The release workflow now builds the VSIX, attaches it to a GitHub release for
  the pushed tag, and publishes to the VS Marketplace only when
  `VS_MARKETPLACE_TOKEN` is configured. Without the token the release still
  happens and the publish step is skipped with a notice.

## [1.1.0] - 2026-07-27

### Added

- **History recovery**: an opt-in repository setting finds unreachable and
  orphaned commits that have not yet been pruned, making otherwise hidden work
  discoverable from the graph. It is available in Repository Settings and as a
  checkbox in the table-header context menu.
- **Commit signature status**: an optional Signature column shows whether each
  commit is signed and whether the signature verifies, with the signer and key in
  the tooltip. It is off by default (`git-graph-libre.columns.signature`) and can
  be toggled from the table header context menu. Verification only runs while the
  column is visible, so the extra `git log` work is never paid for when hidden.
- Commit details now show the author and the committer with their own identity
  and date rows, collapsing back to a single Date row when the two match. Author
  and committer dates are read independently of the `dateType` setting.
- The status bar item now stays visible when no Git repository is found, showing
  an eye icon and "No Git repository found — watching for one" instead of
  disappearing. With a repository it shows a graph icon and the usual tooltip.
- The extension's output channel now timestamps every line and records lifecycle
  events (activation, panel open/reveal, status bar state), making it more useful
  when reporting a problem.

### Changed

- Matching local and remote branch labels are grouped into one compact marker:
  the local branch keeps the primary name while each remote is shown as a short
  alias. Every segment retains its own branch actions and full-name tooltip.
- Rename the internal webview type namespace from `GG` to `GGL` so its shorthand
  matches Git Graph Libre throughout source and tests.

### Fixed

- Show All now includes `HEAD` explicitly, so a detached commit remains visible
  even when no branch, tag, remote-tracking ref, or reflog entry reaches it and
  even when the normal page limit would otherwise exclude it.
- Relative commit dates are now formatted with `Intl.RelativeTimeFormat`, so each
  language supplies its own plural rules and word order. The previous
  singular/plural pair could not express languages with more than two plural
  forms — Polish rendered "2 minut temu" where "2 minuty temu" is correct, and
  was wrong for 1, 2–4, 22–24 and so on, in every unit.

## [1.0.0] - 2026-07-01

### Added

- **Finding commits**: a find widget over loaded commits, plus a full-history
  search command that queries beyond what is currently loaded.
- **Keyboard navigation**: shortcuts for moving through the graph, opening and
  closing commit details, and jumping to HEAD.
- **Commit details**: collapse controls, tree and list file view modes, a
  resizable panel, per-file actions, clickable URLs and issue links, and a
  configurable short hash length.
- **Commit actions**: actions on the selected commit and on commit rows,
  including a rebase suite, comparison against HEAD, and archiving a ref.
- **Stashes and uncommitted changes**: a full action suite for both.
- **Branch and remote actions**: upstream-aware branch actions, a fetch action
  enabled only when remotes exist, and a remote settings popup.
- **Repository settings**: a modal settings panel with per-repo toggles, plus a
  tabbed extension settings hub and configuration export/import.
- **Graph controls**: filter dropdowns, per-repo commit ordering, column
  show/hide from the header context menu, graph density settings, and automatic
  loading of more commits when scrolled to the bottom.
- **Toolbar**: a Source Control title-bar button, a status strip, a repository
  terminal action, and a tag details context action.
- A `contextMenuActionsVisibility` setting to hide individual context menu
  entries, and a persistent reveal highlight setting.
- Tab icons carrying the libre bird, in colour and grey variants for light and
  dark themes, selected by the existing `tabIconColorTheme` setting.
- Polish (`pl`) localization.

### Changed

- Relicense the project from MIT to GNU AGPL-3.0-or-later. The work as a whole
  is now distributed under the AGPL; incorporated MIT-licensed material from
  the mhutchie/asispts lineage remains credited in `NOTICE.md`.
- Rename the extension to Git Graph Libre (`PlohnenSoftware.git-graph-libre`).
  BREAKING: settings move from the `neo-git-graph.*` prefix to
  `git-graph-libre.*`, and the view/clear-avatar-cache commands and diff
  document scheme are renamed accordingly — re-apply any custom settings under
  the new prefix.
- BREAKING: settings renamed to American spelling — `graphColours` becomes
  `graphColors` and `tabIconColourTheme` becomes `tabIconColorTheme`. Values
  stored under the old keys are still honoured for now.
- The default graph palette is now a uniform OKLCH ramp,
  `oklch(59% 0.21 <hue>)` across 12 hues, varying only in hue so the colours
  read as equally bright. `graphColors` still accepts HEX and RGB.
- Selected commit rows are tinted with their own graph dot colour, and merge
  commit rows are muted.
- Dialogs, menus and dropdowns now use native VS Code theme tokens, with OKLCH
  fallbacks where a theme does not define one.
- Activation is scoped to concrete events rather than starting eagerly, and repo
  file watchers use `RelativePattern`.
- Drop Open VSX as a distribution target; releases go to the VS Code Marketplace
  only.
- Bump the extension version to 1.0.0 for the relicensed release line.

### Fixed

- Git output parsing is hardened throughout: NUL-separated `git log` fields,
  structured `for-each-ref` ref parsing, and stricter diff parsing, so commit
  messages containing separator-like text no longer corrupt the graph.
- Stale asynchronous load responses can no longer overwrite newer ones.
- The branch selector no longer grows on every refresh.
- Webview state is restored correctly on first load, and the scrollbar no longer
  shifts during rendering.
- Toolbar dropdowns no longer truncate, and the sticky header seam and navbar
  dropdown width are corrected.
- Graph hover states and focus rings render correctly.
- Avatar cache checks and remote source determination are corrected.
- Branches with no commits show a localized empty state.
- Security and reliability findings from static analysis are resolved, covering
  nonce generation, regular expression use, credential handling in logged Git
  commands, and avatar hashing.

## [0.4.0] - 2026-04-10

### Added

- Full internationalization (i18n) support with multiple languages
- Language support: English (default), Simplified Chinese (简体中文), Traditional Chinese (繁體中文)

### Fixed

- Escape HTML in git output before rendering

## [0.3.0] - 2026-03-26

### Added

- Introduce gitClient based on simple-git
- Added a button to locate HEAD in the graph

### Changed

- Extract webview bridge
- Extract webview lifecycle

## [0.2.0] - 2026-03-17

### Added

- Add initial test suite and CI configuration

### Fixed

- Remove information message

## [0.1.1] - 2026-02-23

### Changed

- Migrate build system to esbuild and upgrade dependencies
- Add oxlint linter and oxfmt formatter

## [0.1.0] - 2026-02-18

Initial release

[Unreleased]: https://github.com/PlohnenSoftware/git-graph-libre/compare/v1.15.2...HEAD
[1.15.2]: https://github.com/PlohnenSoftware/git-graph-libre/compare/v1.15.1...v1.15.2
[1.15.1]: https://github.com/PlohnenSoftware/git-graph-libre/compare/v1.15.0...v1.15.1
[1.15.0]: https://github.com/PlohnenSoftware/git-graph-libre/compare/v1.14.0...v1.15.0
[1.14.0]: https://github.com/PlohnenSoftware/git-graph-libre/compare/v1.13.1...v1.14.0
[1.13.1]: https://github.com/PlohnenSoftware/git-graph-libre/compare/v1.13.0...v1.13.1
[1.13.0]: https://github.com/PlohnenSoftware/git-graph-libre/compare/v1.12.5...v1.13.0
[1.12.5]: https://github.com/PlohnenSoftware/git-graph-libre/compare/v1.12.4...v1.12.5
[1.12.4]: https://github.com/PlohnenSoftware/git-graph-libre/compare/v1.12.3...v1.12.4
[1.12.3]: https://github.com/PlohnenSoftware/git-graph-libre/compare/v1.12.2...v1.12.3
[1.12.2]: https://github.com/PlohnenSoftware/git-graph-libre/compare/v1.12.1...v1.12.2
[1.12.1]: https://github.com/PlohnenSoftware/git-graph-libre/compare/v1.12.0...v1.12.1
[1.12.0]: https://github.com/PlohnenSoftware/git-graph-libre/compare/v1.11.0...v1.12.0
[1.11.0]: https://github.com/PlohnenSoftware/git-graph-libre/compare/v1.10.0...v1.11.0
[1.10.0]: https://github.com/PlohnenSoftware/git-graph-libre/compare/v1.9.0...v1.10.0
[1.9.0]: https://github.com/PlohnenSoftware/git-graph-libre/compare/v1.8.1...v1.9.0
[1.8.1]: https://github.com/PlohnenSoftware/git-graph-libre/compare/v1.8.0...v1.8.1
[1.8.0]: https://github.com/PlohnenSoftware/git-graph-libre/compare/v1.6.2...v1.8.0
[1.6.2]: https://github.com/PlohnenSoftware/git-graph-libre/compare/v1.6.1...v1.6.2
[1.6.1]: https://github.com/PlohnenSoftware/git-graph-libre/compare/v1.6.0...v1.6.1
[1.6.0]: https://github.com/PlohnenSoftware/git-graph-libre/compare/v1.5.0...v1.6.0
[1.5.0]: https://github.com/PlohnenSoftware/git-graph-libre/compare/v1.4.2...v1.5.0
[1.4.2]: https://github.com/PlohnenSoftware/git-graph-libre/compare/v1.4.1...v1.4.2
[1.4.1]: https://github.com/PlohnenSoftware/git-graph-libre/compare/v1.4.0...v1.4.1
[1.4.0]: https://github.com/PlohnenSoftware/git-graph-libre/compare/v1.3.0...v1.4.0
[1.3.0]: https://github.com/PlohnenSoftware/git-graph-libre/compare/v1.2.1...v1.3.0
[1.2.1]: https://github.com/PlohnenSoftware/git-graph-libre/compare/v1.2.0...v1.2.1
[1.2.0]: https://github.com/PlohnenSoftware/git-graph-libre/compare/v1.1.2...v1.2.0
[1.1.2]: https://github.com/PlohnenSoftware/git-graph-libre/compare/v1.1.1...v1.1.2
[1.1.1]: https://github.com/PlohnenSoftware/git-graph-libre/compare/v1.1.0...v1.1.1
[1.1.0]: https://github.com/PlohnenSoftware/git-graph-libre/compare/v1.0.0...v1.1.0
[1.0.0]: https://github.com/PlohnenSoftware/git-graph-libre/releases/tag/v1.0.0
[0.4.0]: https://github.com/asispts/neo-git-graph/compare/v0.3.0...v0.4.0
[0.3.0]: https://github.com/asispts/neo-git-graph/compare/v0.2.0...v0.3.0
[0.2.0]: https://github.com/asispts/neo-git-graph/compare/v0.1.1...v0.2.0
[0.1.1]: https://github.com/asispts/neo-git-graph/compare/v0.1.0...v0.1.1
[0.1.0]: https://github.com/asispts/neo-git-graph/releases/tag/v0.1.0
