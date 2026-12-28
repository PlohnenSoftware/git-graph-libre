---
summary: >-
  AT07, medium (idea 8): would a merge, cherry-pick or rebase conflict, without
  touching the work tree, index or object folder.
---

# AT07 — Conflict check before merging

Status: done — awaiting integration

Needs: AT00, AT01, AT02

Branch: `agent/AT07`

Pull request title: `feat(agents): check for conflicts before merging with ggl`

Read first: "What was checked" in the memorandum;
`src/backend/queries/rebasePrediction.ts`

## Touch

- new: `src/agent/mergeTree.ts`, `src/agent/commands/conflicts.ts`
- `src/agent/commands/index.ts`; new: `tests/backend/agent/conflicts.test.ts`
- `README.md`, `CHANGELOG.md`

## Do

`git merge-tree --write-tree` with `GIT_OBJECT_DIRECTORY` on a temporary folder
and `GIT_ALTERNATE_OBJECT_DIRECTORIES` on the real one; delete the folder after.
Git 2.38 merge, 2.40 cherry-pick, 2.45 rebase (20 steps at most, stops at the
first conflict). Decline when a `merge.*.driver` is configured. Reuse
`parseMergeTreeOutput` and `parseGitVersion`.

## Acceptance

The object folder, index and work tree are unchanged; conflicts without hunks
(rename and delete) are reported; an old Git answers "unavailable"; `limits`
says commits only and that a real rebase can differ.

## Report

- **Agent / date:** Claude Sonnet 5.6, 2026-12-28
- **Branch and commits:** `agent/AT07` — `71478f16 G` claim, `74da255a G`
  command and tests, then the docs commit that holds this report. The claim
  commit's time of day in the slice file was wrong (12:00; it was about 04:20).
- **Pull request:** none; the target is `agents`.
- **Changelog and docs:** `CHANGELOG.md` `[Unreleased]`, README "Command line
  for coding agents".
- **Files changed:** new `src/agent/mergeTree.ts`,
  `src/agent/commands/conflicts.ts`, `tests/backend/agent/conflicts.test.ts`;
  `src/agent/commands/index.ts`. Outside the Touch list, test files only: the
  command lists in `cli.test.ts` and `mcp.test.ts`.
- **Tests added or changed:** 21 in `conflicts.test.ts`; the command lists and
  the tool count in the two others.
- **Gates (Windows, Git 2.56.1):**
  `node node_modules/vitest/vitest.mjs run --project backend tests/backend/agent`,
  201 passed and 1 skipped; strict Biome on the six touched source
  and test files, clean; `tsc --noEmit` for `src`, `src/webview` and
  `tests`, clean; `node esbuild.js`, built, and `out/ggl.js --help` lists
  the command; `kb:check` (the script's direct `node` call), clean.
  Sonar: integrator.
- **Acceptance:** object folder (every file's digest, index included) and work
  tree unchanged: met. Rename/delete and modify/delete reported: met. Old Git
  "unavailable": met with an injected version, not tried with an old Git.
  `limits` says commits only and that the real operation can differ: met.
- **Choices made:**
  - Input is `revision` (positional), `operation` (default `merge`) and
    `head` (default `HEAD`).
  - A conflict is an answer (exit 0). Unrelated histories fail, as a merge
    would. Cherry-picking a merge commit is bad input. A root commit is checked
    with Git 2.45.
  - Any configured `merge.*.driver` declines, used by an attribute or not.
  - `merge.renormalize` is forced off, since it would run clean and smudge
    filters; `limits` says so.
  - A rebase replays what a plain `git rebase <revision>` picks: no merge
    commits, no patches already there. More than 20 without a conflict answers
    `capped`.
  - Conflict types come from the type field of `merge-tree -z` messages, never
    from their text.
- **Deviations from the slice:** none.
- **Open questions / follow-ups:**
  - Not run on Linux or macOS, nor with Git 2.38 to 2.45.
  - Git may refresh the timestamp of an existing object file that a merge
    would write again; contents don't change.
  - Attributes come from the work tree that is checked out, as Git reads them,
    not from the sides being merged.

### Review fixes (2026-12-28)

An independent review of the slice found these; each of the first, second and
fourth had a test that failed before the fix.

- **False "clean".** Attributes came from the checked-out files, so a
  `merge=union` on another branch, or not committed, hid a conflict. Every
  trial merge now passes `--attr-source` with the side merged into: `head`, and
  in a rebase the tree of the step before, which is what a real rebase has
  checked out (compared with real rebases on Git 2.56.1). Git has the option
  since 2.41 and `merge-tree` crashed with it until 2.43 (both from the release
  notes), so below 2.43 it is not passed and `limits` says where attributes
  come from. This replaces the follow-up on attributes above.
- **A conflict with no file.** `CONFLICT(directory rename unclear split)` has
  no space; the type is now read with or without it.
- **Flaky test.** Background maintenance could remove a lock file while the
  test listed the repository; the fixture turns it off.
- **Shallow clone.** Now named in `limits` and in the "No common commit" error.
- **Up-to-date rebase** answered `capped`; it is now `clean` with 0 of 0 steps.
- **`rebase.rebaseMerges`** is now named where merge commits are left out.
- **README:** `conflicts` is listed among the MCP tools, and the object folder
  sentence now says that Git may refresh the time of an existing object file.

Left open: not run with Git 2.38 to 2.45 (old versions are injected), nor on
macOS. A rebase with `rebase.rebaseMerges` set still replays without merges.

Checks: Linux, Git 2.98.0, `tests/backend/agent` 212 passed, then
`conflicts.test.ts` five times, 31 passed each. Windows, Git 2.56.1,
`conflicts`, `cli` and `mcp` tests, 62 passed; `tsc --noEmit` for `src` and
`tests`, strict Biome on the touched files and `kb:check`, clean.
