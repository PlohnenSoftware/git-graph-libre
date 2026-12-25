---
summary: >-
  Ideas noted `2026-12-24`, none decided: syncing a branch in one click, faster
  author-date order, less data sent to the page, and Git's old `grafts` file, which
  the engine ignores. Each with what we know, what is open and a rough size. The
  row of uncommitted changes for each worktree has slices since `2026-12-25`.
---

# Open ideas for the graph and the engine (`2026-12-24`)

None of these is decided or planned. The maintainer picks.

| Idea | Size | Worth it? |
| --- | --- | --- |
| Sync a branch in one click | Medium | Yes |
| Faster author-date order | Medium | After FG1 |
| Send less data to the page | Medium | Measure first |
| Respect the `grafts` file | Small | Rarely matters, but it is a wrong graph |

Drawing only the visible rows is in "FG3 — What drawing every row costs" (Ongoing
work), with measurements. The first idea of this list has become "Uncommitted changes
of every worktree" (Ongoing work), with the slices WT1 to WT3.

## Sync a branch in one click

One action on a local branch that has an upstream. It fetches that one branch, and
then does what is safe:

| Where the branch stands | What happens |
| --- | --- |
| Same as the upstream | Nothing |
| Behind | Fast-forward |
| Ahead | Push, after a question that names the remote and the number of commits |
| Both have new commits | The user chooses rebase or merge, then push |

Rules: never force a push. If a rebase or merge conflicts, abort it, name the files
and leave everything as it was. A branch that is checked out in another worktree is
updated there, and only when that worktree is clean.

Where the branch stands can come from the same Git call as the changed files, and for
other branches from `git rev-list --left-right --count`. See "Technical notes from
F-GitGraph" (Ongoing work), parts 4 and 9.

Open: how it fits with our existing Pull, Push and Fetch into Local Branch actions,
and with our banner for a rebase in progress, which lets the user solve conflicts
instead of aborting.

## Faster author-date order

It reads the whole history before the first row: 648 ms for 150,000 commits. FG1
doesn't help, because gitoxide has no walk for this order.

Git does it with the generations in the commit-graph file. It counts children only
as deep as the page needs, and reads the author date only of commits that are ready
to be shown. Our own `log/ranked.rs` could do the same. It would then cover all
three orders and first parent only, with our present rules for equal dates, which
match Git's.

The two checks of FG1 apply here too.

## Send less data to the page

Every load sends all commits in full: each author's name and address again for each
commit, and each parent as a full hash. A refresh in which nothing changed sends
everything again, and the page then finds that it is the same.

Possible: each author once, a parent on the page as its row number, and a
fingerprint, so that an unchanged refresh sends almost nothing.

Not measured. On one computer it probably doesn't matter. It could matter over
Remote-SSH, where this data crosses the network. Measure there before planning
anything.

## Respect the `grafts` file

`.git/info/grafts` is Git's old way to replace a commit's parents. Git still reads
it, though it recommends `git replace`. Our engine ignores it, so the graph has
other lines than `git log`. Reproduced `2026-12-24` in a test repository. `git
replace` itself works.

Smallest fix: when the file exists, let the Git CLI answer, as for other
repositories that the engine can't read.
