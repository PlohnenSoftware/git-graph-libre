---
summary: >-
  Memorandum (`2026-12-25`) on 25 ideas that make this extension useful to AI
  coding agents: can each one ship inside the extension as it is now, and can
  agents in a terminal use it? 9 are a go and 16 a go with a condition; only a
  warm engine that outlives VS Code is a no-go. 19 work from any terminal. Holds
  the rules for every agent interface and two problems in today's code.
  Planned on `2026-12-27` as slices AT00 to AT21 ("Agent tools", Ongoing work).
---

# Tools for AI coding agents (`2026-12-25`)

Status: planned (`2026-12-27`). The maintainer asked for multi-agent
implementation, so the slices are in "Agent tools (GGL4Agents)" (Ongoing work).
Build from the slice pages, not from this one. Nothing is built yet. Of the two
problems below, the push mode is fixed (RM5); the Git minimum is slice AT00.

The extension is made for a person who looks at a graph. These 25 ideas would make
it useful to coding agents too: agents inside the editor, agents in a terminal,
often several at once in their own worktrees, and the person who supervises them.

**Where they come from.** 24 models proposed ideas, which made a list of 59. They
and one more session voted: a ranking, a round that merged similar ideas into 20,
and a round that brought five back. The maintainer wants to attempt all 25.

**How they were judged.** Claude Opus 5.6 and GPT-6.3 Astra judged each idea on
their own against the code at `6602cf18`, without seeing each other's answers. They
agreed on 11 and argued about the other 14 until they agreed on all:

- Claude gave in on 8, mostly ideas it had called a plain go although they have a
  limit that users have to know: 1, 4, 9, 10, 13, 15, 19 and 22.
- Astra gave in on 5: 12, 16, 18, 23 and 24. The biggest was 23, the checkpoints,
  which it had called a no-go.
- On 14 they met in the middle: a condition, but only for the Git version.

Astra then checked this page and corrected 19 statements that were too strong.

**Added later the same day:** the new verdict for 25, and everything about agents in
a terminal. Astra had reached its usage limit, so Gemini 4 Neon took its place. It
answered without seeing Claude's answers and agreed on 25 and on 21 of the 25 classes
for terminal agents. Claude gave in on 11, 23 and 24, Gemini on 1. Gemini then checked
this page and corrected 10 more statements.

## What the verdicts mean

- **Go**: it can ship in the present package and follows the present
  architecture, on VS Code 1.98 and newer.
- **Go, if**: the same, but with a limit that users have to know, or with a
  minimum version.
- **No-go**: it needs something that an extension can't ship or control, breaks a
  standing rule, or is impossible as described.

They say what is possible, not what is worth it.

**Decided `2026-12-26`:** VS Code 1.101 becomes the minimum (slice OI4, Ongoing work),
so that our MCP server can register itself with VS Code's own agent. The verdicts below
were made for 1.98. Agents in a terminal still need the setup by hand.

## All 25 at a glance

