---
summary: >-
  Paused `2026-12-25` and later mostly merged (`main` `d4a488d5`): PF1–PF7,
  PF9, FG1 (parts 1 and 2), FG2, FG4, FG5, WT1, WT2, and OI1 are on `main`;
  PF8 and WT3 are claimed with no code yet; PF10, OI2, and OI3 are unstarted.
  Keeps the earlier paused-run record below.
---

# Progress of the slice agents (`2026-12-25`)

**Updated `2026-12-25` (`main` `d4a488d5`).** Later the same day, PF1–PF7,
PF9, FG1 (parts 1 and 2), FG2, FG4, FG5, WT1, WT2, and OI1 were merged onto
`main`, together with MM6 (multi-merge sort date), CFG (included Git config
identity), and pruning merged branches of leftover worktrees. PF8 and WT3 have
claim commits only (no code yet); PF10, OI2, and OI3 are not started. The
section below is the earlier paused-run record.

The maintainer asked for the slices to be built by headless `agy` agents, with
Google's models and the Claude models inside `agy`. Work stopped because both
five-hour quotas ran out and the computer ran low on memory. Everything is
committed and signed. **All branches exist only on the maintainer's computer.**

Each worktree is `ggl-<slice>` in the `.ggl-wt` folder beside the checkout. All
branches start at `4973d353`, which was not on GitHub then either.

## Done and reviewed

| Slice | Branch | Agent |
| --- | --- | --- |
| WT1 | `fix/diff-keeps-git-folder` | Claude Sonnet 5.5 |
| PF4 | `feat/reset-keep` | Gemini 4 Hydrogen |
| PF5 | `feat/dropdown-filter-wildcards` | Gemini 4 Carbon |
| PF7 | `test/carriage-return-in-messages` | Gemini Helium |
| FG5 | `perf/find-marks-rows` | Gemini 4 Neon |

All five together were merged in a throwaway worktree and tested:

- 3,971 TypeScript tests passed and 26 failed. The same 26 fail on `main`; see
  "Windows test-suite findings".
- The type checks, strict Biome, the translation check and the knowledge base
  check passed.
- Only `CHANGELOG.md` conflicts, because four of them add an entry.
- **Not done:** coverage, SonarQube, and a try in a real VS Code window.

## Unfinished

The last commit of PF1, PF9 and FG2 is a `wip` commit: saved in a hurry and
**untested**. Nobody has reviewed these six yet.

| Slice | Branch | State |
| --- | --- | --- |
| PF1 | `fix/start-with-any-git-path` | Code looks complete, last part untested. Begun by Claude Sonnet 5.5, continued by Gemini 4 Neon. Missing: changelog, report |
| PF2 | `feat/find-nested-repositories` | Code and docs committed. The agent was reading its own changes. Missing: report |
| PF9 | `feat/color-commit-types` | Setting committed, colors in the `wip` commit. Missing: changelog, report |
| FG2 | `feat/file-icons-from-theme` | Theme reader committed, the message to the page in the `wip` commit. Missing: the icons in the page, changelog, report. Built by Gemini 4 Neon, although the claim names Claude Sonnet 5.5 |
| FG4 | `fix/any-git-language` | Three fixes committed. Missing: a check that all steps are done, changelog, report |
| FG1 | `perf/engine-commit-graph` | Only the initial code from before. Claude Opus 5.5 claimed it and changed nothing |

## How to go on

1. The scripts, prompts and logs are in `.ggl-wt/agy-dispatch`, outside this
   repository. `agy usage` shows the quotas.
2. In Git Bash, `bash resume.sh 0 pf1 pf2 pf9 fg2 fg4 fg1` continues each agent's
   own conversation. FG1 starts from its prompt. At most three run at a time, and
   each waits for 2.5 GB of free memory. The script has been checked for syntax
   only. `node status.mjs` shows the progress, and `events.txt` the finished ones.
3. Review each slice as "Multi-agent releases" (Rules) says, then push the
   branches and open the pull requests. The agents could not push, so no commit
   names a pull request.

Later slices, when these are integrated:

- PF3 after WT1, PF6 after PF5, PF8 after PF3.
- OI1 and FG1 part 2 after FG1.
- WT2 and OI2 one after the other, after PF9: all three add settings. WT3 after
  WT1 and WT2.
- PF10 last. OI3 needs a server from the maintainer.

## What we learned

- **Eight agents at once are too many here.** With 16 GB, the computer ran out of
  memory as soon as a full test run started beside five of them.
- **Quota.** Two Claude agents used the whole five-hour limit in four minutes, and
  half of the weekly one. Gemini's five-hour limit lasted about 25 minutes.
- **`agy` ignores deny rules** given with `--settings`. The scripts block pushing,
  `gh` and package installs through the environment instead.
