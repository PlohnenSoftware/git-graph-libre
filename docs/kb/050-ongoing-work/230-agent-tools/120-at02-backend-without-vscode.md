---
summary: >-
  AT02, tiny and mechanical: move `buildExtensionUri()` out of
  `backend/utils/path.ts`, the backend's one direct import of `vscode`, so the
  agent bundle can reuse queries and the engine reader.
---

# AT02 — Backend without `vscode`

Status: done — awaiting integration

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

- **Agent / date:** Claude Sonnet 5.6, 2026-12-28
- **Branch and commits:** `feat/at02-path-helpers` (named by the maintainer's
  dispatch instead of `agent/AT02`), from `5d89c8fe` on `agents`
  - `bae245bc G` docs(kb): claim the backend without vscode slice
  - `82833525 G` refactor: keep VS Code out of the backend path helpers
  - `49112730 G` style: keep the blank line after the vscode import
  - `e28bbedb G` docs(kb): note where the backend still reaches vscode, and the commit of
    this report
- **Pull request:** none. The target is `agents`, so the branch is rebased onto
  it and handed off without the `main` pull request procedure
- **Changelog and docs:** no changelog entry (no change in behavior); Current
  Architecture layer map
- **Files changed:** new `src/extension/utils/extensionUri.ts` and
  `tests/backend/agent/noVscode.test.ts`; `src/backend/utils/path.ts`;
  `src/extension.ts`, `src/extension/{tabIcon,webviewHtml}.ts` and the eight
  `*Html.ts` and `*Panel.ts` tab files (import path, and an SPDX line where one
  was missing)
- **Tests added or changed:** `noVscode.test.ts`, 2 cases, new. No test mocked
  the old path
- **Gates:** strict Biome on the 14 touched `.ts` files, clean;
  `pnpm run typecheck`, passes; `pnpm run lint`, clean; `node esbuild.js`,
  builds all bundles; `vitest run --project backend` on
  `tests/backend/{agent,extension,utils}`, 46 files, 491 passed, 7 skipped;
  `pnpm run kb:check`, passes. Not run: the full `pnpm run test`, the webview
  project, coverage, `l10n:check` (no string changed), `kb:graph`.
  Sonar: integrator
- **Acceptance:**
  - A test bundles `queries/index.ts` and `engine/index.ts` with `vscode`
    external and finds no `require("vscode")` outside the lazy `l10n` imports:
    met. It reads esbuild's import list instead of the output text
  - No change in behavior: met by typecheck, build and the tests above. The
    extension was not run in VS Code
- **Deviations from the slice:** the test also bundles every module under
  `src/backend`. The two barrels never reached `path.ts`
  (`queries/index.ts` re-exports only `blame`), so they alone passed before the
  change. With the old `path.ts`, the added case fails and names it
- **Open questions / follow-ups:** `pnpm run` in this worktree re-linked the
  shared `.ggl-wt/deps/node_modules` before running (lockfile unchanged)
