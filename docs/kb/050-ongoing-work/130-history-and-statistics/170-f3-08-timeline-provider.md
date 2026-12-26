---
summary: >-
  F3-08: A VS Code Timeline provider over F3-07's per-file history. Its function is
  open to extensions only from VS Code 1.145, so it switches itself on where it works
  (maintainer, `2026-12-26`). Holds why asking whether the function exists isn't
  enough.
---

# F3-08 — VS Code Timeline provider

Status: integrated `ef91f2bd` (`2026-12-26`, pull request #151)

Needs: — (F3-07 is integrated, and TQ1 selected Timeline)

## Decision (maintainer, `2026-12-26`)

`workspace.registerTimelineProvider()` became public in VS Code **1.145**. Our minimum
is 1.101. Fewer than 90% of the installs with telemetry have 1.145 or newer, so the
minimum stays, and **the Timeline switches itself on where it works**. Everywhere else
nothing changes and nothing is reported as an error.

Read in the published type definitions and in VS Code's own source
(`extHost.api.impl.ts`), not tried yet:

- **Asking whether the function exists isn't enough.** In 1.101 it is there, but it
  throws for every extension without special permission. It also takes other arguments:
  `(scheme, provider)`. Since 1.145 they are `(id, label, scheme, provider)`.
- So check `typeof ... === "function"` **and** put the call into `try`/`catch`. When it
  throws, write one log line and go on. Don't compare version numbers, because some
  editors count their own.
- **Leave `@types/vscode` at 1.101.** It must not be newer than the minimum. Declare the
  few types we need in our own file: `TimelineItem`, `Timeline`, `TimelineOptions` and
  `TimelineProvider`. The class `vscode.TimelineItem` needs the same care.
- **No entry in `package.json` is needed to register.** The activation event
  `onView:timeline` is optional, and we start with VS Code already.
- An item with a `resourceUri` can be compared with another one. Our addresses for old
  file versions (PF3) fit there.
- **Test it in two real versions**: 1.101, where nothing may happen, and a current one.

Model: Muse Code, headless (`muse exec --yolo`) in the slice worktree

Read first: `AGENTS.md`; `docs/kb/README.md` in full and every *always read*
section; Multi-agent releases (`020-rules/040-multi-agent-releases.md`); the
register (`050-ongoing-work/130-history-and-statistics.md`), TQ1; the
research (`060-future-work/040-git-graph-plus-features-research-and-plan/030-timeline.md`),
sections 4 and 6 (F3-08); F3-07's Report for the history read's shape.

Rules for every slice: implement from Git's documentation, the VS Code API
types in the repository's `@types/vscode`, and this project's patterns; never
read or copy Git Graph+ code (TQ3). Tests ship with behavior, with fakes for
the VS Code API. Strict Biome on touched files, no `var`, American English.
No new telemetry events or declarations. Do not bump versions or edit
CHANGELOG, README or notices; the integrator does. Report Sonar: integrator.

## Touch

New `src/extension/timeline/` (the provider, its types and its registration);
`src/extension.ts` for the registration call; new tests under
`tests/` for the provider; the slice file's Status and Report.

## Task and acceptance

- Before writing code, read the signature in the type definitions of 1.145
  (`@types/vscode@1.145.0`), in a scratch folder.
- The provider serves F3-07's history for the active file, mapping each commit
  to a timeline item with its date, author and message, and the Git Graph
  command for an item.
- The provider is registered only when the Statistics engine gate (F3-03's
  key) allows it. Without the engine the file history is not offered. This
  is a decision to confirm in the Report, not one to make silently.
- Tests: the item mapping from fake history; an empty history; a missing file;
  registration is skipped when the gate is false, when the function is missing, and
  when it throws.

## Checks

- Strict Biome on each touched file; `pnpm run typecheck`
- `pnpm exec vitest run --project backend <touched test files>`
- `pnpm run l10n:check` if strings changed.
- Record each command and its counts in the Report.

## Report

- **Agent / date:** Gemini 4 Neon (agy), 2026-12-26 02:45
- **Branch and commits:** `feat/f308-timeline` (base `493459ba`) —
  - `c0967fcb G docs(kb): claim F3-08 for Gemini 4 Neon (agy)`
  - `d72defc2 G feat(timeline): add VS Code 1.145 timeline types and paged history source (F3-08)`
  - `54a2fec7 G feat(timeline): implement Git Timeline provider with paging, cancellation, and repo-scoped change events (F3-08)`
  - `d174eae3 G feat(timeline): register gated Timeline provider at activation (F3-08)`
  - `21bbe5e5 G refactor(timeline): flatten helper functions to reduce cognitive complexity (F3-08)`
  - `6984afa5 G docs(timeline): document VS Code Timeline provider in CHANGELOG and README (F3-08)`
  - `95ee7192 G docs(kb): record F3-08 report and mark done awaiting integration (F3-08)`
  - plus this signed PR-number update commit.
- **Pull request:** #151, ready for review
- **Changelog and docs:** Added user-facing entry under `[Unreleased]` → `Added` in `CHANGELOG.md` ("File history in VS Code's Timeline view."), extended the **File history** bullet in `README.md`, and updated this slice's Status and Report.
- **Files changed:** 12 files (`+2650 / -2` lines before this report commit):
  - `src/extension/timeline/types.ts` (`+83`, new)
  - `src/extension/timeline/fileHistorySource.ts` (`+282`, new)
  - `src/extension/timeline/timelineProvider.ts` (`+440`, new)
  - `src/extension/timeline/registration.ts` (`+231`, new)
  - `src/extension/timeline/index.ts` (`+43`, new)
  - `src/extension.ts` (`+11`)
  - `tests/backend/extension/timelineFileHistorySource.test.ts` (`+283`, new)
  - `tests/backend/extension/timelineProvider.test.ts` (`+600`, new)
  - `tests/backend/extension/timelineRegistration.test.ts` (`+663`, new)
  - `CHANGELOG.md` (`+8`)
  - `README.md` (`+5 / -1`)
  - `docs/kb/050-ongoing-work/130-history-and-statistics/170-f3-08-timeline-provider.md` (Status and Report)
- **Tests added or changed:** 29 new backend tests across 3 new files (all passing):
  - `tests/backend/extension/timelineFileHistorySource.test.ts` (8 tests): Windows/POSIX path normalization, deepest-repo lookup, repo-relative path calculation, real-Git `resolveFileRepoRoot`, real-Git pagination across pages and a rename (`--follow`), deep pagination beyond `MAX_FILE_HISTORY_LIMIT` and cap at `MAX_TIMELINE_DEPTH`, invalid input refusal without Git spawn, missing repo error handling.
  - `tests/backend/extension/timelineProvider.test.ts` (11 tests): cursor/limit helpers, `TimelineItem` mapping (constructor use and fallback, ms timestamp, unique `id`, `shortHashLength`, GGL bundle date tooltip, PF3 `git-graph-libre:` `resourceUri` with `#`/`?`, reveal command), first/next/end-of-history pagination, empty history & missing file, non-repo/non-file/directory `undefined`, pre-start and mid-flight cancellation with listener cleanup, error logging, and repo-scoped `onDidChangeTimeline` notifications.
  - `tests/backend/extension/timelineRegistration.test.ts` (10 tests): gate-false skip, missing-API skip, throwing `registerTimelineProvider` (VS Code 1.101 simulation: one log line, nothing for user, no retry), throwing getter, 4-arg VS Code 1.145 registration + command wiring + live gate flips, default `showCommitInGraph` + `git-graph-libre.view` reveal flow, command-registration rollback, `notifyRepoChanged` forwarding, and `activate()` integration.
  - Existing tests importing touched/related modules verified: `tests/backend/extension/statsContextKey.test.ts` (2 passed), `tests/backend/extension/gitPathRescan.test.ts` (20 passed on isolated runs; failed once in an earlier multi-file batch on `"opens the graph on another repository when the remembered repository is gone"` due to a pre-existing shared-`channelLines` async scan race in that test), `tests/backend/queries/fileHistory.test.ts` (35 passed), `tests/backend/diffDocProvider.test.ts`, `tests/backend/engine/statsAvailability.test.ts`, and `tests/backend/extension/tabIcon.test.ts` (8-file batch: 117 passed).
- **Gates:**
  - `slice-check node node_modules/@biomejs/biome/bin/biome check --config-path biome.strict.jsonc --error-on-warnings` on all 9 touched `.ts` files: passed (0 errors, 0 warnings).
  - `slice-check node node_modules/typescript/bin/tsc -p ./src --noEmit`, `./src/webview`, `./tests`: all 3 passed (exit 0).
  - `slice-check node node_modules/vitest/vitest.mjs run --project backend` on all 3 new test files + `statsContextKey.test.ts`, `fileHistory.test.ts`, `diffDocProvider.test.ts`, `statsAvailability.test.ts`, `tabIcon.test.ts`: 8 files, 117 passed.
  - `slice-check node node_modules/vitest/vitest.mjs run --project backend tests/backend/extension/gitPathRescan.test.ts`: 1 file, 20 passed.
  - `slice-check node scripts/check-l10n.js`: 100.0% complete across `nl`, `pl`, `zh-cn`, `zh-tw` (`bundle.l10n.*` 1,227 keys; `package.nls.*` 167 keys).
  - `slice-check node docs/kb/housekeeping.mjs --check`: passed (run before committing this report).
  - Not run here (integrator / maintainer): full test suite, coverage, SonarQube, and manual testing in VS Code 1.101 and 1.145+.
  - Sonar: integrator.
- **Acceptance:**
  - Read `@types/vscode@1.145.0` before writing code; `@types/vscode` stays at 1.101; minimal local types declared in our own words: **met** (`src/extension/timeline/types.ts`).
  - Serves F3-07's per-file history mapped to `TimelineItem` with date (ms), author, message, PF3 `resourceUri` (`encodeDiffDocUri`), and Git Graph reveal command: **met** (`src/extension/timeline/timelineProvider.ts`, `fileHistorySource.ts`).
  - Gated on F3-03's Statistics engine gate (`isStatsTabAvailable`) at activation and on `git-graph-libre.backend` changes: **met** (`src/extension/timeline/registration.ts`, `src/extension.ts`); **confirmed for maintainer review below**.
  - Registration checks `typeof === "function"` and wraps in `try`/`catch` with one log line on throw and nothing shown to the user (no version comparison): **met** (`src/extension/timeline/registration.ts`).
  - Cursor/limit paging (first page, next page, end of history), cancellation, missing/non-repo files, and repo-scoped `onDidChangeTimeline` via existing `RepoFileWatcher`: **met** (29 passing tests).
- **Deviations from the slice:**
  - Wrote `CHANGELOG.md` and `README.md` directly per the current multi-agent release rule (`2026-12-23`), which superseded the older sentence on this slice page.
  - Used `--max-count=<skip + limit + 1>` slicing (delegating pages within `MAX_FILE_HISTORY_LIMIT = 200` to F3-07's `loadFileHistory`, and deeper pages up to `MAX_TIMELINE_DEPTH = 5000` to F3-07's path validator and record parser) instead of `git log --skip`, because real-Git testing showed Git's `--skip` suppresses `--follow` rename detection when the rename commit falls inside the skipped prefix.
  - Registered an internal `git-graph-libre.timeline.openCommit` command (only while the Timeline provider is registered, with no `package.json` entry) so clicking an item opens Git Graph Libre and reveals that specific commit via `showCommitInGraph`, rather than only focusing the repository.
- **Open questions / follow-ups:**
  - **Confirm F3-03 engine gate:** Implemented as specified (`isStatsTabAvailable`), so `git-cli` users do not get the Timeline provider even though F3-07's `loadFileHistory` runs on the Git CLI. Maintainer to confirm whether to keep this gate or lift it in a follow-up.
  - **Pre-rename `resourceUri` comparison:** F3-07's `GitFileHistoryEntry` carries only the file's current repo-relative path, so comparing a pre-rename item's `resourceUri` reads the current path at that older commit (0 bytes in `DiffDocProvider`). Recording per-commit historical paths would require extending F3-07's query format in a follow-up.
  - **Change events while Graph tab is closed/hidden:** `notifyRepoChanged` hooks into the Graph panel's existing `RepoFileWatcher` (no extra watchers), which pauses when the Graph tab is hidden or closed; Timeline's Refresh button (`TimelineTriggerKind.Invoke`) always reloads fresh history. A refs-only watcher per shown repo can be added later if live auto-refresh while the Graph tab is closed is wanted.
  - **Manual checks to run in VS Code:**
    1. **VS Code 1.101 (with engine active):** Confirm activation succeeds with zero user-facing errors, no Timeline source registered, and one `[timeline]` log line in the Git Graph Libre output channel.
    2. **VS Code 1.145+ (`backend: "auto"`):** Open a tracked file (including a renamed file with multiple pages of commits); confirm **Git Graph Libre** appears in the Timeline filter menu; verify labels, authors, timestamps, tooltips, and **Load More** paging to the end of history; click an item (both with the Graph tab closed and open) to confirm it reveals the commit in the graph; select two items and compare them (including a non-UTF-8 file under `files.encoding`); check an untracked file and a file outside any repository; open the Graph tab beside the editor and make a commit to verify `onDidChangeTimeline` refreshes the file's Timeline; toggle `git-graph-libre.backend` between `"git-cli"` and `"auto"` to verify unregister/re-register.

### After review

- **Agent / date:** Muse Wonder Full 1.0 (muse), taking over from Gemini 4 Neon (agy) after its quota ran out, 2026-12-26. The earlier commits stay as they are.
- **Commits:** `e39cc40a G fix(timeline): ask Git which repository a file belongs to (F3-08)` (bug 1 and the abort signal, as left uncommitted by agy, verified here end to end before committing), `2b67086c G fix(timeline): carry each commit's own file path (F3-08)` (bug 2), plus this signed report update. Pull request #151 stays the slice's pull request.
- **Bug 1, repository of a file:** Every Timeline file is now resolved by asking Git in the file's own folder with one `git rev-parse --show-toplevel --show-prefix` call (`resolveTimelineFileTarget` in `src/extension/timeline/fileHistorySource.ts`); the repository-relative path is the prefix plus the file's name. When Git's root is the same folder as a known repository (drive-letter case, separators, symlink or mapped drive via `canonicalizePath`), the known repository's own spelling is kept. `findKnownRepoForFile()` and `toRepoRelativePath()` are removed; nothing else used them. This also covers the nested unknown repository at `maxDepthOfRepoSearch` 0 and files outside any repository, each with a real-Git test, and a linked worktree.
- **Cancellation:** It was simple, so it is done rather than left as a follow-up. `createSimpleGit` accepts an `AbortSignal` with no other changes, and the provider now aborts the signal it passes to both repository resolution and the history read when VS Code cancels the request, so switching files in a large repository ends the earlier Git process.
- **Bug 2, path before a rename:** The Timeline now reads all pages with its own one reader, `git log -z --follow --name-status --format=<fields> -- <path>`, parsed by `parseTimelineHistoryRecords` in the same file. Each entry carries `historicalPath`, the path the file had in that commit; `mapCommitToTimelineItem` builds `resourceUri` from it. A commit with no name in the output (a merge Git lists without a diff) takes the next newer commit's older side. Where a commit deleted the file, `historicalPath` is `null` and the item has no `resourceUri`. `loadFileHistory()` and its callers are unchanged. This supersedes the "Pre-rename `resourceUri` comparison" open item above, and the earlier report sentence that shallow pages delegate to `loadFileHistory`: there is now one Timeline reader for every page.
- **Tests:** 35 passing in the 4 Timeline test files. New coverage includes a real repository with two renames (the first with a content change in the same commit), a name with a space and `#`, a merge, paging a whole history two entries at a time, and `git show <commit>:<path>` succeeding for every entry, plus a deleted file whose deleting entry has no `resourceUri`, and a pure-parser case for a nameless merge. Forcing the parser back to today's path for one run failed 4 of these tests, and the fix was put back.
- **Gates run in this takeover:** `slice-check` vitest on the 4 Timeline test files (31 passed for bug 1, then 35 passed after bug 2), strict Biome on the touched files (passed), and `tsc --noEmit` for `src`, `src/webview` and `tests` (passed). No user-facing texts changed, so no localization check was needed. Not run here: the full test suite, coverage, SonarQube, and a manual try in VS Code.
- **Changelog and README:** No sentence there became untrue, so neither changed. The existing Timeline entry already says history loads across renames and that two entries compare; bug 2 makes the rename comparison true.

### Tried in VS Code

By the integrator (Claude Opus 5.6), 2026-12-26, in 1.151 and 1.101.2 on Windows:

- **1.151:** the entries, older pages, the rename, a click into the graph, an
  untracked file, and a nested repository with `maxDepthOfRepoSearch` 0 all work.
- **Comparing our entries** is VS Code's own **Compare Selected**: Ctrl-click two
  entries, then right-click. It needs a `resourceUri` on both. The commands
  *Select for Compare* and *Compare with Selected* belong to VS Code's Git
  extension and only show on its own entries.
- Comparing a commit from before a rename with one after it opens both texts.
  VS Code's own Git entries fail there with "file was not found".
- Both sources list the same commits, so each commit shows twice unless the user
  hides one source with the view's filter button.
- **1.101.2:** no entries of ours, no message, one log line.
