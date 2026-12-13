---
summary: >-
  Standing rule (maintainer, `2026-11-29`): every editor tab Git Graph Libre
  opens carries the Git Graph Libre logo, set through `tabIconPaths()`
  (`src/extension/tabIcon.ts`) right after the panel is created. A tab is not
  done until `TAB_ICON_OWNERS` in `tests/backend/extension/tabIcon.test.ts`
  lists it, because that test scans `src/` for every
  `window.createWebviewPanel` and fails for a tab it does not know. Written
  from the Statistics tab, which shipped with VS Code's generic file icon
  after Q1 had branded the other tabs by name.
---

# Every Git Graph Libre tab carries the logo (`2026-11-29`)

**Standing rule (maintainer, `2026-11-29`).** Every editor tab this extension
opens shows the Git Graph Libre logo in the tab strip: the graph, GGL Diff,
Reflog, Blame and Statistics tabs today, and every tab added later. Beside a
tab that keeps VS Code's generic file icon, the others stop reading as one
product.

How a tab is branded:

- Right after `vscode.window.createWebviewPanel(...)`, set
  `panel.iconPath = tabIconPaths(extensionPath, config.tabIconColorTheme())`.
  `tabIconPaths()` in `src/extension/tabIcon.ts` is the one place that knows
  the files (`resources/webview-icon-<color|grey>-<light|dark>.svg`). Never
  build those paths inside a panel, and never pick a different icon for a tab
  without the maintainer.
- The icon is set once, at creation, as the graph tab does, so a
  `tabIconColorTheme` change reaches the tabs opened after it. Re-applying it
  on a settings change would be a deliberate change to every tab at once, and
  is recorded here if it is ever made.
- During a holiday window the `color` variant is the holiday's seasonal pair
  (`resources/holidays/`) — the same logo with one festive accent, chosen
  inside `tabIconPaths()` so every tab still agrees without per-panel
  plumbing; `grey` is never seasonal. See "Holiday greetings" (Ongoing
  work).
- Only editor tabs are covered. The dialogs, popups and panes inside the
  graph's own webview are not tabs, and a tab's title is a separate matter
  (`l10n.t`).

How it is enforced, so it never depends on someone remembering this page:
`tests/backend/extension/tabIcon.test.ts` reads every file under `src/` for
`window.createWebviewPanel(` and compares the view types it finds with its
`TAB_ICON_OWNERS` table (view type to the file that sets that tab's icon). It
fails when a panel's view type is not a string literal, when a tab is missing
from the table, and when a listed file does not set `iconPath` through
`tabIconPaths`. **Adding a tab means adding its row**, which is the moment to
brand it. A slice that opens a new tab without doing so is not done.

**Why it exists.** Q1 (release 1.11.0, History) branded the Diff, Reflog and
Blame tabs after the maintainer saw generic icons beside the graph tab's, and
it named those tabs one by one. The Statistics tab was built on the Git
Graph+ line in parallel, and the two met when `main` took that line
(`2026-11-23`), so nothing asked it to take the icon. The maintainer reported
it on `2026-11-29` as the only unbranded tab in the strip. The fix was three
lines. The lesson is that a slice or a rule that lists the tabs does not cover
the next one, so the list now lives in a test that has to be extended for a
new tab. The register entry is in "History and statistics view" (Ongoing
work), and the first branding in Q1 (History).
