---
summary: >-
  Ready to build, nothing started: ten slices, PF1 to PF10, from the parent
  fork's issues. The maintainer decided all twelve questions on `2026-12-24`:
  ten pieces of work, and we keep our avatars. PF1 comes first: valid
  `git.path` values, or a last repository that is gone, stop the extension from
  starting. Holds the decisions, the choices still open to change, shared files,
  checks, order and the log.
---

# Slices from the parent fork's issues (`2026-12-24`)

Status: decided and written down. No code has been changed, and no slice is
claimed.

The background to every slice, with what was measured, is in "Parent fork
issues (`2026-12-24`)" (Future work). Multi-agent releases (Rules) applies. A
single agent can also build a slice directly on `main`, if the maintainer asks
for that. Then only the parts about branches and pull requests fall away.

**Issue numbers here are upstream's** (`asispts/neo-git-graph`). Ours are
written "our #120".

## What differs from Multi-agent releases

- **Base and target.** There is no integration branch. Every slice branch starts
  from a `main` that holds this register, and every pull request targets `main`.
- **No issue to name or close.** None of these has an issue in our repository.
  So commits name the pull request only, and nothing says `Closes`.
- **Never link the upstream issue from GitHub.** A link, or
  `asispts/neo-git-graph#<n>`, in a commit message or a pull request shows up in
  their issue. Write "upstream issue 89" in words. Links inside this knowledge
  base are fine.
- **Agent.** Not chosen yet. Ask the maintainer before the first dispatch.

## Decisions (maintainer, `2026-12-24`)

The maintainer read each proposal, with a picture or a demo of it, and accepted
the proposed work wherever the answer was a plain "Do it".

| ID | Upstream issue | Decision | Slice |
| --- | --- | --- | --- |
| PD1 | #89, a custom `git.path` stops Git Graph Libre | Do it | PF1 |
| PD2 | #85, a folder full of repositories | Do it | PF2 |
| PD3 | #10, a repository inside another one | Do it | PF2 |
| PD4 | #57, diffs ignore the file's encoding | Do it | PF3 |
| PD5 | #60, a reset that keeps my changes | Do it | PF4 |
| PD6 | #61, wildcards in the branch filter | Do it | PF5 |
| PD7 | #87, selected branches first | Do it | PF6 |
| PD8 | #53, Markdown in commit details | Do it | PF10 |
| PD9 | #86, color in commit messages | **Color by type** | PF9 |
| PD10 | #8, a whole comparison in one editor | Do it | PF8 |
| PD11 | #80, a stray carriage return | Add the test | PF7 |
| PD12 | #84, avatars | **Keep them**; nothing to build | — |

PD12 also answers the question that "Upstream review, second pass" (History)
left open.

Chosen while writing the slices, and open to change by the maintainer:

- **PF1** also fixes a second cause of the same failure, found while preparing: a
  last-used repository that no longer exists. It is the same line of code.
- **PF2** skips `node_modules` by name, without a setting for more names.
- **PF3** also fixes the diff of a file whose path contains `#` or `?`. The slice
  rewrites that function anyway.
- **PF4** puts Keep between Mixed and Hard. Mixed stays the default.
- **PF5** keeps the filter a "contains" search: `*` and `?` work anywhere in it,
  and the rest of the name doesn't have to match.
- **PF6** covers the four lists where you can pick several entries: Branches,
  Authors, Tags and Remotes. The repository list keeps its tree.
- **PF8** asks first when a comparison has more than 200 files.
- **PF9** is `repository.colorCommitTypes` and colors six words: `feat`, `fix`,
  `docs`, `test`, `refactor` and `perf`. The others, `chore` among them, keep the
  normal text color.
- **PF10** is `commitDetails.formatMessage`. It uses a small formatter of our own
  and no new dependency, and leaves `*text*`, `_text_` and `__text__` alone,
  because in our own commits those are file patterns and code names.

## Slices

