---
summary: >-
  Review (`2026-12-24`) of PR #113 (`fix/broken-gitfile-probe`): licensing,
  signature, and non-malicious code checks pass, BUT empirical verification on
  Windows Git 2.56.1 proved that merging PR #113 as written BREAKS
  `tests/backend/utils/repositoryProbe.test.ts` on Git 2.56+. The real cause is
  a Git error-message change between Git 2.53 and Git 2.56 plus a cross-version
  gap in `src/backend/utils/repositoryProbe.ts`. Recommended verdict: do not
  merge as-is; request changes to fix `repositoryProbe.ts` and accept both Git
  messages in the test.
---

# PR #113 — Expect Git, not the engine, to answer for a broken gitfile

- **URL:** [PlohnenSoftware/git-graph-libre#113](https://github.com/PlohnenSoftware/git-graph-libre/pull/113)
- **Author:** Norbert Székely (`sznorbert07`, `FIRST_TIME_CONTRIBUTOR`)
- **Branch / Commit:** `sznorbert07:fix/broken-gitfile-probe` → `main`
  (`78474f81`), 1 commit `a5f98ebc0fe2ef0bc41e8b4f8d08559840030422`
  (`Co-Authored-By: Claude Opus 5.5`)
- **Linked issue:** None (author noted no issue was opened first)
- **Diff size:** 1 file changed (`tests/backend/utils/repositoryProbe.test.ts`),
  `+22 / −7`
- **Verdict:** **Do NOT merge as-is — Request changes** (breaks the test
  suite on Git 2.56+, including the maintainer's own environment, because of a
  misdiagnosed Git version difference; the underlying cross-version bug in
  `repositoryProbe.ts` IS real and worth fixing properly).

## Critical empirical finding: why PR #113 breaks on Git 2.56+

PR #113 asserts that `"keeps a broken gitfile as access error with unknown
presence"` fails on `main` *"wherever Git runs"* (observed by the author on
Ubuntu 26.04 with Git 2.53.0), claims *"this isn't a Git version change"*, and
speculates that the existing test only passed in a sandbox where `git` failed
with `EPERM`.

**Empirical verification on `main` (`78474f81`) with `git version 2.56.1.windows.2`
(`2026-12-24`) proved that diagnosis wrong:**

1. Running `pnpm exec vitest run tests/backend/utils/repositoryProbe.test.ts`
   on untouched `main` **passes 27/27 tests** (2 skipped, 0 failed) — including
   `"keeps a broken gitfile as access error with unknown presence"`.
2. Running real `git -C <tmp> rev-parse --show-toplevel` against a `.git` file
   containing `gitdir: /nonexistent` (as well as `./nonexistent`,
   `C:/nonexistent-...`, and invalid format) produced:

   ```text
   git version 2.56.1.windows.2
   EXIT(/nonexistent)=128    OUT=fatal: gitfile does not point to a valid repository: <tmp>/.git
   EXIT(./nonexistent)=128   OUT=fatal: gitfile does not point to a valid repository: <tmp>/.git
   EXIT(C:/nonexistent)=128  OUT=fatal: gitfile does not point to a valid repository: <tmp>/.git
   EXIT(invalid format)=128  OUT=fatal: invalid gitfile format: <tmp>/.git
   ```

3. Compare that with `src/backend/utils/repositoryProbe.ts:93`:

   ```ts
   if (detail.includes("not a git repository")) {
     if (marker !== false) return { ...base, state: "error", detail };
     return { ...base, state: "notRepository", repository: false, detectedBy: "git", detail: null };
   }
   // Falls through to engineProbe(directory, options)...
   ```

