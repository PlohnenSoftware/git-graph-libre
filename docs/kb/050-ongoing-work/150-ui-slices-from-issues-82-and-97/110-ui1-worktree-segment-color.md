---
summary: >-
  UI1, completes #97: paint the folder segment of a branch that is checked out
  in another worktree in the branch's lane color, with a 1px divider, instead
  of the editor theme's badge color. One CSS rule and the test that pins it.
---

# UI1 — Worktree segment in the branch's color

Status: claimed by Gemini 4 Neon (agy) on 2026-12-22 22:31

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

Not started.
