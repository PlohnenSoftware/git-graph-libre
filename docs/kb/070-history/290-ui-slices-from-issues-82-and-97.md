---
summary: >-
  Released in `v1.12.4` (`2026-12-23`), integrated the day before
  (`21728d25`): four small UI slices by headless agents, each handed off by its
  own pull request. UI1: the worktree segment in the branch's color (#97). UI2:
  no flicker on scroll (#82). UI3: a setting that hides the status strip and
  shows its content in Settings (#82). UI4: staging arrows that point left and
  right. Holds the maintainer's decisions, the agent choice, the workspace and
  check commands on Windows, who edits which shared file, the order of
  integration, and the log.
---

# UI slices from issues #82 and #97, and the staging arrows (`2026-12-22`)

Status: released in `v1.12.4` (`2026-12-23`). All four were integrated on
`2026-12-22`, in the maintainer's merge `21728d25`. The maintainer pushed `main`
the same evening, so GitHub marked the pull requests merged and closed `#82` and
`#97`. Each slice file carries its own report.

Multi-agent releases (Rules) applies, including the hand-off by pull request.
The background is in Issue #82 and Issue #97 (History, Closed GitHub issues and
their threads).

## What differs from Multi-agent releases

- **Base and target.** There is no integration branch. Every slice branch
  starts from the `main` commit that adds this register, and every pull request
  targets `main`. Until the maintainer pushes `main`, each pull request also
  lists the knowledge base commits below yours. Say so in the description, and
  don't try to remove them.
- **Agent.** The maintainer chose headless `agy` (`2026-12-22`). It runs the
  model set in its own settings, Gemini 4 Neon (Extra High). Sign your commits
  `Co-Authored-By: Gemini 4 Neon (agy) <noreply@google.com>`, as earlier slices
  did.
- **Worktrees** are `C:/Users/msi/Desktop/.ggl-wt/ggl-ui1` to `ggl-ui4`. Their
  `node_modules` is a junction to the main checkout's, so **never run `pnpm`
  in them**: not `pnpm install`, `pnpm add`, `pnpm run` or `pnpm exec`. It could
  reinstall the shared packages. Call the tools with `node`, as under Checks.
  This replaces the `pnpm install` step of the protocol's Workspace section.
- **Don't fetch and don't rebase.** All worktrees share one repository. The
  base doesn't move while you work.
- **`CHANGELOG.md` belongs to the integrator.** Four entries on the same line
  would conflict. Propose yours in the pull request, under a heading
  "Changelog entry", and leave the template's changelog box unticked.
- **Knowledge base.** Edit only the files in your *Touch* list, and never a
  `summary:`. That keeps the generated index, `docs/kb/README.md`, unchanged.
- **License boxes.** They are the contributor's own statement, and these pull
  requests go out under the maintainer's account. Leave them unticked and write
  that they are for the maintainer. State the facts they need: that you worked
  only from this repository and its knowledge base, or what else you used.

## Decisions (maintainer, `2026-12-22`)

| ID | Decision | Slice |
| --- | --- | --- |
| UD1 | `#97`: use the lane color with a 1px divider, form (a) of the memo | UI1 |
| UD2 | `#82`, flicker: let the status strip and the stash list scroll out of view, option A of the memo | UI2 |
| UD3 | `#82`, request: a setting that hides the status strip, **on by default**. When it is off, Settings shows status and version. The component details are shown there as part of the Settings popup, not as a popup of their own, and the hidden menu is lost | UI3 |
| UD4 | `#82`: no strip at the bottom, "i dont like 2 status bars on lower part" | — |
| UD5 | The arrows for staging and unstaging point left and right, not up and down | UI4 |
| UD6 | `#42` (lighter icons) stays on hold. No slice touches the ref badge icons | — |

Chosen while writing the slices, and open to change by the maintainer:

- The setting is `git-graph-libre.showStatusStrip`, titled "Show Status Strip".
  "Status strip" is what the changelog calls it. "Status bar" would read like
  VS Code's own, which already has the setting `showStatusBarItem`.
- Settings shows the status at the top of the **Extension** tab. The setting
  itself is on that tab, so whoever turns it off sees at once where the status
  went.
- Each staging arrow points at the pane the file moves to. The panes always sit
  side by side, Staged on the left.

## Slices

| ID | Work | Issue | Branch | Pull request title | State |
| --- | --- | --- | --- | --- | --- |
| UI1 | Worktree segment in the branch's color | completes `#97` | `fix/issue-97-worktree-segment-color` | `fix(refs): show the worktree segment in the branch's color (#97)` | #105 at `058fbe47`, integrated `21728d25` |
| UI2 | No flicker on scroll | part of `#82` | `fix/issue-82-scroll-flicker` | `fix(webview): stop the graph from flickering while scrolling (#82)` | #107 at `47be5069`, integrated `21728d25` |
| UI3 | Setting that hides the status strip | completes `#82` | `feat/issue-82-status-strip-setting` | `feat(settings): add a setting to hide the status strip and show its content in Settings (#82)` | #104 at `6d674130`, integrated `21728d25` |
| UI4 | Staging arrows left and right | none | `fix/staging-arrows-left-right` | `fix(staging): point the stage and unstage arrows left and right` | #106 at `6226ce66`, integrated `21728d25` |

No slice needs another, so all four run at the same time from one base.

## Shared files

| File | UI1 | UI2 | UI3 |
| --- | --- | --- | --- |
| `tests/webview/tableStyles.test.ts` | only the W11 test (`:181`–`:197`) | only `:26`–`:40` and `:261`–`:283` | not at all |
| `media/toolbar.css` | not at all | the folding rules and the comments about folding | one new rule, directly after `.statusVersion` |
| `src/webview/main.ts` | not at all | only `observeWebviewScroll()` to `getStickyOverlayHeight()` (`:8829`–`:8861`) and the comment at `:7977` | everything about the setting, nothing in UI2's range |
| `src/webview/componentStatus.ts` | not at all | only the comment above `ensurePopup()` | the code |
| Webview UI Styling Guide | not at all | only the end of the bullet "Status strip states" | one new bullet directly above that one |

UI4 shares no file with the others.

**What UI2 and UI3 agree on.** `#statusStrip` always stays in the document and
keeps being updated, because other code reads its state. UI3 hides it with the
`hidden` attribute and `display: none`, so its `offsetHeight` is 0. UI2 has to
work with that: a hidden strip adds no height, and it is never pinned.

## Checks

Run these in your worktree, with your own files. All of them pass on the base.

```bash
node node_modules/@biomejs/biome/bin/biome check --config-path biome.strict.jsonc --error-on-warnings <touched .ts and .json files>
node node_modules/typescript/bin/tsc -p ./src --noEmit
node node_modules/typescript/bin/tsc -p ./src/webview --noEmit
node node_modules/typescript/bin/tsc -p ./tests --noEmit
node node_modules/vitest/vitest.mjs run --project webview <test files> --testTimeout 60000
node node_modules/vitest/vitest.mjs run --project backend <test files> --testTimeout 60000
node scripts/check-l10n.js
node docs/kb/housekeeping.mjs --check
```

- Biome does not check the CSS files. The tests do.
- Don't run the whole test suite. 61 tests are known to fail on Windows
  (Windows test-suite findings), and four full runs at once would overload the
  machine. The integrator runs it.
- You can't measure scrolling without a browser. The integrator does that, on
  your branch.

## Commits and pull request

```text
fix(refs): paint the worktree segment in the lane color (UI1)

<why, and what was checked>

Refs PlohnenSoftware/git-graph-libre#97
PR PlohnenSoftware/git-graph-libre#<your pull request>

Co-Authored-By: Gemini 4 Neon (agy) <noreply@google.com>
```

Open the pull request right after the claim commit:

```bash
git push -u origin <branch>
gh pr create --draft --base main --head <branch> --title "<title from the table>" --body-file <file outside the repository>
```

When the report is pushed, update the description with `gh pr edit --body-file`
and run `gh pr ready`.

## Integration

Order: UI1, UI4, UI2, UI3. UI3 comes last because its pull request closes
`#82`, which UI2 is a part of. The integrator checks each pull request against
the protocol, runs the full gate on the combined result, measures UI2 in a real
browser, collects the four changelog entries, and reports to the maintainer,
who merges.

To check by hand in VS Code before the release:

- scroll with and without stashes, with a rebase banner, with the find row
  open, and with commit details open;
- move keyboard focus into the stash list while scrolled;
- turn the status strip off and on in Settings, with the Rust engine running
  and with `backend` set to `git-cli`.

## Found while preparing, in no slice

Both wait for the maintainer, and the Near-Term Work Order lists them.

- **The Staged tree shows list bullets.** In the folder tree, the Staged pane
  draws `•`, `○` and `■` in front of folders and indents them further than the
  Unstaged pane does. The rules that reset the lists
  (`#commitDetailsFilesBody ul` and the three after it,
  `media/commit-details.css:289`–`:308`) name only the Unstaged pane's
  container. It shows in the maintainer's screenshot of `2026-12-22`.
- **"Rebase and merge" is turned off on GitHub.** Branch and release policy and
  Closing issues from commits tell us to land pull requests with it, but the
  repository now allows merge commits only (`allow_rebase_merge: false`, read
  with `gh api` on `2026-12-22`). Either the setting or the two sections should
  change.

## Integration log

- `2026-12-22` — **UI1, UI2, UI3 and UI4 integrated** (`21728d25`, one signed
  merge by the maintainer). Every slice commit is `G` and
  names its pull request, except each branch's claim commit, which came before
  the pull request existed. All changed files are inside the *Touch* lists. The
  same merge brought three Dependabot updates: gix and gix-hash from `9966038`
  to `3a268c2` (#103, #98) and `@vscode/test-cli` `0.0.16` (#100). Agents:
  headless `agy` with Gemini 4 Neon (Extra High), one per slice, all four at
  once. UI2 needed a second pass, because the integrator's browser check found
  that commit details opened while scrolled landed too low, and were cut off
  with 3 or more stashes. The correction also covers an older case that 1.12.3
  has: details opened from the top of the page with stashes.
- `2026-12-22` — **The four together in a real browser**, all as asked:
  scrolling with 0, 3 and 15 stashes, with the strip on, off and switched while
  scrolled; busy and failed states; the status section in Settings; the lane
  colors in four themes; the staging arrows.
- `2026-12-22` — **Gate on the result**, with the versions raised to 1.12.4 and
  engine `2.0.1`: strict Biome clean on the 11 touched files, `pnpm run package`,
  `l10n:check` and `kb:check` OK, `engine:fmt`, `engine:check` and `engine:lint`
  clean. Full suite with coverage on Windows: 3,789 passed, 34 failed, 72
  skipped in 270 files, 93.61 % of lines. 33 of the 34 are known Windows
  failures and the other one depends on the clock; none comes from the slices or
  from gix ("Windows test-suite findings"). Engine tests: 360 passed, the 8
  known Windows failures. Engine `2.0.1` answers every call as the shipped
  `2.0.0` does ("Benchmarking two engine builds"). SonarQube: **`OK`** twice, at
  1.12.3 for the slices (task `e0f0eae8-2376-461c-b920-f5bf42f1c58f`, new
  coverage 94.9 %, 0 new violations) and at 1.12.4 for the tree as committed
  (task `0a0bd6c0-0dd8-43a4-92ca-07dd7186f9c0`, new coverage 100 %, 0 new
  violations).
- `2026-12-23` — **Released as 1.12.4, after a check in a real VS Code.** The
  packaged VSIX ran in VS Code 1.151.1 with a throwaway profile, driven over the
  DevTools port. Scrolled with 3 stashes, with commit details open, with the
  find row open and with a stopped rebase; the strip switched off and on in
  Settings, with the Rust engine and with `backend` set to `git-cli`. No gesture
  jumped back or lost distance. The same measurement on the published 1.12.3
  shows 4 jumps back per gesture and up to a third of the distance lost. This
  covers the list under Integration, except for keyboard focus in the stash
  list, which was only checked in a browser. Full suite: 3,790 passed, 33 failed
  (all known on Windows), 72 skipped.
- `2026-12-23` — **gix moved to `1535906` before publishing**, after that check
  ("Near-Term Work Order"). No slice was touched. Gate again: full suite with
  coverage 3,790 passed, 33 failed (the same ones), 72 skipped in 270 files,
  93.61 % of lines; engine tests 361 passed and the 8 known Windows failures;
  SonarQube **`OK`** (task `1a0d2afe-5730-4900-bd65-5ff9994a61cc`).
