---
summary: >-
  Slice OI6: the Push All Tags button in the graph toolbar becomes an opt-in
  Workflow Shortcut, hidden by default, like the Pull button. New setting
  `showPushAllTagsButton`. Asked for by the maintainer on `2026-12-26`.
---

# OI6: Push All Tags becomes an opt-in shortcut

Status: claimed by Muse Wonder Full 1.0 (muse) on 2026-12-26

## What and why

The graph toolbar shows **Push All Tags** to everybody whose repository has a
remote. Telemetry over its whole history (since `2026-09-03`) shows that fewer
than 1 in 200 installations ever used it. So the maintainer decided on
`2026-12-26`: treat it like the Pull button, as a Workflow Shortcut that is
hidden by default.

| Setting | Repository has a remote | Button |
| --- | --- | --- |
| off (default) | yes or no | hidden |
| on | no | hidden, as today |
| on | yes | shown, works as today |

## Chosen

- The setting is `git-graph-libre.showPushAllTagsButton`, a boolean, `false`
  by default, titled "Show Push All Tags Button". It is in **Settings →
  Extension → Workflow Shortcuts**.
- It changes the page at once, without a reload, as `showPullButton` does.
- Nothing else changes: the dialog, the action, its telemetry name
  `pushAllTags`, and **Push Tag** in a tag's menu stay as they are.
- No notice and no migration. The changelog tells how to get the button back.

## Where

`showPullButton` shows every place that a new setting needs. A second example
is commit `3954e7da` on the local branch `feat/oi2-sync-branch`, which added
`showSyncBranch` (`git show 3954e7da`).

- Manifest and texts: `package.json`, `package.nls.json` and the four
  translations.
- Reading it: `src/config.ts`, `src/types.ts` (optional in the view state),
  `src/extension/webviewHtml.ts`, `src/webview/global.d.ts`.
- `src/webview/settingsGroups.ts`: `WORKFLOW_SHORTCUT_CONFIG_KEYS`.
- `src/webview/main.ts`: the view state's default, the `case` that takes a
  changed setting, and the button. Today only the method that handles the
  remotes sets `pushTagsBtn.hidden` and `.disabled`. Move that into its own
  small method, and call it wherever `updatePullButtonState()` is called.

**Put each new line directly before the `showPullButton` or
`updatePullButtonState()` line, not after it.** OI2 (`#152`) adds its lines
after them, and so both merge without a conflict.

## Tests

- `config`, `manifest`, `webviewHtml`, `telemetryConsentScreen`,
  `settingsWidget`, `graph`: the new setting, as for `showSyncBranch`.
- A page test like `toolbarPullButton.test.ts`: hidden by default with a
  remote; shown with the setting on and a remote; hidden without a remote;
  appears and disappears when the setting changes live; a click on it still
  opens the dialog.
- Existing tests that expect the button by default need the setting on. Don't
  weaken what they check.

## Documents

- `README.md`: the settings table, and each place that names the button.
- `CHANGELOG.md`, under **Changed**: the button is hidden by default now, and
  which setting brings it back.
- `docs/kb/020-rules/050-product-design-and-workflow-shortcuts.md`: add it to
  the examples of bucket 2.
- Search the knowledge base for other pages that say the button is always
  shown, and correct them.

## Traps

- About 40 tests list the whole configuration; see "A new setting, for PF9 and
  PF10" in `160-parent-fork-slices.md`.
- `tests/webview/settingsWidget.test.ts` checks the exact order of the
  shortcuts.
- Exact telemetry numbers never go into this public repository. The sentence
  above is all that may be said, also in the pull request.

## Report

Branch:
Checks (what ran, how, and what came out — facts only):

Changed files:

Where the code did not match this page:

Open questions for the maintainer:

Not done (and why):

Commits:
