---
summary: >-
  RM6, small, the rest of Phase 9: a setting for the order of the repository
  list, by name, by path or by last use. The order by path, as today, stays
  the default.
---

# RM6 — The order of the repository list

Status: claimed by Claude Sonnet 5.6 (claude-sonnet-5-6) on 2026-12-26 (reassigned by the maintainer from GPT-6.2 Sol (codex))

Needs: —

Branch: `feat/repository-order`

Pull request title: `feat(repositories): choose the order of the repository list`

Read first: Phase 9 (Future work); "A new setting, for PF9 and PF10"
(`160-parent-fork-slices.md`)

## Touch

- `src/extension/repoManager.ts`: `sortRepos()` and `getRepos()`; `src/extension/repoLayout.ts`
- the setting: `package.json`, all `package.nls*.json`, `src/config.ts`, `README.md`, and the
  setting's place in the settings tab
- `tests/backend/`, `CHANGELOG.md`

## Chosen

A setting `git-graph-libre.repository.order`, a list of three values:

| Value | Order |
| --- | --- |
| `path` (default) | By the full path, as today |
| `name` | By the name that the list shows, then by path |
| `lastUsed` | The one opened last comes first, the others by path |

- Names are compared without case and with numbers as numbers (`app2` before `app10`).
- **Groups stay together.** Worktrees and nested repositories stay below their repository. The
  setting orders the groups, and the members keep today's order.
- "Opened" means shown in the graph. Keep the time of it with the extension's other state, not in
  the settings. A repository that is gone leaves no entry behind.
- With `lastUsed`, the list doesn't jump while it is open. The new order shows the next time the list
  is sent.
- A change of the setting works at once, without a reload.

## Report

Not started. The implementer fills in the report template from the slice protocol.
