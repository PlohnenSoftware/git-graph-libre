---
summary: >-
  WT2, medium: with `repository.showWorktreeChanges` on, the page puts a row of
  uncommitted changes above the commit of each worktree that has some. Holds the
  setting, the row and its code, when it is read, how a refresh stays quiet,
  each place in the page that must know the new row, what keeps Reset and Clean
  away from it, the file watcher, the tests and the traps.
---

# WT2 — The rows in the graph

Status: claimed by Muse Wonder Full 1.0 (muse) on 2026-12-25 15:31

Needs: —. WT3 adds what a click shows. Until then, a click opens the row's menu.

Branch: `feat/worktree-change-rows`

Pull request title: `feat(worktrees): show each worktree's uncommitted changes in
the graph`

Read first: the page one level up; "Settings reach the webview twice, and the
second time is raw" (Reference); "FG3 — What drawing every row costs".

Line numbers are those of `44e4824f`. Without a file name, they are in
`src/webview/main.ts`.

## 1. The setting

`repository.showWorktreeChanges`, a boolean, `false`. Its name puts it into the
group `repositoryBranchesWorktrees` by itself, beside Show Stashes
(`src/webview/settingsGroups.ts`).

The model is `repository.boldCheckedOutCommit`. Copy each place that names it:

- `package.json`, five `package.nls*.json` (title and description)
- `src/config.ts`, `src/types.ts`, `src/extension/webviewHtml.ts`,
  `src/webview/global.d.ts`
- `src/webview/main.ts`: `applyBooleanExtensionSetting()` (`:2998`) and the start
  configuration (`:10221`)
- `README.md`, table of settings
- `tests/backend/config.test.ts`, `tests/backend/manifest.test.ts`,
  `tests/webview/webviewHtml.test.ts`. About 50 test files name that setting,
  mostly because they list the whole configuration. They need the new one as well

Turning it on asks for the statuses at once. Turning it off removes the rows at
once.

## 2. The row

A new optional field on `GitCommitNode` (`src/backend/types/git.types.ts`), beside
`stash`:

```ts
  /** Only on the page's own rows for another worktree's uncommitted changes. */
  worktreeChanges?: { path: string; count: number; truncated: boolean };
```

A new file, `src/webview/worktreeRows.ts`, without any access to the page, so that
it is easy to test:

```ts
const HASH_PREFIX = "worktree:";

/** The page with one row above the commit of each worktree that has changes. */
export function withWorktreeRows(
  commits: readonly GitCommitNode[],
  worktrees: readonly GitWorktree[],
  statuses: ReadonlyMap<string, WorktreeChangeStatus>
): GitCommitNode[] {
  const rowsByHead = new Map<string, GitCommitNode[]>();
  for (const worktree of statusCandidates(worktrees)) {
    const status = statuses.get(worktree.path);
    if (worktree.head === null || status?.state !== "dirty") continue;
    const rows = rowsByHead.get(worktree.head) ?? [];
    rows.push(worktreeRow(worktree, worktree.head, status));
    rowsByHead.set(worktree.head, rows);
  }
  return commits
    .filter((commit) => commit.worktreeChanges === undefined)
    .flatMap((commit) => [...(rowsByHead.get(commit.hash) ?? []), commit]);
}
```

It is a sketch and hasn't been run. What matters in it:

- **The row stands directly above its commit.** A child must come before its
  parent. In the other order, the code that lays out the graph never ends.
- **It removes old rows first.** The page's saved state holds the rows too
  (`saveState()`, `:2790`), and would otherwise get them twice.
- `statusCandidates()` (`src/webview/worktreeList.ts:130`) already leaves out the
  open worktree, stale ones and bare ones.
- A commit that isn't on the page gets no row. That covers filters, too.

The row's fields:

| Field | Value | Why |
| --- | --- | --- |
| `hash` | `worktree:` and the path | `commitLookup` needs one name per row. No object name contains a colon |
| `parentHashes` | the worktree's HEAD | The line down |
| `refs` | empty | |
| `email`, `author` | empty | No avatar is asked for |
| `signature` | `null` | Leaving it out makes the page ask Git for this "commit" |
| `message` | `l10n.uncommittedChanges` with the count, or `20+` | The present text |
| `date` | `0`, and an empty cell | We don't know when the changes were made |

