---
summary: >-
  Layer map (`extension.ts`, `gitClient.ts`, queries, actions,
  `messageHandler.ts`, webview); Biome and CI SonarQube setup (`.github/workflows/ci.yml`
  with `communityBranchPlugin`, `ZAM` gate, `Zam` profiles); dated
  `sonar.projectVersion` advances; feature route.
---

# Current Architecture

The extension is already split into clean layers:

- Extension shell: `src/extension.ts` initializes localization, output, persistent
  state, avatar manager, status bar, repo manager/search/watcher, git client, and
  webview panel.
- Git client: `src/backend/gitClient.ts` wraps `simple-git` and swaps base repo or
  git binary when the active repo/config changes.
- Backend queries: `src/backend/queries/loadCommits.ts`,
  `loadBranches.ts`, and `commitDetails.ts` translate webview requests into Git
  data models.
- Own-process Git runners: besides `runGitRaw`, `runGitWithInput`
  (`src/backend/utils/gitRunner.ts`, stdin) and `remoteTags`
  (`src/backend/queries/remoteTags.ts`, the network `git ls-remote` read with
  its own bounded processes: timeout with tree kill, output cap, at most 4 at
  a time, abortable, stdin closed) run Git without the graph's queue; each is
  still recorded through `runGitCommand`.
- Backend actions: `src/backend/actions/*` contains small functions for branch,
  tag, merge, and commit operations.
- Checkpoints: `src/backend/checkpoint/` saves a worktree's uncommitted work as
  a tree under `refs/ggl/checkpoints/` and puts it back. `format.ts` says what
  the tree holds and why something is refused, `state.ts` reads the worktree
  and `contents.ts` the bytes of its files, `store.ts` writes the tree,
  `plan.ts` decides what a restore touches and `apply.ts` does it and can undo
  it, `lock.ts` is `index.lock` and `unfinished.ts` the note of a restore that
  did not end, which outlives the lock; `actions/checkpoint.ts` and
  `queries/checkpoints.ts` are what others call. Files go in and out as bytes,
  past Git's filters and hooks, through `runGuardedGit`. A ref to a tree and not
  to a commit stays out of every walk over all refs, in Git and in the engine,
  so no reader filters it (`tests/backend/agent/checkpointViews.test.ts`).
- Agent command: `src/agent/` is built to `out/ggl.js`, runs without VS Code
  and never imports `vscode`. `cli.ts` parses, `commands/index.ts` lists the
  commands (`commands/batch.ts` asks several at once), `mcp.ts` serves them as
  an MCP server without an SDK, `repo.ts` and `trust.ts` bind a request to one trusted repository,
  `git.ts` hardens every Git read over `runGitWithTimeout`, and `envelope.ts`
  redacts and limits the answer. Its rules are "Interface and safety contract"
  (Ongoing work). The backend reaches `vscode` only through the lazy `@/l10n`
  imports (`tests/backend/agent/noVscode.test.ts`); `buildExtensionUri()` is
  in `src/extension/utils/extensionUri.ts`.
- Agent tools in VS Code: `src/extension/agentTools/` sits behind the
  off-by-default, machine-scoped `agentTools.enabled`. `launcher.ts` writes the
  `ggl` scripts into global storage, `register.ts` puts that folder on the
  terminals' path and registers `out/ggl.js mcp`, and `setup.ts` (loaded on
  demand) adds ticked repositories to the trust list. `channelServer.ts` lets
  `ggl` reach the window: a named pipe or a Unix socket whose messages, folder
  and file format are in `src/agent/channel/protocol.ts`, with `client.ts` as
  the other side. Its threat model is on the page of slice AT17 (Ongoing work).
  `proposals.ts` in the same folder takes a rebase plan sent over that channel
  (`src/agent/proposal.ts` parses it, strictly, on both sides), checks it
  against the window's own Git reads, shows it in the rebase editor, and runs
  it only for the person's click, after checking again (slice AT18).
  `checkpointDialog.ts` asks before a checkpoint is saved, restored or deleted,
  for the palette's commands and for a request from the channel (slice AT20);
  its commands need neither the setting nor the trust list. For a request it asks
  the safety policy (`src/agent/policy.ts`), which can also let old checkpoints
  expire: `checkpointExpiry` wants the rule both accepted and in the worktree.
- Message contracts: `src/types.ts` and `src/backend/types/*` define typed request
  and response payloads.
- Webview bridge: `src/extension/webviewBridge.ts` maps messages between the
  extension host and webview.