| ID | Work | Upstream issue | Size | Needs | State |
| --- | --- | --- | --- | --- | --- |
| PF1 | Start with any `git.path`, and without the last repository | #89 | Small | — | ready |
| PF2 | Find repositories one level down, and inside other repositories | #85, #10 | Medium | — | ready |
| PF3 | Show old file versions in the right encoding | #57 | Medium | — | ready |
| PF4 | Keep in the reset dialogs | #60 | Small | — | ready |
| PF5 | `*` and `?` in the dropdown filter | #61 | Tiny | — | ready |
| PF6 | Selected entries first in the dropdowns | #87 | Small | PF5 | ready after PF5 |
| PF7 | A test for `\r` in commit messages | #80 | Tiny | — | ready |
| PF8 | Open All Changes for a comparison | #8 | Small to medium | PF3 | ready after PF3 |
| PF9 | Color commit types | #86 | Small | — | ready |
| PF10 | Format the message in commit details | #53 | Medium | PF1 to PF9 | last |

Branch and pull request title are in each slice file. Build PF1 first. The rest
follow the order of the table, and PF10 comes last, as decided. PF2, PF3, PF4,
PF5 and PF7 can run at the same time.

## Shared files

| File | Who | Rule |
| --- | --- | --- |
| `src/extension.ts` | PF1, PF3 | PF1: the client's start and the `git.path` handler. PF3: only the provider's registration |
| `src/webview/dropdown.ts` | PF5, PF6 | One after the other |
| `src/webview/main.ts` | PF4, PF8, PF9, PF10 | PF4: `showResetCommitDialog()`. PF8: the comparison buttons. PF9: `renderCommitRow()`. PF10: the call that renders commit details. PF9 and PF10 also touch the settings code |
| `src/webview/commitDetailsView.ts` | PF8, PF10 | PF8: `renderComparisonHeader()`. PF10: `body` in `renderCommitDetailsSummary()` |
| `src/extension/messageHandler.ts` | PF8 | PF3 doesn't need it |
| Settings files (`package.json`, `package.nls*.json`, `src/config.ts`, `src/types.ts`, `webviewHtml.ts`, `global.d.ts`, `settingsGroups.ts`) | PF2, PF9, PF10 | PF2 only changes a default and its description |
| `l10n/bundle.l10n*.json`, `CHANGELOG.md`, `README.md` | several | Expect small conflicts, and merge them by hand |

## Checks

Run these with your own files:

```bash
node node_modules/@biomejs/biome/bin/biome check --config-path biome.strict.jsonc --error-on-warnings <touched .ts and .json files>
node node_modules/typescript/bin/tsc -p ./src --noEmit
node node_modules/typescript/bin/tsc -p ./src/webview --noEmit
node node_modules/typescript/bin/tsc -p ./tests --noEmit
node node_modules/vitest/vitest.mjs run --project backend <test files> --testTimeout 60000
node node_modules/vitest/vitest.mjs run --project webview <test files> --testTimeout 60000
node scripts/check-l10n.js
node docs/kb/housekeeping.mjs --check
```

- Biome doesn't check the CSS files. The tests do.
- On Windows, some tests fail on `main` already ("Windows test-suite findings").
  Compare with a run on your base before you blame your change.
- None of the slices changes the Rust engine, so its version stays.

## A new setting, for PF9 and PF10

Read "Settings reach the webview twice, and the second time is raw" (Reference)
first. Both settings are plain booleans that are off by default. Take
`repository.boldCheckedOutCommit` as the model
(`git grep boldCheckedOutCommit`). It touches:

- `package.json` and all five `package.nls*.json`: the setting, a title and a
  description
- `src/config.ts`, `src/types.ts`, `src/extension/webviewHtml.ts`,
  `src/webview/global.d.ts`
- `src/webview/main.ts`: `applyBooleanExtensionSetting()` and the config read at
  start-up
- `src/webview/settingsGroups.ts`
- `README.md`: a row in the settings table
- `tests/backend/config.test.ts`, `tests/backend/manifest.test.ts`,
  `tests/webview/webviewHtml.test.ts`, `tests/webview/telemetryConsentScreen.test.ts`,
  and every webview test that lists the whole config (about 40)

They are reading aids like that one, so they belong beside it, not under
Workflow Shortcuts. They need no telemetry of their own: changed settings are
counted already.

## Found while preparing

- **A last-used repository that is gone stops the extension.** See PF1. Not in
  any issue, ours or upstream's.
- **A `#` in a path empties the diff.** See PF3. For `src/C#/a.cs`, the address we
  give VS Code loses the commit and the repository. Tested with VS Code's own URI
  code.
- **#80 needs nothing but its test.** Five commits with `\r` in different places
  went through both backends: all five came back, with the same text.

## Integration log

Nothing yet.
