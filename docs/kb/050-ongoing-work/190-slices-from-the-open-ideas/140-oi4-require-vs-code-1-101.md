---
summary: >-
  OI4, medium, TypeScript only: raise the minimum VS Code from 1.98 to 1.101, which
  registering our own MCP server will need (part 1, done `2026-12-26`), and use
  `workspace.decode()` in the GGL Diff and Blame tabs, so that Shift-JIS or Latin-1
  files show their text (parts 2 and 3, done `2026-12-26`). Holds how few people the new
  minimum cuts off, each place that reads text, the traps, and a Blame bug with
  unsaved changes.
---

# OI4 — Require VS Code 1.101, and read other encodings in our tabs

Status: integrated `7493ce40` (`2026-12-26`, pull request #154)

Needs: —

Branches: `feat/oi4-vscode-1-101` for part 1, `feat/oi4-tab-encodings` for parts 2
and 3

Pull request titles: `build: require VS Code 1.101 or newer`, and `feat(diff): read
other file encodings in the GGL Diff and Blame tabs`

Read first: PF3 (Slices from the parent fork's issues); "Tools for AI coding agents"
(Future work), idea 1

## Decision (maintainer, `2026-12-26`)

The minimum becomes **1.101**, because our MCP server for coding agents needs it to
register itself with VS Code's own agent. The MCP server is **not** part of this
slice.

| VS Code | Node for extensions | `workspace.decode()` | `lm.registerMcpServerDefinitionProvider()` |
| --- | --- | --- | --- |
| 1.98 (before) | 20.18 | – | – |
| 1.100 | 20.19 | ✅ | – |
| **1.101** | **22.15** | ✅ | ✅ |

Read in the published type definitions and in VS Code's own build files for these
versions.

**Who is cut off:** fewer than 1 in 200 of the installs that sent telemetry in the 30
days before the decision. They keep the last version that supports their VS Code.
People without telemetry aren't counted, and neither is anyone below 1.98, who can't
install the extension today either.

**The new minimum comes first, on its own** (maintainer, the same day). The encodings
follow in a second pull request.

## Touch

- Part 1: `package.json` (`engines.vscode` and `@types/vscode`), `pnpm-lock.yaml`,
  `CHANGELOG.md`, and the version that the tests pretend to run in
- `src/extension/diffTab/engineSource.ts`: `decodeBytes()` and its callers
- `src/backend/engine/stagedFile.ts`: `readFromEngine()`, `readFromCli()`
- `src/backend/queries/blame.ts`, `src/backend/utils/gitRunner.ts`,
  `src/extension/blameTab/blameData.ts`, `src/extension/blameTab/blameTabPanel.ts`
- The tests next to them, and `tests/webview/__mocks__/vscode.ts`
- Phase 10's encoding item, `CHANGELOG.md`

The Rust engine stays as it is.

## Part 1: the new minimum

1. Set `engines.vscode` to `^1.101.0` and `@types/vscode` to `~1.101.0` **in one
   commit**. `vsce` refuses to package if the types are newer than the engine.
2. Leave esbuild's `es6` target alone. It has nothing to do with the minimum.
3. Test in a real VS Code 1.101, not only in the newest one.

## Part 2: the GGL Diff tab

Today, text that isn't valid UTF-8 counts as binary, in three places: the engine,
`readFromCli()` and `decodeBytes()`.

1. **Write one function that turns bytes into text**, in this order:
   1. A NUL byte in the first 8,000 bytes: binary, as today.
   2. Valid UTF-8: that text, as today.
   3. Otherwise `workspace.decode(bytes, { uri })`, with the address of the file on
      disk. VS Code then also uses a setting made for one folder or one language.
   4. If it throws, or if its answer contains "�" (U+FFFD): binary, as today. So a
      Latin-1 file with the default setting doesn't change.
2. **Files under `src/backend` don't import `vscode`**, `utils/path.ts` aside. Hand the function to
   `readStagedFile()` through its `deps`.
3. **The engine says "binary" for both cases**, a real binary file and text in another
   encoding. On that answer, read the bytes with `showGitObject()` and ask the new
   function. That costs one Git call for each real binary file. Skip it when the engine
   says the file is too large.

## Part 3: the Blame tab

The engine already declines text that isn't UTF-8, so Git answers. The damage happens
later, when Git's output becomes a string.

1. **Read the output of `git blame --porcelain` as bytes.** Headers are UTF-8. Lines
   that start with a tab hold the file's text.
2. **Decode all text lines together, not one by one.** VS Code picks the encoding from
   the whole content. Join them with a line feed, decode once, and split again. The
   number of lines must stay the same; if not, keep today's result.
3. **Unsaved changes.** The tab hands Git the editor's text as UTF-8, while the
   committed file is, say, Shift-JIS. So every line with such a character should look
   uncommitted today. Encode the text with `workspace.encode()` and the document's own
   `encoding` first. `runGitWithInput()` takes only a string and needs to accept bytes.
   Found by reading the code: show it with a failing test before fixing it.

## Traps

- **Worktrees share `node_modules` through a link.** Installing the new types in one
  changes them for all, and in the main checkout too. Use a separate clone with its own
  install. After part 1 is merged, the main checkout needs `pnpm install` once.
- `workspace.decode()` is asynchronous. A newer request must still win over an older
  one, as `requestId` ensures in the Blame tab.
- UTF-16 files contain NUL bytes, so they stay binary. That's not part of this slice.
- A UTF-8 file stays UTF-8 even if the setting names another encoding. VS Code's own
  editors follow the setting there. This is chosen on purpose, because the engine hands
  over finished text; the maintainer can change it.
- Other editors with their own version numbers may lack an API although they accept
  the extension. Check that `workspace.decode` exists, and keep today's behavior if not.

## Acceptance

- With `files.encoding` set to `shiftjis`, a Shift-JIS file shows its text in the GGL
  Diff tab: two commits, staged, and the working tree. In the Blame tab too, also with
  unsaved changes, where only the edited lines are uncommitted.
- The same for a value set for one language only.
- A Latin-1 file with the default setting, a UTF-8 file and an image look as before.
- Everything with `auto` and with `git-cli`, as far as the tab is available there.
- The extension doesn't install in VS Code 1.100, and starts in 1.101.
- Tried in a real VS Code, because the tests replace the `vscode` module.

## Checks

The commands are in "Slices from the parent fork's issues (`2026-12-24`)".

## Report

Parts 2 and 3. Part 1 was merged as #148.

- **Agent / date:** GPT-6.3 Astra (codex) started, Claude Sonnet 5.6 finished,
  2026-12-26
- **Branch and commits:** `feat/oi4-tab-encodings`
  - `eb2c8672 G docs(kb): claim OI4 for GPT-6.3 Astra (codex)`
  - `58dabf0d G feat(diff): decode non-UTF-8 files with the editor’s file settings (OI4)`
  - `2026eb93 G fix(blame): read other file encodings and unsaved changes in the Blame tab (OI4)`
  - `97295de1 G docs(diff): add the changelog entry for other encodings in the tabs (OI4)`
- **Pull request:** #154, ready for review
- **Changelog and docs:** a Fixed entry, and Phase 10's row in the roadmap.
  `README.md` says nothing about encodings.
- **Files changed:** `stagedFile.ts` (+29/−9), `engineSource.ts` (+13/−16),
  `blame.ts`, `gitRunner.ts`, `blameData.ts`, their two test files,
  `CHANGELOG.md`, the roadmap and this page
- **Tests added or changed:** `diffTab/engineSource.test.ts` 25 → 28,
  `blameTab/blameData.test.ts` 17 → 23
- **Gates:** `tsc` for `src` and `tests`, strict Biome on the touched files:
  clean. Vitest: see the next line. `package`, coverage and the whole suite:
  not run; Sonar: integrator
- **Tests run:** backend `engine`, `queries`, `utils`: 1198 passed, 6 skipped,
  1 failed (`parses CRLF output` in `remoteTags.test.ts`); backend `actions`:
  299 passed, 2 skipped. Webview: `blameData`, `engineSource`, `reflogData`,
  `uncommittedDetailsView` pass; `blameTabPanel` and `diffTabPanel` have 3
  failures each (tab icon, panel roots, CSP), known on this computer without
  this change
- **Acceptance:**
  - Shift-JIS text in both tabs, also unsaved in Blame: met in tests with a
    stand-in for `vscode`; not tried in VS Code
  - A value set for one language only: not tried. The Diff and Blame tabs pass
    the file's URI to `workspace.decode()`, and an unsaved buffer is encoded
    with its document's `encoding`
  - Latin-1 with the default setting, UTF-8 and binary files as before: met in
    tests (U+FFFD, a throwing or missing decoder, a NUL byte); images not tried
  - `auto` and `git-cli`: met in the Blame tests
  - VS Code 1.100 and 1.101: part 1
- **The suspected Blame bug with unsaved changes:** real. With the encoding
  step turned off, the new test shows every line of a Shift-JIS buffer as
  uncommitted.
- **To try by hand:** with `files.encoding` `shiftjis`, a Shift-JIS file in the
  GGL Diff tab (two commits, staged, working tree) and in the Blame tab, then
  with one line edited and not saved; the same with the setting for one
  language only; a Latin-1 file with the default setting; an image
- **Deviations from the slice:** none
- **Open questions / follow-ups:** none
