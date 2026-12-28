---
summary: >-
  AT16, large (idea 24): a read-only tab with one row per worktree: branch,
  changes, ahead and behind, last activity, operation and overlaps.
---

# AT16 — Worktree board

Status: done — awaiting integration

Needs: AT08

Branch: `agent/AT16`

Pull request title: `feat(worktrees): add a worktree board`

Read first: Webview UI Styling Guide, its logo and headless-render subsections;
the Statistics tab (`src/extension/statsTab/`, `src/webview/statsTab/`)

## Touch

- new: `src/extension/boardTab/{boardTabHtml,boardTabPanel,boardData}.ts`,
  `src/webview/boardTab/{main,model,view}.ts`, `src/boardTabTypes.ts`,
  `media/board.css`
- `esbuild.js`, `src/extension/commandManager.ts`, `package.json`,
  `package.nls*.json`, `l10n/*.json`
- `tests/backend/extension/tabIcon.test.ts` (owner row); new tests under
  `tests/backend/extension/` and `tests/webview/`; `README.md`, `CHANGELOG.md`

## Do

Data from the agent core, bounded, four worktrees at a time. CSP and nonce as in
the other tabs; repository text only as `textContent`. "Last activity" is the
newest HEAD reflog entry and is labeled as last commit or checkout.

## Acceptance

Headless renders in dark, light and high contrast; nothing is written; a
vanished worktree is one row with its reason.

## Report

- **Agent / date:** Claude Sonnet 5.6, 2026-12-28
- **Branch and commits:** `agent/AT16`, all signed
  - `e994bdd0` docs(kb): claim the worktree board slice
  - `f0ef163a` refactor(agent): let overlap run on a caller's own Git
  - `bca22cae` refactor(reflog): share the tab's display settings reader
  - `be3fb57d` feat(worktrees): add a worktree board
  - `5f82d295` test(worktrees): cover the board's reads, panel and view
  - `ed6a31c8` docs(worktrees): describe the worktree board
  - `9384998f` fix(worktrees): tidy the board at narrow widths and in unread rows
  - `7b09e861`, `4256cd25` test(worktrees): the command count at activation
  - `37fe830f` fix(worktrees): keep rows on screen while the board refreshes
- **Pull request:** none; the target is `agents`, nothing was pushed
- **Changelog and docs:** `CHANGELOG.md` (Added) and a `README.md` feature
  entry. No telemetry text: no new event.
- **Files changed:** 33 files before this report, +2,175 / −24.
  New: `src/boardTabTypes.ts`, `src/extension/boardTab/` (3),
  `src/webview/boardTab/` (3), `media/board.css`, and the tests below. The tab
  is opened by **Show Worktree Board** (`git-graph-libre.showWorktreeBoard`).
- **Tests added or changed:** `boardData.test.ts` (8, real repositories),
  `boardTab/view.test.ts` (10), `boardTabPanel.test.ts` (8); the board's rows
  in `tabIcon.test.ts`, `commandManager.test.ts` and `gitPathRescan.test.ts`
- **Gates:**
  - Windows: strict Biome on the touched files clean; `tsc` on `src`,
    `src/webview` and `tests` clean; `node esbuild.js` built; `check-l10n`
    complete. Board, tab icon, activation and overlap backend tests 57 of 57.
    Board and command manager webview tests 84 of 93; the 9 failures are the
    known `commandManager` ones.
  - Linux, Git 2.98.0: `tsc` (three projects), `esbuild.js` and `check-l10n`
    exit 0. Webview 1,989 passed, 5 failed, 4 skipped; the same 5 fail on
    `agents`. Backend 2,567 passed, 26 failed, 185 skipped: 24 need the engine
    addon, which the test folder did not have for this branch, and the
    `syncBranch` and `loadCommits` ones also fail on `agents`.
  - `kb:check` clean. Sonar: integrator
- **Acceptance:**
  - Headless renders in dark, light and high contrast: met, with Microsoft
    Edge, the built bundle, the real stylesheets and approximated theme
    variables (no VS Code theme was read); also 560 px and 1,140 px, 20 rows
    and long names. Kept in `.ggl-wt/renders-at16/`, not committed.
  - Nothing is written: met; a test compares every file of a repository and its
    worktree before and after a round.
  - A vanished worktree is one row with its reason: met, both when Git already
    lists it as prunable and when it goes during the round.
- **Deviations from the slice:**
  - `overlap.ts` (outside *Touch*): `overlapOf` and `openWorktree` are exported,
    so the board runs AT08's comparison without the `ggl` trust list, which is
    for use outside VS Code (AD1). The command behaves as before.
  - `reflogTabPanel.ts`: `readDisplay` is exported, so both tabs read the date
    and hash settings one way.
  - `gitPathRescan.test.ts`: the count was already one short on the base
    (25 for 26). It now says 27. `agents` moved meanwhile and fixed its own
    count, so this line conflicts on rebase; keep 27.
  - No `tab.*` telemetry event (AD4). The command reports its id and outcome
    as every command does.
