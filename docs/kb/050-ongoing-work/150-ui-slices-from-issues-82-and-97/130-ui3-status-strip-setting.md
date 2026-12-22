---
summary: >-
  UI3, completes #82: the setting `git-graph-libre.showStatusStrip`, on by
  default. Off hides the status strip and shows status, version and component
  details at the top of the Settings popup's Extension tab, as part of the
  popup. With the strip off there is no Components popup and no hidden menu.
  Holds the wiring, the texts, the traps and the tests.
---

# UI3 — A setting that hides the status strip

Status: done — awaiting integration

Needs: —

Issue: `#82`. This pull request completes it, so its description says
`Closes #82`. It is integrated after UI2, which fixes the flicker reported in
the same thread.

Branch: `feat/issue-82-status-strip-setting`

Pull request title: `feat(settings): add a setting to hide the status strip and show its content in Settings (#82)`

Read first: `AGENTS.md`; `docs/kb/README.md` and every *always read* section;
Multi-agent releases (Rules); the register one level up, all of it; Issue #82
(Future work, Open GitHub issues), above all "What hiding the strip costs";
Temporary language switcher and the Webview UI Styling Guide (Reference).

## Touch

- `package.json`, `package.nls.json`, `package.nls.nl.json`,
  `package.nls.pl.json`, `package.nls.zh-cn.json`, `package.nls.zh-tw.json`: one
  setting
- `README.md`: one row in the settings table, and the bullet "Status at a
  glance"
- `src/config.ts`, `src/types.ts`, `src/extension/webviewHtml.ts`,
  `src/extension/webviewStatusStrip.ts`, `src/webview/global.d.ts`
- `src/extension/webviewL10n.ts` and all five `l10n/bundle.l10n*.json`: only if
  you need a new string
- `src/webview/main.ts`: everything about the setting and the Settings popup,
  nothing from `observeWebviewScroll()` to `getStickyOverlayHeight()`
- `src/webview/settingsWidget.ts`, `src/webview/settingsGroups.ts`,
  `src/webview/componentStatus.ts`, `src/webview/statusStrip.ts`
- `media/toolbar.css`: one new rule, directly after `.statusVersion`;
  `media/settings.css`
- `tests/backend/config.test.ts`, `tests/backend/manifest.test.ts`, and in
  `tests/webview/`: `graph`, `telemetryConsentScreen`, `webviewHtml`,
  `webviewStatusStrip`, `componentStatus`, `settingsWidget`,
  `settingsWidgetActions`, `settingsSearch`, `hiddenMenu`, `setup.ts`, and any
  other test that only needs the new config key to compile
- `docs/kb/040-reference/030-webview-ui-styling-guide.md`: one new bullet,
  directly above "Status strip states"
- `docs/kb/040-reference/050-temporary-language-switcher.md`: one sentence
- this file: the `Status:` line and `## Report`

## What the maintainer decided

A setting hides the status strip. **The strip is on by default.** When it is
off, Settings shows the status and the version. Both popups make no sense there:

- the hidden menu, behind a double right-click on the version, is **lost**. Give
  it no new entry point;
- the component details are shown **as part of the Settings popup**, not as a
  popup of their own.

There is no other place to choose, and no strip at the bottom.

## Steps

1. **Add the setting** `git-graph-libre.showStatusStrip`, a boolean, `true` by
   default, beside `showStatusBarItem`. Title: "Show Status Strip". Description:
   "Show the status strip above the graph, with the current status, engine
   warnings and the version. When it is off, the Settings popup shows them
   instead, on its Extension tab, and the hidden menu behind the version is not
   available. Enabled by default." Translate both into all four languages. In
   `settingsGroups.ts` it belongs to `graphAppearance`, beside
   `showStatusBarItem`. It is not a Workflow Shortcut: those are off by default.
