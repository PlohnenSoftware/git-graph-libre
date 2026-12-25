---
summary: >-
  FG2, medium: show files and folders in commit details with the icons of the
  user's VS Code icon theme, instead of one icon for every file. Pictures and
  fonts go to the page as data, so it needs no new folder access and never
  reloads. Holds the lookup order, the traps found in F-GitGraph, and the tests.
---

# FG2 — File icons from the user's icon theme

Status: done — awaiting integration

Needs: —

Branch: `feat/file-icons-from-theme`

Pull request title: `feat(details): show files with the icons of the user's icon theme`

Read first: "Ideas from F-GitGraph", one level up; VS Code's guide "File Icon
Theme"; "Webview UI styling guide" (Reference).

## Touch

- a new `src/extension/fileIcons.ts`: finds the theme, looks up the icons
- `src/extension/messageHandler.ts`, `src/types.ts`: one request and its answer,
  built like `commitSignatures`
- `src/extension/webviewHtml.ts:167`: add `font-src data:`
- `src/webview/commitDetailsView.ts`: `renderGitFileListItem()` (`:441`) and
  `renderGitFolderHeader()`
- `src/webview/main.ts`: ask for the icons after drawing, for a commit and for a
  comparison of two
- `media/commit-details.css`, tests, `CHANGELOG.md`; `NOTICE.md` if their code is
  used

## Why

Every file has the same icon today. People find a file faster by the icon they
know from the Explorer.

## Decisions

- **No setting.** The user's own choice, `workbench.iconTheme`, decides. With no
  icon theme, everything looks as today.
- **Send pictures and fonts as `data:` URIs**, not as links to the theme's folder.
  Links need that folder in `localResourceRoots`. Changing `webview.options` makes
  VS Code send the page its content again (`webviewElement.ts`, `contentOptions`),
  so the graph would reload whenever the user changes the theme.

## Steps

1. **Find the theme.** Read `workbench.iconTheme`. Find it in
   `contributes.iconThemes` of `vscode.extensions.all`. Read its JSON file, which
   may hold comments. We have no parser for that; theirs has 94 lines
   (`src/extension/icons/jsonc.ts`).
2. **Look up each file** in VS Code's order: file name with its parent folder, file
   name, extension with its parent folder, extension, language, `file`. A longer
   extension wins (`d.ts` before `ts`). Letter case doesn't matter. The language
   comes from `contributes.languages` of all extensions; the default theme, Seti,
   relies on it.
3. **Look up folders:** `folderNamesExpanded` or `folderNames`, then
   `folderExpanded` or `folder`. A theme without folder icons, such as Seti, keeps
   our folder icon.
4. **Apply `light` and `highContrast`** on top, by the active color theme.
5. **Draw first, then fill in.** Show the details with today's icon, ask for the
   names in view, and swap the icons when the answer comes. Send each picture once
   and let the files refer to it.
6. **Keep the parsed theme** until the icon theme, the color theme or the installed
   extensions change. Then tell the page, and it asks again.
7. **Fall back** to today's icon when anything is missing or can't be read. Write
   one line to the log and show nothing to the user.

## Traps

- A theme uses pictures (Material Icon Theme) or a font (Seti). Both must work. A
  font icon has its own color and a size in percent.
- Only accept files inside the theme's own extension folder. Paths in the JSON file
  can contain `..`.
- Show an SVG with `<img>`, never by putting its text into the page.
- The status color belongs to the file name. Don't tint the icon.
- Keep the row height, 22 px. FG3 shows how much a new layout costs.
- An icon says nothing to a screen reader: `alt=""` or `aria-hidden`.
- In a remote window, `vscode.extensions.all` doesn't hold extensions that run only
  on the user's own computer. Then the plain icon stays.

## Not in this slice

- The staging panel of uncommitted changes. It shows the status letter in that
  place.
- Icons that a language brings along (`contributes.languages[].icon`).

## Acceptance

