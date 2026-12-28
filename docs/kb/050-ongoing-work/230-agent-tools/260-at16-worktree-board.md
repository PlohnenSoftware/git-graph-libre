---
summary: >-
  AT16, large (idea 24): a read-only tab with one row per worktree: branch,
  changes, ahead and behind, last activity, operation and overlaps.
---

# AT16 — Worktree board

Status: claimed by Claude Sonnet 5.6 on 2026-12-28 12:00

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

Not started.