- Webview UI: `src/webview/main.ts`, `src/webview/dropdown.ts`, and
  `src/webview/graph.ts` render controls, commits, context menus, and the SVG
  graph.
- Styling/localization: `media/*.css`, `l10n/*.json`, and `package.nls*.json`.
- Verification: `pnpm run typecheck`, `pnpm run format`, `pnpm run lint`,
  `pnpm run test`, `pnpm run l10n:check`, and package/build scripts in
  `package.json`.
- Linting and formatting: Biome is the active workflow tool. Keep the existing
  script names (`format`, `format:fix`, `lint`, `lint:fix`) wired to Biome so
  CI, maintainers, and future agents have one stable command surface. Use
  `biome.jsonc` for repository-wide migration-friendly checks and
  `biome.strict.jsonc` as the stricter target for new files and touched code.
- SonarQube runs automatically in GitHub Actions (`.github/workflows/ci.yml`)
  on every pull request tip and as a required pre-release gate from
  `.github/workflows/publish.yml` (maintainer, `2026-12-31`). Local pre-commit
  SonarQube scans are no longer required: agents run only the tests and checks
  relevant to their change locally. `sonar-project.properties` holds the project
  metadata, exclusions, `engine/Cargo.toml` manifest path, and
  `coverage/lcov.info` report path; CI supplies `SONAR_TOKEN` (Actions secret)
  and `SONAR_HOST_URL` (Actions variable/secret). Never record the configured
  address or token anywhere in this repository, and do not commit tokens,
  generated `.scannerwork/` output, or generated `coverage/` output.
  The project key is `git-graph-libre`.
- If running `sonar-scanner` locally for ad-hoc debugging, never prefix the
  command with an empty `SONAR_TOKEN=` (the empty env var overrides
  `sonar.token` in the system config and triggers `HTTP 401`).
- Quality profiles on the server (`2026-10-19`): every language this project
  scans has a profile named `Zam` inheriting from the built-in **Sonar way
  comprehensive**.
  - **Rust** (`rust`) differs from its parent in one override:
    cognitive complexity `S3776`, threshold 16 instead of 15, severity
    `CRITICAL`.
  - **JavaScript** (`js`, created `2026-10-19`) carries the same `S3776`
    override and 16 rules of its own, 440 active in all:
    - from the built-in **Sonar agentic AI** profile, the two its parent
      lacks: `S6440` and `S7764`;
    - ten rules the TypeScript `Zam` enforces, at its severities: `S2260`,
      `S3786`, `S1117`, `S1172`, `S3801`, `S2424`, `S2427`, `S4139`,
      `S5867`, `S4326`;
    - four guards against quietly bypassing checks: `S1291` (tracks
      `NOSONAR`), `S125` (commented-out code), `S3827` (use before
      definition), and the custom rule `javascript:zam_suppression_comments`.
      That last one is built on the `S124` template because templates can't
      be activated directly, and flags `biome-ignore`, `eslint-disable`,
      `@ts-ignore`, `@ts-expect-error` and `@ts-nocheck`. A flagged comment
      is removed or recorded and accepted, as "Suppression comments on
      record" (Reference) says (`2026-12-16`).
    The TypeScript `Zam` has the same guards (`2026-10-19`): `S1291`, `S125`
    and `typescript:zam_suppression_comments`. It has no `S3827`, because the
    TypeScript compiler already rejects use before definition. That makes
    476 active rules.
  - **TypeScript** (`ts`) activates 34 rules beyond its parent.
  Rust and TypeScript are assigned to the `git-graph-libre` project rather
  than set as server defaults. JavaScript was not yet assigned when this
  was recorded. Read the current state off the server (`/api/qualityprofiles/search`)
  rather than trusting this list.
- Historical note: before `.github/workflows/ci.yml` moved SonarQube to PR CI
  on `2026-12-31`, scans ran locally on the uncommitted working tree with
  `pnpm run test:coverage` before committing. The dated version-advance log
  below preserves that history.
- The `Previous Version` new-code window is only as tight as
  `sonar.projectVersion`. It remained `1.0.0` from the `0.4.1-ai-dev` analysis
  of `2026-07-03` through the completed 1.0.0 quality work. On `2026-07-27` it
  was deliberately advanced to `1.1.0` with the package's backward-compatible
  history-recovery and ref-label feature release, starting the next stricter
  analysis epoch. The first 1.1.0 analysis follows the same pre-commit rule and
  must use fresh coverage from the completed working tree.
