---
summary: >-
  `ggl-blame` was offered to gitoxide on `2026-12-27` in discussion #3434, and
  gitoxide's maintainer declined the same day, so it stays our own AGPL fork.
  Holds the offer, the answer, what it means for the license, and the blame
  work that goes on for our own sake (in progress): symlinks, files that are
  binary for diffs, a rename search that follows one file, text conversion,
  and a wrapper in `ggl-core` for what only we refuse.
---

# Blame offered to gitoxide, and declined (`2026-12-27`)

Status: the offer is closed. The work below is in progress, asked for by the maintainer on
`2026-12-27` and done directly on `main`.

## The offer

The maintainer had the discussion
[GitoxideLabs/gitoxide#3434](https://github.com/GitoxideLabs/gitoxide/discussions/3434)
opened on `2026-12-27`. It offered `ggl-blame` either as a replacement for `gix-blame`, or
beside it first, to be renamed to `gix-blame` once the old one is deleted. It also offered our
tests, and it answered issue
[#3413](https://github.com/GitoxideLabs/gitoxide/issues/3413) about blame problems.

## The answer

Byron, gitoxide's maintainer, answered on `2026-12-27`
([comment](https://github.com/GitoxideLabs/gitoxide/discussions/3434#discussioncomment-20805405)).
The whole answer is:

> No

It gives no reason and doesn't say whether smaller pull requests would be welcome. The maintainer
thanked them, and the discussion is closed.

## What follows

- `ggl-blame` stays our own fork, `AGPL-3.0-or-later AND (MIT OR Apache-2.0)`: our changes are
  AGPL, and what came from `gix-blame` keeps its own license. The maintainer had offered our
  changes under MIT only if gitoxide welcomed a pull request, so nothing is relicensed and the open
  question about Apache-2.0 is moot. AGPL code still may not go out into an MIT project (Mission).
- **The MIT offer has lapsed (maintainer, `2026-12-27`).** Only the maintainer can make a new one.
  No agent offers, relicenses or contributes any part of our changes elsewhere, tests included,
  not even if gitoxide asks later: pass such a request on to the maintainer.
- Don't open pull requests or new discussions there about our blame unless the maintainer asks.
  That is again the state of `2026-11-29`, when the maintainer decided against upstream pull
  requests (F4-09, and Engine gaps).
- gitoxide may still fix some of the same problems on its own. Open there on `2026-12-27`: #3417
  (common tail of a diff) and #3432 (memory of the diff cache), neither of them ours.

## The work

It started as preparation for a pull request, but each part also improves our own blame: fewer
files go to the Git CLI, and two kinds of wrong or slow answers go away.

| Part | What | State |
| --- | --- | --- |
| Symlinks | The module blames symlinks; refusing them moves to `ggl-core` | in progress |
| #3413, case 2 | Files with `-diff`, `binary` or NUL bytes can be blamed | in progress |
| #3413, case 5 | The rename search follows the blamed file only | in progress |
| Text conversion | `ggl-core` never noticed `diff.<driver>.textconv`, so it can answer differently from `git blame` | in progress |
| Random histories | A test that compares blame with Git on generated histories | in progress |