| # | Idea | Verdict | Condition | Agents in a terminal |
| --- | --- | --- | --- | --- |
| 1 | One core behind all interfaces | ⚠️ Go, if | Only VS Code's own agent gets the MCP server by itself, from 1.101; everywhere else, setup is by hand | Anywhere |
| 2 | Read-only `ggl` command | ⚠️ Go, if | Outside VS Code's terminals it needs one setup step | Anywhere |
| 3 | Repository brief in one call | ✅ Go | – | Anywhere |
| 4 | Size-limited diff and show | ⚠️ Go, if | Detecting moved code is a guess | Anywhere |
| 5 | Several questions in one request | ✅ Go | – | Anywhere |
| 6 | Answers that admit their limits | ✅ Go | – | Anywhere |
| 7 | Ready-made instructions for agents | ✅ Go | – | Anywhere |
| 8 | Conflict check before merging | ⚠️ Go, if | Git 2.38 for merge, 2.40 for cherry-pick, 2.45 for rebase; commits only | Anywhere |
| 9 | "Is this safe?" check | ⚠️ Go, if | Advice only, it can't stop raw Git | Anywhere |
| 10 | Overlap warning | ⚠️ Go, if | Certain for file paths, not always for lines | Anywhere |
| 11 | Safety policy file | ⚠️ Go, if | Binds only our own tools, not raw Git | Partly |
| 12 | Conflict packet | ✅ Go | – | Anywhere |
| 13 | Ancestry questions in one call | ⚠️ Go, if | A squashed branch is only a "likely" answer | Anywhere |
| 14 | What would this branch contribute? | ⚠️ Go, if | Git 2.38 | Anywhere |
| 15 | Handoff package | ⚠️ Go, if | The agent or the person must supply the purpose | Anywhere |
| 16 | What changed since my last call? | ✅ Go | – | Anywhere |
| 17 | Proof with exact IDs | ✅ Go | – | Anywhere |
| 18 | Search in history | ⚠️ Go, if | Needs a time limit, so it can miss matches | Anywhere |
| 19 | Why is this line here? | ⚠️ Go, if | Moved lines are a guess, as in 4 | Anywhere |
| 20 | Lost work finder | ✅ Go | – | Anywhere |
| 21 | Agent proposes, human confirms | ⚠️ Go, if | VS Code must be open, with a protected local channel | Window |
| 22 | Stale plans are refused | ⚠️ Go, if | Git can't lock files, so a gap stays | Window |
| 23 | Checkpoints with one-click restore | ⚠️ Go, if | One worktree, never ignored files, refuses unsafe restores | Window |
| 24 | Worktree board | ✅ Go | – | No, but see below |
| 25 | Warm engine | ⚠️ Go, if | Only while VS Code is open. A process that outlives VS Code stays a ❌ no-go | Window |

**Agents in a terminal** are Claude Code, Codex, Gemini, Muse and others like them:

- **Anywhere** (19): from every terminal, also with VS Code closed, after one setup
  step.
- **Partly** (1): some of it works anywhere, the rest needs an open VS Code window.
- **Window** (4): only while a VS Code window with the repository is open.
- **No** (1): 24 is a view for the person. An agent gets the same facts from 3 and 10.

## What each idea needs

