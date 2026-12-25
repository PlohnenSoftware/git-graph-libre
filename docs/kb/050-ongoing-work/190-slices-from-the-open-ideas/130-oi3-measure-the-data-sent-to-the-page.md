---
summary: >-
  OI3, the last slice and the lowest priority: find out whether the size of the
  commit list sent to the page matters over Remote-SSH. Nothing is built. First
  sizes (`2026-12-25`): 263 KB for 1,000 rows, half of that in a shorter form, but
  56 KB against 50 KB once compressed. Holds the questions, the steps, the limits
  that decide, and what to try if it does matter.
---

# OI3 — Measure the data sent to the page

Status: ready (`2026-12-25`). **Lowest priority: only when no other slice is
left.**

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

Not started. The table above comes from the planning.
