---
summary: >-
  Standing UI rules: VS Code theme tokens with `--ngg-*` OKLCH fallbacks;
  conventions for dialogs, checkboxes, locked controls (`lock: { reason }`),
  dropdowns, `octicon()` icons, selection tint, graph palette and status strip
  states; CSS regression tests.
---

# Webview UI Styling Guide

Durable guidance for agents doing UI work in the webview. The goal is a
native-feeling VS Code surface: theme tokens first, OKLCH fallbacks second,
no raw color literals in repo-owned styles.

Token families by surface (all with `--ngg-*` OKLCH fallbacks where a theme
may not define the token):

- Dialog panel: `--vscode-editorWidget-background/-foreground/-border`,
  `--vscode-widget-shadow`; content is left-aligned; actions right-aligned in
  a `.dialogActions` flex row.
- **A run of related checkboxes gets a `group` heading *and* marked members.**
  A heading alone marks only where a group starts, so the rows after it still
  read as part of it — the first attempt left "Set upstream" looking like one
  of the remote checkboxes, which is the exact confusion the grouping existed
  to remove. Members carry `grouped: true`, and the left rule lives on the
  **cell** (`td:has(> .dialogFormCheckbox.grouped)`) because cells of adjacent
  rows meet under `border-collapse: collapse`, while a per-span border is cut
  into dashes by the row padding.

  **Why this grouping exists:** cloning a fork with the `gh` CLI writes a
  remote literally named `upstream` — `gh` does it unasked, where plain
  `git clone` only ever creates `origin` — so a push dialog shows "Push to
  upstream" beside "Set upstream". Those are different concepts pointing at
  different repositories: the first is a remote, the second is
  `git push --set-upstream`, which sets the branch's upstream *branch*
  (`@{u}`). Labelling the group is what tells them apart. Use
  "upstream branch" for the `-u` sense, "the `upstream` remote" for the fork
  sense, and avoid "tracking branch" entirely — people use it for both that
  and `origin/main`.

  **A value-less row shifts every input index, so never count positions by
  hand.** `parsePushDialogValues()` read remotes as `values[index]` and took
  an `optionsOffset` counted at each call site; adding the heading would have
  silently pushed to the wrong remote. It now derives positions from the input
  *types* — remotes are the leading checkboxes, bypass-hooks is the last, the
  mode is the only select — which is stable against any number of headings or
  notes. Two rendering tests drive a two-remote dialog, so a misroute fails
  the suite instead of reaching a user.
- **A checkbox names itself: its text goes in the `<label>` beside the box, on
  a row spanning the whole form.** Never in the form's label column. This is
  not a style preference — a `100%`-width input in the neighbouring column
  squeezes the label column to its narrowest word, so
  "Check out the branch after creating it" stacks one word per line. That
  shipped once and looked broken. `renderDialogInputRow()` gives every
  checkbox `colspan="2"`, and the label column stays `white-space: nowrap`
  for short field names only. Two matching rules: an *empty* label cell drops
  its gutter padding (`:empty`), or an unlabelled control is inset from the
  flush-left rows around it; and a row containing a `textarea` top-aligns its
  label, since a label centered against a tall control floats away from the
  text it names.
- **A checkbox's whole row is its hit area, through one shared row pattern**
  (issue #41; W06, then W06F, `2026-11-05`). The row is a
  `<label class="checkRow">` in `media/checkbox.css`: full width,
  `cursor: pointer`, no hover tint (decision Y13). Every dialog checkbox
  (`renderDialogCheckboxInput()`) and every boolean row of the Settings
  popup's Extension tab uses it, so a click anywhere on the row toggles the
  box exactly once. The box carries no cursor of its own and inherits the
  row's; `.checkRow.locked` takes `cursor: help` (the lock hint still hangs
  off the wrapper), and a disabled box takes `cursor: default`. Do not copy
  the pattern per popup: a new checkbox row joins `.checkRow`. Context-menu
  items and dropdown options are already whole-row through their own row
  click handlers and do not use it. The toolbar's "Show Remote Branches" is
  not a popup row; its label still covers only its text. It is also only one
  of the toolbar's two remotes controls: `git-graph-libre.remotesControl`
  (default `"checkbox"`) shows either that quick checkbox or the **Remotes**
  multi-select dropdown (`src/webview/remoteFilter.ts`), never both, since
  the Repository Settings popup already carries the per-remote Hide toggles
  both stay in sync with. Both controls stay in the DOM (the unselected one
  `hidden`, removed from layout by the `[hidden]` rules in
  `media/toolbar.css`) so a settings-hub change swaps them live through
  `updateRemotesControlVisibility()`; the raw-echo arm in
  `applyExtensionSettings` parses the value with `parseRemotesControlMode()`,
  which falls back to `"checkbox"` for anything unknown.
