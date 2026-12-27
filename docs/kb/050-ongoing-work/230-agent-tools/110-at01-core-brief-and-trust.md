---
summary: >-
  AT01, medium, the smallest first implementation: the `out/ggl.js` bundle with
  `ggl brief` and `ggl trust`, Git CLI only, read-only, behind the trust list.
---

# AT01 — The core, `brief` and `trust`

Status: done — awaiting integration

Needs: —

Branch: `agent/AT01`

Pull request title: `feat(agents): add a read-only ggl brief command for coding agents`

Read first: Interface and safety contract; AD1, AD4, AD7;
`src/backend/utils/gitRunner.ts`; `src/backend/queries/operationState.ts`

## Touch

- new: `src/agent/cli.ts`, `envelope.ts`, `git.ts`, `repo.ts`, `trust.ts`,
  `commands/index.ts`, `commands/brief.ts`, `commands/trust.ts`
- `src/backend/utils/gitRunner.ts`: an optional `extraEnv` on
  `GitTimeoutOptions`, nothing else
- `esbuild.js`: a Node entry `src/agent/cli.ts` to `out/ggl.js`
- new: `tests/backend/agent/{git,repo,trust,brief,cli}.test.ts`
- `README.md`, `CHANGELOG.md`

## Do

- `ggl brief [--repo p] [--json]`: branch or detached HEAD with full ID,
  upstream, ahead and behind (`rev-list --left-right --count`), staged, unstaged,
  untracked and conflicted files (`status --porcelain=v2 -z`), running
  operation, stashes, worktrees with lock reasons, the last 10 commits.
- Limits: 200 files, 50 stashes and worktrees, 10 s for each Git process,
  64 KiB for the answer. Each section fails on its own and says so.
- `limits` says: shallow clone, partial clone, time of the last fetch or
  "unknown", and that submodules were not looked into.
- `ggl trust [path]`, `--list`, `--remove`: adding needs a terminal on stdin and
  the typed folder name. The list is `trusted.json` in
  `%APPDATA%/git-graph-libre` or `$XDG_CONFIG_HOME/git-graph-libre` (else
  `~/.config`), written atomically; a damaged file trusts nothing.
  `GGL_CONFIG_DIR` overrides the folder for tests.
- Don't import `utils/path.ts`, `gitClient.ts` or anything that loads `vscode`.

## Tests

Temporary repositories only, with `GGL_CONFIG_DIR` and `GIT_CONFIG_GLOBAL`
temporary. Untrusted gives exit 3 and runs only `rev-parse`; a repository whose
`core.fsmonitor`, hooks, `diff.external` and textconv would leave a marker file
leaves none; the index bytes are unchanged; inherited `GIT_DIR` is ignored; a
partial clone fetches nothing; escape characters in a commit message don't reach
text output; unborn, detached, bare and linked-worktree cases; a path with
spaces; no terminal means no trust; the built bundle contains no
`require("vscode")` and runs with `node`.

## Acceptance

The tests pass on Windows; `pnpm run typecheck` passes; `node out/ggl.js brief`
answers in this repository after `trust`. No new dependency.

## Report

- **Agent / date:** Claude Sonnet 5.6, 2026-12-27 23:25
- **Branch and commits:** `feat/at01-core-brief` (named by the maintainer's
  dispatch instead of `agent/AT01`), from `b7ce0df8`
  - `685cadc5 G` docs(kb): claim the agent core slice
  - `df404d7e G` feat(git): let a timed Git read add to its guarded environment
  - `3e432e5c G` feat(agents): add the trust list, hardened Git reads and answer envelope
  - `dc41b5f4 G` feat(agents): add the read-only ggl brief and ggl trust commands
  - `c84ed156 G` docs(agents): describe the ggl command and its trust list
  - `bac01801 G` docs(kb): add the agent command to the layer map
  - and the commit of this report
- **Pull request:** #165, ready for review once this report is pushed
- **Changelog and docs:** `[Unreleased]` "A `ggl` command for coding agents";
  README "Command line for coding agents"; Current Architecture layer map
- **Files changed:** `src/agent/` new (10 files, 1308 lines);
  `tests/backend/agent/` new (5 test files and `fixture.ts`, 789 lines);
  `gitRunner.ts` +3 −1; `esbuild.js` +19 −2; `README.md` +34; `CHANGELOG.md` +6
- **Tests added or changed:** `tests/backend/agent/{git,repo,trust,brief,cli}.test.ts`,
  new. With `tests/backend/utils`, `manifest` and `kbHousekeeping`: 23 files,
  234 passed, 5 skipped; `manifest` and `l10n` again after the README: 50 passed
- **Gates:** strict Biome on touched files, clean; `pnpm run lint`, clean;
  `pnpm run typecheck`, passes; `node esbuild.js --production`, builds
  `out/ggl.js` (95,298 bytes); `pnpm run kb:check`, passes. Not run: the full
  `pnpm run test`, coverage, `l10n:check` (no extension string changed).
  Sonar: integrator
- **Acceptance:**
  - Tests pass on Windows: met for the files above (Windows 11, Git 2.56.1,
    Node 26.15.0). Not run on Linux; the file-mode test is skipped on Windows
  - `pnpm run typecheck` passes: met
  - `node out/ggl.js brief` answers in this repository after `trust`: partly.
    It answered here with a trust list written by hand in a temporary
    `GGL_CONFIG_DIR`. The typed confirmation on a real terminal was not tried;
    tests cover it with a stand-in terminal, and the bundle refuses piped input
  - No new dependency: met
- **Deviations from the slice:**
  - `tests/backend/agent/fixture.ts` and `commands/briefSections.ts`,
    `commands/types.ts` are files the Touch list does not name.
  - `gitClient.ts` is not imported by `src/agent` for its client, but `git.ts`
    takes `ALLOWED_GIT_ENVIRONMENT` from it, and `gitRunner.ts` and
    `utils/git.ts` already import it, so it is in the bundle. Its changing
    current repository is not used.
  - Added for safety: Git is looked up in the absolute entries of `PATH` only
    (Windows would try the current folder first); a Git folder that names a
    common folder it does not belong to is refused; of the inherited `GIT_*`
    variables only `GIT_CONFIG_*` locations are kept.
  - `status` uses `--ignore-submodules=dirty`, and `--no-renames` in a partial
    clone.
  - A cut answer says what was cut and names the Git command for the rest; there
    is no paging option.
- **Open questions / follow-ups:**
  - `ggl` prints English only; it has no localization.
  - `ggl trust` can't be used from Git Bash's mintty window without `winpty`
    (README says so). Not tried.
  - Not tried with Node 20.18, Git 2.36 to 2.44, or VS Code's own program
    through `ELECTRON_RUN_AS_NODE`.
