---
summary: >-
  Holiday greetings (PR #78, `feat/holiday-greetings`): a non-modal toast on
  11 holiday days a year (`src/extension/holidayGreeting.ts`), per-period
  "Never Show Again" in `globalState`, an emoji prefix per holiday, and
  seasonal tab icons — the color logo pair swapped for a festive variant
  under `resources/holidays/` through `tabIconPaths()`, designed by five
  designer subagents against a calibration contract and one review round
  (`2026-12-13`). Released in `v1.12.2`.
---

# Holiday greetings (`2026-12-13`)

**Status:** released in `v1.12.2` (`2026-12-13`). PR #78
(`feat/holiday-greetings`) landed on `main` in the maintainer's five-branch
octopus merge `8e9bd9ba`, which the 1.12.2 release review audited file by
file (every branch's sole-owned files byte-identical in the merge tree, the
seven shared files holding every branch's additions, no conflict markers).
That review also caught what the merge had carried in from PR #80: eight
SonarQube findings in `addToGitignore.ts` (one a backtracking regex on user
paths) plus one complexity finding in the engine's `status.rs`, together
failing the quality gate at 9 new violations against a limit of 5 — fixed on
`main` before the release (`8c167365`, `6186cd5d`, `68180bfa`).

## The greeting (the PR as submitted)

`src/extension/holidayGreeting.ts` shows one non-modal
`showInformationMessage` per holiday period per window, wired into
`activate()` and `openGraphView()` in `src/extension.ts`. Five windows, 11
days a year, from the local wall-clock date: Christmas Dec 24–26, New Year
Dec 31–Jan 1 (both days share `new-year:<newYear>`), Valentine's Feb 14,
Easter from Good Friday to Easter Monday (Gregorian computus, UTC day
numbers), Halloween Oct 31. "Never Show Again" stores the period key under
`holidayGreeting.suppressedPeriod` in `globalState`, so suppression expires
with the period. The module holds the standing traps inline: record the
shown key *before* awaiting the toast (VS Code purges Info toasts after 10s
without resolving the promise — no `finally` latch), and stay silent while
telemetry consent is `unset` so the toast never stacks on the consent
question.

## Seasonal tab icons and the emoji prefix (`2026-12-13` slice)

Maintainer request: fun themed icons per holiday, as separate SVG files,
shown in popups if possible — with no custom popup. A native VS Code
notification renders text only, so the toast carries one emoji per holiday
(`HOLIDAY_EMOJI` in `holidayGreeting.ts`, prefixed in code so no locale can
drop it: 🎄 🎆 💘 🥚 🎃) and the drawn artwork lives where a separate SVG
can natively appear: the tab icon.

- Ten files, `resources/holidays/webview-icon-<holiday>-<light|dark>.svg`:
  the color logo unchanged except one accent — a gold five-point star
  (Christmas), a teal party hat (New Year), the magenta branch's node as a
  red heart (Valentine's), the green branch's terminal node as a violet egg
  (Easter), and that same node as an orange jack-o'-lantern with a
  transparent carved face (Halloween). Whitelisted in `.vscodeignore`;
  `tabIcon.test.ts` fails if a pair goes missing.
- Selection stays inside `tabIconPaths()` (`src/extension/tabIcon.ts`), the
  one helper every tab shares and the shape `TAB_ICON_OWNERS`' scan pins:
  `seasonalTabIconHoliday(storage, date)` (in `holidayGreeting.ts`) returns
  the active holiday unless its period is suppressed — opting out of the
  greeting opts out of the festive icon — and ignores telemetry consent,
  because the icon is passive. `extension.ts` resolves it once at activation
  through `setSeasonalTabIconHoliday()`; the greeting's `onSuppressed`
  callback clears it for tabs opened afterwards. Only the `color` variant
  has a seasonal pair; `grey` keeps the standard icons, so the monochrome
  choice stays monochrome. Like the variant itself, the icon is read once at
  tab creation and never re-applied to a live tab.

## How the artwork was made, and its limits

Five designer subagents (one per holiday) worked from a calibration
contract reverse-engineered from the four existing icon files (48-unit
viewBox over a 24-grid `scale(2)` graph, the bird as the only light/dark
flip, baked hex fills because tab icons render as images), under the
`icon-design` and `logo-design` skills, each verifying with renders and
`svg_audit.py`. A reviewer subagent then failed two pieces, both redrawn:
Easter's first egg was narrower than the node it replaced (the green
diagonal read as ending in empty space), and the first New Year burst was
a second gold star in the same void as Christmas, indistinguishable from it
at tab size one week apart. Set-level limit, verified on renders against
`#f3f3f3`/`#252526` stand-ins rather than a live VS Code window: at a true
16px tab the motifs register as colored anomalies (the original logo is
already mushy there), and are nameable from 32–48px up; hue and position
keep the five apart at every size.

Gate for the seasonal-icons slice (`2026-12-13`, integrator-run): strict
Biome on the five touched code/test files clean, `pnpm run package` clean
(typecheck, 512-file lint, production build), `pnpm run test` and a fresh
`pnpm run test:coverage` green (3,637 passed, 60 skipped), `l10n:check`
100%, SonarQube quality gate `OK` with zero issues in every touched file,
and `vsce ls --no-dependencies` listing all ten seasonal SVGs. No engine
files changed, so the Rust arm did not run.