4. **What happens on each Git version:**
   - **Git ≤ 2.53** (author's Ubuntu 26.04, Git 2.53.0): `git rev-parse` prints
     `fatal: not a git repository: /nonexistent`. Line 93 matches
     `"not a git repository"`, sees `marker === true`, and returns `state: "error"`
     **without calling `engineProbe()`** → `result.engineDetail` is `undefined`,
     so `main`'s existing test fails.
   - **Git ≥ 2.56** (maintainer's Git 2.56.0 / 2.56.1, where R1 was written and
     passes today): `git rev-parse` prints
     `fatal: gitfile does not point to a valid repository: <dir>/.git`. Line 93
     does **not** match `"not a git repository"`, so `explainRevParseFailure`
     falls through to `engineProbe()`, invokes `engineRoot`, and captures
     `"engine exploded"` in `result.engineDetail`.
   - **Consequence of merging PR #113 unchanged:** Both new assertions in PR
     #113 immediately **FAIL** on Git 2.56+:
     - `expect(result.detail).toContain("not a git repository")` fails because
       Git 2.56 prints `"gitfile does not point to a valid repository"`.
     - `expect(engineRoot).not.toHaveBeenCalled()` fails because
       `repositoryProbe.ts:93` still falls through to `engineProbe()` on Git
       2.56+.

## Why the underlying problem IS worth fixing (properly)

Even though PR #113's diagnosis and test-only patch break Git 2.56+, the author
uncovered a **genuine cross-version bug** in both `repositoryProbe.ts` and its
test:

1. `explainRevParseFailure`'s own doc comment (`repositoryProbe.ts:76`) states:
   *"Classifies a failed `rev-parse`, consulting the engine only when Git itself
   could not answer."*
2. For a broken or invalid `.git` file, Git **did** answer decisively on every
   Git version — it simply changed its wording from
   `"not a git repository: ..."` (Git ≤ 2.53) to
   `"gitfile does not point to a valid repository: ..."` (and
   `"invalid gitfile format: ..."` for malformed gitfiles).
3. On Git ≤ 2.53 (Ubuntu 26.04 and older distros), `pnpm run test` currently
   fails out of the box for contributors on `main`.

## Recommended changes to request on PR #113

Ask `sznorbert07` to expand PR #113 to fix both the product code and the test
cleanly across all Git versions:

1. **In `src/backend/utils/repositoryProbe.ts`** (`explainRevParseFailure`):
   recognize Git's gitfile errors alongside `"not a git repository"` when a
   marker is present (e.g., match
   `detail.includes("not a git repository") || detail.includes("gitfile does not point to a valid repository") || detail.includes("invalid gitfile format")`
   for returning `{ ...base, state: "error", detail }` without calling
   `engineProbe`). Because `marker !== false` is already true for a `.git` file,
   all Git versions then classify broken/malformed gitfiles consistently as
   `state: "error"`, `repository: null`, without needlessly consulting the
   engine.
2. **In `tests/backend/utils/repositoryProbe.test.ts`:**
   - Assert `result.detail` matches both Git spellings:
     `expect(result.detail).toMatch(/not a git repository|gitfile does not point to a valid repository/i)`
     (and keep `expect(engineRoot).not.toHaveBeenCalled()`).
   - Keep PR #113's new test `"keeps a broken gitfile at unknown presence when
     the engine fails too"` under `"inspectRepository with the Git executable
     missing"` — that test is completely sound and preserves the original
     coverage of `engineDetail` when Git cannot run.
   - Add a `// SPDX-License-Identifier: AGPL-3.0-or-later` header to
     `src/backend/utils/repositoryProbe.ts` when touching it (check its origin
     first: created `2026-10-17` from scratch → `AGPL-3.0-or-later`).
   - Optionally add a brief `CHANGELOG.md` entry under `[Unreleased]` if
     `repositoryProbe.ts` changes behavior on Git 2.56+.

## Licensing, signature, and clean-room verification

- **PR License section:** Both boxes under **All contributions** ticked `[x]`;
  **Only code I wrote myself** kept and `[x]` ticked; **Includes third-party
  code** deleted.
- **Commit signature:** `a5f98ebc` carries a GitHub-verified SSH signature
  (`verified: true`, `reason: "valid"`).
- **Clean-room check:** 100% original test code built on this repository's own
  `repositoryProbe.test.ts`.
- **SPDX header verification:** `tests/backend/utils/repositoryProbe.test.ts`
  already carries `// SPDX-License-Identifier: AGPL-3.0-or-later` on line 1.

## Non-malicious code & security audit

- **Programmatic character scan:** 0 hidden control characters, 0 Unicode
  bidirectional/zero-width/BOM characters, 0 non-ASCII characters across the
  2.2 KB diff.
- **Code security check:** Test-only change operating strictly on `os.tmpdir()`
  fixtures with a mocked `engineRoot` callback. No network, no unsafe commands,
  no credential access.
- **Verdict:** Confirmed non-malicious.
