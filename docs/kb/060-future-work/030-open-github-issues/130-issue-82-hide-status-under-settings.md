---
summary: >-
  Parked (`2026-12-15`, on hold — chrome preference with diagnostic tradeoffs);
  `rbalet`, `2026-12-14`, label `enhancement`: remove the top status strip, put
  the status dot as a badge on the Settings gear button, and move the version
  into the Settings modal header. Verified: `#statusStrip` already collapses on
  scroll when ready, hosts 17 transient status/error messages and the
  maintainer's degraded-engine cues (`Rust engine unavailable`, `Rust off`),
  and anchors `#componentStatusPopup`; overloading `#settingsBtn` breaks
  click/focus access to diagnostics and logs.
---

# Issue #82: hide status strip under settings

**Open (parked).** [Issue #82](https://github.com/PlohnenSoftware/git-graph-libre/issues/82),
`style(status): hide under settings`, opened `2026-12-14` by `rbalet`, label
`enhancement`. **Decision (maintainer, `2026-12-15`): park on hold alongside
`#42` (visual chrome preference; not a Workflow Shortcut).**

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

No comments yet.

## Checked facts (`210aca0c`, `2026-12-15`)

- `#statusStrip` (`src/extension/webviewStatusStrip.ts:24`–`:45`,
  `media/toolbar.css:193`–`:278`) is 24 px tall and **already collapses to
  `height: 0` when scrolling** whenever `data-state="ready"`
  (`#topBar.scrolled .statusStrip[data-state="ready"]`).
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

## Proposals and assessment

| Proposal | By | Assessment |
| --- | --- | --- |
| Remove `#statusStrip`, badge `#settingsBtn`, and move version beside the Settings modal heading | `rbalet` | **Decline as proposed; park on hold.** Overloading `#settingsBtn` breaks click/focus access to Component Status and Diagnostics/Log links, and hiding the strip removes transient status text and explicit `"Rust engine unavailable"` / `"Rust off"` visibility for 24 px that already collapses on scroll. |
| Future alternative if revisited: move version to the Settings header + place a dedicated compact status-dot button beside `#settingsBtn` (never on it), keeping error/unavailable visibility | agent | Cleanest design if a compact-chrome appearance option is ever desired later; keep parked for now. |
