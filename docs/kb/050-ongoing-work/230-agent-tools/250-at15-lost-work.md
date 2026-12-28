---
summary: >-
  AT15, medium (idea 20): find lost commits in the reflog, stashes and
  unreachable objects by path, message or time.
---

# AT15 — Lost work finder

Status: done — awaiting integration

Needs: AT01, AT02

Branch: `agent/AT15`

Pull request title: `feat(agents): find lost work with ggl`

## Touch

- new: `src/agent/commands/lost.ts`
- `src/agent/commands/index.ts`; new: `tests/backend/agent/lost.test.ts`
- `README.md`, `CHANGELOG.md`

## Do

Reuse the parsers of `queries/reflog.ts` and `queries/lostCommits.ts`; the scan
keeps `-c core.commitGraph=false` and its time limit. Recovery is a suggested
command as text. Only what Git still has can be found, and `limits` says so.

## Acceptance

A reset-away commit, a dropped stash and an amended commit are found by each
filter; a cut scan says so.

## Report

- **Agent / date:** Claude Sonnet 5.6, 2026-12-28.
- **Branch and commits:** `agent/AT15` — `5bfc9bf9 G` claim; `a966c67a G
  feat(agents): find lost work with ggl`; `d16a5bbb G` README and changelog;
  then this report.
- **Pull request:** none; an `agents` target is integrated directly.
- **Changelog and docs:** `[Unreleased]` entry; README, "Command line for coding
  agents".
- **Files changed:** `src/agent/commands/lost.ts` (new, 532 lines),
  `src/agent/commands/index.ts` (+2), `tests/backend/agent/lost.test.ts` (new,
  167 lines), `cli.test.ts` and `mcp.test.ts` (the expected tool list gained
  `lost`), `README.md`, `CHANGELOG.md`, this file.
- **Choices made here** (open to change):
  - One command, `lost [--path] [--message] [--since] [--until] [--cursor]`,
    also an MCP tool.
  - Lost means: in the stash list, or held only by a reflog (`rev-list
    --reflog --not --branches --tags --remotes` and every worktree's HEAD), or
    named unreachable by `fsck`. Kept stashes are listed too.
  - Time is the committer time, not when the work was lost. Dates are
    `YYYY-MM-DD` or ISO 8601; a time without a zone is local, a date is UTC.
  - `--message` is a fixed, case-insensitive substring of the whole message.
  - `--path` matches a file or folder, both sides of a rename, and a stash's
    untracked files. Merges are compared with their first parent.
  - The index and untracked parts of a stash are folded into the stash.
  - The 30 s scan limit covers `fsck` only, so a cut scan still answers with
    the stash list and reflog commits, and `limits` says it was cut.
  - 30 commits and about 32 KiB a page; at most 5,000 lost commits examined and
    5,000 reflog entries read for their messages.
  - Parsers reused: `parseReflogRecords`, `parseLostCommitRecords`,
    `parseUnreachableCommitHashes`, `runBoundedGitProcess`, and AT14's
    `parseLog`. The reflog format strings are repeated, since `reflog.ts` does
    not export them.
- **Tests added or changed:** 8 in `lost.test.ts`; two expected tool lists.
  Agent tests now 188 passed, 1 skipped.
- **Gates:** `vitest run --project backend tests/backend/agent --testTimeout
  60000`: 15 files passed. Strict Biome on the five touched `.ts` files: clean
  after its formatting. `tsc --noEmit` for `src`, `src/webview` and `tests`
  (the last two before a one-argument and a formatting change in `lost.ts`,
  `src` again after it): clean. `node esbuild.js`: built. `lost` and `lost
  --path` run from the bundle on this repository: 270 lost commits, about 2.8 s.
  `kb:check`: passed. `l10n:check` not run (no extension string changed). Full
  test suite, coverage and Sonar: integrator.
- **Acceptance:** a reset-away commit, a dropped stash and an amended commit are
  found by the path, message and time filters: met (one time window holds all
  three; the fixtures share their commit second). A cut scan says so: met,
  tested with a 1 ms limit.
- **Not tested:** a partly cut `fsck` output, `fsck` failures, shallow and
  partial clones, a bare repository, SHA-256, renamed files under `--path`,
  more than 200 or 5,000 lost commits in tests, Linux.
- **Deviations from the slice:** none. `cli.test.ts` and `mcp.test.ts` are
  outside its *Touch* list but are the tool list the slice changes.
- **Follow-ups:** the overview still shows AT15 as ready (integrator's). After
  a rebase the old copies of every commit are listed, which can bury other work;
  a way to hide commits whose change is already on a branch would help. A large
  repository may need more than 30 s for `fsck`.

### Review fixes (`2026-12-28`)

An independent review found these; each was seen failing in a new test first.

- **Held commits listed as lost.** After `git notes add` the notes commit, and
  any commit of another ref such as `refs/keep/one`, showed as kept by reflog.
  "Only a reflog holds it" is now `rev-list --reflog --not --exclude=refs/stash
  --all` and every worktree's HEAD, which replaces the rule under *Choices*.
- **Partial clone.** One reflog-only commit with a rename made the command fail
  in a `--filter=blob:none` clone. Renames are not detected there, and `limits`
  says so. Nothing is fetched.
- **`--path` spellings.** `./src/x`, `src//x` and, on Windows, `src\x` answered
  "nothing lost found". The path is normalized; an empty or absolute one, or one
  that leaves the repository, is bad input. `.` filters nothing.
- **Stash without a reflog.** After `git reflog expire --all` the commit of
  `refs/stash` was missing. It is listed, `keptBy` `stash ref`.
- **`fsck` reason.** A missing blob left the reason in `limits` empty, since Git
  names it on stdout.
- **Impossible dates** such as `2026-02-31` are bad input.
- **Time filter.** A new test has commits that the window leaves out; it passed
  without a code change.

Left open:

- In a treeless clone (`--filter=tree:0`) a reflog-only commit whose trees are
  not there still makes the command fail: `git log --name-status` can't read
  them. Listing such a commit without its files would fix it.
