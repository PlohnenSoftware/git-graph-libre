---
summary: >-
  Audit (`2026-12-24`) of all three open pull requests on
  `PlohnenSoftware/git-graph-libre` (`#112`, `#113`, `#115`, all by first-time
  contributor `sznorbert07` on `main` `78474f81`): comparison table with
  licensing, clean-room, non-malicious code, and signature checks; merge
  recommendations (`#112` and `#115` ready to merge with a minor shared-file
  conflict; `#113` must not be merged as written because it breaks on Git
  2.56+ where broken gitfiles print a newer error message); attribution
  checklist for merging a first-time AGPL contributor.
---

# Open pull requests review (`2026-12-24`)

**Outcome (`2026-12-24`):** all three were merged and ship in 1.13.0, `#113` with
the fix to `repositoryProbe.ts` that this review asked for. The review below is
as written before that.

Every open pull request on `PlohnenSoftware/git-graph-libre` was audited on
`2026-12-24` via `gh pr list --state open`, `gh pr view`, `gh pr diff`, and
the GitHub commits/reviews APIs against `main` at `78474f81` (v1.12.5). Three
pull requests are open, all submitted on `2026-12-23` by first-time outside
contributor Norbert Székely (`sznorbert07`, fork `sznorbert07/git-graph-libre`,
single SSH-signed commit each, rebased cleanly onto `78474f81`). Each pull
request has its own detailed subsection below.

## Comparison table

| PR | Title | Issue | Files / Diff | Commit signature | Licensing & clean-room | Non-malicious code | Worth incorporating? |
| --- | --- | --- | --- | --- | --- | --- | --- |
| [#112](https://github.com/PlohnenSoftware/git-graph-libre/pull/112) | `fix(table): keep column widths when details open with hidden columns` | Closes [#111](https://github.com/PlohnenSoftware/git-graph-libre/issues/111) | 8 files (`+304/−7`) | SSH `valid` (`verified: true`, `844aa37f`) | **Pass** — All 3 AGPL/original-work boxes ticked; clean-room DOM math; exact SPDX headers on all touched files (`AGPL-3.0-or-later AND MIT` on `commitDetailsView.ts`, `AGPL-3.0-or-later` on tests) | **Yes (clean)** — Pure DOM `colspan` arithmetic + unit tests; 0 control/bidi/non-ASCII chars; no network, shell, eval, or unsafe HTML interpolation | **Yes — Merge** (high-value default-config bug fix; run maintainer full gate + SonarQube `ZAM` first) |
| [#113](https://github.com/PlohnenSoftware/git-graph-libre/pull/113) | `test(probe): expect Git, not the engine, to answer for a broken gitfile` | None | 1 file (`+22/−7`) | SSH `valid` (`verified: true`, `a5f98ebc`) | **Pass** — All 3 AGPL/original-work boxes ticked; original test code; touched file already carries `SPDX-License-Identifier: AGPL-3.0-or-later` | **Yes (clean)** — Test-only assertions on local `tmpdir` fixture; 0 control/bidi/non-ASCII chars; no network, shell injection, or external side effects | **No as-is — Request changes** (**breaks on Git 2.56.1!** Real cross-version bug exposed in `repositoryProbe.ts`; fix `repositoryProbe.ts` + cross-version assertion and keep the new Git-missing test) |
| [#115](https://github.com/PlohnenSoftware/git-graph-libre/pull/115) | `fix(toolbar): close the gap between the toolbar and the column headers` | Closes [#114](https://github.com/PlohnenSoftware/git-graph-libre/issues/114) | 4 files (`+66/−25`) | SSH `valid` (`verified: true`, `af6e9359`) | **Pass** — All 3 AGPL/original-work boxes ticked; clean-room DOM geometry fix; all touched source/test files already carry accurate SPDX headers | **Yes (clean)** — Pure `getBoundingClientRect()` sticky offset math + unit tests; 0 control/bidi/non-ASCII chars; no network, shell, eval, or unsafe DOM sinks | **Yes — Merge** (real fractional-DPI visual bug fix; resolve small conflict with `#112` on `CHANGELOG.md` and UI styling guide; optional follow-up for double reflow in `publishTopBarHeight()`) |

## Cross-PR interactions and merge checklist

1. **Shared-file conflict between `#112` and `#115`.** Both add a bullet right
   under `## [Unreleased]` in `CHANGELOG.md` and a rule right after the sticky
   header bullet in `docs/kb/040-reference/030-webview-ui-styling-guide.md`.
   Merge `#112` first (or `#115` first), then rebase the second PR (or apply
   the maintainer resolution) keeping **both** changelog entries and **both**
   styling-guide bullets, as `#115` notes.
2. **Merge button reminder.** Per Branch and release policy and Closing issues
   from commits, both `#112` (`Closes PlohnenSoftware/git-graph-libre#111`) and
   `#115` (`Closes PlohnenSoftware/git-graph-libre#114`) are single signed
   commits cleanly based on `main` (`78474f81`). Landing them via **Rebase and
   merge** (once enabled on GitHub, noted open in Near-Term Work Order) or a
   plain merge commit preserves the contributor's commit signatures and closing
   lines.
3. **Full gate before landing.** `sznorbert07` ran `pnpm run package`
   (typecheck + lint + bundle), strict Biome, `l10n:check`, `kb:check`, and
   Vitest, but could not run SonarQube (`ZAM`) and did not test `#112` or
   `#115` live in VS Code (tested in headless Chrome instead). The maintainer
   should run the full local gate including `pnpm run test:coverage` and
   `pnpm run sonar:scan` (`ZAM` `OK`), plus a quick manual check in VS Code.
4. **First-time AGPL contributor attribution.** Once the first PR from
   `sznorbert07` is merged, credit **Norbert Székely (`sznorbert07`)** in:
   - `NOTICE.md` under *Contributors to the AGPL-licensed work* (never in
     `LICENSE.mit`, per Mission and `NOTICE.md`);
   - `src/webview/contributors.ts` (Git Graph Libre era roster);
   - `package.json` (`contributors` array);
   - `CHANGELOG.md` (credit `@sznorbert07` in the release that ships the fixes).
5. **Security & non-malicious code verification method.** Every line of all
   three diffs (`pr-112.diff`, `pr-113.diff`, `pr-115.diff`) was read manually
   and scanned programmatically for hidden control characters (`< 0x20`, `0x7F`),
   Unicode bidirectional overrides (`U+202A`–`U+202E`, `U+2066`–`U+2069`),
   zero-width/BOM characters (`U+200B`–`U+200F`, `U+FEFF`), and any non-ASCII
   characters. All three diffs had `0` suspicious characters and `0` non-ASCII
   characters, touched no `package.json` scripts, CI workflows, Rust code, or
   extension-host process/network paths, and introduced no unsafe HTML sinks,
   dynamic code evaluation, or filesystem escapes.

## Subsections

- [PR #112 — Keep column widths when details open with hidden columns](150-open-pull-requests-review/010-pr-112-details-colspan.md)
- [PR #113 — Expect Git, not the engine, to answer for a broken gitfile](150-open-pull-requests-review/020-pr-113-broken-gitfile-probe.md)
- [PR #115 — Close the gap between the toolbar and the column headers](150-open-pull-requests-review/030-pr-115-sticky-header-gap.md)