2. **Wire it at both ends**, as `f74eee3e` does for its setting. That commit is
   your model (`git show f74eee3e`): `config.ts`, `webviewHtml.ts`, `types.ts`,
   `global.d.ts`, the boot config in `main.ts`, and
   `applyBooleanExtensionSetting()`, plus the README table and the tests that
   list every setting.
3. **Hide the strip.** `buildWebviewStatusStrip()` takes the setting and puts
   `hidden` on the section, so the first paint is already right. Add
   `.statusStrip[hidden] { display: none; }`, because `.statusStrip` sets
   `display: flex`. For a live change, add a method beside
   `updatePullButtonState()` and call it from `applyExtensionSettings()`.
4. **Show its content in Settings.** When the strip is off, the Extension tab
   starts with a status section, right below the search bar. It holds:
   - the status line, with the text and the state the strip would show, and the
     version;
   - the component details, drawn by `renderComponentDetails(container, status,
     true)`: the same rows and both links (copy the diagnostics report, open the
     log file).

   When the strip is on, there is no such section.
5. **Keep it live.** While the section is on screen, `setStatusStrip()` updates
   its status line, and `applyComponentStatus()` redraws its details. After each
   render of the popup, fill the details with the last known status, so they
   don't flash "Checking". Ask the host for a fresh one (`componentStatus`) once
   when the section appears, not on every render.
6. **Search.** Hide the section while the settings search has text, so that the
   results start at the top. `applyExtensionSettingsSearchFilter()` is the
   place.
7. **Documentation.** In the README, the settings table, and one sentence in
   "Status at a glance" that the strip can be hidden and where the details go
   then. In the Styling Guide, a bullet on the setting and its rule that the
   element stays in the document. In Temporary language switcher, that the menu
   cannot be reached while the strip is off (maintainer, `2026-12-22`).

## Traps

- **Never remove `#statusStrip` from the document.** `setStatusStrip()`,
  `statusStripShows()`, `setEngineState()`, the version's listener
  (`main.ts:918`) and the statistics button (`main.ts:1004`) all read or write
  it. Hide it only.
- `renderSettingsWidget()` in `main.ts` rebuilds the whole popup as HTML, and
  many things call it. Put text from outside through `escapeHtml()`, or set it
  with `textContent`. The Git version and the engine's error text come from
  outside.
- The section must also show while the settings list is still loading
  (`extensionSettings === null`).
- Give the section no hover, focus or right-click behavior.
- Give new elements their own ids. `#statusText` and `#componentStatusPopup`
  exist already.
- The strip sits in `#topBar`, whose height is published. The `ResizeObserver`
  there picks up the change. Don't add a second path.
- A change made in VS Code's own Settings editor takes effect the next time the
  graph opens, as for `showPullButton`. Don't extend
  `onDidChangeConfiguration`.
- No new telemetry. Changed settings are counted already.
- Colors: editor theme tokens first, then the repository's OKLCH tokens. Reuse
  the `componentStatus…` classes, as the startup screen does.

## Acceptance

- With the default, nothing looks or behaves differently.
- Turning the setting off in the Settings popup hides the strip at once, and the
  status section appears at the top of the same tab without reopening it.
  Turning it on again reverses both.
- With the strip off from the start, it never shows, not even for one frame.
- With the strip off, a refresh shows "Refreshing graph" and then "Ready" in an
  open Settings popup, and the engine row says when the engine is off or not
  available.
- With the strip off, the Components popup and the hidden menu cannot be opened.
- The statistics button works the same with the strip on and off.
- The section is hidden while the search has text and comes back when it is
  cleared.
- `check-l10n.js` reports everything complete.
- Tests cover each of these, including the escaping of the version and the
  status text.

## Checks

The commands are in the register, under Checks. Run Biome on the touched `.ts`
and `.json` files, all three typechecks, the two backend tests, every webview
test you touched, `check-l10n.js`, and `housekeeping.mjs --check`.

## Report

