---
summary: >-
  AT17, medium (idea 21): an authenticated local channel from `ggl` to an open
  VS Code window. It carries data only and, in this slice, changes nothing.
---

# AT17 — Channel to the window

Status: claimed by Claude Opus 5.6 on 2026-12-28 15:02

Needs: AT04

Branch: `agent/AT17`

Pull request title: `feat(agents): let ggl reach an open VS Code window`

## Touch

- new: `src/agent/channel/{protocol,client}.ts`,
  `src/extension/agentTools/channelServer.ts`, `src/agent/commands/window.ts`
- `src/agent/commands/index.ts`, `src/extension.ts`
- new: `tests/backend/agent/channel.test.ts`; `README.md`, `CHANGELOG.md`

## Do

A named pipe on Windows, a Unix socket in a 0700 folder elsewhere. A random
token per window in an owner-only file is required in the first message (a pipe
name alone protects nothing). Only with the setting on and the workspace
trusted; only repositories on the trust list. Message size, rate and pending
limits; strict schema; no commands, paths to programs or environment. The one
request here is `window status`.

## Acceptance

No or wrong token, oversize and unknown messages are closed; no window says so
and changes nothing; stale files from a crashed window are ignored.

## Report

Not started.