| # | Idea | What is there, what is missing |
| --- | --- | --- |
| 1 | **One core behind all interfaces.** One package with one data format; the command, a local MCP server and VS Code's agent tools are thin layers | The API for agent tools exists in 1.98, but VS Code's own agent uses them from 1.99. From 1.101 we can register an MCP server for it. Before that, and for every agent in a terminal, people set it up by hand |
| 2 | **Read-only `ggl` command.** Our reads as short text or JSON, without a window | It runs on VS Code's own program. It is on the path by itself only in VS Code's terminals; elsewhere it needs one setup step. Statistics need the engine |
| 3 | **Repository brief in one call.** Branch, upstream, changes, running operation, stashes, worktrees, recent commits | Joins present queries. Ahead and behind is one new Git call |
| 4 | **Size-limited diff and show.** Files with line counts first, hunks on request, a mark for what was left out. Moved code, lock files and generated files become one line | The size limit is simple. Finding moved code is a guess that can be wrong or miss a move |
| 5 | **Several questions in one request.** Each with its own limit and error | `evalPromises()` gives up on the whole batch at the first error, so each question must catch its own |
| 6 | **Answers that admit their limits.** Shallow clone, old fetch, cut results, refs not searched | The time of the last fetch can be unknown |
| 7 | **Ready-made instructions for agents.** A command writes a short section for `AGENTS.md` or a skill | Shows the text first and writes after a click, in a marked section |
| 8 | **Conflict check before merging.** Would this merge, rebase or cherry-pick conflict, and where? | Git 2.38 for a merge, 2.40 for a cherry-pick, 2.45 for a rebase. Commits only. Some conflicts have no hunks. The rebase check stops at the first conflict or after 20 steps, and a real rebase can differ |
| 9 | **"Is this safe?" check** before a commit, push, reset or rebase, with reasons. Warns when the staged lines differ from the file on disk | Advice only: it can't stop raw Git. Git doesn't know who staged a file. It can show that a commit is on a remote, but not that it never was |
| 10 | **Overlap warning.** Other worktrees or branches that change the same files or lines, uncommitted work included | The same path is certain, for every worktree that can be read. Renames are a guess, and lines don't work for every rename or for binary files |
| 11 | **Safety policy file.** Protected branches, forbidden force operations, rules for a dirty tree | Binds only our own interfaces. An agent with raw Git or file access can go around it, so it must not be changeable without the person noticing |
| 12 | **Conflict packet.** For a running merge or rebase: files, base, both sides, commits behind each side, valid next steps | The index holds the sides (`git ls-files -u -z`); for a plain merge, `operationState.ts` returns no conflict list today. In a rebase, "ours" and "theirs" are swapped, so name the sides |
| 13 | **Ancestry questions in one call.** Is this in `main`, also squashed or copied? Which branches have it? Ahead, behind? | Exact within the history that is there; in a shallow clone, a "no" can be open. A squashed branch is only a likely answer |
| 14 | **What would this branch contribute?** Merge base, own commits, equal patches already in the target, net change | The net change needs Git 2.38. `git cherry` finds equal patches, which need not be copies |
| 15 | **Handoff package.** Purpose, base, commits, files, unfinished work, known conflicts | The purpose must come from the agent or the person. Git doesn't know it |
| 16 | **What changed since my last call?** Refs, commits, files, and for uncommitted work only the hunks that are new, changed or gone | Small stored snapshots with an expiry; after it, a full answer that says so |
| 17 | **Proof with exact IDs.** Full commit, tree and file IDs in every report | For a file on disk, a computed hash, marked as such |
| 18 | **Search in history.** Commits that added or removed a text, code at any revision, a file through renames | Through the Git CLI, with a time limit. A search that was cut off, or that follows a file, can miss something and must say so |
| 19 | **Why is this line here?** Commits, messages and earlier versions behind a line | Same guess as in 4: `git blame -M -C` misses short moves and can name the wrong origin |
| 20 | **Lost work finder.** Reflog, stashes and unreachable commits by path, message or time | The scan of unreachable commits exists, without these filters; the reflog can be searched by message already, not by path or time, and stashes not at all. Only what Git still has can be found |
| 21 | **Agent proposes, human confirms.** An operation as data, a commit with exact hunks or a rebase list, opens in our dialog | Needs an open VS Code window with the repository, and a protected local channel from the command to it. A commit needs a new dialog, because we have none, and exact hunks need an index of their own |
| 22 | **Stale plans are refused.** An approval holds only for the exact HEAD, refs and files that were shown | Only some operations can check refs in the same step as the change, and none can check files. A gap stays |
| 23 | **Checkpoints with one-click restore.** Save refs and uncommitted work before a risky step | One worktree, never ignored files, after a click, and it refuses when something can't be restored safely. See below |
| 24 | **Worktree board.** One row per worktree: branch, changes, ahead and behind, last activity, operation, conflicts | A tab like Reflog and Statistics. The newest reflog entry of HEAD shows the last commit or checkout, not the last edit |
| 25 | **Warm engine.** A process that keeps repositories open for every agent | While a window is open, the extension could share its engine through the channel of 21. Not with the `git-cli` backend, in an untrusted workspace or on a platform without an engine. It saves about 7 ms per command here, see below |

## Agents in a terminal

They have two ways in, and neither needs an open window: the `ggl` command (2), or
the local MCP server (1), which the agent starts itself. Both ship inside the
extension and run on VS Code's own program, or on the Node of VS Code's server with
WSL, SSH and containers.