- **Agent / date:** Gemini 4 Neon (agy), 2026-12-22 22:44
- **Branch and commits:** `feat/issue-82-status-strip-setting` (base `e90967ca`, plus this report commit):
  - `97036c61 G docs(kb): claim UI3 status strip setting slice (UI3)`
  - `d1090efe G feat(config): add showStatusStrip setting and hide-strip wiring (UI3)`
  - `d68bbb29 G feat(settings): show live status and component details in Settings when strip is hidden (UI3)`
  - `f3606787 G test(settings): cover showStatusStrip toggle, inline status, search hiding and escaping (UI3)`
  - `8b29c492 G docs: document showStatusStrip setting and hidden-strip rules (UI3)`
- **Pull request:** #104, ready for review
- **Files changed:** 34 files (+878 / −39 before this report commit):
  - `package.json` (+5/−0), `package.nls.json` (+2/−0), `package.nls.nl.json` (+2/−0), `package.nls.pl.json` (+2/−0), `package.nls.zh-cn.json` (+2/−0), `package.nls.zh-tw.json` (+2/−0)
  - `src/config.ts` (+1/−0), `src/types.ts` (+3/−12; includes strict Biome union formatting cleanup on touched file), `src/extension/webviewHtml.ts` (+2/−1), `src/extension/webviewStatusStrip.ts` (+6/−2), `src/webview/global.d.ts` (+1/−0)
  - `src/webview/settingsGroups.ts` (+1/−0), `src/webview/settingsWidget.ts` (+36/−1), `src/webview/componentStatus.ts` (+28/−2), `src/webview/statusStrip.ts` (+46/−1), `src/webview/main.ts` (+45/−3)
  - `media/toolbar.css` (+3/−0), `media/settings.css` (+73/−0)
  - `README.md` (+4/−1), `docs/kb/040-reference/030-webview-ui-styling-guide.md` (+11/−0), `docs/kb/040-reference/050-temporary-language-switcher.md` (+4/−2), `docs/kb/050-ongoing-work/150-ui-slices-from-issues-82-and-97/130-ui3-status-strip-setting.md` (status + report)
  - `tests/backend/config.test.ts` (+9/−0), `tests/backend/manifest.test.ts` (+1/−0), `tests/webview/graph.test.ts` (+1/−0), `tests/webview/telemetryConsentScreen.test.ts` (+1/−0), `tests/webview/webviewHtml.test.ts` (+27/−0), `tests/webview/webviewStatusStrip.test.ts` (+55/−3), `tests/webview/componentStatus.test.ts` (+55/−0), `tests/webview/settingsWidget.test.ts` (+82/−2), `tests/webview/settingsWidgetActions.test.ts` (+241/−2), `tests/webview/settingsSearch.test.ts` (+61/−0), `tests/webview/hiddenMenu.test.ts` (+62/−5), `tests/webview/setup.ts` (+3/−1)
- **Tests added or changed:**
  - Backend (`tests/backend/config.test.ts`, `tests/backend/manifest.test.ts`): 127 → 130 (+3 tests: default + opt-out accessor test, default-table row, manifest boolean-default row).
  - Webview (`tests/webview/graph.test.ts`, `telemetryConsentScreen.test.ts`, `webviewHtml.test.ts`, `webviewStatusStrip.test.ts`, `componentStatus.test.ts`, `settingsWidget.test.ts`, `settingsWidgetActions.test.ts`, `settingsSearch.test.ts`, `hiddenMenu.test.ts`, `setup.ts`): 134 → 148 (+14 tests covering first-paint hidden strip, `.statusStrip[hidden]` and `.settingsStatusSection[hidden]` CSS rules, live Settings mirroring, popup/hidden-menu refusal while hidden, live toggle on/off without reopening Settings, loading-state status section, single `componentStatus` request per appearance, last-status preservation across re-renders, refresh/engine live updates, statistics button parity, search hiding/restoration, and HTML escaping of version/status/external details).
