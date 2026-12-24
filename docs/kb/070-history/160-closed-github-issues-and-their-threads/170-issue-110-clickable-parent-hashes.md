---
summary: >-
  Closed `2026-12-24` by PR #119, ships in 1.13.0 (opened `2026-12-23`, `sznorbert07`, `enhancement`): make parent hashes in the
  commit details Summary clickable links that jump to, reveal, and open the
  parent commit's details. Reporter followed the design-alignment rule and
  posted a concrete implementation proposal before opening a PR. Verified
  against `commitDetailsView.ts`, `main.ts`, and `dom.ts`. Recommended verdict:
  worth implementing (Bucket 1 universal improvement, no setting needed);
  accept `sznorbert07`'s proposal and note edge cases (stale response guard,
  comparison-mode exit, stash parents, `prefers-reduced-motion`, skip optional
  context submenu).
---

# Issue #110: clickable parent hashes in commit details

**Closed `2026-12-24`** by PR #119, which ships in 1.13.0. What follows was
written while the issue was open. [Issue #110](https://github.com/PlohnenSoftware/git-graph-libre/issues/110),
"Make parent hashes in the commit details view clickable, to jump to the parent
commit", opened `2026-12-23` by `sznorbert07` (Norbert Székely), label
`enhancement`. Fits under Phase 2 (Commit Details UX) and Bucket 1 (Universal
improvements) of Product Design and Workflow Shortcuts. **Decision: untriaged,
awaiting maintainer reply.**

## The request

In the commit details Summary pane, **Parents** hashes are rendered as plain
text. Clicking a parent hash should scroll the graph to that commit, select it,
and open its details.

**Problem it solves:** Following ancestry from a commit — especially a merge
commit whose second parent sits far down the graph or on another lane — forces
the user to copy the hash or trace lines manually.

**Proposed solution in issue body:**

- Show each parent hash as a link, styled like the author and committer email
  links.
- Clicking a parent scrolls to that commit, selects it, and opens its details
  (like clicking its row).
- If the parent is not currently loaded (past the loaded commit limit or hidden
  by a filter), load more commits or show a short message saying it cannot be
  shown.
- Optional: a "Go to parent" item in the commit's context menu, with a submenu
  for merge commits.

## The thread

- **`sznorbert07` (`2026-12-23`, 5 minutes after opening):** Properly followed
  the repository's align-before-PR guideline and outlined a working local
  prototype, asking for maintainer confirmation before opening a PR:
  - In the commit details Summary, each parent hash is a link (keyboard users
    can focus it and press Enter).
  - Clicking it opens that commit's details. If the parent is not loaded yet or
    is hidden by a filter, it uses the same reveal path as Reflog "Show in
    Graph": clears filters, loads more commits until the parent appears, then
    opens its details.
  - The old details pane stays open until the new details are ready and swaps
    in one step. The view scrolls once (no flicker), and the parent row blinks
    briefly instead of persistently until hover.
  - Needs no new setting; adds one new tooltip string, translated into all five
    languages.
  - Built solely on this repo's own code (reusing the "Show in Graph" reveal
    path), with tests, passing typecheck and strict Biome.

## Checked facts (`78474f81`, `2026-12-24`)

- **Current rendering (`src/webview/commitDetailsView.ts:132`):**
  ```ts
  `<b>${l10n.detailParents}</b>${commitDetails.parents.join(", ")}<br>`,
  ```
  Parent hashes are plain joined strings (note they do not even pass through
  `escapeHtml()` today, though Git hashes are hex). Root commits and shallow
  boundary commits have `parents: []` (the Rust engine strips shallow-boundary
  parents through `Shallow::parents`, and the CLI uses `%P`).
- **Existing email link styling (`commitDetailsView.ts:166–169`):** Author and
  committer emails use `<a href="mailto:...">`, which inherits VS Code's
  webview `--vscode-textLink-foreground` styling. Interactive controls in the
  same Summary pane (comparison swap / external diff buttons at lines 151–162)
  use `<button type="button">` with `title`, `aria-label`, and `:focus-visible`
  outlines (`media/commit-details.css:235–240`).
- **Existing deep-reveal path (`src/webview/main.ts:2424–2563`):**
  `showCommit()` / `reloadToRevealCommit()` sets `pendingFocusCommitHash`,
  calls `clearFiltersForCommitReveal()` (clears branch, author, tag filters and
  hides commit details), and relies on `continueRevealIfNeeded()` to double
  `maxCommits` up to `REVEAL_MAX_COMMITS` (`50_000`) without drawing
  intermediate pages, prompting with `askToSearchFurther()` at the ceiling and
  falling back to `showErrorDialog(l10n.unableToShowSearchResult, ...)` if
  still missing.