- **A header never scrolls away with its content** (`2026-10-19`, D50/D51).
  A popup's title row and close button, and a pane's section header, stay
  pinned while the body scrolls: `position: sticky; top: 0` on the header,
  with an opaque theme background (for example `--vscode-editorWidget-background`
  or `--vscode-editor-background`, translucent tints layered on top) so
  content doesn't show through. Prefer sticky over moving the scroll to a
  new body element when the container is re-rendered with `innerHTML`,
  which would reset that element's scroll position.
- **The page is locked while any backdrop modal is open** (`2026-12-24`). The
  graph scrolls on `<html>`, so a wheel past a modal's end, or over its
  backdrop, scrolled the graph underneath.
  `html:has(#settingsWidget.active, #worktreeList:not([hidden]), #dialog.active)`
  in `media/dialogs.css` sets `overflow-y: hidden`, and
  `scrollbar-gutter: stable` keeps the graph's width across the Settings popup,
  the Worktrees popup, and modal dialogs. `overscroll-behavior: contain` on a
  popup is not enough: measured in Chrome 159, a wheel over the backdrop still
  scrolled the page. `dialogStyles.test.ts` checks the rule.
- **Measure sticky offsets with `getBoundingClientRect()`, never
  `offsetHeight` or `offsetTop`** (`2026-12-23`). Those two round to whole
  pixels, while at 150% a 1px border is 0.667px high. `--ngg-sticky-top` was
  rounded up that way, and the rows showed through a gap between the toolbar
  and the column headers. To see such a gap in a browser, start Chrome with
  `--force-device-scale-factor=1.5` and a window narrow enough to wrap the
  toolbar; Playwright's `deviceScaleFactor` keeps borders at whole pixels and
  hides it. `tests/webview/topBarScroll.test.ts` checks fractional heights.
  `#controls` keeps `padding: 8px` on all four sides (`2026-12-30`), so once
  `#statusStrip` scrolls out under `#topBar`'s negative sticky `top` the
  toolbar dropdowns keep the same 8px clearance at the top edge as on the
  sides.
- **A full-width row in the commit table spans only the shown columns**
  (`2026-12-23`). Hidden columns are `display: none` and take no slot, so a
  fixed `colspan` that counts them adds an empty column. In the fixed layout
  (after a column was resized) that column takes an equal share of the
  Description column's width. Use `visibleColumnCount()` in
  `src/webview/main.ts` for such a row, never a number.
  `tests/webview/hiddenColumnSpan.test.ts` checks the details panels and the
  empty-table rows.
- **Every dialog opens with a `.dialogTitle` and shares one width floor.**
  All five content builders (`showConfirmationDialog`, `showFormDialog` via
  `renderDialogForm`, `showErrorDialog`, `showActionRunningDialog`, and the tag
  details popup) go through `dialogTitleHtml()`, so the size step and the space
  below it cannot drift apart between popups. The bottom margin is
  `:not(:last-child)`, so a message-only dialog carries no trailing gap above
  its buttons. Hierarchy comes from **size only** — not weight, not caps, not
  an accent on one word, all of which fight the emphasis the messages already
  put on ref names.

  The width floor lives on `#dialog.active`, **not** on `table.dialogForm`.
  It was on the table first, which left form dialogs stable while a
  confirmation sat ~300px and an error ~215px beside a 375px form, so opening
  two dialogs in a row resized the panel under the pointer. `.dialogForm`
  keeps `width: 100%` and relies on that floor: `#dialog.active` is
  `width: max-content`, so a percentage-width table contributes no intrinsic
  width and a form would otherwise shrink to its title line.
