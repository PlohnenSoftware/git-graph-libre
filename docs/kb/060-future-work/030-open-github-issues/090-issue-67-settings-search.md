---
summary: >-
  Untriaged (audited `2026-12-13`); `rbalet`, `2026-12-07`, label `enhancement`:
  add search/filtering to the Settings modal. Verified: `package.json` defines
  48 `git-graph-libre.*` settings and `renderExtensionTab()` in
  `src/webview/settingsWidget.ts` renders all 48 in one flat, ungrouped list
  with no filter while `Ctrl+F` targets the commit find bar. Assessment: good
  practical point; low-risk webview-only filter inside the Extension tab over
  title, description, `configKey`, and `key`.
---

# Issue #67: settings search

**Open.** [Issue #67](https://github.com/PlohnenSoftware/git-graph-libre/issues/67),
"feat(settings): search", opened `2026-12-07` by `rbalet`, label `enhancement`.
Phase 13 follow-up (Settings Hub). **Decision: untriaged (audited
`2026-12-13`).**

## The request

"Implement search in the settings. As settings is pretty verbose, would make
finding them easier."

The attached screenshot (`1284x774`) shows the Settings modal open to the
**Extension** tab with 9 settings visible and a scrollbar thumb occupying ~20–25%
of the track (roughly 4–5 screens of scrolling). A hand-drawn red oval marks the
empty space on the right side of the `Repository | Extension | Contributors` tab
bar as the suggested placement for a search input.

## The thread

- `rbalet` (`2026-12-07`, two minutes after opening): "As even when I've known
  his named, it toked me some time '^^", linking to
  [#40#issuecomment-7446304442](https://github.com/PlohnenSoftware/git-graph-libre/issues/40#issuecomment-7446304442)
  (where `git-graph-libre.showPullButton` was announced).

No maintainer reply yet.

## Checked facts (`aac50e76`, `2026-12-13`)

- `package.json` contributes **48** `git-graph-libre.*` settings under
  `contributes.configuration.properties`.
- `loadExtensionSettings()` (`src/extension/extensionSettings.ts:54`–`:92`)
  passes every contributed setting to the webview as an `ExtensionSetting`
  (`src/types.ts:229`–`:242`) containing `key`, `configKey`, `title`,
  `description`, `enum`, and `enumDescriptions`.
- `renderExtensionTab()` (`src/webview/settingsWidget.ts:396`–`:416`) renders
  an Export/Import action block followed by all 48 settings in one flat,
  ungrouped `.settingsExtensionList` section with no filter or category
  headings.
- `renderSettingsWidget()` (`src/webview/settingsWidget.ts:621`–`:643`) puts
  the three tabs (`Repository`, `Extension`, `Contributors`) in `.settingsTabs`
  inside `.settingsWidgetHead`, above the three independent tab panels.
- Pressing `Ctrl+F` in the webview triggers the graph's commit find widget, not
  Settings search; users who know a setting key (such as `showPullButton`) have
  no in-modal way to locate it without manually scrolling or leaving for VS
  Code's own Settings UI.

## Proposals and assessment

| Proposal | By | Assessment |
| --- | --- | --- |
| Add a search input in the Settings modal, placed on the right side of the tab bar | `rbalet` | **Good practical point.** Forty-eight flat settings are genuinely tedious to scan, even when the user knows the setting name (as the `#40` comment illustrates). However, placing the input permanently on the shared tab bar would leave it visually attached to the Repository and Contributors tabs, where it has little or nothing to filter. |
| Place a filter input at the top of the **Extension** tab (or show it in the header only while the Extension tab is active) | agent | **Recommended.** Filter case-insensitively across `title`, `description`, `configKey`, and `key` (and optionally `enum` values), with a clear button, match count / empty-state message, and live DOM filtering (or preserving input focus on updates) so typing never drops focus. Pure webview change (~80–120 lines plus l10n and unit tests), reusing existing filter-input styling patterns. |
| Rely on VS Code's built-in Settings search | agent | Valid alternative if the Extension tab stays minimal, though it undercuts the point of Phase 13's in-graph Settings Hub. |

## Open questions for the maintainer

- Worth implementing now, or park as a small Phase 13 follow-up?
- Scope the filter to the Extension tab only (recommended), or filter rows
  across the Repository tab too?
- Should `Ctrl+F` while the Settings modal is open focus the settings search
  input instead of the underlying commit find widget?
