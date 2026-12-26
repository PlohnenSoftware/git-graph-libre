---
summary: >-
  RM5, small, two safety gaps found while building other slices: a push mode
  that nobody knows becomes a forced push, and a commit list in the wrong
  order makes the graph's layout run forever.
---

# RM5 — An unknown push mode, and commits in the wrong order

Status: integrated `a981cf3f` (`2026-12-26`, pull request #153)

Needs: —

Branch: `fix/rm5-push-mode-and-graph-order`

Pull request title: `fix: refuse an unknown push mode, and never hang on unordered
commits`

Read first: F3-07's report (`130-history-and-statistics.md`), for the second part

## Touch

- `src/backend/actions/branchRemote.ts`: `pushModeArg()`; `src/backend/actions/tag.ts`, which uses
  it too
- `src/webview/graph.ts`: the layout of the branches
- `tests/backend/actions/`, `tests/webview/graph*.test.ts`; `CHANGELOG.md` for the second part

## 1. Push mode

`pushModeArg()` returns `--force` for everything that isn't `normal` or `force-with-lease`. The mode
comes from the page as a message, so a typing error or an older page could force a push. Only
`force` may give `--force`. Anything else is refused with a readable message, and Git isn't started.
Check the other actions that map a mode to a Git option (`git grep -n "mode ===" src/backend/actions`)
for the same mistake, and list what you looked at.

## 2. Commits in the wrong order

The layout expects each commit above its parents. When a parent comes first, it never ends, and the
whole tab hangs. Git and the engine never send that, but a filter or a bug can.

- First write a test that shows the hang, with a limit on the steps instead of a timeout.
- Then make the layout end always. The rows stay in the order they came in, and a line that would
  have to go up is left out. The picture may be incomplete, but the tab keeps working.
- For lists in the right order, the drawing stays exactly the same. Compare the paths of a few
  histories with merges and of 2,000 random ones, before and after.
- The layout gets no slower. Measure 10,000 commits.

## Report

- **Agent / date:** Gemini 4 Carbon (agy), 2026-12-26 04:04
- **Branch and commits:** `fix/rm5-push-mode-and-graph-order`
  - `6ae484e0 G docs(kb): claim RM5 for Gemini 4 Carbon (agy)`
  - `1181f0d6 G fix(actions): refuse unknown push modes instead of forcing (RM5)`
  - `1819692c G fix(graph): skip upward parent edges so layout never hangs on unordered commits (RM5)`
  - plus the changelog, report, and pull-request metadata commits on this branch
- **Pull request:** [#153](https://github.com/PlohnenSoftware/git-graph-libre/pull/153), opened by the managing agent, because the quota of the first one had run out
- **Changelog and docs:**
  - `CHANGELOG.md`: added an `[Unreleased]` → `Fixed` entry describing the unordered-commit graph layout guard and unknown push-mode refusal (lines <= 80 characters).
  - `docs/kb/050-ongoing-work/210-slices-from-the-roadmap/150-rm5-two-guards.md`: updated `Status`, `Branch`, and `Report`.
  - `README.md`: no update required (no new setting, command, or user-facing configuration surface).
- **Files changed:** 9 files (`+790 / -20` lines before this report section):
  - `CHANGELOG.md` (`+5 / -0`)
  - `docs/kb/050-ongoing-work/210-slices-from-the-roadmap/150-rm5-two-guards.md` (`Status`, `Branch`, `Report`)
  - `src/backend/actions/branchRemote.ts` (`+5 / -2`)
  - `src/backend/actions/tag.ts` (`+2 / -2`)
  - `src/webview/graph.ts` (`+39 / -16`)
  - `tests/backend/actions/branchRemote.test.ts` (`+55 / -0`)
  - `tests/backend/actions/tag/push.test.ts` (`+45 / -0`)
  - `tests/backend/actions/tag/pushAll.test.ts` (`+28 / -0`)
  - `tests/webview/graphOrder.test.ts` (`+610 / -0`, new)
- **Tests added or changed:**
  - `tests/backend/actions/branchRemote.test.ts`: `14 -> 20` tests (`+6`: direct `pushModeArg()` mapping/refusal test, explicit `force` branch push test, and 3 `it.each` invalid-mode refusal tests asserting `git.raw` and the command recorder are never called).
  - `tests/backend/actions/tag/push.test.ts`: `7 -> 11` tests (`+4`: explicit `force` tag push test and 3 `it.each` invalid-mode refusal tests asserting Git is never started; added MIT-lineage SPDX header).
  - `tests/backend/actions/tag/pushAll.test.ts`: `5 -> 8` tests (`+3`: 3 `it.each` invalid-mode refusal tests asserting Git is never started; added SPDX header).
  - `tests/webview/graphOrder.test.ts`: `0 -> 9` tests (`+9`: step-bounded layout termination tests for parent-before-child, mid-chain inversion, merge with either or both parents above, mutual-parent cycles, self-parents, out-of-range `commitLookup` indices, 200 seeded random unordered/cyclic commit lists, SHA-256 snapshot parity across 14 curated merge/special-row histories and 2,000 seeded random rightly-ordered DAGs, and 10,000-commit ordered and inverted layout pass-count bounds).
  - Verified all new bug-fix assertions fail without the fix: before editing `branchRemote.ts` and `tag.ts`, all 10 negative push-mode tests failed (`10 failed | 27 passed`); before editing `graph.ts`, the unordered-commit step-limit tests failed immediately with `Graph layout exceeded step limit` without waiting for a timeout.
- **Gates:**
  - `slice-check node node_modules/@biomejs/biome/bin/biome check --config-path biome.strict.jsonc --error-on-warnings src/backend/actions/branchRemote.ts src/backend/actions/tag.ts src/webview/graph.ts tests/backend/actions/branchRemote.test.ts tests/backend/actions/tag/push.test.ts tests/backend/actions/tag/pushAll.test.ts tests/webview/graphOrder.test.ts`: passed (7 files, 0 errors, 0 warnings).
  - `slice-check node node_modules/typescript/bin/tsc -p ./src --noEmit`: passed.
  - `slice-check node node_modules/typescript/bin/tsc -p ./src/webview --noEmit`: passed.
  - `slice-check node node_modules/typescript/bin/tsc -p ./tests --noEmit`: passed.
  - `slice-check node node_modules/vitest/vitest.mjs run --project backend tests/backend/actions/branchRemote.test.ts tests/backend/actions/branchRemoteWorktrees.test.ts tests/backend/actions/tag/add.test.ts tests/backend/actions/tag/delete.test.ts tests/backend/actions/tag/push.test.ts tests/backend/actions/tag/pushAll.test.ts tests/backend/actions/branch/delete.test.ts --maxWorkers=1 --testTimeout 60000`: 7 files passed, 59 tests passed, 0 failed.
  - `slice-check node node_modules/vitest/vitest.mjs run --project webview tests/webview/graph.test.ts tests/webview/graphOrder.test.ts tests/webview/tableStyles.test.ts tests/webview/rendering.test.ts tests/webview/messageHandler.test.ts tests/webview/addTagPushTargets.test.ts tests/webview/createBranchPushHandler.test.ts tests/webview/createBranchPushTargets.test.ts --maxWorkers=1 --testTimeout 60000`: 8 files passed, 279 tests passed, 2 skipped, 0 failed.
  - `slice-check node docs/kb/housekeeping.mjs --check`: passed (run after rebuilding the index).
  - Rust arm, l10n check: not applicable (`engine/**` and `l10n/**` untouched).
  - Coverage, full suite, and Sonar: integrator.
- **Acceptance:**
  - **Part 1 — Only `force` gives `--force`; unknown push modes refused with a readable message without starting Git:** met (`pushModeArg()` in `src/backend/actions/branchRemote.ts` checks `"normal"`, `"force-with-lease"`, and `"force"` explicitly and throws `Unknown push mode "<mode>". Push mode must be normal, force-with-lease, or force.` for everything else; `pushBranch()`, `pushTag()`, and `pushAllTags()` resolve `pushModeArg(input.mode)` up front before spawning Git).
  - **Part 1 — Audit of other actions mapping a mode to a Git option (`git grep -n "mode ===" src/backend/actions` and full `src/backend/actions/*.ts` review):** met. Inspected all 18 files in `src/backend/actions/`:
    - `multiMerge.ts` (matched `mode ===` at lines 393, 394, 406, 773) and `src/backend/multiMerge/state.ts`: safe — `startMultiMerge()` checks `GIT_MULTI_MERGE_MODES.includes(input.mode)` (`"chain"`, `"lane"`, `"octopus"`) and `GIT_DATE_TYPES.includes(input.dateType)` before running Git, and `parseMode()` accepts only those three modes in persisted state.
    - `commit.ts`: safe — `resetToCommit()` checks `requireResetMode()` (`"soft"`, `"mixed"`, `"keep"`, `"hard"`); `commitFixup()` checks `requireFixupKind()` (`"fixup"`, `"squash"`, `"reword"`, `"amend"`) and `requireFixupReference()` (`"hash"`, `"subject"`).
    - `stash.ts`: safe — `resetUncommittedChanges()` checks `requireUncommittedResetMode()` (`"mixed"`, `"hard"`).
    - `archive.ts`: safe — `createArchive()` checks `requireArchiveFormat()` (`"tar"`, `"zip"`).
    - `userConfig.ts`: safe — `editUserDetails()` and `deleteUserDetails()` check `requireScope()` (`"local"`, `"global"`).
    - `rebaseInteractive.ts`: safe — `planTodo()` checks `TODO_ACTIONS.has(entry.action)` (`"pick"`, `"reword"`, `"edit"`, `"squash"`, `"fixup"`, `"drop"`), and `buildInteractiveRebaseArgs()` checks `autostash === true` / `false` explicitly.
    - `rebase.ts`: safe — `targetType` is used only in the recorder label, not as a Git flag; `continueRebase`, `skipRebase`, and `abortRebase` pass fixed flags.
    - `branch.ts`, `externalDiff.ts`, `file.ts`, `merge.ts`, `pruneMergedBranches.ts`, `remote.ts`, `stage.ts`, `tagRemote.ts`, `worktree.ts`: safe — only boolean flags or validated refs/paths, no string mode-to-flag fallback.
  - **Part 2 — Step-bounded hang test and guaranteed termination keeping row order and omitting upward lines:** met (`linkLoadedParent()` in `src/webview/graph.ts` only adds loaded parents when `parentRow > row`, recording `parentRow <= row` or out-of-range indices via `addUndrawnParent()` so upward lines are omitted, rows stay in input order, and non-root children do not turn into root squares).
  - **Part 2 — Exact path parity on rightly-ordered lists against `main` (`git show 1269db3a:src/webview/graph.ts`):** met. Loaded `git show 1269db3a:src/webview/graph.ts` in Vitest's `webview` (jsdom) environment via Node's `stripTypeScriptTypes` (`node:module`) alongside the updated `src/webview/graph.ts`, rendered both implementations on 14 curated merge/extra-row histories (diamond merges, expanded rows, criss-cross merges, multi-merge diagonal ladders, 4-parent octopus merges with uncommitted `*`, worktree, stash, and orphan-root rows across `beyondPage` `"all"` / `"first"` / `"none"` and `"rounded"` / `"angular"` styles) and 2,000 seeded random rightly-ordered DAGs (`mulberry32(0x2000d465)`), and compared `getWidth()`, `getHeight()`, every row's `getVertexColor()`, every `<path>` (`class`, `stroke`, `d`), and the complete `<g>` `innerHTML` character for character (`0` differences across all 2,014 graphs; pinned by SHA-256 `d48c85938083e7087d4690a233e76b248382b8b916c5aaf7cf88f50d4adfd7ac` in `tests/webview/graphOrder.test.ts`).
  - **Part 2 — Layout speed on 10,000 commits:** met. Measured `loadCommits()` across 11 warm, interleaved rounds (after 2 warmup rounds) against `1269db3a:src/webview/graph.ts` in the same process:
    - 10,000-commit branching/merging DAG: `36.43 ms` median (`34.19–42.76 ms`) vs `40.15 ms` baseline median (`35.69–42.61 ms`).
    - 10,000-commit linear history: `1.16 ms` median (`1.08–5.28 ms`) vs `1.21 ms` baseline median (`1.01–5.19 ms`).
- **Deviations from the slice:** none.
- **Open questions / follow-ups:**
  - **Manual checks in VS Code (not runnable in this headless slice environment):**
    1. Open **Push Branch**, **Push Tag**, and **Push All Tags** on a repository with a remote and verify **Normal**, **Force With Lease**, and **Force** pushes run as expected.
    2. Open the graph on a repository with merges, stashes, uncommitted changes, expanded commit details, and **Load More Commits** in both **rounded** and **angular** styles to confirm visual rendering is unchanged.
