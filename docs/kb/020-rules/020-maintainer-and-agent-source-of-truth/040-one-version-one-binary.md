---
summary: >-
  Standing rule (`2026-12-22`, engine part changed `2026-12-23`): every
  dependency update raises the extension's version, by a patch at least. The Rust
  engine's version rises only when something that goes into the engine changes:
  its source, its pinned crates, the build profile, the compiler or the build
  scripts. Unchanged, it keeps its number. Numbers that were never
  released stay when another update comes in. Lists the places that hold
  the two numbers. Build times and random IDs that the linker writes don't
  count as a change.
always_read: true
---

# One version, one binary

**Standing rule (maintainer, `2026-12-22`).** Each time dependencies are
updated, the extension and the Rust engine both get a new version: at least a
patch if nothing bigger changed, more if other changes call for it. On any one
operating system, a version and a binary belong together one to one. The same
version is always the same binary, byte for byte, and a different binary always
has a different version.

**Why.** Engine `1.0.33` shipped twice with different content: 1.12.0 built it
on gitoxide `55b8042`, 1.12.1 on `3bf152f`. A bug report that names `1.0.33`
does not say which of the two it means. The loader can't tell them apart
either. It compares the number only, so an old local build passes as the
current one.

**An unchanged engine keeps its number (maintainer, `2026-12-23`).** If the
engine's source and its pinned crates are the same, it is the same engine, so
its version stays. An update of npm packages alone raises only the extension's
version. A new number is for changes that can affect what the engine does, not
for the fingerprints a linker leaves. This replaces "both" and "byte for byte"
above.

## How to follow it

- **When.** Raise the extension for every update, and the engine too if
  something that goes into it changed. Do it right after the update, before anything is built for
  other people or released. Dependabot's pull requests don't touch the
  versions, so whoever merges them raises them, once for everything merged
  together.
- **Numbers that were never released stay (maintainer, `2026-12-23`).** If
  another update comes in before the tag has been pushed, both numbers stay and
  the local tag moves to the new commit. Nobody else has a binary with that
  number, so it still belongs to exactly one. Rebuild the local addon at once,
  because the loader can't tell the old build from the new one. Once the tag has
  been pushed, it never moves again and the next update raises the numbers.
- **By how much.** A patch for an update alone. If the release also holds
  changes that call for a larger step, the maintainer picks it at the release.
- **The engine's number** is in four places, changed together: `version` under
  `[workspace.package]` in `engine/Cargo.toml`, the five `ggl-*` entries in
  `engine/Cargo.lock`, `engine/package.json`, and `EXPECTED_ENGINE_VERSION` in
  `src/backend/engine/addon.ts`, whose comment also says what the version
  brought. Then rebuild the local addon with `pnpm run engine:build:release`
  and check it with `pnpm run engine:smoke`, because the loader refuses the old
  one.
- **The extension's number** is in two places, changed together: `version` in
  `package.json` and `sonar.projectVersion` in `sonar-project.properties`. The
  second one starts a new window for new code. So scan the finished work under
  the old number first, then again under the new one.
- **The changelog** names the new engine version, if there is one, in its entry
  about the dependencies.

`tests/backend/engine/addon.test.ts` and `engine/scripts/verify-vsix.mjs` check
that the engine's numbers agree with each other. Nothing checks that they were
raised. To see whether the engine's has to be, compare with the last release:

```bash
git diff --stat "$(git describe --tags --abbrev=0 --match 'v[0-9]*')" -- engine rust-toolchain.toml
```

## What follows from it

Worked out while the rule was applied for the first time (engine `2.0.1`,
extension 1.12.4), and open to change by the maintainer:

- **Not only dependencies count for the engine.** Its source, the build profile
  in `engine/Cargo.toml`, the compiler pinned in `rust-toolchain.toml` and the
  build scripts change the binary too, so each of them takes a new engine
  version. The older guidance in "Author Date through the engine, and the
  status indicator" asked for one only when the TypeScript relies on new
  behavior.
- **Linker fingerprints don't count (maintainer, `2026-12-23`).** Every release
  builds all six binaries again, and that stays so. From unchanged source the
  Linux ones come out identical. On Windows, three builds on one computer
  differed in 20 of 6.6 million bytes: the build time in four places and the
  random ID of the debug information, no machine code. macOS gets a random ID as
  well ("Experiment: one Linux binary for both C libraries"). So compare hashes
  of two such builds only on Linux.
- **The website alone doesn't count (maintainer, `2026-12-29`).** An update of
  only the packages or base images of `website/` needs no new extension
  version: nothing from them is in the VSIX, and every release image is built
  from a tag that has its own version.
- **Local development builds are exempt.** They change with every compile and
  stay on the machine that made them.
- **GitHub Actions updates don't count.** Nothing from them ships.
