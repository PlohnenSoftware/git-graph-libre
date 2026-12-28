---
summary: >-
  PF7, tiny: a parity test that a stray `\r` in a commit message hides no commit,
  with both backends. The behavior is already right, measured `2026-12-24`. Holds
  the messages to use and the text to expect. Tests only.
---

# PF7 — A test for `\r` in commit messages

Status: integrated `76dec6fd` (`2026-12-25`, pull request #129)

Needs: —

Upstream issue: [#80](https://github.com/asispts/neo-git-graph/issues/80). **Don't
open the link in its thread.** It leads to the source of Git Graph after it left
the MIT license (Licensing).

Branch: `test/carriage-return-in-messages`

Pull request title: `test(graph): cover commit messages that contain a carriage return`

This changes nothing for users. If the maintainer doesn't want it in the release
notes, commit it together with another slice.

## Touch

- `tests/backend/engine/encodingParity.test.ts`

## Why

Upstream splits Git's output at line ends, so a lone `\r` in a message cuts a
commit in two and hides the ones after it. We separate the fields with NUL
characters, so we don't have the bug. But no test protects that.

## Steps

`repoWithRawCommit()` and `bothBackends()` in that file already do what is needed:
they write a commit with exact bytes and read it through both backends. Add one
test with these messages, and check the subject and the number of commits:

| Message | Subject to expect |
| --- | --- |
| `left\rright\n` | `left\rright` |
| `crlf subject\r\n\r\nbody one\r\nbody two\r\n` | `crlf subject` |
| `bare\r\rcr body\r` | `bare\r\rcr body` |

Measured on `2026-12-24` with Git 2.56.1 and engine `2.0.2`: a repository with five
such commits shows all five through both backends, with the same text. The body of
the second one in commit details is `crlf subject\n\nbody one\nbody two`.

## Acceptance

- The test passes with both backends. Without a built engine, the half for the CLI
  still runs, as in the tests beside it.
- No file under `src/` changes. If the test fails, stop and report: then there is
  a bug.

## Checks

The commands are in the register.

## Report

- **Agent / date:** Gemini Helium (agy), 2026-12-25 02:02
- **Branch and commits:** `test/carriage-return-in-messages` — `7e4c36e6 G docs(kb): claim PF7 for Gemini Helium (agy)`; `76504585 G test(graph): cover commit messages with carriage returns (PF7)` (plus the final report commit)
- **Pull request:** none yet (manager opens it)
- **Changelog and docs:** No `CHANGELOG.md` or `README.md` change needed (test-only slice; no user-visible change). Added `// SPDX-License-Identifier: AGPL-3.0-or-later` to `tests/backend/engine/encodingParity.test.ts` (origin `2026-11-08 c39b443b`).
- **Files changed:** `tests/backend/engine/encodingParity.test.ts` (+69/−4); `docs/kb/050-ongoing-work/160-parent-fork-slices/170-pf7-carriage-return-test.md` (status and report)
- **Tests added or changed:** Added `"keeps every commit when messages contain carriage returns"` in `tests/backend/engine/encodingParity.test.ts` (3 → 4 tests in that file). Extracted `appendRawCommit()` with an optional timestamp parameter so multiple raw commits sit in one repository in deterministic newest-first order above `init` (`baseTime + 1..4`): `left\rright\n`, `crlf subject\r\n\r\nbody one\r\nbody two\r\n`, `bare\r\rcr body\r`, and `after cr\n`. Verifies count (5), subjects, engine/CLI parity, `served === true` when the addon is built, and commit details body `crlf subject\n\nbody one\nbody two` for the CRLF commit across both backends.
- **Gates:** `slice-check node node_modules/vitest/vitest.mjs run --project backend tests/backend/engine/encodingParity.test.ts --maxWorkers=2 --testTimeout 60000` (exit 0, 1 file passed, 4 passed in 4.04s, with `engine/native/win32-x64-msvc/git-graph-libre.node` present); `slice-check node node_modules/@biomejs/biome/bin/biome check --config-path biome.strict.jsonc --error-on-warnings tests/backend/engine/encodingParity.test.ts` (exit 0, 0 findings; schema version info notice `2.6.10` vs `2.6.12`); `slice-check node node_modules/typescript/bin/tsc -p ./tests --noEmit` (exit 0); `slice-check node docs/kb/housekeeping.mjs` and `--check` (run after this edit, recorded in the report commit). `src/` unchanged so `./src` and `./src/webview` `tsc` and `check-l10n.js` were not needed; Sonar: integrator.
- **Acceptance:**
  - Test passes with both backends, and CLI half still runs without a built engine: met (4/4 passed with `engine/native/win32-x64-msvc/git-graph-libre.node` present; engine assertions guarded by `if (engineBuilt)` matching sibling tests; the no-engine fallback path was not separately re-run).
  - No file under `src/` changes: met (`git diff --stat 4973d353..HEAD` touches only `tests/backend/engine/encodingParity.test.ts` and this slice file).
- **Deviations from the slice:** Added a fifth trailing plain commit (`after cr\n`) after the three `\r` commits to match the measured 5-commit shape (`init` + 4 raw commits) and explicitly verify a commit after `\r` is not hidden. Also checked `loadCommitDetails` / `commitDetails` body normalization for the CRLF commit (`crlf subject\n\nbody one\nbody two`). Extracted `appendRawCommit()` from `repoWithRawCommit()` to append multiple raw commits to one repo without changing existing behavior.
- **Open questions / follow-ups:** None.
