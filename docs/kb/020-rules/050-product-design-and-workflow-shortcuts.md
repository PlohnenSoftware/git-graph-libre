---
summary: >-
  Standing product guidelines (maintainer, `2026-12-15`): keep default UX
  simple, obvious, predictable, and atomic for beginners; offer curated opt-in
  click-saving conveniences for experienced users in a dedicated Workflow
  Shortcuts settings section (all off by default, explicit when enabled, zero
  silent side effects); apply the four-question bar and ask contributors to
  align on an issue before opening a PR.
always_read: true
---

# Product Design and Workflow Shortcuts

**Standing rule (maintainer, `2026-12-15`).** Git Graph Libre aims to be the
best Git Graph extension for both beginners and experienced power users.
Real user feedback drives the product, while deliberate boundaries keep the
default experience simple, organized, obvious, predictable, and atomic.

## Three buckets for feature and UX requests

1. **Universal improvements (default UX, no setting needed).** Bug fixes and
   UX improvements that make the graph clearer, faster, or more consistent for
   everybody — for example, right-click worktree deletion on detached worktree
   pills (`#83`) or eliminating the full-page loading wipe after mutations
   (`#81`).
2. **Opt-in Workflow Shortcuts (dedicated Settings section, all `default: false`).**
   Curated click-saving shortcuts for experienced users who know what they are
   doing, grouped under a dedicated **Workflow Shortcuts** section in the
   Settings modal's Extension tab (alongside grouping the rest of Extension
   settings so beginners are never dropped into a flat list of 48+ toggles).
   Examples: `showPushAllTagsButton`, `showPullButton` (`#40`),
   `showSyncBranch` (sync a branch with its upstream in one click, OI2),
   optional push targets in Add Tag (`#84`), and auto-incrementing tag names
   in Add Tag (`#85`).
3. **Out of scope or parked.** Silent side effects that mutate repository state
   without explicit confirmation (`#39`, `#40`'s original auto-pull-on-fetch,
   `#68` Part 2), chrome changes that obscure diagnostic or degraded-engine
   states (`#82` as proposed; on `2026-12-22` the maintainer accepted it as a
   setting that is on by default), and parallel icon/theme systems (`#42`)
   with high ongoing visual maintenance.

## The four-question bar for a Workflow Shortcut

A click-saving idea earns a toggle in **Workflow Shortcuts** only when it meets
all four criteria:

1. **Defaults stay atomic and beginner-safe.** Every shortcut defaults to
   `false`. A user who never opens Settings sees plain, single-command dialogs
   and buttons.
2. **Still explicit when enabled.** Turning a shortcut on exposes a visible,
   confirmable control (a separate toolbar button, an editable pre-filled text
   field, or explicit unchecked remote checkboxes) — never a hidden side effect
   on a single click or double-click.
3. **Useful beyond one idiosyncratic habit.** Serves a repeatable Git workflow
   many developers share (such as tagging releases or pulling from the toolbar),
   not a bespoke layout preference.
4. **Low, clean maintenance footprint.** Composes existing backend actions and
   UI helpers cleanly without distorting core architecture, weakening quality
   gates, or creating parallel UIs to maintain.

## Telemetry feedback loop

Once-per-session changed-settings telemetry (`setting.*`, sent only when the
user opts in to telemetry and recording only that a setting differs from its
default, never its value) measures real adoption of opt-in Workflow Shortcuts
across the user base rather than relying on guesswork.

## Contributor pull requests and clean-room boundaries

- **Discuss on the issue before opening a PR (`#40`, `2026-10-30`, reaffirmed
  `2026-12-15`).** Coding agents make generating a PR fast, while review,
  clean-room checks, full gates (`ZAM` SonarQube), l10n, and long-term
  maintenance stay with the maintainer. Contributors should wait for alignment
  on an issue before opening a PR so neither side wastes effort.
- **Merging a contributor shortcut PR behind an opt-in setting.** When a clean,
  signed contributor PR implements a shortcut that belongs behind a
  `default: false` Workflow Shortcuts toggle (following the PR `#47` / `W26F`
  precedent), the maintainer may either ask for the setting in the PR or merge
  the contributor's signed commit unchanged (after AGPL license attestations
  and the full gate pass) and gate it behind the setting in an immediate
  follow-up commit.
- **Clean-room rule.** Screenshots or descriptions from post-MIT Git Graph or
  `Gxl.git-graph-3` are behavioral targets only; never read, consult, or copy
  their code, CSS, or strings (see Mission and Licensing).

## GitHub labels

Repository labels mirror the triage buckets above (alongside the standard
`bug`, `enhancement`, `documentation`, `question`, `duplicate`, `wontfix`, and
Dependabot labels):

| Label | Meaning |
| --- | --- |
| `accepted` | Triaged and approved for implementation |
| `workflow-shortcut` | Opt-in power-user shortcut (`default: false`; explicit when enabled) |
| `on-hold` | Parked in backlog (taste or UX/diagnostic tradeoff to revisit later) |
| `needs-discussion` | Align on design in the issue before opening a PR |
| `awaiting-author` | Waiting on contributor reply or PR checklist/license attestation |
