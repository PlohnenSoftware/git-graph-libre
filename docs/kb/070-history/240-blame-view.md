---
summary: >-
  Next-release execution overview for the Blame view (`2026-11-23`), modeled on
  the Reflog tab register: slices F4-01 to F4-09 (CLI porcelain blame query,
  hotspot scoring model, GitHub-inspired editor-tab view, 10-step OKLCH heat
  palette, parent-blame rewind and toggles, commit popover and Graph/Diff
  links, editor/Explorer/SCM/Commit Details entry points, worktree/bare/unsaved
  hardening, and optional Rust engine parity). Holds recommended decisions
  BQ1–BQ9, wave schedule, shared-file serialization, model choices, and
  integration acceptance.
---

# Blame view (`2026-11-23`)

Status: done (`2026-11-23`) in release 1.11.0 (prepared, release commit
`74ff94fe`): F4-01 to F4-08 integrated; F4-09 deferred, then done on
`main` on `2026-11-28` through `ggl-blame` (its Report).

**Maintainer goal, `2026-11-23`:** "implement the slices described in the
recent commits and finalize release 1.11.0", with the orchestrating agent
as integrator. That goal answers BQ9 (release **1.11.0**) and accepts the
recommended defaults of BQ1–BQ8 below as written; BQ8 stays conditional on
the profiling it names (recorded under F4-09 when it runs). It also sets
the agent choice for every dispatch of this release, as Multi-agent
releases (Rules) requires: **Claude Haiku subagents for the easiest slices
(`F4-02`, `F4-04`, docs and mechanical edits), and headless Muse Code
(`muse exec --yolo "<prompt>"`, run inside the slice worktree) for the
complex ones (`F4-01`, `F4-03`, `F4-05`–`F4-09`)**, replacing the Sonnet
column below. Escalation stays one step up: a failed Haiku slice goes to
Muse Code in the same worktree.

Maintainer request, `2026-11-23`: prepare documentation beside the Git Graph+
phases for an additional **Blame view** inspired by GitHub's blame view with
**hotspot coloring** for the next release — overview first, then tailored
subagent slices for later execution. Multi-agent releases (Rules) applies.
Integration branch: `main`, local and unpushed. Slice branches:
`blame/F4-0N`. Worktrees: `/tmp/ggl-blame-f4-0N`. The release number is the
maintainer's. The detailed design and verified Git `2.56.1` facts live in
"Git Graph+ features and next-release additions: research and slice plan"
(Future work), subsection "Blame view" (`040-blame-view.md`); where a slice
file under `240-blame-view/` differs from that note, the slice file wins.

## Decisions (recommended defaults; confirm before dispatching UI slices)

`F4-01` and `F4-02` are pure backend/scoring foundations with no user-visible
surface and can start immediately. Confirm or override `BQ1`–`BQ9` before
dispatching `F4-03` onward:

- **BQ1 (surface):** dedicated editor-tab webview panel
  (`git-graph-libre.blameTab`, own bundle `out/blameTab.min.js`), modeled on
  the GGL Diff tab and Reflog tab.
- **BQ2 (hotspot scale & palette):** 10-step perceptual OKLCH warm heat ramp
  (`--ngg-blame-heat-0` oldest/coolest through `--ngg-blame-heat-9`
  newest/hottest) over **file-relative rank-quantile** commit timestamps by
  default, with `Off` and optional `Calendar age` / `Churn` modes. Dedicated
  dark-theme, `body.vscode-light`, and `@media (forced-colors: active)` rules;
  uncommitted lines use `--ngg-uncommitted`.
- **BQ3 (tab reuse):** single reused Blame tab with an in-tab Back/Forward
  revision navigation stack, matching GGL Diff tab and Reflog tab.
- **BQ4 (source text):** plain monospaced source text using VS Code's
  `editor.fontSize`, `editor.lineHeight`, and `editor.tabSize` (matching GGL
  Diff tab, zero new runtime dependencies).
