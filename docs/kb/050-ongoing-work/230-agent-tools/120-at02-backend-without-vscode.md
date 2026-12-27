---
summary: >-
  AT02, tiny and mechanical: move `buildExtensionUri()` out of
  `backend/utils/path.ts`, the backend's one direct import of `vscode`, so the
  agent bundle can reuse queries and the engine reader.
---

# AT02 — Backend without `vscode`

Status: claimed by Claude Sonnet 5.6 on 2026-12-28 00:02

Needs: —

Branch: `agent/AT02`

Pull request title: `refactor: keep VS Code out of the backend path helpers`

## Touch

- `src/backend/utils/path.ts` (`vscode` becomes `import type`)
- new: `src/extension/utils/extensionUri.ts` with `buildExtensionUri()`
- its importers: `src/extension.ts`, `src/extension/{tabIcon,webviewHtml}.ts`,
  and the `*Html.ts` and `*Panel.ts` files under
  `src/extension/{blameTab,diffTab,reflogTab,statsTab}/` that import it
- new: `tests/backend/agent/noVscode.test.ts`; tests that mock the old path

## Acceptance

A test bundles `queries/index.ts` and `engine/index.ts` with `vscode` external
and finds no `require("vscode")` outside the lazy `l10n` imports. No change in
behavior, so no changelog entry.

## Report

Not started.
