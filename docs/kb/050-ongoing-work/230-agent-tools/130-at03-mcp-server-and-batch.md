---
summary: >-
  AT03, medium: `ggl mcp`, our own stdio MCP server over the command registry,
  and `batch`, several questions in one request, each with its own error.
---

# AT03 — MCP server and `batch`

Status: done — awaiting integration

Needs: AT01

Branch: `agent/AT03`

Pull request title: `feat(agents): serve the ggl reads as a local MCP server`

Read first: Interface and safety contract; AD2; the current Model Context
Protocol specification for stdio, lifecycle and tools (don't write it from
memory, and record the version used)

## Touch

- new: `src/agent/mcp.ts`, `src/agent/commands/batch.ts`
- `src/agent/cli.ts`, `src/agent/commands/index.ts`
- new: `tests/backend/agent/{mcp,batch}.test.ts`; `README.md`, `CHANGELOG.md`

## Do

`initialize`, `tools/list`, `tools/call`, `ping`; unknown methods and bad JSON
get protocol errors. A line has a size limit. `repo` is required in every tool.
`trust` is not a tool. `batch` takes at most 10 questions, four at a time, and
catches each error (`evalPromises()` gives up at the first, so don't use it).

## Acceptance

A test drives the built server over pipes; stdout holds protocol lines only;
one failing question leaves the others answered; closing stdin ends the process.
README shows `mcp add` for one terminal agent, tried by hand.

## Report

- **Agent / date:** Claude Sonnet 5.6, 2026-12-28 00:11
- **Branch and commits:** `feat/at03-mcp-batch` (named by the maintainer's
  dispatch instead of `agent/AT03`), from `5d89c8fe`, the tip of `agents`
  - `cc002f93 G` docs(kb): claim the MCP server and batch slice
  - `d2d8d700 G` feat(agents): add ggl mcp and batch
  - `8444e049 G` docs(agents): describe ggl mcp and batch
  - and the commit of this report
- **Pull request:** none; the target is `agents`, and nothing was pushed
- **Changelog and docs:** `[Unreleased]` "An MCP server and batches for coding
  agents"; README "Command line for coding agents" and "MCP server"; Current
  Architecture layer map
- **Protocol:** read `2026-07-28` (the current revision) and `2025-11-25` on
  modelcontextprotocol.io on `2026-12-28`. Both are served: per-request `_meta`
  with `server/discover`, and the `initialize` handshake (`2025-11-25`,
  `2025-06-18`)
- **Files changed:** `src/agent/mcp.ts` +349, `commands/batch.ts` +186 (new);
  `cli.ts` +52 −6, `commands/index.ts` +6 −1;
  `tests/backend/agent/{mcp,batch}.test.ts` +458 (new), `cli.test.ts` +2 −1;
  `README.md`, `CHANGELOG.md`, two knowledge-base files
- **Tests added or changed:** `mcp.test.ts` and `batch.test.ts`, new;
  `cli.test.ts` now expects `batch` among the MCP tools. `tests/backend/agent`:
  56 passed and 1 skipped before, 84 passed and 1 skipped after
- **Gates:** `tests/backend/{agent,manifest,l10n,kbHousekeeping}`, 146 passed,
  1 skipped; strict Biome on `src/agent` and `tests/backend/agent`, clean;
  `pnpm run lint`, clean; `pnpm run typecheck`, passes;
  `node esbuild.js --production`, builds `out/ggl.js` (103,482 bytes);
  `pnpm run kb:check`, passes. Not run: the full `pnpm run test`, coverage,
  `l10n:check` (no extension string changed). Sonar: integrator
- **Acceptance:**
  - A test drives the built server over pipes; stdout holds protocol lines
    only; one failing question leaves the others answered; closing stdin ends
    the process: met (`mcp.test.ts`, "the built server", on Windows)
  - README shows `mcp add` for one terminal agent, tried by hand: met for the
    connection. With Claude Code 2.1.358 and a temporary `CLAUDE_CONFIG_DIR`,
    `claude mcp add` then `claude mcp list` showed `Connected`. No model
    session called a tool through it; `tools/call` was tried by piping messages
    into `out/ggl.js mcp`, with a hand-written trust list
- **Deviations from the slice:**
  - `2026-07-28` removed `initialize` and `ping`. The slice's four methods are
    there, and so are `server/discover` and the per-request version checks.
  - `questions` is a string field in the registry (JSON text on the command
    line) that MCP offers as a list, so that `commands/types.ts`, outside the
    Touch list, did not change.
  - An answer that does not fit the 64 KiB of a batch is left out whole and
    named in `limits`; it is not cut, so `envelope.ts` did not change.
  - `batch.ts` repeats the trust check of `brief.ts`, to refuse an untrusted
    repository once for the whole request (exit 3).
- **Open questions / follow-ups:**
  - A cancelled call sends no answer, but its Git processes run to their end
    (at most 10 s each).
  - Four tool calls run at once, and each `batch` runs four questions, so a
    busy client can start many Git processes. Waiting calls have no limit.
  - A later command with a list argument adds its schema to `jsonArguments` in
    `mcp.ts`, or gives `InputField` an array type.
  - Not tried: Linux, Node 20.18, VS Code's program through
    `ELECTRON_RUN_AS_NODE`, Windows PowerShell 5.1 quoting for `--questions`,
    Codex or another MCP client.
