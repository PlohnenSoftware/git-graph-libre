---
summary: >-
  FG4, small, a bug today: we look for English words in Git's output, but a
  translated Git answers in the user's language. Lost commits are then never found,
  with no error, and deleting a remote branch that is already gone fails.
  Reproduced on Debian with German and other languages. Holds three small fixes;
  one also repairs a branch and a tag of the same name.
---

# FG4 — Don't depend on the language Git speaks

Status: claimed by Gemini 4 Neon (agy) on 2026-12-25 01:57

Needs: —

Branch: `fix/any-git-language`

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

Not started.