`renderCommitRow()` (`:7849`) hands stash rows to a function of their own. Do the
same: a folder icon and the folder's name (`worktreeFolderName()`), with the full
path as tooltip, then the message. Escape name and path with `escapeHtml()`. The
pill can look like `.worktreeHeadRef` (`media/refs.css:152`), but needs its own
class, because that one brings its own menu.

**In the graph:** `linkVertices()` (`src/webview/graph.ts:476`), next to the line
for stashes:

```ts
if (commit.worktreeChanges !== undefined) vertex.setNotCommited();
```

That gives a gray dot and a gray line. Don't call `setCurrent()`: the hollow dot
belongs to the open worktree. Tried `2026-12-25` with the real graph code, in four
cases, all right: a branch's newest commit; an older commit of `main`; two
worktrees on one commit; a detached worktree on the open one's commit.

## 3. Keep Reset and Clean away from it

**The row's class is `worktreeChangesRow`, never `unsavedChanges`.** These take
the first `unsavedChanges` they find, or attach themselves to all of them:

- `renderUncommitedChanges()` (`:8457`), `showUncommittedDetails()` (`:9234`),
  `restoreUncommittedDetails()` (`:9288`)
- the menu with Stash, Reset and Clean (`:4412`), the click and the keys (`:9187`,
  `:9192`)

All those commands run in the open worktree. From a row of another worktree, Clean
would delete the open worktree's files.

## 4. Every place that must know the row

Add one function and use it wherever the code asks "is this a real commit?":

```ts
/** A row for a commit in Git, not the uncommitted changes of any worktree or a stash. */
export function isCommitRow(commit: GitCommitNode): boolean {
  return (
    commit.hash !== "*" && commit.stash === undefined && commit.worktreeChanges === undefined
  );
}
```

| Place | What to do |
| --- | --- |
| Range selection (`:4904`) | `isCommitRow()`. Otherwise the row can be compared or cherry-picked |
| `mergeableSelection()` (`multiMergeDialog.ts:91`) | `isCommitRow()` |
| Muted commits (`:8018`) | Leave the row out, or it is always pale |
| Find (`commitFind.ts:32`) | Leave it out, like `*` |
| Up and down between open details (`:2769`) | **Step over it.** Today it looks for the row with the next number and stops when that isn't a commit or a stash |
| CSS: `media/table.css:66`–`:112`, `:129`; `media/commit-details.css:22`–`:50` | Name the new class wherever `unsavedChanges` stands |

Fine as they are, checked in the code:

- signatures (`:1788`, `:1815`), because the row's signature is `null`
- avatars, because its address is empty
- tag badges (`:1763`), because it has no refs
- row heights (`:4305`), because all rows are equally high
- the checks whether the first row is `*`, because that row stays first
- "load more", because the backend counts the commits

Stepping over the row:

```ts
let id = this.expandedCommit.id + delta;
while (this.commits[id]?.worktreeChanges !== undefined) id += delta;
```

## 5. When the statuses are read

Ask after the graph is on the screen, next to `requestMissingSignatures()`. That
is needed in both endings of `loadCommits()`: the changed page and
`finishUnchangedCommitLoad()` (`:1586`).

- Ask with the existing `worktreeStatus` message, but **with a request number of
  its own**. `loadWorktreeStatus()` (`:7244`) knows only the popup's
  (`pendingWorktreeStatus`), and would drop the answer. The popup's answer can
  fill the rows too: it is the same data.
- **One request at a time.** If a refresh comes meanwhile, remember only that one
  more is needed.
- Drop an answer for a repository that is no longer shown. Empty the remembered
  statuses where `gitWorktrees` is emptied (`:875`, `:1227`).
- **Don't let the extension wait for the read in the message handler.** The bridge
  mutes the file watcher while a handler runs, and for 1.5 seconds after. A read
  can take 5 seconds for each slow worktree, and a change made in that time would
  go unseen. The handler for `remoteTags` (`messageHandler.ts:1252`) shows how.
- The read doesn't write to the other worktree's index (`GIT_OPTIONAL_LOCKS=0`,
  `gitRunner.ts:439`), so it can't set off the watcher itself.

## 6. How a refresh stays quiet

`loadCommits()` draws nothing when the new page equals the old one. The backend's
page never has our rows, so **add them before that comparison**:

