---
summary: >-
  Slice OI6: the Push All Tags button in the graph toolbar becomes an opt-in
  Workflow Shortcut, hidden by default, like the Pull button. New setting
  `showPushAllTagsButton`. Asked for by the maintainer on `2026-12-26`.
---

# OI6: Push All Tags becomes an opt-in shortcut

Status: integrated `ec443144` (`2026-12-26`, pull request #155)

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

- **Agent / date:** Muse Wonder Full 1.0 (muse), 2026-12-26 04:26
- **Branch and commits:** `feat/oi6-push-all-tags-shortcut` —
  `f8550e6d G docs(kb): claim OI6 for Muse Wonder Full 1.0 (muse)` (the
  manager's claim commit), then this slice's commits
  `f32410ef G feat(toolbar): add the showPushAllTagsButton setting (OI6)`,
  `d509425a G feat(toolbar): hide Push All Tags behind its opt-in setting (OI6)`,
  `cf438e5b G docs(toolbar): document the opt-in Push All Tags button (OI6)`,
  plus the commit that carries this report.
- **Pull request:** [#155](https://github.com/PlohnenSoftware/git-graph-libre/pull/155). After it
  opened, the branch was rebased onto the current `main` by the
  integration side, so the commit hashes above are the ones this report
  was written against; the rebased branch also carries its follow-up fix
  naming the new setting in `graphOrder.test.ts`.
- **Changelog and docs:** `CHANGELOG.md` under **[Unreleased] → Changed**
  (the button is hidden by default, and `showPushAllTagsButton` in
  Settings → Extension → Workflow Shortcuts brings it back); `README.md`
  settings table row for `showPushAllTagsButton` (that table is the only
  place the README names this button);
  `docs/kb/020-rules/050-product-design-and-workflow-shortcuts.md` lists
  `showPushAllTagsButton` among the bucket 2 examples. A search of the
  knowledge base found no other current page saying the button is always
  shown; the remaining mentions are history records and this slice.
- **Files changed:** 24 files, +300/−4 against the claim commit
  (`git diff --stat f8550e6d..HEAD`, before this report): `package.json`
  +5, the five `package.nls*.json` +2 each, `src/config.ts` +1,
  `src/types.ts` +1, `src/extension/webviewHtml.ts` +1,
  `src/webview/global.d.ts` +1, `src/webview/settingsGroups.ts` +1,
  `src/webview/main.ts` +14/−2, `README.md` +1, `CHANGELOG.md` +5, the
  Workflow Shortcuts page +3/−2, tests (`config` +9, `manifest` +1,
  `graph` +1, `settingsWidget` +1, `telemetryConsentScreen` +1,
  `webviewHtml` +2, `rendering` +4, `fetchDialogDefaults` +3, new
  `toolbarPushAllTagsButton` +235). Every new line sits directly before
  its `showPullButton` or `updatePullButtonState()` line, as this page
  asks. The nl, pl, zh-cn and zh-tw setting texts are this agent's
  translations, following the Pull button's wording and each language's
  existing "Push All Tags" string.
- **Tests added or changed:** new `tests/webview/toolbarPushAllTagsButton.test.ts`
  (5 tests: hidden by default with a remote, also with the setting absent
  from the view state; shown when on with a remote; hidden without a
  remote; shows and hides live from the settings hub; a click opens the
  dialog and submits `pushAllTags`). With the gating line removed for one
  run, 2 of those 5 failed; the line was put back and they pass. Setting
  coverage added as for `showSyncBranch` in `config` (a dedicated test and
  a defaults entry), `manifest`, `webviewHtml`, `telemetryConsentScreen`,
  `settingsWidget` (the exact Workflow Shortcuts order) and `graph`. The
  `rendering` and `fetchDialogDefaults` fixtures now opt in, so their
  existing shown-button assertions are unchanged in what they check.
- **Gates:** all through `slice-check`. Vitest backend `config` and
  `manifest`: 152 passed. Vitest webview `webviewHtml`,
  `telemetryConsentScreen`, `settingsWidget`, `graph`: 62 passed. New
  file with `toolbarPullButton` and `webviewToolbar`: 20 passed;
  `toolbarPushAllTagsButton` with `fetchDialogDefaults`: 10 passed;
  `rendering`: 115 passed. Full webview project: 1846 passed, 2 skipped,
  25 failed — exactly the known Windows set (6 in `worktreeHandlers`, 1 in
  `repoFileWatcher`, 9 in `commandManager`, 3 each in `blameTabPanel`,
  `diffTabPanel` and `statsTabPanel`), no failure outside it. Backend
  files importing `@/config`, with `config` and `manifest`: 193 passed in
  7 files. `tsc` for `src`, `src/webview` and `tests`: passed. Strict
  Biome (`biome.strict.jsonc --error-on-warnings`) on every touched
  `.ts`/`.json` file: passed, 21 files. `scripts/check-l10n.js`: complete
  in all five languages (169 `package.nls` keys). Knowledge base
  housekeeping rebuilt the index (already current) and `--check` passed.
  Sonar: integrator. Coverage: not run (integrator).
- **Acceptance:** setting `git-graph-libre.showPushAllTagsButton`,
  boolean, `false` by default, titled "Show Push All Tags Button", in
  Settings → Extension → Workflow Shortcuts — met (`manifest`, `config`
  and `settingsWidget` tests). Off hides the button with or without a
  remote, on without a remote stays hidden, on with a remote shows it as
  before — met (the 5 new page tests). Changes at once without a reload —
  met (the live-toggle test, through `updateExtensionSetting`). The
  dialog, the `pushAllTags` action, its telemetry name and **Push Tag**
  in a tag's menu unchanged — met (no diff there; the click test and the
  existing `rendering` push-all-tags test still submit the same message).
  The button's state in its own `updatePushAllTagsButtonState()`, called
  wherever `updatePullButtonState()` is — met (all three call sites, each
  new call directly before the Pull one). Tests and documents named on
  this page — met, as listed above.
- **Deviations from the slice:** none. Where the code did not match this
  page: nothing material; the places were found by function name
  (`updateRemoteActionsVisibility` was the one method setting
  `pushTagsBtn.hidden` and `.disabled`, as the page says).
- **Open questions / follow-ups:** none for a decision. To be tried by hand
  in VS Code (nobody could during this run): with a remote, the button is
  gone by default; turning on **Show Push All Tags Button** under
  Settings → Extension → Workflow Shortcuts shows it without reloading
  the graph, turning it off hides it again; in a repository without a
  remote it stays hidden either way; a click opens the Push All Tags
  dialog and a push still works; the setting's translated title and
  description read well in each language.
