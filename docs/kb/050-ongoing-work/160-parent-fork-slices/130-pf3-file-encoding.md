---
summary: >-
  PF3, medium: give VS Code the raw bytes of old file versions through a
  read-only file system, so that it decodes them with the user's own
  `files.encoding`. Closes Phase 10's encoding item without a setting. The Rust
  engine stays as it is. Also fixes diffs of files with `#` or `?` in their path.
  Holds the traps found in VS Code 1.98's source.
---

# PF3 — Show old file versions in the right encoding

Status: integrated `0cd31c71` (`2026-12-25`, pull request #139)

Needs: —

Upstream issue: [#57](https://github.com/asispts/neo-git-graph/issues/57)

Branch: `fix/pf3-diff-file-encoding`

Pull request title: `fix(diff): show old file versions in the encoding you set in VS Code`

Read first: the register one level up; "Parent fork issues", #57 (Future work);
`src/diffDocProvider.ts`, all of it.

## Touch

- `src/diffDocProvider.ts`
- `src/extension.ts`: only the registration (`:271`)
- `src/extension/diffTab/engineSource.ts` or `src/backend/engine/stagedFile.ts`:
  only to share the function that reads `git show` as bytes
- `tests/backend/diffDocProvider.test.ts`, and other tests that replace
  `registerTextDocumentContentProvider`, such as
  `tests/backend/extension/gitPathRescan.test.ts`
- `docs/kb/060-future-work/010-roadmap-open-phases/050-phase-10-advanced-history-text-and-integrations.md`:
  the encoding item
- `CHANGELOG.md`; `README.md` only if it says something about encodings

## Why

A Shift-JIS script or a Latin-1 text file shows "�" in place of its characters,
with both backends. `DiffDocProvider` hands VS Code finished text that was always
read as UTF-8, so VS Code can't apply `files.encoding`. When the other side is
the file on disk, VS Code reads that one correctly, and then every line with such
a character looks changed.

## Steps

1. **Turn `DiffDocProvider` into a `vscode.FileSystemProvider`** and register it
   with `registerFileSystemProvider(scheme, provider, { isReadonly: true,
   isCaseSensitive: true })`, in place of the text provider. VS Code decodes the
   bytes with the user's settings, also those for one language. Its own Git
   extension works the same way.
2. **Serve bytes from both backends.**
   - The engine: `loadCommitFile` answers with text only if the file is valid
     UTF-8, so encoding that text again gives the exact bytes of the file.
     Everything else goes to the CLI already, as `binaryFile`. **No change to the
     Rust engine is needed.**
   - The CLI: read `git show <commit>:<path>` as a `Buffer`, not through
     simple-git's text. `showGitObject()` in `engineSource.ts` does this, with the
     64 MB limit. Share it, and take the program from `config.gitPath()`.
3. **Build the address with `Uri.from()`**, with a path that starts with `/`, and
   remove that `/` again when reading it. VS Code refuses a path without it in a
   file system. This also fixes today's bug: `encodeDiffDocUri()` joins strings
   and lets `Uri.parse()` take them apart, so `src/C#/a.cs` loses its commit and
   its repository. The same goes for `?` in a path and `&` in the folder of the
   repository. `100%25.txt` becomes `100%.txt`.
4. **Keep an unreadable version an empty document**, as today. The old side of an
   added file depends on it: `stat` must answer "a file with 0 bytes", not "not
   found".

## Traps

- VS Code asks for `stat` and then for `readFile`. Read once and use it for both.
  `stat` must give the real size.
- Don't keep the bytes forever. Today a cache entry goes when its document closes,
  but an image opens without a document. VS Code keeps the text itself, so the
  bytes are only needed until `readFile` has returned them.
- Use one modification time for the whole session. If it changes on every call,
  VS Code thinks the file changed.
- One scheme has one provider. Remove the old registration. If both exist, VS
  Code uses the file system.
- Keep the log lines: `diffDoc.show`, and `loadCommitFile` with its reasons.
- A submodule shows an empty document today with the CLI. Keep it, or use
  `readRevisionGitlink()`, but don't let it fail.
- The scheme's documents now count as files for VS Code. Check that our commands
  for files still ask for `scheme === "file"`. All of today's do.

## Not in this slice

- **The GGL Diff tab and the Blame tab.** They decode the text themselves, as
  UTF-8 only, and call such a file binary. `vscode.workspace.decode()` would do
  it, but it came with VS Code 1.100 and we support 1.98. Write it down as the
  open rest in Phase 10.
- An encoding setting of our own.

## Acceptance

- With `files.encoding` set to `shiftjis`, a Shift-JIS file reads correctly in the
  diff that a click on a file opens, in **View File at Revision** and in
  **Compare with Working Tree**, with both backends. The same for a value set for
  one language only.
- In a comparison with the working tree, only the lines that really changed are
  marked.
- UTF-8 files, with and without a byte order mark, look as before.
- An added file and a deleted file each show one empty side.
- `src/C#/a.cs`, `what?.md` and a repository in a folder named `R&D` show their
  diff.
- An image opens in VS Code's image viewer, and no old version can be edited.
- **Tried in a real VS Code**, because the tests replace the `vscode` module. This
  way of doing it has not been run yet.

## Checks

The commands are in the register.

## Report

- **Agent / date:** Muse Wonder Full 1.0 (muse), 2026-12-25 15:56. This
  slice was taken over from Gemini 4 Hydrogen, which had only read and
  changed nothing; its claim commit `68149103` is in the branch history.
- **Branch and commits:** `fix/pf3-diff-file-encoding` —
  `f3d7422b G refactor(engine): share the git show byte reader (PF3)`;
  `2706b875 G fix(diff): build old-version addresses with Uri.from (PF3)`;
  `1faa6e68 G fix(diff): serve old versions as bytes VS Code decodes (PF3)`;
  `f1d466b7 G docs(diff): record encoding in VS Code editors as done (PF3)`;
  `8904da90 G fix(diff): do not keep a failed old-version load (PF3)`.
  The two claim commits above them (`a7244e8a`, `68149103`) predate this work.
- **Pull request:** #139
- **Changelog and docs:** two entries under Fixed in `[Unreleased]`
  (old versions use the VS Code encoding; diffs for paths with special
  characters). Phase 10 records encoding in VS Code's editors as done and
  the GGL Diff and Blame tabs as the open rest; the index was rebuilt.
  README says nothing about encodings, so it is unchanged.
- **Files changed:** `src/diffDocProvider.ts` +167/−59; `src/extension.ts`
  +5/−3 (registration only); `src/backend/engine/stagedFile.ts` +11/−7 and
  `src/extension/diffTab/engineSource.ts` +4/−20 (the shared `showGitObject`
  byte reader); `tests/backend/diffDocProvider.test.ts` +352/−195;
  `tests/backend/queries/commitDetails/merge.test.ts` +29/−9;
  `tests/backend/extension/gitPathRescan.test.ts` +1/−1 and
  `statsContextKey.test.ts` +1/−1 (registration mock);
  `tests/webview/__mocks__/vscode.ts` +11/−0 (`Uri.from`);
  `tests/webview/messageHandler.test.ts` +5/−5 (leading slash in addresses);
  `CHANGELOG.md` +10/−0; Phase 10 +19/−10; `docs/kb/README.md` +1/−1;
  this file's status, branch line and report.
- **Tests added or changed:** `diffDocProvider.test.ts` rewritten around
  `stat`/`readFile`: 20 tests at the base, 25 now. New: address round trips
  for `#`, `?`, `%` and an `&` repository folder through the text form;
  real size from `stat`; one Git read shared by `stat` and `readFile` and
  a fresh read after `readFile`; one session modification time; an
  unreadable version as a 0-byte file; exact Shift-JIS bytes through the
  CLI; exact binary bytes on the engine's binary marker; non-ASCII and
  byte-order-mark text byte-exact from the engine; write refusals; a
  failed load retried. The address tests failed on the old encoder for
  one run (`src/C`, `100%.txt`, `/repos/R`), and the Shift-JIS test failed
  with the CLI path forced through a UTF-8 text decode (13 bytes for 5).
- **Gates:** TypeScript clean for `./src`, `./src/webview` and `./tests`
  (each API call also checked against `node_modules/@types/vscode/index.d.ts`:
  `FileSystemProvider`, `registerFileSystemProvider` with `isReadonly` and
  `isCaseSensitive`, `Uri.from`, `FileStat`, `FileSystemError`); strict Biome
  clean on all ten touched TypeScript files; backend
  `diffDocProvider` + `merge` + `statsContextKey` + `stagedFile` 43 passed;
  webview `messageHandler` + `engineSource` 91 passed, 2 skipped;
  `housekeeping --check` passed; `check-l10n.js` 100% in all languages (no
  texts changed). Two pre-existing failures on this Windows machine, not
  from this slice: `gitPathRescan` "switches live when git.path changes"
  fails identically on a clean export of base `55cba7fd`, and
  `blameTabPanel` has 3 path-separator failures. Sonar: integrator.
- **Acceptance:**
  - Shift-JIS with `files.encoding`, also per language, with both backends:
    met as far as tests reach. The provider serves raw bytes on the CLI
    route (exact Shift-JIS bytes asserted) and on the engine route for
    UTF-8 files; a Shift-JIS file on `auto` takes the engine's binary
    marker to the CLI bytes (asserted), so VS Code decodes it on both
    backend settings. VS Code's own decoding, including the per-language
    value, was not run: see the hand checks below.
  - Only really changed lines marked against the working tree: follows
    from both sides being decoded by the same VS Code settings; hand check.
  - UTF-8 with and without a byte order mark as before: byte-exact in
    tests, including the mark (`EF BB BF`).
  - An added and a deleted file each show one empty side: `stat` answers
    a 0-byte file for an unreadable version (asserted).
  - `src/C#/a.cs`, `what?.md`, a repository under `R&D`: address round
    trips asserted, and failing on the old encoder.
  - An image opens in the image viewer and no old version can be edited:
    exact binary bytes are served and the file system is registered
    read-only with every write refused (asserted); the viewer itself is a
    hand check.
  - Tried in a real VS Code: **not met** — nobody could run VS Code in
    this session. The tests replace the `vscode` module, so the
    maintainer must try by hand: a Shift-JIS file with `files.encoding`
    set globally and for one language, in a file-click diff, View File
    at Revision and Compare with Working Tree, on `auto` and `git-cli`;
    that only changed lines are marked in the working-tree comparison;
    UTF-8 with and without a mark; an added and a deleted file; the
    `C#`, `?` and `R&D` paths; an image old version in the image viewer
    and that no old version can be edited or saved; and a diff editor
    restored after a window reload.
- **Review by the manager (Claude Opus 5.6), 2026-12-25:** bytes that VS Code
  asked the size of but never read stayed in memory for the whole session; they
  now go after 30 seconds (one new test, 26 pass). **Tried in a real VS Code**
  (1.152.0-insider, throwaway profile, this branch's build, driven by a script
  through VS Code's own API), once with `auto` and once with `git-cli`, 13
  checks each, all pass: a Shift-JIS file with `files.encoding`; a Latin-1 file
  with an encoding for one language only; UTF-8 with a byte order mark;
  `src/C#/a.cs` and `100%25.txt` in a repository folder named `R&D`; an added
  and a deleted file with one empty side; the size from `stat`; a diff of two
  versions; a diff with the working tree, where both sides read alike; no edit
  and no write possible; an image in the image viewer; an image diff opens. The
  log shows that the engine served the UTF-8 files and one Git read per
  version. Not tried: clicks in the graph itself, a file with `?` (Windows
  doesn't allow it), and a diff restored after a window reload. The two
  `gitPathRescan` and `parity` failures on `main` are faults in the tests, not
  in the extension.
- **Deviations from the slice:** (1) The constructor no longer takes the
  shared Git client: the CLI route is the shared byte reader with the
  program from `config.gitPath()`, as the slice requires, so there is no
  client left to move between repositories, and the old test for that is
  now a two-repository read test. (2) Both files the slice lists with "or"
  were touched: `showGitObject` now lives in `stagedFile.ts` and
  `engineSource.ts` uses it, deleting its copy. (3) A submodule serves the
  `Subproject commit …` line through `readRevisionGitlink()` (the option
  the slice offers) instead of today's empty document, so both backends
  agree; a failure still falls back to empty. (4) The strict formatter
  collapsed two pre-existing union aliases in the touched engine files.
  (5) A failed load removes itself from the shared-load map so the next
  ask retries; found while reviewing this diff.
- **Open questions / follow-ups:** the hand checks above, before this is
  called done in a release. The GGL Diff tab and Blame tab encoding rest
  is written down in Phase 10. Nothing else is open.
