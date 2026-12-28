---
summary: >-
  PF2, medium: find repositories one folder level down by default, skip
  `node_modules`, and keep looking below a repository. Looks for a `.git` entry
  before starting Git, which took 200 folders from 2.4 s to 0.07 s. Holds the
  traps: watchers, worktrees, submodules, the startup screen and telemetry.
---

# PF2 — Find repositories one level down, and inside other repositories

Status: integrated `fe37dfa6` (`2026-12-25`, pull request #131)

Needs: —

Upstream issues: [#85](https://github.com/asispts/neo-git-graph/issues/85) and
[#10](https://github.com/asispts/neo-git-graph/issues/10). The user who wrote our
#7 asked for the first one too.

Branch: `feat/find-nested-repositories`

Pull request title: `feat(repositories): find repositories in subfolders and inside other repositories`

Read first: the register one level up; "Parent fork issues", #85 and #10 (Future
work); `src/extension/worktreeDiscovery.ts`, its opening comment.

## Touch

- `src/backend/utils/repoSearch.ts`
- `src/backend/utils/repositoryProbe.ts`: export `hasGitMarker()`
- `package.json` (`maxDepthOfRepoSearch`, the default), all five
  `package.nls*.json` if the description needs it, `src/config.ts:194`
- `src/telemetry/viewFeatures.ts`; `src/extension/worktreeDiscovery.ts`, only the
  comment that says the scan stops at a repository
- `README.md`: the settings table (`:250`), "Multi-repo" (`:126`), and the
  telemetry text if the meaning of an event changes
- `tests/backend/utils/repoSearch.test.ts`,
  `tests/backend/extension/workspaceSearch.test.ts`,
  `tests/backend/extension/workspaceWatcher.test.ts`,
  `tests/backend/config.test.ts:399`, and the telemetry tests, among them
  `tests/webview/messageHandler.test.ts:366`
- `CHANGELOG.md`

## Why

- The default search depth is 0, so a folder full of repositories shows none. VS
  Code's own Git looks one level down (`git.repositoryScanMaxDepth` is 1), so
  Source Control lists repositories that our graph says aren't there.
- A repository inside another one is never found, at any depth, unless it is a
  submodule. `searchDirectoryForRepos()` stops at the first repository.
- Every folder it looks at costs a Git process. Measured at depth 1: 200 folders
  took 2.4 s, and 0.07 s with a check for `.git` first.

## Steps

1. **Check for `.git` first.** For each folder found on the way down, ask
   `hasGitMarker()` before the probe. `false` means no repository, so don't start
   Git. `true` and `null` (couldn't tell) go to the probe as today.
2. **Skip `node_modules`**, next to the check that skips `.git`.
3. **Don't stop at a repository.** When a folder is one, add it, then its
   submodules as today, then search its subfolders while there is depth left.
4. **Make 1 the default** of `maxDepthOfRepoSearch`, in `package.json` and
   `src/config.ts`.
5. **Fix the telemetry.** `isNestedRepo()` calls every nested repository a
   submodule. Now ordinary ones are found too. In a submodule `.git` is a file,
   in an ordinary repository a folder. Count only the first kind, and correct the
   comment above it.

## Traps

- **Always probe the folder you were asked about**, even without a `.git`. The
  startup screen shows that result for every workspace folder.
- **The check must come before depth 1 goes live.** `workspaceWatcher.ts` searches
  every folder that is created, at the configured depth. Without the check, one
  new folder with N subfolders starts N + 1 Git processes.
- **`knownRepoPaths` returns early** for anything below a known repository. That
  must not stop the new search below one, and it must still prevent endless
  loops.
- **Worktrees.** A linked worktree inside its repository has a `.git` file, so the
  search now finds it, and `worktreeDiscovery` finds it too. It must still be
  listed once, under its repository.
- **Submodules** are found at any depth, also deeper than the setting. Keep that,
  and list each one once.
- **Links.** `fs.stat` follows symbolic links and junctions, so a link to a parent
  folder can lead in a circle. The depth limits it, and it is also possible
  today. Don't make it worse.
- Bare repositories have no `.git`. We don't open those today, so nothing is
  lost.

## Not in this slice

- A setting for more folder names to skip, such as VS Code's
  `git.repositoryScanIgnoredFolders`.
- Reading VS Code's `git.*` scan settings.

## Acceptance

- A workspace folder that holds repositories lists them without any setting.
- With depth 1, a repository directly inside another one is listed. With depth 0,
  it isn't.
- A user who has set `maxDepthOfRepoSearch` keeps their value.
- A linked worktree and a submodule inside a repository are each listed once.
- Nothing below `node_modules` is searched.
- A test counts the probes: for a folder with 50 plain subfolders there is one.
- `view.submoduleRepo` is not sent for an ordinary nested repository.

## Checks

The commands are in the register.

## Report

- **Agent / date:** Gemini 4 Neon (agy), 2026-12-25 12:43
- **Branch and commits:** `feat/find-nested-repositories` —
  - `be484a43 G docs(kb): claim PF2 for Gemini 4 Neon (agy)`
  - `eca64bb5 G feat(repositories): guard subfolder probes with .git marker, skip node_modules, and search below repositories (PF2)`
  - `dda653d0 G feat(config): default maxDepthOfRepoSearch to 1 (PF2)`
  - `d60793c6 G fix(telemetry): exclude ordinary nested repositories from submodule signals (PF2)`
  - `25767173 G docs(repositories): document default search depth 1 and nested repository discovery (PF2)`
  - plus this report commit
- **Pull request:** #131, ready for review
- **Changelog and docs:** Added `[Unreleased] -> Changed` entry in `CHANGELOG.md`; updated `README.md` (`Multi-repo` feature bullet and `maxDepthOfRepoSearch` row in the Configuration table). `package.nls*.json` descriptions and `README.md` telemetry prose needed no wording change.
- **Files changed:** `CHANGELOG.md` (+10), `README.md` (+6/−3), `package.json` (+1/−1), `src/backend/utils/repoSearch.ts` (+94/−72), `src/backend/utils/repositoryProbe.ts` (+1/−1), `src/config.ts` (+1/−1), `src/extension/worktreeDiscovery.ts` (+7/−5), `src/telemetry/viewFeatures.ts` (+35/−17), `tests/backend/config.test.ts` (+15/−1), `tests/backend/extension/workspaceSearch.test.ts` (+26), `tests/backend/extension/workspaceWatcher.test.ts` (+82/−3), `tests/backend/telemetry/viewFeatures.test.ts` (+89/−63), `tests/backend/utils/repoSearch.test.ts` (+137/−1), `tests/webview/messageHandler.test.ts` (+16/−9), plus this slice file (`Status:` and `## Report`).
- **Tests added or changed:**
  - `tests/backend/utils/repoSearch.test.ts` (12 -> 17): 50 plain subfolders probed once (entry folder only), `hasGitMarker()` returning `null` still probes, `node_modules` skipped at root and inside repos, nested repo found at depth 1 and not at depth 0 (and not blocked by `knownRepoPaths`), submodules found at any depth and listed once.
  - `tests/backend/extension/workspaceSearch.test.ts` (13 -> 14): nested ready repositories added without duplicates.
  - `tests/backend/extension/workspaceWatcher.test.ts` (4 -> 6): watcher discovers an ordinary nested repository; full `createRepoSearch` + `createWorktreeDiscovery` + `createRepoManager` scan at depth 1 lists a linked worktree and a submodule inside a repository once each and groups the worktree under its main repository while skipping `node_modules`.
  - `tests/backend/config.test.ts`: updated `maxDepthOfRepoSearch` default expectation from `0` to `1` and added 2 cases verifying explicit `0` and `3` values are preserved.
  - `tests/backend/telemetry/viewFeatures.test.ts` (48 -> 48): created a real temporary `.git` file for the unit fixture; replaced the nested independent-repo test to assert neither `view.submoduleRepo` nor `view.submoduleRepoActive` is sent (verified failing before the fix: 1 failed / 47 passed; passing after: 48 passed).
  - `tests/webview/messageHandler.test.ts` (66 passed, 2 skipped): created a temporary `.git` file in the submodule wiring test.
- **Gates:**
  - `biome check --config-path biome.strict.jsonc --error-on-warnings` on all 12 touched `.ts`/`.json` files: 0 errors, 0 warnings (pre-existing schema-version info note 2.6.10 vs 2.6.12).
  - `tsc -p ./src --noEmit`, `tsc -p ./src/webview --noEmit`, `tsc -p ./tests --noEmit`: 0 errors each.
  - `node scripts/check-l10n.js`: 100% complete (1201 `bundle.l10n.*` keys, 163 `package.nls.*` keys across all 4 locales).
  - `vitest run --project backend` (8 files: `repoSearch`, `repositoryProbe`, `workspaceSearch`, `workspaceWatcher`, `worktreeDiscovery`, `config`, `manifest`, `viewFeatures`): 258 passed, 2 skipped (260).
  - `vitest run --project webview` (`messageHandler.test.ts`): 66 passed, 2 skipped (68).
  - `node docs/kb/housekeeping.mjs --check`: passed after updating this report.
  - Sonar: integrator.
- **Acceptance:**
  - Workspace folder holding repositories lists them without any setting: met (`package.json` & `src/config.ts` default `1`; `config.test.ts`, `repoSearch.test.ts`).
  - With depth 1 a repository directly inside another one is listed; with depth 0 it isn't: met (`repoSearch.test.ts`, `workspaceWatcher.test.ts`).
  - User who set `maxDepthOfRepoSearch` keeps their value: met (`config.test.ts` explicit `0` and `3` cases).
  - Linked worktree and submodule inside a repository are each listed once: met (`repoSearch.test.ts`, `workspaceWatcher.test.ts` full scan with `worktreeDiscovery`).
  - Nothing below `node_modules` is searched: met (`repoSearch.test.ts`, `workspaceWatcher.test.ts`).
  - Test counts probes for 50 plain subfolders and gets 1: met (`repoSearch.test.ts`, `probed` equals `[root]`).
  - `view.submoduleRepo` is not sent for an ordinary nested repository: met (`viewFeatures.test.ts`, verified red-before-fix and green-after-fix).
- **Deviations from the slice:**
  - `package.nls*.json` and `README.md` telemetry text were left unchanged because their existing wording already describes the behavior accurately (no hardcoded `0` default, and telemetry already described discovered Git submodules).
  - `searchSubmodules()` now also skips probing uninitialized submodule folders that lack a `.git` entry (via `probeOnce(..., true, ctx)`) and tracks scanned parent repositories by real path (`scannedSubmoduleParents`) so nested submodules are found at any depth without risk of cycles.
  - In `tests/backend/telemetry/viewFeatures.test.ts`, the unit tests that used fake non-existent paths (`PARENT_REPO`/`SUBMODULE_REPO`) were updated to create a temporary `.git` file so `hasGitFile()` sees a realistic submodule layout.
- **Open questions / follow-ups:** none.
