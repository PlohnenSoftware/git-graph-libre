---
summary: >-
  GGL4Agents slice plan (`2026-12-27`), asked for by the maintainer: AT00 to
  AT21 build the 25 ideas of "Tools for AI coding agents", and the other
  unfinished slices (RM3, RM4, RM8, OI3, OI5) are placed in the same order.
  Holds the slice table, dependencies, shared files, PR order, gates and the
  integration log. AT00 to AT20 are integrated on `agents`.
---

# Agent tools (GGL4Agents)

Status: in progress (`2026-12-30`). AT00 to AT20 are integrated on
`agents`, with the AT10 policy now applied to proposed rebases; AT21 is next.
AT19's redesigned commit path has had no independent review (see the log).
Owed: the wave gate with coverage and SonarQube. The maintainer asked for
multi-agent implementation, which replaces "no slices for now" in the memorandum
"Tools for AI coding agents (`2026-12-25`)" (Future work). That page stays the
reference for what each idea can and can't do.

Follow Multi-agent releases (Rules). This page lists only what differs:

- Slice IDs `AT00` to `AT21`, decisions `AD1` to `AD7` (first subsection).
- Branches `agent/AT<nn>`, target branch `agents`. Rebase each slice branch onto
  `agents`, then fast-forward `agents` to its tip. The pull request landing
  procedure applies only to a `main` target ("Multi-agent releases", Rules).
- Every AT slice also reads "Interface and safety contract" (second subsection).
- No release number yet. The integrator picks it at the release. No engine
  source changes in any AT slice.
- On the maintainer's Windows PC the worktrees go where the integrator's
  dispatch says; the `/home/zam/...` path of the standing rule is another
  machine's.

## Slices

| Slice | Ideas | What the user gets | Needs | Size |
| --- | --- | --- | --- | --- |
| AT00 | (bug) | Rebase prediction asks for Git 2.45, not 2.40 | — | Tiny |
| AT01 | 2, 3, 6, 17 | `ggl brief` and `ggl trust`: the first, smallest core | — | Medium |
| AT02 | 1 | Backend no longer pulls `vscode` in through `utils/path.ts` | — | Tiny |
| AT03 | 1, 5 | Local MCP server and `batch` | AT01 | Medium |
| AT04 | 1, 2 | VS Code setup: setting, `ggl` in terminals, MCP registration | AT03 | Medium |
| AT05 | 4 | Size-limited `diff` and `show` | AT01, AT02 | Medium |
| AT06 | 7 | Ready-made instructions for agents | AT04 | Small |
| AT07 | 8 | `conflicts`: would merge, cherry-pick or rebase conflict | AT00, AT01, AT02 | Medium |
| AT08 | 10 | `overlap` across worktrees and branches | AT05 | Medium |
| AT09 | 13, 14 | `ancestry` and `contribution` | AT07 | Medium |
| AT10 | 9, 11 | `check` with a safety policy file | AT09 | Medium |
| AT11 | 12 | `conflict-packet` for a running operation | AT01, AT02 | Small |
| AT12 | 16 | `changes` since the last call | AT05 | Medium |
| AT13 | 15 | `handoff` package | AT07, AT09 | Small |
| AT14 | 18, 19 | `search` history and `why` a line is here | AT01, AT02 | Medium |
| AT15 | 20 | `lost` work finder | AT01, AT02 | Medium |
| AT16 | 24 | Worktree board tab | AT08 | Large |
| AT17 | 21 | Protected local channel to the window | AT04 | Medium |
| AT18 | 21, 22 | Agent proposes a rebase, the person confirms, stale plans refused | AT17 | Medium |
| AT19 | 21, 22 | Agent proposes a commit with exact hunks | AT18 | Large |
| AT20 | 23 | Checkpoints with one-click restore | AT18 | Large |
| AT21 | 25 | Shared warm engine (optional) | AT17, maintainer go-ahead | Small |

All 25 ideas are covered. The first useful product is AT01 alone.

## Other unfinished slices

