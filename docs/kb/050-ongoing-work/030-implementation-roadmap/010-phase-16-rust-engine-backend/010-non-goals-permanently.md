---
summary: >-
  Standing rule: permanently excluded from the engine are all writes, signature
  verification and `customBranchGlobPatterns`; each is a decline routed to the
  CLI and pinned by a test. `includeReflog` and `includeUnreachableCommits` were
  on this list until `2026-12-29`; engine `2.0.5` serves both.
---

# Non-goals, permanently

No slice should try to move these. They are not deferred, they are excluded:

- **Every write.** All 41 operations stay on `runGitRaw`. gix implements no
  `push`, so a literal 100% is not reachable and chasing it is not the point.
- **Signature verification.** The engine reports signature *presence* and
  leaves status `E`. This project's `1.2.0` work — `%G?` plus the batched
  `git cat-file --batch` `gpgsig` probe that separates genuinely unsigned from
  SSH-signed-but-unverifiable — has no counterpart and must not regress.
- **`customBranchGlobPatterns`.** `--glob=` is not understood by the engine's
  tip resolution.

Each of these is a *decline*, not a bug: the backend wrapper routes them to
the CLI automatically, and a test pins that it does.

**No longer on this list (maintainer, `2026-12-29`):** `repository.includeReflog`
and `repository.includeUnreachableCommits`. They were excluded because the engine
could not find these commits: it did not read reflogs, and gitoxide had nothing
like `git fsck --unreachable`. Engine `2.0.5` finds them itself, with `ggl-fsck`
(`engine/native/fsck`). It still hands a load to the CLI when a commit it found
has a missing parent, or when it can't read what it searches. The record is "Lost
and unreachable commits: what each view finds" (Ongoing work), and
`tests/backend/engine/hiddenCommitsParity.test.ts` holds both backends to one
answer.
