---
summary: >-
  AT21, optional (idea 25): let commands use the window's warm engine. Measured
  to save about 7 ms, so it waits for a measurement that justifies it.
---

# AT21 — Warm engine

Status: waiting on AT17 and the maintainer's go-ahead

Needs: AT17

Branch: `agent/AT21`

Pull request title: `perf(agents): answer from the open window's engine`

## Touch

- `src/agent/channel/{protocol,client}.ts`,
  `src/extension/agentTools/channelServer.ts`
- new tests; this page's report

## Do

First measure a large repository's diff and blame, cold against warm. Without a
clear gain, record it and stop. Otherwise: trusted repositories only, never with
the `git-cli` backend, same answers as without a window, silent fallback. No
process outlives VS Code.

## Report

Not started.
