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
- **Branch and commits:** `agent/AT17`, first from `1b1e7fd0`, rebased onto
  `931e211c` for the review fixes
  - `8d5776ec G` docs(kb): claim the window channel slice
  - `3b40c655 G` docs(kb): write down the window channel's threat model
  - `17309e11 G` feat(agents): let ggl reach an open VS Code window
  - `2d7424d3 G` docs(agents): say what the window channel protects against
  - `50080ce4 G` refactor(agents): drop a check the line handler already does
  - `040094e9 G`, `c17554e7 G` docs(kb): this report
  - the commits under "Review fixes"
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
  - Closed by the review fixes: whether to narrow the folder's rights on Windows
    with `icacls`. What another account could read there no longer lets it pose
    as a window, and the pipe's own rights keep it from sending.
  - Before a release, the setting's description and the question that turns it on
    have to mention the channel. AT16 changes the same translation files, so they
    are untouched here.
  - Windows only, measured with stand-ins for both sides: while a window is
    frozen, every `ggl` answers "did not answer" after 5.2 seconds, but the
    process of some ends later. With 7 at the same time, 3 ended after 30.2
    seconds, although the window stayed frozen for 40. So it is capped at about
    30 seconds, and doesn't last until the window is back, as this page said
    first.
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

#### Review fixes

2026-12-28, after an independent review that said "integrate after fixes".
Version 1 has not been released, so its number stays.

| Finding | What changed | Test, and how it failed before |
| --- | --- | --- |
| M1: windows that start together after a crash delete the same leftovers, and on Windows the loser stayed off | Each leftover has its own `try`. The socket goes first, so that its file stays for the next try | "starts when a leftover can't be deleted": the channel was off. Probe with real processes, 12 rounds of 8 windows and 10 leftovers: 22 of 96 off before, 0 after |
| M2: a file that can't be deleted kept the server listening with the setting off | The server and its connections are closed first. A failed delete is logged | "stops listening even when its file can't be deleted": it still answered. Probe with a file held open: listening before, gone after, and `dispose()` no longer throws |
| F1: a process that may not be looked at (EPERM) counted as gone | Only ESRCH is gone, on every system. `ggl` passes over the others | "keeps the file of a process that it may not look at": the file was deleted |
| F2: windows of another computer were asked | Only registrations with this computer's name are used | "does not ask a window of another computer": it was connected to |
| F3: three guards without a test | No change to the code | One test for each: open connections at a stop, `allowed()` before an answer, an error of the server. Each fails when its guard is taken out |
| F7: an answer over 16 KiB became "did not answer" | `folders` is cut to what fits, `total` stays, and `limits` says how many are shown | "cuts long folders to what fits" and "counts a window as open even when no folder fits": counted as silent |
| F8: a sandbox with its own process numbers got only "none has this repository open" | `limits` counts the windows passed over and names the possible reasons. The README says it too | "says that a window was passed over": the text was missing |
| F9: a reused process number made a crashed window "did not answer" | ENOENT and ECONNREFUSED mean no window | "sees no window where nothing listens", and for a socket a killed process left, on Unix only: the first counted as silent; the second was not run on Unix before the fix |
| F10: this page was wrong on the frozen window | Corrected under "Open questions" | Measured again with 7 `ggl` |
| H: whoever can read a crashed window's file could pose as it | The file holds the SHA-256 of the window's secret, compared in constant time. README and threat model follow | "does not believe a program that has read a crashed window's whole file": `ggl` believed it |

- **Commits:** `afec76e4 G` (M1, M2), `4dd46168 G` (F1, F2, F3, F8, F9),
  `984fdc84 G` (F7), `c9be8555 G` (H), and the commit of this part (F10)
- **Gates:** strict Biome on the 9 touched `.ts` files and `biome lint .`, clean;
  `tsc` for `src`, `src/webview` and `tests`, clean; `node esbuild.js`, builds;
  `kb:check`, passes; `l10n:check`, complete. Not run: coverage, the engine arm.
  Tests at `c9be8555`; only documents changed after it:
  - Windows, named pipe: `tests/backend/agent` and `agentTools`, 297 passed, 10
    skipped. Of these, the channel's file: 43 passed, 6 for Unix only skipped;
    `cli.test.ts` and `mcp.test.ts`: 31 passed
  - Linux, Git 2.98.0, Unix socket: the same files, 307 passed, none skipped. Of
    these, the channel's file: all 49 passed
- **Left open:** a computer whose name changes while a window is open hides that
  window from `ggl` until it is reloaded. That a window which runs as
  administrator is passed over was tested only with a simulated EPERM.

### Protocol, for AT18 to AT20

`src/agent/channel/protocol.ts` holds it. One JSON object to a line, at most
16 KiB, unknown fields refused.

1. `ggl` → `{"protocol":1,"token":"…"}`
2. window → `{"protocol":1,"token":"…"}`, its own secret. The file holds only
   the SHA-256 of it (`windowTokenHash`)
3. `ggl` → `{"request":"status","commonDir":"…"}`
4. window → `{"version":"…","folders":["…"],"total":1}`, and hangs up

- A refused connection is closed without a reason. The window logs each reason
  once, without anything it was sent.
- `total` says whether the repository is open. `folders` is cut to 20 and to what
  fits into a message, so it can be shorter, or empty.
- The window's file is `<id>.json`, and `<id>` gives the name of the pipe or
  socket. No address is read from the file, so it can't lead `ggl` elsewhere.
  `protocol`, `host` and `pid` keep their place in every version.
- One connection may take 5 seconds. A proposal that waits for a person needs
  an answer of its own ("shown"), not a longer connection.
- `folders` can name several windows and worktrees. A proposal has to pick one
  window, by the worktree's folder and not by the common Git folder alone.
- The token shows that the sender can read the user's file, not who it is. The
  click stays the only thing that allows a write.

Still to do there, left out here on purpose:

- A refusal after the right token (rate, trust, size) should carry a reason.
  Today `ggl` can only say that the window did not answer.
- New requests need a higher `PROTOCOL_VERSION`. `ggl` then counts older windows
  as "another version" and doesn't ask them.
- A request has to be bound to one worktree. Trust, the worktree and its HEAD
  have to be checked again at the click, not only when the request arrives.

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
| Whoever takes over the name of a crashed window | Names are random. `ggl` skips a file whose process is gone. The other side has to show a second secret before `ggl` names a repository. The file holds only the SHA-256 of that secret, so reading the file is not enough | Whoever can read the window's memory, or can write the file. Both are the user's own programs, administrators and root |
| A slow, endless or greedy client | 5 seconds for a whole connection, 16 KiB for a message, one request for each connection, 8 connections at a time, 20 requests in 10 seconds | Those who are let in can use up the limits, and `ggl` then gets no answer |

**Modes on Windows.** Node ignores 0700 and 0600 there, apart from the
read-only flag. A new file takes over the rights of its folder, so the file is as
private as the profile. A normal profile lets in the user, administrators and
SYSTEM, but programs can add others for the whole profile, and that happens. An
account with such a right to read gets the first secret. It can't use it: the
pipe's own rights don't depend on the profile, and let it send nothing. Before
the review fixes it got the second secret too, and could have posed as a crashed
window.
