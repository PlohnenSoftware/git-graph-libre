---
summary: >-
  Closed `2026-12-16` (PR #86's commit `93dffeb7`, gated by `f74eee3e`, shipped
  in `v1.12.3`). `rbalet`, `2026-12-14`, label `enhancement`: push a tag to
  selected remotes directly from Add Tag. The default dialog stays strictly
  local; the opt-in Workflow Shortcut `dialog.addTag.showPushTargets` (`false`)
  shows unchecked remote checkboxes. GitHub lists PR #86 as closed, not merged:
  its author closed it hours before the commit reached `main`.
---

# Issue #84: push tag to remote on creation (and PR #86)

**Closed on `2026-12-16`** (PR #86's commit `93dffeb7`, gated behind an opt-in
setting by `f74eee3e`, shipped in `v1.12.3`). [Issue #84](https://github.com/PlohnenSoftware/git-graph-libre/issues/84),
`feat(tag): push to remote`, opened `2026-12-14` by `rbalet`, label
`enhancement`. Accompanied by [PR #86](https://github.com/PlohnenSoftware/git-graph-libre/pull/86),
`feat(tags): push to selected remotes when creating a tag`, opened 17 minutes
later by `rbalet` (commit `93dffeb7`, `Closes PlohnenSoftware/git-graph-libre#84`,
`Co-Authored-By: Codex <codex@openai.com>`). **Decision (maintainer,
`2026-12-15`): adopt as an opt-in Workflow Shortcut (`default: false`, under the
new Workflow Shortcuts settings section, per Product Design and Workflow
Shortcuts).**

## The request

"Enable direct push to remote on tag creation. Problem it solves: Spare one
click."

The attached screenshot (`498x269`) shows another Git Graph extension's
"Add tag to commit …" dialog with a checked `"Push to remote:"` checkbox
pointed to by a red arrow.

**Clean-room note.** The screenshot is from post-MIT Git Graph /
`Gxl.git-graph-3` (circled `(i)` info icons, pill buttons, shared source image
with `#85`). Treat it strictly as a behavioral target; never read or copy
code, CSS, or strings from that lineage.

## The thread

- No comments on `#84`.
- Comment on PR `#86` (`rbalet`, `2026-12-14`): *"@zamkorus Please, let me know
  if such PR are welcomed or how you'd like me to help."*
- Reply on PR `#86` (`zamkorus`, `2026-12-15`): pull requests are welcome, but
  wait for alignment on the issue first; the push targets go behind an opt-in
  Workflow Shortcuts setting; please tick the two open license boxes.
- `rbalet` (`2026-12-16`) ticked both boxes at `13:47Z` and closed the pull
  request at `13:48Z`: *"I'm closing my PR at the moment, as I believe you have
  already good ideas of where you'd like to go"*.

## How it landed (`2026-12-16`)

The commit was merged unchanged (`a6014436`), after its author had confirmed
all three license boxes, and `f74eee3e` put it behind
`git-graph-libre.dialog.addTag.showPushTargets` (`false`). The pull request was
already closed by then, and GitHub still lists it as closed, not merged, although
the commit is on `main` and in `v1.12.3`. The commit's own `Closes` line closed
the issue.

## Checked facts (`210aca0c`, `2026-12-15`)

- `showAddTagDialog()` (`src/webview/main.ts:4664`–`:4705`) creates tags
  strictly locally (`Name`, `Type`, optional `Message` / lightweight note),
  matching `showCreateBranchDialog()` (`:4706`–`:4726`), which also has no
  remote push checkboxes.
- `Push Tag…` and toolbar **Push All Tags** (`pushAllTags`, BUG-2) already
  handle pushing tags with full options (`force` / `--force-with-lease`,
  `--no-verify`).
- **PR `#86` audit (`93dffeb7`):**
  - *Strengths:* Reuses `remoteCheckboxInputs(remoteNames, null)` with all
    remotes unchecked by default (hidden when there are no remotes); fixes a
    real pre-existing HTML-escaping bug in `remoteCheckboxInputs()`
    (`src/webview/main.ts:6460`, replacing `remote` with
    `() => escapeHtml(remote)`, since `renderDialogCheckboxInput()` interpolates
    `input.name` unescaped at `:10520`); reuses `pushTag()` (`mode: "normal"`,
    `noVerify: false`) without modifying `src/backend/actions/tag.ts`; stops on
    local creation error; on push failure keeps the local tag, refreshes, and
    shows `"Unable to Push Tag"`; derives checkbox positions by input type;
    keeps Reflog recovery local; adds solid tests in
    `tests/webview/messageHandler.test.ts` and `tests/webview/rendering.test.ts`;
    all touched source files already carry `SPDX-License-Identifier` headers;
    `rbalet` is already credited in `NOTICE.md` and `src/webview/contributors.ts`.
  - *Blockers before merge:*
    1. **Unchecked AGPL attestations:** Both contributor license checkboxes in
       PR `#86`'s body were left unchecked by Codex for `rbalet` to confirm.
    2. **Full gate + SonarQube `ZAM` pending:** Contributor's macOS run lacked
       `sonar-scanner`/Rust and had 2 test failures (`repositoryProbe.test.ts:172`
       and timeouts). The checked-out PR tree must pass the full local gate and
       SonarQube `OK`.
  - *Minor notes:* `showActionRunningDialog(l10n.pushingTag)` appears while
    `addTag` is still running (e.g., during GPG tag signing); PR `#86` adds a
    bespoke `addTag` handler outside `registerAction()` (`runAction()` helper +
    `pushError` union branch on `ActionResponse`) and updates
    `docs/kb/040-reference/040-telemetry.md`.

## Maintainer decision and integration plan (`2026-12-15`)

- **Default UX stays strictly local:** Keeping the default **Add Tag** dialog
  local preserves beginner simplicity and symmetry with **Create Branch**.
- **Opt-in Workflow Shortcut (`default: false`):** Expose PR `#86`'s remote
  checkboxes inside **Add Tag** only when the user enables the opt-in setting
  (e.g. `git-graph-libre.dialog.addTag.showPushTargets`, default `false`) under
  the **Workflow Shortcuts** section of Extension settings. Even when enabled,
  remote checkboxes remain unchecked by default so nothing pushes accidentally.
- **Landing path (following the PR `#47` / `W26F` precedent):**
  1. Reply to `rbalet` welcoming the contribution, asking them to tick the two
     AGPL attestations on PR `#86` and to align on issues before opening future
     PRs.
  2. Once attested and gated `OK` (including SonarQube `ZAM`), either merge PR
     `#86` unchanged (plain merge commit per Closing issues from commits) and
     gate it behind the opt-in Workflow Shortcuts setting in the immediate
     follow-up commit, or have the setting added on the PR branch first.
  3. Move this subsection to History once `#84` closes, and update `CHANGELOG.md`
     and `README.md` to reflect the opt-in setting.
