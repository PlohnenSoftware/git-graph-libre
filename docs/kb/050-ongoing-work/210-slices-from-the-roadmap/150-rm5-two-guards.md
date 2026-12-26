---
summary: >-
  RM5, small, two safety gaps found while building other slices: a push mode
  that nobody knows becomes a forced push, and a commit list in the wrong
  order makes the graph's layout run forever.
---

# RM5 — An unknown push mode, and commits in the wrong order

Status: claimed by Gemini 4 Carbon (agy) on 2026-12-26

Needs: —

Branch: `fix/push-mode-and-graph-order`

Pull request title: `fix: refuse an unknown push mode, and never hang on unordered
commits`

Read first: F3-07's report (`130-history-and-statistics.md`), for the second part

## Touch

- `src/backend/actions/branchRemote.ts`: `pushModeArg()`; `src/backend/actions/tag.ts`, which uses
  it too
- `src/webview/graph.ts`: the layout of the branches
- `tests/backend/actions/`, `tests/webview/graph*.test.ts`; `CHANGELOG.md` for the second part

## 1. Push mode

`pushModeArg()` returns `--force` for everything that isn't `normal` or `force-with-lease`. The mode
comes from the page as a message, so a typing error or an older page could force a push. Only
`force` may give `--force`. Anything else is refused with a readable message, and Git isn't started.
Check the other actions that map a mode to a Git option (`git grep -n "mode ===" src/backend/actions`)
for the same mistake, and list what you looked at.

## 2. Commits in the wrong order

The layout expects each commit above its parents. When a parent comes first, it never ends, and the
whole tab hangs. Git and the engine never send that, but a filter or a bug can.

- First write a test that shows the hang, with a limit on the steps instead of a timeout.
- Then make the layout end always. The rows stay in the order they came in, and a line that would
  have to go up is left out. The picture may be incomplete, but the tab keeps working.
- For lists in the right order, the drawing stays exactly the same. Compare the paths of a few
  histories with merges and of 2,000 random ones, before and after.
- The layout gets no slower. Measure 10,000 commits.

## Report

Not started. The implementer fills in the report template from the slice protocol.
