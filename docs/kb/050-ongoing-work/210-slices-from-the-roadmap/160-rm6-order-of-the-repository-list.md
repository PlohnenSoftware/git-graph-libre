---
summary: >-
  RM6, small, the rest of Phase 9: a setting for the order of the repository
  list, by name, by path or by last use. The order by path, as today, stays
  the default.
---

# RM6 — The order of the repository list

Status: integrated `36902a5e` (`2026-12-26`, pull request #161)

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

- **Agent / date:** Claude Sonnet 5.6 (`claude-sonnet-5-6`), 2026-12-26 17:15. The
  maintainer reassigned the claim from GPT-6.2 Sol (codex).
- **Branch and commits:** `feat/rm6-repository-order`, on top of `293ca607`:
  - `be3a34bb G docs(kb): take over the RM6 claim (RM6)`
  - `2f29ad8d G feat(repositories): choose the order of the repository list (RM6)`
  - `6bd9e829 G docs: describe the repository order setting (RM6)`
  - this report's commit
- **Pull request:** number pending. The agent had no permission to read the file
  that holds it, so no commit names it. The manager opens and pushes it.
- **Changelog and docs:** an `[Unreleased]` entry; `README.md` (settings table and
  the Multi-repo feature); Phase 9 and its row in the roadmap; the knowledge base
  index.
- **Files changed** (`git diff --numstat 293ca607`): source
  `repoLayout.ts` +110/−1, `repoManager.ts` +27/−9, `webview/utils/repoName.ts`
  +19 (new), `extensionState.ts` +11, `config.ts` +3, `types.ts` +3,
  `extension.ts` +2, `messageHandler.ts` +1, `settingsGroups.ts` +1,
  `settingsWidget.ts` +1/−11, `repoOptions.ts` +3/−1, `webview/main.ts` +1/−1;
  `package.json` +15 and five `package.nls*.json` +5 each; tests: `repoOrder.test.ts`
  +263 (new) and ten existing files; docs as above.
- **Tests added or changed:** 22 new cases: `repoOrder.test.ts` (15: the three
  orders, names, nested repositories, sibling and bare-repository worktrees, what
  the dropdown shows, the manager, `selectRepo`), `config.test.ts` (5),
  `manifest.test.ts` (1), `gitPathRescan.test.ts` (1, the setting applies at once).
  Other test files only gained what the new manager methods and setting need.
- **Gates:**
  - `tsc --noEmit` for `src`, `src/webview` and `tests`: pass.
  - Strict Biome on the touched files: pass. Biome 2.6.12 notes that the config
    names schema 2.6.10.
  - `node scripts/check-l10n.js`: all translations complete.
  - `node docs/kb/housekeeping.mjs --check`: pass.
  - Vitest backend: 2,491 passed, 1 failed, 70 skipped. Webview: 1,924 passed,
    25 failed, 2 skipped. The 26 failures match the number and files that
    "Windows test-suite findings" and the 1.14.0 notes record. Read here: `/tmp`
    folders, path separators and a missing `which`. The starting commit was not
    run separately.
  - Coverage and Sonar: integrator.
- **Acceptance** (the slice's *Chosen* list):
  - Setting with `path` (default), `name`, `lastUsed`: met (manifest, config and
    order tests).
  - Names without case and with numbers as numbers, then by path: met.
  - Groups stay together, members keep their order: met, checked on the dropdown
    rows for nested repositories and real worktrees, also of a bare repository.
  - Time of opening kept in workspace state, none left for a removed repository:
    met.
  - The list doesn't jump: met as written. Opening a repository sends nothing. A
    list sent for another reason while the dropdown is open shows the new order.
  - A change of the setting works at once: met in tests (`extension.ts` sends the
    list; a hidden graph gets it when shown).
  - Not tried in a real VS Code window. No CSS or markup changed, so there is no
    headless render.
- **Deviations from the slice:** outside the *Touch* list, the wiring the setting
  needs: `extensionState.ts`, `messageHandler.ts`, `extension.ts`, `types.ts` and
  `settingsGroups.ts`. `getRepoBasename()` and `getRepoDisplayName()` moved to
  `src/webview/utils/repoName.ts`, so that the host sorts by the name the page
  shows. The path order returns what it returned before.
- **Open questions / follow-ups:**
  - `lastUsed` follows the table literally: only the group opened last moves to the
    front, the others stay by path. A full most-recently-used order would be a
    small change in `orderRepos()`, since a time is kept for each repository.
  - A moved worktree loses its time of opening, because its old path is gone.
  - The order also applies to the repository lists that commands offer, which
    come from the same manager.
  - Once integrated, Phase 9 has nothing open and can move to History.
