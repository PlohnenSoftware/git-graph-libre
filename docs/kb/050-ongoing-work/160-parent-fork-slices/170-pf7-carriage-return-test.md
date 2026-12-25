---
summary: >-
  PF7, tiny: a parity test that a stray `\r` in a commit message hides no commit,
  with both backends. The behavior is already right, measured `2026-12-24`. Holds
  the messages to use and the text to expect. Tests only.
---

# PF7 — A test for `\r` in commit messages

Status: claimed by Gemini Helium (agy) on 2026-12-25 01:57

Needs: —

Upstream issue: [#80](https://github.com/asispts/neo-git-graph/issues/80). **Don't
open the link in its thread.** It leads to the source of Git Graph after it left
the MIT license (Licensing).

Branch: `test/carriage-return-in-messages`

Pull request title: `test(graph): cover commit messages that contain a carriage return`

This changes nothing for users. If the maintainer doesn't want it in the release
notes, commit it together with another slice.

## Touch

- `tests/backend/engine/encodingParity.test.ts`

## Why

Upstream splits Git's output at line ends, so a lone `\r` in a message cuts a
commit in two and hides the ones after it. We separate the fields with NUL
characters, so we don't have the bug. But no test protects that.

## Steps

`repoWithRawCommit()` and `bothBackends()` in that file already do what is needed:
they write a commit with exact bytes and read it through both backends. Add one
test with these messages, and check the subject and the number of commits:

| Message | Subject to expect |
| --- | --- |
| `left\rright\n` | `left\rright` |
| `crlf subject\r\n\r\nbody one\r\nbody two\r\n` | `crlf subject` |
| `bare\r\rcr body\r` | `bare\r\rcr body` |

Measured on `2026-12-24` with Git 2.56.1 and engine `2.0.2`: a repository with five
such commits shows all five through both backends, with the same text. The body of
the second one in commit details is `crlf subject\n\nbody one\nbody two`.

## Acceptance

- The test passes with both backends. Without a built engine, the half for the CLI
  still runs, as in the tests beside it.
- No file under `src/` changes. If the test fails, stop and report: then there is
  a bug.

## Checks

The commands are in the register.

## Report

Not started.
