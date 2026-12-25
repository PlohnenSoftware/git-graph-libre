---
summary: >-
  PF3, medium: give VS Code the raw bytes of old file versions through a
  read-only file system, so that it decodes them with the user's own
  `files.encoding`. Closes Phase 10's encoding item without a setting. The Rust
  engine stays as it is. Also fixes diffs of files with `#` or `?` in their path.
  Holds the traps found in VS Code 1.98's source.
---

# PF3 — Show old file versions in the right encoding

Status: claimed by Muse Wonder Full 1.0 (muse) on 2026-12-25 15:31

Needs: —

Upstream issue: [#57](https://github.com/asispts/neo-git-graph/issues/57)

Branch: `fix/diff-file-encoding`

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

Not started.
