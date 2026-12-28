---
summary: >-
  AT12, medium (idea 16): what changed in refs, commits and files since the
  caller's last call, with only new, changed or gone uncommitted hunks.
---

# AT12 — Changes since the last call

Status: done — awaiting integration

Needs: AT05

Branch: `agent/AT12`

Pull request title: `feat(agents): report what changed since the last ggl call`

## Touch

- new: `src/agent/snapshots.ts`, `src/agent/commands/changes.ts`
- `src/agent/commands/index.ts`; new: `tests/backend/agent/changes.test.ts`
- `README.md`, `CHANGELOG.md`

## Do

The answer carries a random token; the next call sends it. Snapshots hold IDs,
paths and hunk hashes, no file text, in the user's cache folder, owner only,
7 days and 50 per repository. A token is validated and never becomes part of a
path unchecked. An expired or unknown token gets a full answer that says so.

## Acceptance

New, changed and gone hunks, a rewritten branch, expiry, a wrong repository's
token, and two agents with their own tokens.

## Report

- **Agent / date:** Claude Sonnet 5.6, 2026-12-28.
- **Branch and commits:** `agent/AT12` — `402cccb7 G` claim,
  `f3ada658 G` the feature with its tests, README and changelog, then this
  report.
- **Pull request:** none; an `agents` target is integrated directly.
- **Changelog and docs:** `[Unreleased]` entry; README, "Command line for coding
  agents".
- **Files changed:** `src/agent/snapshots.ts` (+234) and
  `src/agent/commands/changes.ts` (+645), both new;
  `src/agent/commands/index.ts` (+2); `tests/backend/agent/changes.test.ts`
  (new, +321), `cli.test.ts` (+1) and `mcp.test.ts` (+2 −1, the expected tool
  list and count); `README.md`, `CHANGELOG.md`, this file.
- **Choices made here** (open to change):
  - `ggl changes [token]` (or `--since`). Every answer carries a new token and
    the old one keeps working until it expires. A token that is not 32 hex
    digits is bad input.
  - A full answer (no, expired or unknown token, or one of another worktree)
    lists the current refs, the last 10 commits of HEAD and all uncommitted
    work, and says why.
  - Refs are local and remote branches, tags and the stash. New commits are
    those no branch, tag, remote or HEAD reached at the last call.
  - Committed files are those that differ between the old and the new HEAD.
  - A hunk is the same when its changed lines are, and, while the file it is
    counted in is unchanged, its place too. Of the rest, two that touch are
    "changed". Hunks have no context lines. A gone hunk has no text.
  - Untracked, conflicted and binary files are compared by content only; a file
    over 1 MiB by size and time.
  - Snapshots are in the cache folder (`GGL_CACHE_DIR` overrides it, for
    tests), one folder per repository, 0700 and 0600. On Windows the profile's
    own access rules protect them.
  - Limits: 20,000 stored refs; 100 refs, 50 commits, 100 committed and 100
    uncommitted files and 24 KiB of hunk lines shown; hunks of 200 files read;
    5,000 uncommitted files compared. What is cut counts as seen.
  - The MCP tool keeps `readOnlyHint`: it writes only its own cache.
- **Gates:** `vitest run --project backend tests/backend/agent --testTimeout
  60000`: 15 files, 196 passed, 2 skipped. Strict Biome on the six touched
  `.ts` files: clean. `tsc --noEmit` for `src`, `src/webview` and `tests`:
  clean. `node esbuild.js`: built. `kb:check`: passed. `l10n:check` not run
  (no extension string changed). Sonar: integrator.
- **Real run:** the built bundle on this repository (Windows, a temporary trust
  list and cache) answered each of two calls in about 0.5 s.
- **Acceptance:** new, changed and gone hunks, a rewritten branch, expiry, a
  wrong repository's token and two agents with their own tokens: each met by a
  test on a real repository.
- **Not tested:** the 0700 and 0600 modes (that test is skipped on Windows),
  Linux, submodules, symlinks, a partial clone, SHA-256, a bare repository,
  `changes` inside `batch`, and the limits other than 50 snapshots.
- **Deviations from the slice:** none beyond the two test files above.
- **Follow-ups:** `changes.ts` repeats the four-line `inside()` check of
  `diffSummary.ts`, which is outside the Touch list; export it there.

## Review fixes (2026-12-28)

An independent review of the slice found these. Each got a test that failed
before its fix.

- **Very many hunks hid all uncommitted work, which then counted as seen.** The
  64 KiB cut halved the file list to nothing. Now a file lists at most 50 hunks
  and `more` counts the rest; `changes` fits its own lists (refs 16 KiB,
  commits 16 KiB, committed files 10 KiB, uncommitted files the rest), and an
  uncommitted file that is not listed keeps its old state in the snapshot, so
  the next call lists it. Above 100 changed files the calls therefore page
  through them.
- **Comparing hunks grew with the square of their number.** Equal hunks are
  found by hash and a taken one is passed over once. A test counts reads, not
  time; 200,000 random comparisons answered as the old code did. On Windows,
  second call with nothing changed and third with every hunk changed:

  | Hunks | Before | After |
  | --- | --- | --- |
  | 20,000 | 7.6 s, 18.6 s | 0.7 s, 0.7 s |
  | 40,000 | 29.5 s, 75.6 s | 0.8 s, 0.9 s |

- **A shallow clone called a fetched branch rewritten.** It stays `moved`
  unless the new tip is an ancestor of the old one, and `limits` says
  `shallow clone: older history is missing`.
- **`limits` did not name two guesses or blind spots:** files over 1 MiB (size
  and time) and names that are not UTF-8 (a change can be missed, Linux).
- **Expired snapshots of a repository nobody asked about again stayed.** Every
  new snapshot now removes the expired ones of every repository; only files
  named as ours, no link followed. The snapshot format and modes are unchanged.

Left open:

- Refs, commits and committed files that are cut still count as seen; `limits`
  says how many. So do the hunks behind `more`, which `diff --path` shows.
- A change in a file whose name is not UTF-8 is still missed; it is only named.
- Above 5,000 uncommitted files the rest are not compared, as before.
- A repository's snapshot folder stays when it is empty.
