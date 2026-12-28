---
summary: >-
  OI3, the last slice and the lowest priority: find out whether the size of the
  commit list sent to the page matters over Remote-SSH. Nothing is built. First
  sizes (`2026-12-25`): 263 KB for 1,000 rows, half of that in a shorter form, but
  56 KB against 50 KB once compressed. Holds the questions, the steps, the limits
  that decide, and what to try if it does matter. Measured `2026-12-28`: plan the
  fingerprint, not the short form.
---

# OI3 — Measure the data sent to the page

Status: done (`2026-12-28`), measured with a stand-in; see the report.

Needs: —

Branch: none. The result goes into this page.

## Question

Every load sends all loaded commits to the page in full: the author's name and
address again for each commit, and each parent as a full hash. A refresh in which
nothing changed sends everything again. The page then compares it and finds that
it is the same (`isCommitListUnchanged()`, `src/webview/main.ts:1866`).

On one computer that hardly matters. In a Remote-SSH window, the extension runs on
the server and the page on the user's computer, so all of it crosses the network.
**Is that ever slow enough to notice?**

## What we know

Measured `2026-12-25` on this repository, engine 2.0.2, without VS Code. "Short"
lists each author once and gives a parent on the page as its row number.

| Rows | Today | Short | Today, compressed | Short, compressed |
| --- | --- | --- | --- | --- |
| 250 | 68 KB | 33 KB | 15 KB | 14 KB |
| 1,000 | 263 KB | 130 KB | 56 KB | 50 KB |
| 2,294, all | 627 KB | 321 KB | 140 KB | 126 KB |

- **The short form saves half, but nearly nothing once compressed.** So the first
  question is whether VS Code compresses the connection.
- Writing and reading the text takes 1 ms for 1,000 rows. The computer isn't the
  problem, only the network could be.
- By calculation, not measured: 263 KB take 21 ms at 100 Mbit/s, and 210 ms at 10
  Mbit/s.

## Steps

Build nothing for the product. Any code for measuring stays in a scratch folder.

1. **Does VS Code compress it?** Open a repository through Remote-SSH, load 1,000
   rows, and compare the bytes on the connection with the size of the message.
   Look at the setting for SSH's own compression too (`Compression` in the user's
   SSH configuration).
2. **How long does it take?** Note the time when the extension calls `postMessage`
   (`src/extension/messageHandler.ts:1296`, `loadCommits`) and when the page
   receives it. The two computers have different clocks, so let the page send a
   short answer and take half of the time for an empty message off.
3. Do it for 250, 1,000 and 5,000 rows, on a fast connection, and on one slowed
   down to 10 Mbit/s with a delay of 50 ms. Median of 5.
4. **How often does an unchanged refresh happen?** Work for 30 minutes in a real
   repository and count the loads, and those where the page found no change. The
   watcher triggers most of them.
5. For comparison: how long does the whole load take, from the click to the drawn
   rows? FG3 has the times for drawing.

Use a server that the maintainer names. Don't write its name or address into this
repository.

## What decides

| Result | Then |
| --- | --- |
| Under 50 ms for 1,000 rows at 10 Mbit/s | Close this. Write the numbers here |
| Slower, and many refreshes change nothing | Plan the fingerprint first |
| Slower, and the connection isn't compressed | Plan the short form too |

The numbers are a suggestion, open to change by the maintainer.

## If it does matter

**A fingerprint** is the better first step. The page sends along what it has: a
hash over the rows, HEAD and "more available". If the new list has the same one,
the answer is only "unchanged". That saves everything in the most common case, and
compression can't do it as well. Take care that it covers exactly what
`isCommitListUnchanged()` compares, and the rows of stashes and uncommitted
changes. A wrong "unchanged" shows an old graph, which is worse than a slow one.

**The short form** touches every reader of a commit in the page: Find, details,
selection, avatars. Unpack it once when the message arrives, so that the rest
stays as it is.

## Not in this slice

- Building either of the two.
- Sending only the visible rows. The maintainer dropped that on `2026-12-25`.

## Report

Measured `2026-12-28`. Nothing was built into the product.

**Verdict: not closed. Plan the fingerprint. Don't plan the short form.** At 1,000
rows on a 10 Mbit/s link the message takes 88–97 ms (25 ms of it is the link's
delay), over the limit of 50 ms. VS Code already compresses the connection, so the
short form would gain about 10 ms. The share of refreshes that change nothing is
high, but it is an estimate (below). At the first page of 250 rows the cost is
about 20 ms, and nothing needs doing there.

**Not measured in a real Remote-SSH window.** The laptop used as the server had no
VS Code server matching the client, and getting one needs a download. The times
come from a stand-in: a script on the Linux laptop, a script on the Windows PC
standing for the page, a real SSH tunnel between them, and compression set up as
VS Code does it.

### 1. Does VS Code compress it? Yes (read from the code, not from the wire)

- With `remote.SSH.useExecServer` (the default), Remote-SSH 0.128.0 asks the VS
  Code command line on the server for `compress: true`. It compresses with raw
  deflate, level 2 (`cli/src/tunnels/socket_signal.rs` on VS Code's `main`), and
  the extension inflates it on the client.
- Without it, the desktop window uses the browser's WebSocket (VS Code Insiders
  1.152.0 registers it for this), which offers `permessage-deflate`. The server
  accepts unless it was started with `--disable-websocket-compression`.
