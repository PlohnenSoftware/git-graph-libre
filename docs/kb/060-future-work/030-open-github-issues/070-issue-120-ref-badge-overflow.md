---
summary: >-
  Detailed memorandum (`2026-12-25`, checked against `main` `639d41c7`) on open
  GitHub issue `#120`: when ref badges overflow the Description column, the
  commit message disappears and the empty area ignores clicks. Records the full
  issue thread, the approved design (3-value overflow mode setting with `+N`
  collapse, hybrid `Off` mode, and off-by-default Option D to hide redundant
  remote `HEAD` badges), exact code facts and hidden traps (popover losing
  `--git-graph-color` and `closest("tr.commit")`, remote `HEAD` `symref` missing
  from both backends and the engine-version implication, `patchTagCells()` async
  re-measurement, `Off`-mode hybrid CSS reality, `ResizeObserver` and layout
  thrashing), proposed setting/UI/PR details, open decisions D1–D13 to settle
  before implementation, and the review/verification checklist. Option B is
  merged into local `main` for 1.15.1 (`2026-12-29`, not pushed) with the
  recommended defaults; Option D is still to do.
---

# Issue #120: ref badges that don't fit hide the commit message and block clicks

**Open, accepted.** [Issue #120](https://github.com/PlohnenSoftware/git-graph-libre/issues/120),
"fix(graph): commit message disappears and the row stops responding to clicks
when ref badges don't fit", opened `2026-12-24` by `sznorbert07` (Norbert
Székely), labels `bug`, `enhancement`, `accepted`. Checked against `main` at
`639d41c7` on `2026-12-25`. Fits under Phase 1 follow-up (table/ref-badge UX)
and Bucket 1 (universal bug fix and readability improvement) of Product Design
and Workflow Shortcuts; Option D is an off-by-default display preference (not a
click-saving Workflow Shortcut).

**Owner:** `sznorbert07` confirmed on `2026-12-24` that they will build it
after the holidays, in either one pull request (B + D) or two smaller pull
requests (B first, then D). No code has been changed on `main`.

## Status (`2026-12-29`): Option B merged locally for 1.15.1, not pushed

`sznorbert07` started from `main` `dabf8987` on `fix/ref-badge-overflow`: the
first of two pull requests (D13), which carries `Refs`. Option D follows in the
second one, which carries `Closes`.

**Where it is.** `src/refBadgeOverflowMode.ts` (the three modes and the parser
that boot and the raw echo share), `src/webview/refBadgeFit.ts` (which badges
fit; pure), `src/webview/refBadgeLayout.ts` (measuring, hiding, "+N" and "…"),
`src/webview/refBadgePopover.ts` (the list), and the end of `media/refs.css`.

**Open details, built with the recommended defaults.** All of them can still
change in review; D3 and D7 are the ones to look at.

- D1: `repository.refBadgeOverflow`, as proposed.
- D3: both "+N" modes keep `min(140px, max(72px, 30% of the column))` for the
  message, or its full width if that is less.
- D4 and D5: worktree HEADs come before tags, and a group is one badge.
- D7 (`sznorbert07`, `2026-12-28`): the first badge always stays, because it
  says the most about the commit: the most important one in `prioritized`, the
  leading one otherwise. It may take the message's room, and only when it is
  wider than that too is its name cut with "…"; no other badge is ever cut. In a
  group, the remotes give way before the name. The
  first badge that doesn't fit ends the search, so a short tag never stays while
  a longer branch is hidden.
- D8 to D12: as recommended. D9's "…" has a tooltip and no listener.

**What the browser showed.**

- Rendered with the real bundle in headless Chromium at 250, 300 and 420px, in
  dark, light and high contrast, in all three modes.
- `getBoundingClientRect()` gives the full width of a message that
  `text-overflow` cuts, so one measurement per render is enough. A resize reads
  one cell and changes only rows whose badges change. At 2,000 rows a resize
  step takes as long as without the feature (median 49 ms against 48 ms).
- `ELLIPSIS` in `src/webview/utils/git.ts` is an HTML entity. It shows as
  `&#8230;` when set through `textContent`.

- At a fractional zoom a 1px border is thinner than 1px (0.8px at 125%), so a
  badge with a fixed border-box height stands out by a device pixel. Emulated
  device scaling doesn't show this; `--force-device-scale-factor` does.

## The problem

When a commit's ref badges do not fit inside the Description column:

1. The first badge that does not fit disappears and is replaced by `…`, along
   with every subsequent badge and the **entire commit message**.
2. Clicking the empty space to the right of `…` does nothing instead of opening
   commit details. (Right-clicking or double-clicking that area still targets
   the clipped badge, because the hit box of that hidden inline-block/inline-flex
   badge still owns the space.)