- **Reveal highlight (`src/webview/utils/dom.ts:27–44` and
  `media/dialogs.css:716–740`):** Phase 14 intentionally made
  `startRevealHighlight()` blink persistently (`.blinking`, `headPulse 900ms
  infinite`) until `mouseenter`, `click`, or `contextmenu`, with a static
  `prefers-reduced-motion: reduce` fallback.
- **Details swap (`src/webview/main.ts:8939–8962`, `9359–9415`, `10349–10363`):**
  Today `loadCommitDetails()` calls `hideCommitDetails()` before sending
  `{ command: "commitDetails" }`, which causes the pane to collapse and reopen
  when jumping between rows. `handleCommitDetailsResponse()` forwards any reply
  matching `this.expandedCommit?.hash`.

## Proposals and assessment

| Option | By | Assessment |
| --- | --- | --- |
| Clickable parent hashes in Summary + deep reveal + in-place swap, no setting, no context menu item | `sznorbert07` (comment) | **Recommended (Accept).** Clean Bucket 1 universal improvement: zero repo mutations, no new setting, directly solves merge-history navigation, and reuses GGL's existing deep-reveal machinery cleanly. |
| Optional "Go to parent" context menu / submenu on commit rows | `sznorbert07` (issue body, marked optional) | **Recommend omitting.** The commit context menu is already crowded; clickable parent hashes in Summary already serve the workflow with zero menu clutter. |
| Brief auto-clearing blink on parent jump vs persistent `startRevealHighlight` | `sznorbert07` (comment) | **Acceptable with a guardrail.** Because parent-jump immediately opens the target commit's details (already tinted by `.commitDetailsOpen`) without moving the cursor onto the target row, a persistent blink would keep pulsing indefinitely while the user reads the details. A brief timed blink is better UX here *provided* it honors `@media (prefers-reduced-motion: reduce)` and leaves `startRevealHighlight()`'s persistent behavior unchanged for search/Reflog/Blame/Jump-to-HEAD. |

## Edge cases to verify in the eventual PR

If the maintainer approves `sznorbert07`'s approach and invites the PR, check
these six edge cases during review:

1. **Stale / racing `commitDetails` responses:** Keeping the old details pane
   open while fetching the parent's details means a user can click parent A,
   then click parent B (or close the details pane) before A responds. Ensure
   `expandedCommit` / a request guard prevents an older reply from replacing
   the newer target or reopening a closed pane.
2. **Comparison view exit:** When a commit comparison is open, the Summary pane
   still shows the attached commit's Parents. Clicking a parent hash must clear
   `comparison` (`comparison: null`) so the parent opens as plain commit
   details rather than carrying stale comparison state.
3. **Stash graph rows (`^2` index / `^3` untracked parents):** A stash commit's
   `commitDetails.parents` includes the base commit (`parents[0]`) plus the
   internal index (`parents[1]`) and optional untracked-files (`parents[2]`)
   commits, which are never graph rows. Clicking `parents[1]` or `parents[2]`
   would clear filters, walk up to `50_000` commits, and fail with
   `unableToShowSearchResult`. Either link only non-stash commits (or only
   `parents[0]` on stash rows) or confirm graceful handling without wiping
   filters unnecessarily.
4. **Parent unreachable from current view config:** A parent hidden by
   `repository.hideBranches` or `onlyFollowFirstParent` cannot be revealed by
   clearing toolbar dropdowns. Verify the deep-reveal ceiling
   (`REVEAL_MAX_COMMITS`) and `abandonReveal()` still cleanly restore the
   previous view and show `unableToShowSearchResult` without getting stuck.
5. **Semantics and keyboard accessibility:** Prefer
   `<button type="button" class="commitDetailsParentLink" data-hash="...">`
   styled like an inline link (matching existing Summary `<button>` controls)
   over `<a href="#">`, so both `Enter` and `Space` activate it, focus rings
   use `:focus-visible`, and `escapeHtml()` wraps every hash.
6. **Clean-room, l10n, and PR checklist:** All 5 `l10n/bundle.l10n*.json`
   locales at 100% (`pnpm run l10n:check`), accurate `SPDX-License-Identifier`
   headers on touched files, SSH/GPG-signed commits, `Closes
   PlohnenSoftware/git-graph-libre#110`, and all AGPL license boxes ticked.

## Open questions for the maintainer

- Reply on `#110` approving `sznorbert07`'s proposal (and explicitly confirming
  to skip the optional context-menu submenu and note the stash-parent /
  comparison-exit / stale-response edge cases above)?
- Add labels `accepted` (once approved) on GitHub?
