---
summary: >-
  Decided (`2026-12-15`, opt-in Workflow Shortcut behind a `default: false`
  setting); `rbalet`, `2026-12-14`, label `enhancement`: pre-fill the Add Tag
  name by incrementing the last numeric segment of the previous tag (`x.y.z` ->
  `x.y.(z+1)`, `x.y.z.rc-h` -> `x.y.z.rc-(h+1)`). Verified: `this.gitTags` is
  lexicographically sorted (`"v1.9.0" > "v1.10.0"`), so branch-accurate lookup
  should use `git describe --tags --abbrev=0 <commitHash>` with collision
  avoidance against `this.gitTags` and auto-selected input text.
---

# Issue #85: auto-increment tag name in Add Tag

**Open.** [Issue #85](https://github.com/PlohnenSoftware/git-graph-libre/issues/85),
`feat(tag): auto name`, opened `2026-12-14` by `rbalet`, label `enhancement`.
**Decision (maintainer, `2026-12-15`): adopt as an opt-in Workflow Shortcut
(`default: false`, under the new Workflow Shortcuts settings section, per
Product Design and Workflow Shortcuts).**

## The request

"Add a new settings, when enabled, the commit [tag] name will be automatically
name, by increasing the former one to it's lower number. Problem it solves: On
simple project, make it pretty quick. Proposed solution: on `x.y.z`, increase
the `z` of one; on `x.y.z.rc-h`, increase the `h`."

The attached screenshot (`399x99`) is a tighter crop of the same screenshot as
`#84`, showing the Add Tag dialog's `Name:` field pre-filled with `3.0.4`.

**Clean-room note.** The screenshot is from post-MIT Git Graph /
`Gxl.git-graph-3` (shared source image with `#84`). Treat it strictly as a
behavioral target; implement all parsing, increment logic, and setting plumbing
clean-room using Git Graph Libre's own patterns.

## The thread

No comments yet.

## Checked facts (`210aca0c`, `2026-12-15`)

- `this.gitTags` (`src/webview/main.ts:612`) comes from `loadRepoInfo`
  (`src/backend/queries/loadRepoInfo.ts:211`–`:234`,
  `src/backend/engine/repoInfo.ts:405`) and is sorted **lexicographically**
  (`localeCompare`), where `"v1.9.0"` sorts after `"v1.10.0"`. Taking the last
  entry of `this.gitTags` is therefore wrong.
- `this.commits` only holds the currently loaded page (`initialLoadCommits = 250`),
  so scanning only loaded commits misses older tags and can pick tags from
  unrelated branches.
- Git's own `git describe --tags --abbrev=0 <commitHash>` resolves the nearest
  reachable ancestor tag of the exact target commit — handling maintenance
  branches (`1.11.x` vs `1.12.x`) and tags beyond the loaded page accurately.
  (It exits non-zero when no ancestor tag exists, which cleanly maps to an empty
  suggestion.)
- `showAddTagDialog()` (`src/webview/main.ts:4664`–`:4705`) already uses a
  `text-ref` input that validates ref syntax inline.

## Proposals and assessment

| Proposal | By | Assessment |
| --- | --- | --- |
| Opt-in setting that pre-fills Add Tag `Name` by incrementing the trailing numeric component (`x.y.z`, `x.y.z.rc-h`) | `rbalet` | **Adopt as an opt-in Workflow Shortcut (`2026-12-15`).** Off by default (`git-graph-libre.dialog.addTag.autoIncrementName`, `false`), user sees and confirms the pre-filled name before any Git command runs, small footprint, broadly useful for release tagging. |
| Resolve the base tag via `git describe --tags --abbrev=0 <commitHash>` (async on dialog open, like `branchPushDefaults`), increment the trailing integer, skip collisions against `this.gitTags`, and auto-select the pre-filled text | agent | **Recommended design.** Preserves prefixes (`v1.12.2` → `v1.12.3`, `1.2.3.rc-1` → `1.2.3.rc-2`, `v1.12.0-pre.1` → `v1.12.0-pre.2`), leaves the field blank if no ancestor tag exists or if the tag has no trailing integer, avoids suggesting an existing tag, and selects the text so typing immediately replaces it. |