- **Dialog forms obey the same control metric as the toolbar** — 28px tall,
  4px radius — and their rows are laid on one 8px rhythm with cells
  **middle-aligned**. They were top-aligned with only a `padding-top`, which
  put every label above the vertical center of its control and is what made
  the forms look misassembled. The label column is a fixed 12px gutter with a
  `max-width` and `white-space: normal`, so a long label wraps instead of
  forcing the dialog past its width cap. Focus rings take
  `outline-offset: 1px` so they clear the input's own border rather than
  drawing on top of it, and buttons are equal-width (`min-width: 78px`) with
  centered text and their own `:focus-visible` ring.
- Dialog markup contract (`showDialog()` in `src/webview/main.ts`): content in
  `.dialogContent`, buttons are `.dialogBtn` divs, the primary action carries
  `dialogBtnPrimary`, and a dismiss-only dialog promotes dismiss to primary.
  Keep ids `dialogAction`/`dialogDismiss` stable; tests and disabled-state CSS
  key off them.
- **An open dialog holds the keyboard focus** (`2026-12-24`,
  `src/webview/dialogFocus.ts`). `showDialog()` in the graph and in the Reflog
  tab focuses the panel, a field may then take the focus, and `hideDialog()`
  returns it to the control that had it. Before that, a dialog without a text
  field left the focus on the toolbar button behind it: the document's Enter
  handler skipped buttons, so Enter clicked Fetch again instead of confirming.
  `isDialogConfirmKey()` therefore skips native controls only *inside* the
  dialog. The handler must `preventDefault()`: the focus is back on the opener
  before the browser's `keypress`, which would click it. jsdom does not
  simulate that click, so tests assert `defaultPrevented`.
  A form that starts with a `text` input gets the caret there (`2026-12-29`).
  A re-render behind an open dialog, such as `renderSettingsWidget()`, must not
  focus its own element; `restore()` finds a replaced opener by its id.
- **A note that follows several inputs is a live note** (`2026-11-29`).
  `{ type: "note", live: (values) => ({ text, blocking? }) }` is asked again
  whenever any input of the form changes, with every input's value (the same
  positions the confirm callback receives). `blocking: true` holds the action
  back like an unfilled required field and draws the same blocked button. Use
  it when what a note says depends on two or more controls, such as the
  autosquash dialog's preview of the message to be written, instead of one
  hand-written note per combination: `dependsOn` can watch only one input, and
  it stays the way to show or hide a row for one input's value. Never set
  `dialog.className` by hand to block a form dialog; the form re-derives it on
  its next change, so a hand-set class lasts only until then.
- **A form that can be wrong says so in the form** (`2026-12-29`). Return
  `error: true` from a live note: it blocks the action like `blocking` and
  draws the note in the error color. Do not validate in the confirm
  callback and call `showErrorDialog()`: the form is already closed by then, so
  the user's text is lost. The issue linking and pull request dialogs did that.
- **Look up the repository state when the dialog is confirmed, not when it
  opens** (`2026-12-29`). `loadRepos` replaces every state object, for example
  when the graph tab is shown again. A change to an object captured earlier is
  sent but not shown, and the next save overwrites it. Capture the repository's
  path and call `updateRepoState(repo, update)`.
- **A dialog gives up the focus before it is emptied** (`2026-12-29`,
  `settleDialogFocus()`). Chromium fires `change` on an edited, focused field
  while it is being removed. Handled after the dialog was hidden, that event
  marked it active again and left an empty panel after Esc. The test DOM doesn't
  fire it, so check changes here in a real browser.