```ts
const page = this.withWorktreeRows(this.withKnownSignatures(commits));
```

with the statuses remembered from the last answer. Without this, each refresh
would take the rows out, draw everything, and put them back.

When an answer arrives, build the page again and compare:

| Result | What to do |
| --- | --- |
| Same rows, same counts | Nothing |
| Same rows, other counts | Change the text in those rows only, as `refreshUncommittedChangesCommit()` (`:1896`) does. `isSameCommitNode()` doesn't look at the message, so compare the counts yourself |
| A row came, went or moved | Draw again |

For the last one, move the second half of `loadCommits()` (`:1543`–`:1582`) into a
function that both use. It keeps the selection and the open details, which go by
hash, and the Find matches.

**Keep the view still.** A row that appears above the visible part pushes
everything down by one row. Remember the first visible row and its position before
drawing, and scroll by the difference after it.

After VS Code restarts, the page starts from its saved state, without statuses.
The rows then come with the first answer. That is better than showing old counts.

## 7. Noticing changes in other folders

| What happens in the other worktree | Noticed today? | With this slice |
| --- | --- | --- |
| Commit, checkout, branch | Yes, through its `HEAD` and the refs | Same |
| Staging | No | Yes: watch its `index` |
| Saving a file | No | At the next refresh, when the graph is shown again, or when the VS Code window gets the focus |

- `src/repoFileWatcher.ts` knows `HEAD`, `locked` and `gitdir` below
  `worktrees/<id>/`. Add `index`, **only while the setting is on**.
- **The main worktree is easy to forget.** When the open worktree is a linked one,
  the main one's `index` lies directly in the common folder, and the watcher
  ignores it there. Add it, too.
- For the focus: `onDidChangeWindowState` is already used in
  `src/extension.ts:266`. Read the statuses only, don't load the graph again.
- No watcher on the files of the other worktrees in this version. Each would watch
  a whole folder, `node_modules` included.

## 8. The menu

Right-click, and until WT3 also click, Enter and Space: **Open in New Window**,
**Open Here**, **Switch Graph**, **Copy Path**. All four exist in
`handleWorktreeRowAction()` (`:7272`), with texts.

## 9. Telemetry

One fixed id, `view.worktreeChanges`, once per session, when an answer had changes
(`src/telemetry/viewFeatures.ts`, model `view.worktreeMarker`). List it in
`telemetry.json`, `README.md` (Telemetry) and "Telemetry" (Reference).

## Steps

Each can be a commit of its own:

1. The setting, without effect.
2. `worktreeRows.ts` and `isCommitRow()`, with tests, and all places of part 4.
3. Drawing the row, the graph, CSS, the menu.
4. Asking for the statuses, and part 6.
5. The watcher and the focus.
6. Telemetry, `README.md`, `CHANGELOG.md`.

## Tests

- `worktreeRows.test.ts`, new: above the right commit; two on one commit; a commit
  with a stash row as well; clean, unknown, stale, bare and the open one get none;
  the commit isn't on the page; running it twice gives the same.
- `graph.test.ts`: the four cases of part 2, gray dot and line.
- `inPlaceRefresh.test.ts`: a refresh without changes draws nothing while rows are
  shown; a new count changes one row only (same element); the view stays still.
- `keyboardNavigation.test.ts`: stepping over the row, both ways.
- Selection, comparing, multi-merge and Find leave the row out.
- **Reset, Clean and Stash can't be reached from the row**, and with the row first
  on the page, the open worktree's panel still opens below its own row.
- An answer for another repository, or one that is too late, is dropped.
- `repoFileWatcher.test.ts`: `index` of a linked and of the main worktree, setting
  on and off.
- Setting off: no `worktreeStatus` message on a refresh.

## Not in this slice

- Staging, stashing, resetting or cleaning in another worktree.
- A count above 20.
- Watching the files of other worktrees.
- Changes inside submodules of other worktrees, beyond what `git status` says.

## Acceptance

- With the setting off, nothing is different, and no extra Git command runs.
- With it on, in this repository with three worktrees: the graph appears as fast
  as before, the rows follow, and refreshing without a change doesn't flicker.
- Removing a worktree, or committing in it, removes or moves its row.
- Tried in a real VS Code, in a light, a dark and a high-contrast theme, and with
  the keyboard only.

## Report

Not started.
