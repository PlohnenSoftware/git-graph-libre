---
summary: >-
  Partial. Done: issue linking, config sharing, archives, commit/tag
  signatures, staging panel (`1.5.0`), working-tree comparison and external
  directory diff (`1.9.0`), copyable diagnostics/logs (issue #31, `1.9.0`),
  the Components popup's two log links, each on its own line (`2026-11-29`),
  and old file versions in the user's own encoding in VS Code's editors
  (PF3, `2026-12-25`), and opt-in commit message formatting in commit details
  (PF10), and other encodings in the GGL Diff and Blame tabs (OI4,
  `2026-12-26`). Open: emoji, inline body and code review.
---

# Phase 10: Advanced History, Text, and Integrations

**Status: partially complete** — issue linking, repo config export/import sharing (`7a18099`), ref archives (`b4d97fe`), commit signature status, tag signature status (Phase 15, `2026-07-29`), the staged/unstaged drag-drop staging panel (`1.5.0`, `2026-09-07`), working-tree comparison and external directory diff (`1.9.0`, D14–D15), and copyable diagnostics/logs ([issue #31](https://github.com/PlohnenSoftware/git-graph-libre/issues/31), `1.9.0`, D01 and D61–D63) are done, and so is the log-link spacing fix below (`2026-11-29`). Names from the mailmap are a setting since RM8 (`repository.useMailmap`, awaiting integration). Remaining: emoji message rendering, inline commit body, code-review state, and encoding in the GGL Diff and Blame tabs. There will be no file encoding setting: PF3 (below) lets VS Code apply the user's own `files.encoding` to old file versions in its editors instead.

**Fixed (`2026-11-29`; reported by the maintainer on `2026-11-23`, and again with a screenshot on `2026-11-29`): the Components popup's log links ran together.** The hover popup on the toolbar's component status showed "Copy diagnostics report" and "Open log file" with no gap, so they read as one link ("Copy diagnostics reportOpen log file") and were easy to mis-click. Cause: `renderLinks()` in `src/webview/componentStatus.ts` appends both anchors, inline, into one `<p class="componentStatusLinks">` with no separator, and `media/toolbar.css` had no rule for that class. Fix, as the maintainer asked (a line break between them): a `.componentStatusLinks` rule in `media/toolbar.css` stacks the anchors in a column, left-aligned so a click lands only on the words a link names, with a 2px gap, and swaps the paragraph's default margins for the 6px top margin the popup's note already uses. The links stay plain anchors, so they remain keyboard-reachable, and `renderLinks()`, its messages and its tests are unchanged. The layout is pinned by `puts each link on its own line` in `tests/webview/componentStatus.test.ts`, which reads the real stylesheet. A headless render (QtWebEngine, the real `media/toolbar.css` against a copy without the rule) reproduced the screenshot with the old stylesheet and showed one link per line with the new one. The startup screen's own log buttons are separate and not affected.

**Encoding in VS Code's editors is done (PF3, `2026-12-25`)**, as decided on
`2026-12-24` in "Slices from the parent fork's issues (`2026-12-24`)" (Ongoing
work). `DiffDocProvider` (`src/diffDocProvider.ts`) is now a read-only
`FileSystemProvider`: VS Code receives the blob's raw bytes from both backends
and decodes them with the user's own `files.encoding`, also a value set for one
language only, so there is no encoding setting. The same change builds the
address with `Uri.from`, which also fixes diffs of files whose path contains
`#`, `?` or `%`. **The GGL Diff tab and the Blame tab were the open rest.** They decoded file text
themselves as UTF-8 only. `vscode.workspace.decode()` does it for them, but it came
with VS Code 1.100 and this extension supported 1.98. Slice OI4 (Ongoing work) raised
the minimum to 1.101, and OI4 (`7493ce40`, `2026-12-26`, pull request #154) made both
tabs use the function.
**Commit message formatting (PF10):** Turn on **Format Commit Messages**
(`git-graph-libre.commitDetails.formatMessage`) under Settings → Extension →
Commits, Staging & Diff. Open details update immediately. The formatter
supports headings, nested lists, fenced and inline code, bold, and HTTP(S)
links. Consecutive trailers stay on separate lines, and images and raw HTML
stay as text. The setting is off by default.

Goal: close feature gaps after the core UX is strong.

Implementation plan:

- Add emoji-shortcode rendering behind safe parsing helpers.
- Add optional inline commit body display.
- Add uncommitted-changes details and compare-to-commit.
- Add issue linking and pull request provider configuration.
- Add commit/tag signature status.
- Add code-review state for commit details/comparison.
- Add external directory diff only after the file details model is robust.

Acceptance:

- Each advanced feature has a toggle or clear entry point.
- Unsafe HTML is not introduced.
- Tests cover parsing, escaping, and message contracts.

Slice progress:

- `2026-07-27`: Added commit signature status as an opt-in table column.
  `GitCommitSignature` carries a normalized `status` mapped from `git log %G?`
  (`G`, `U`, `B`, `X`, `Y`, `R`, `E`, plus `unknown` for anything unrecognized)
  alongside `%GS` signer and `%GK` key. `%G?`/`%GS`/`%GK` are appended to the log
  format only when `showSignature` is requested, so an unsigned or
  signature-blind repository pays no verification cost; `signature` is therefore
  `undefined` when the query skipped it and `null` when the commit is unsigned.
  The column is hidden unless `git-graph-libre.columns.signature` is on
  (default `false`), can be toggled per-session from the table header context
  menu, and reacts to live setting changes. Persisted column visibility is
  versioned with `COLUMN_VISIBILITY_STATE_VERSION` so the new default replaces
  stale saved state instead of resurrecting it. In the same slice,
  `GitCommitDetails` gained `authorDate`, `committerEmail`, and `committerDate`
  in place of the single `dateType`-dependent `date` field, so commit details
  render author and committer rows independently and collapse to one Date row
  only when both identity and date match. Verified with:
  - `git fetch --all --prune` (branch level with `origin/AI-dev`)
  - `pnpm run typecheck`
  - `pnpm run lint` (`176` files; one pre-existing `biome.jsonc` schema-version
    info, `2.5.2` against CLI `2.5.5`)
  - `pnpm run lint:strict:staged` (`34` files, clean)
  - `pnpm run test` (backend `37` files / `195` tests; webview `30` files /
    `244` tests)
  - `pnpm run l10n:check` passed with `100%` package and bundle coverage for
    `pl`, `zh-cn`, and `zh-tw`
  - `pnpm run package`
  - `pnpm run test:coverage` (`67` files / `439` tests, `coverage/lcov.info`
    written)
  - Fixed one stale assertion found by the gate: `tests/backend/manifest.test.ts`
    still required an `onCommand:` activation event per contributed command after
    those entries were dropped from the manifest. With `engines.vscode`
    `^1.98.0`, VS Code generates that activation implicitly, so the test now
    asserts no `onCommand:` events are listed instead.
  - SonarQube scan of committed revision `a20cd94`, analysis
    `68c1e955-1fb8-45c7-935f-5efb2b5684aa`: quality gate **ERROR**.
    `new_violations` `1` against a threshold of `0` and `new_coverage` `80.7%`
    against a threshold of `90%` both failed; `new_duplicated_lines_density`
    `0.0` passed.
  - The one violation was `typescript:S3776` in
    `src/backend/queries/loadCommits.ts`: `getLog` reached cognitive complexity
    `17` against the `15` allowed once signature handling was added. Fixed by
    splitting it into `buildLogFormat`, `buildLogArgs`, and `parseLogEntries`,
    which also resolved `typescript:S7755` on a line the split moved
    (`fields.at(-1)` in place of `fields[fields.length - 1]`). No behavior
    change; the full suite still passes at `67` files / `439` tests.
  - The coverage condition was not a property of this slice. With
    `sonar.projectVersion` still `1.0.0` the `Previous Version` window reaches
    back to the `0.4.1-ai-dev` analysis of `2026-07-03`, covering 16,408 new
    lines with `465` uncovered of `3,121` to cover. The maintainer chose to close
    it with coverage work rather than by advancing the version, so the baseline
    still starts at `0.4.1-ai-dev`.
  - Closed by covering the modules that had no tests at all: `avatarManager`
    (cache and staleness rules, remote-source detection, and the full GitHub and
    GitLab response branches with their rate-limit and back-off paths),
    `statusBarItem`, `diffDocProvider`, `l10n`, the output-channel logger, every
    `config` accessor, and two untested areas of `main.ts` — commit-table column
    resizing and the repository settings widget actions. Test count went from
    `423` to `566`; line coverage reached `92.1%` and blended line-and-branch
    coverage `86.2%`.
  - Final gate on revision `a6410e01`: **`OK`** — `new_coverage` `85.0%` against
    the `85%` threshold, `new_violations` `0`, `new_duplicated_lines_density`
    `0.0`. Note the threshold was `90%` earlier in this slice and the maintainer
    lowered it to `85%`; read the current value from the server rather than
    assuming either number.
  - Coverage sits barely above the threshold, so the next slice that adds
    lightly-tested code will push `new_coverage` back under it. The largest
    remaining pools are `src/webview/main.ts` (`265` uncovered lines),
    `src/avatarManager.ts` (`24`), and `src/extension/messageHandler.ts` (`25`).
  - `2026-07-27`, follow-up: the maintainer added project-wide conditions to the
    gate, which then failed on `software_quality_reliability_issues` `5`. All five
    were `typescript:S7781` (`String#split().join()` where `String#replaceAll()`
    belongs) in `src/backend/actions/file.ts`, `src/backend/actions/commit.ts`,
    and three places in `src/webview/main.ts` — none introduced by this slice;
    they dated from `2026-07-01` and `2026-07-02`. Replaced with `replaceAll`,
    which takes a literal string here and so keeps the deliberate
    no-regex-backtracking property of the CRLF helpers. Gate on revision
    `fb05e6a`: **`OK`** on all five conditions — `new_coverage` `85.0%`,
    `new_duplicated_lines_density` `0.0`, `new_violations` `0`,
    `software_quality_reliability_issues` `0`,
    `software_quality_security_issues` `0`.
  - Correction for future agents: an earlier attempt in this slice reported the
    gate as unrunnable after a `401`. That was wrong — the command had been
    prefixed with an empty `SONAR_TOKEN=`, which overrode the valid
    `sonar.token` in the scanner config. See the SonarQube notes under Current
    Architecture.