- **Picking several of many uses the `checklist` input** (`2026-12-05`,
  multi-merge; `src/webview/dialogChecklist.ts`). A filter field sits over a
  capped (220px), scrolling block of shared `.checkRow` rows, so the dialog's
  title and buttons stay put however long the list is. Its value is the
  ticked options' values joined by newlines; pair it with a blocking live
  note for a minimum count. Enter in the filter only filters (it stops the
  document's Enter handler). The block resets `white-space` to `normal` and
  makes its rows block-level flex boxes: the form cell is `nowrap`, and
  inherited it laid every inline-flex row on one line, a defect the first
  headless render showed.
- **A result with rows but nothing to confirm uses `showInfoDialog()`**
  (`2026-12-24`, prune merged branches). It takes a ready title, from
  `dialogTitleHtml()` or, for a failure, `errorDialogHtml(title, null)`, and
  the form rows that carry no value (`note`, `group`, `list`), with Dismiss as
  its only button. A `list` entry keeps its own line breaks
  (`white-space: pre-line`), so Git's messages stay readable.
- **A short list of mutually exclusive actions uses one-click buttons, never a
  `<select>` plus a generic submit** (`2026-11-06`, replacing W24's first
  form). After the maintainer's visual review on the same date,
  `showChoiceDialog()` renders one full-width `.dialogBtn.dialogChoice` per
  action in a vertical `.dialogChoices` list. Each row has an octicon, a
  short label and a separate description; long branch names appear in the
  introductory context or description, with `overflow-wrap: anywhere` and
  `min-width: 0` on the text column. The panel has a short title and a
  separate Cancel footer; both stay visible while `.dialogChoiceBody`
  scrolls. Each button acts in one click, the default choice is primary,
  and Cancel is secondary and keyboard-focusable. A native select of
  full-sentence options opened an OS
  dropdown wider than the dialog, repeated the selected value above itself,
  and made every choice two clicks. A choice that needs further input
  ("another name") opens its own dialog from its button — its `Enter`
  keydown must `stopPropagation()`, or the document-level Enter handler
  confirms the dialog it just opened. The rows expose their short label
  through `aria-labelledby` and their explanation through `aria-describedby`.
- Text fields and selects: `--vscode-input-*` (`-background`, `-foreground`,
  `-border`, `-placeholderForeground`), focus ring `--vscode-focusBorder`,
  invalid state `--vscode-inputValidation-errorBackground/-errorBorder`;
  selects prefer `--vscode-dropdown-*`. Control metric: 28px height, 4px
  radius, matching `.toolbarFindInput` and `.toolbarIconButton`.
- **Every `<select>` gets its arrow from `media/select.css`** (`2026-12-29`).
  The browser's own arrow can't be turned, so that file sets
  `appearance: none` and draws the toolbar dropdowns' triangle as a
  background, flipped under `select:open` (Chromium 133 or newer; an older one
  only keeps the arrow pointing down). A select's own rule sets
  `background-color`, never the `background` shorthand, which erases the arrow,
  and keeps 24px of right padding. A new tab that has a select links the file.
  Forced colors drop gradients, so there the browser's arrow comes back. They
  also paint transparent borders, so a border triangle such as the toolbar
  dropdowns' needs `forced-color-adjust: none` and a system color.
  `tests/webview/selectStyles.test.ts` checks this.
- Buttons: `--vscode-button-background/-foreground/-hoverBackground` for
  primary, `--vscode-button-secondary*` for secondary, 2px radius like native
  VS Code buttons.
- Context menus: `--vscode-menu-*` (`-background`, `-foreground`, `-border`,
  `-selectionBackground/-selectionForeground`, `-separatorBackground`), 5px
  menu radius, 3px item radius, 4px menu padding. The items set a menu's
  width, never its header (`2026-11-08`): `.contextMenuHeader` has
  `contain: inline-size`, so a long caption wraps, and a menu with a header
  is at least 280px wide so its title stays on one line. Before that, a
  worktree's path and state stretched the branch menu across the window.
  That header now keeps only its title, "Checked out in another worktree"
  (maintainer, `2026-11-08`). The caption naming the worktree's folder, path
  and state is gone, reversing that part of W11. Where the branch is checked
  out is on its badge's worktree marker tooltip and in the Worktrees list.
  Under that header the holding worktree's own actions form one group at the
  top: Open Worktree…, then Lock or Unlock and Move, or Remove Stale Worktree
  Entry and Repair for a missing folder, then Prune Stale Worktrees…. The
  branch's actions follow after a divider (maintainer, `2026-11-08`;
  `branchWorktreeItems`). Before, all but Open Worktree came after Delete,
  Merge and Rebase.
- A `null` in a menu's item list is a divider. A hidden item is
  `undefined` (`ContextMenuElement`), which `normalizeContextMenuItems`
  leaves out; a hidden item written as `null` draws a divider in its place.
  The hidden Pull of a branch in another worktree did that between Push and
  Delete.
