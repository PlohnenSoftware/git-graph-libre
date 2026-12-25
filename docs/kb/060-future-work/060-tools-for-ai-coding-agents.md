---
summary: >-
  Memorandum (`2026-12-25`) on 25 ideas that make this extension useful to AI
  coding agents: can each one ship inside the extension as it is now? 9 are a
  go, 15 a go with a condition, 1 is a no-go. Holds what is there, what is
  missing, the rules for every agent interface, and a rebase-prediction bug found
  on the way. Ideas only, no slices yet.
---

# Tools for AI coding agents (`2026-12-25`)

Status: ideas only. The maintainer wants a memorandum and no slices for now.
Nothing is built, and nothing should be built from this page before there are
slices.

The extension is made for a person who looks at a graph. These 25 ideas would make
it useful to coding agents too: agents inside the editor, agents in a terminal,
often several at once in their own worktrees, and the person who supervises them.

**Where they come from.** 24 models proposed ideas, which made a list of 59. They
and one more session voted: a ranking, a round that merged similar ideas into 20,
and a round that brought five back. The maintainer wants to attempt all 25.

**How they were judged.** Claude Opus 5.6 and GPT-6.3 Astra judged each idea on
their own against the code at `6602cf18`, without seeing each other's answers. They
agreed on 11 and argued about the other 14 until they agreed on all. Astra then
checked this page.

## What the verdicts mean

- **Go**: it can ship in the present package and follows the present
  architecture, on VS Code 1.98 and newer.
- **Go, if**: the same, but with a limit that users have to know, or with a
  minimum version.
- **No-go**: it needs something that an extension can't ship or control, breaks a
  standing rule, or is impossible as described.

They say what is possible, not what is worth it.

## All 25 at a glance

