---
summary: >-
  AT01, medium, the smallest first implementation: the `out/ggl.js` bundle with
  `ggl brief` and `ggl trust`, Git CLI only, read-only, behind the trust list.
---

# AT01 — The core, `brief` and `trust`

Status: claimed by Claude Sonnet 5.6 on 2026-12-27 23:17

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

Not started.