- On `2026-08-06` `sonar.projectVersion` was advanced to `1.3.0` with the
  root-commit square rendering and root-line termination release, correcting the
  drift where it had stayed at `1.2.0` through the `1.2.0`/`1.2.1` releases. The
  first 1.3.0 analysis uses fresh coverage from the completed working tree.
- On `2026-09-03` the package version and `sonar.projectVersion` were advanced
  together to `1.4.0`. Reason: the whole telemetry and consent epoch — the
  client, the three-state consent, the gate screen, the read-side instrumentation
  and Dutch — had accumulated inside a `Previous Version` window still anchored
  at `1.2.0`, so a slice adding a handful of lines was being measured against
  thousands. Advancing closes that window and starts the next analysis epoch at
  the 1.4.0 line. The first 1.4.0 analysis uses fresh coverage from the completed
  working tree, and the gate window will report `1.3.0` until the following
  advance — that is the definition working as intended, not drift.
- On `2026-09-03` both versions advanced to `1.4.1` for the annotated-tag
  empty-message bug fix. This opens a patch-release analysis epoch for the
  changed tag request, backend action, and dialog behavior.
- On `2026-09-03` both versions advanced again to `1.4.2` for the merged
  submodule-discovery pull request and its telemetry. Advancing matters more
  than usual here: the new code arrived from **outside** and was analyzed only
  after it was already on `main`, so the `Previous Version` window is the one
  thing that isolates a contributor's diff for review. Leaving it at `1.4.1`
  would have measured the merge against an empty window instead.
- On `2026-09-07` both versions went `1.4.3` → `1.5.0` with the staging-panel
  release. **`1.4.3` was analyzed but never tagged or published**, so it is a
  version string in the analysis history and not a release; the maintainer
  chose `1.5.0` for the tag because the staging panel makes the delta since
  `v1.4.2` a minor. The consequence for reading the gate: the `1.4.3` analysis
  of that morning is what measured the whole release against the `1.4.2`
  baseline, and the `1.5.0` analysis behind it measures only what changed after
  it. Two analyses, one release — check the window (`period.parameter`) before
  quoting a `new_coverage` number from either.
