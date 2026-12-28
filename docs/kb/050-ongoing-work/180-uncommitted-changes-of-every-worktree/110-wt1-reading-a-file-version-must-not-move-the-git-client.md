---
summary: >-
  WT1, small, a bug today that can lose work: showing an old file version of
  another repository through the Git CLI moves our shared Git client into that
  repository's folder. The next stage, reset or clean in the graph then runs
  there. The cause was proven on two test repositories; one line fixes it. Holds
  when it happens, the fix and the test.
---

# WT1 — Reading a file version must not move the Git client

Status: integrated `76dec6fd` (`2026-12-25`, pull request #126)

Needs: —

Branch: `fix/diff-keeps-git-folder`

Pull request title: `fix(diff): keep Git in the graph's repository after showing a
file of another one`

## Touch

- `src/diffDocProvider.ts`: `readFromCli()` (`:72`)
- `tests/backend/diffDocProvider.test.ts` (`:93` and a new test)
- `CHANGELOG.md`

## Why

All of the graph's Git commands use one shared simple-git client, which starts in
the graph's repository (`gitClientFactory()`, `src/backend/gitClient.ts:79`). To
show an old file version, `readFromCli()` does this with that same client:

```ts
this.gitClient().cwd(request.repo).show([object])
```

`cwd("<folder>")` doesn't apply to this one command only. **It stays.** From then
on, every command of the client runs in the other folder, until another repository
is chosen in the graph.

Proven `2026-12-25` with simple-git 4.3.0 on two test repositories: after
`git.cwd(B).show(...)`, the client that was made for A answered from B.

What follows has been read in the code, not tried in VS Code: `stageFiles`,
`resetUncommittedChanges` and `cleanUntrackedFiles` run on that client. They
receive the repository's path too, but only write it into the log. So **Clean
would delete files in the wrong repository, and the log would name the right
one**.

## When it happens

Two things must come together:

1. **A file version of another repository than the graph's is opened.** For
   example, from a Blame tab of another repository, or when VS Code restores an
   old diff tab at the start.
2. **The Git CLI reads it, not the engine.** That is the case when
   `git-graph-libre.backend` is `git-cli`, when there is no engine for the
   platform, when the repository isn't verified yet, for a binary file, or when
   the engine fails.

It has been there since `2026-03-30` (`83fdcaba`). In the graph itself both paths
are the same, which is why nobody noticed. With WT3, they would differ all the
time.

## The fix

```ts
this.gitClient().cwd({ path: request.repo, root: false }).show([object])
```

With `root: false`, the folder counts only for the commands chained to this call.
That was proven in the same test: the client stayed in A. It is the only `.cwd(`
on a Git client in `src/`.

## Tests

- The present test expects `cwd` to be called with the bare path (`:93`). Change
  it to the object.
- **A new one with real Git**, because a fake client can't show the bug: make
  repositories A and B, one real client for A, and read a file of B through the
  provider. Then ask the client for `rev-parse --show-toplevel`. It must say A.
  Check that this test fails without the fix.

## Acceptance

- Both tests pass, and the new one fails on the old code.
- In a real VS Code with `backend` set to `git-cli`: the graph shows A, a Blame
  tab opens a revision of a file in B, and staging a file in the graph still
  stages in A.
- `CHANGELOG.md` says plainly what could happen.

## Report

- **Agent / date:** Claude Sonnet 5.5 (agy), 2026-12-25 02:15
- **Branch and commits:** `fix/diff-keeps-git-folder`
  - `16430737 G fix(diff): keep Git in the graph's repository after showing a file of another one (WT1)`
  - `cbbe087b G docs(changelog): note the file-version fix that kept Git in the wrong folder (WT1)`
  - the report commit that holds this text
- **Pull request:** none yet; the manager opens it. No `PR` line in the commits.
- **Changelog and docs:** entry under `[Unreleased]` / Fixed in `CHANGELOG.md`. No other doc describes the changed call.
- **Files changed:** `src/diffDocProvider.ts` (+16/−6), `tests/backend/diffDocProvider.test.ts` (+35/−1), `CHANGELOG.md` (+11), this slice file.
- **Tests added or changed:** new `reads a file of another repository without moving the shared git client` (two real repositories, a real `gitClientFactory` client); the mock test now expects `cwd({ path, root: false })`. File: 19 → 20 tests, all pass.
- **Gates:** `vitest --project backend tests/backend/diffDocProvider.test.ts`: 20 passed; `tsc -p ./src` and `-p ./tests`: clean; strict Biome on both touched files: clean (it prints a note that `biome.strict.jsonc` names schema 2.6.10 and the CLI is 2.6.12, not an error); `kb:check`/housekeeping run after this report; Sonar: integrator.
- **Acceptance:** both tests pass: met. The new test fails on the old code: met (with `cwd(request.repo)` put back for one run, it failed: the client answered B's folder; the fix was restored). The check in a real VS Code with `backend` set to `git-cli`: not run, no VS Code here. Changelog says plainly what could happen: met.
- **Deviations from the slice:** SPDX line `AGPL-3.0-or-later AND MIT` added to the two files (MIT-lineage files, rule of the KB). Biome reformatted the `runGitCommand(...)` call and the test imports. Line numbers matched the code.
- **Open questions / follow-ups:** none.