- **One text column per menu.** A checkable item carries `checked`, which
  draws its mark in the menu's check slot (`role="menuitemcheckbox"`,
  `aria-checked`); never type `✓ ` into a title, which indents only the
  checked titles. Where any item can be checked, plain items and the
  header reserve the same slot, so every title starts at the same place.
  The header lines up with what it heads: its rule is inset as far as a
  divider, and its title starts where the items' text starts.
- **No popup may grow wider than its cap, or scroll sideways, for a word it
  cannot break** (`2026-11-08`). A path, ref name or Git message has no break
  point of its own, so inside a width cap it scrolled the dialog sideways.
  `#dialog.active`, `#worktreeList` and `.contextMenuHeaderCaption` carry
  `overflow-wrap: anywhere`, which is inherited by everything in them and
  breaks a word only where nothing else fits. Use `anywhere` rather than
  `break-word`, because only `anywhere` also lets a table cell shrink. A new
  popup takes the same rule on its container, and `dialogStyles.test.ts`
  checks the three. Nowrap cells, such as the dialog label column, are
  unaffected. They must hold only short text.
- Paths in running text: a dialog sentence names a worktree by its folder
  (`worktreeFolderName`), with the full path in a `title` on hover. The full
  path stays where it is the subject, such as the option that removes that
  worktree (`2026-11-08`, the Delete Branch dialog).
- Dropdown widget: control on `--vscode-dropdown-*`, option list on
  `--vscode-dropdown-listBackground` plus `--vscode-list-*` hover/selection
  tokens, filter input on the input tokens above. The open menu is a flex
  column in which the filter row — the input plus, in multi-selects, the
  invert-selection button — is a fixed header (`flex: none`) and only
  `.dropdownOptions` scrolls; never put `overflow-y: auto` back on
  `.dropdownMenu`, which scrolls the header away together with the list
  (maintainer fix, `2026-10-16`; pinned in `dialogStyles.test.ts`).
  A multi-select list draws the entries that clear all others first, then the
  ones selected when it opened, then the rest (PF6); the order is frozen by
  value until it closes, and `data-id` stays the position in `options`.
- **Forced settings use a locked control, never prose and never a missing
  control.** When the git command behind a dialog does not let the user choose
  a value, show the **same control in the same place**, in its forced state,
  and explain it there. Concretely: keep the real `input`, keep it `checked`
  (or whatever the forced value is) so the submitted payload is honest, mark
  it `aria-disabled="true"` with `aria-describedby` pointing at the reason,
  give the row `cursor: help` and a `?` marker, and reveal a
  `.dialogLockHint` bubble on `:hover` and `:focus-within`. Add
  `lock: { reason }` to the `DialogInput` rather than inventing a variant.

  Three things are deliberate and should not be "simplified":

  - **Not `disabled`.** A disabled control leaves the tab order and greys
    out the very value the user is trying to read, exactly when they most
    want to know why it will not move. It stays enabled and refuses the
    change instead.
  - **Not a `note`.** A paragraph explaining that a checkbox would have been
    pointless is worse than the checkbox: the user loses the row they were
    looking for and has to read prose to find out what the setting is. The
    `note` input still exists for genuine asides (lightweight tags), not for
    this.
  - **The value is re-asserted on a microtask**, not inside the click
    handler. A checkbox is toggled by the pre-click activation steps *before*
    listeners run and reverted *after* them, so an assignment in the handler
    is overwritten; `queueMicrotask` lands after the activation steps finish
    and holds whatever an engine does in between. `preventDefault()` is what
    refuses the toggle in a real browser and stays.

  The first use is the Create Branch from Stash dialog: `git stash branch`
  always checks the branch out (verified against git `2.55.0`), so its
  "Check out" checkbox is locked on. Apply the same treatment to any future
  forced option.
- Checkboxes: keep the native `input[type="checkbox"]` and restyle it with
  `appearance: none` plus a themed box (`--vscode-checkbox-background` /
  `--vscode-checkbox-border` with `--ngg-*` OKLCH fallbacks, 3px radius in the
  existing 3–4px family). The box stays **neutral whether set or unset** — the
  tick alone marks the state, and the tick takes
  `--vscode-checkbox-foreground` with `currentColor` behind it. An accent fill
  on `:checked` was tried and **rejected by the maintainer**: at 16px, beside
  the toolbar's other neutral controls, a saturated square pulls far more
  attention than the setting it represents. Do not reintroduce it; a CSS
  regression test scans every checkbox box rule for the button tokens. The
  tick is an `::after` shape
  clipped with `clip-path: polygon(...)` in **percentages**, never pasted SVG
  paths (`octicon()` is unavailable from CSS) and never a rotated border — a
  percentage clip scales with the box, so a compact variant needs no tick
  metrics of its own, while a rotated border needs hand-tuned `left`/`top` per
  size and leaves blunt ends where the two arms meet. `:focus-visible` rings
  `--vscode-focusBorder` at `outline-offset: 2px`, `:disabled` dims, and every
  checkbox rule set carries `@media (forced-colors: active)` and
  `@media (prefers-reduced-motion: reduce)` counterparts.
