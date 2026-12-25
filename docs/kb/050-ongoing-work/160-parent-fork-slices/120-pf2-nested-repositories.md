---
summary: >-
  PF2, medium: find repositories one folder level down by default, skip
  `node_modules`, and keep looking below a repository. Looks for a `.git` entry
  before starting Git, which took 200 folders from 2.4 s to 0.07 s. Holds the
  traps: watchers, worktrees, submodules, the startup screen and telemetry.
---

# PF2 — Find repositories one level down, and inside other repositories

Status: claimed by Gemini 4 Neon (agy) on 2026-12-25 01:57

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

Not started.
