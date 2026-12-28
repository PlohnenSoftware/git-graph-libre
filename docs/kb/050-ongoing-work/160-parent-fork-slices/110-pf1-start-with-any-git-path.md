---
summary: >-
  PF1, first in line, small: start the extension with every `git.path` that VS
  Code accepts, and when the repository used last is gone. Today a path with
  brackets or accents, an empty value, some lists, or a deleted last repository
  makes `activate()` throw, so no command exists. Holds the measured cases, the
  fix and the tests.
---

# PF1 — Start with any `git.path`, and without the last repository

Status: integrated `fe37dfa6` (`2026-12-25`, pull request #133)

Needs: —

Upstream issue: [#89](https://github.com/asispts/neo-git-graph/issues/89)

Branch: `fix/pf1-start-with-any-git-path`

Pull request title: `fix(startup): start with any git.path, and when the last repository is gone`

Read first: the register one level up; "Parent fork issues", #89 (Future work);
"Active handoff: Git trust, repository recovery, and diagnostics" (Ongoing
work).

## Touch

- `src/config.ts`: `gitPath()`, plus a small function that picks the path
- `src/backend/gitClient.ts`: `createSimpleGit()` and `gitClientFactory()`
- `src/extension.ts`: the call at `:105`, and the `git.path` handler at `:297`
- `tests/backend/config.test.ts`, `tests/backend/gitClient.test.ts`,
  `tests/backend/extension/gitPathRescan.test.ts`
- `CHANGELOG.md`

## Why

`gitClientFactory()` is called in `activate()` with the repository used last and
the value of `git.path`. simple-git checks both and throws, and nothing catches
it. Then no command is registered, so neither the graph nor the startup screen
can open. Measured `2026-12-24` by running the real `activate()` against a
stand-in for the `vscode` module, on Windows:

| Case | Commands registered (24 expected) |
| --- | --- |
| `git.path` not set, last repository there | 24 |
| `C:/Program Files (x86)/Git/cmd/git.exe` | **0**, throws |
| an empty string | **0**, throws |
| an empty list | **0**, throws |
| a list of two paths | 24, but no repository is found: the second path becomes Git's first argument |
| a list of three paths | **0**, throws |
| the last repository's folder is gone | **0**, throws "Cannot use simple-git on a directory that does not exist" |

The last row has nothing to do with `git.path`. The workspace remembers the
repository used last (`lastActiveRepo`, `src/extensionState.ts:46`). If that
folder was deleted, moved or renamed, or was a worktree that is gone, or sits on
a drive that isn't connected, the extension never starts in that workspace
again. Only **Remove Repository** resets the value, and it is one of the missing
commands. The code came from upstream (`e439171a`, v0.3.0).

## Steps

1. **Pick the path as VS Code does.** Write a pure function that takes the raw
   setting and a check for "does this file exist", and returns one string:
   - `null`, an empty string, or an empty list: `git`;
   - a string: that string, **even if the file isn't there**, so that the
     startup screen can name the wrong path;
   - a list: the first entry that exists. A bare name such as `git` counts as
     existing. If none does: `git`.

   `config.gitPath()` returns its result. All of our Git calls ask that one
   function, about 60 places, so nothing else has to change.
2. **Let simple-git take any path.** Add `allowUnsafeCustomBinary: true` to the
   `unsafe` options in `createSimpleGit()`, beside the option that is there. It
   is the only place that calls `simpleGit()`. This is safe: `git.path` is a
   machine setting, so a repository can't set it, and VS Code runs the same
   program itself. Tried with simple-git 4.3.0: brackets and accents work, and it
   prints no warning.
3. **Don't let the first client throw.** Give simple-git no folder when the
   remembered one isn't there. The graph selects a repository through
   `setRepo()` later anyway. `setRepo()` and `setGitPath()` can throw for the same
   reason, so solve it once, inside `gitClientFactory()`.
4. **Say what happened** with one line in the log when the remembered folder is
   missing.

## Not in this slice

- Upstream's patch for #89. It ignores `git.path`, which breaks everyone who
  needs the setting.
- Any change to the startup screen's design.

## Acceptance

- Each case in the table registers all 24 commands.
- With a path that doesn't exist, the startup screen opens and names it.
- With the remembered repository gone, the graph opens on another repository, or
  the startup screen appears if there is none.
- A list whose second entry is the working one finds repositories.
- Changing `git.path` while VS Code runs still switches at once, also to and from
  a bad value.
- A path with a space keeps working.

## Checks

The commands are in the register. Run both new cases in
`gitPathRescan.test.ts` against the old code first, to see them fail.

## Report

- **Agent / date:** Claude Sonnet 5.5 (agy), 2026-12-25 01:57 (config fix and initial `gitClient` draft); Gemini 4 Neon (agy), 2026-12-25 12:51 (client verification/commit, `extension.ts` wiring, activation tests, changelog, refactor, report)
- **Branch and commits:** `fix/pf1-start-with-any-git-path`:
  - `f0959677 G docs(kb): claim PF1 for Claude Sonnet 5.5 (agy)`
  - `e2f5a1c1 G fix(config): pick the Git program from git.path like VS Code does (PF1)`
  - `2ca72637 G fix(git): accept any custom binary path and missing start folder (PF1)`
  - `160291e6 G fix(startup): log missing start folder and rescan reliably on git.path changes (PF1)`
  - `22f24254 G test(startup): tighten FakePanel mock types for tsc (PF1)`
  - `5bdc19b9 G docs(changelog): note startup fix for git.path and missing last repo (PF1)`
  - `4e50cd58 G refactor(config): hoist pickGitPath helpers to module scope (PF1)`
  - `b54e78e9 G docs(kb): record PF1 report and mark done (PF1)`
  - plus the commit recording PR #133 and the renamed branch on this slice page
- **Pull request:** #133, ready for review
- **Changelog and docs:** Added an `[Unreleased]` `### Fixed` entry in `CHANGELOG.md` ("Starting with any valid `git.path` or after the last repository disappears."); updated `Status:` and `## Report` in this slice file. No `README.md` or l10n changes were needed because no settings or user-visible texts were added or changed.
- **Files changed:**
  - `src/config.ts` (+35 / −1)
  - `src/backend/gitClient.ts` (+53 / −8)
  - `src/extension.ts` (+21 / −7)
  - `tests/backend/config.test.ts` (+62 / −0)
  - `tests/backend/gitClient.test.ts` (+84 / −0)
  - `tests/backend/extension/gitPathRescan.test.ts` (+444 / −16)
  - `CHANGELOG.md` (+14 / −0)
  - `docs/kb/050-ongoing-work/160-parent-fork-slices/110-pf1-start-with-any-git-path.md` (status and report)
- **Tests added or changed:**
  - `tests/backend/config.test.ts`: 96 → 108 (+12: `pickGitPath` edge cases and `config.gitPath()` on-disk list check)
  - `tests/backend/gitClient.test.ts`: 5 → 15 (+10: unusual binary paths with parens/brackets/accents, missing binary failing on command rather than creation, missing start folder logged once, missing folder on later `setRepo`/`setGitPath`, empty start folder, switching to/from unusual path, running Git from a path with a space; 8/15 failed with `allowUnsafeCustomBinary` and `startFolder` temporarily undone)
  - `tests/backend/extension/gitPathRescan.test.ts`: 8 → 20 (+12: real `activate()` against a `vscode` stand-in covering all 7 table cases registering 24 commands, startup screen naming a missing `git.path`, missing remembered repo opening graph on another repo or startup screen when none exists, two-entry list with working spaced path, and live switching to/from bad values; plus mocked assertions for `logger.log` and `searchWorkspaceForRepos(true)`; 11/20 failed with PF1 fixes temporarily undone)
  - `tests/backend/extension/statsContextKey.test.ts`: unchanged (2 passed, regression check on `activate()`)
- **Gates:**
  - `slice-check node node_modules/@biomejs/biome/bin/biome check --config-path biome.strict.jsonc --error-on-warnings src/config.ts src/backend/gitClient.ts src/extension.ts tests/backend/config.test.ts tests/backend/gitClient.test.ts tests/backend/extension/gitPathRescan.test.ts`: passed (6 files, 0 errors, 0 warnings)
  - `slice-check node node_modules/typescript/bin/tsc -p ./src --noEmit`: passed (0 errors)
  - `slice-check node node_modules/typescript/bin/tsc -p ./src/webview --noEmit`: passed (0 errors)
  - `slice-check node node_modules/typescript/bin/tsc -p ./tests --noEmit`: passed (0 errors)
  - `slice-check node node_modules/vitest/vitest.mjs run --project backend tests/backend/config.test.ts tests/backend/gitClient.test.ts tests/backend/extension/gitPathRescan.test.ts tests/backend/extension/statsContextKey.test.ts --maxWorkers=2 --testTimeout 60000`: passed (4 files, 145 tests)
  - `slice-check node docs/kb/housekeeping.mjs --check`: passed
  - `l10n:check` and webview tests: not run (no localized strings or webview files changed)
  - Sonar: integrator
- **Acceptance:**
  - Each case in the table registers all 24 commands: **met** (`tests/backend/extension/gitPathRescan.test.ts`, 7-case `it.each` running real `activate()` against the `vscode` stand-in, verifying 24 registered commands and the missing-folder `[git]` log line).
  - With a path that doesn't exist, the startup screen opens and names it: **met** (`tests/backend/config.test.ts` returns a missing string as written; `tests/backend/extension/gitPathRescan.test.ts` opens `git-graph-libre.view`, verifies `repositoryStartup`, and verifies `repositoryStatus` reports `components.git` `{ state: "failed", path: "C:/Program Files (x86)/Missing Git/cmd/git.exe" }`).
  - With the remembered repository gone, the graph opens on another repository, or the startup screen appears if there is none: **met** (two dedicated real-`activate()` tests in `tests/backend/extension/gitPathRescan.test.ts`).
  - A list whose second entry is the working one finds repositories: **met** (`tests/backend/config.test.ts` and real-`activate()` discovery test in `tests/backend/extension/gitPathRescan.test.ts`).
  - Changing `git.path` while VS Code runs still switches at once, also to and from a bad value: **met** (`tests/backend/gitClient.test.ts` and live-switch test in `tests/backend/extension/gitPathRescan.test.ts` switching graph → missing path with parens startup screen → `""` graph recovery → `[]` → 3-entry list).
  - A path with a space keeps working: **met** (`tests/backend/gitClient.test.ts` executes real `git --version` via a path containing a space, and `tests/backend/extension/gitPathRescan.test.ts` discovers a real repository via a list whose second entry has a space).
- **Deviations from the slice:**
  - In `src/extension.ts`'s `git.path` handler (`:297`), changed `else if (e.affectsConfiguration("git.path"))` to an independent `if`, passed `force = true` to `repoSearch.searchWorkspaceForRepos(true)`, logged the resolved binary path, and chained `currentPanel?.refreshComponentStatus()` after the rescan settles so an in-flight scan started with the old binary cannot swallow the update or leave stale diagnostics on the startup screen.
  - Hoisted `pickGitPath`'s two non-capturing predicate helpers (`isUsableGitPath`, `isBareCommandName`) to module scope in `src/config.ts` to prevent SonarQube S7721 findings at integration.
- **Open questions / follow-ups:** none
