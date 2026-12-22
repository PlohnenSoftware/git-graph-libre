---
summary: >-
  UI3, completes #82: the setting `git-graph-libre.showStatusStrip`, on by
  default. Off hides the status strip and shows status, version and component
  details at the top of the Settings popup's Extension tab, as part of the
  popup. With the strip off there is no Components popup and no hidden menu.
  Holds the wiring, the texts, the traps and the tests.
---

# UI3 — A setting that hides the status strip

Status: claimed by Gemini 4 Neon (agy) on 2026-12-22 22:31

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

Not started.
