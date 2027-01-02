---
summary: >-
  RM8, medium, from Phase 10: a setting that shows people's names as the
  repository's `.mailmap` says, in the graph, the details and the author
  filter. Off by default. Statistics does it already.
---

# RM8 — Names from the mailmap

Status: integrated `d079a362` (`2026-12-28`, pull request #167)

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

Leave `2.0.4` as it is. It isn't released yet, so it may still change. (`2.0.3`
shipped in `v1.14.0`.)

## Report

- **Agent / date:** Claude Code (Claude Sonnet 5.6), 2026-12-28
- **Branch and commits:** `feat/rm8-mailmap`, rebased onto `77ecbf70` (only `CHANGELOG.md` conflicted):
  - `bb6352b7 G docs(kb): claim the mailmap slice (RM8)`
  - `5dc23839 G feat(engine): show names as the repository's mailmap says (RM8)`
  - `5ed8e067 G feat(graph): read names through the mailmap on both backends (RM8)`
  - `09851395 G feat(graph): add a setting that uses the repository's mailmap (RM8)`, which also
    holds `docs(kb): record what the mailmap setting closes (RM8)`. They were two commits,
    `699c538e` and `a64c850c`, until `main` was rewritten on `2026-12-28`
  - plus the commit of this report
- **Pull request:** #167, ready for review
- **Changelog and docs:** an entry under `[Unreleased]`, a row in `README.md`'s settings table, and
  the knowledge base passages that described the old decline (engine gaps, Phase 10, the roadmap
  table, history and statistics)
- **Files changed** (without the knowledge base):
  - `(root)`: `CHANGELOG.md` +7/−0, `README.md` +1/−0, `package.json` +5/−0, `package.nls.json` +2/−0, `package.nls.nl.json` +2/−0, `package.nls.pl.json` +2/−0, `package.nls.zh-cn.json` +2/−0, `package.nls.zh-tw.json` +2/−0
  - `engine/native/core/src`: `details.rs` +17/−0, `graph.rs` +11/−11, `log.rs` +30/−1, `search.rs` +34/−12, `stats.rs` +11/−0, `types.rs` +6/−3
  - `engine/native/core/src/log`: `authors.rs` +24/−13
  - `engine/native/core/tests`: `encoding_parity.rs` +1/−0, `graph_and_diff.rs` +16/−20, `linked_worktree.rs` +1/−0, `mailmap_view.rs` +256/−0, `search.rs` +1/−0, `sha256.rs` +1/−0
  - `engine/native/node/src`: `lib.rs` +12/−4
  - `src`: `config.ts` +1/−0
  - `src/backend/engine`: `addon.ts` +4/−2, `commits.ts` +7/−4, `index.ts` +42/−8, `repoInfo.ts` +14/−5, `search.ts` +5/−1
  - `src/backend/queries`: `commitComparison.ts` +4/−1, `commitDetails.ts` +4/−1, `commitInfo.ts` +18/−4, `loadCommits.ts` +17/−5, `loadRepoInfo.ts` +5/−1, `searchCommits.ts` +19/−5
  - `src/backend/utils`: `logFilters.ts` +16/−0
  - `src/extension`: `messageHandler.ts` +1/−0
  - `src/webview`: `main.ts` +6/−0, `settingsGroups.ts` +1/−0
  - `tests/backend`: `config.test.ts` +9/−0, `manifest.test.ts` +1/−0
  - `tests/backend/engine`: `mailmapParity.test.ts` +213/−0
  - `tests/webview`: `commandManager.test.ts` +5/−1, `createBranchPushHandler.test.ts` +1/−0, `extensionSettingsContextMenu.test.ts` +17/−0, `fileIconsHandler.test.ts` +1/−0, `messageHandler.test.ts` +1/−0, `messageHandlerTrustGate.test.ts` +1/−0, `pruneMergedHandlers.test.ts` +5/−1, `reflogAssembly.test.ts` +2/−0, `statsAssembly.test.ts` +2/−0, `webviewHtml.test.ts` +1/−0, `worktreeHandlers.test.ts` +1/−0
- **Tests added or changed:** engine `tests/mailmap_view.rs` (7: graph, details, committer, author
  list, author filter and Find against `git log --use-mailmap`, per source and two at once);
  `graph_and_diff.rs`'s decline test now expects mapped names; `mailmapParity.test.ts` (7: engine
  against Git through the reader, `log.mailmap=false`, a non-UTF-8 name, unchanged arguments when
  off); setting cases in `config`, `manifest` and a webview reload test. Mocked configs in other
  webview tests gained `useMailmap`
- **Gates**, on Windows:
  - `pnpm run package` passes; strict Biome clean on the 36 touched `.ts` and `.json` files;
    localization 100%; knowledge base check clean
  - Vitest, all of it, with `--testTimeout 60000`: 4477 passed, 26 failed, 72 skipped. The 7 files
    that fail are the ones in "Windows test-suite findings" (path spelling, `/tmp`, CRLF, watcher);
    they were not run on the base for comparison
  - `cargo fmt --check` and `clippy -D warnings` clean; `cargo test --workspace --no-fail-fast`:
    482 passed, 1 failed (`ggl-diff`'s `weight_tables_match_v8`, recorded there as Linux-only)
  - Release addon built and `engine:smoke` reports `2.0.4`
  - Sonar: integrator. Coverage not run. Not tried by hand in VS Code, and no screenshot
- **Acceptance:** setting off by default (met); off changes no Git argument (met, test); CLI answers
  with `%aN %aE %cN %cE` (met); engine maps with the code of Statistics and reads `.mailmap`,
  `mailmap.blob`, `mailmap.file` and a bare repository's `HEAD:.mailmap` (met, tests); engine steps
  aside where it can't map (met for a non-UTF-8 mapped name and non-UTF-8 output); author filter and
  Find match what is shown (met); pictures follow the shown address (met by passing the mapped
  address on; not looked at by hand); Blame and Reflog unchanged (met)
- **Deviations from the slice:**
  - The branch is `feat/rm8-mailmap`, as the worktree was prepared, not `feat/mailmap`
  - The engine stays at `2.0.4`, not `2.0.3`: `2.0.3` shipped in `v1.14.0` after the slice was written
  - Commit comparison also maps, because it shares the details' Git format
  - Also touched, outside *Touch*: the engine seam (`index.ts`, `repoInfo.ts`, `search.ts`,
    `addon.ts`), `node/src/lib.rs`, `logFilters.ts`, `messageHandler.ts`, `main.ts`
  - Changing the setting clears the author filter, because its names change
- **Open questions / follow-ups:**
  - Still raw with the setting on: the Reflog tab, the commit details inside the Blame tab, File
    History and the Timeline, the interactive rebase list, and a tag's tagger
  - Found, older than this slice and unchanged: with the setting off, `git log --author` applies the
    mailmap (`log.mailmap` is on by default) while the dropdown lists `%an`, so on the Git CLI an
    author that a mailmap renames matches no commit. The engine matches raw names there
  - If the setting is changed in VS Code's own settings, the graph follows at its next refresh, and an
    author filter holding an old name shows nothing until the refresh after that