Repro from the issue (commit `78474f81` with `main`, `origin/main`,
`origin/HEAD`, and signed tag `v1.12.5`): narrow the Description column to
~300px and click the blank region to the right of `…`. Clicking the Date,
Author, or Commit columns still opens commit details.

Environment reported: VS Code `1.151.1`, Git Graph Libre `1.12.5`, Windows with
WSL2.

## Thread and decision history (`2026-12-24`)

Options originally proposed by `sznorbert07` (with mockups at 250px, 300px, and
420px):

- **A:** Shrink badges while keeping a minimum message width and full-size
  current branch.
- **B:** Collapse badges that do not fit into a `+N` badge whose popover lists
  them with full context menu and double-click checkout.
- **C:** Only fix the click hit box; leave the badge and message hidden.
- **D:** Hide a remote's `HEAD` badge when the branch it points to is already
  shown on the same commit.
- **B + D:** Both together.

Chronology of comments:

1. **`zamkorus` (`2026-12-24T01:30Z`):** Drop A and C; implement both B (on by
   default) and D (off by default) with separate extension settings.
2. **`sznorbert07` (`2026-12-24T01:47Z`):** Asked whether B turned off could
   clip badges at the edge so the start of the message stays visible and
   clickable (no `+N`).
3. **`zamkorus` (`2026-12-24T02:03Z`, edited):** Noted that the `…` and empty
   area actually route clicks/right-clicks/double-clicks to the hidden badge,
   and momentarily argued for C when B is off (mixed phrasing with "wrapping"
   for the default).