- Tests with a small picture theme and a small font theme cover every step of the
  lookup order, the light and high contrast variants, a missing theme, a broken
  JSON file and a path that leaves the folder.
- With no icon theme, the page is the same as before.
- Changing the icon theme changes the icons without reloading the page. Checked in
  a real VS Code, with Seti and with Material Icon Theme.
- Opening a commit with 1,000 files isn't slower to appear than today.

## Report

- **Agent / date:** Gemini 4 Neon (agy), 2026-12-25 12:56
- **Branch and commits:** `feat/fg2-file-icons-from-theme`
  - `1eea2fc2 G docs(kb): claim FG2 for Claude Sonnet 5.5 (agy)` (takeover: Claude Sonnet 5.5 never started due to quota; implemented by Gemini 4 Neon)
  - `09e9a6e7 G feat(details): add file icon message types and CSP font-src (FG2)`
  - `ac5f0917 G feat(details): add VS Code icon theme loader and resolver (FG2)`
  - `700eed9f G feat(details): handle fileIcons messages and theme-change invalidation (FG2)`
  - `c3df7721 G feat(details): render active theme file and folder icons in commit details (FG2)`
  - `e04c1582 G docs(changelog): note commit details file icons from icon theme (FG2)`
  - (plus this final slice-report and KB housekeeping commit)
- **Pull request:** none yet (manager pushes and opens the pull request)
- **Changelog and docs:** Added user-facing `[Unreleased]` → `### Added` entry in `CHANGELOG.md`; updated this slice's `Status:` and `## Report` and refreshed `docs/kb/README.md` if needed via `docs/kb/housekeeping.mjs`. No F-GitGraph code was reused (clean-room implementation), so `NOTICE.md` is unchanged. No new setting or user-visible localized string was added, so `README.md` and `l10n/` are unchanged.
- **Files changed:**
  - `CHANGELOG.md` (+12 / −0)
  - `docs/kb/050-ongoing-work/170-ideas-from-f-gitgraph/120-fg2-icons-from-the-icon-theme.md` (status and report)
  - `media/commit-details.css` (+41 / −0)
  - `src/extension/fileIcons.ts` (+1303 / −0, new clean-room module)
  - `src/extension/messageHandler.ts` (+34 / −2)
  - `src/extension/webviewHtml.ts` (+1 / −1)
  - `src/types.ts` (+75 / −2)
  - `src/webview/commitDetailsView.ts` (+239 / −15)
  - `src/webview/main.ts` (+120 / −5)
  - `tests/backend/extension/fileIcons.test.ts` (+716 / −0, new)
  - `tests/webview/__mocks__/vscode.ts` (+88 / −0)
  - `tests/webview/commitDetailsFileIcons.test.ts` (+589 / −0, new)
  - `tests/webview/fileIconsHandler.test.ts` (+207 / −0, new)
  - `tests/webview/tableStyles.test.ts` (+15 / −0)
  - `tests/webview/webviewHtml.test.ts` (+25 / −0)
- **Tests added or changed:**
  - `tests/backend/extension/fileIcons.test.ts`: 0 → 13 (JSONC parsing, extension extraction, picture theme lookup precedence + folder states, light/highContrast/highContrastLight overlays, font theme data URIs/escapes/color/size/no-folder fallback, missing theme, broken JSON, manifest/icon/font path-escape rejection, extension-change reload)
  - `tests/webview/fileIconsHandler.test.ts`: 0 → 1 (host handler round-trip, `fileIconThemeChanged` push on icon theme / color theme / extensions change, unrelated config ignored, disposal cleanup)
  - `tests/webview/commitDetailsFileIcons.test.ts`: 0 → 6 (`buildFileIconFontCss`, `renderCommitDetailsRowHtml` parity and icon HTML, draw-first + picture swap + folder toggle, font `@font-face` + live theme switch without reload + revert to default on inactive theme, commit comparison + list mode + stale reply ignored, 1,000-file commit immediate draw + deduplicated fill-in)
  - `tests/webview/webviewHtml.test.ts`: 5 → 6 (CSP `img-src data:` and `font-src data:`)
  - `tests/webview/tableStyles.test.ts`: 32 → 33 (16 px icon sizing, no status-color tinting, 22 px row height)
  - `tests/webview/__mocks__/vscode.ts`: added `ColorThemeKind`, `extensions`, `window.activeColorTheme`, and change event emitters
