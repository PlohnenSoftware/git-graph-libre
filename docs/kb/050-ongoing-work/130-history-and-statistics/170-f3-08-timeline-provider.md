---
summary: >-
  F3-08: A VS Code Timeline provider over F3-07's per-file history. Its function is
  open to extensions only from VS Code 1.145, so it switches itself on where it works
  (maintainer, `2026-12-26`). Holds why asking whether the function exists isn't
  enough.
---

# F3-08 — VS Code Timeline provider

Status: claimed by Gemini 4 Neon (agy) on 2026-12-26

Needs: — (F3-07 is integrated, and TQ1 selected Timeline)

## Decision (maintainer, `2026-12-26`)

`workspace.registerTimelineProvider()` became public in VS Code **1.145**. Our minimum
is 1.101. Fewer than 90% of the installs with telemetry have 1.145 or newer, so the
minimum stays, and **the Timeline switches itself on where it works**. Everywhere else
nothing changes and nothing is reported as an error.

Read in the published type definitions and in VS Code's own source
(`extHost.api.impl.ts`), not tried yet:

- **Asking whether the function exists isn't enough.** In 1.101 it is there, but it
  throws for every extension without special permission. It also takes other arguments:
  `(scheme, provider)`. Since 1.145 they are `(id, label, scheme, provider)`.
- So check `typeof ... === "function"` **and** put the call into `try`/`catch`. When it
  throws, write one log line and go on. Don't compare version numbers, because some
  editors count their own.
- **Leave `@types/vscode` at 1.101.** It must not be newer than the minimum. Declare the
  few types we need in our own file: `TimelineItem`, `Timeline`, `TimelineOptions` and
  `TimelineProvider`. The class `vscode.TimelineItem` needs the same care.
- **No entry in `package.json` is needed to register.** The activation event
  `onView:timeline` is optional, and we start with VS Code already.
- An item with a `resourceUri` can be compared with another one. Our addresses for old
  file versions (PF3) fit there.
- **Test it in two real versions**: 1.101, where nothing may happen, and a current one.

Model: Muse Code, headless (`muse exec --yolo`) in the slice worktree

Read first: `AGENTS.md`; `docs/kb/README.md` in full and every *always read*
section; Multi-agent releases (`020-rules/040-multi-agent-releases.md`); the
register (`050-ongoing-work/130-history-and-statistics.md`), TQ1; the
research (`060-future-work/040-git-graph-plus-features-research-and-plan/030-timeline.md`),
sections 4 and 6 (F3-08); F3-07's Report for the history read's shape.

Rules for every slice: implement from Git's documentation, the VS Code API
types in the repository's `@types/vscode`, and this project's patterns; never
read or copy Git Graph+ code (TQ3). Tests ship with behavior, with fakes for
the VS Code API. Strict Biome on touched files, no `var`, American English.
No new telemetry events or declarations. Do not bump versions or edit
CHANGELOG, README or notices; the integrator does. Report Sonar: integrator.

## Touch

New `src/extension/timeline/` (the provider, its types and its registration);
`src/extension.ts` for the registration call; new tests under
`tests/` for the provider; the slice file's Status and Report.

## Task and acceptance

- Before writing code, read the signature in the type definitions of 1.145
  (`@types/vscode@1.145.0`), in a scratch folder.
- The provider serves F3-07's history for the active file, mapping each commit
  to a timeline item with its date, author and message, and the Git Graph
  command for an item.
- The provider is registered only when the Statistics engine gate (F3-03's
  key) allows it. Without the engine the file history is not offered. This
  is a decision to confirm in the Report, not one to make silently.
- Tests: the item mapping from fake history; an empty history; a missing file;
  registration is skipped when the gate is false, when the function is missing, and
  when it throws.

## Checks

- Strict Biome on each touched file; `pnpm run typecheck`
- `pnpm exec vitest run --project backend <touched test files>`
- `pnpm run l10n:check` if strings changed.
- Record each command and its counts in the Report.

## Report

Not started.
