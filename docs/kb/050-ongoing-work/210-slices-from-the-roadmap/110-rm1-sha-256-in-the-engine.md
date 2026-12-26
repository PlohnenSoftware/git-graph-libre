---
summary: >-
  RM1, medium, chosen by the maintainer on `2026-11-28` as the next roadmap
  item: the engine opens repositories whose object names are SHA-256. Today
  every read of such a repository goes to the Git CLI, and Statistics, which
  has no CLI path, fails.
---

# RM1 — SHA-256 repositories in the engine

Status: claimed by Muse Wonder Full 1.0 (muse) on 2026-12-26

Needs: —

Branch: `feat/engine-sha256`

Pull request title: `feat(engine): read repositories with SHA-256 object names`

Read first: Engine gaps (`030-implementation-roadmap/010-phase-16-rust-engine-backend/30
0-engine-gaps-recent-features-and-architecture.md`), section 3.1

## Touch

- `engine/native/core/Cargo.toml`: the `sha256` feature of `gix`, and the same for `ggl-blame` in
  `engine/native/blame/Cargo.toml`
- `engine/native/core/src/search.rs`: `is_hash_like`, 4 to 64 characters
- `engine/native/core/src/repository.rs`: `open_error`. A format that the engine can't read is
  `unsupported`, not `not_a_repository`
- Every place in `engine/native/` and `src/` that takes 40 characters or 20 bytes for granted
- Tests in `engine/native/core/tests/` and `tests/backend/engine/`; `CHANGELOG.md`

## Known

- `src/backend/queries/commitSignatures.ts` has a pattern for 40 characters only
  (`commitHeaderRegex`). Most other patterns accept both lengths.
- Git writes the SHA-256 empty tree and the null object name with other lengths and values. Look
  for both as constants.
- The commit-graph file and the changed-path filters carry the hash version. Our own reader for
  the filters (`engine/native/blame`) must decline a version that it can't read.

## Tests

With real repositories from `git init --object-format=sha256`, engine against Git: the graph in
all three orders, commit details, a diff, Find by hash and by text, the reflog, worktrees, blame,
Prune Merged Branches and Statistics. The same once with a commit-graph file. SHA-1 stays the same.

## Measure and report

- the size of the built `.node` file, before and after
- time and memory of a full walk over a large SHA-1 history, before and after. Object names take
  more space in memory now. If it gets slower by more than 5 %, stop and report

## The engine's version

Leave `2.0.3` as it is. It isn't released yet, so it may still change.

## Report

Not started. The implementer fills in the report template from the slice protocol.
