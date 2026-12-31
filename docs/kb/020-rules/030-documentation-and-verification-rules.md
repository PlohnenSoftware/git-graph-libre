---
summary: >-
  Standing rules: tests ship with behavior changes; touched code meets
  `biome.strict.jsonc`; locally run only checks relevant to the change while PR
  CI enforces the full suite and SonarQube; fix touched-file issues; no `var`;
  small commits; record the checks run.
always_read: true
---

# Documentation and Verification Rules

- Keep README as the entry point and link deeper docs from it.
- Update this file when adding or reordering feature phases.
- Add or update tests in the same slice as behavior changes.
- Keep all new code and code touched in a slice compatible with
  `biome.strict.jsonc`; do not use the migration-friendly baseline as the quality
  target for fresh work.
- **Run only the checks relevant to the change locally (maintainer,
  `2026-12-31`).** `.github/workflows/ci.yml` runs the complete Rust,
  TypeScript, Biome, localization, KB, extension-host, docs website, coverage,
  and SonarQube (`ZAM` gate) suite automatically on every pull request tip and
  before every release. Do not run local SonarQube scans or full-repository
  pre-commit gate sequences by default — run the focused checks that fit the
  situation and record what ran. Strict Biome on touched files and all other
  quality rules remain in force; never weaken a check to make a change pass.
- While touching a file in an agile cycle, fix existing local code issues in
  that file when they are reasonable to address in the slice, including findings
  reported by Biome, SonarQube, typechecking, and obvious maintainability
  problems. Do not hide behind legacy debt in touched files, but keep unrelated
  whole-tree cleanup in a separate slice.
- Treat `var` as forbidden in fresh and touched code. Prefer `const` by default,
  use `let` only for reassignment, and document the rare case where `var`
  function scoping is intentionally required.
- Add an accurate `SPDX-License-Identifier` header on line 1 (or line 2 after
  `#!`) of every source file created or touched in a slice — never as a
  separate whole-tree sweep. Follow the expression table in
  [SPDX license identifiers](../../030-licensing/010-licensing/050-spdx-license-identifiers.md).
- Prefer small commits by feature slice.
- Before calling a feature complete, record the exact checks run and any known
  gaps in the commit or handoff note.
