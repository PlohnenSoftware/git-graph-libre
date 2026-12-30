<div align="center">
  <img src="./resources/ggl-opengraph-banner-8k.avif"
       alt="Git Graph Libre"
       width="100%">
</div>

**Documentation:**
[git-graph-libre.plohnensoftware.download](https://git-graph-libre.plohnensoftware.download)
lists every feature, setting and command, with a search.

## Features

- **Graph view**: See branches, tags, and uncommitted changes in one graph
- **Badges that don't fit**: In a narrow Description column, extra branch and
  tag badges collapse into **+N**, so the commit message stays readable. Click
  **+N** for the others; `repository.refBadgeOverflow` changes what stays
- **History recovery**: Keep detached HEAD visible and optionally show
  **hidden commits**, the ones a normal graph leaves out: reflog commits,
  unreachable commits, and commits held only by **other refs** (refs outside
  branches, tags and the remote-tracking branches of a configured remote, such
  as `refs/original/*`, or `refs/remotes/pr/*` with no remote `pr`), each
  labeled with a bookmark badge whose menu creates a branch there, compares it,
  copies the full ref name, or deletes the ref in your repository. Right-click
  the graph's column headers and choose **Show all hidden commits**, or pick one
  kind in the settings. In a repository that tracks Subversion with `git svn`,
  whose branches are other refs, the extension offers once to show them
- **Blame view**: **Show Blame for Current File** groups a file's lines by the
  commit that last changed them, like GitHub's blame view, with each commit's
  summary, author, hash and date. Plain revision blame runs through the built-in
  Rust engine (`ggl-blame`) under `backend: "auto"`, with Git CLI fallback for
  working-tree/unsaved buffers and special flags. Hotspot coloring marks older
  and newer commits, by age, calendar, churn or off, with 22 selectable OKLCH
  color schemes beside the default palette (switchable from the tab header or
  configured via `blame.heatScheme`). **Show Blame** is also in the editor,
  Explorer and Source Control menus, and **Show Blame at Commit** and **Show
  Blame Before Deletion** are in a commit's file menu. Hovering a commit
  highlights its lines. Rewind to the blame before a change, set the `-w`, `-M`
  and `-C` options or the `.git-blame-ignore-revs` file, find within the tab,
  and open a commit's details in a popover. The tab follows the working tree
  and HEAD.
- **Rebase prediction**: The Rebase dialog says before the start whether the
  rebase is likely to conflict, at which commit and in which files (Git 2.45+)
- **Interactive rebase**: Check **Launch interactive rebase** in the Rebase
  dialog to open the built-in visual **Interactive Rebase** editor: reorder
  commits by drag-and-drop or keyboard, assign `pick`, `reword`, `edit`,
  `squash`, `fixup` and `drop`, edit commit and squash messages inline, toggle
  autosquash (`rebase.autoSquash`), preview predicted conflicts (Git 2.45+),
  and protect against dirty trees (`--autostash`), published history, merges
  and worktree conflicts. An in-progress rebase banner above the graph offers
  **Continue**, **Skip** and **Abort** and lists conflicted files. Use **Create
  Autosquash Commit…** from a commit's context menu to create `fixup`, `squash`
  or `reword` commits referencing the target by hash or subject.
- **Statistics tab**: **Show Statistics** (from the Command Palette or graph
  toolbar, available when the Rust engine is active) shows a **Contributors**
  ranking with `.mailmap` parity (`git shortlog -sne --all --no-merges`) and a
  7 × 24 **Commits by weekday and hour** activity heatmap across all refs,
  cached per repository and updated when the repository changes.
- **Worktree Board**: **Show Worktree Board** (from the Command Palette) opens a
  tab with one row per worktree: its branch, its local changes, how far it is
  ahead of and behind its upstream, its last commit or checkout, the operation
  that is stopped in it, and which other worktrees change the same files, with a
  note where the changed lines likely overlap. It only reads, and offers no
  action that changes a repository. It updates on **Refresh** and on changes it
  sees in the open folder, which may miss work in other worktrees. It shows up
  to 50 worktrees, compares each with up to 20 others, and gives each one 30
  seconds; a missing or slow worktree shows why in its row, and a folder that
  does not answer within 2 seconds is left alone. Submodules are not looked
  into, so a worktree whose only changes are inside one shows as "clean".
- **File history**: **Show File History** (from the Command Palette and editor
  or Explorer file context menus) lists commits touching a file across all refs,
  following renames (`git log --follow`), in a results dialog to reveal any
  commit directly in the graph. On VS Code 1.145 or newer, with the Rust
  engine active, Git Graph Libre also adds each file's commit history to VS
  Code's **Timeline** view, where clicking an entry reveals the commit in the
  graph. To compare two entries, Ctrl/Cmd-click both, right-click, and choose
  **Compare Selected**.
- **Reflog tab**: **Show Reflog** lists the reflog page by page, with each
  entry's commit, date, action and message, and the actions colored by kind.
  Each entry says whether its commit is still on a branch or tag, is only in the
  reflog, or no longer exists. Search the reflog messages, filter by action,
  choose HEAD, a local branch, the stash or another worktree's HEAD, or show
  only the entries whose commit is only in the reflog. Columns can be resized
  and keep their widths per repository. Recover an entry by creating a branch or
  tag there, checking it out, or resetting the current branch to it.
- **Deep Search tab**: **Search full history** in the graph's Find box, or
  **Search Git Graph Commits** from the Command Palette, looks through commit
  messages, authors and hashes in the whole history, not only the commits the
  graph has loaded. **Include hidden commits** adds reflog commits, unreachable
  commits and those only other refs hold; it starts ticked when the graph shows
  any of these. They are highlighted, and each says which kind it is. **Only
  hidden** without a search text lists every one of them. A result's menu creates a branch or tag there,
  checks it out, resets the current branch to it, or shows it in the graph.
- **Commit details**: Click a commit to see message, files (with icons from your
  VS Code file icon theme, `workbench.iconTheme`), and diffs
- **Filter dropdowns**: Filter the repository, Branches, Authors, Tags, and
  Remotes dropdowns with `*` and `?` wildcards; selected entries appear at the
  top when a list opens
- **Compare anything**: Ctrl/Cmd-click two commits and choose **Compare
  Selected Commits**, or use **Compare With…** on a commit, branch or tag to
  compare it with any SHA, branch, tag or expression such as `HEAD~2`. A
  comparison says what it compares, swaps sides in one click, can compare a
  commit with the working tree, and opens in your own `git difftool` or, with
  **Open All Changes**, in one editor with every changed file in it
- **GGL Diff tab**: A side-by-side diff of Git Graph Libre's own, computed in
  the Rust engine with a port of VS Code's diff algorithm, so it highlights
  lines and characters as VS Code's diff editor does. Open it from a file in
  the Source Control view or in commit details (**Open in GGL Diff**)
- **Branch actions**: Create, checkout, rename, delete, and merge
- **Sync a branch** (opt-in): Turn on `git-graph-libre.showSyncBranch`
  (**Settings → Extension → Workflow Shortcuts → Show Sync Branch**) for a
  **Sync** button in the graph toolbar and **Sync with origin/…** in a local
  branch's menu. One click fetches that one branch, then fast-forwards it,
  or asks before it pushes, rebases, or merges. It never pushes without
  asking, never forces, and undoes a conflicting rebase or merge, so
  everything stays as it was. A rewritten remote branch only ever gets a
  note: pushing would bring back commits that were removed there
- **Prune merged branches**: **Prune Merged Branches…** on a local branch lists
  the local branches merged into it and deletes the ones you tick. Default
  branches start unticked, the checked-out one is never offered, and nothing is
  deleted by force. A checkbox adds the branches that leftover worktrees have
  checked out and removes those worktrees with them, if they are not locked,
  have no changes, and Git can then delete the branch
- **Branches shown on load**: In a repository's settings, choose which
  branches its graph starts with: as `showCurrentBranchByDefault` says (the
  default), all branches, or the branches you name (`main, origin/main`), with
  the checked-out one if you like. It applies when the repository is first
  opened in the graph, and what you then pick in the Branches dropdown stays. A
  name that doesn't exist is skipped; if none exists, all branches are shown.
  It is exported with the repository configuration
- **Hidden branches**: Set `repository.hideBranches` to branch names or glob
  patterns (for example `gh-pages` or `dependabot/*`) and the graph leaves
  those branches out — no labels, no history walked from them, no entry in
  the Branches dropdown. The checked-out branch is always shown
- **Multi-merge**: Merge several branches (**Multi-Merge into This Branch…**
  on a branch) or the commits you Ctrl/Cmd-selected (**Multi-Merge Selected
  Commits…**) into one branch as a diagonal chain of two-parent merges (each
  picked tip as parent 0, oldest first), or as one octopus merge whose parents
  are those commits oldest first (or newest first with **Reverse parent order**),
  then fast-forward the branch to the result. **Sort by** picks the commit date
  or the author date for that order and starts with the one your graph is sorted
  by, or with the commit date in topological order. Set
  `dialog.multiMerge.showLaneMode` to opt into a third single-lane chain mode
  that keeps the previous merge as parent 0. Nothing changes until that
  fast-forward: a conflict stops in your working tree with **Continue** and
  **Abort** above the graph, and Abort leaves everything as it was (Git 2.38
  or newer)
- **Worktrees**: See which branch is checked out in which worktree, on its
  badge, and other worktrees' detached HEADs as marked rows. The Worktrees
  button lists every worktree with its state, and opens, switches to,
  creates, removes, repairs and prunes them. A branch held by another
  worktree offers that worktree instead of the actions Git refuses there,
  and Delete Branch can free a branch a leftover worktree blocks, removing
  local changes only after a second confirmation that lists them. The
  repository dropdown groups a repository's worktrees, including nested ones
  and, if `repository.worktreesOutsideWorkspace` allows, ones outside the
  workspace. With `repository.showWorktreeChanges` on, each other worktree's
  uncommitted changes also appear as a row in the graph, above the commit it
  is on; clicking the row lists that worktree's changed files to look at,
  and clicking a file shows its diff or opens it
- **Tag actions**: Create, push, view details, and delete locally or on selected
  remotes; signed tags are marked with a verified badge in the graph
  - Tags show whether remotes hold the same tag object. Set
    `repository.showTagRemotes` to `origin` (the default: only `origin`, when
    the repository has one), `all` (every remote) or `off` (never contact a
    remote for this). Checks run in
    the background when tags are first shown, on Refresh, and after graph
    actions. Hover a tag for its last checked status; an unavailable remote
    is reported as unknown. Checks use each remote's fetch URL.
  - Tag types: lightweight tags are a plain ref with no tag object, so they are
    unsigned by definition and carry no message; annotated tags follow your git
    signing configuration (`tag.gpgSign`, `user.signingkey`, `gpg.format`) and
    may have an optional message
- **Commit actions**: Checkout, cherry-pick, revert, and reset (soft, mixed,
  keep, or hard)
- **Stashes**: See stashes in a list above the graph, as rows beside the commit
  each was taken from, or both; apply, pop, drop, or branch from any of them
- **Checkpoints**: **Save Checkpoint** (from the Command Palette) keeps a
  worktree's staged, unstaged and untracked work as it is, without changing a
  file, and **Restore Checkpoint** puts it back byte for byte; see
  [Checkpoints](#checkpoints)
- **Staging**: Click the uncommitted-changes row to stage and unstage files, or
  whole folders, by dragging them between the staged and unstaged panes;
  right-click the row to switch between the folder tree and a flat path list
- **Settings**: Repository and extension settings in one popup, and a
  Contributors tab crediting everyone who built Git Graph Libre and the
  projects it grew from, with each part's license, and the AI agents that
  co-authored its commits
- **Avatar support**: Optional avatars from GitHub, GitLab, or Gravatar
- **Status at a glance**: Click the status dot above the toolbar, or rest the
  pointer on it, to see the Git version, whether the built-in Rust engine is
  running, and which of the two loaded the graph; an amber dot reading "Ready (Rust engine
  unavailable)" means everything works through Git, only slower, and a hollow
  dot reading "Ready (Rust off)" means the `backend` setting has the engine
  switched off — shown so an accidental `git-cli` never looks like a healthy
  engine. Set `showStatusStrip` to `false` to hide the strip and view the
  current status, version, and component details at the top of **Settings →
  Extension** instead
- **Multi-repo**: Work with multiple repositories — including repositories in
  subfolders (one level down by default via `maxDepthOfRepoSearch`, skipping
  `node_modules`), nested repositories inside another repository, and declared
  Git submodules — in one workspace; reload the extension after changing
  `.gitmodules`. Set `repository.order` to list repositories by path (the
  default), by name, or with the one you opened last first
- **Startup diagnostics and recovery**: See Git availability, repository
  discovery, and Rust engine status when the graph cannot open. If Git rejects
  a repository's ownership, confirm **Trust this repository in Git** to add
  that exact directory, spelled as Git reports it, to Git's global
  `safe.directory` list; in a workspace where another repository did open,
  run **Git Graph Libre: Trust Repository in Git…** instead. This is separate
  from VS Code Workspace Trust, which the extension needs as well. The open
  tab checks again automatically after trust or Git settings change, and the
  Rust engine never reads a repository Git has not accepted. When no
  repository is found, adjust the search depth directly on the screen; the
  setting is saved for the workspace. An open graph tab comes back when VS
  Code restores its window (`restoreTabOnStartup`).
- **Bug reports made easy**: **Copy Diagnostics Report** collects what a bug
  report needs (versions, Git, the Rust engine, changed setting names, the
  recent log) with credentials redacted, for the clipboard, a document or a
  prefilled GitHub issue; **Open Log File** and **Copy Recent Log** reach the
  log directly. Nothing is sent until you paste or submit it
- **Devcontainer ready**: Works in remote and container environments
- **Internationalization**: English, Dutch, Polish, zh-CN, and zh-TW

## Checkpoints

A checkpoint is a copy of one worktree's uncommitted work: what is staged, what
is not, and untracked files. Use one before a change you may want to take back.
The commands are in the Command Palette, under **Git Graph Libre**, and each of
them asks in a dialog first:

- **Save Checkpoint** changes no file, no branch and not the staging area. You
  can say what it is for.
- **Restore Checkpoint** puts the files and the staging area back as they were,
  byte for byte. What is there now is saved as a checkpoint first, so that you
  can go back. HEAD and the branches stay where they are, and untracked files
  that the checkpoint doesn't know stay too.
- **Delete Checkpoint** removes one, of any worktree of the repository. None is
  ever deleted without you, unless you accepted a [safety policy](#safety-policy)
  that sets an age for them. Then the dialogs of a save and a restore say so.

**Do not run `git push --mirror` in a repository with checkpoints.** Each one is
a ref below `refs/ggl/checkpoints/` in your repository. An ordinary push, a
fetch or a clone leaves these refs alone, but `git push --mirror` publishes
them, with files that you never committed. The refs show up in no graph,
search or statistics.

**Not saved:** ignored files, changes that are only in an editor, file times,
access lists, empty folders, a file name's case where Git doesn't notice that it
changed (Windows and macOS), and folders with a repository of their own, which
the dialog counts. A checkpoint belongs to its worktree and folder: after you
move the folder it can't be restored there.

**Refused, with nothing changed:**

- conflicts, or a rebase, merge, cherry-pick or revert in progress (for a
  restore);
- another Git command that is using the worktree, or files that can't be read or
  that change meanwhile;
- submodules that have changes or are at another commit;
- files marked assume-unchanged, skip-worktree or intent-to-add;
- a folder that is a link to a place outside the worktree, or a file name that
  is not UTF-8;
- more than 20,000 changed files or 512 MiB to store or to restore;
- for a restore also: a file that Git ignores where the checkpoint has a file, a
  repository of its own where a file would be written or removed, files with
  changes that are only in an editor, or anything that changed since the dialog
  was opened.

If a restore fails halfway, it puts back what it had changed and says so if that
wasn't possible for a file. If VS Code or the computer stops in the middle of
one, the next command names the checkpoint with what was there before: delete the
file `index.lock` in the Git folder, then restore that one. The list marks every
checkpoint that leads back like this. No checkpoint of the worktree expires until
you have restored or deleted each of them.

A save reads every file of the worktree, since an edit can leave a file's size
and times as they were, so it takes a while in a large one. No hook runs, and no
filter such as Git LFS changes the bytes. An agent can ask you to save or restore
one; see `checkpoint` under "Run it from source".

## Command line for coding agents

`ggl` answers questions about a repository for coding agents and scripts,
without VS Code, on the command line or as an MCP server. It only reads your
repositories. Two commands go one step further: `propose-rebase` shows a
rebase plan and `propose-commit` shows a commit in an open VS Code window, and
`checkpoint` asks there to save or restore a checkpoint. Only you can start any
of them. It needs Git 2.36 or newer.

### Set it up from VS Code

Run **Git Graph Libre: Set Up Agent Tools**. It asks before turning on
`git-graph-libre.agentTools.enabled` (off by default), lists the repositories of
your workspace that `ggl` may not read yet, trusts the ones you tick, and opens
the text to copy for agents. While the setting is on:

- `ggl` is on the path of new VS Code terminals. It runs with VS Code's own
  program and the Git the extension uses, so you need no Node.
- VS Code's agents are offered the MCP server.
- Each window with a trusted workspace can be reached by `ggl` on this computer;
  see [Reach an open window](#reach-an-open-window).
- A launcher script for terminals outside VS Code is kept in the extension's
  storage folder, at the path the setup shows. It is rewritten at each start,
  because updates move the extension, and it keeps working with VS Code closed.
  After an update, start VS Code once. A running MCP server can keep the old
  extension folder on Windows until it is restarted.

Turning the setting off takes back the path entry and the registration, deletes
the launcher and stops windows from listening. The trust list stays;
`ggl trust --remove` takes a repository off it. Workspaces can't turn the
setting on.

### Instructions for agents

Run **Git Graph Libre: Write Agent Instructions** to add a short section about
`ggl` to `AGENTS.md` or to `.claude/skills/ggl/SKILL.md` in a workspace folder.
It shows the change in a diff editor and writes only after you press **Write**.
The section sits between `<!-- ggl:start -->` and `<!-- ggl:end -->`; running
the command again replaces only that part and keeps the rest of the file byte
for byte, with its line endings. Nothing is written when the markers are broken,
the file has unsaved changes or is not UTF-8 text of at most 1 MiB, or a link
leads out of the folder. The section names no path of your computer, so it can
be committed. `ggl instructions` (with `--skill` for the skill header) prints
the same text and writes nothing.

### Reach an open window

`ggl window status` tells whether an open VS Code window has the repository
open, with its folders and the version of the extension, and changes nothing.
`ggl propose-rebase` sends a rebase plan and `ggl propose-commit` sends a
commit to the one window that has the worktree open, and
`ggl window proposal --id <id>` later says what became of it; see both under
"Run it from source". `ggl checkpoint save` and `ggl checkpoint restore` ask in
the same way. If no window has the worktree open, or several do, nothing is sent
and the answer says so. Only
windows on the same system can be found: one in WSL, in a container or behind
SSH is reached by the `ggl` that is installed there. A `ggl` in a sandbox that
hides other processes can't see that a window is running. It passes over the
window and says so under `limits`.

**How it works.** While the setting is on and the workspace is trusted, each
window listens on a named pipe (Windows) or a Unix socket, never on a network
port. It makes two random secrets. The first is written into a file of the
window's own in `%LOCALAPPDATA%\git-graph-libre\channel`, or in `channel` beside
the trust list elsewhere, and `ggl` has to show it before the window says
anything. The second is not written down: the file holds only its SHA-256 hash,
by which `ggl` checks the window before it names a repository. The secrets change
each time a window starts, and the file is deleted when it closes.
The window answers only about repositories on your trust list. What it receives is
compared, never run or opened, and there are limits on size, time and number.
A plan or commit it is sent is read again in the window and checked against
what Git says there; no request can start it, only your click can. A request for
a checkpoint shows a notification, and only your click in the dialog behind it
saves or restores one.

**What it protects against.**

- *Other users of the computer.* On Linux and macOS they can't open the folder
  with the socket and the secrets, and a folder with wider rights is refused. On
  Windows they can see the pipe and connect to it, but not send anything, so the
  window tells them nothing.
- *Web pages*, which can't open a pipe or a socket.
- *Hostile repositories.* Nothing about the channel is read from a repository.
- *Somebody who takes the name of a crashed window.* `ggl` passes over windows
  whose process is gone, and nobody can show the second secret, not even with the
  window's file.

**What it does not protect against.**

- *Other programs that you run.* They can read the first secret in the file,
  ask the window and show you a plan, a commit or a question about a checkpoint,
  just as they could run Git or `ggl`. They cannot answer for you. A sandbox helps only if it hides that
  folder.
- *Administrators*, root, and the Windows system account.
- *Wide rights on your Windows profile.* Windows has no counterpart to the modes
  used elsewhere, so the file is as private as your profile. If a program gave
  another account the right to read all of it, that account can read the first
  secret too. It still can't send it to a window, because the pipe doesn't let it
  write, and it can't pose as a window.
- *Being kept busy.* Another user on Windows can hold all connections open, and
  `ggl` then says that the window did not answer.

### Run it from source

Without the extension, build it with `node esbuild.js`, which writes
`out/ggl.js`. It needs Node 20.18 or newer.

```bash
node out/ggl.js trust            # once per repository, typed by you
node out/ggl.js brief --json     # or: brief --repo <folder>
node out/ggl.js diff             # then: diff --path <file>
node out/ggl.js show <commit>
node out/ggl.js conflict-packet --contents
node out/ggl.js conflicts <rev>  # or: conflicts <rev> --operation rebase
node out/ggl.js overlap          # or: overlap --branches "topic origin/next"
node out/ggl.js ancestry <rev>    # or: ancestry <rev> --target origin/main
node out/ggl.js contribution <rev>
node out/ggl.js handoff --purpose "what the work is for"   # or with --base <rev>
node out/ggl.js changes          # then: changes <token from the last answer>
node out/ggl.js search "some text"   # or: search --path <file>
node out/ggl.js why <file> --line 12-30
node out/ggl.js lost             # or: lost --path <file> --since 2026-01-31
node out/ggl.js check push --force-with-lease   # or: check commit, reset, rebase
node out/ggl.js policy           # then: policy accept or policy revoke, typed by you
node out/ggl.js window status
node out/ggl.js propose-rebase --base <rev> --entries '<JSON list>'   # or: --entries-file <file>, or --entries - for stdin
node out/ggl.js propose-commit --message '<message>' --files '<JSON list>'   # or: --files-file / --message-file <file>, or - for stdin
node out/ggl.js window proposal --id <id from propose-rebase or propose-commit>
node out/ggl.js checkpoint       # or: checkpoint save --label "why", checkpoint restore --id <id>
```

- **`brief`** reports the branch or detached HEAD, upstream with commits ahead
  and behind, staged, unstaged, untracked and conflicted files, a running
  rebase, merge, cherry-pick, revert, `git am` or bisect, stashes, worktrees
  with lock reasons, and the last 10 commits. It shows at most 200 files, 50
  stashes and 50 worktrees in an answer of at most 64 KiB, gives each Git
  process 10 seconds, and lists under `limits` what was cut or not looked at.
- **`diff`** lists the changed files of the work tree, of what is staged
  (`--staged`) or between two revisions (`--from` and `--to`), with status and
  the line counts of `git diff --numstat`. Untracked files are listed without
  counts. `--path <file>` (from the repository's root) then gives that file's
  hunks, or an untracked file's text up to 1 MiB.
- **`show [commit]`** (default `HEAD`) reports a commit and its files in the same
  way, compared with its first parent.
- **Size limits of `diff` and `show`.** At most 200 files, or 400 hunk lines and
  about 32 KiB, in one answer; `nextCursor` with `--cursor` gives the rest, and
  a cursor is refused when the diff changed. A line is cut after 1,000
  characters. Lock and generated files (judged by name) keep their hunks back
  unless `--full` is given. A block of at least 3 lines that is removed in one
  place and added in another is marked "likely moved".
- **`conflict-packet`** describes a stopped merge, rebase, cherry-pick, revert
  or `git am`: each conflicted file with the object IDs of its base, current and
  incoming versions, whether it is binary, and which side deleted it; both sides
  by branch and commit (never "ours" or "theirs", which a rebase swaps) with
  their commits since the base; and the Git commands that continue, skip or
  abort. It runs none of them. `--contents` adds the text of the versions, and
  `--path <file>` with `--from-line <n>` reads the rest of a long one. It shows
  at most 50 files and 20 commits a side, and does not read versions over 1 MiB.
- **`conflicts <revision>`** says whether merging it into `HEAD` would
  conflict, and in which files, with Git's conflict types, so that a rename or
  delete conflict shows too. `--operation cherry-pick` asks about picking it,
  and `--operation rebase` about rebasing `HEAD` onto it: that replays at most
  20 commits and stops at the first that conflicts. `--head <rev>` asks about
  another branch than `HEAD`. A merge needs Git 2.38, a cherry-pick 2.40 and a
  rebase 2.45; an older Git answers "unavailable", as does a repository with a
  merge driver configured, which would have to run. It looks at commits only,
  and a real merge or rebase can differ. `.gitattributes` come from the side
  that would change (with Git older than 2.43 from the checked-out files, as
  `limits` then says). The work tree and index stay as they are, and Git writes
  new objects into a temporary folder that is deleted. In the object folder, Git
  may still refresh the time of an existing file that a merge would write again;
  contents never change.
- **`overlap`** tells which other worktrees change the same files as this one,
  uncommitted and untracked work included, and with `--branches` which of the
  named local or remote branches do. Each is compared from its merge base with
  this HEAD. A shared file says how each side changes it, and whether the lines
  likely overlap (with line numbers of the base version), are apart, or are
  unknown, as for binary, untracked or conflicted files. A match through a
  rename says "likely renamed". It compares at most 20 worktrees and branches,
  lists 100 shared files for each and checks the lines of 200 files; a missing
  worktree is named in `limits`, and a locked one is named and still compared.
- **`ancestry <revision>`** says whether a commit or branch is in a target
  (`--target`, default `HEAD`). `yes` means the target's history holds it, which
  a later revert, or a `merge -s ours`, does not change. `likely` means it does
  not, but merging the revision would change no file there, as after a rebase,
  cherry-pick or squash. `no` means merging it would still change files.
  Anything else is `unknown`, with the reason: a shallow clone, unrelated
  histories, replace refs, a conflict, equal patches that no longer match the
  files, or commits that leave no change to look for. For `no` and `unknown`
  with several commits it also answers for the last commit alone, which is
  `likely` only with an equal patch in the target and a merge that changes
  nothing. It shows the merge base, and lists the local branches,
  remote-tracking branches and tags that hold this exact commit, not the stash,
  notes or reflogs. Deleting a branch after a `likely` loses its commits.
- **`contribution <revision>`** says what merging it would still add to the
  target: the files with their line counts, or `nothing`, `conflict`, `unknown`
  or `unavailable`, and the commits the target's history lacks. It shows at most
  50 commits and 200 files. Like `conflicts`, both commands leave the
  repository as it is, need Git 2.38 for the trial merge and run no merge driver.
- **`handoff --purpose <text>`** prints one package for the next agent or
  person, and writes nothing to the repository: your purpose, marked as your
  words; the base; the commits and files since it; unfinished work (staged,
  unstaged, untracked and conflicted files, a stopped operation, stashes); and
  whether merging the base into `HEAD` would conflict. Without `--base` the base
  is the default branch that `origin` records (`refs/remotes/origin/HEAD`), or
  that of the only remote that records one; with neither, the answer says so
  and guesses nothing. It says that uncommitted work and stashes exist only on
  this machine, and counts the commits on no remote-tracking branch, as far as
  the repository knows. During a stopped rebase or bisect it names the branch the
  work started from and what is left to do, since `HEAD` is not all of the work
  then, and it shows what an autostash put aside. It compares by history only:
  work that the base already has as a squash or copy is still listed (ask
  `contribution`). Each part is read on its own: one that fails shows its
  reason, and a conflict check that did not run is "unknown". The package holds
  names and counts, never file contents, and no uncommitted work of other
  worktrees. At most 800 characters of the purpose are kept, and it lists at
  most 50 commits, 200 files, 200 uncommitted files, 50 stashes and 100
  conflicted files, each within its share of 64 KiB; `limits` names each cut
  with the real total.
- **`changes [token]`** tells what changed since your last call. Every answer
  carries a new token; pass it next time. It lists moved, new, gone and
  rewritten refs, new commits, the files that differ between the old and the
  new HEAD, and of the uncommitted work only the hunks that are new, changed or
  gone, staged and unstaged apart. A gone hunk has no text. Untracked and
  conflicted files are compared as a whole. Without a token, or with one that
  expired, is unknown or belongs to another worktree, the answer lists
  everything and says why: current refs, the last 10 commits and all
  uncommitted work. It shows at most 100 refs, 50 commits, 100 committed and
  100 uncommitted files, 50 hunks of a file and about 24 KiB of hunk lines, in
  an answer of at most 64 KiB. An uncommitted file that does not fit is not
  counted as seen: the call with the new token lists it. Anything else that is
  cut counts as seen, and `limits` says so; `diff` shows the hunks of a file.
- **`search <text>`** finds the commits, on every ref, that changed how often
  the text appears, with the files that did. `--in lines` finds every commit
  with the text in an added or removed line, and `--in code` searches the files
  of one revision (`--rev`, default `HEAD`). The text is a fixed string unless
  `--regex` is given; write `--text=--like-this` for text that starts with two
  dashes. `--path` alone lists one file's commits through its renames.
  `--path` and `--rev` narrow any search. A page holds at most 30 commits or
  100 lines and `nextCursor` gives the rest. A search is stopped after 30
  seconds. Merge commits are not looked into, `refs/ggl/`, `refs/notes/` and
  commits that only the reflog holds are not searched, and a followed file can
  lose history at a rewrite or a merge; `limits` says what applies.
- **`why <file> --line <n or n-m>`** gives, for the work tree or `--rev`, the
  commit behind each line as `git blame` sees it, with its whole message, the
  version before it, and the file and line it came from. A line that Git follows
  from elsewhere is marked "likely moved". It answers at most 50 lines, and
  `nextLine` says where to go on.
- **`lost`** finds work that no branch, tag or other ref holds: the stash list
  (also a stash whose reflog is gone), commits that only a reflog keeps, and the
  unreachable commits that `git fsck` names, such as dropped stashes. The old
  versions of amended and rebased commits are among them. `--path`, `--message`,
  `--since` and `--until` (commit time, dates in UTC) narrow the answer; a path
  starts at the repository's root. Each commit comes with its files, the newest
  reflog entry that names it, and the command that would bring it back, which
  `ggl` never runs. A page holds at most 30 commits and `nextCursor` gives the
  rest. The `fsck` scan is stopped after 30 seconds, and `limits` then says so.
  Only what Git still has can be found: contents that were staged but never
  committed are not searched.
- **`check <commit|push|reset|rebase>`** says what speaks against a step before
  it is run. It takes the step's own options, such as `--amend`, `--to <branch>`,
  `--force`, `--mode hard` or `--target <rev>`; for a rebase plan that
  `propose-rebase` would send, `--force-rebase` (and `--root` for the whole
  history) asks about that plan, which rewrites in place where a plain rebase
  would find nothing to do, and moves no other branch along, whatever
  `rebase.updateRefs` says. The answer is `refused` (the
  policy forbids it, or can't be read), `reasons found`, `not known` or `no
  reason found`, with each reason and its files. It never calls a step safe. It
  warns, for example, when staged lines differ from the file on disk, when
  commits, uncommitted changes, untracked or ignored files would be lost or
  overwritten, and when a push goes to a branch that Git's configuration picks.
  It asks no remote and runs no hook, and it judges the plain form of the
  command; `limits` names what that leaves out. It is advice: it stops nothing,
  and it exits `0` also when the answer is `refused`; read `policyAllows` in the
  JSON.
- **`policy`** shows the rules that `check` applies; see
  [Safety policy](#safety-policy).
- **`propose-rebase`** shows a rebase plan in the one open window that has
  this worktree open, in the Interactive Rebase editor, under a heading that
  says an agent proposed it and for which worktree. `--entries` is a JSON
  list of every commit after `--base` (or of the whole history with `--root`);
  `--entries-file <file>` reads the same list from a file and `--entries -`
  or `--entries-file -` from standard input, which is how a long plan survives
  a Windows command line. The file may be UTF-8 or UTF-16, as Windows
  PowerShell 5.1 writes it. Prefer the file there: what that PowerShell sends
  to a program's standard input is ASCII by default, so other characters of a
  message are lost before `ggl` reads them. The list holds every commit after
  the base, exactly once and oldest first, each with its full ID and one of `pick`,
  `reword`, `edit`, `squash`, `fixup` and `drop`; a new message belongs to a
  `reword` or to the `pick` that heads a squash group. Nothing else fits in a
  plan: no other verb, field, command, editor or Git option. The window reads
  the plan again itself and refuses it when HEAD, the checked-out branch, the
  base or its ref is not what the plan was made for, when another operation is
  running, or when another dialog or proposal is already open. The answer
  only says that the plan is shown. Only the person's click starts it, and
  the window then checks everything once more, including the upstream and
  uncommitted changes, and takes the base and the range from its own record.
  A plan that no longer fits is refused at the click and starts nothing.
  Git offers no way to lock HEAD and the refs between that last check and the
  start of the rebase, so a gap of a moment stays. `ggl window proposal --id`
  says what became of a plan: still shown, closed, started, done, stopped or
  refused, and whether the person changed it first. A plan holds at most 500
  commits and 64 KiB. Closing one pauses proposals for 30 seconds, and at
  most 5 are shown in 10 minutes. `batch` cannot ask this command.
- **`propose-commit`** shows a commit in the one open window that has this
  worktree open: the message, which you can change, and every hunk in full,
  under a heading that says an agent proposed it and for which worktree,
  branch and HEAD. `--message` is the whole message and `--files` a JSON list
  of the files with their exact hunks against HEAD; `--message-file` and
  `--files-file` read them from files and `-` from standard input, with the
  same note about Windows PowerShell 5.1 as for a rebase plan. A file names
  its path in HEAD (`oldPath`, null for a new file) and in the commit
  (`newPath`, null for a deleted file), its modes when they change, and its
  hunks as an `@@` line with its lines, each starting with a space, `+` or
  `-`. Nothing else fits in a commit: no whole files, commands, editors or
  Git options, and no binary files. The window reads it again itself, builds
  the tree the hunks make on HEAD in an index of its own, and shows Git's
  own diff of that tree: where each hunk lands, with every mode, and a
  symbolic link or an executable file named as such. Replace refs are
  ignored while a proposed commit is read, built and made, so what is shown
  is the real HEAD. It refuses the commit when HEAD, the checked-out branch
  or a file in HEAD is not what the hunks were made against, when the hunks
  do not apply to HEAD exactly as named, when a file of the commit already
  holds work you staged, when another operation is running, when the
  repository's safety policy (see below) forbids a commit here, or when
  another dialog or proposal is already open; a rebase and a commit share
  the one desk, with the same pause after a close. The answer only says
  that the commit is shown. Only your click commits it, and the window then
  checks everything once more — the tools, trust, worktree, operation,
  branch, HEAD, files, staged work and policy together, last of all inside
  the commit itself — and takes the hunks from its own record, rebuilt to
  the same tree that was shown. When nothing else is staged, this is a plain
  `git commit`: the shown hunks are staged, your hooks and signing run as for
  your own commit, and the message is stored as shown. If a hook or the
  signing refuses, the hunks are taken out of the index again, except in a file
  that was staged anew meanwhile, which the error names. As in any commit, what
  is staged while the hooks run goes in too. Work you have staged in other files
  stays staged and out of the commit, but only where no commit hooks are set
  up: they would run with a temporary index, and a hook that also works in
  another repository could delete files there. With hooks, such a commit is
  refused until you commit or unstage that work. The window never writes to
  your files. If the commit differs from what was shown, or your index could
  not follow it, it still counts and a warning names what to check first.
  As with a rebase, a gap of a moment stays between the last check and Git
  reading HEAD itself. `ggl window proposal --id` says what became of it,
  with the new commit's ID once it is done. A commit holds at most 50 files
  and 4000 hunk lines, and the diff that is shown at most 8000 lines and a
  million characters; a change past that is refused whole, never cut. `batch`
  cannot ask this command.
- **`checkpoint`** lists the repository's [checkpoints](#checkpoints), the newest
  50, and says which belong to this worktree; that needs no open window.
  `checkpoint save` and `checkpoint restore --id <id>` ask the person in the one
  open window that has this worktree open, with a notification that opens the
  same dialog as the commands. The answer only says that the person was asked.
  `ggl window proposal --id` says what became of it, and its number is also that
  of the checkpoint that the click makes: the saved one, or the one with what
  was there before the restore. `--label` is one line of at most 100
  characters, and the person sees it as the agent's words, which nobody has
  checked. What can't be done, or what the [safety policy](#safety-policy)
  forbids, is refused before anybody is asked. A request waits 10 minutes, one at
  a time; closing one pauses them for 30 seconds, and at most 5 are shown in 10
  minutes. No agent can delete a checkpoint, and `batch` cannot ask this command.
- **`batch`** takes 1 to 10 questions about one repository, runs four at a
  time, and gives each its own answer or error:
  `node out/ggl.js batch --questions '[{"command":"brief"}]'` (bash or
  PowerShell 7.3+). The whole answer stays within about 64 KiB; an answer that
  does not fit is named, so that you can ask it on its own.
- **Trust.** `ggl` reads only repositories on your own list. `ggl trust
  [folder]` adds one after you type its folder name on a terminal, and covers
  all its worktrees; `--list` shows the list and `--remove` takes one off. It
  is `trusted.json` in `%APPDATA%\git-graph-libre` on Windows, else in
  `$XDG_CONFIG_HOME/git-graph-libre` or `~/.config/git-graph-libre`. Git Bash's
  own window (mintty) does not count as a terminal; use PowerShell, cmd,
  Windows Terminal or `winpty`.
- **What trust does not do.** It is not a sandbox. An agent with a raw shell can
  run Git itself and could type the confirmation. The list protects clients that
  only have `ggl`, and stops accidental reads of a repository nobody looked at.
  A trusted repository's clean filters can still run while its changes are read.
- **Snapshots.** For `changes`, `ggl` writes a small file of object IDs, paths,
  hashes and line numbers, never file text, to `git-graph-libre\cache` in
  `%LOCALAPPDATA%` on Windows, else to `$XDG_CACHE_HOME/git-graph-libre` or
  `~/.cache/git-graph-libre`, readable by you only. It keeps at most 50 per
  repository; those older than 7 days are removed when `changes` next runs, in
  any repository.
- **Reads stay reads.** No index refresh, fetch, hooks, file system monitor or
  external diff program, and submodule work trees are not entered.
- Exit codes: `0` answered, `1` failed, `2` bad input, `3` not trusted. A
  `batch` in which single questions failed still exits `0`.

### Safety policy

A file `.ggl-policy.json` at the top of the repository adds rules. It can only
restrict; every key but `version` is optional:

```json
{
  "version": 1,
  "protectedBranches": ["main", "release/*"],
  "forbidOnProtected": ["commit", "push"],
  "forbidForce": ["push-without-lease", "reset-hard"],
  "requireCleanTree": ["reset", "rebase"],
  "forbidCheckpoints": true,
  "expireCheckpointsAfterDays": 90
}
```

- **`protectedBranches`** are never force-pushed, deleted by a push, amended, or
  reset or rebased so that commits drop out. `*` stands for any text without
  `/`, `**` for any text, and case is ignored. For a push the name on the remote
  counts. Write plain `main`, which covers every remote: `origin/main` covers
  only `origin`, and remotes with one of its addresses. A symbolic ref and its
  branch are one: protecting either protects both. A branch named for a remote,
  with `--to` or deleted there, is a branch of its own on that remote, so it
  counts under its own name and the names that stand for it here. At most 50
  names.
- **`forbidOnProtected`** also forbids `commit` or `push` on them, and needs
  `protectedBranches`.
- **`forbidForce`** forbids on every branch: `push` (any forced push),
  `push-without-lease`, `reset-hard`.
- **`requireCleanTree`** forbids `commit`, `push`, `reset` or `rebase` while
  there are uncommitted or untracked files. For a commit, what is staged is
  fine, because the commit takes it; for a proposed commit it counts too,
  because that commit holds only the hunks that were shown and leaves out what
  else is staged. Changes inside submodules are not looked at, so the rule
  can't be met while the folder of one holds files.
- **`forbidCheckpoints`** keeps agents from asking you to save or restore a
  [checkpoint](#checkpoints). Your own commands go on working.
- **`expireCheckpointsAfterDays`** (1 to 3650) deletes the checkpoints of a
  worktree that are older, yours too. It happens after you save or restore one
  there, never to the ones that you have just used, and not at a set time. This
  rule counts only while you have accepted it and the file of that worktree
  holds it too, and the longer time wins. So a file that comes with a branch
  can't delete your work on its own. What you accept is kept by folder: if you
  put another repository in the same folder, and its file holds this rule too,
  the rule counts there without asking you again, until you revoke it. Without
  the rule checkpoints never expire.

**Accept it.** Run `ggl policy accept` on a terminal. It shows the rules and asks
you to type the folder's name. The accepted rules are kept beside the trust list,
for all worktrees of the repository. If the file is changed or removed later,
or another branch has a different one, the accepted rules still apply, those in
the file apply too, and the answer says so. Loosening a rule therefore takes
your confirmation. A file nobody accepted applies only as long as it is there. A
file with an unknown key, a key twice or any other error refuses every step, and
so does a damaged record of what was accepted.

**Take it back.** Run `ggl policy revoke` on a terminal. It shows what you
accepted, asks for the folder's name again and forgets it, also when the record
is damaged or you no longer trust the repository. The rules in a file go on
applying to its own worktree. No option and no MCP tool answers either question
for you.

The policy binds only Git Graph Libre's own tools for agents. Git itself doesn't
know it, and an agent with a raw shell can go around it. Use the branch
protection of your Git server for rules that must hold.

### MCP server

`ggl mcp` offers `brief`, `diff`, `show`, `batch`, `conflict-packet`,
`conflicts`, `overlap`, `ancestry`, `contribution`, `handoff`, `changes`,
`search`, `why`, `lost`, `check`, `window`, `propose-rebase`, `propose-commit`
and `checkpoint` over stdin and stdout. All but the last three are marked as
reads; `propose-rebase` and `propose-commit` only show a plan or a commit to the
person, who starts it or closes it, and `checkpoint` lists checkpoints or asks
the person for one. Each call must name the repository in
`repo`, and there is no tool that gives trust or accepts a policy, so do that
yourself first. The setup above shows the command with the launcher's path. From a
checkout, for Claude Code:

```bash
claude mcp add ggl -- node /path/to/git-graph-libre/out/ggl.js mcp
claude mcp list   # ggl: ... Connected
```

Other agents that start a stdio MCP server take the same command and
arguments. The server speaks MCP `2026-07-28`, and the `initialize` handshake
of `2025-11-25` and `2025-06-18`. A line it receives may be at most 64 KiB.

## Performance

Medians of 11 warm, alternating runs on `git.git` (83,281 commits, Git
2.56.1 for Windows, one Windows 11 laptop with an Intel Core i7-11800H; numbers
vary by repository and hardware), measured through the extension's own backend
seam comparing the Git CLI, the Rust engine shipped in v1.12.2 (`1.0.34`), and
the v1.12.3 Rust engine (`2.0.0`):

| Operation | Git CLI | Rust engine (1.12.2) | Rust engine (1.12.3) | 1.12.3 vs CLI |
| --- | ---: | ---: | ---: | ---: |
| Open graph (repo info + first 250 commits) | 1,962.6 ms | 869.2 ms | 899.5 ms | 2.2× |
| Load more commits (1,000) | 855.7 ms | 112.2 ms | 111.4 ms | 7.7× |
| Commit details (HEAD) | 92.7 ms | 3.06 ms | 3.20 ms | 29.0× |
| Commit details (large, 38 files) | 106.3 ms | 7.92 ms | 4.71 ms | 22.6× |
| Compare two commits (40 apart) | 101.4 ms | 26.6 ms | 10.4 ms | 9.8× |
| Search all history (`"fix"`) | 1,054.2 ms | 796.7 ms | 791.9 ms | 1.3× |
| Blame (`diff.c`, 7,853 lines) | 1,304.2 ms | 835.8 ms | 815.6 ms | 1.6× |
| Statistics (authors + activity) | — | 733.2 ms | 756.9 ms | — |

Engine 2.0.0 answers every read exactly as `1.0.34` did; it counts changed
lines in parallel, which is where a large commit's details and a comparison
gain, and it starts far fewer threads per VS Code window. Starting a `git`
process costs more on Windows than on Linux, so the gap to the Git CLI is
wider here than on a Linux machine.

The Rust engine handles supported reads in process and falls back to the Git
CLI whenever a repository layout or option requires Git's own behavior (for
example working-tree blame, `-w`/`-M`/`-C`, shallow clones, or
`.git/info/grafts`). Statistics is
engine-only and has no CLI equivalent. Reproduce this table with
`GGL_BENCH_REPO=/path/to/repo GGL_BENCH_BASELINE_ADDON=/path/to/git-graph-libre.node pnpm run bench:backends`
(omit `GGL_BENCH_BASELINE_ADDON` to compare only the current engine against the
Git CLI).

## Why this fork

The original [Git Graph](https://github.com/mhutchie/vscode-git-graph) by
mhutchie left the MIT license in May 2019 — everything after
[commit 4af8583](https://github.com/mhutchie/vscode-git-graph/commit/4af8583a42082b2c230d2c0187d4eaff4b69c665)
is under more restrictive terms. This fork descends from that last MIT commit
via [asispts/neo-git-graph](https://github.com/asispts/neo-git-graph) and adds
devcontainer support, internationalization, and a modernized codebase and
toolchain.

From version 1.0.0 the project is licensed under the GNU AGPL-3.0-or-later.
Copyleft guarantees this fork stays open: anyone may redistribute or build on
it, but every distributed or network-hosted derivative must keep its complete
source available under the same terms. See [NOTICE.md](NOTICE.md) for the
full licensing strategy and provenance, and [LICENSE.mit](LICENSE.mit) for
the preserved MIT notices and contributor rosters.

## Installation

Install it from your editor's registry:

- **VS Code Marketplace** —
  [marketplace.visualstudio.com](https://marketplace.visualstudio.com/items?itemName=PlohnenSoftware.git-graph-libre),
  or press `Ctrl+P` and run `ext install PlohnenSoftware.git-graph-libre`.
- **Open VSX Registry**, for VSCodium, Cursor, Gitpod, and Eclipse Theia —
  [open-vsx.org](https://open-vsx.org/extension/PlohnenSoftware/git-graph-libre).

You can also build and install it yourself: `pnpm install`, then `pnpm run
build` to build the whole stack — the Rust engine for your platform and the
extension itself — then `pnpm exec vsce package --no-dependencies` and, in VS
Code, `Extensions: Install from VSIX...`.

`pnpm run build` needs `rustup`; the exact compiler version is pinned in
`rust-toolchain.toml` and installed for you. Without a Rust toolchain, skip
it: `vsce package` on its own still produces a working extension that runs
entirely on the `git` CLI.

`pnpm run build:all` builds the engine for **every** supported platform rather
than just yours — Windows, macOS and Linux on x64 and arm64, with one Linux
build per architecture that runs on glibc and musl systems (such as Alpine)
alike — which is what the published package contains. It
cross-compiles all of them from whichever machine you run it on, so releasing
never depends on a particular CI service. The installed copy removes the
binaries for other platforms the first time it runs, so keeping every
platform in the one package costs the download, not your disk.

## Configuration

All settings use the `git-graph-libre` prefix.

| Setting                                        | Default         | Description                                      |
| ---------------------------------------------- | --------------- | ------------------------------------------------ |
| `autoCenterCommitDetailsView`                  | `true`          | Center commit details when opened                |
| `blame.heatScheme`                             | `"default"`     | Default color scheme for Blame hotspot coloring  |
| `commitDetails.formatMessage`                  | `false`         | Format lists, headings, code, bold, and links in commit details. Change it in Settings → Extension → Commits, Staging & Diff. |
| `dateFormat`                                   | `"Date & Time"` | `"Date & Time"`, `"Date Only"`, or `"Relative"`  |
| `dateType`                                     | `"Author Date"` | `"Author Date"` or `"Commit Date"`               |
| `dialog.addTag.autoIncrementName`              | `false`         | Pre-fill the Add Tag name by incrementing the nearest ancestor tag's trailing number (opt-in) |
| `dialog.addTag.showPushTargets`                | `false`         | Show optional remote push checkboxes in the Add Tag dialog (opt-in) |
| `dialog.createBranch.checkout`                 | `true`          | Pre-check "Check out" in the create-branch dialog |
| `dialog.createBranch.showPushTargets`          | `false`         | Show optional remote push targets and "Set upstream" in the create-branch dialog (opt-in) |
| `dialog.merge.noFastForward`                   | `true`          | Pre-check "no fast-forward" in merge dialogs     |
| `dialog.pullBranch.noFastForward`              | `false`         | Pre-check "no fast-forward" in the pull dialog   |
| `dialog.multiMerge.showLaneMode`               | `false`         | Show single-lane mode as a 3rd option in multi-merge dialogs |
| `explorer.addToGitignore`                      | `true`          | Show **Add to .gitignore** in the File Explorer context menu (opt-out) |
| `fetchAvatars`                                 | `false`         | Fetch avatars (sends email to external services) |
| `graphColors`                                  | 12 defaults     | Colors for graph lines                           |
| `graphStyle`                                   | `"rounded"`     | `"rounded"` or `"angular"`                       |
| `initialLoadCommits`                           | `250`           | Commits to load on open                          |
| `loadMoreCommits`                              | `750`           | Commits to load on demand                        |
| `maxDepthOfRepoSearch`                         | `1`             | Folder depth for repo search (skips `node_modules`) |
| `repository.useMailmap`                        | `false`         | Show names as the repository's `.mailmap` says   |
| `repository.boldCheckedOutCommit`              | `false`         | Bold the checked-out commit's message            |
| `repository.colorCommitTypes`                  | `false`         | Color leading commit type words (`feat`, `fix`, `docs`, `test`, `refactor`, `perf`) in the graph (opt-in) |
| `repository.fetchTagsByDefault`                | `true`          | Pre-check "Fetch all tags" in the Fetch dialog   |
| `repository.includeReflog`                     | `false`         | Show reflog commits                              |
| `repository.includeOtherRefs`                  | `false`         | Show commits held only by other refs (outside branches, tags and the remote-tracking branches of a configured remote) |
| `repository.includeUnreachableCommits`         | `false`         | Show all hidden commits: reflog, other refs and unreachable (scans the object database) |
| `repository.order`                             | `"path"`        | Order of the repository list: `"path"`, `"name"`, or `"lastUsed"` (the one opened last first, the others by path); worktrees and nested repositories stay below their repository |
| `repository.muteMergeCommits`                  | `false`         | Mute merge commit messages (opt-in)              |
| `repository.showTagRemotes`                    | `"origin"`      | Remotes checked for tag badges: `"off"`, `"origin"` or `"all"` |
| `repository.refBadgeOverflow`                  | `"prioritized"` | Branch and tag badges that don't fit in the Description column: collapse them into `+N` and keep the most important (`"prioritized"`) or the first ones (`"inOrder"`), or leave them out without a button (`"off"`) |
| `repository.hideBranches`                      | `[]`            | Branch names/globs the graph never shows (the checked-out branch stays) |
| `repository.stashDisplay`                      | `"both"`        | Show stashes in the `"table"`, the `"graph"`, or `"both"` |
| `repository.showWorktreeChanges`               | `false`         | Show each other worktree's uncommitted changes as a row in the graph (opt-in) |
| `repository.worktreePathTemplate`              | `""`            | Folder for a new worktree: `${repo}` and `${branch}`; empty means `<repo>.worktrees/<branch>` |
| `repository.worktreesOutsideWorkspace`         | `true`          | List linked worktrees outside the workspace in the dropdown |
| `remotesControl`                               | `"checkbox"`    | Toolbar control for remote branches: the quick `"checkbox"` or a `"dropdown"` to pick all, specific remotes, or local only |
| `uncommittedChanges.fileViewMode`              | `"tree"`        | Staging panel shows changes as a `"tree"` or flat `"list"` |
| `showCurrentBranchByDefault`                   | `false`         | Show only current branch on open                 |
| `showStatusBarItem`                            | `true`          | Show status bar button                           |
| `showStatusStrip`                              | `true`          | Show the status strip above the graph (off moves status, version, and component details into Settings → Extension) |
| `restoreTabOnStartup`                          | `true`          | Reopen the graph tab when a window is restored   |
| `showUncommittedChanges`                       | `true`          | Show uncommitted changes node                    |
| `telemetry.enabled`                            | `"unset"`       | `unset` / `enabled` / `disabled` — see below     |
| `tabIconColorTheme`                            | `"color"`       | `"color"` or `"grey"`                            |
| `showPushAllTagsButton`                        | `false`         | Show a Push All Tags button in the graph toolbar (opt-in) |
| `showPullButton`                               | `false`         | Show a Pull button in the graph toolbar (opt-in) |
| `showSyncBranch`                               | `false`         | Show Sync for a branch with its upstream (opt-in) |
| `agentTools.enabled`                           | `false`         | Set up `ggl` for coding agents (opt-in)           |
| `backend`                                      | `"auto"`        | `"auto"` (Rust engine with Git CLI fallback) or `"git-cli"` |
| `contextMenuActionsVisibility`                 | `{}`            | Hide individual context menu actions, for example `{"commitDetailsViewFile": {"showBlame": false}, "branch": {"pruneMerged": false}}` |

## Telemetry

This extension can send anonymous usage data so development can be aimed at
the features people actually use. It asks first and sends nothing until you
answer. It is a hobby project with no company behind it, and the data goes to a
small self-hosted service at `t.plohnensoftware.download` — never to a
third-party analytics provider.

**What is sent**

- Which command or action ran (for example `pushTag`), and whether it succeeded.
  That includes every button of the Worktrees list and the branch menus —
  open, switch, copy path, create, lock, unlock, move, remove, repair and
  prune — each as its name and outcome only, never which worktree it was. The
  same goes for a comparison's **Open All Changes** button and a click on one
  of our entries in the Timeline view: never which file or commit.
- Each time the Reflog tab, the GGL Diff tab, the Blame tab, the Statistics tab
  or the Deep Search tab is opened, from its toolbar button, a context menu or a
  command, and whether that went without errors: the tab appeared and its first
  content loaded. An open that could not happen — no repository or file to show, the
  tab unavailable, or its first load failing — is recorded as a failed open.
  Nothing about what a tab showed is sent: no repository, file, entries,
  search text or options.
- Once per session: whether a feature that works by *showing* something was
  actually in effect — hidden commits (reflog, unreachable, or held only by
  other refs) being included in the graph, a signed tag being there to badge, a
  discovered Git submodule appearing in the repository dropdown, the graph
  actually being opened on one, the uncommitted-changes staging panel being
  opened, that panel actually grouping changes into folders, a stash row
  appearing in the graph, a branch in the graph being marked as checked out in
  another worktree, the graph being opened on a linked worktree, another
  worktree's uncommitted changes appearing as a row in the graph, the built-in
  Rust engine actually serving a repository read, that engine being unable to
  start although the `backend` setting allowed it (only which of the five fixed
  reasons — missing, failed to load, wrong version, incompatible, unsupported
  platform — never a path or error text), it failing a read outright, it
  handing a read back to the Git command line, or the Hidden menu's one-off
  "Reload once with Git CLI" being used. These are recorded once, not once per
  refresh, and each is a yes/no about the feature: the repository paths behind
  the submodule and worktree answers are compared inside the extension and
  never leave it, so nothing is sent about which repositories, submodules,
  worktrees or branches you have.
- Once per session: the language Visual Studio Code is running in and which of
  this extension's translations served you — so missing translations can be
  spotted, since a mismatch between the two is a request nobody has answered.
- Each distinct visible failure screen: Git ownership trust required, Git
  unavailable, repository access failed, or graph load failed. The ordinary
  no-workspace and no-repository screens are counted separately as empty states.
  Only the fixed category is sent. Polling or retrying the same screen does not
  increase its count; seeing it again after recovery does. No error text, path,
  repository details, or search depth is included.
- Once per session: which settings you have changed from their defaults — only
  *that* they were changed, never what you changed them to.
- The properties Visual Studio Code attaches to every extension telemetry
  event: extension and VS Code version, product (Code, Insiders, VSCodium,
  Cursor), whether this is a new installation, and anonymized machine, session,
  and device identifiers generated by VS Code itself.
- Your operating system, processor architecture, and the numeric part of your
  OS version (`linux` / `x64` / `7.2.2`, with any build or distribution suffix
  stripped). Visual Studio Code does not attach these itself, so the extension
  adds them.

**What is never sent**

File names, file paths, workspace or folder names, repository names, git remote
URLs, branch names, tag names, commit hashes, commit messages, author names,
email addresses, environment variables, credentials, or your list of installed
extensions.

**What the receiving service stores**

The list above is also the complete list of what is *kept*. The service at
`t.plohnensoftware.download` is a small self-hosted ingest — two containers, one
table, no dashboard, no third party — and it writes that payload plus a
timestamp of its own. It adds nothing else about you:

- **No IP address.** It is never read, never logged, and never hashed, and
  there is no column it could be stored in. Avoiding the automatic IP
  geolocation that hosted analytics products apply was the main reason to
  self-host at all, so no country, region, city, or network operator is attached
  to anything you send.
- **No request headers, user agent, cookies, or referrer.** Nothing outside the
  JSON body is read. The endpoint has no login and no session, so there is not
  even a token that could tie two of your requests together.
- **No access log.** The server logs startup, shutdown, and database failures.
  It never logs a request body, an address, or a property value.
- **No names, email addresses, or accounts.** Nothing in the system has a user
  account for one to belong to.
- **Nothing joinable to another dataset.** No install token, no license key, no
  cross-service identifier. A copy of the database, on its own, joins to
  nothing.

The closest thing to an identifier is the anonymized machine id Visual Studio
Code generates. It is what makes *how many* installations use a feature
answerable rather than just how many clicks happened, and actions are grouped by
it when reading the data. It is not derived from your hardware, your hostname,
or your user name; it is shared across all your extensions rather than specific
to this one; and it resets if you reinstall your operating system. With no IP
address and no log stored beside it, there is no second field to work back
through to a person.

The server is open source, and its schema is the full list of what it is even
able to store:
[git-graph-libre-telemetry-server](https://github.com/PlohnenSoftware/git-graph-libre-telemetry-server).

**Important**

Even though I believe this data could help me to allocate my time better and I find it useful,I prioritize users so please only accept telemetry if you feel comfortable with it. This is also a reason why extention requests your action to take a educated decision about it.

**Nothing is sent until you say so**

`git-graph-libre.telemetry.enabled` has three states and starts at `unset`:

| State      | What happens                                            |
| ---------- | ------------------------------------------------------- |
| `unset`    | Nothing is sent. The default — no answer is not a yes.  |
| `enabled`  | Feature-usage data is sent, subject to the switch below |
| `disabled` | Nothing is sent.                                        |

The extension asks once when it activates, and again whenever you open the
graph, until you answer. Closing the notification without choosing is not an
answer: the state stays `unset` and nothing is sent.

While the question is open the graph is not shown — you get a screen saying
what is being waited for, with a **Set now** button that brings the
notification back if you dismissed it. Answer it either way and the graph
opens; `disabled` is a complete answer and costs you nothing.

Visual Studio Code's own `telemetry.telemetryLevel` setting always wins on top
of that: while it is off, nothing is sent no matter which state the setting
above is in. If you accept while that switch is off, the extension says so and
offers to open the setting rather than storing a preference that cannot take
effect.

Run `code --telemetry` to see the full declaration of what this extension
collects, alongside every other extension you have installed.

## License

GNU Affero General Public License v3.0 or later (`AGPL-3.0-or-later`) — see
[LICENSE](LICENSE). This fork incorporates MIT-licensed material from the
original Git Graph lineage; the required MIT notices and per-era contributor
rosters are preserved in [LICENSE.mit](LICENSE.mit) and credited in
[NOTICE.md](NOTICE.md).

> This project is not affiliated with or endorsed by the original Git Graph
> project or its maintainer.