- **BQ5 (default blame flags):** plain `git blame --porcelain` by default;
  auto-apply `.git-blame-ignore-revs` when present at the repository root
  with a visible header toggle chip; `-w`, `-M`, and `-C` toggleable in the
  header.
- **BQ6 (unsaved buffers):** when opened from a dirty unsaved editor, blame
  the live buffer via `git blame --contents -` with an "Unsaved buffer" pill
  and a one-click jump to `HEAD`.
- **BQ7 (limits & settings):** constants, no new settings beyond
  `contextMenuActionsVisibility.commitDetailsViewFile.showBlame`: binary sniff
  over the first `8,000` bytes (matching `diffTab/engineSource.ts`), `2 MB`
  size cap, `25,000` line cap.
- **BQ8 (Rust engine read):** CLI first; `F4-09` (`gix` blame in
  `engine/native/core`) runs only after profiling on large files confirms a
  meaningful speedup.
- **BQ9 (release placement):** next feature release; keep `F4-01`–`F4-09`
  until the release number is stamped.

## Release 1.11.0 answers (`2026-11-23`)

"Release 1.11.0 — Looking Back" (History) holds the maintainer's answers
for this run. For the Blame slices they mean: no editor title-bar icon
(F4-07); agents translate all four languages; tracks may overlap on shared
files, with the integrator resolving conflicts (this replaces the
serialization rule below for this run), and Blame l10n keys are appended at
the end of each bundle; the Blame tab reports opening and its outcome through
T1's telemetry pattern once T1 is integrated (no other telemetry);
worktrees under `/home/zam/Desktop/prog/_GGL/.ggl-wt/`.

## Standing rules for every slice

- **Clean-room:** implement from Git's `git-blame(1)` documentation, VS Code
  APIs, and Git Graph Libre's own patterns. Copy no code, CSS, or literals
  from GitHub, GitLens, Git Graph+, `vscode-git-graph-rs/src` or `/web`, or
  post-MIT `mhutchie` sources.
- **One name and one shape for a shared concept (Reference):** from `F4-03`
  onward, reuse `abbrevCommit` + `config.shortHashLength()`, `ui.commit`,
  `ui.date`, `config.dateFormat()` + `src/webview/utils/date.ts`,
  `editor.fontSize`/`lineHeight`/`tabSize` (`diffTabPanel.ts` convention),
  resizable gutter width (40px floor, `reflogTab/columnResize.ts` pattern),
  `linkifyText` + `issueLinking`, and `AvatarManager`. Do not invent parallel
  hash-length or date helpers.
- **Styling & accessibility:** VS Code theme tokens first, `--ngg-*` OKLCH
  fallbacks second, `color-mix(in oklab, ...)` for tints, zero hex/RGB/HSL or
  named color literals, CSS regression test, and headless QtWebEngine dark +
  light renders for every slice that changes visual appearance.
- **No unapproved telemetry:** registering palette/menu commands through
  `commandManager.register()` uses the already-declared `feature` event; no
  new telemetry event or `telemetry.json` change is allowed.
- **Models (cheapest first, escalate one step on failure):** Claude Haiku for
  `F4-02` and `F4-04`; Claude Sonnet for `F4-01`, `F4-03`, `F4-05`, `F4-06`,
  `F4-07`, `F4-08`, and `F4-09`.
- **Shared-file serialization & wave schedule:**
  - `F4-01` runs alone first (establishes backend types & CLI query).
  - `F4-02` runs after `F4-01`; optional `F4-09` (if `BQ8` is approved) touches
    only `engine/**` and `src/backend/engine/blame.ts`, so it may run in
    parallel with `F4-02`–`F4-07` without colliding on shared files.
  - `F4-03` through `F4-08` all edit `src/webview/blameTab/*`,
    `src/extension/blameTab/*`, and `l10n/bundle.l10n*.json` (with `F4-06` and
    `F4-07` also touching `src/extension/messageHandler.ts`, `src/types.ts`,
    `package.json`, and `src/webview/main.ts`), so they run **serially** one
    after another. Never overlap two slices that touch `package.json`,
    `l10n/bundle.l10n*.json`, `src/types.ts`, `src/extension/messageHandler.ts`,
    or `src/webview/blameTab/*`.
  - If the remaining Reflog slices (`F1-05`–`F1-08`) are executed in the same
    session, never run a Reflog slice that edits `l10n/bundle.l10n*.json`,
    `package.json`, or `src/extension/messageHandler.ts` concurrently with
    `F4-03`–`F4-08`.