- **In VS Code's terminal** the command is there by itself, in a trusted workspace and
  in terminals opened after the extension has started.
- **In any other terminal** a person sets it up once, by path or as an MCP server.
  Claude Code, Codex, agy and Muse all have an `mcp add` command for that.
- **The one that works partly.** 11: the checks (9) follow the policy anywhere.
  Blocking a write only means something where our writes happen, in the window.
- **The four that need a window.** 21 and 22 end in a dialog in VS Code. With no
  window open, the command has to say so and change nothing. 23 writes when it saves
  and when it restores, and by our rule every write of an agent needs a click. 25 is
  only a shortcut: without a window, the command loads the engine itself.
- **Open for the maintainer:** may an agent save a checkpoint without a click? It could
  then save from anywhere, and only the restore would need the window.

What to watch out for:

- **Updates.** The extension's folder changes with every update, and on a VS Code
  server so does the path of Node. The launcher needs a fixed place and has to be
  refreshed. On Windows, an engine file that a running MCP server uses can't be
  deleted before the server ends (tried).
- **Sandboxes.** A sandboxed agent may not be allowed to start the program, to start
  Git (`EPERM` was seen here), or to reach the channel to VS Code.
- **WSL, SSH and containers.** The extension has to be installed on that side. A
  folder shared between systems keeps the engine of only one of them, and the others
  fall back to the Git CLI.
- **Settings.** The command can't read VS Code's settings, such as `git.path`, or its
  storage. So 16 needs its own place for snapshots.

**Tried on Windows** with a small launcher script and VS Code 1.98.2, with its window
closed: Bash, PowerShell and cmd get the answer and the exit code, and input works too,
which an MCP server needs. PowerShell doesn't wait for `Code.exe` when it is called
directly, so the launcher must be a script, as VS Code's own `code` command is.
macOS and Linux weren't tried.

## What a warm engine saves

Measured in this repository (about 2,500 commits, 3 worktrees) with VS Code 1.98.2, for
one question that reads the refs, stashes and worktrees. Medians of 15 runs:

| Way | Time |
| --- | --- |
| Starting VS Code's program, without a question | 88 ms |
| Command that loads the engine itself | 105 ms |
| Command that asks a warm engine | 98 ms |
| MCP server that is already running, with its own engine | 5.5 ms |

So nearly all the time of a command is the start of the program, and a warm engine
can't remove that. An MCP server is warm by itself for as long as the agent runs. The
shared engine isn't worth a slice of its own; if the channel of 21 gets built, it can
come along. The gain may be larger in a very large repository, or for diffs and blame,
which use the engine's cache. Neither was measured.

## What was checked

- **No window needed.** With `ELECTRON_RUN_AS_NODE=1`, the program of VS Code
  1.98.2 (Node 20.18) and of an Insiders build (Node 24) loads the engine with all
  38 functions in 5 to 7 ms.
- **The backend is almost free of VS Code.** Bundled one by one, 39 of the 49 files
  in `queries/`, `actions/` and `gitClient.ts` don't need it. The other 10 need it
  only through `src/l10n.ts`.
- **The conflict check can leave the repository untouched.** `git merge-tree
  --write-tree` writes its result into the object folder. With
  `GIT_OBJECT_DIRECTORY` on a temporary folder and
  `GIT_ALTERNATE_OBJECT_DIRECTORIES` on the real one, Git adds no objects there. A merge
  driver that the repository configures can still write.
- **Squashed branches.** `git cherry` doesn't recognize two commits that were
  squashed into one. A trial merge without conflicts that leaves the target's
  tree as it is shows that the branch would change nothing now. It doesn't show how
  that came about.
- **VS Code's own question is not enough.** It asks before it runs a tool of an
  extension, but the person can allow a tool for good or switch the question off. So a
  write needs our own confirmation.

## Rules for every agent interface