- SSH's own `Compression` is off here (the default). Turning it on changed nothing
  on top of VS Code's compression.

### Sizes (kB)

The message as `loadCommits` returns it, from the Git CLI backend, default
settings. "On the wire" includes the second round of JSON escaping that the
message gets between the extension host and the window.

| Repository, rows | Message | On the wire | Level 2 | Level 6 | Short, level 6 |
| --- | --- | --- | --- | --- | --- |
| This one, 250 | 70 | 77 | 15.5 | 14.3 | 13.4 |
| This one, 1,000 | 278 | 302 | 63.5 | 58.7 | 54.3 |
| This one, all 2,757 | 774 | 842 | 185 | 172 | 159 |
| git.git, 250 | 69 | 75 | 18.6 | 17.4 | not measured |
| git.git, 1,000 | 270 | 295 | 72.8 | 67.7 | 57.4 |
| git.git, 5,000 | 1,342 | 1,466 | 354 | 328 | not measured |

- "Short" here gives each row as a list without field names. With the field names
  kept, it saves only about 37% before compression, not half (1,000 rows: 176 kB).
- Sending the same message again costs almost as much as the first time (59 kB
  for 1,000 rows): deflate looks back only 32 kB.
- Writing and reading the JSON takes 3–4 ms for 1,000 rows on the laptop.
  Hashing what the page compares takes about 1 ms.

### 2. and 3. How long does it take?

Milliseconds from just before the message is turned into text until the other side
has parsed it, taken as the answer's arrival minus half of an empty exchange.
Median of 5, level 2 (the default path). The slowed link is a relay on the client
that caps each direction at 10 Mbit/s and delays it by 25 ms (round trip 50 ms).

| git.git rows | LAN | 10 Mbit/s, no delay | 10 Mbit/s, 25 ms each way | 10 Mbit/s, 50 ms each way |
| --- | --- | --- | --- | --- |
| 250 | 3 | 19 | 46 | 69 |
| 1,000 | 10 | 67 | 93 | 119 |
| 5,000 | 55 | 344 | 361 | 394 |
| 1,000, short form | 8 | 64 | 83 | 113 |
| 1,000, not compressed | 10 | 242 | 266 | 292 |

- This repository at 1,000 rows: 14, 62, 88 and 115 ms.
- On the slowed link, level 6 (the WebSocket path) is within 10% of level 2.
- The page's "delay of 50 ms" can mean the round trip or each way, so both are
  given. The delay can't be saved. What the size alone adds over an empty message
  on the slowed link is 62–67 ms at 1,000 rows, 18–19 ms at 250 and 334–343 ms at
  5,000. So 1,000 rows are over the limit under every reading, but not by much.
- A second run agreed within 10%. The server was also running other test jobs
  (load 4–5 on 4 threads at the quieter run, over 30 during part of the other).
  On the slowed link the bandwidth decides, so the load hardly showed.
- The relay doesn't model TCP slow start on a long link, or packet loss. A
  connection that has been idle would likely be slower.

### 4. How often does a refresh change nothing? Estimate only

A 30-minute session was not run. Instead, the extension's own log on the
maintainer's Windows PC (14 log files, 915 commit loads, local repositories, not
Remote-SSH) was compared with each repository's reflog. In 692 loads (76%) the
load before was for the same repository, had the same row count, and no ref had
moved in between. Among loads with the same repository and row count, that is 93%.

- This is a guess at "unchanged", high rather than low: the log doesn't say what
  started a load or what the page decided, and a changed filter or setting, or a
  new tag, can change the list without a reflog entry.
- By the code, most such loads are expected: `RepoFileWatcher` refreshes on every
  file saved in the working tree, which changes no commit row.
- 30-minute windows with any load: median 11 loads, mean 18, most 141.

### 5. The whole load, for comparison

Not measured from click to drawn rows. From parts:

- Extension side of `loadCommits`, 1,000 rows, same log: median 94 ms, 90th
  percentile 298 ms (252 loads).
- Drawing 1,000 rows (FG3): 142 ms the first time, 93 ms for a refresh.
- So the 60–70 ms that the size adds on a 10 Mbit/s link is about a quarter of a
  load of 1,000 rows. `loadRepoInfo` and `loadBranches`, which a refresh also
  runs, are not in these numbers.

### For planning the fingerprint

- It saves the 62–67 ms at 1,000 rows and about 340 ms at 5,000 on a 10 Mbit/s
  link, only when nothing changed. Most of those refreshes are the watcher's,
  where nobody is waiting for a click. It also saves the page parsing and
  comparing.
- `isSameCommitNode()` (`src/webview/main.ts:2057`) compares hash, refs, parents
  and signature only. An "unchanged" load still takes the uncommitted-changes row
  from the new list (`finishUnchangedCommitLoad`), so the short answer must carry
  that row.
- `isCommitListUnchanged()` is now at `src/webview/main.ts:2046`, not 1866.
