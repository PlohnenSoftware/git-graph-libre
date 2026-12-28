---
summary: >-
  AT11, small (idea 12): for a running merge, rebase or cherry-pick, the files,
  base and both sides by name, the commits behind each and the valid next steps.
---

# AT11 — Conflict packet

Status: done — awaiting integration

Needs: AT01, AT02

Branch: `agent/AT11`

Pull request title: `feat(agents): describe a running conflict with ggl`

## Touch

- new: `src/agent/commands/conflictPacket.ts`
- `src/agent/commands/index.ts`; new: `tests/backend/agent/conflictPacket.test.ts`
- `README.md`, `CHANGELOG.md`

## Do

Sides from `ls-files -u -z`, operation from `operationState.ts` (it lists no
conflicts for a plain merge, so don't rely on it for that). Name the sides by
branch and commit, never "ours" or "theirs", which a rebase swaps. Contents on
request, size-limited. Steps are text; nothing runs.

## Acceptance

Merge, rebase, cherry-pick, revert, delete/modify and binary conflicts.

## Report

- **Agent / date:** Claude Sonnet 5.6, 2026-12-28.
- **Branch and commits:** `agent/AT11` — `07382b6d G` claim; `c4143399 G
  feat(agents): describe a running conflict with ggl`; then this report with the
  README and changelog.
- **Pull request:** none; an `agents` target is integrated directly.
- **Changelog and docs:** `[Unreleased]` entry; README, "Command line for coding
  agents".
- **Files changed:** `src/agent/commands/conflictPacket.ts` (new),
  `src/agent/commands/index.ts`, `tests/backend/agent/conflictPacket.test.ts`
  (new), `cli.test.ts` and `mcp.test.ts` (the expected tool list gained the
  command), `README.md`, `CHANGELOG.md`, this file.
- **Choices made here** (open to change):
  - The sides are `current` (index stage 2) and `incoming` (stage 3), each with
    a description by branch or commit.
  - "Commits behind" a side are all its commits since the base, not only those
    that touch a conflicted file. With no known base (`git am`, a stash
    conflict) none are listed.
  - The base is the merge base for a merge, the parent of the applied commit for
    a rebase or cherry-pick, and the reverted commit for a revert. For an applied
    merge commit the first parent is taken and called likely.
  - Contents are lists of lines, because the envelope cuts a string at 1,000
    characters: at most 8 KiB a version and 40 KiB an answer, paged with `path`
    and `from-line`.
  - Binary means a NUL byte in the first 8,000 characters of a version, as Git
    judges content. `.gitattributes` is not consulted.
  - Limits: 50 files, 20 commits a side, versions up to 1 MiB.
- **Gates:** `vitest run --project backend tests/backend/agent --testTimeout
  60000`: 9 files, 107 passed, 1 skipped. Strict Biome on the five touched
  `.ts` files: clean. `tsc --noEmit` for `src`, `src/webview` and `tests`:
  clean. `node esbuild.js`: built. `kb:check`: passed.
  `l10n:check` not run (no extension string changed). Sonar: integrator.
- **Acceptance:** merge, rebase (merge and apply backends), cherry-pick, revert,
  delete/modify and binary conflicts: each met by a test on a real repository.
- **Not tested:** submodule, symlink and rename conflicts, a
  `--rebase-merges` merge stop, an octopus merge, a partial clone, versions
  over 1 MiB, the built bundle's own `conflict-packet` call, Linux.
- **Deviations from the slice:** none. `git am` and conflicts without an
  operation are described too.
- **Follow-ups:** file contents are decoded as UTF-8, so other encodings show
  replacement characters; the object ID gives the exact bytes.