4. **`sznorbert07` (`2026-12-24T02:23Z`):** Asked three clarifying questions:
   (1) B on by default? (2) B off as blank + click fix (C), or hybrid
   ``main|fork` `fork/HEAD` `…` `docs(chan…``? (3) D still a separate
   off-by-default setting?
5. **`zamkorus` (`2026-12-24T02:44Z`, final approved spec):**
   - **Option B (`+N` collapse) as a single 3-value enum setting:**
     - **Prioritized (default):** collapse overflowing badges into `+N` while
       preserving room for the commit message, keeping the most important
       badges visible first: checked-out branch → local branches → remote
       branches → tags / worktree HEADs.
     - **In order (left-to-right):** same `+N` collapse, keeping leading badges
       in their existing order and collapsing trailing ones.
     - **Off:** disables `+N` collapse and uses the hybrid mode below.
     - Clicking `+N` (and `Enter` / `Space`) opens a popover listing the
       collapsed badges with their normal context menu and double-click
       checkout, plus a hover tooltip and `Escape` / outside-click dismissal.
   - **When Option B is Off (hybrid):**
     - Fitting badges stay completely uncut and uncollapsed; the blank space
       after `…` shows the start of the commit message
       (``main|fork` `fork/HEAD` `…` `docs(chan…``).
     - `…` stays non-interactive (no `+N` popover in this mode; an optional
       hover tooltip naming the hidden refs is fine).
     - Clicks on `…` or on the message pass through to open commit details.
   - **Option D:** a separate boolean setting, **off by default**, that hides a
     remote's `HEAD` badge only when the branch it points to is visibly shown
     on that same commit.
   - **PR scope:** either one PR with both B and D, or two smaller PRs (B
     first, then D).
6. **`sznorbert07` (`2026-12-24T11:00Z`):** Accepted the breakdown and said
   they will work on it after the holidays.

## Related issues and records

- **Parent fork (`asispts/neo-git-graph`) issue #64 (closed):** same root bug.
  Upstream commit `8a63e399` capped badges at half the column (like Option A,
  which the maintainer declined). Nothing to port. See Parent fork issues
  (`2026-12-24`).
- **Issue #42 (open, on hold):** lighter ref badge icons. Both touch
  `media/refs.css`, so keep any `+N` styling consistent with existing badge
  metrics and tokens without redesigning existing badges.
- **Issue #97 (closed, `v1.12.4`):** worktree segment in lane color. Branches
  held by another worktree now carry a second 14px square (`.gitRefWorktreeBadge`),
  making them wider and increasing overflow likelihood at narrow widths.
- **Issue #111 / PR #112 (closed, `1.13.0`):** hidden-column `colspan` fix
  (`visibleColumnCount()`).
- **Issue #114 / PR #115 (closed, `1.13.0`):** sticky-header fractional-height
  measurement (`getBoundingClientRect()`).
- **FG3 / FG5 (`2026-12-24` / `2026-12-25`):** measured full-table DOM cost at
  1,000–5,000 rows; avoid per-row layout thrashing during measurement and
  resize drags.

## Verified codebase facts (`main` `639d41c7`)

### CSS and DOM structure

- `media/table.css` lines 59-65: `#commitTable th, #commitTable td` sets
  `white-space: nowrap; text-overflow: ellipsis; overflow: hidden;`.
- `media/refs.css`: four pill classes can appear inside the Description `<td>`:
  - `.gitRef` (`inline-block`, height `18px`, `margin-top: 2px`,
    `margin-right: 5px`, `font-size: 12px`): local branch (`.head`, optionally
    `.active` / `.inWorktree`), remote branch or remote `HEAD` (`.remote`), tag
    (`.tag`, optionally `.signed` with `.gitRefSignedBadge`), and stash
    (`.stash`, on `tr.stashGraphRow`).
  - `.gitRefGroup` (`inline-flex`): groups a local branch with matching remote
    branches (`.gitRefPrimary` + `.gitRefAlias` segments), or a tag with remote
    tag aliases from `repository.showTagRemotes`.
  - `.worktreeHeadRef` (`inline-block`, dashed border): another worktree's
    detached HEAD on that commit. **Deliberately NOT a `.gitRef`** — no ref
    context menu or double-click checkout may attach to it; it carries
    `data-worktree-path` and its own menu listener.
  - `.worktreeChangesRef` (`inline-block`, dashed border): single badge on
    `tr.worktreeChangesRow` (no commit menu).
- `media/commit-details.css` lines 568-577: `.commitHeadDot` (`inline-block`)
  precedes all badges on the `HEAD` commit.
- `src/webview/main.ts` lines 8138-8144 (`renderCommitRow()`): renders
  `${headDot}${this.renderCommitRefs(commit)}${this.renderWorktreeHeadRefs(commit)}${commitMessage}`
  directly inside `<td>` with no badge wrapper element today.
- `src/webview/main.ts` lines 8175-8210: `renderStashGraphRow()` and
  `renderWorktreeChangesRow()` have a single badge each (`.gitRef.stash` and
  `.worktreeChangesRef`).
- `src/webview/refLabels.ts` lines 36-68 (`groupCommitRefs()`): groups a remote
  ref under a local branch only when `parseRemoteBranchName()` returns a
  `branchName` matching a local `head` on that commit. `origin/HEAD` parses to
  `{ remote: "origin", branchName: "HEAD" }`, so it is always a standalone
  `.gitRef.remote` with `data-name="origin/HEAD"`.

### Click, double-click, context menu, and global dismissal

- `src/webview/main.ts` lines 8061-8085 (`registerGitRefActivationListeners()`):
  single `click` calls `e.stopPropagation()` on every non-stash `.gitRef` (so a
  clipped badge still swallows clicks); `dblclick` calls
  `checkoutBranchAction(sourceElem, unescapeHtml(refName))`.
- `src/webview/main.ts` lines 5791-5830: `registerGitRefContextMenuListener()`
  and `registerWorktreeHeadContextMenuListener()` both accept a `root`
  parameter (`Document | Element = document`), so they can be bound to a
  popover element directly.
- `src/webview/main.ts` lines 5997-6003: `getCommitHashForElement()` and
  `getCommitRowForElement()` both walk up with
  `closestHTMLElement(sourceElem, "tr.commit")`. They are called by:
  - `buildGitRefContextMenu()` (line 5841) for **Compare with HEAD** and
    **Compare with…**;
  - `appendBranchMutationItems()` (line 6410) for pinning `branchHash` in the
    interactive rebase dialog;
  - `loadCommitComparison()` (line 9471).
- `src/webview/main.ts` lines 11185-11266: `showContextMenu()` attaches
  `contextMenuActive` to `sourceElem`; `hideContextMenu()` clears it.
- `src/webview/main.ts` lines 11959-11983: global `keyup` (`Escape`) calls
  `hideDialogAndContextMenu()` unconditionally; global `click`, `contextmenu`,
  and `mouseleave` call `hideContextMenuListener()`.
- Existing in-house popover precedents:
  - `src/webview/componentStatus.ts` lines 189-207: mounts a `position: fixed`
    popup on `document.body` so container `overflow: hidden` cannot clip it.
  - `src/webview/blameTab/popover.ts` lines 464-479: layered `Escape` dismissal
    (close context menu first, then popover) and outside-`mousedown` close.

### Dynamic width and async update triggers

- `src/webview/main.ts` lines 1817-1834 (`patchTagCells()`): when background
  `remoteTags` replies arrive (`repository.showTagRemotes` = `"origin"` or
  `"all"`), tag badges gain `| origin` (or multiple remote aliases), **widening
  those rows after initial render**. Today `patchTagCells()` deletes direct
  children of `td:nth-child(2)` up to `.commitMessage` (keeping
  `.commitHeadDot`), inserts fresh HTML, and rebinds ref/worktree listeners.
- `src/webview/main.ts` lines 9125-9139 (`toggleColumnVisibility()`): calls
  `renderTable()` + `renderGraph()`.
- `src/webview/main.ts` lines 9214-9340 (`makeTableResizable()`,
  `resizeTableColumn()`): updates `cols[i].style.width` on every `mousemove`
  during drag (not just `mouseup`).
- `src/webview/main.ts` lines 9344-9356 (`observeWindowSizeChanges()`): listens
  to `window.resize`, but does **not** observe Description column width changes
  directly (note `ResizeObserver` is already used on `#topBar` at line 9389).

### Remote `HEAD` symbolic target gap (Option D)

**Today neither backend gives the webview the symbolic target of
`refs/remotes/<remote>/HEAD`.**

- `src/backend/types/git.types.ts` lines 4-15: `GitRef` has only
  `{ hash, name, type, signed? }` — no `symref` or target field.
- `src/backend/queries/loadCommits.ts` lines 124-136 (`buildRefFormat()`):
  requests `%(objectname)`, `%(refname)`, `%(*objectname)`, `%(objecttype)`,
  signature presence, and `%(HEAD)` — no `%(symref)`.
- `src/backend/engine/commits.ts` lines 115-120, 298-315: `EngineCommitRemote`
  has only `{ hash, name }`.
- `engine/native/core/src/refs.rs` lines 250-256, 292-304 (`remote_ref_hash()`):
  peels symbolic `refs/remotes/<remote>/HEAD` to its object hash and discards
  the symbolic target.
- Existing reusable pieces already in the repo:
  - `src/backend/queries/loadBranches.ts` lines 76-89: CLI-only `loadBranches`
    already runs `for-each-ref` in parallel (`readUpstreams()`); adding remote
    `HEAD` symrefs there (or in a sibling query) avoids touching `engine/**`.
  - `src/backend/queries/mergedBranches.ts` line 80: already runs
    `git for-each-ref --format=... refs/heads refs/remotes/**/HEAD`.
  - `src/backend/utils/localRefs.ts` lines 38-43 (`remoteDefault()`): already
    handles slash-containing remote names safely (e.g., `team/origin/HEAD`
    pointing to `team/origin/trunk`).
  - `src/webview/multiMergeDialog.ts` lines 30-33: already has a helper checking
    `name === "HEAD" || name.endsWith("/HEAD")`.

Why a heuristic without `symref` is wrong:

- If a commit has both `origin/main` and `origin/develop`, and `origin/HEAD ->
  origin/main` is hidden or collapsed while `origin/develop` stays visible, a
  same-commit "any `origin/*` branch exists" heuristic hides `origin/HEAD`
  wrongly.
- A detached remote `HEAD` (pointing directly to a commit SHA, not a symbolic
  ref) has no target branch and should stay visible.
- Slash-containing remote names (`team/origin/HEAD`) break naive `split("/")`.

### Engine version implication ("One version, one binary")

- **Route D-TS (recommended, no engine change):** read remote `HEAD` symbolic
  targets on the TypeScript side inside CLI-only `loadBranches()` (returning a
  `remoteHeads: Record<string, string>` map such as
  `{ "origin/HEAD": "origin/main" }` alongside `upstreams`). Zero changes
  under `engine/`, so `EXPECTED_ENGINE_VERSION` stays `2.0.3` and no Rust arm
  or 6-platform addon rebuild is triggered.
  - Tradeoff: `loadBranches` and `loadCommits` race in parallel; if
    `loadBranches` finishes after `loadCommits`, the graph needs one in-place
    badge re-render/re-measure (same shape as `patchTagCells()`).
- **Route D-Engine (adds `symref` to `GitRef` on both backends):** add
  `%(symref)` to CLI `loadCommits.ts` and a `symref: Option<String>` field to
  `engine/native/core/src/refs.rs` + `EngineCommitRemote`. Atomically accurate
  on the very first commit paint with zero follow-up re-render, **but** modifies
  `engine/**`, requiring an engine version bump across all 4 files (One
  version, one binary), local release rebuild + `engine:smoke`, the Rust CI
  arm, SonarQube Rust scan, and all 6 platform binaries on release.

## Subtle technical traps to get right

1. **Badges inside a `body`-mounted popover lose `--git-graph-color`.**
   `#commitTable td` has `overflow: hidden`, so the `+N` popover must mount on
   `document.body` with `position: fixed` (like `componentStatus.ts`).
   However, `--git-graph-color` is defined on `tr[data-color="..."]`, not on
   `body`. Copy `data-color` (or the resolved `--git-graph-color` value) from
   the commit row onto the popover element, or icon squares, active borders,
   and worktree dividers inside the popover will lose their lane color.
2. **Badges inside the popover lose their commit hash in `closest("tr.commit")`.**
   Because the popover lives on `document.body`, `getCommitHashForElement()` and
   `getCommitRowForElement()` return `null`, silently dropping **Compare with
   HEAD** and **Compare with…** from the context menu and losing the pinned
   `branchHash` in interactive rebase. Fix by storing the owning row's commit
   hash on the popover (e.g., `data-commit-hash`) and resolving the row via
   `tr.commit[data-hash="..."]` when needed (also resilient if the table
   re-renders while a dialog opened from the popover is up).
3. **Layered `Escape` and click-outside behavior.**
   Global `keyup` (`Escape`) in `main.ts` line 11959 closes dialogs and context
   menus unconditionally. If a context menu is open over the `+N` popover, the
   first `Escape` must close only the context menu; the second closes the
   popover and returns focus to the `+N` button (match
   `src/webview/blameTab/popover.ts:464-471`). Clicking inside the opened
   context menu must not prematurely close the popover, whereas clicking
   elsewhere or scrolling/resizing/re-rendering the table should close it (or
   keep it consistent when the anchor disappears).
4. **Hybrid `Off` mode cannot be done with pure CSS `text-overflow: ellipsis`.**
   CSS alone always drops everything after the first overflowing inline-block
   box, including `.commitMessage`. To render
   ``main|fork` `fork/HEAD` `…` `docs(chan…``, the `Off` mode must run the same
   JS measurement pass to hide overflowing badges, insert a non-interactive
   `…` element before `.commitMessage`, and allow clicks on `…` to bubble to
   `tr.commit` (do **not** put `stopPropagation()` on it; if `…` carries an
   optional hover tooltip naming the hidden refs, do **not** set
   `pointer-events: none` either, or the browser suppresses the `title`
   tooltip).
5. **`patchTagCells()` DOM contract.**
   If badges are wrapped in a container or followed by a `+N` / `…` element,
   `patchTagCells()` (`src/webview/main.ts:1817`) must replace only the badge
   content (keeping `.commitHeadDot` and `.commitMessage`), rebind listeners,
   and **re-run overflow measurement** on the patched rows because newly arrived
   remote tag aliases widen those badges.
6. **ASCII order trap between Option D and `In order` mode.**
   `for-each-ref` sorts in byte order, where `'H'` (72) < `'m'` (109), so
   `origin/HEAD` appears **before** `origin/main` when both are standalone
   remote refs. If Option D ran *after* Option B in `In order` mode at a width
   fitting only one badge, `origin/HEAD` would consume the single slot and
   collapse `origin/main` into `+1`, leaving `origin/HEAD` visible. Running D
   *before* B removes `origin/HEAD` cleanly whenever its target exists as a
   non-filtered ref on the commit (or see decision D5 below for the exact
   interaction).
7. **Layout thrashing at 1,000–5,000 rows.**
   Interleaving width reads (`offsetWidth` / `getBoundingClientRect()`) and DOM
   visibility writes row-by-row triggers forced synchronous reflow per row.
   Batch in two phases (read all widths for rows with badges → write all
   visibility/marker changes), skip 0-badge rows immediately, coalesce
   `ResizeObserver` callbacks with `requestAnimationFrame`, and consider
   skipping unchanged widths or off-screen measurement only if profiling shows
   drag jitter. Note that `makeTableResizable()` updates widths on every
   `mousemove`.
8. **Settings reach the webview twice, and the second time is raw.**
   Follow Settings reach the webview twice (`2026-09-05`): declare shared
   parsers (falling back to defaults on invalid stored values) and call them
   both in `config.ts` / boot `viewState` and in `applyExtensionSetting()` on
   settings-hub echo. Changing either new setting should re-render/re-measure
   without reloading Git history (`reloadHistory = false`).
9. **Double-click and context menu on `worktreeHeadRef` inside the popover.**
   A `.worktreeHeadRef` collapsed into `+N` must keep its dashed folder look,
   `data-worktree-path`, and `registerWorktreeHeadContextMenuListener(popover)`
   — and must **never** receive `.gitRef` class, ref context menu, or
   double-click checkout.
10. **Settings blast radius and CSS guards.**
    - Every new setting touches `package.json`, all 5 `package.nls*.json`,
      `src/config.ts`, `src/types.ts`, `src/extension/webviewHtml.ts`,
      `src/webview/global.d.ts`, `src/webview/main.ts`,
      `src/webview/settingsGroups.ts`, `README.md`, and ~40+ webview test
      fixtures (matching `showTagRemotes`).
    - All new CSS must obey `tests/webview/tableStyles.test.ts`: OKLCH / theme
      tokens only (no hex, `rgb()`, `hsl()`, bare `transparent`, or
      `color-mix(in srgb, ...)`), no `font-weight` on `.gitRef.active` /
      `.gitRefGroup.active` / `.gitRefAlias`, and crisp dark/light/high-contrast
      readability with `:focus-visible` outline and `prefers-reduced-motion` if
      any motion is added.
    - Every new/touched source file needs its `SPDX-License-Identifier` header;
      all 5 `l10n/bundle.l10n*.json` bundles must stay at 100%; American
      English spelling throughout.
    - No new telemetry is needed: once-per-session changed-settings telemetry
      (`setting.*`) covers both new settings automatically (without sending
      their values).
11. **Non-commit rows and `commitHeadDot`.**
    - `.commitHeadDot` stays pinned outside the collapsible badge list so the
      `HEAD` marker never disappears into `+N`.
    - Stash rows (`.gitRef.stash`) and worktree-changes rows
      (`.worktreeChangesRef`) carry only one badge each and are outside normal
      multi-ref overflow; check that extremely narrow columns still let clicks
      reach the row without throwing or breaking row-specific menus.
12. **Stale popover on refresh / column resize / filter / scroll.**
    - If a graph refresh, in-place refresh (`#81`), filter change, or column
      resize re-renders or changes the row's collapsed set while the `+N`
      popover is open, close the popover cleanly rather than leaving stale badges
      detached on screen (and do not steal focus if closed by background refresh).
13. **Tooltip accessibility and long ref lists.**
    - Hover tooltip on `+N` (and optional tooltip on `…` in `Off` mode) lists
      hidden ref names cleanly via plain `textContent` / escaped `title` (no
      raw HTML injection from ref names, which can contain `<`, `>`, `&`, `"`).
    - Cap popover max-height with `overflow-y: auto` and clamp placement inside
      the viewport (flip upward if near the bottom edge, clamp horizontally) so
      a commit with 30 tags never runs off-screen.
    - `+N` itself should be a semantic `<button type="button">` (so `Enter` and
      `Space` activate natively, tab focus works, and `:focus-visible` shows a
      ring) with `aria-expanded`, `aria-haspopup="dialog"`, and a localized
      `aria-label` (e.g., `"{0} more refs"`).

## Decisions

### Already decided by the maintainer (`2026-12-24`)

| ID | Decision |
| --- | --- |
| M1 | Omit Option A (shrink badges) and pure Option C (blank space + click fix only). |
| M2 | Option B (`+N` collapse) uses one 3-value enum setting: **Prioritized** (default), **In order** (left-to-right), **Off** (hybrid). |
| M3 | In **Prioritized** mode, keep room for the commit message and keep badges visible in order: checked-out branch → local branches → remote branches → tags / worktree HEADs. |
| M4 | `+N` opens a popover on click, `Enter`, or `Space`; badges inside keep their normal context menu and double-click checkout; `+N` has a hover tooltip; popover closes on `Escape` and outside click. |
| M5 | In **Off** mode (hybrid), fitting badges stay uncut and uncollapsed, `…` is non-interactive (no `+N` popover; optional hover tooltip naming hidden refs is fine), the space after `…` shows the start of the commit message, and clicks on `…` or the message open commit details. |
| M6 | Option D is a separate boolean setting, **off by default**, hiding a remote's `HEAD` badge only when the branch it points to is visibly shown on that same commit. |
| M7 | PR scope: either one PR (B + D) or two PRs (B first, then D) is acceptable. |

### Open details to confirm before or during implementation

These items are **not** settled in the issue thread yet and should be confirmed
by the maintainer (or explicitly delegated to `sznorbert07` with defaults):

| ID | Question | Recommended default |
| --- | --- | --- |
| D1 | **Setting keys, enum values, and Settings tab group.** What exact config keys and enum strings should `package.json` expose? | `repository.refBadgeOverflow` (`"prioritized"` \| `"inOrder"` \| `"off"`, default `"prioritized"`) and `repository.hideRedundantRemoteHeads` (boolean, default `false`), both in `repositoryBranchesWorktrees` alongside `repository.hideBranches`, `remotesControl`, `repository.stashDisplay`, and `repository.showTagRemotes`. |
| D2 | **Option D data source: TS `loadBranches` vs Rust engine `symref`.** Touch `engine/**` (bump engine from `2.0.3` to `2.0.4` if `2.0.3` is already released, or rebuild under `2.0.3` if still unreleased; rebuild 6 binaries on release) or read `refs/remotes/**/HEAD` inside CLI-only `loadBranches()`? | **TS `loadBranches()`** (zero engine churn, reuses `for-each-ref` + `remoteDefault()` shape, minor one-shot re-measure if `loadBranches` lands after `loadCommits`). Switch to engine `symref` only if exact first-paint accuracy without a follow-up patch matters enough to justify an engine version bump. |
| D3 | **Minimum reserved width for the commit message** in `Prioritized` (and `In order`?) mode. How much room is preserved before collapsing badges? | Derive from layout (e.g., `min(140px, max(72px, 30% of Description cell width))` or a fixed floor like `80–120px` scaled with `graph.fontSize`). Confirm whether `In order` also reserves that same minimum message room, or only collapses once badges + `+N` actually reach the edge. |
| D4 | **Priority tie-breaks in `Prioritized` mode.** (a) Do `worktreeHeadRef` badges sit equal to tags (DOM order) or ahead of tags? (b) Do local branches held by another worktree (`.inWorktree`) stay with normal local branches or right after the checked-out branch? (c) Within each tier, keep `for-each-ref` order? | (a) Put `worktreeHeadRef` slightly ahead of tags (usually at most 1 per commit, whereas tags can be many), (b) keep `.inWorktree` with local branches (or right after checked-out — minor), (c) keep `for-each-ref` order inside each tier. |
| D5 | **Atomic groups vs splitting inside `Prioritized` / `In order` / `Off`, and what `N` counts.** Does `main \| origin` or `v1.12.5 \| origin` collapse as one unit (`+1`) or split off its remote alias segments first? | Treat each badge/group pill as **one atomic unit** matching what the user sees on the row; `N` counts hidden **pill units** (note: in the issue's `78474f81` example, both unit count and ref count give `+2` without D and `+1` with D). Keep groups intact in the popover too. |
| D6 | **Order of Option D vs Option B (and remote `HEAD` grouped under `main \| origin`).** (a) Does D run *before* B or *after* B? (b) When `origin/main` is shown as the `origin` alias inside `main \| origin`, does that count as "visibly shown"? | (a) Run **D before B** so `origin/HEAD` does not steal the first slot from `origin/main` in `In order` mode (ASCII `'H'` < `'m'`), and ignore refs already hidden by `hideBranches` / `hideRemotes` / `showRemoteBranches: false`. (b) **Yes** — `main \| origin` visibly shows `origin/main`. |
| D7 | **Checked-out branch & single-badge overflow.** If even the single highest-priority badge (e.g., checked-out branch `feat/very-long-branch-name`) does not fit beside the reserved message width, keep it visible (leaving less message room) or collapse even it into `+1`? | Keep the **first / checked-out badge visible** unless the cell is narrower than the badge itself (then allow `+1` or truncate cleanly so a message peek stays possible? Confirm!). Also confirm whether `Off` (hybrid) hides only badges past the cell edge, or also leaves a small minimum message peek (note M5 says "Fitting badges stay completely uncut and uncollapsed", so only overflowing badges hide). |
| D8 | **Collapsing 1 badge into `+1`.** Always collapse an overflowing badge into `+1`, even if the badge is narrow (e.g., a 3-char tag `v1`), or only collapse when `+N` is strictly narrower than the hidden badge(s)? | Always collapse when a badge overflows the available budget (consistent, predictable behavior and `+1` frees message space for any badge wider than `+1`, which almost all tags/branches are; for a tiny badge it can still guarantee `…`/no swallowed message). |
| D9 | **Non-interactive `…` tooltip in `Off` mode.** Include the optional hover tooltip naming hidden refs on `…` (keeping clicks bubbling to the row) or leave `…` completely inert (`pointer-events: none`)? | Include the plain `title` tooltip listing hidden ref names with **no** `stopPropagation()` on `click` and `cursor: pointer`, so hovering names what is hidden and clicking still opens commit details. |
| D10 | **Popover closing triggers and focus return.** Close on scroll of the graph/table or keep open while scrolling? Return focus to `+N` on `Escape` only, or also on click-outside? | Close on `Escape` (returning focus to `+N`), outside click, table re-render/refresh, column/window resize (if layout changes), and graph scroll (`position: fixed` anchor would otherwise drift away from the scrolled row). Do **not** steal focus on click-outside or background refresh. Also confirm: keep popover open when clicking inside its context menu? Yes — close the popover only after a menu action closes the row or triggers refresh/navigation. |
| D11 | **Keyboard accessibility for `+N`.** Exact accessible label and whether arrow keys move between badges inside the popover. | Semantic `<button type="button">` with `aria-expanded`, `aria-haspopup="dialog"`, and localized `aria-label` (e.g., `"{0} more refs"` / singular `"1 more ref"` if preferred). Arrow-key nav inside the popover is nice-to-have, not required for v1. |
| D12 | **Single-badge non-commit rows (`.gitRef.stash`, `.worktreeChangesRef`).** Leave them untouched, or ensure clicks on any clipped area still open their row? | Leave them out of `+N` collapse (they never have multiple refs). Verify in tests that a very narrow column does not break stash-row or worktree-changes-row click handling. |
| D13 | **Recommended PR split.** Ask `sznorbert07` for one PR or two? | Two PRs is easier to review and bisect (**PR 1:** Option B enum + hybrid `Off` + click fix + popover + tests; **PR 2:** Option D setting + `remoteHeads` lookup + tests), though a single PR remains acceptable per M7. Remember: **only the PR that completes the issue** carries `Closes PlohnenSoftware/git-graph-libre#120`; an earlier PR uses `Refs`. |

## Implementation and review checklist (for when the PR arrives)

1. **Architecture & clean room:**
   - Pure layout/priority/filtering helpers in a focused module (e.g.,
     `src/webview/refBadgeOverflow.ts`) so priority order, Option D filtering,
     and budget math are unit-testable without a full webview mount.
   - Zero post-MIT Git Graph / `Gxl.git-graph-3` / `vscode-git-graph-rs`
     restricted code; reuse GGL's existing `groupCommitRefs()`, `showContextMenu()`,
     `checkoutBranchAction()`, `registerGitRefContextMenuListener(popover)`,
     `registerGitRefActivationListeners(popover)`, and
     `registerWorktreeHeadContextMenuListener(popover)`.
   - `SPDX-License-Identifier` header on line 1 of every created or touched
     source file (`AGPL-3.0-or-later` for new files, `AGPL-3.0-or-later AND MIT`
     for modified MIT-lineage files like `src/webview/main.ts` and
     `media/refs.css`).
2. **Settings, l10n, and docs:**
   - Both settings parsed identically on boot and raw settings-hub echo.
   - `package.json`, all 5 `package.nls*.json`, all 5 `l10n/bundle.l10n*.json`
     at 100% (`pnpm run l10n:check`), `src/webview/settingsGroups.ts`, and
     `README.md` settings table.
   - `CHANGELOG.md` entry crediting `sznorbert07`.
   - American English spelling throughout.
3. **Tests:**
   - Unit tests for priority ordering, `In order` mode, `Off` (hybrid) mode,
     Option D with exact `symref` (normal remote, slash-containing remote,
     detached remote `HEAD`, target hidden by `hideBranches`/`hideRemotes`,
     target grouped in `main | origin`), and ASCII `'H' < 'm'` ordering.
   - Webview tests for: click/right-click/double-click inside the `+N` popover
     (including **Compare with HEAD** / **Compare with…** resolving the commit
     hash, `--git-graph-color` copied to popover, `.worktreeHeadRef` keeping its
     own menu and no checkout), layered `Escape` dismissal, outside-click
     dismissal, `Off`-mode click pass-through on `…` and message, and
     `patchTagCells()` async widening re-measurement.
   - CSS regression assertions in `tests/webview/tableStyles.test.ts` (OKLCH
     only, no `font-weight` on active/alias refs).
   - Update existing webview tests that assert full `viewState` objects.
4. **Visual verification (headless render, both dark and light themes):**
   - Commit `78474f81` (or equivalent multi-ref fixture with checked-out branch,
     grouped remote, remote `HEAD`, signed tag with `origin` alias, and
     `worktreeHeadRef`) at 250px, 300px, and 420px Description widths in all
     three modes (`prioritized`, `inOrder`, `off`), with Option D off and on,
     plus open `+N` popover and high-contrast / narrow-viewport clamping.
5. **Performance and gates:**
   - Verify no row-by-row reflow thrashing on 1,000+ rows during resize drag.
   - Full pre-merge gate: strict Biome on touched files, `pnpm run package`,
     `typecheck`, full `test`, `l10n:check`, `kb:check`, fresh `test:coverage`,
     and SonarQube `ZAM` `OK` (plus the Rust arm and engine version bump only
     if Route D-Engine is chosen).
   - Signed commits (`git log --format='%h %G? %s'`), AGPL license checklist
     boxes ticked, `Closes PlohnenSoftware/git-graph-libre#120` in the final PR
     and commit body.