- Icons: render icons through `octicon(name, className?)` from the generated
  `src/octicons.ts` module (16px octicons, MIT). Add names to
  `scripts/generate-octicons.js` and regenerate with `pnpm run icons:generate`;
  never hand-edit the generated file or paste raw SVG paths. Icons inherit
  color from the surrounding element via `fill="currentColor"` and can be
  recolored with CSS `fill` rules. The webview-facing catalog stays in
  `src/webview/utils/icons.ts` (`svgIcons`); octicons has no spinner, so
  `svgIcons.loading` reuses the `sync` octicon with the CSS rotation
  animation.
- Selection identity: commit rows expose their graph color through
  `--git-graph-color` (published per `data-color` index by
  `src/extension/webviewHtml.ts`). The selected row background is
  `color-mix(in oklab, var(--git-graph-color) 18%, var(--ngg-transparent))`
  (26% on hover) plus a 3px inset left accent bar, so selection matches the
  commit dot hue instead of a flat list color. Reuse this pattern for future
  per-commit emphasis instead of introducing new solid selection colors.
  Interpolate `color-mix()` in `oklab`, never `srgb`: every mix here runs
  toward the transparent token, and only the rectangular space keeps the tint
  hue-stable unconditionally (no reliance on the polar powerless-component
  rule). `oklch` is out for the same reason — obvious beats subtle.
- Graph palette: defaults are OKLCH with uniform lightness and chroma and
  hue-only variation (`oklch(59% 0.21 <hue>)`, 12 hues). Keep any palette
  change uniform in L/C unless the maintainer asks otherwise; users may still
  configure HEX/RGB/OKLCH values. The defaults live in two places that must
  stay identical: the manifest default for `git-graph-libre.graphColors` and
  `DEFAULT_GRAPH_COLORS` in `src/config.ts`. Earlier lightness values quoted in
  the dated slice notes below are historical.
- **Status strip visibility (`git-graph-libre.showStatusStrip`, default `true`).**
  Turning the setting off hides `#statusStrip` with the `hidden` attribute and
  `.statusStrip[hidden] { display: none; }`, while `#statusStrip` always stays
  in the document and keeps being updated so `setStatusStrip()`,
  `statusStripShows()`, `setEngineState()`, and the Statistics button continue
  to read and write it. While the strip is off, its live status line, extension
  version, and inline component details (`renderComponentDetails()` with both
  diagnostics and log links) render at the top of the Settings popup's
  Extension tab (`#settingsStatusSection`, hidden while the extension search
  has text) with no hover, focus, or right-click behavior, and neither the
  Components popup nor the hidden menu can be opened.
- **Status strip states.** `data-state` (ready, loading, action, error) and
  `data-engine` (active, off, unavailable) are independent.
  Ready-and-unavailable is amber and shows the "Rust engine unavailable"
  note; ready-and-off shows the Ready green as a hollow ring with a
  "Rust off" note — lit versus unlit, never amber, so an accidental
  `git-cli` is discoverable without reading as a fault (maintainer reversal
  of the stays-green decision, `2026-10-16`; each note's reveal names its
  own span id so the two never show together). Busy and error keep their
  own look. Anything that pops out of the
  strip must be parented on `body` with `position: fixed`, because the strip
  clips its overflow and scrolls out of view under `#topBar`'s negative sticky
  `top` when ready (staying pinned at `top: 0` while busy or in error). The
  component popup uses the editor hover tokens, like `.dialogLockHint`.
- CSS regression coverage lives in `tests/webview/dialogStyles.test.ts` and
  `tests/webview/tableStyles.test.ts`; extend those when adding UI styles.
