---
summary: >-
  Issue #84 adds optional push targets to the graph's Add Tag dialog.
  Local creation succeeds independently of a subsequent push.
---

# Issue #84: push on tag creation

[`rbalet` requested](https://github.com/PlohnenSoftware/git-graph-libre/issues/84)
on 2026-12-14 that Add Tag offer a push in the same dialog. The screenshot
shows a checkbox. The issue had no comments at implementation time.

The graph reuses the Push Tag remote checkboxes, initially unchecked.
No remotes means no extra rows. The extension runs `addTag` first, then
`pushTag` on the same Git instance using normal mode and hooks. Creation
failure stops there. A push failure leaves the new tag and any earlier
successful pushes intact. The graph refreshes and shows the push error.
Retry with Push Tag. Reflog recovery stays local.

The [before](../../../screenshots/issue-84-before.png) and
[after](../../../screenshots/issue-84-after.png) images use the real graph
webview and styles in headless Chrome with two fixture remotes.

## Verification on macOS

Strict Biome, `pnpm run package`, `l10n:check`, `kb:check` and 209 tests
across the tag actions, message handler and rendering suites passed.
Tests used `TMPDIR=/private/tmp` and engine 1.0.34 from the installed
1.12.2 extension. The local Rust toolchain was unavailable.

`pnpm run test` stopped in the backend. The multi-merge timeout passed
on rerun. `pnpm run test:coverage --coverage.reportOnFailure` ran both
projects with 3,689 passed, 60 skipped and two failures. The worktree
status timeout passed in isolation. The broken gitfile assertion in
`repositoryProbe.test.ts` also failed on unchanged `d75838fd`.

The contributor authorized a draft with these gaps. The machine lacks
`sonar-scanner` and `graphify`. The full gate remains pending before merge.