- **Open questions / follow-ups:**
  - The watcher sees the open folder and the shared Git folder, not the files of
    other worktrees; **Refresh** reads them.
  - Each row compares with all the others, so a round grows with the square of
    the worktree count. Equal Git commands and each worktree's check run once
    per round; line checks stop at 200 files a row.
  - Manual, in a real VS Code window: the tab icon and title, the command in the
    palette, theme colors, refresh after a change, and the time a round takes on
    a repository with many worktrees.

## Review fixes, 2026-12-28

The independent review asked for fixes before integration. The branch was
rebased onto `agents` (`2d38222f`) without conflicts, so the hashes above are
now `860ff4b3`, `86c253d9`, `7cef778d`, `8184354f`, `6f7a301f`, `574a5ad2`,
`41402a3f`, `6384338b`, `a76ca364` and `5b57c473`. The fixes are `c4b3957a`,
`1f09224a`, `ba46248f` and `05474f5c`, all signed.

- **M1, an unreachable worktree:** each listed path is resolved once a round,
  all at once, with a 2 s limit. Git looks at the folder first, in its own
  process, so a hanging share holds none of Node's file threads; a path still
  unanswered is not asked about again. `overlapOf` takes the resolver as an
  optional `OverlapSource.resolve`, and the two synchronous file checks are
  asynchronous.
- **M2:** the row limit's clock is moved by hand once the healthy row is read,
  so the test takes no 8 s and does not depend on how fast Git is.
- **M3:** focus goes back with `preventScroll`.
- **M4:** a round that a change starts waits as long as the last round took.
  Refresh and **Show Worktree Board** start at once.
- **F2:** a Git timeout and a missing folder are translated.
- **F3, done:** `merge-base`, `diff-tree` and `ls-tree` are asked once a round
  for all folders. `ggl overlap` does not use this.
- **F4:** 20 shared files are sent for each overlap, with the count.
- **F7:** Refresh uses `aria-disabled` and keeps the focus, the status is
  written only when it changes, and the header row is visually hidden, not
  removed, in a narrow tab.
- **F8, F9:** Polish says "worktree"; the README notes submodules.

The new tests for M1, M3, M4, F2, F3, F4 and F7 failed with the old sources.

Checks:

- Windows: `tsc` (three projects), `esbuild.js`, `check-l10n`, `kb:check` and
  strict Biome on the touched files passed. Board, overlap, agent, tab icon and
  activation backend tests: 345 passed, 2 failed, 10 skipped; the 2, both in
  `gitPathRescan`, passed (21 of 21) when the file ran alone. Board and command
  manager webview tests: 91 passed, the 9 known `commandManager` ones failed.
- Linux, Git 2.98.0, with the engine addon built: `tsc`, `esbuild.js` and
  `check-l10n` passed. Backend 2,846 passed, 2 failed, 60 skipped
  (`syncBranch` pre-push hook, `loadCommits/list` stale commit-graph). Webview
  2,002 passed, 3 failed: `blameData` ignore file, and two 5 s timeouts under
  load, `commitDetailsFileIcons` (1,000 files) and `graphOrder` (2,000 DAGs).
  Both also time out on `agents`; `graphOrder` passes on both branches with a
  longer limit.
- `ggl overlap` gave the same answer as at `2d38222f` in 15 cases (Windows).

The reviewer's probes, on Windows, before and after:

| Probe | Before | After |
| --- | --- | --- |
| One unreachable locked worktree of 6: round | 71.7 s | 3.0 s |
| Longest event loop stop | 17.8 s | 65 ms |
| 20 worktrees: processes, time | 1,039; 13.6–14.3 s | 680; 8.1–8.4 s |
| 50 worktrees, 30 shared files: time, posted | 42.8 s; 71.7 MB | 29.9 s; 49.7 MB |
| 20 worktrees, a change every 5 s for 60 s: Git running | 98% | 48% |
| The same: processes | 4,317 | 2,644 |

Six unreachable shares at once gave six timeout rows and three read ones in
2.5 s. The renders in `.ggl-wt/renders-at16/` were made again; the narrow one
looks as before.

Follow-ups from the review:

- With submodules or `--separate-git-dir`, Git lists the main worktree as its
  Git folder, so the opened folder is a failed row without the "current" badge.
- "Four at a time" counts worktrees; up to 32 Git processes can run, and the
  folder checks at the start of a round run all at once.
- An unlocked worktree on an unreachable share makes `git worktree list` itself
  hang, so the board fails after 10 s.
