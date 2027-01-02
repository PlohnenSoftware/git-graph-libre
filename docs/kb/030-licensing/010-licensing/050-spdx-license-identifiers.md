---
summary: >-
  Standing rule (`2026-11-28`): add `SPDX-License-Identifier` on line 1 (or line
  2 after `#!`) of every source file created or touched, without a dedicated
  whole-tree sweep; how to choose the exact SPDX expression across Git Graph
  Libre's mixed-license surfaces (`AGPL-3.0-or-later`, `AGPL-3.0-or-later AND
  MIT`, `AGPL-3.0-or-later AND (MIT OR Apache-2.0)`, `AGPL-3.0-or-later AND
  BSD-3-Clause`), plus the AGPL-compatible dependency intake table.
always_read: true
---

# SPDX license identifiers (`2026-11-28`)

Git Graph Libre is licensed under **`AGPL-3.0-or-later`** as a whole, while
carrying several clearly bounded permissive lineages (`NOTICE.md`,
`LICENSE.mit`, `engine/NOTICE.md`). Per-file `SPDX-License-Identifier` headers
make each file's exact license boundary visible in the file itself instead of
requiring a git-history lookup.

## Standing rule (incremental, touched files only)

- **Add an `SPDX-License-Identifier:` header to every source file you create or
  touch** in normal work, placed on **line 1** (or **line 2** immediately after
  a `#!` shebang).
- **Do not run a dedicated whole-tree sweep** just to stamp untouched files.
  Treat SPDX headers the same way this repository treats `biome.strict.jsonc`
  and `var` removal: every slice leaves the files it touches carrying an
  accurate header.
- **Comment syntax by file type:**
  - `// SPDX-License-Identifier: <expr>` for `.ts`, `.tsx`, `.js`, `.mjs`,
    `.cjs`, `.rs`
  - `/* SPDX-License-Identifier: <expr> */` for `.css`
  - `# SPDX-License-Identifier: <expr>` for `.sh`, `Cargo.toml`, `.yml`, `.yaml`
  - Leave JSON files (`package.json`, `l10n/*.json`, `tsconfig.json`),
    lockfiles, Markdown docs, and verbatim third-party fixtures without
    comment headers.

## Choosing the SPDX expression

| File origin / surface | SPDX expression |
| :--- | :--- |
| New files authored from scratch for Git Graph Libre (clean-room features, tests, scripts, new engine modules written here) | `AGPL-3.0-or-later` |
| Files descended from the pre-`2026-07-01` MIT lineage (`mhutchie/vscode-git-graph` / `asispts/neo-git-graph`), including files split out from them, modified here | `AGPL-3.0-or-later AND MIT` |
| Files imported from `neophack/vscode-git-graph-rs` (`engine/native/core`, `engine/native/node`, `engine/Cargo.toml`) and modified here | `AGPL-3.0-or-later AND MIT` |
| Files translated or adapted from Microsoft VS Code (`engine/native/diff`, `media/diff-tab/vscode-diff.css`) | `AGPL-3.0-or-later AND MIT` |
| `engine/native/diff/src/v8_math.rs` (V8 BSD-3-Clause + fdlibm + GGL translation) | `AGPL-3.0-or-later AND BSD-3-Clause` |
| Files derived from `gix-blame` (`engine/native/blame` files based on upstream `gix-blame`) | `AGPL-3.0-or-later AND (MIT OR Apache-2.0)` |
| New clean-room files inside `engine/native/blame` written from scratch (e.g. `bloom.rs`, `file/arena.rs`, `file/tests.rs`) | `AGPL-3.0-or-later` |
| Files derived from `gix-fsck` (`engine/native/fsck`) | `AGPL-3.0-or-later AND (MIT OR Apache-2.0)` |
| `engine/native/fsck/src/reachability.rs`, written here | `AGPL-3.0-or-later` |

When touching an existing file that does not yet carry an SPDX line, check its
origin before choosing between `AGPL-3.0-or-later` and a mixed expression:

```bash
git log --follow --diff-filter=A --format='%ad %h %an %s' --date=short -- <path>
```

- Created before `2026-07-01`, split out of an earlier MIT-lineage file, or
  listed in `NOTICE.md` / `engine/NOTICE.md` as imported/translated -> use the
  matching combined expression (`AND MIT`, `AND (MIT OR Apache-2.0)`, or
  `AND BSD-3-Clause`).
- Created from scratch on or after `2026-07-01` for Git Graph Libre ->
  `AGPL-3.0-or-later`.
- Never downgrade an existing `AND ...` expression on a file that still
  contains incorporated permissive material, and never label post-fork AGPL
  code as permissive-only.

## Third-party dependency and source intake compatibility

| License of the dependency / source | Can it come into Git Graph Libre? |
| :--- | :--- |
| MIT, Apache-2.0, X11, BSD, ISC, zlib, Unlicense, Unicode-3.0 | Yes, with original notices preserved in `NOTICE.md` / `engine/NOTICE.md`. |
| LGPL (2.0, 2.1, or 3.0) | Yes, combined under the GPLv3 terms the LGPL allows. |
| GPL-2.0-or-later, GPL-3.0(-or-later), AGPL-3.0(-or-later) | Yes (GPLv3 and AGPLv3 combine under Section 13 of each). |
| **GPL-2.0-only** (for example, `git/git`) | **No** — legally incompatible with `AGPL-3.0-or-later`; do not copy or directly port/translate GPLv2-only source into this repository. Reimplement from public specifications, documented behavior, or compatible (`MIT`/`Apache-2.0`) sources instead. |
| Any license whose compatibility is unclear or restricts redistribution | Stop and ask the maintainer. |
