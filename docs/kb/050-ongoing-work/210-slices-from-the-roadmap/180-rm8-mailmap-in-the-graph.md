---
summary: >-
  RM8, medium, from Phase 10: a setting that shows people's names as the
  repository's `.mailmap` says, in the graph, the details and the author
  filter. Off by default. Statistics does it already.
---

# RM8 — Names from the mailmap

Status: claimed by Claude Sonnet 5.6 on 2026-12-28 00:01

Needs: —

Branch: `feat/mailmap`

Pull request title: `feat(graph): add a setting that uses the repository's mailmap`

Read first: Phase 10 (Future work); "A new setting, for PF9 and PF10"
(`160-parent-fork-slices.md`); `engine/native/core/src/stats.rs`, its part about the
mailmap

## Touch

- `src/backend/queries/loadCommits.ts`, `commitDetails.ts`, `searchCommits.ts`, the author list,
  and what they share for the format of `git log`
- `src/backend/engine/commits.ts`: `useMailmap`, today always `false`; `engine/native/core/src/`:
  `graph.rs`, `details.rs`, `search.rs`, with `Mailmap` from `stats.rs`
- the setting, its texts in all five languages; tests on both sides; `README.md`, `CHANGELOG.md`

## Chosen

- A setting `git-graph-libre.repository.useMailmap`, **off by default**. Off, nothing changes, not
  one argument of a Git command.
- On, the Git CLI answers with the mapped fields (`%aN %aE %cN %cE`), and the engine maps with the
  same code as Statistics. It must read all of Git's sources: `.mailmap`, `mailmap.blob`,
  `mailmap.file`, and `HEAD:.mailmap` in a bare repository.
- Where the engine can't map a name for sure, it steps aside for that request, as Statistics does.
- The author filter lists and matches the mapped names. Find matches what is shown.
- Pictures of people follow the shown e-mail address.
- Blame and the Reflog tab stay as they are. Write them down as follow-ups.

## Tests

Engine against Git, both with the setting on: a changed name, a changed address, both, two old
addresses that become one person, other case in the address, a mailmap that isn't UTF-8, each
source alone and two at once. With the setting off: the arguments are the same as before.

## The engine's version

Leave `2.0.3` as it is. It isn't released yet, so it may still change.

## Report

Not started. The implementer fills in the report template from the slice protocol.