| Slice | State | Order here |
| --- | --- | --- |
| RM3 | Integrated on `main` (#166) | Done |
| RM4 | Dispatched `2026-12-28`, targets `main`. Engine and its callers | Beside wave 3 |
| RM8 | Integrated on `main` (#167) | Done |
| OI5 | Integrated on `main` (#168) | Done. It holds the same minimum fix as AT00, so the two conflict when `agents` and `main` meet |
| OI3 | Ready, lowest priority, needs a server | Last, when nothing else is open |
| #120 | `sznorbert07` will build it | Not ours; expect conflicts in webview files |
| #42 | On hold | Not planned |

Left out because nothing is planned in slices or a decision is missing: docked
commit details (Phase 2), emoji, inline body and code review (Phase 10), VS
Code's Source Control view, reftable, F3-06 (needs TQ1 read as a date
scrubber), Phase 17's D5 and D48 display half, the maintainer-led D30 posts.
The failing Windows tests are a known gap, not a slice.

Checked against `main` `f2321bdb`: RM1, RM2, RM5, RM6, RM7 are on `main`. The
status lines of the F2 and F3 pages were corrected on `main` on `2026-12-28`.

## Waves and pull request order

Slices in one wave may be built in parallel. They land in the order written.

| Wave | Land in this order |
| --- | --- |
| 0 | AT00, AT01, AT02, RM3, RM4 |
| 1 | AT03, RM8, AT04 |
| 2 | AT05, AT07, AT11, AT14, AT15 |
| 3 | AT06, AT08, AT09, AT12 |
| 4 | AT10, AT13, AT16 |
| 5 | AT17, AT18, AT19, AT20 |
| Later | AT21, OI3 |

## Shared files

| File | Slices | Rule |
| --- | --- | --- |
| `src/agent/commands/index.ts` | every command slice | One import and one entry each; rebase in landing order |
| `package.json`, `package.nls*.json`, `l10n/*.json` | AT04, AT06, AT16, AT18, AT19, AT20, RM8 | Never two in parallel |
| `src/types.ts`, `src/extension/messageHandler.ts` | AT18, AT19, AT20 | Serial by the table above |
| `README.md`, `CHANGELOG.md` | all | Keep both entries on rebase |

AT00 also edits the five `l10n` bundles. It lands first.

## Gates

Slice checks, run by the slice agent:

```bash
npx biome check --config-path biome.strict.jsonc --error-on-warnings <touched files>
pnpm run typecheck
pnpm exec vitest run --project backend tests/backend/agent   # plus the tests the slice names
pnpm run l10n:check   # when a string changed
pnpm run kb:check     # when docs/kb changed
node esbuild.js       # when a bundle entry changed
```

Integration runs the full gate and wave gate of Multi-agent releases, up to
SonarQube `OK`. Before AT04 is released, try the launcher from PowerShell, cmd
and Git Bash on Windows and from a shell on Linux (the `mbp` laptop), with VS
Code closed. A packaged VSIX must contain `out/ggl.js`.

## Integration log

Slices before `2026-12-28` were integrated without an entry here.

| Date | Slice | Tip | Built by | Notes |
| --- | --- | --- | --- | --- |
| `2026-12-28` | AT07 | `ffe17d88` | see its report; fixes: Claude Sonnet 5.6 | Independent review (Claude Opus 5.6) first: 4 must-fix findings, the worst a false "clean" from the wrong `.gitattributes` |
| `2026-12-28` | AT15 | `ba3daec8` | see its report; fixes: Claude Sonnet 5.6 | Same review: 3 findings, the worst commits listed as lost although a ref holds them |
| `2026-12-28` | AT12 | `90c39db5` | see its report; fixes: Claude Sonnet 5.6 | Same review: 4 findings, the worst uncommitted work hidden and counted as seen |
| `2026-12-28` | AT17 | `0075de09` | Claude Opus 5.6, fixes too | Independent security review (Claude Opus 5.6): authentication, limits and trust held; 2 must-fix findings in cleaning up files on Windows. The window's own token is now stored only as a hash |
| `2026-12-28` | AT16 | `8b71a6fe` | Claude Sonnet 5.6, fixes too | Independent review (Claude Opus 5.6): 4 must-fix findings, the worst that a worktree on an unreachable share stopped the extension host for 18 seconds |
| `2026-12-28` | AT09 | `6d967b6c` | Claude Sonnet 5.6, fixes too | Independent review (Claude Opus 5.6) with 5,710 generated histories: 2 must-fix findings, the worst a false `likely` when the target moved a file to a name with `merge=union`. The integrator repeated the reviewer's probes on the fixed code |
| `2026-12-29` | AT10 | `ec34a685` | Claude Sonnet and Opus 5.6; fixes by Claude Opus 5.6 and Muse Code | Claude Opus 5.6 review: 6 must-fix findings, the worst a force push of a protected branch allowed under an alias. Muse Code review of the fixes: more of the same, the worst a protected branch deleted on the remote. The last fixes had no independent review; `tests/backend/agent` passed on Linux (470, 2 skipped) |
| `2026-12-29` | AT13 | `38ad0daa` | Muse Code and Claude Sonnet 5.6; see its report | Claude review: the findings were fixed and reported; the fixes had no second review. `tests/backend/agent` passed on Linux (509, 2 skipped) |
| `2026-12-29` | AT18 | `5188cc7b` | Muse Code; fixes by Muse Code and Claude Opus 5.6 | Claude Opus 5.6 reviewed twice (5 and then 3 must-fix findings); Muse Code reviewed the last fixes and rated them ready. Owed: `propose-rebase` does not yet apply the AT10 policy |
| `2026-12-30` | AT18 policy | `14e11c3f` | Muse Code; one fix by Claude Sonnet 5.6 | `propose-rebase` now applies the AT10 policy. A second independent review found nothing that must be fixed; its open minor points are on the slice page. Backend agent, runner, extension and rebase editor tests on Windows: 831 passed, 10 skipped, 2 `gitPathRescan` startup tests failed under load; that file alone passes 24/24 |
| `2026-12-30` | AT20 | `51128e4c` | Claude Opus 5.6, fixes too | Landed before AT19, which will conflict with it (see its slice page). Three independent reviews with 2, 2 and 1 must-fix findings: the worst an edit that a restore wrote over with no copy left, the last that no restore worked on Windows in VS Code 1.101 and 1.102. The fixes of the last one had no further review. Whole suites on Linux at `b3851ca7`: backend 3,374 passed, 3 failed; webview 2,073 passed, 1 failed; the same four fail without AT20. `tests/backend/agent` and `tests/backend/extension` on Windows: 1,117 passed, the 2 `gitPathRescan` startup tests failed as before. Not tried in a real VS Code window |
| `2026-12-30` | AT19 | `4cc0a739` | See its report; merge resolved by Claude Sonnet 5.6 | **The redesigned commit path was not independently reviewed: the review was stopped.** The maintainer asked to merge and skip reviews for now. The merge with AT20 got only the typecheck, `l10n:check` and `kb:check`; no tests, esbuild, Biome check of the whole tree or SonarQube ran on the merged tree |

On Linux with Git 2.98.0, `tests/backend/agent` passes after AT12 (258 tests),
and with `agentTools` and `gitPathRescan` after AT17 (343 tests).

**Before a release of AT17:** the description of `agentTools.enabled` and the
question that turns it on must mention the window channel. AT18 does it, since it
changes the same translation files.

**Known failures on `agents`, not from these slices** (whole suites, Linux, at
`c4068d91`): `syncBranch` (pre-push hook), `loadCommits/list` (stale
commit-graph) and `blameData` (ignore file). Git 2.98 and Linux cause them, and
`main` fixed them in #169, so they end when the two branches meet.
`commitDetailsFileIcons` (1,000 files) and `graphOrder` (2,000 graphs) only run
into the 5 second limit on a slow computer, on `main` too for the first.

**Still owed:** the wave gate with coverage and SonarQube.
