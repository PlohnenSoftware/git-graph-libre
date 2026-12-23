---
summary: >-
  Standing rule (`2026-12-22`): every update of npm or Cargo dependencies
  raises the version of both the extension and the Rust engine, by a patch at
  least and by more when other changes call for it. One version is exactly one
  binary on each operating system, byte for byte. Numbers that were never
  released stay when another update comes in. Lists the places that hold
  the two numbers, and why every release needs a new engine version: macOS and
  Windows builds of unchanged source differ in a few bytes.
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

## How to follow it

- **When.** Raise both right after the update, before anything is built for
  other people or released. Dependabot's pull requests don't touch the
  versions, so whoever merges them raises both, once for everything merged
  together.
- **Numbers that were never released stay (maintainer, `2026-12-23`).** If
  another update comes in before the tag has been pushed, both numbers stay and
  the local tag moves to the new commit. Nobody else has a binary with that
  number, so it still belongs to exactly one. Rebuild the local addon at once,
  because the loader can't tell the old build from the new one. Once the tag has
  been pushed, it never moves again and the next update raises both.
- **By how much.** A patch for an update alone. If the release also holds
  changes that call for a larger step, the maintainer picks it at the release.
- **The engine's number** is in four places, changed together: `version` under
  `[workspace.package]` in `engine/Cargo.toml`, the four `ggl-*` entries in
  `engine/Cargo.lock`, `engine/package.json`, and `EXPECTED_ENGINE_VERSION` in
  `src/backend/engine/addon.ts`, whose comment also says what the version
  brought. Then rebuild the local addon with `pnpm run engine:build:release`
  and check it with `pnpm run engine:smoke`, because the loader refuses the old
  one.
- **The extension's number** is in two places, changed together: `version` in
  `package.json` and `sonar.projectVersion` in `sonar-project.properties`. The
  second one starts a new window for new code. So scan the finished work under
  the old number first, then again under the new one.
- **The changelog** names the new engine version in its entry about the
  dependencies.

`tests/backend/engine/addon.test.ts` and `engine/scripts/verify-vsix.mjs` check
that the engine's numbers agree with each other. Nothing checks that they were
raised. To see whether they have to be, compare with the last release:

```bash
git diff --stat "$(git describe --tags --abbrev=0 --match 'v[0-9]*')" -- engine rust-toolchain.toml pnpm-lock.yaml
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
- **Every release needs a new engine version**, even if nothing in the engine
  changed. The release workflow always builds all six binaries, and only the
  Linux ones come out the same when unchanged source is built again. On macOS
  and Windows the linker writes a random ID or the time into the file
  ("Experiment: one Linux binary for both C libraries"). Shipping the published
  binaries again, or making those builds reproducible, would lift this. Neither
  exists today.
- **Local development builds are exempt.** They change with every compile and
  stay on the machine that made them.
- **GitHub Actions updates don't count.** Nothing from them ships.