- **Workspaces:** each worktree gets a `node_modules` symlink and a copy of
  the built addon (`engine/native/linux-x64/git-graph.node`), so TypeScript
  tests load without a Rust build. `F4-09` additionally gets a reflink Cargo
  target cache under `/home/zam/Desktop/prog/_GGL/.ggl-blame-targets`.

## Slices

| ID | Work | Needs | Model | Status |
| --- | --- | --- | --- | --- |
| F4-01 | Blame CLI read query and porcelain parser | — | Sonnet | integrated `1aac24df` |
| F4-02 | Hotspot age-heat and churn scoring model | F4-01 | Haiku | integrated `c06c041c` |
| F4-03 | Blame editor-tab panel and read-only view | F4-01, F4-02 | Sonnet | integrated `3e916dff` |
| F4-04 | Hotspot OKLCH palette, heat rail, legend and hover highlight | F4-03 | Haiku | integrated `444b9703` |
| F4-05 | Parent-blame rewind stack, options, ignore-revs and find | F4-04 | Sonnet | integrated `52c3f174` |
| F4-06 | Commit popover, Show in Graph, GGL Diff and Open File at Line | F4-05 | Sonnet | integrated `cb11d07c` |
| F4-07 | Editor, Explorer, SCM and Commit Details entry points | F4-06 | Sonnet | integrated `f3a28214` |
| F4-08 | Worktrees, bare repositories, unsaved buffers and watcher refresh | F4-07 | Sonnet | integrated `56cf6fc9` |
| F4-09 | Optional: Rust engine blame read with parity tests | F4-01 | Muse Code | done `2026-11-28` via `ggl-blame` (deferred `2026-11-23`: BQ8 profiling, `gix` slower) |

## Integration acceptance

Each slice is reviewed, rebased onto `main`, fast-forwarded, and gated as the
Reflog tab slices are: strict Biome on touched files, `pnpm run typecheck`,
the full backend and webview test suites, `pnpm run l10n:check`, `pnpm run kb:check`,
and the Rust arm plus an addon rebuild whenever `engine/**` changed. At release
end: `pnpm run package`, `pnpm run test:coverage`, `pnpm run sonar:scan` with
an explicit gate poll (`OK` required), `kb:index`, `kb:check`, and `kb:graph`;
`README.md` feature list and `CHANGELOG.md` entries; and headless renders of
the Blame tab in dark, light, and forced-colors themes (including a file with
both old and recent commits, an uncommitted hunk, and a rewound historical
revision). Nothing is pushed without explicit instruction.

## Integration log

- `2026-11-23`: Blame view design (`040-blame-view.md`) and execution overview
  (`240-blame-view.md`) written beside the Git Graph+ phases (`dc000485`); Git
  `2.56.1` porcelain, rename `previous`, binary/empty/untracked/bare/worktree,
  `--contents -`, `--ignore-rev`, broken `blame.ignoreRevsFile`, and
  `--end-of-options` behaviors verified in temporary repositories.
- `2026-11-23`: Tailored subagent slice files `100-f4-01-blame-cli-query.md`
  through `180-f4-09-engine-blame-read.md` written under `240-blame-view/` for
  later execution (`F4-01` ready; `F4-02`–`F4-09` waiting on dependencies and
  maintainer confirmation of `BQ1`–`BQ9`).