| # | Idea | Verdict | Condition, or what is missing |
| --- | --- | --- | --- |
| 1 | **One core behind all interfaces.** One package with one data format; the command, a local MCP server and VS Code's agent tools are thin layers | Go, if | The API for agent tools exists in 1.98, but VS Code's own agent uses them from 1.99. We can register an MCP server from 1.101; before that, people set it up by hand |
| 2 | **Read-only `ggl` command.** Our reads as short text or JSON, without a window | Go, if | It runs on VS Code's own program. It is on the path by itself only in VS Code's terminals; elsewhere it needs one setup step. Statistics need the engine |
| 3 | **Repository brief in one call.** Branch, upstream, changes, running operation, stashes, worktrees, recent commits | Go | Joins present queries. Ahead and behind is one new Git call |
| 4 | **Size-limited diff and show.** Files with line counts first, hunks on request, a mark for what was left out. Moved code, lock files and generated files become one line | Go, if | The size limit is simple. Finding moved code is a guess that can be wrong or miss a move |
| 5 | **Several questions in one request.** Each with its own limit and error | Go | `evalPromises()` gives up on the whole batch at the first error, so each question must catch its own |
| 6 | **Answers that admit their limits.** Shallow clone, old fetch, cut results, refs not searched | Go | The time of the last fetch can be unknown |
| 7 | **Ready-made instructions for agents.** A command writes a short section for `AGENTS.md` or a skill | Go | Shows the text first and writes after a click, in a marked section |
| 8 | **Conflict check before merging.** Would this merge, rebase or cherry-pick conflict, and where? | Go, if | Git 2.38 for a merge, 2.40 for a cherry-pick, 2.45 for a rebase. Commits only. Some conflicts have no hunks. The rebase check stops at the first conflict or after 20 steps, and a real rebase can differ |
| 9 | **"Is this safe?" check** before a commit, push, reset or rebase, with reasons. Warns when the staged lines differ from the file on disk | Go, if | Advice only: it can't stop raw Git. Git doesn't know who staged a file. It can show that a commit is on a remote, but not that it never was |
| 10 | **Overlap warning.** Other worktrees or branches that change the same files or lines, uncommitted work included | Go, if | The same path is certain, for every worktree that can be read. Renames are a guess, and lines don't work for every rename or for binary files |
| 11 | **Safety policy file.** Protected branches, forbidden force operations, rules for a dirty tree | Go, if | Binds only our own interfaces. An agent with raw Git or file access can go around it, so it must not be changeable without the person noticing |
| 12 | **Conflict packet.** For a running merge or rebase: files, base, both sides, commits behind each side, valid next steps | Go | The index holds the sides (`git ls-files -u -z`); for a plain merge, `operationState.ts` returns no conflict list today. In a rebase, "ours" and "theirs" are swapped, so name the sides |
| 13 | **Ancestry questions in one call.** Is this in `main`, also squashed or copied? Which branches have it? Ahead, behind? | Go, if | Exact within the history that is there; in a shallow clone, a "no" can be open. A squashed branch is only a likely answer |
| 14 | **What would this branch contribute?** Merge base, own commits, equal patches already in the target, net change | Go, if | The net change needs Git 2.38. `git cherry` finds equal patches, which need not be copies |
| 15 | **Handoff package.** Purpose, base, commits, files, unfinished work, known conflicts | Go, if | The purpose must come from the agent or the person. Git doesn't know it |
| 16 | **What changed since my last call?** Refs, commits, files, and for uncommitted work only the hunks that are new, changed or gone | Go | Small stored snapshots with an expiry; after it, a full answer that says so |
| 17 | **Proof with exact IDs.** Full commit, tree and file IDs in every report | Go | For a file on disk, a computed hash, marked as such |
| 18 | **Search in history.** Commits that added or removed a text, code at any revision, a file through renames | Go, if | Through the Git CLI, with a time limit. A search that was cut off, or that follows a file, can miss something and must say so |
| 19 | **Why is this line here?** Commits, messages and earlier versions behind a line | Go, if | Same guess as in 4: `git blame -M -C` misses short moves and can name the wrong origin |
| 20 | **Lost work finder.** Reflog, stashes and unreachable commits by path, message or time | Go | The scan of unreachable commits exists, without these filters; the reflog can be searched already. Only what Git still has can be found |
| 21 | **Agent proposes, human confirms.** An operation as data, a commit with exact hunks or a rebase list, opens in our dialog | Go, if | Needs an open VS Code window with the repository, and a protected local channel from the command to it. Exact hunks need a new dialog and an index of their own |
| 22 | **Stale plans are refused.** An approval holds only for the exact HEAD, refs and files that were shown | Go, if | Only some operations can check refs in the same step as the change, and none can check files. A gap stays |
| 23 | **Checkpoints with one-click restore.** Save refs and uncommitted work before a risky step | Go, if | One worktree, never ignored files, after a click, and it refuses when something can't be restored safely. See below |
| 24 | **Worktree board.** One row per worktree: branch, changes, ahead and behind, last activity, operation, conflicts | Go | A tab like Reflog and Statistics. The newest reflog entry of HEAD shows the last commit or checkout, not the last edit |
| 25 | **Warm engine.** A process that keeps repositories open for every agent | **No-go** | It would have to outlive VS Code. The extension and a running MCP server are warm anyway, and the engine loads in about 5 ms |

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

## A bug found on the way

**The rebase prediction needs Git 2.45, not 2.40.** `rebasePrediction.ts` allows it
from 2.40 because `--merge-base` arrived there. But from its first step on it hands
over a tree (`base^{tree}`), and `merge-tree` accepts trees only since 2.45. So it
can't work with 2.40 to 2.44. Read in Git's release notes and source, not tried with
an old Git. To fix it, raise the minimum. Not fixed yet.

## A possible order

1. **The core and its first answers**: 1, 2, 3, 4, 5, 6, then 7.
2. **Checks before an agent acts**: 8, 9, 10, 11.
3. **Branches, conflicts and changes**: 12, 13, 14, 15, 16, 17.
4. **Questions about history**: 18, 19, 20.
5. **The person stays in control**: 24, 21 with 22, then 23.

Two things help at once and need no code: agents can lock the worktree they work in
(`git worktree lock --reason`), and we show the reason already. That protects the
worktree from being removed or moved, not from other agents' edits. And one small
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