- **Gates:**
  - `node node_modules/@biomejs/biome/bin/biome check --config-path biome.strict.jsonc --error-on-warnings <28 touched .ts and .json files>`: pass (28 files, 0 errors, 0 warnings)
  - `node node_modules/typescript/bin/tsc -p ./src --noEmit`: pass
  - `node node_modules/typescript/bin/tsc -p ./src/webview --noEmit`: pass
  - `node node_modules/typescript/bin/tsc -p ./tests --noEmit`: pass
  - `node node_modules/vitest/vitest.mjs run --maxWorkers=2 --project backend tests/backend/config.test.ts tests/backend/manifest.test.ts --testTimeout 60000`: pass (2 files, 130 passed)
  - `node node_modules/vitest/vitest.mjs run --maxWorkers=2 --project webview tests/webview/graph.test.ts tests/webview/telemetryConsentScreen.test.ts tests/webview/webviewHtml.test.ts tests/webview/webviewStatusStrip.test.ts tests/webview/componentStatus.test.ts tests/webview/settingsWidget.test.ts tests/webview/settingsWidgetActions.test.ts tests/webview/settingsSearch.test.ts tests/webview/hiddenMenu.test.ts --testTimeout 60000`: pass (9 files, 148 passed)
  - `node node_modules/vitest/vitest.mjs run --maxWorkers=2 --project webview tests/webview/dialogStyles.test.ts tests/webview/tableStyles.test.ts --testTimeout 60000`: pass (2 files, 63 passed)
  - `node scripts/check-l10n.js`: pass (100% across all 5 languages: 1175 `bundle.l10n.*` keys, 162 `package.nls.*` keys)
  - `node docs/kb/housekeeping.mjs --check`: pass
  - Sonar: integrator
- **Acceptance:**
  - Default unchanged: met (`config.test.ts`, `manifest.test.ts`, `webviewHtml.test.ts`, `webviewStatusStrip.test.ts`, `settingsWidget.test.ts`, `settingsWidgetActions.test.ts`).
  - Turning setting off/on live in Settings hides/shows strip and shows/removes status section at top of Extension tab without reopening: met (`settingsWidgetActions.test.ts`).
  - Strip off from the start never shows, not even for one frame: met (`webviewHtml.test.ts`, `webviewStatusStrip.test.ts`, `.statusStrip[hidden] { display: none; }` in `media/toolbar.css`).
  - With strip off, refresh shows "Refreshing graph" then "Ready" in open Settings, and engine row shows off/unavailable: met (`settingsWidgetActions.test.ts`, `webviewStatusStrip.test.ts`, `componentStatus.test.ts`).
  - With strip off, Components popup and hidden menu cannot be opened: met (`componentStatus.test.ts`, `hiddenMenu.test.ts`, `settingsWidgetActions.test.ts`).
  - Statistics button works the same with strip on and off: met (`settingsWidgetActions.test.ts`, `#statusStrip` stays in DOM with `data-engine`).
  - Section hidden while search has text and restored when cleared: met (`settingsWidget.test.ts`, `settingsSearch.test.ts`).
  - `check-l10n.js` reports everything complete: met (100% across en/nl/pl/zh-cn/zh-tw).
  - Tests cover all cases including escaping of version and status text: met (`settingsWidget.test.ts`, `webviewStatusStrip.test.ts`, `componentStatus.test.ts`).
- **Deviations from the slice:** None. No new `bundle.l10n.*` strings were needed because existing `ui.statusStrip`, `status.engineUnavailable`, `status.engineOff`, and `componentStatus.*` strings cover the inline Settings status section. Added `SPDX-License-Identifier` headers on touched source/test files that lacked one, and cleaned up two pre-existing Biome 2.6.11 union formatting issues in touched `src/types.ts`.
- **Open questions / follow-ups:** Manual visual verification in VS Code (turning the strip off/on in Settings with the Rust engine running and with `backend` set to `git-cli`, as listed under the register's Integration section) and full integration gate (`package`, full test suite, coverage, SonarQube) remain for the integrator/maintainer.
