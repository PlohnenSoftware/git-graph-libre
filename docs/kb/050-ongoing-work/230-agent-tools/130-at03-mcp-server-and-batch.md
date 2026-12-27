---
summary: >-
  AT03, medium: `ggl mcp`, our own stdio MCP server over the command registry,
  and `batch`, several questions in one request, each with its own error.
---

# AT03 — MCP server and `batch`

Status: claimed by Claude Sonnet 5.6 on 2026-12-28 00:04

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

Not started.
