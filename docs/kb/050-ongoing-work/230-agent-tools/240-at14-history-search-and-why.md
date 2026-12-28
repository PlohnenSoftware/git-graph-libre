---
summary: >-
  AT14, medium (ideas 18 and 19): search history for added or removed text,
  code at a revision and a file through renames; explain why a line is here.
---

# AT14 — Search history, and why a line is here

Status: done — awaiting integration

Needs: AT01, AT02

Branch: `agent/AT14`

Pull request title: `feat(agents): search history and explain lines with ggl`

## Touch

- new: `src/agent/commands/{search,why}.ts`
- `src/agent/commands/index.ts`; new: `tests/backend/agent/{search,why}.test.ts`
- `README.md`, `CHANGELOG.md`

## Do

Git CLI: `log -S`, `log -G`, `grep <rev>`, `log --follow`, `blame --porcelain -M
-C` (reuse `parseBlamePorcelain`). Fixed strings by default. Time limit and
result limit with a cursor. A cut search and a followed file say what can be
missing; moved lines are "likely".

## Acceptance

Patterns that start with `-` stay patterns; a slow regex ends at the timeout;
refs under `refs/ggl/` are not searched.

## Report

- **Agent / date:** Claude Sonnet 5.6, 2026-12-28.
- **Branch and commits:** `agent/AT14` — `69e89c96 G` claim; `227ae5dc G
  feat(agents): search history and explain lines with ggl`; then this report
  with the README and changelog.
- **Pull request:** none; an `agents` target is integrated directly.
- **Changelog and docs:** `[Unreleased]` entry; README, "Command line for coding
  agents".
- **Files changed:** `src/agent/commands/{search,why}.ts` (new),
  `src/agent/commands/index.ts`, `tests/backend/agent/{search,why}.test.ts`
  (new), `cli.test.ts` and `mcp.test.ts` (the expected tool list gained the
  two commands), `README.md`, `CHANGELOG.md`, this file.
- **Choices made here** (open to change):
  - `search <text>` with `--in changes` (default, `log -S`), `lines`
    (`log -G`, fixed text is escaped) or `code` (`grep <rev>`); `--path`
    without a text is `log --follow`. No case-insensitive switch.
  - History starts at every ref except `refs/ggl/` and `refs/notes/`
    (stashes are searched); code and file history start at `HEAD`. A revision
    named under `refs/ggl/` is refused; its object ID is not.
  - Merge diffs are off, and the answer says so.
  - Pages: 30 commits (20 files each) or 100 lines, at most about 32 KiB. A
    cursor holds a place and a digest of the results before it. `log --skip`
    counts commits before the text filter, so earlier pages are read again.
  - A time limit of 30 s for each Git process; a search that reaches it fails,
    with no partial results.
  - `why` takes a range, answers 50 lines and gives `nextLine`. It blames
    with `-M -C` and plainly, 20 lines of context either side (a move is only
    found in enough text), and calls a line "likely moved" where they differ.
    `-C` once: copies from files changed in the same commit only.
- **Gates:** `vitest run --project backend tests/backend/agent --testTimeout
  60000`: 12 files, 141 passed, 1 skipped. Strict Biome on the seven touched
  `.ts` files: clean. `tsc --noEmit` for `src`, `src/webview` and `tests`:
  clean. `node esbuild.js`: built; `search` and `why` tried from the bundle
  on this repository (an all-ref `-S` search of 2,653 commits: 1.5 s).
  `kb:check`: passed. `l10n:check` not run (no extension string changed).
  Full test suite, coverage and Sonar: integrator.
- **Acceptance:** text starting with `-` stays text (tested with `--all`, `-x`
  and regex characters in all three modes): met. A slow search ends at the time
  limit: met, tested with a 1 ms limit rather than a truly slow regex.
  `refs/ggl/` is not searched: met.
- **Not tested:** shallow and partial clones, a bare repository, SHA-256,
  non-UTF-8 file contents, paths with unusual characters beyond the fixtures,
  Linux.
- **Deviations from the slice:** none.
- **Follow-ups:** large repositories may need more than 30 s for an unnarrowed
  history search; a `grep` answer above 64 MiB fails instead of being paged.
  Code and line text is decoded as UTF-8.
