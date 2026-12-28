---
summary: >-
  AT09, medium (ideas 13 and 14): is it in the target (also squashed or
  copied), which branches hold it, and what would a branch contribute.
---

# AT09 — Ancestry and contribution

Status: done — awaiting integration

Needs: AT07

Branch: `agent/AT09`

Pull request title: `feat(agents): answer ancestry and contribution questions with ggl`

## Touch

- new: `src/agent/commands/{ancestry,contribution}.ts`
- `src/agent/commands/index.ts`; new: `tests/backend/agent/ancestry.test.ts`
- `README.md`, `CHANGELOG.md`

## Do

`merge-base --is-ancestor`, `for-each-ref --contains`, `rev-list
--left-right --count`, `cherry`. Squashed: a trial merge through AT07 that
leaves the target's tree as it is, reported as "likely". Net change needs Git
2.38.

## Acceptance

Merged, rebased, cherry-picked, squashed, shallow ("unknown", not "no") and
unrelated histories each have a real-Git test.

## Report

- **Agent / date:** Claude Sonnet 5.6, 2026-12-28.
- **Branch and commits:** `agent/AT09` — `ebc0ed60 G` claim, `2cce382d G` trial
  merge, `d0dbc51e G` commands and tests, `22d65e6a G` docs, `08773143 G` fix,
  then this report.
- **Pull request:** none; an `agents` target is integrated directly.
- **Changelog and docs:** `[Unreleased]` entry; README, "Command line for coding
  agents" and the MCP tool list.
- **Files changed:** new `src/agent/targetCheck.ts` (what both commands ask),
  `src/agent/commands/ancestry.ts`, `commands/contribution.ts`,
  `tests/backend/agent/ancestry.test.ts` (both commands); changed
  `src/agent/mergeTree.ts`, `commands/index.ts`, `cli.test.ts` and `mcp.test.ts`
  (13 commands), `README.md`, `CHANGELOG.md`, this file.
- **What `ancestry <revision> [--target]` answers:** `yes` only when the target's
  history holds the commit. `likely` only when the trial merge of the revision
  leaves the target's tree as it is and the revision's files differ from the
  common commit's (or every commit has an equal patch). `no` when merging would
  change files. Otherwise `unknown`: shallow clone, unrelated histories, replace
  refs or grafts, conflict, equal patches that the files contradict, no change to
  look for, `union` merge, merge driver, old Git, a failed trial. For `no` and
  `unknown` with several commits it also judges the last commit alone, which
  needs both an equal patch and a merge that changes nothing. It lists local
  branches, remote-tracking branches and tags that hold the commit (50 each).
- **What `contribution <revision> [--target]` answers:** `yes` with files and
  line counts (200), `nothing`, `conflict` with the conflicted files, `unknown`
  or `unavailable` (`files: null`), and the commits the target lacks (50).
- **Choices made** (open to change):
  - The target defaults to `HEAD`. A revision that is the target's own branch is
    refused, and so is a name that is two different things, such as a tag and a
    branch: Git would answer for the tag.
  - Patches are compared up to 2000 commits a side, merge attributes read for up
    to 5000 changed files. Above that the answer says so.
  - A target behind its upstream is named in `limits`.
- **Acceptance:** merged, rebased, cherry-picked, squashed, shallow and
  unrelated each have a real-Git test. Also tested: squash then later changes,
  revert after merge, squash and cherry-pick, empty commits, equal patch in
  another place, merge commit with its own change, no commits of its own, target
  behind, partial clone, union merge, replace refs, old Git, the limits, and an
  unchanged repository folder. 30 generated histories are compared with
  `merge-base`, `rev-list --count`, `branch --contains`, `cherry` and a real
  merge in a clone, and reach all four answers.
- **Gates:** Linux, Git 2.98.0, `tests/backend/agent`: 289 passed. One earlier
  run there had two 5 s timeouts in `brief.test.ts` and `diff.test.ts`, which
  this slice does not touch; the rerun passed. Windows, Git 2.56.1,
  `ancestry`, `cli` and `mcp` tests: 62 passed. `tsc --noEmit` for `src` and
  `tests`, strict Biome on the touched files, `node esbuild.js` and `kb:check`:
  clean. `l10n:check` not run (no extension string changed). Sonar: integrator.
- **Deviations from the slice:** `targetCheck.ts` is a file the Touch list does
  not name, so that neither command imports the other. `withScratchObjects` of
  AT07 now also hands its caller a Git that reads the scratch objects, since the
  merged tree is gone afterwards. No `for-each-ref` count limit: the whole list
  is read and cut.
- **Not tested:** macOS, Git 2.38 to 2.42 (old versions are injected),
  submodules, SHA-256, several merge bases, a tree-less clone, very large
  repositories (each Git call has 10 s).
- **Open questions / follow-ups:**
  - `likely` does not look for a later revert of commits the target's history
    already holds; `limits` says so.
  - A squashed branch that merged the target afterwards answers `unknown`.

### Review fixes (2026-12-28)

The branch was rebased onto `agents` with AT16 and AT17, which changed the
commit hashes above. An independent review found no false `yes`, `likely` or
`nothing` in random histories, and these by targeted probes and reading. Each
behavior fix had a test that failed before it.

- **False `likely` and `nothing`.** The target had moved a file to a name with
  `merge=union`, and rename detection did not find the new name: in a partial
  clone it was skipped, past `diff.renameLimit` Git gives up, and a renamed
  folder takes new files along. Now, when the target lacks a file the revision
  touches, the attributes of every file the target added count too.
- **Last commit alone, `no`.** It now says that the change may have arrived and
  been changed or reverted since.
- **Revision `^name`.** `ancestry`, `contribution`, `conflicts` and `show`
  answered exit 1 with the internal Git command; now it is bad input (`fadd41a2`).
- **Line counts** use the target's attributes, by the same version rule as the
  trial merge.
- **Holds.** Tags are searched apart from branches; a kind that can't be
  searched is `null` and named.
- **Merge base** is in both answers. `yes` names `merge -s ours`, and
  `contribution` adds a note when the target's history holds the revision. The
  README describes the last-commit answer.
- **Guards.** The shallow, attribute source (trial merge and `check-attr`),
  last-commit union and equal-patch, moved-file, detached HEAD,
  `merge.renormalize`, old-Git attribute and "same patches" guards were each
  taken out once, and a test failed every time.
- **Generated histories:** seeds 10 to 17 instead of 30, still all four answers.
- **Checks:** Linux, Git 2.98.0, `tests/backend/agent`: 354 passed. Windows,
  Git 2.56.1, `ancestry`, `cli`, `mcp`, `conflicts`, `diff`, `search`, `why` and
  `overlap` tests: 154 passed. `tsc --noEmit` for `src` and `tests`, strict Biome
  on the touched files, `node esbuild.js` and `kb:check`: clean.
- **Follow-up, for every command:** there is no shared deadline for all Git
  calls of one command (`ancestry` can make dozens, 10 s each).
