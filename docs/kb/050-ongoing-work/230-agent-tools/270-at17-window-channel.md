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

In progress. The threat model was written before the code.

### Threat model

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