1. **Check what an agent sends, at runtime.** Types don't protect here:
   `pushModeArg()` in `actions/branchRemote.ts` turns every mode it doesn't know
   into `--force`, and `runInteractiveRebase()` accepts a command as
   `sequenceEditor`. No agent can
   reach them today, but both take data from the page without a check at runtime.
2. **Bind each request to one checked repository.** `gitClient.ts` holds one
   repository that can change, and starts in the process folder when that
   repository is gone.
3. **Ask for trust outside VS Code too.** The extension is off in untrusted
   workspaces, but the command and the MCP server run without that protection, and
   a repository's Git configuration can start programs.
4. **Reads must not write.** Set `GIT_OPTIONAL_LOCKS=0`, as `runGitWithTimeout()`
   does; a plain `git status` can write the index. In a partial clone, a read can still
   fetch missing objects.
5. **Limit time as well as size.** `fileHistory.ts` walks the whole history for the
   positions of its rows, and `runGitWithInput()` blocks the process while Git runs.
6. **Every write of an agent goes through a dialog that a person confirms.** The
   product rule asks for explicit confirmation. For agents this is stricter: a person
   can stage files by dragging them, an agent can't.

## Checkpoints need care

Saving into a ref of our own, through a copy of the index, keeps staged, unstaged
and untracked files, and `git status` stays the same. That doesn't prove an exact
restore yet:

- Both snapshots, the staged and the working one, must stay reachable, or Git removes
  them at some point. One ref can hold both, as a stash does.
- `git add` can change bytes (line endings, filters), a tree has no index flags, and
  an index with conflicts can't be written as a tree. Changed submodules need their
  own handling.
- Save the present state before each restore, and stop when a file that isn't in the
  checkpoint is in the way.
- The refs must stay out of "all refs" views. `git push --mirror` would publish them,
  with files that were never committed.

## Two problems in today's code

Found on the way, and neither is fixed yet:

1. **The rebase prediction needs Git 2.45, not 2.40.** `rebasePrediction.ts` allows it
   from 2.40 because `--merge-base` arrived there. But from its first step on it hands
   over a tree (`base^{tree}`), and `merge-tree` accepts trees only since 2.45. So it
   can't work with 2.40 to 2.44. Read in Git's release notes and source, not tried with
   an old Git. To fix it, raise the minimum.
2. **An unknown push mode becomes `--force`.** `pushModeArg()` in
   `actions/branchRemote.ts` returns `--force` for everything that isn't `normal` or
   `force-with-lease`. Our dialogs only send known modes, so nobody runs into it today.
   It must refuse unknown modes before an agent can send requests.

## A possible order

1. **The core and its first answers**: 1, 2, 3, 4, 5, 6, then 7.
2. **Checks before an agent acts**: 8, 9, 10, 11.
3. **Branches, conflicts and changes**: 12, 13, 14, 15, 16, 17.
4. **Questions about history**: 18, 19, 20.
5. **The person stays in control**: 24, 21 with 22, then 23. 25 comes along with 21,
   if at all.

Two things help at once and need no code: agents can lock the linked worktree they
work in (`git worktree lock --reason`), and we show the reason already. That protects
the worktree from being removed or moved, not from other agents' edits. And one small
changelog file per change would remove the most frequent merge conflict between
slices.

## Not chosen

Ranked and left out, so that nobody has to collect them again: what is safe to clean
up, confirm in the terminal, consent switches, list ignored files before removal,
links into the graph, only what I have not reviewed, refactor check, claim a
worktree or branch, session receipt, give this to the agent, why does Git behave
differently here, guard hook for shell commands, small text picture of the graph,
review two branches together, timeline per worktree, journal of changes made through
us, announce planned edits, live event feed, rehearsal for many branches, live view
of agent requests, size hints, what do worktrees share, preview of the new graph,
free hand in the own worktree, who knows this code, agent marks in the graph, pull
request status on branches.
