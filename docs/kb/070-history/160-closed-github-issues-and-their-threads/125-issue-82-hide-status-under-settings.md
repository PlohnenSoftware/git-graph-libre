---
summary: >-
  Closed `2026-12-22` (`21728d25`, pull requests #107 and #104), shipped in
  `v1.12.4`. Decided the same day (maintainer), slices UI2 and UI3: fix the scroll
  flicker for everyone by letting the status strip and the stash list scroll
  out of view, and add a setting, on by default, that hides the strip and
  shows status, version and component details in the Settings popup instead.
  With the strip off there is no hidden menu and no Components popup. No strip
  at the bottom. Holds the thread (`rbalet`, `2026-12-14`; `sznorbert07`,
  `2026-12-22`), the cause and measurements of the flicker, what hiding the
  strip costs, and the answer posted on `2026-12-23`.
---

# Issue #82: hide status strip under settings

**Closed on `2026-12-22`** (pull requests #107 and #104, merged in `21728d25`,
shipped in `v1.12.4`). [Issue #82](https://github.com/PlohnenSoftware/git-graph-libre/issues/82),
`style(status): hide under settings`, opened `2026-12-14` by `rbalet`, label
`enhancement`.

**Decisions (maintainer, `2026-12-22`).** They replace the decision of
`2026-12-15`, which had parked the request next to `#42`.

1. **Fix the flicker** in a slice of its own, with option A below (UI2).
2. **Add a setting that hides the status strip. It is on by default** (UI3).
   With the strip off, status and version are shown in Settings. Both popups
   make no sense there: the hidden menu is lost, and the component details are
   shown as part of the Settings popup, not as a popup of their own.
3. **No strip at the bottom.** The maintainer does not want two status bars on
   the lower part of the window.
4. **Tell the thread what turning the strip off costs.** The draft is at the
   end of this section. The maintainer posts it; agents never comment.

The slices are in "UI slices from issues #82 and #97, and the staging arrows"
(History).

## The request

"I'd like to move status under the settings. I feel the Ready and version
doesn't add that much while taking space & being visible."

Proposed solution:

1. Remove the top status bar (`#statusStrip`).
2. Add the green status dot as a badge on the Settings gear icon button (top
   right), optionally showing the hover component details there or inside the
   Settings modal.
3. Show the extension version right beside the `Settings` heading inside the
   Settings modal.

Attached screenshots:

- Screenshot 1 (`2223x129`): Git Graph Libre `v1.12.2` top bar with `#statusStrip`
  (`● Ready ... v1.12.2`) boxed in red and an arrow pointing to `#settingsBtn`.
- Screenshot 2 (`463x119`): Settings modal header (`Settings` above `Repository
  | Extension | Contributors`) with a red mark immediately right of `Settings`
  for the version placement.

## The thread

- `sznorbert07` ([`2026-12-22`](https://github.com/PlohnenSoftware/git-graph-libre/issues/82#issuecomment-7948965896)):
  "Status bar disappears once you scroll down. This makes the whole UI flicker
  everytime you scroll down and up. I would appreciate if status bar would not
  be hidden on scroll or either be 1. removed and moved to the settings 2. or
  moved to bottom 3. or be configurable by a settings so users can set their
  preference from the options above."

No maintainer reply yet.

## Checked facts (`210aca0c`, `2026-12-15`)

- `#statusStrip` (`src/extension/webviewStatusStrip.ts:24`–`:45`,
  `media/toolbar.css:193`–`:278`) is 24 px tall and **already collapses to
  `height: 0` when scrolling** whenever `data-state="ready"`
  (`#topBar.scrolled .statusStrip[data-state="ready"]`). This collapse is part
  of the flicker described below.
- The strip serves three roles beyond showing `"Ready"` and the version:
  1. **Transient activity and error text:** 17 `setStatusStrip()` call sites in
     `src/webview/main.ts` surface `"Loading commit signatures…"`,
     `"Searching history…"`, `"Loading file history…"`, action progress, and
     error banners.
  2. **Degraded-engine discoverability (`2026-10-16`, Webview UI Styling Guide):**
     amber dot + `"Rust engine unavailable"` (`data-engine="unavailable"`) and
     hollow green ring + `"Rust off"` (`data-engine="off"`), deliberately visible
     so an accidental `git-cli` setting never looks like a healthy engine.
  3. **Component status & diagnostics anchor:** `#statusSummary`
     (`src/webview/componentStatus.ts:50`–`:80`) opens `#componentStatusPopup`
     on hover, click, and keyboard focus, exposing Git/engine details and the
     **Copy Diagnostics Report** and **Open Log File** links.
- `#settingsBtn` (`src/extension/webviewToolbar.ts:86`) already owns `click`
  (`toggleSettingsWidget()`), keyboard focus, and native `title="Settings"`.
  Piggybacking `#componentStatusPopup` onto `#settingsBtn` creates a
  hover/click/focus collision and degrades keyboard access to Diagnostics and
  Log links.

## The flicker on scroll (`ace9f3cc`, `2026-12-22`)

**A real bug, reproduced.** Folding the bar undoes the scroll that folded it:

1. Scrolling down sets `#topBar.scrolled`, which folds the ready strip (24px)
   and the stash list (up to `min(40vh, 320px)`) to height 0
   (`media/toolbar.css:209`, `:407`).
2. `#topBar` is sticky but still takes up room in the page
   (`media/base.css:57`), so the page above the rows gets shorter.
3. The browser's scroll anchoring holds the rows still by lowering `scrollY` by
   the same amount. Near the top, that brings it back to 0.
4. `observeWebviewScroll()` (`src/webview/main.ts:8829`) reads 0 as "not
   scrolled" and unfolds the bar. The next scroll step starts it all again.

The bar flaps, the rows jump by the folding height, and part of the scroll is
lost. The strip has folded this way since `v1.0.0`, and the stash list, which
makes the jumps much larger, since `v1.6.0` (`9ef8e5b7`).

Measured headless in Edge 159 with the real webview bundle and CSS, 250
commits, and 0, 3 and 15 stashes. Four gestures from the top (slow trackpad,
fast flick, one eased wheel notch, five eased notches) make 12 cases. A clean
scroll folds the bar once.

| Variant | Cases that flicker | Scroll distance lost | Largest one-frame jump of a row, 0 / 15 stashes | Rows shift when the strip turns busy while scrolled |
| --- | --- | --- | --- | --- |
| Today | 9 and 12 of 12 (two runs), up to 11 folds and unfolds each | In every case, 2–286px of 100–500px | 30px / 322px | No |
| A. Let both scroll out of view | 0 of 12 | None | 6px / 12px, the scroll itself | No |
| B. `overflow-anchor: none` on the page | 0 of 12 | None | 30px / 322px | By 24px |
| C. Fold only once scrolled past the folding height | 1 of 12 | In 10 of 12, 24–316px | 30px / 316px | Not measured |

Single wheel steps fare worse than smooth scrolling. With steps 140 ms apart,
12 steps of 4px and 8 steps of 15px never left the top at all, and with 3 or 15
stashes neither did six full 100px notches.

Limits: this was a headless browser, not VS Code itself, and the counts depend
on event timing. VS Code's webview host page leaves scroll anchoring on
(checked in Insiders 1.152.0), which fits the report.

**A is recommended.** Keep the bar's height constant and give `#topBar` a
negative sticky `top`, equal to the height of the strip plus the stash list.
Both then leave with the page, while the toolbar, the rebase banner and the
column headers stay. While the strip is busy or in error, leave its height out
of the offset and pin it at the top. The order in
`src/extension/webviewHtml.ts:133`–`:138` already suits this: strip, stash list,
toolbar, rebase banner. It keeps the rule that the toolbar and column headers
stay reachable while the stash list yields its space (Graph and stash UI
slices), and the `.scrolled` class and both folding rules can go. The numbers
above come from a scratch prototype that is not in the repository. The real
change must also cover:

- `publishTopBarHeight()` publishes only the pinned part, and runs again when
  the strip's `data-state` changes;
- `getStickyOverlayHeight()` (`src/webview/main.ts:8858`) subtracts the same
  offset, or opening commit details scrolls to the wrong position;
- the two tests that pin the folding (`tests/webview/tableStyles.test.ts:26`–`:40`,
  `:261`–`:283`), and the text that describes it ("Status strip states" in the
  Webview UI Styling Guide, and Graph and stash UI slices);
- a check by hand in VS Code with a rebase banner, with open commit details,
  with the find row, and with keyboard focus moving into the stash list while
  scrolled.

**B** is one line of CSS and stops the flapping, but the rows still jump at
every fold, and by 24px whenever a background refresh turns the strip busy. A
stopgap at most. **C** still loses the scroll distance. Pinning the strip, or
moving it to the bottom, does not fix the flicker on its own, because the stash
list folds the same way; pinning the stash list as well was rejected on
`2026-09-09`.

## Proposals and assessment

| Proposal | By | Agent assessment | Outcome (maintainer, `2026-12-22`) |
| --- | --- | --- | --- |
| Remove `#statusStrip`, badge `#settingsBtn`, and move the version beside the Settings heading | `rbalet` | Decline as proposed (`2026-12-15`). Overloading `#settingsBtn` breaks click and focus access to Component Status and its links, and hiding the strip removes status text and the engine warnings to win 24px. (Corrected `2026-12-22`: this row also counted the strip's collapse on scroll in its favor. That collapse is what flickers.) | **Adopted in part:** as a setting, on by default, with status and version in Settings. No badge on `#settingsBtn` |
| Keep the strip visible while scrolling | `sznorbert07` | What hurts is the flicker, and fix A removes it. Pinning the strip would cost 24px at every scroll position. | Fix A: the strip leaves with the page |
| Remove it and move it into the settings | `sznorbert07` | The same request as `rbalet`'s, with the same tradeoffs. | Adopted, as the setting |
| Move it to the bottom | `sznorbert07` | Status text and warnings stay visible, but it wins no space and would sit right above VS Code's own status bar. | **Declined** |
| A setting that picks one of these | `sznorbert07` | Decline: several layouts to maintain for a layout preference. | **Adopted in part:** one on/off setting, not a choice of places |

## What hiding the strip costs (`ace9f3cc`)

- **Status text on the graph.** "Refreshing graph", "Loading signature
  status...", "Searching history" and the like are written to the strip. Git
  errors open a dialog as well, and a failed load shows its own message in
  place of the graph. One error is shown in the strip alone: "Unable to load
  commit signatures" (`src/webview/main.ts:1789`).
- **Engine warnings on the graph.** "(Rust engine unavailable)" and "(Rust
  off)".
- **The hidden menu** (`buildHiddenMenu()`, `src/webview/main.ts:4429`), which
  opens on a double right-click on the version. Two of its entries exist
  nowhere else: the temporary language switch, and "Reload once with Git CLI".
  The other three (diagnostics, open the log file, copy the recent log) are
  also in the Command Palette.
- **The Components popup.** Nothing in it is lost: Settings shows the same rows
  and both links.

## Answer in the thread

Posted on `2026-12-23` from the maintainer's account, at the maintainer's request
([comment](https://github.com/PlohnenSoftware/git-graph-libre/issues/82#issuecomment-7992626982)).

> Thanks, both of you. Version 1.12.4 brings two changes.
>
> **The flicker was a bug, and it is fixed for everyone.** The status bar and
> the stash list used to fold away when you scrolled. That made the page
> shorter, which undid part of your scroll and opened them again. Now they
> simply scroll out of view with the page, so nothing jumps.
>
> **A new setting hides the status bar.** It is called "Show Status Strip"
> (`git-graph-libre.showStatusStrip`) and stays on by default. When you turn
> it off, the bar is gone, and Settings → Extension shows the status, the
> version and the component details (Git, the Rust engine, and which of the two
> loaded the graph) instead.
>
> Before you turn it off, here is what you give up:
>
> - **No status on the graph itself.** You no longer see "Refreshing graph" or
>   "Loading signature status..." while something is running. Git errors still
>   open their own dialog. The one exception is "Unable to load commit
>   signatures", which you would only find in Settings.
> - **No engine warning on the graph.** If the Rust engine can't start, or is
>   switched off, everything except the Statistics tab still works through Git,
>   only slower. The status
>   bar tells you so. Without it, you have to look in Settings.
> - **No hidden menu.** A double right-click on the version opens a small menu,
>   and without the bar there is nothing to click. You lose the temporary
>   language switch and the one-off "Reload once with Git CLI". Its diagnostics
>   and log entries are still in the Command Palette.
>
> I won't move it to the bottom: VS Code already has a status bar there, and I
> don't want two of them on top of each other.
