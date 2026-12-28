---
summary: >-
  AT17, medium (idea 21): an authenticated local channel from `ggl` to an open
  VS Code window. It carries data only and, in this slice, changes nothing.
---

# AT17 — Channel to the window

Status: done — awaiting integration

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

- **Agent / date:** Claude Opus 5.6, 2026-12-28
- **Branch and commits:** `agent/AT17`, from `1b1e7fd0`
  - `d9d10909 G` docs(kb): claim the window channel slice
  - `8ae09e06 G` docs(kb): write down the window channel's threat model
  - `6cae6edd G` feat(agents): let ggl reach an open VS Code window
  - `149b2d28 G` docs(agents): say what the window channel protects against
  - `9cc1fb51 G` refactor(agents): drop a check the line handler already does
  - and the commit of this report
- **Pull request:** none; the target is `agents`, and nothing was pushed
- **Changelog and docs:** `[Unreleased]` "`ggl` can find an open VS Code
  window"; README "Reach an open window"; Current Architecture layer map
- **Files changed:** `src/agent/channel/{protocol,client}.ts`,
  `src/agent/commands/window.ts`, `src/extension/agentTools/channelServer.ts`
  (new, 679 lines); `src/agent/commands/index.ts`, `src/extension.ts`;
  `README.md`, `CHANGELOG.md`, Current Architecture, this page
- **Tests added or changed:** `tests/backend/agent/channel.test.ts`, new, 37
  tests, 5 of them for Unix only. `cli.test.ts` and `mcp.test.ts` list the new
  command
- **Gates:** strict Biome on the 9 touched `.ts` files, clean; `biome lint .`,
  clean; `tsc` for `src`, `src/webview` and `tests`, clean; `node esbuild.js`,
  builds; `kb:check`, passes; `l10n:check`, complete (no text changed). Not run:
  coverage, the engine arm (no engine change). Sonar: integrator
  - Windows, named pipe: `tests/backend/agent`, `agentTools`,
    `statsContextKey`, `timelineRegistration`, `manifest` and
    `kbHousekeeping`: 293 passed, 6 skipped. Of these, the channel's file: 32
    passed, 5 skipped
  - Linux, Git 2.98.0, Unix socket: `tests/backend/agent` and `agentTools`:
    233 passed, none skipped. Of these, the channel's file: all 37 passed
  - Eleven guards were taken out one at a time on Windows (token, second secret,
    trust list, rate, connections, time limit, process check and others); each
    time a test failed
- **Acceptance:**
  - No or wrong token, oversize and unknown messages are closed: met, on both
    systems
  - No window says so and changes nothing: met; not even the folder is created
  - Stale files from a crashed window are ignored: met; `ggl` doesn't connect
    to them, and the next window on the same computer removes them, with the
    socket a killed process leaves (Linux)
- **Deviations from the slice:** none beyond the two test files above.
- **Open questions / follow-ups:**
  - For the maintainer: the channel has no setting of its own. It listens
    whenever `agentTools.enabled` is on, as the slice says.
  - For the maintainer: on Windows the window could narrow the rights of its
    folder with `icacls`. That starts a program at each start and can fail on
    managed computers, so it is not done. The pipe's own rights already keep
    other accounts from sending.
  - The setting's description and the question that turns it on don't mention
    the channel yet. Those texts are in files that another slice was changing.
  - Windows only, measured with stand-ins for both sides: while a window is
    frozen, a fifth `ggl` that asks at the same time gives up after 5 seconds,
    but its process ends only when the window is back or gone (14 seconds in the
    test).
  - `gitPathRescan.test.ts` expects 25 commands and gets 26, 7 failures. Plain
    `agents` fails the same way; this slice adds no VS Code command.
- **To try by hand,** since no test opens VS Code:
  - turn the setting on, run `ggl window status` in a terminal of the window and
    in one outside it: the folder and version appear; with the window closed,
    "none has this repository open"
  - turn the setting off: the window's file in the `channel` folder is gone
  - reload the window, then end its extension host in the task manager and start
    it again: the old file is gone and the new one works
  - ask through VS Code's agent with the tool `window`
  - macOS, WSL, Remote-SSH and a container: all untried

### Protocol, for AT18 to AT20

`src/agent/channel/protocol.ts` holds it. One JSON object to a line, at most
16 KiB, unknown fields refused.

1. `ggl` → `{"protocol":1,"token":"…"}`
2. window → `{"protocol":1,"token":"…"}`, its own secret
3. `ggl` → `{"request":"status","commonDir":"…"}`
4. window → `{"version":"…","folders":["…"],"total":1}`, and hangs up

- A refused connection is closed without a reason. The window logs each reason
  once, without anything it was sent.
- The window's file is `<id>.json`, and `<id>` gives the name of the pipe or
  socket. No address is read from the file, so it can't lead `ggl` elsewhere.
  `protocol`, `host` and `pid` keep their place in every version.
- One connection may take 5 seconds. A proposal that waits for a person needs
  an answer of its own ("shown"), not a longer connection.
- `folders` can name several windows and worktrees. A proposal has to pick one
  window, by the worktree's folder and not by the common Git folder alone.
- The token shows that the sender can read the user's file, not who it is. The
  click stays the only thing that allows a write.

### Threat model

Written before the code.

What is at stake: today only the answer to "is this repository open in a
window", with folder paths. From AT18 on, the same channel carries what a person
is asked to confirm, so it has to be right now.

| Who | What stops them | What is left |
| --- | --- | --- |
| Another user, Linux and macOS | The socket and the token file are in a folder with mode 0700 that belongs to the user. Both sides refuse a folder with wider rights, of another owner, or a link in its place | root |
| Another user, Windows | Node gives a pipe Windows' default rights: Everyone may read, only the owner, administrators and SYSTEM may write (measured `2026-12-28`). So another user can connect but not send, and the window says nothing before the token. The token file is protected by the profile's own rights only | Administrators and SYSTEM. Another user can see the pipe's name and hold connections open until they time out, so that `ggl` gets no answer |
| Another computer, Windows | A pipe can also be reached over the network path as the same user or an administrator (measured on this computer). It still needs the token, which is not sent anywhere | Whoever can sign in as the user |
| Another process of the same user | Nothing. It can read the token file, and could run Git or `ggl` itself. A sandbox that hides the folder does keep a process out | Everything the channel can do. So it only carries data, and every later write waits for a click |
| A hostile repository | Nothing about the channel is read from a repository. Only repositories on the trust list, in a trusted workspace. The window compares the path it is sent and never opens it | What trust already allows |
| A web page | Browsers can't open a pipe or a Unix socket, which is why this is not a port on localhost | - |
| Whoever takes over the name of a crashed window | Names are random. `ggl` skips a file whose process is gone. The other side has to show a second secret before `ggl` names a repository | Someone who can read the file *and* gets the name while the process number is in use again. On Windows the profile's rights, and on Linux and macOS the folder, stop other users |
| A slow, endless or greedy client | 5 seconds for a whole connection, 16 KiB for a message, one request for each connection, 8 connections at a time, 20 requests in 10 seconds | Those who are let in can use up the limits, and `ggl` then gets no answer |

**Modes on Windows.** Node ignores 0700 and 0600 there, apart from the
read-only flag. A new file takes over the rights of its folder, so the file is as
private as the profile. A normal profile lets in the user, administrators and
SYSTEM, but programs can add others for the whole profile, and that happens. The
pipe's own rights don't depend on it.