- On `2026-10-16` both versions advanced `1.7.0` → `1.8.0` at the maintainer's
  request. **`1.7.0` was analyzed but never tagged or published** — the last
  release tag stays `v1.6.2` until `v1.8.0` is cut — so this is the third
  folded version number after `1.4.3` and `1.5.1`: the whole Rust engine line
  (Phase 16), the dialog Enter-to-confirm, the multi-select quick toggle, the
  `--no-commit` dialog options, and the context-menu overflow fix ship as one
  `1.8.0` section in the changelog, and there is no `[1.7.0]` heading or
  compare link. Advancing `sonar.projectVersion` with the package version
  closes the `Previous Version` window that measured the engine line against
  `1.6.2` and starts the next epoch at the `1.8.0` line; the first `1.8.0`
  analysis therefore measures only what changes after it, so check
  `period.parameter` before quoting a `new_coverage` number from either side
  of the advance. The `1.6.0`/`1.6.1`/`1.6.2` and `1.7.0`-line advances are
  recorded in their release and slice notes rather than in this list.
  Gate over the bumped tree (`2026-10-16`): strict Biome clean on the touched
  files, `pnpm run package` clean (258 files linted; one `info` that the
  `biome.jsonc` `$schema` still names `2.5.13` against CLI `2.5.15`),
  `pnpm run test` green (`69`/`704` backend plus `48`/`503` webview),
  `pnpm run l10n:check` `100%` for all four locales, fresh
  `pnpm run test:coverage` `117` files / `1207` tests at `93.0%` lines
  (`6558/7054` in the generated `lcov.info`). The Rust arm was skipped under
  its own rule: the bump touches no `engine/**` file.
  The first `pnpm run sonar:scan` attempt that day failed during bootstrap
  (`Failed to parse the entry in the bootstrap index`): the configured host
  was answering every path with a Cloudflare `307` to a GitHub organization
  page, so the scanner downloaded markup where it expects its engine index,
  and nothing listened on `127.0.0.1:9000` either. After the maintainer
  restored the instance the same day — it came back as `26.10` and sat at
  `DB_MIGRATION_NEEDED` until its migration ran, then `UP` — the whole gate
  was rerun in order with fresh coverage, and the scan completed: task
  `a383aee0-9cd1-4be8-bff5-7cd52d491360`, analysis
  `55b3f62f-40b1-4af0-9836-a8a79c388e47`, window `PREVIOUS_VERSION 1.7.0`
  as expected for the first `1.8.0` analysis. **That first verdict was
  `ERROR`, on exactly one of its seven reported conditions**: the
  project-wide `software_quality_reliability_issues = 0` read `13`. Every
  new-code condition passed (`new_coverage` `88.8` against `85`,
  `new_violations` `3` against `5`, `new_duplicated_lines_density` `0.0`,
  `new_software_quality_high_issues` `0`), as did the maintainability-rating
  and security project-wide conditions. The `13` were all inherited, none of
  them in code this bump — or the whole `1.7.0` line — added: ten
  `typescript:S9383` floating-promise findings (eight in
  `src/avatarManager.ts`, one each in `src/extension/repoManager.ts` and
  `src/extension/workspaceSearch.ts`) and three `typescript:S7503`
  async-without-await findings that now carry a `RELIABILITY` impact
  (`src/backend/utils/gitRunner.ts`, `src/extension/messageHandler.ts`,
  `src/extension/workspaceWatcher.ts`). They surfaced because the server
  was upgraded (`26.9` → `26.10`) between the last green scan and this one;
  this is the project-wide-condition trap the gate notes above describe,
  arriving via a rule-set change rather than via code. The `3`
  new-code violations under the threshold were all `typescript:S5906`
  assertion-style findings in `tests/webview/rendering.test.ts` from the
  merged feature branches.
  The maintainer directed fixing them rather than accepting them in the UI,
  in small signed commits on this branch: the eight `avatarManager`
  floating promises settled or explicitly `void`ed, `checkReposExist`
  rewritten as plain `async`/`await` (its promise-constructor wrapper would
  have hung forever on a rejection, though `isGitRepository` cannot reject),
  the depth-change rescan marked `void` like its `extension.ts` twin, the
  three needless `async`s dropped where each contract already allowed it
  (`runGitCommand` awaits its operation inside `try`/`catch`; the bridge
  handler type is `void | Promise<void>`; the watcher matches its
  non-async sibling), and the three `S5906` assertions switched to
  `toHaveLength` instead of sheltering under the threshold of `5`. Each
  commit ran strict Biome on its staged files, the full typecheck, and its
  focused suites. The whole gate then reran in order — `package`, `test`
  (`69`/`704` plus `48`/`503`), `l10n:check` `100%`, fresh `test:coverage`
  (`117`/`1207`, `93.0%` lines in `lcov.info`) — and the rescan returned
  **`OK` on all seven conditions**: task
  `69732471-f01e-40f6-9d16-b34d5979f2dc`, analysis
  `e48941f4-7920-4689-8f8f-20b352682e4c`, window `PREVIOUS_VERSION 1.7.0`,
  `software_quality_reliability_issues` `0`, `new_violations` `0`,
  `new_coverage` `87.0`, duplication `0.0`, high issues `0`. An independent
  re-read of the API after that analysis agrees: reliability-impact open
  issues `0`, new-period open issues `0`, new-period `TO_REVIEW` hotspots
  `0` (26.10's hotspots search wants `project=`, not `projectKey=`). Only
  with that `OK` on record was the bump itself committed.
- On `2026-10-16`, the same day `v1.8.0` was tagged, both versions advanced
  `1.8.0` → `1.8.1` at the maintainer's request, before the scan of the
  engine Author Date and status-indicator slice (see "Author Date through the
  engine, and the status indicator" under Phase 16). The first `1.8.1`
  analysis reports window `PREVIOUS_VERSION 1.8.0` as expected: task
  `176b638a-3278-46da-9ec3-def314094b4c`, analysis
  `ac7c34e8-2c17-4711-bf1f-653a9e7d36a4`, **`OK` on all seven conditions**
  (`new_coverage` `95.7`, `new_violations` `0`, duplication `0.0`, high,
  reliability and security issues `0`, maintainability rating `1`), and no
  `TO_REVIEW` hotspots in new code.
- On `2026-10-20` the maintainer advanced both versions `1.8.1` → `1.9.0` on
  `main` (`d2b3f4f`) for release 1.9.0, "The Diff", and `the-diff` was
  rebased onto that commit. Every 1.9.0 integration analysis before it ran
  at `1.8.1`, so their window was `PREVIOUS_VERSION 1.8.0`. The first
  `1.9.0` analysis reports window `PREVIOUS_VERSION 1.8.1` as expected:
  task `252c38e1-306d-470a-bda0-e2d38a86e5ae`, analysis
  `e04774ed-1e18-455b-8097-a9c23207cc46`, **`OK`** on the seven conditions it
  reported (`new_violations` `0`; high, blocker, reliability and security
  issues `0`; maintainability issues `41`; rating `1`), and no `TO_REVIEW`
  hotspots in new code. Check `period.parameter` before quoting a new-code
  number from either side of the advance.
- On `2026-11-06` `package.json` advanced `1.9.0` → `1.10.0` at the
  maintainer's request (`dc29ba6`). `sonar.projectVersion` followed on
  `the-worktrees`, once the integration gate was clean: gate 9 on `406d999`
  (task `56b8345e`), with its one S9381 cleared. The order matters. The
  new-code window is the previous version's, so advancing it while W32's
  13 findings were open would have moved them out of new code unfixed.
  Every 1.10.0 integration analysis before the advance ran at `1.9.0`.
  The first `1.10.0` analysis, on `b450242`, reports the window
  `PREVIOUS_VERSION 1.9.0`, starting `2026-11-06T13:28:22Z` (gate 9's
  analysis), as expected. It is task
  `d7b4bea1-fe45-407c-b3ec-3021387ab3b0`, quality gate **`OK`**, with
  `new_violations` 0, reliability and security issues 0, and new coverage
  100%.
- On `2026-11-23` `package.json` and `sonar.projectVersion` advanced
  together `1.10.0` → `1.11.0` in the release commit of 1.11.0 "Looking
  Back" (R90), after the last analysis at `1.10.0` came back clean: main
  `b13e4787`, task `5e30cf54-d809-47f4-afc2-096f18fa7880`, quality gate
  **`OK`**, `new_violations` 0, high-severity, reliability and security
  issues 0, no hotspots to review, new coverage 89.8 %, new duplication
  0.15 %. Every 1.11.0 integration analysis (three scans and their fix
  slices S1 and S2) ran at `1.10.0`, so all of the release's code was new
  code when it was judged; the advance opens the next window. The first
  analysis at `1.11.0`, on the final release tree `e4c13e7c` (after two
  credit fixes, `0dc1e243` and `e4c13e7c`), is task
  `13737842-e3a8-4d1b-aec3-63835446250a`: quality gate **`OK`**,
  `new_violations` 0, no hotspots, new duplication 0.0 %. After the Reflog
  fixes Q3 and Q4, the final tree `d88e20e3` is task
  `fa3be804-35b7-4e49-950b-a8c4a4a6e052`: gate **`OK`**, 0 new issues, new
  coverage 86.8 %.
- On `2026-11-29` `package.json` and `sonar.projectVersion` advanced together
  `1.11.0` → `1.12.0` in the 1.12.0 release commit, after the final analysis at
  `1.11.0` on the completed 1.12.0 code tree (`6512dd03`, task
  `1f13ea6c-fe81-4769-9b61-0652c8bb3ba4`, analysis
  `efeb60a3-acef-4d7f-bc35-05d7459c4478`) came back quality gate **`OK`**
  (`new_violations` 0, high-severity, blocker, reliability and security issues
  0, 0 new hotspots, `new_coverage` 90.0 %, `new_duplicated_lines_density`
  0.19 %). All 1.12.0 development code (interactive rebase, Statistics tab,
  File History, engine blame `ggl-blame`, autosquash dialog, deep commit
  reveal, and Blame hotspot color schemes) was judged as new code under the
  `1.11.0` epoch; the advance opens the post-1.12.0 window. The first analysis
  at `1.12.0`, on the release tree (`c07c3ac5` + release prep), is task
  `e90adca7-b75b-41ec-91b1-13d099f7dc25` (analysis
  `9f8e0aa4-52b5-46ce-b2a9-d7b358faae80`, window `PREVIOUS_VERSION 1.11.0`):
  quality gate **`OK`**, `new_violations` 0, 0 new hotspots, `new_coverage`
  96.6 %, `new_duplicated_lines_density` 0.0 %.
- On `2026-12-05` `package.json` and `sonar.projectVersion` advanced together
  `1.12.0` → `1.12.1` for the `1.12.1` patch release (`git-graph-libre.showPullButton`,
  issue #40), after the final `1.12.0` analysis on the feature tree (`fbef8d8c`,
  task `be9b728a-f0a1-4381-a296-261e40d7dfa2`, analysis
  `d1e0a112-bdc6-4086-a9e8-431ccfc92425`) returned quality gate **`OK`**
  (`new_violations` 0, 0 new hotspots, `new_coverage` 97.6 %,
  `new_duplicated_lines_density` 0.0 %). The first baseline analysis at
  `1.12.1` (task `f923519c-bef9-4617-9e03-f50a1645d83d`, analysis
  `662bb941-59d4-4cbc-862e-fb72afea1fdd`, window `PREVIOUS_VERSION 1.12.0`)
  returned quality gate **`OK`** (`new_violations` 0, 0 new hotspots,
  `new_coverage` 98.8 %, `new_duplicated_lines_density` 0.0 %).
- The `1.12.1` release analysis, on the final tree (`main` at `17b46455`,
  which adds the Remotes dropdown, multi-merge and the Dependabot bumps, plus
  the release preparation), is task `86168929-7193-4cd3-9980-e6fbe09e8855`,
  analysis `31dc1f65-c3d1-438a-a1e6-17b4e8980529` (window `PREVIOUS_VERSION
  1.12.0`): quality gate **`OK`**, `new_violations` 0, 0 new hotspots,
  `new_coverage` 89.6 %, `new_duplicated_lines_density` 0.0 %.
  `sonar.projectVersion` stays `1.12.1` until the next release opens its
  window.
- On `2026-12-13` `package.json` and `sonar.projectVersion` advanced together
  `1.12.1` → `1.12.2` for the `1.12.2` patch release (hidden branches,
  settings search #67, Explorer Add to .gitignore, holiday greetings, fixes
  #68 and #69, engine `1.0.34`). The merged tree's first analysis at `1.12.1`
  (task `940eca4f-6218-4f76-a9d8-a5e13e9a049f`) returned quality gate
  **`ERROR`** on `new_violations` 9 against a limit of 5 — eight findings
  PR #80 had carried in unnoticed plus one engine complexity finding — so the
  release waited for `8c167365`, `6186cd5d` and `68180bfa`; the re-scan (task
  `553935b9-995a-4a3a-883e-6e44b4dd673d`, analysis
  `4654b996-16b8-421a-9b87-a8670948f919`) returned **`OK`** (`new_coverage`
  91.9 %, `new_duplicated_lines_density` 0.0 %). The first baseline analysis
  at `1.12.2` (task `c6eb07eb-8a46-4263-87ea-b5ee9a8c9d61`, analysis
  `4f4d797e-6498-4c42-8b16-5bf613b6d77b`, window `PREVIOUS_VERSION 1.12.1`)
  returned **`OK`** with `new_violations` 0. `sonar.projectVersion` stays
  `1.12.2` until the next release opens its window.
- On `2026-12-16` `package.json` and `sonar.projectVersion` advanced together
  `1.12.2` → `1.12.3` for the `1.12.3` patch release (#81, #83, #84 and #85,
  Create Branch push targets, grouped settings, engine `2.0.0`), the first
  scans from the maintainer's Windows machine (scanner
  `~/.local/opt/sonar-scanner`, run as `sonar-scanner.bat` through
  `pnpm run sonar:scan`). The last analysis at `1.12.2`, on the finished
  release code (`main` at `304223d5`), is task
  `f327233c-d31c-4f4d-9a9c-16593a8496bb`, analysis
  `325283de-3651-4f4c-9996-bb192d232898` (window `PREVIOUS_VERSION 1.12.1`):
  quality gate **`OK`**, `new_coverage` 94.8 %,
  `new_duplicated_lines_density` 0.0 %, 0 new hotspots, and `new_violations`
  1 (S6582 in `tagAutoName.ts`, fixed before the advance so it would not
  leave new code unfixed). Coverage came from a run with 60 s test timeouts
  and `--coverage.reportOnFailure=true`, because the suite has known Windows
  failures ("Windows test-suite findings", Ongoing work) and Vitest writes no
  report when a test fails. The first analysis at `1.12.3`, on the release
  tree, is task `d6ebc5f7-4ff9-49ee-9b0f-07efc7bdc5f4`, analysis
  `ed327f4a-e976-4313-9b7c-f0bd0bae2b46` (window `PREVIOUS_VERSION 1.12.2`):
  **`OK`**, `new_violations` 0, `new_coverage` 100.0 %,
  `new_duplicated_lines_density` 0.0 %, 0 new hotspots, project-wide
  maintainability issues 59 (limit 100), reliability and security 0.
  `sonar.projectVersion` stays `1.12.3` until the next release opens its
  window.
- On `2026-12-16`, after the `1.12.3` release commit, every open issue of
  medium severity or above was cleared (maintainer request): `S3353` in
  `promise.ts` (high), `S4624` ×2 and `S3358` in the rebase editor's
  `protections.ts` and `view.ts`, `S3801` in `tagDetails.ts`, `S8782` in
  `webviewPanel.test.ts`, and `zam_suppression_comments` in `rebaseRange.ts`,
  which was kept, recorded and accepted ("Suppression comments on record").
  The four `S3512` findings in the same render functions went too, as the
  touched-file rule asks. The fixes are commit `9de54435`; the scan of that
  tree, task
  `9de8bac0-b5a0-45f5-9adf-b08a97926459`, analysis
  `67b670b0-1721-4b05-9b05-a602eb889cc2` (window `PREVIOUS_VERSION 1.12.2`),
  returned **`OK`**: `new_violations` 0, `new_coverage` 96.0 %,
  `new_duplicated_lines_density` 0.0 %, 0 new hotspots, open issues 59 → 48,
  none of them medium or above.
- On `2026-12-22` `package.json` and `sonar.projectVersion` advanced together
  `1.12.3` → `1.12.4`, because a dependency update raises the versions (One
  version, one binary), and 1.12.4 is the next release. The last analysis at
  `1.12.3`, on the merge of the four UI slices with gix `3a268c2` (`21728d25`),
  is task `e0f0eae8-2376-461c-b920-f5bf42f1c58f`, analysis
  `7d449bbf-dab2-429f-a169-ff5b1a153333` (window `PREVIOUS_VERSION 1.12.2`), so
  the slices were judged as new code: **`OK`**, `new_violations` 0,
  `new_coverage` 94.9 %, `new_duplicated_lines_density` 0.0 %, 0 new hotspots.
  The analysis at `1.12.4` with engine `2.0.1`, on the tree as committed, is
  task `0a0bd6c0-0dd8-43a4-92ca-07dd7186f9c0`, analysis
  `5540e33d-eed4-4795-8c4d-2c86ce374bce` (window `PREVIOUS_VERSION 1.12.3`):
  **`OK`**, `new_violations` 0, `new_coverage` 100.0 %,
  `new_duplicated_lines_density` 0.0 %, 0 new hotspots, 48 open issues as
  before. The release tree of `2026-12-23` adds one credit to the Contributors
  tab. Its scan, task `442580da-c4a1-42cb-8732-19499c88f532`, analysis
  `73167849-ceb7-46d1-aeac-933beda39e1c`, returned **`OK`** with the same
  numbers. The tree that ships has gix `1535906`, a corrected test helper and one
  more engine test. Its scan, task `1a0d2afe-5730-4900-bd65-5ff9994a61cc`,
  analysis `6ad31dfc-5035-4efd-8a94-d2cceeb01098`, returned **`OK`**:
  `new_violations` 0, `new_coverage` 100.0 %, `new_duplicated_lines_density`
  0.0 %, 0 new hotspots, 48 open issues. Since that day `vitest.config.ts` sets
  the longer limits for Windows, so the coverage run there needs only
  `--coverage.reportOnFailure=true`.
- On `2026-12-31` `package.json` and `sonar.projectVersion` advanced together
  `1.15.1` → `1.15.2` for the `1.15.2` release (Deep Search tab & hidden
  commits #177 with engine `2.0.5` on `gitoxide` `fed0e3ff` / `wasm-bindgen`
  `0.2.131`, documentation website #174, toolbar padding fix #186, and
  redesigned PR-tip CI/CD gate #187 with `Require CI on main` ruleset
  `30940871`). The last analysis on `main` at `1.15.1` (`fb101fa8`, using the
  100%-passing Linux LCOV artifact from PR #187 CI run `52869957585`), is task
  `7fd27ca4-a186-424c-a013-ec3b9f970bd1`, analysis
  `f42a51d4-a9d7-4c14-a1b3-8e8cbd97871d`: quality gate **`OK`**
  (`new_coverage` 94.6 %, `new_violations` 0, `new_duplicated_lines_density`
  0.0 %, 0 new hotspots, 7 project-wide maintainability issues, 0 reliability
  and 0 security issues). The first `1.15.2` baseline analysis (task
  `3f1ff127-0958-4806-a496-73860125c3af`, analysis
  `1d9bab0f-4ae8-465a-b2c6-74b7b07c809e`) also returned **`OK`** with `0` new
  violations and `0` new hotspots. `sonar.projectVersion` stays `1.15.2` until
  the next release opens its window.
- The project uses the maintainer's `ZAM` quality gate, and **not all of its
  conditions are scoped to new code**. As of `2026-07-29` it has six conditions:
  `new_duplicated_lines_density` at most `1` and `new_violations` at most `3` on
  new code, plus project-wide limits of at most `20` maintainability issues, at
  most `180` minutes maintainability remediation effort, `0` reliability issues,
  and `0` security issues. These project-wide conditions mean a slice can fail on
  pre-existing issues it never touched, so read the gate off the server
  (`/api/qualitygates/get_by_project` then `/api/qualitygates/show`) rather than
  assuming the conditions above are still current, and expect to fix inherited
  findings needed to get the slice green.
- The maintainer changed the gate between `2026-07-27` and `2026-07-29`: the
  `new_coverage >= 85` condition was **removed** and `new_violations` was
  loosened from `0` to `3`. Earlier slice notes quoting an `85%` coverage
  threshold are historical. Coverage is still worth generating and watching
  (`pnpm run test:coverage` before every scan) — it is simply no longer a gate
  condition, so a green gate is not evidence that coverage held.
- The gate changed again by `2026-09-02`, which is why it must be read off the
  server rather than from this list. `new_coverage >= 85` is **back**,
  `new_violations` is now at most `5`, and the project-wide issue-count and
  remediation-effort conditions have been replaced by
  `new_software_quality_high_issues = 0`,
  `software_quality_maintainability_rating = 1`,
  `software_quality_reliability_issues = 0`, and
  `software_quality_security_issues = 0`. The gate reports its `Previous
  Version` window as `1.2.0` while `sonar-project.properties` says `1.3.0` —
  that is the definition working as intended, not drift: new code is everything
  since the last analysis of the *previous* version, so the whole `1.3.0` line
  of work stays inside the window until the version is advanced again.
- The gate carried **eight** conditions when read on `2026-09-05`: the seven
  above plus `new_security_hotspots_reviewed >= 100`. It is reported back only
  when the analysis actually has new hotspots, so a `project_status` response
  listing seven `OK` conditions is not evidence the eighth is gone — read
  `/api/qualitygates/show?name=ZAM` for the conditions and
  `/api/hotspots/search?...&inNewCodePeriod=true&status=TO_REVIEW` for what
  would trip it. Until `2026-12-31`, the server ran plain Community Edition
  without branch/PR analysis (`26.10.0.133078` → `26.12.0.136340`), so every
  scan landed on the single `main` branch. On `2026-12-31`,
  `PlohnenSoftware/sonarqube-coolify` switched its base image to
  `mc1arke/sonarqube-with-community-branch-plugin` (matching `26.12.0.136340`)
  and `.github/workflows/ci.yml` integrated SonarQube into PR-tip CI and
  `publish.yml` via `SONAR_TOKEN` (Actions secret) and `SONAR_HOST_URL`
  (Actions variable or secret, never committed to git). The CI job
  auto-detects `communityBranchPlugin` via `/api/plugins/installed`, running
  isolated PR analysis (`sonar.pullrequest.*`) when present and falling back to
  single-branch analysis otherwise; on external forks or Dependabot PRs where
  GitHub withholds Actions secrets, the PR check skips SonarQube cleanly with a
  warning while `publish.yml` still enforces SonarQube (`require_sonar: true`)
  before building or publishing a release.
- Polling the API from the CLI: `sonar.host.url` in the scanner config has
  trailing whitespace, so `curl` fails with exit `3` (malformed URL) unless the
  value is sanitized, e.g.
  `HOST=$(grep -oP '^sonar\.host\.url=\K.*' /opt/sonar-scanner/conf/sonar-scanner.properties | tr -d ' \r\n' | sed 's:/*$::')`.
  A silent empty curl response is this, not an outage.
- The setup recorded in the older slice notes below — a ZIP install under
  `~/.local/opt/sonarqube` backed by `postgresql.service`, run as a
  `sonarqube.service` systemd user unit for user `z`, with a token at
  `/home/z/.sonar/neo-git-graph.token`, on WSL — belonged to an earlier machine.
  None of those paths exist now, and this machine is not WSL. Treat the exact
  commands recorded in those notes as historical evidence, not as runnable
  instructions.
- `sonar.coverage.exclusions=scripts/**,esbuild.js` keeps repo build tooling
  (l10n checker, octicons generator, esbuild driver) out of coverage
  requirements: these scripts run at build time outside the extension and have
  no unit-test harness. They remain fully analyzed for reliability and
  maintainability issues.

This gives future features a consistent route:

1. Add or extend backend types.
2. Add a focused query/action with tests.
3. Register it in `messageHandler.ts`.
4. Add webview request/state/rendering.
5. Add localized labels and manifest settings if user configurable.
6. Verify with focused tests, then full package checks for larger slices.