- **Gates:**
  - `biome check --config-path biome.strict.jsonc --error-on-warnings` on all 12 touched `.ts` files: pass (0 errors, 0 warnings)
  - `tsc -p ./src --noEmit`, `tsc -p ./src/webview --noEmit`, `tsc -p ./tests --noEmit`: pass (0 errors)
  - `vitest --project backend` (`fileIcons.test.ts`, `rebaseEditorHandler.test.ts`): 2 files, 16 passed, 0 failed
  - `vitest --project webview` (`webviewHtml`, `fileIconsHandler`, `commitDetailsFileIcons`, `commitDetailsView`, `commitDetailsListMode`, `tableStyles`, `dialogStyles`, `messageHandler`): 8 files, 188 passed, 2 skipped, 0 failed
  - `vitest --project webview` regression sweep: `compareSelection`, `compareWith`, `inPlaceRefresh`, `contextMenuVisibilityRendering`, `hiddenColumnSpan`, `rendering` (6 files, 181 passed, 0 failed) and `dialogStyles`, `commitSelectionCheckout`, `keyboardNavigation` (3 files, 49 passed, 0 failed)
  - `node docs/kb/housekeeping.mjs --check`: pass
  - Sonar: integrator
- **Acceptance:**
  - Picture & font theme tests covering lookup order, light/highContrast variants, missing theme, broken JSON, and path escaping extension folder: **met** (`tests/backend/extension/fileIcons.test.ts`, 13/13 passed; `tests/webview/commitDetailsFileIcons.test.ts`, 6/6 passed).
  - With no icon theme, the page is the same as before: **met** (`fileIcons.test.ts` stays inactive with zero log lines; `commitDetailsFileIcons.test.ts` verifies identical rendered HTML and default-icon restoration on switch to inactive).
  - Changing the icon theme changes the icons without reloading the page (Seti and Material Icon Theme): **partially met (automated only)** — `fileIconsHandler.test.ts` and `commitDetailsFileIcons.test.ts` verify live font ↔ picture ↔ none theme switches keep the same `#commitDetails` DOM node and update icons in place without reloading; manual verification in a real VS Code window with Seti and Material Icon Theme was not run because starting VS Code is prohibited during this slice run.
  - Opening a commit with 1,000 files isn't slower to appear than today: **met** — commit details draw synchronously with default octicons before `fileIcons` is requested (`commitDetailsFileIcons.test.ts` verifies all 1,000 rows are rendered before the reply arrives, and deduplicated icon definitions fill them in asynchronously).
- **Deviations from the slice:**
  - Wrote clean-room JSONC parser and icon-theme resolver in `src/extension/fileIcons.ts` instead of reusing F-GitGraph's `src/extension/icons/jsonc.ts` (MIT), so `NOTICE.md` did not need a new notice.
  - Added `fileIconThemeChanged` response message alongside `fileIcons` request/response in `src/types.ts` to implement Step 6's invalidation push cleanly.
  - Slice line hint noted `renderGitFileListItem()` at `:441` in `src/webview/commitDetailsView.ts`; on base `4973d353` it started at `:425`.
  - Checked-out branch in this worktree is `feat/fg2-file-icons-from-theme` rather than `feat/file-icons-from-theme`.
- **Open questions / follow-ups:**
  - Manual visual check in a real VS Code window with Seti and Material Icon Theme (live switching and visual alignment at 22 px row height) remains for the maintainer/integrator.
  - `ColorThemeKind.HighContrastLight` currently overlays the icon theme's `light` section rather than `highContrast` (matching VS Code's `.hc-light` contrast behavior); confirm if a different precedence is preferred.
