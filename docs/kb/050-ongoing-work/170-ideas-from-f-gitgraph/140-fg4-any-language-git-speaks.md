---
summary: >-
  FG4, small, a bug today: we look for English words in Git's output, but a
  translated Git answers in the user's language. Lost commits are then never found,
  with no error, and deleting a remote branch that is already gone fails.
  Reproduced on Debian with German and other languages. Holds three small fixes;
  one also repairs a branch and a tag of the same name.
---

# FG4 — Don't depend on the language Git speaks

Status: integrated `fe37dfa6` (`2026-12-25`, pull request #132)

Needs: —

Branch: `fix/fg4-any-git-language`

Pull request title: `fix(git): work with a Git that speaks the user's language`

## Touch

- `src/backend/queries/unreachableCommits.ts`: `spawnFsck`
- `src/backend/queries/lostCommits.ts`: `runBoundedGitProcess()` and its `fsck` call
- `src/backend/actions/branchRemote.ts`: `deleteRemoteBranch()`
- `src/backend/queries/loadRepoInfo.ts`: `isInsideWorkTree()` (`:126`), and its
  caller in `src/extension/messageHandler.ts` (`:1401`)
- their tests, `CHANGELOG.md`

## Why

Linux packages bring Git's translations along. Git for Windows doesn't, so this
never shows here. Reproduced `2026-12-24` with Git 2.47.3 on Debian:

| What we do | English | German | What the user sees |
| --- | --- | --- | --- |
| Look for lost commits (`git fsck`) | `unreachable commit <hash>` | `commit <hash> nicht erreichbar` | **No lost commits, and no error**: in the Reflog tab, and in the graph with unreachable commits turned on |
| Delete a remote branch that is already gone | `remote ref does not exist` | `Remote-Referenz existiert nicht` | An error, and the branch stays in the graph |
| Ask whether a folder is a repository, with the Git CLI | `not a git repository` | `Kein Git-Repository` | An access error instead of "not a repository" |

`git fsck` was also translated in French, Polish, Spanish and Chinese. In Japanese,
that line was still English.

**A second bug, in every language:** when a tag has the same name as the branch,
`git push <remote> --delete <name>` fails, because the name fits both.

Not affected: deleting a remote tag, which already uses the full name; the check
for repositories of another owner, which already asks for English.

## Steps

1. **`git fsck`:** run it with `LC_ALL=C` in its environment, in both places. It
   runs no hooks and shows nothing to the user, so nothing else changes. File names
   and commit messages stay UTF-8 (checked).
2. **Delete a remote branch by its full name:** `refs/heads/<branch>`, as
   `deleteRemoteTag()` does with `refs/tags/`. Git then reports success for a
   branch that is already gone, and removes the remote-tracking branch itself. Keep
   the present fallback for servers that refuse it.
3. **`isInsideWorkTree()`:** run its `rev-parse` with `LC_ALL=C`, through
   `runGitWithEnv()`, and compare with `isGitNotRepositoryError()`, which knows all
   the wordings. `runGitWithEnv()` needs the path of Git, so pass `config.gitPath()`
   in from the message handler, as `commitSignatures` does.

## Traps

- Don't set `LC_ALL=C` for all of Git. The user should read errors in their own
  language, and hooks would inherit it. If a command that runs hooks ever needs
  English, `LANGUAGE=C` changes only the messages (checked on Debian).
- Don't ask the remote with `git ls-remote <remote>` whether the branch is gone. It
  uses the address for fetching, and `git push` may use another one.
- `LANGUAGE` wins over `LANG`, but not over `LC_ALL=C`.
- An existing test expects `push origin --delete deleted`. Change it to the full
  name.

## Acceptance

- Tests check the environment of both `fsck` calls and the full branch name.
- A test with a real repository: a remote branch that is already gone is deleted
  without an error, and its remote-tracking branch is gone too. Another has a tag
  of the same name, which stays.
- Checked once by hand on Linux with `LANG=en_US.UTF-8 LANGUAGE=de`: lost commits
  appear in the Reflog tab.
- A search for English words in Git's output finds no other place. The one of
  `2026-12-24` found only these.

## Report

- **Agent / date:** Gemini 4 Neon (agy), 2026-12-25 12:48
- **Branch and commits:** `fix/fg4-any-git-language` (base `4973d353`)
  - `b8a4a420 G docs(kb): claim FG4 for Gemini 4 Neon (agy)`
  - `f876d45f G fix(git): run git fsck in the C locale for unreachable and lost commits (FG4)`
  - `18d2d2c8 G fix(git): delete remote branches by full refs/heads/ ref name (FG4)`
  - `39f97c78 G fix(git): run loadRepoInfo rev-parse in the C locale and match all non-repo errors (FG4)`
  - `0918629c G docs(changelog): document localized Git and branch/tag deletion fixes (FG4)`
  - `2cb6b188 G docs(kb): record FG4 report and mark done awaiting integration (FG4)`
  - plus the signed PR/branch update commit
- **Pull request:** #132, ready for review
- **Changelog and docs:** added a `Fixed` entry under `[Unreleased]` in `CHANGELOG.md` covering localized `git fsck`, full-ref remote branch deletion (including same-name tag disambiguation), and C-locale non-repository detection in `loadRepoInfo`; updated Status and Report in this slice file. `README.md` and other knowledge base pages needed no changes.
- **Files changed:** 12 files (+413/−21 before this report commit):
  - `src/backend/queries/unreachableCommits.ts` (+8/−0)
  - `src/backend/queries/lostCommits.ts` (+8/−0)
  - `src/backend/actions/branchRemote.ts` (+11/−1)
  - `src/backend/queries/loadRepoInfo.ts` (+34/−9)
  - `src/backend/engine/index.ts` (+3/−1)
  - `tests/backend/queries/unreachableCommits.test.ts` (+31/−0)
  - `tests/backend/queries/lostCommits.test.ts` (+95/−1)
  - `tests/backend/actions/branchRemote.test.ts` (+103/−2)
  - `tests/backend/queries/loadRepoInfo/get.test.ts` (+96/−3)
  - `tests/backend/engine/reader.test.ts` (+11/−3)
  - `CHANGELOG.md` (+12/−0)
  - `docs/kb/050-ongoing-work/170-ideas-from-f-gitgraph/140-fg4-any-language-git-speaks.md` (Status and Report)
- **Tests added or changed:** 128 → 136 across the 5 modified backend test files (+8 new, 1 updated, 1 strengthened; every bug-fix test verified to fail when its fix was temporarily undone):
  - `tests/backend/queries/unreachableCommits.test.ts` (12 → 13): verifies `spawnFsck` sets `LC_ALL=C` while preserving the rest of `process.env`.
  - `tests/backend/queries/lostCommits.test.ts` (11 → 13): verifies `runBoundedGitProcess` layers `env` overrides over `process.env` only when given, and `loadLostCommits` runs `fsck` with `LC_ALL=C` while keeping the `details` `git log` call on the inherited environment.
  - `tests/backend/actions/branchRemote.test.ts` (10 → 13): updated the fallback test to `refs/heads/deleted`, added a full-ref unit test, and added 2 real-Git tests (deleting an already-gone remote branch removes its remote-tracking ref directly without error; deleting a remote branch with a same-named tag deletes only the branch and leaves the tag intact).
  - `tests/backend/queries/loadRepoInfo/get.test.ts` (10 → 12): verifies `loadRepoInfo` runs `rev-parse --is-inside-work-tree` via `runGitWithEnv` with `LC_ALL=C` when `gitPath` is provided, returns `isRepo: false` for plain directories and broken/invalid `.git` gitfiles, and preserves other access errors (such as dubious ownership).
  - `tests/backend/engine/reader.test.ts` (85 → 85): strengthened `uses the CLI when no addon is available and forwards gitPath` to assert `deps.gitPath` is forwarded to `loadRepoInfo`.
- **Gates:** all run via `slice-check`:
  - `node node_modules/typescript/bin/tsc -p ./src --noEmit`: pass
  - `node node_modules/typescript/bin/tsc -p ./src/webview --noEmit`: pass
  - `node node_modules/typescript/bin/tsc -p ./tests --noEmit`: pass
  - `node node_modules/@biomejs/biome/bin/biome check --config-path biome.strict.jsonc --error-on-warnings` on all 10 touched `.ts` files: pass (10 files, 0 errors, 0 warnings)
  - `node node_modules/vitest/vitest.mjs run --project backend tests/backend/queries/unreachableCommits.test.ts tests/backend/queries/lostCommits.test.ts tests/backend/actions/branchRemote.test.ts tests/backend/actions/branchRemoteWorktrees.test.ts tests/backend/actions/tagRemote.test.ts tests/backend/queries/loadRepoInfo/get.test.ts tests/backend/engine/reader.test.ts --maxWorkers=2 --testTimeout 60000`: pass (7 files, 145 passed)
  - `node node_modules/vitest/vitest.mjs run --project webview tests/webview/messageHandler.test.ts tests/webview/messageHandlerTrustGate.test.ts --maxWorkers=2 --testTimeout 60000`: pass (2 files, 73 passed, 2 skipped)
  - `node docs/kb/housekeeping.mjs --check`: pass
  - `node scripts/check-l10n.js`: not run (no l10n or user-visible text changed)
  - Sonar: integrator
- **Acceptance:**
  - Tests check the environment of both `fsck` calls and the full branch name: **met** (`unreachableCommits.test.ts`, `lostCommits.test.ts`, `branchRemote.test.ts`).
  - Real-repository tests for an already-gone remote branch (no error, remote-tracking branch removed) and a same-named tag (tag stays): **met** (`branchRemote.test.ts`, `deleteRemoteBranch (real Git)`).
  - Checked once by hand on Linux with `LANG=en_US.UTF-8 LANGUAGE=de`: lost commits appear in the Reflog tab: **not run here** (Windows host; Git for Windows does not ship localized message catalogs; automated tests verify `LC_ALL=C` on both `fsck` calls, leaving the manual Linux check for the integrator/maintainer).
  - Search for English words in Git's output finds no other place: **met** (audited `src/backend/`, `src/extension/`, and `src/webview/` for Git stdout/stderr/error matching; found no other localized Git message checks beyond these three and `repositoryProbe.ts`, which already runs with `LC_ALL=C`).
- **Deviations from the slice:**
  - Step 3 / Touch list mismatch: the slice named `src/extension/messageHandler.ts` (`:1401`) as the caller of `loadRepoInfo()` and asked to pass `config.gitPath()` there. In the code, `messageHandler.ts:1401` calls `reader.loadRepoInfo(...)` on a `RepoReader` created by `readerFor()`, which already passes `gitPath: config.gitPath()` to `createRepoReader()` (`messageHandler.ts:819`). The actual caller of `loadRepoInfo()` is `readRepoInfo()` in `src/backend/engine/index.ts` (`:399`). Instead of touching `messageHandler.ts`, `deps.gitPath` is forwarded through `readRepoInfo()` in `src/backend/engine/index.ts` (+3/−1, matching `readRemoteUrl` and `readCommits`), tested in `tests/backend/engine/reader.test.ts`.
  - `isInsideWorkTree()` falls back to `runGitRaw` only when `gitPath` is absent or empty, keeping mocked `SimpleGit` unit tests working while every production `createRepoReader` call runs `runGitWithEnv` with `LC_ALL=C`.
  - Added `SPDX-License-Identifier: AGPL-3.0-or-later` headers to touched files that lacked one (`unreachableCommits.ts`, `loadRepoInfo.ts`, and all five touched test files) per standing SPDX rules.
- **Open questions / follow-ups:**
  - Run the manual Linux check (`LANG=en_US.UTF-8 LANGUAGE=de`) to confirm lost commits appear in the Reflog tab with a translated Linux Git package.
