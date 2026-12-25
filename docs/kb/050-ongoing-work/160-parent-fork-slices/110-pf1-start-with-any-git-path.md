---
summary: >-
  PF1, first in line, small: start the extension with every `git.path` that VS
  Code accepts, and when the repository used last is gone. Today a path with
  brackets or accents, an empty value, some lists, or a deleted last repository
  makes `activate()` throw, so no command exists. Holds the measured cases, the
  fix and the tests.
---

# PF1 — Start with any `git.path`, and without the last repository

Status: claimed by Claude Sonnet 5.5 (agy) on 2026-12-25 01:57

Needs: —

Upstream issue: [#89](https://github.com/asispts/neo-git-graph/issues/89)

Branch: `fix/start-with-any-git-path`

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

Not started.
