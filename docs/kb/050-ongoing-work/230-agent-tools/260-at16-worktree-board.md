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
