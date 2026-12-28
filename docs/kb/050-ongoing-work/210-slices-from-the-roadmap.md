---
summary: >-
  Eight slices (`2026-12-26`), RM1 to RM8, made from open items of the roadmap
  that need no decision by the maintainer: SHA-256 in the engine, two wrong or
  slow answers of the engine, worktrees with relative paths, two safety guards,
  and three small settings. Seven are merged (`2026-12-26` to `2026-12-28`);
  RM4 is in progress. Also lists what was left out and why.
---

# Slices from the roadmap (`2026-12-26`)

Status: in progress (`2026-12-28`). RM1, RM2, RM3, RM5, RM6, RM7 and RM8 are
merged. RM4 is being built on branch `perf/worktree-list`. The maintainer asked for them on `2026-12-26`: after the slices from the
open ideas, go on with things from the roadmap.

## Slices

| Slice | What | Size | Priority |
| --- | --- | --- | --- |
| RM1 | SHA-256 repositories in the engine | Medium | Next, chosen by the maintainer (`2026-11-28`); merged (`2026-12-27`) |
| RM2 | Blame when lines reach a commit through two file names | Small | High: a wrong answer; merged (`2026-12-27`) |
| RM3 | A reflog with commits that are gone | Medium | High; merged (`2026-12-27`) |
| RM4 | Worktrees with relative paths, and one way to list them | Small to medium | Normal; in progress (`2026-12-28`) |
| RM5 | An unknown push mode, and commits in the wrong order | Small | High: safety; merged (`2026-12-26`) |
| RM6 | The order of the repository list | Small | Normal; merged (`2026-12-26`) |
| RM7 | Choose the branches that the graph starts with | Small to medium | Normal; merged (`2026-12-26`) |
| RM8 | Names from the mailmap | Medium | Normal; merged (`2026-12-28`) |

They don't depend on each other. RM1 to RM4 and RM8 change the engine, so they may
touch the same files there. All start from the commit that adds this page.

Where a page says "Chosen", an agent has picked the smallest safe way, because the
roadmap doesn't say. The maintainer can still change it in the pull request.

## Left out for now

| Item | Why |
| --- | --- |
| Commit details docked at the bottom (Phase 2) | Large, and its look needs the maintainer |
| Emoji and the message inside the graph (Phase 10) | Come after PF10, which formats the message (merged `2026-12-26`) |
| Code review state (Phase 10) | Needs a plan first |
| VS Code's own Source Control view | An idea without a decision |
| Reftable in the engine | gitoxide can't read it yet |
| The 25 tools for AI coding agents | The maintainer wants no slices for now |

## Rules

The protocol, the claims and the report template are the same as for "Slices from the
parent fork's issues (`2026-12-24`)" (Ongoing work).