- `2026-11-23`: F4-01 (Muse Code) integrated at `1aac24df` by fast-forward:
  `loadBlame` and `parseBlamePorcelain` in `src/backend/queries/blame.ts`, the
  blame types in `queries.types.ts`, a minimal `src/backend/queries/index.ts`
  barrel, 41 real-Git tests. Choices recorded in its report: untracked and
  unborn decided by structural probes, never Git's message text; a
  `contents` buffer is a revision blame, so bare repositories serve it;
  every revision resolved through `rev-parse`; `MAX_BLAME_FILE_BYTES` is
  2 MiB. The machine rebooted after the report and before integration; the
  slice branch held every commit, and the worktree was recreated under
  `/home/zam/Desktop/prog/_GGL/.ggl-wt/` because `/tmp` does not survive a
  reboot. Gates on `f0a51986` (with F1-05): strict Biome on the four touched
  files clean; typecheck clean; `pnpm run test` backend 1,614 and webview
  1,116 passed. F4-02 is ready.
- `2026-11-23`: F4-02 (Claude Haiku) integrated at `c06c041c` by fast-forward,
  plus an integrator formatting fix `5c3ade6d` (one test line over the strict
  formatter's width): `src/blameHotspot.ts` with `scoreBlameHunks` and the
  `age`, `calendar`, `churn` and `off` modes, 17 tests. Churn, which the slice
  left open, is `((rank + 1) / distinct timestamps) × the commit's hunks in the
  file`, normalized so the hottest committed hunk is 9; line counts are not
  used; a hunk whose commit is missing from the map counts as uncommitted.
  Gates: strict Biome clean after the fix; typecheck clean; hotspot tests 17
  passed; KB check clean. F4-03 is ready.
- `2026-11-23`: F4-03 integrated at `3e916dff` (first run Muse Code, cut off by
  its quota; finished by Gemini 4 Argon through `agy`): the Blame editor tab
  (`src/blameTabTypes.ts`, `src/extension/blameTab/`, `src/webview/blameTab/`,
  `media/blame-tab/blame-tab.css`, bundle `blameTab.min`) and the palette
  command `git-graph-libre.showBlame` ("Show Blame for Current File", the
  cursor line as target). GitHub-style grouped hunks with summary, author,
  the graph's hash length and date format, a resizable gutter kept per
  repository, an uncommitted band, loading/empty/error states. 14 new
  strings appended at the end of the bundles, agent-translated. Renders under
  `/home/zam/Desktop/prog/_GGL/.ggl-wt/renders/F4-03/`. The tab-open
  telemetry hook (`reportBlameOpened`) is wired by slice T1b. Gates on
  `3e916dff`: strict Biome on 29 files, typecheck, `l10n:check`, KB check,
  backend 1,578 passed (60 skipped in the worktree) and webview 1,195
  passed. F4-04 is ready.
- `2026-11-23`: F4-07 pulled forward to run beside F4-04 (integrator, under the maintainer's overlap answer): its `Needs: F4-06` only serialized shared files; it builds on F4-03's `showBlame`. Dispatched to Gemini 4 Neon (`agy`).
- `2026-11-23`: F4-04 (Claude Haiku) integrated at `444b9703`: ten OKLCH tokens
  `--ngg-blame-heat-0`..`9` (dark and light), a 4px heat rail per hunk, a
  `color-mix(in oklab, …)` gutter wash, a neutral rail for uncommitted lines
  and for Off, the header legend (Older, ten swatches, Newer) with the mode
  selector (Age default, Calendar, Churn, Off) kept in webview state and
  re-scored in the webview with `src/blameHotspot.ts`, same-commit
  highlighting on hover and focus (each hunk is a tab stop), forced-colors
  and reduced-motion rules. Follow-up, not blocking: under forced colors the
  heat level shows only as rail presence and the legend, with no per-hunk
  text label (each hunk still shows its date). Renders under
  `/home/zam/Desktop/prog/_GGL/.ggl-wt/renders/F4-04/`. Gates on `444b9703`:
  strict Biome on 14 files, typecheck, `l10n:check`, KB check, backend 1,579
  passed (60 skipped in the worktree) and webview 1,232 passed. F4-05 is
  ready.
- `2026-11-23`: F4-07 (Gemini 4 Neon, `agy`; pulled forward) integrated at
  `f3a28214`: "Show Blame" in the editor, Explorer and Source Control
  (working tree and index) context menus — no editor title-bar item, per the
  maintainer — with one `showBlame` command taking a `Uri` or a resource
  state, a `shortTitle` for the menus, and the Graph's Commit Details file
  menu entries "Show Blame at Commit" / "Show Blame Before Deletion" behind
  the new `contextMenuActionsVisibility.commitDetailsViewFile.showBlame`
  setting (default on); the bridge route validates the repository and path
  and reports `tab.blame` failures. Integrator note: the first rebase
  committed conflict markers into the l10n bundles (a masked resolver
  refusal); the branch was reset to the agent's tip `2c019377` and rebased
  again, and `integrate.sh` now scans every rebased commit for markers.
  Gates on `f3a28214`: typecheck, `l10n:check`, KB check, strict Biome,
  backend 1,581 passed (60 skipped in the worktree) and webview 1,243
  passed. F4-08 is ready.
- `2026-11-23`: F4-08 (Gemini 4 Neon, `agy`; run beside F4-05) integrated at
  `56cf6fc9`: linked worktrees (folder in the header), bare and unborn
  repositories and untracked files handled, a dirty editor blamed through
  `--contents -` with an "Unsaved buffer" pill and a one-click "Blame HEAD"
  (BQ6), and live refresh through `RepoFileWatcher` and saves for
  working-tree and `HEAD` blames only, keeping the scroll position; a pinned
  historical revision never refreshes. No engine hook (F4-09 deferred).
  Gates on `56cf6fc9`: typecheck, `l10n:check`, KB check, strict Biome,
  backend 1,592 passed (60 skipped in the worktree) and webview 1,276
  passed. F4-05 integrates after it, merging the additive fields both slices
  added to the Blame types, data source, panel and webview.
- `2026-11-23`: F4-05 integrated at `52c3f174` as one squashed commit: the
  original `blame/F4-05` (Gemini 4 Neon, `ceb729e8`…`90a36efa`) conflicted
  with F4-08 in 18 files, so Muse Code merged its tree onto `main` in
  `blame/F4-05-sq`, keeping both sides (F4-08's worktree, bare, unsaved and
  repo-changed header state beside F4-05's Back/Forward/Latest stack, option
  chips with the ignore-revs file and session list, and find; one `tab.blame`
  event per open, none for rewinds or option changes). Gates on `52c3f174`:
  strict Biome, typecheck, `l10n:check`, KB check, backend 1,592 passed (60
  skipped in the worktree) and webview 1,314 passed. `blame/F4-05` (squashed, so
  `git branch -d` refused it) was force-deleted on the maintainer's word the
  same day; squash merges are now forbidden. F4-06 is ready.
- `2026-11-23`: F4-06 (Muse Code) integrated at `cb11d07c` by rebase (one
  import-list conflict with Q1's tab icon in `blameTabPanel.ts`, both kept):
  the commit popover (`src/webview/blameTab/popover.ts`, `role="dialog"`,
  linkified subject and body with the repo's issue linking, full hash,
  author and committer, cached avatar, Escape and outside click return
  focus), the uncommitted variant, a hunk context menu, and the cross
  actions Show Commit in Graph (F1-06's route), Open in GGL Diff (with the
  `vscode.diff` fallback), Open File at Line, View blame prior to this
  change (F4-05's rewind), Ignore Commit (This Session) (F4-05's
  `ignoreCommit`), and copying the hash or message. No new telemetry. Renders
  under `/home/zam/Desktop/prog/_GGL/.ggl-wt/renders/F4-06/` (read by the
  integrator: long subject and 64-character hash wrap, no overflow). Gates on
  `cb11d07c`: strict Biome, typecheck, `l10n:check`, KB check, backend 1,594
  passed (60 skipped in the worktree) and webview 1,341 passed. Every Blame
  slice except the deferred F4-09 is integrated; S2b (Sonar) follows.
- `2026-11-29`: **Show Commit in Graph reaches a commit the graph has not
  loaded**, on `main`, as a direct request (Claude Code, Sonnet 5.5). The
  maintainer reported that from the Blame tab's commit menu the action
  sometimes does nothing, when the commit was not loaded in the graph before
  the click, and asked for the graph to load it so it can be shown. Two
  causes, one in each layer. **The host lost the request on a cold start.**
  `showCommit` in `webviewPanel.ts` posted straight to the graph. The Blame
  tab's route opens the graph first when none is open, and a document that has
  just been built may not be listening yet, in which case a post that arrives
  first is lost and the graph stays at HEAD with no reveal. That is the cold
  start problem File History already solves by holding its request until the
  webview said `graphReady`, and it was not observed in an editor window here,
  only reasoned from that precedent; `showCommit` now does the same
  (`pendingShowCommit`): the latest request is held until then and delivered
  once, only for a graph document, since a startup screen has nothing to
  receive it and a rebuild into one forgets the request. **The webview gave up
  after one page.** `reloadToRevealCommit` reloaded the first page, and
  `revealPendingFocusCommit` then reported "Unable to show selected commit"
  for any commit deeper than it. Search results avoid that by passing a
  `loadCount`, the commit's position in the graph's order; the Reflog and
  Blame routes pass none. `loadCommits` in `main.ts` now keeps a pending
  reveal going: when the page just loaded lacks the commit and the repository
  has more, it asks for the same view with a page at least twice the size
  (`max(2x, + loadMoreCommits)`) and draws nothing in between, because
  reading is cheap and drawing rebuilds the whole table ("What the page-size
  defaults are actually worth", Phase 16). At `REVEAL_MAX_COMMITS` (50,000) it stops and asks, in a dialog, whether to search further, so a commit the graph can never show, hidden by `onlyFollowFirstParent` or belonging to a repository the graph does not list, cannot make it read a whole huge history unasked. Nothing is drawn while the question is open. A yes doubles the size at which it asks again (100,000, then 200,000, and so on). Cancel, Escape, or another dialog taking over goes back to the page size the graph had before the reveal, through a one-shot dismiss hook on `hideDialog` (`dialogDismissCallback`), so the graph is never left on its loading screen. The loop keys off `pendingFocusCommitHash`, not off one request,
  so it survives the graph's own first load racing the reveal. It serves every
  reveal: the Reflog tab's Show in Graph, search results (whose `loadCount` is
  computed in date order and can fall short under another ordering) and Jump
  to HEAD. **Considered and left:** an exact position query, as search
  computes, would avoid reading up to twice the commits needed and would fail
  fast for a commit that is not in the view. It has to mirror every mode of
  the loader (reflog, unreachable commits, ordering, glob patterns), while the
  loop uses the real loader. A commit that is not found once everything has been read still gets the plain "Unable to show selected commit" dialog, which does not say why. One string was added, `dialog.revealSearchFurther`, in all five bundles (nl, pl, zh-cn and zh-tw agent-translated); the buttons are the existing Yes and Cancel. Tests: four new in `tests/webview/webviewPanel.test.ts`
  (held until ready and delivered once, the latest of several wins, nothing
  held for a startup screen, forgotten on a rebuild into one), with the F1-06
  test now modelling a listening webview; and
  `tests/webview/showCommitReveal.test.ts` (already loaded, bigger pages with nothing drawn in between, everything read, asking at the ceiling, a yes asking again at twice the size, a yes that reaches the commit, and Cancel and Escape going back to the earlier size), which drives the
  real `main.ts` against a simulated backend. The cold-start and deep-commit
  tests fail on the old code. Gates: typecheck, strict Biome on the four
  changed files, whole-tree lint, webview 110 files (1,504 tests) and backend
  139 files (2,003). Not run: coverage and SonarQube, since nothing was
  committed, and VS Code itself: the cold start is proven against the panel
  harness, not an editor window.
- `2026-11-29`: **Blame hotspot color schemes and `git-graph-libre.blame.heatScheme`
  (`6512dd03`)** on `main`. Adds 22 selectable OKLCH color schemes beside the
  F4-04 default slate-to-amber palette, consolidates all blame heat tokens in
  one stylesheet, and adds an extension setting to choose a default scheme other
  than `"default"` (extending `BQ7`, which previously declared no Blame settings
  beyond `showBlame`).
  - **Catalog and stylesheet (`src/blameHeatSchemes.ts`,
    `media/blame-tab/blame-schemes.css`, `media/tokens.css`,
    `media/blame-tab/blame-tab.css`, `src/extension/blameTab/blameTabHtml.ts`):**
    `HEAT_SCHEMES` lists the 22 named palettes in selector order
    (`blue-orange-icb`, `cool`, `cyan-hot`, `gem`, `glow`, `green-fire-blue`,
    `hilo`, `inferno`, `magenta-hot`, `magma`, `orange-hot`, `physics`,
    `plasma`, `red-hot`, `royal`, `sepia`, `smart`, `thal`, `thallium`,
    `thermal`, `viridis`, `yellow-hot`) alongside `DEFAULT_HEAT_SCHEME`,
    `BLAME_HEAT_SCHEME_IDS`, `parseHeatScheme`, and `normalizeHeatScheme`. The
    default F4-04 `--ngg-blame-heat-0`..`9` dark and `body.vscode-light` values
    moved out of `media/tokens.css` into `.ggl-blame` and
    `body.vscode-light .ggl-blame` at the top of
    `media/blame-tab/blame-schemes.css`; each named scheme overrides them via
    `.ggl-blame[data-heat-scheme="<id>"]` and
    `body.vscode-light .ggl-blame[data-heat-scheme="<id>"]` (higher specificity
    in both themes). `buildBlameTabHtml()` links `blame-schemes.css` after
    `blame-tab.css`, and `blame-tab.css`'s header comment now points to
    `blame-schemes.css`.
  - **Header selector and localization (`src/webview/blameTab/view.ts`,
    `src/blameTabTypes.ts`, `src/extension/blameTab/blameTabPanel.ts`,
    `l10n/bundle.l10n{,.nl,.pl,.zh-cn,.zh-tw}.json`):** `.blame-heat` now
    renders `.blame-heat-scheme-select` after the hotspot mode selector (hidden
    when hotspot mode is `off`) with `Default` first and the 22 named schemes
    after it. Two bundle keys were added across all five bundles
    (`blame.heatScheme` / `blame.heatSchemeDefault`, agent-translated for nl,
    pl, zh-cn and zh-tw); the 22 palette names stay unlocalized. `render()` sets
    `root.dataset.heatScheme` for named schemes and deletes it for `default`.
  - **Extension setting `git-graph-libre.blame.heatScheme` (`package.json`,
    `package.nls{,.nl,.pl,.zh-cn,.zh-tw}.json`, `src/config.ts`, `README.md`,
    `src/blameTabTypes.ts`, `src/extension/blameTab/blameTabPanel.ts`):**
    contributed as a string enum matching `BLAME_HEAT_SCHEME_IDS`, default
    `"default"`, with `enumDescriptions` (localized
    `%config.blame.heatScheme.default%` followed by each scheme's label) and
    `config.blame.heatScheme` / `.title` / `.default` in all five
    `package.nls*.json` files. `config.blameHeatScheme()` validates against
    `BLAME_HEAT_SCHEME_IDS` via `getStringUnionConfig()` and falls back to
    `"default"`. `BlameDisplay.heatScheme` carries the setting live to the tab,
    and `blameTabPanel.ts` reloads with `preserveScroll = true` when
    `git-graph-libre.blame.heatScheme` changes in `onDidChangeConfiguration`.
  - **Setting default vs per-tab override (`src/webview/blameTab/rowModel.ts`,
    `src/webview/blameTab/main.ts`, `src/webview/blameTab/view.ts`):**
    `BlameViewState.heatScheme` stores `BlameHeatScheme | null` (`null` means
    follow `display.heatScheme`, resolved by `effectiveHeatScheme(state)`).
    Fresh tabs inherit the configured default and keep `heatScheme: null` in
    saved state when unrelated preferences (such as gutter width) save; choosing
    a scheme in the header saves a per-tab override (picking the configured
    default clears it back to `null`); changing `git-graph-libre.blame.heatScheme`
    live while the tab is open (`state.labels !== null &&
    message.display.heatScheme !== state.display.heatScheme`) clears any stale
    override and persists `null` so the new setting applies immediately without
    rebuilding the hunk DOM; unknown saved values fall back to
    `display.heatScheme`.
  - **Tests and visual verification:** `tests/webview/blameTab/hotspotCss.test.ts`
    verifies `media/tokens.css` defines no `--ngg-blame-heat-*`, verifies the
    default dark/light blocks and all 22 named dark/light blocks in
    `media/blame-tab/blame-schemes.css` define all ten OKLCH steps with zero raw
    color literals; `tests/webview/blameTab/hotspot.test.ts` updates the `Newer`
    legend assertion and covers `parseHeatScheme`, `normalizeHeatScheme`,
    `effectiveHeatScheme`, scheme selector rendering/hiding, `data-heat-scheme`
    toggling, configured default inheritance, per-tab override persistence across
    reloads, live setting updates clearing overrides, and unknown saved scheme
    fallback; `tests/backend/config.test.ts`, `tests/backend/manifest.test.ts`,
    `tests/webview/blameTab/main.test.ts`, `tests/webview/blameTab/fixtures.ts`,
    `tests/webview/blameTabPanel.test.ts`, `tests/webview/extensionSettings.test.ts`,
    and `tests/webview/webviewHtml.test.ts` cover accessor validation, manifest
    enum/label parity with `HEAT_SCHEMES`, `blame-schemes.css` HTML inclusion,
    live config reload, and Settings Hub loading. Headless QtWebEngine renders
    (`QT_QPA_PLATFORM=offscreen`, `QT_SCALE_FACTOR=2`) verified dark and light
    themes for both `default` and `viridis` using the real stylesheets and built
    `out/blameTab.min.js`.
  - **Gates (verified pre-commit for `6512dd03`):** strict Biome clean on all 28 touched
    TS/JSON files; `pnpm run package` (typecheck, whole-tree lint, production
    esbuild) clean; `pnpm run l10n:check` 100% across nl, pl, zh-cn and zh-tw
    (1,103 bundle keys, 140 `package.nls` keys); `pnpm run kb:check` clean;
    `pnpm run test` green (backend 139 files / 2,006 tests, webview 110 files /
    1,514 tests); fresh coverage run (`vitest run --coverage --maxWorkers=4`)
    green (249 files / 3,520 tests, 93.4% total lines; `blameHeatSchemes.ts`
    100%, `rowModel.ts` 100%, `blameTabHtml.ts` 100%, `main.ts` 98.2%,
    `config.ts` 97.6%, `view.ts` 95.7%, `blameTabPanel.ts` 89.1%; note an
    unconstrained parallel coverage run flaked on the pre-existing 50 ms timeout
    in `tests/backend/queries/worktreeStatus.test.ts` and once on a 1 s clock
    boundary in `tests/backend/engine/blameParity.test.ts`); `pnpm run
    sonar:scan` gate **`OK`** (final CE task
    `1f13ea6c-fe81-4769-9b61-0652c8bb3ba4`, analysis
    `efeb60a3-acef-4d7f-bc35-05d7459c4478`: `new_coverage` 90.0%,
    `new_duplicated_lines_density` 0.19%, `new_violations` 0,
    `new_software_quality_high_issues` 0, 0 reliability/security/blocker issues,
    0 new security hotspots; an earlier scan, CE task
    `92db7cc3-5f32-455b-94eb-cca2d86ca157` / analysis
    `48a9b513-7dcc-4bc4-942f-ca44c0004699`, flagged `typescript:S3776` on
    `view.ts` `render()` complexity 18 > 16 and two `typescript:S7763`
    re-exports in `rowModel.ts`, all cleared by extracting `hasVisibleLines`,
    `applyRootStyle`, and `replaceHeaderOnly` in `view.ts` and importing
    `parseHeatScheme`/`normalizeHeatScheme` directly from `@/blameHeatSchemes`).
    Remaining gap: native review of the four agent-translated locales.
