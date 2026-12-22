---
summary: >-
  Closed `2026-12-16` (`4115b8b3`, shipped in `v1.12.3`). `rbalet`,
  `2026-12-14`, label `enhancement`: right-click to delete a worktree left open
  by agents. Resolved for everyone, with no setting: detached worktree pills
  (`.worktreeHeadRef`) open their own menu, and a branch held by another linked
  worktree offers `Remove Worktree…`. Both use the existing confirmation flow.
---

# Issue #83: delete worktree from graph right-click menu

**Closed on `2026-12-16`** (commit `4115b8b3`, shipped in `v1.12.3`; closed by
the release commit `9838a517`). [Issue #83](https://github.com/PlohnenSoftware/git-graph-libre/issues/83),
`feat(worktree): delete`, opened `2026-12-14` by `rbalet`, label `enhancement`.
Follow-up to Phase 18 / Release 1.10.0 (`#37`, `#38`). **Decision (maintainer,
`2026-12-15`): tackle as a universal UX improvement (default UX, no setting).**

## The request

"Being able to delete a worktree. Problem it solves: Working with agents,
sometime they keep their worktree open. Proposed solution: A delete worktree on
right click."

The attached screenshot (`652x560`) shows Git Graph Libre with four dashed
`HEAD of worktree forge-regis…` detached worktree pills in the graph and the
generic **commit context menu** open (`Add Tag…`, `Create Branch…`,
`Create Worktree…`, `Compare…`, `Checkout…`, `Drop Commit…`, etc.), with no
Remove/Delete Worktree item anywhere in the menu.

## The thread

No comments.

## Checked facts (`210aca0c`, `2026-12-15`)

Two concrete gaps exist in the graph's right-click surfaces for live linked
worktrees:

1. **Detached worktree pills (`.worktreeHeadRef`, exact screenshot case):**
   `renderWorktreeHeadRefs()` (`src/webview/main.ts:7548`–`:7559`) deliberately
   does not give `.worktreeHeadRef` the `.gitRef` class or any context menu
   listener, so right-clicking a detached worktree pill falls through to the
   commit row's context menu, offering zero worktree actions. (AI coding agents
   commonly leave detached-HEAD worktrees behind.)
2. **Branches held by another worktree (`.gitRef.head.inWorktree`):**
   `branchWorktreeItems()` (`src/webview/main.ts:5660`–`:5670`) calls
   `worktreeLifecycleItems()` (`src/webview/main.ts:6960`–`:6969`) →
   `lifecycleRowActions()` (`src/webview/worktreeList.ts:146`–`:151`), which
   offers only `Lock`/`Unlock` and `Move…`, plus `Remove Stale Worktree Entry` /
   `Repair…` when `prunable !== null`. It **omits `Remove Worktree…`** for a
   live (non-prunable, non-main, non-current) linked worktree, even though
   `worktreeRowActions()` (`src/webview/worktreeList.ts:167`) offers `remove`
   in the toolbar Worktrees popup.
- **Zero backend work needed:** `confirmRemoveWorktree()` →
  `removeWorktreeAction()` (`src/webview/main.ts:6849`–`:6863`, `:6749`–`:6771`)
  already implements the full W21 safety flow (explicit confirmation naming the
  path, `worktreeChanges` check for uncommitted files with a second `--force`
  confirmation listing lost files, and unlocking locked worktrees first without
  `-f -f`).

## Proposals and assessment

| Proposal | By | Assessment |
| --- | --- | --- |
| Add Remove Worktree to right-click menus in the graph | `rbalet` | **Strong, real gap — adopt (`2026-12-15`).** Wire both surfaces through the existing safe `confirmRemoveWorktree()` flow: (1) add a dedicated context menu on `.worktreeHeadRef` (`data-worktree-path`) offering `Open Worktree…`, `Lock`/`Unlock`, `Move…`, `Remove Worktree…` (or stale `Remove Stale Worktree Entry` / `Repair…`), and `Prune Stale Worktrees…` when stale entries exist; (2) add `Remove Worktree…` to `branchWorktreeItems()` for non-main, non-current, non-prunable worktrees holding a branch. |

## Implementation notes

- Stop propagation on `.worktreeHeadRef` `contextmenu` events so right-clicking
  the pill opens the worktree menu instead of the commit menu (while keeping
  normal clicks on the row unaffected and never attaching branch checkout
  double-click to `.worktreeHeadRef`).
- Preserve the W21/Y5 removal policy: never remove `isMain` or `isCurrent`,
  always go through `confirmRemoveWorktree()`, and keep `worktreeChanges` +
  second-confirmation `--force` intact.
