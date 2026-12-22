---
summary: >-
  UI1, completes #97: paint the folder segment of a branch that is checked out
  in another worktree in the branch's lane color, with a 1px divider, instead
  of the editor theme's badge color. One CSS rule and the test that pins it.
---

# UI1 — Worktree segment in the branch's color

Status: done — awaiting integration

Needs: —

Issue: `#97`. This pull request completes it, so its description says
`Closes #97`.

Branch: `fix/issue-97-worktree-segment-color`

Pull request title: `fix(refs): show the worktree segment in the branch's color (#97)`

Read first: `AGENTS.md`; `docs/kb/README.md` and every *always read* section;
Multi-agent releases (Rules); the register one level up, all of it; Issue #97
(Future work, Open GitHub issues).

## Touch

- `media/refs.css`: the rule `.gitRefWorktreeBadge` (`:126`) and the comment
  above it (`:118`)
- `tests/webview/tableStyles.test.ts`: only the test "gives a branch checked
  out elsewhere a worktree segment on badge tokens (W11)" (`:181`–`:197`)
- this file: the `Status:` line and `## Report`

## Why

A branch that is checked out in another worktree carries a small folder segment
on its badge. The segment uses the editor theme's badge color, which is blue in
VS Code's default themes. The branch icon beside it and the folder on the "HEAD
of worktree" pill use the color of the branch's lane. So the same folder follows
two color rules in one graph, and the blue looks like it belongs to another
branch.

## Steps

1. In `.gitRefWorktreeBadge`, replace the two badge-token declarations with:

   ```css
   background-color: var(--git-graph-color);
   color: var(--vscode-editor-background);
   border-left: 1px solid
     color-mix(in oklab, var(--vscode-editor-background) 45%, var(--git-graph-color));
   ```

   These are the colors of the branch icon (`.gitRef > svg`, `:60`). The line
   keeps two squares of the same color apart. The badge grows by 1px. That is
   intended.
2. Rewrite the comment above the rule. It says the segment uses the editor's
   badge colors, which is no longer true. Say instead that it takes the lane
   color like the branch icon beside it, and that the divider keeps the two
   apart. Keep the references to W11 and decision Y4, and add `#97`.
3. Update the test. Rename it so that it no longer says "on badge tokens". Pin
   the two new colors and the divider. Keep the checks that forbid a raw color
   literal and that pin the size, the flush edge and `fill: currentColor`.

## Not in this slice

- The two folder icons differ, an outline here and a filled one on the pill.
  Both stay as they are.
- The signature badge (`.gitRefSignedBadge`) keeps its green.
- No setting, and no other change to a ref badge (`#42` is on hold).

## Acceptance

- The segment, the branch icon beside it and the pill's folder all take their
  color from `--git-graph-color`.
- `.gitRefWorktreeBadge` no longer uses `--vscode-badge-background` or
  `--vscode-badge-foreground`.
- The new color mix uses `oklab`, and there is no color literal.
- No markup or TypeScript changes.

## Checks

The commands are in the register, under Checks. Run Biome on
`tests/webview/tableStyles.test.ts`, the `tests` typecheck, and
`tests/webview/tableStyles.test.ts` with
`tests/webview/worktreeBranchBadge.test.ts`.

## Report

- **Agent / date:** Gemini 4 Neon (agy), 2026-12-22 22:34
- **Branch and commits:** `fix/issue-97-worktree-segment-color`
  - `ad9e383c` G `docs(kb): claim slice UI1 (UI1)`
  - `321eda92` G `fix(refs): paint the worktree segment in the lane color (UI1)`
  - `ddc79a90` G `test(webview): pin worktree segment lane color and divider (UI1)`
  - this report commit: see `git log -1` on the branch
- **Pull request:** #105, ready for review
- **Files changed:** `media/refs.css` (+10/−7: `.gitRefWorktreeBadge` declarations, comment above it, and line 1 SPDX header); `tests/webview/tableStyles.test.ts` (+11/−5: W11 worktree segment test only); this slice file (claim, report, status).
- **Tests added or changed:** updated `"gives a branch checked out elsewhere a worktree segment on badge tokens (W11)"` to `"gives a branch checked out elsewhere a worktree segment in the lane color (W11, #97)"` in `tests/webview/tableStyles.test.ts`. Before: 32 tests in `tableStyles.test.ts` and 1 in `worktreeBranchBadge.test.ts` (33 total); after: 32 and 1 (33 total, all passing).
- **Gates:**
  - `node node_modules/@biomejs/biome/bin/biome check --config-path biome.strict.jsonc --error-on-warnings tests/webview/tableStyles.test.ts`: pass (1 file checked, 0 fixes)
  - `node node_modules/typescript/bin/tsc -p ./tests --noEmit`: pass (exit 0)
  - `node node_modules/vitest/vitest.mjs run --project webview --maxWorkers=2 tests/webview/tableStyles.test.ts tests/webview/worktreeBranchBadge.test.ts --testTimeout 60000`: pass (2 files, 33/33 passed)
  - `node docs/kb/housekeeping.mjs --check`: pass (exit 0)
  - Full test suite / `package` / `l10n:check` / Rust arm: not run here (`package` and full test suite belong to integrator; no l10n or `engine/**` changes)
  - Sonar: integrator
- **Acceptance:**
  - The segment, the branch icon beside it and the pill's folder all take their color from `--git-graph-color`: met — `.gitRefWorktreeBadge` (`media/refs.css:138`), `.gitRef > svg` (`media/refs.css:62`), and `.worktreeHeadRef > svg.closedFolderIcon` (`media/refs.css:167`) all use `background-color: var(--git-graph-color);`, pinned for `.gitRefWorktreeBadge` by `tests/webview/tableStyles.test.ts`.
  - `.gitRefWorktreeBadge` no longer uses `--vscode-badge-background` or `--vscode-badge-foreground`: met — both removed from `media/refs.css` and explicitly asserted absent in `tests/webview/tableStyles.test.ts`.
  - The new color mix uses `oklab`, and there is no color literal: met — `border-left: 1px solid color-mix(in oklab, var(--vscode-editor-background) 45%, var(--git-graph-color));`, verified by both the updated W11 test and the stylesheet-wide OKLCH check in `tests/webview/tableStyles.test.ts`.
  - No markup or TypeScript changes: met — only `media/refs.css`, `tests/webview/tableStyles.test.ts`, and this slice file were modified; `tests/webview/worktreeBranchBadge.test.ts` passes unchanged.
- **Deviations from the slice:** Added `/* SPDX-License-Identifier: AGPL-3.0-or-later AND MIT */` on line 1 of `media/refs.css` (a touched source file split from the pre-`2026-07-01` MIT-lineage `media/main.css`, matching `media/dialogs.css` and `media/toolbar.css`) to follow the standing SPDX rule for touched files.
- **Open questions / follow-ups:** None. Integrator to copy the proposed `CHANGELOG.md` entry from PR #105, run the full integration gate and SonarQube scan, and move issue #97 to History upon release.
