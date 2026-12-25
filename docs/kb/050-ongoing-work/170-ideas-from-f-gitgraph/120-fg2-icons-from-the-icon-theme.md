---
summary: >-
  FG2, medium: show files and folders in commit details with the icons of the
  user's VS Code icon theme, instead of one icon for every file. Pictures and
  fonts go to the page as data, so it needs no new folder access and never
  reloads. Holds the lookup order, the traps found in F-GitGraph, and the tests.
---

# FG2 — File icons from the user's icon theme

Status: claimed by Claude Sonnet 5.5 (agy) on 2026-12-25 01:57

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

Not started.
