// SPDX-License-Identifier: AGPL-3.0-or-later

import { describe, expect, it } from "vitest";
import { readDropdownCss, readWebviewCss } from "./utils/webviewCss";

const css = readWebviewCss();
const dropdownCss = readDropdownCss();

function ruleFor(source: string, selector: string): string {
  const escaped = selector.replaceAll(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const matches = [...source.matchAll(new RegExp(`^${escaped}\\s*\\{[^}]+\\}`, "gm"))];
  return matches.at(-1)?.[0] ?? "";
}

describe("dialog styles", () => {
  it("breaks a path that does not fit instead of widening a popup", () => {
    // A worktree path once scrolled the panel sideways, and stretched the
    // worktree list and a menu header caption.
    for (const selector of ["#dialog.active", "#worktreeList", ".contextMenuHeaderCaption"]) {
      expect(ruleFor(css, selector), selector).toContain("overflow-wrap: anywhere;");
    }
  });

  it("renders the dialog panel with editor widget theme tokens", () => {
    const dialog = ruleFor(css, "#dialog.active");

    expect(dialog).toContain("var(--vscode-editorWidget-background");
    expect(dialog).toContain("var(--vscode-editorWidget-foreground");
    expect(dialog).toContain("var(--vscode-editorWidget-border");
    expect(dialog).toContain("border-radius: 6px;");
    expect(dialog).toContain("text-align: left;");
  });

  it("dims the page behind modal dialogs", () => {
    expect(css).toContain("--ngg-backdrop: oklch(");
    expect(ruleFor(css, "#dialogBacking.active")).toContain(
      "background-color: var(--ngg-backdrop);"
    );
  });

  it("styles dialog text fields and selects with input theme tokens", () => {
    expect(css).toContain('#dialog table.dialogForm input[type="text"],');
    expect(css).toContain("#dialog table.dialogForm textarea,");
    expect(css).toContain("var(--vscode-input-background)");
    expect(css).toContain("var(--vscode-input-foreground)");
    expect(css).toContain("var(--vscode-input-border");
    expect(css).toContain("var(--vscode-input-placeholderForeground)");
    expect(ruleFor(css, "#dialog table.dialogForm select")).toContain(
      "var(--vscode-dropdown-background"
    );
    expect(css).toContain("resize: vertical;");
    expect(ruleFor(css, '#dialog.inputInvalid table.dialogForm input[type="text"]')).toContain(
      "var(--vscode-inputValidation-errorBorder"
    );
    // The refused name's reason sits under its field, in the error tokens.
    expect(ruleFor(css, "#dialog .dialogInputError")).toContain(
      "var(--vscode-inputValidation-errorForeground"
    );
    expect(ruleFor(css, "#dialog .dialogInputError:empty")).toContain("display: none;");
  });

  it("keeps the lines of Git's messages in a dialog list", () => {
    expect(ruleFor(css, "#dialog .dialogList")).toContain("white-space: pre-line;");
  });

  it("styles dialog buttons like VS Code buttons", () => {
    const secondary = ruleFor(css, ".dialogBtn");
    const primary = ruleFor(css, ".dialogBtn.dialogBtnPrimary");

    expect(secondary).toContain("var(--vscode-button-secondaryBackground");
    expect(secondary).toContain("var(--vscode-button-secondaryForeground");
    expect(primary).toContain("var(--vscode-button-background");
    expect(primary).toContain("var(--vscode-button-foreground");
    expect(css).toContain(".dialogBtn:hover");
    expect(css).toContain("var(--vscode-button-hoverBackground");
    expect(ruleFor(css, "#dialog .dialogActions")).toContain("justify-content: flex-end;");
  });

  it("keeps choice actions aligned and long refs inside the dialog", () => {
    const choices = ruleFor(css, "#dialog .dialogChoices");
    const choice = ruleFor(css, "#dialog .dialogChoice");

    expect(choices).toContain("display: flex;");
    expect(choices).toContain("flex-direction: column;");
    expect(choice).toContain("width: 100%;");
    expect(choice).toContain("text-align: left;");
    expect(choice).toContain("white-space: normal;");
    expect(choice).toContain("height: auto;");
    expect(ruleFor(css, "#dialog .dialogChoiceText")).toContain("min-width: 0;");
    expect(ruleFor(css, "#dialog .dialogChoiceText")).toContain("overflow-wrap: anywhere;");
    expect(ruleFor(css, "#dialog .dialogChoiceMessage")).toContain("overflow-wrap: anywhere;");
    expect(ruleFor(css, "#dialog.choiceDialog")).toContain("width: min(480px, 90vw);");
    expect(ruleFor(css, "#dialog .dialogChoiceBody")).toContain("overflow-y: auto;");
    expect(ruleFor(css, "#dialog.choiceDialog .dialogTitle")).toContain("flex: none;");
    expect(ruleFor(css, "#dialog.choiceDialog .dialogActions")).toContain("flex: none;");
  });

  it("styles dialog form notes as wrapping secondary text", () => {
    const noteCell = ruleFor(css, "#dialog table.dialogForm td.dialogFormNoteCell");
    const note = ruleFor(css, "#dialog table.dialogForm .dialogFormNote");

    // The surrounding dialogForm cells are nowrap; a note sentence must wrap.
    expect(noteCell).toContain("white-space: normal;");
    expect(note).toContain("var(--vscode-descriptionForeground, var(--ngg-neutral-icon))");
  });

  it("widens a dialog with a folder field and spans every select across its form", () => {
    expect(ruleFor(css, "#dialog.active:has(.dialogFormFolder)")).toContain(
      "max-width: min(560px, 90vw);"
    );
    // One width rule for selects in every form, not only single-row ones.
    expect(css).not.toContain("table.dialogForm.single select");
    const selectRules = [...css.matchAll(/^#dialog table\.dialogForm select\s*\{[^}]+\}/gm)].map(
      (match) => match[0]
    );
    expect(selectRules.some((rule) => rule.includes("width: 100%;"))).toBe(true);
  });

  it("gives a dialog list its own capped, scrolling block at body size", () => {
    const list = ruleFor(css, "#dialog .dialogList");
    const cell = ruleFor(css, "#dialog table.dialogForm td.dialogFormListCell");
    const note = ruleFor(css, "#dialog .dialogListNote");

    // The list replaced markup inside the title: it scrolls alone, so the
    // dialog's buttons stay put whatever its length.
    expect(list).toContain("max-height: 180px;");
    expect(list).toContain("overflow-y: auto;");
    expect(list).toContain("font-size: 13px;");
    expect(cell).toContain("white-space: normal;");
    expect(note).toContain("var(--vscode-descriptionForeground");
  });

  it("marks dialog errors with error tokens and a readable reason block", () => {
    expect(css).toContain("--ngg-error: oklch(");
    // The icon keeps its own column, so a wrapped message never runs under it.
    expect(ruleFor(css, "#dialog .dialogErrorTitle")).toContain("display: flex;");
    expect(ruleFor(css, "#dialog .dialogErrorIcon")).toContain("flex: none;");
    expect(ruleFor(css, "#dialog .dialogErrorText")).toContain("min-width: 0;");
    expect(ruleFor(css, "#dialog .dialogErrorIcon svg")).toContain("var(--vscode-errorForeground");
    const reason = ruleFor(css, "#dialog .errorReason");
    expect(reason).toContain("var(--vscode-textCodeBlock-background");
    expect(reason).toContain("word-break: break-word;");
  });

  it("draws checkboxes as themed boxes with a CSS tick from one shared rule set", () => {
    expect(css).toContain("--ngg-accent: oklch(");
    // Every checkbox site joins the same shared selectors; the native input
    // stays and only its paint is replaced.
    for (const site of [
      '#dialog table.dialogForm input[type="checkbox"],',
      '.settingsExtensionInput[type="checkbox"],',
      '.rebaseEditorCheckbox[type="checkbox"],',
      "#showRemoteBranchesCheckbox {"
    ]) {
      expect(css).toContain(site);
    }
    expect(css).toContain("appearance: none;");
    expect(css).toContain("border-radius: 3px;");
    // The resting box leads with VS Code's own checkbox tokens so it matches
    // native controls, and falls back to the repo's OKLCH neutrals.
    expect(css).toContain(
      "background-color: var(--vscode-checkbox-background, var(--ngg-neutral-overlay-subtle));"
    );
    expect(css).toContain(
      "border: 1px solid var(--vscode-checkbox-border, var(--ngg-neutral-border-strong));"
    );
    expect(css).not.toContain("accent-color");
    // The box stays neutral whether set or unset — the tick alone marks the
    // state. An accent fill was tried and rejected as too loud at 16px, so no
    // checkbox box rule may paint itself with the button accent. Scoped to
    // checkbox rules: buttons elsewhere use that token legitimately.
    const checkboxBoxRules = [...css.matchAll(/([^{}]*checkbox[^{}]*)\{([^}]*)\}/gi)].filter(
      ([, selector]) => !selector.includes("::after")
    );
    expect(checkboxBoxRules.length).toBeGreaterThan(0);
    for (const [, , body] of checkboxBoxRules) {
      expect(body).not.toContain("--vscode-button-background");
      expect(body).not.toContain("--vscode-button-hoverBackground");
    }
    expect(css).toContain("background-color: var(--vscode-checkbox-foreground, currentColor);");
    // The tick is a clipped shape, not a rotated border: one rule scales to
    // every box size, so no per-site tick metrics exist to drift.
    expect(css).toContain(
      "clip-path: polygon(41% 79%, 11% 51%, 20% 41%, 41% 61%, 80% 20%, 89% 30%);"
    );
    expect(css).not.toContain("border-width: 0 2px 2px 0;");
    expect(css).not.toContain("transform: rotate(45deg);");
    // Mixed state, hover feedback, focus ring, and disabled dimming.
    expect(css).toContain(":indeterminate::after");
    expect(css).toContain("background-color: var(--ngg-neutral-overlay-medium);");
    expect(css).toContain("outline: 1px solid var(--vscode-focusBorder);");
    // High-contrast and reduced-motion counterparts travel with the pattern.
    expect(css).toContain("@media (forced-colors: active)");
    expect(css).toContain("@media (prefers-reduced-motion: reduce)");
  });

  it("aligns form rows on one control metric with a lifted focus ring", () => {
    // Cells were top-aligned with only a top pad, so every label sat above the
    // vertical center of its 28px control. One rhythm, middle-aligned.
    // #dialog.active is width:max-content, so a purely percentage-width form
    // contributes no intrinsic width and would collapse to its title line.
    // The floor lives on the dialog, not the table, so every popup shape
    // shares one baseline width instead of only the form ones.
    expect(ruleFor(css, "#dialog table.dialogForm")).toContain("width: 100%;");
    expect(ruleFor(css, "#dialog.active")).toContain("min-width: min(340px, 90vw);");
    const cell = ruleFor(css, "#dialog table.dialogForm td");
    expect(cell).toContain("vertical-align: middle;");
    expect(cell).toContain("padding: 4px 0;");
    expect(css).toContain("#dialog table.dialogForm tr:first-child td");
    // The label column is a gutter for short field names and stays nowrap.
    // Allowing it to wrap was tried and reverted: the 100%-width input beside
    // it squeezes the column to its narrowest word, stacking a long label one
    // word per line. Long self-naming controls span both columns instead.
    const labelCell = ruleFor(css, "#dialog table.dialogForm.multi td:nth-child(1)");
    expect(labelCell).toContain("padding-right: 12px;");
    expect(labelCell).not.toContain("white-space: normal;");
    expect(ruleFor(css, "#dialog table.dialogForm td")).toContain("white-space: nowrap;");
    // The ring clears the input border instead of drawing on top of it.
    expect(css).toContain("outline-offset: 1px;");
    // An unlabelled row must not reserve the gutter, or its control is inset
    // from the flush-left rows around it.
    expect(css).toContain("#dialog table.dialogForm.multi td:nth-child(1):empty");
    // A label sits at the first line of a multi-line control, not centered
    // against its full height.
    expect(css).toContain("#dialog table.dialogForm tr:has(textarea) td");
    // Buttons are equal-width with centered text and a visible focus ring.
    const button = ruleFor(css, ".dialogBtn");
    expect(button).toContain("min-width: 78px;");
    expect(button).toContain("justify-content: center;");
    expect(css).toContain(".dialogBtn:focus-visible");
  });

  it("gives a remote group a visible extent, not just a heading", () => {
    // A heading marks where a group starts; without marking its members the
    // rows after it still read as part of it, which left "Set upstream" —
    // git push -u, a different concept — looking like one of the remotes.
    const heading = ruleFor(css, "#dialog table.dialogForm .dialogFormGroup");
    expect(heading).toContain("var(--vscode-descriptionForeground");
    expect(heading).not.toContain("text-transform");
    // The rule sits on the cell so it runs unbroken down the group; on the
    // row's span the row padding cuts it into dashes.
    expect(css).toContain("#dialog table.dialogForm td:has(> .dialogFormCheckbox.grouped)");
    const member = ruleFor(css, "#dialog table.dialogForm td:has(> .dialogFormCheckbox.grouped)");
    expect(member).toContain("border-left: 2px solid");
    expect(member).toContain("padding-left: 10px;");
  });

  it("shows a forced setting as a locked control, not prose or a disabled box", () => {
    // The standing rule: a setting the git command does not allow the user to
    // change keeps its real control, stays focusable and full-contrast, takes
    // a help cursor, and explains itself in a bubble on hover or focus.
    // A self-naming control spans the form, so its text stays beside the box
    // instead of being squeezed into the label column one word per line.
    expect(css).toContain("#dialog table.dialogForm .dialogFormCheckbox > .checkRow");
    expect(ruleFor(css, ".checkRow.locked")).toContain("cursor: help;");
    const hint = ruleFor(css, ".dialogLockHint");
    expect(hint).toContain("visibility: hidden;");
    expect(hint).toContain("var(--vscode-editorHoverWidget-background");
    // Toggled by visibility rather than display, so appearing cannot reflow
    // the dialog underneath it.
    expect(hint).not.toContain("display: none;");
    expect(css).toContain(".dialogFormCheckbox.locked:focus-within > .dialogLockHint");
    expect(css).toContain(".dialogFormCheckbox.locked:hover > .dialogLockHint");
    // The glyph is a marker, never the explanation itself.
    expect(ruleFor(css, ".dialogLockGlyph")).toContain("border-radius: 50%;");
  });

  it("makes a whole checkbox row the hit area through one shared row pattern", () => {
    // Issue #41: every popup's checkbox sits inside the shared .checkRow
    // label, which fills its row and takes the pointer. The dialog wrapper
    // and the label fill the form row and stay inline-level, so grouped and
    // single rows keep their heights. No popup keeps a copy of the rule.
    const row = ruleFor(css, ".checkRow");
    expect(row).toContain("display: inline-flex;");
    expect(row).toContain("width: 100%;");
    expect(row).toContain("cursor: pointer;");
    const wrapper = ruleFor(css, "#dialog table.dialogForm .dialogFormCheckbox");
    expect(wrapper).toContain("display: inline-block;");
    expect(wrapper).toContain("width: 100%;");
    expect(wrapper).not.toContain("cursor");
    const label = ruleFor(css, "#dialog table.dialogForm .dialogFormCheckbox > .checkRow");
    // The box sits at the first line, not centered between two wrapped lines.
    expect(label).toContain("align-items: flex-start;");
    expect(label).toContain("white-space: normal;");
    expect(label).not.toContain("cursor");
    expect(css).not.toContain('td[colspan="2"] > .dialogFormCheckbox');
    expect(css).not.toContain(".dialogFormCheckbox:not(.locked)");
    // A locked row takes the help cursor across the whole row, and is kept
    // out of the pointer rule above.
    expect(ruleFor(css, ".checkRow.locked")).toContain("cursor: help;");
    expect(ruleFor(css, ".checkRow.locked")).not.toContain("pointer");
    // A disabled box gets no pointer, and its row gets none either.
    expect(ruleFor(css, '.checkRow:has(> input[type="checkbox"]:disabled)')).toContain(
      "cursor: default;"
    );
    // The row has no hover tint of its own; the box keeps its hover feedback.
    expect(css).not.toMatch(/\.checkRow[^{]*:hover[^{]*\{/);
    // The box takes its row's cursor instead of its own pointer, so a locked
    // row shows the help cursor over the box too.
    const boxBase = css.slice(css.indexOf('#dialog table.dialogForm input[type="checkbox"],'));
    expect(boxBase.slice(0, boxBase.indexOf("}"))).not.toContain("cursor:");
    // The toolbar's quick checkbox is not a popup row: the box itself is the
    // pointer target.
    expect(css).toContain("#showRemoteBranchesCheckbox {");
    expect(ruleFor(css, "#showRemoteBranchesCheckbox")).toContain("cursor: pointer;");
    // Settings toggles keep their grid layout inside the shared label.
    expect(ruleFor(css, ".settingsExtensionRow")).toContain("display: grid;");
  });

  it("keeps repository settings as a viewport popup above graph chrome", () => {
    const backing = ruleFor(css, "#settingsWidgetBacking");
    const popup = ruleFor(css, "#settingsWidget");
    const dialog = ruleFor(css, "#dialog.active");

    expect(backing).toContain("position: fixed;");
    expect(backing).toContain("z-index: 300;");
    expect(popup).toContain("position: fixed;");
    expect(popup).toContain("height: min(760px, calc(100vh - 32px));");
    expect(popup).toContain("z-index: 301;");
    expect(dialog).toContain("z-index: 401;");
  });

  it("locks the page while any backdrop modal is open so the graph cannot scroll", () => {
    // The graph scrolls on <html>. Containing a modal's own overscroll would
    // still let a wheel over its backdrop through.
    expect(ruleFor(css, "html")).toContain("overflow-y: scroll;");
    const lock = ruleFor(
      css,
      "html:has(#settingsWidget.active, #worktreeList:not([hidden]), #dialog.active)"
    );
    expect(lock).toContain("overflow-y: hidden;");
    expect(lock).toContain("scrollbar-gutter: stable;");
  });

  it("pins the settings popup head (title, close button, tabs) while the body scrolls", () => {
    const popup = ruleFor(css, "#settingsWidget");
    const head = ruleFor(css, ".settingsWidgetHead");
    const panel = ruleFor(css, ".settingsTabPanel");

    // The popup is the scroll container and carries no padding, so nothing
    // scrolls visibly above the pinned head.
    expect(popup).toContain("overflow: auto;");
    expect(popup).toContain("padding: 0;");
    expect(head).toContain("position: sticky;");
    expect(head).toContain("top: 0;");
    expect(head).toContain("z-index: 2;");
    expect(head).toContain("background-color: var(--vscode-editorWidget-background");
    expect(panel).toContain("padding: 0 16px 16px;");
  });

  it("styles settings tabs and graph color editors with stable dimensions", () => {
    const tabs = ruleFor(css, ".settingsTabs");
    const tab = ruleFor(css, ".settingsTab");
    const selectedTab = ruleFor(css, '.settingsTab[aria-selected="true"]');
    const extensionRow = ruleFor(css, ".settingsExtensionRow");
    const swatch = ruleFor(css, ".settingsColorSwatch");

    expect(tabs).toContain("display: flex;");
    expect(tabs).toContain("var(--vscode-panel-border");
    expect(tab).toContain("min-width: 96px;");
    expect(tab).toContain("height: 30px;");
    expect(selectedTab).toContain("var(--vscode-panelTitle-activeBorder");
    expect(extensionRow).toContain("grid-template-columns: minmax(220px, 360px) minmax(0, 1fr);");
    expect(css).toContain(".settingsTabPanel[hidden]");
    expect(css).toContain(".settingsGraphColorsEditor");
    expect(swatch).toContain("width: 18px;");
    expect(swatch).toContain("height: 18px;");
    expect(swatch).toContain("background-color: var(--settings-swatch);");
  });

  it("styles the extension settings search bar with VS Code input tokens and hidden-row rules", () => {
    const input = ruleFor(css, ".settingsExtensionSearchInput");
    const placeholder = ruleFor(css, ".settingsExtensionSearchInput::placeholder");
    const focus = ruleFor(css, ".settingsExtensionSearchInput:focus");
    const clear = ruleFor(css, ".settingsExtensionSearchClear");

    expect(input).toContain("height: 28px;");
    expect(input).toContain("border-radius: 4px;");
    expect(input).toContain("var(--vscode-input-background");
    expect(input).toContain("var(--vscode-input-foreground");
    expect(input).toContain("var(--vscode-input-border");
    expect(placeholder).toContain("var(--vscode-input-placeholderForeground");
    expect(focus).toContain("var(--vscode-focusBorder");
    expect(clear).toContain("background-color: var(--ngg-transparent);");
    expect(css).toContain(".settingsExtensionGroup[hidden],");
    expect(css).toContain(".settingsExtensionRow[hidden],");
    expect(css).toContain(".settingsExtensionSearchClear[hidden],");
    expect(css).toContain(".settingsExtensionSearchCount[hidden],");
    expect(css).toContain(".settingsExtensionSearchEmpty[hidden] {");
    const groupDesc = ruleFor(css, ".settingsGroupDescription");
    expect(groupDesc).toContain("grid-column: 2;");
    expect(groupDesc).toContain("var(--vscode-descriptionForeground, var(--ngg-neutral-icon))");
  });

  it("keeps the context menu on menu theme tokens with rounded grouping", () => {
    const menu = ruleFor(css, "#contextMenu");

    expect(menu).toContain("var(--vscode-menu-background)");
    expect(menu).toContain("var(--vscode-menu-border");
    expect(menu).toContain("border-radius: 5px;");
    expect(menu).toContain("box-sizing: border-box;");
    expect(menu).toContain("overflow-y: auto;");
    expect(ruleFor(css, "#contextMenu li.contextMenuItem")).toContain("border-radius: 3px;");
    expect(ruleFor(css, "#contextMenu li.contextMenuDivider")).toContain(
      "var(--vscode-menu-separatorBackground"
    );
  });

  it("styles dropdowns with dropdown, list, and input theme tokens", () => {
    expect(ruleFor(dropdownCss, ".dropdownCurrentValue")).toContain(
      "var(--vscode-dropdown-background"
    );
    expect(ruleFor(dropdownCss, ".dropdownMenu")).toContain("var(--vscode-dropdown-listBackground");
    expect(ruleFor(dropdownCss, ".dropdownOption.selected")).toContain(
      "var(--vscode-list-activeSelectionBackground"
    );
    const filterInput = ruleFor(dropdownCss, ".dropdownFilterInput");
    expect(filterInput).toContain("var(--vscode-input-background)");
    expect(filterInput).toContain("var(--vscode-input-foreground)");
    expect(dropdownCss).toContain(".dropdownFilterInput:focus");
    expect(dropdownCss).toContain("var(--vscode-focusBorder)");
  });

  it("keeps the dropdown filter row fixed while only the option list scrolls", () => {
    const menu = ruleFor(dropdownCss, ".dropdownMenu");
    // The menu is the frame, not the scroll region: if it scrolls, the
    // filter input and the invert-selection button scroll away with it.
    expect(menu).toContain("flex-direction: column;");
    expect(menu).toContain("overflow: hidden;");
    expect(menu).not.toContain("overflow-y: auto;");
    expect(ruleFor(dropdownCss, ".dropdown.dropdownOpen .dropdownMenu")).toContain(
      "display: flex;"
    );
    expect(ruleFor(dropdownCss, ".dropdownFilter")).toContain("flex: none;");
    const options = ruleFor(dropdownCss, ".dropdownOptions");
    expect(options).toContain("overflow-y: auto;");
    // Without this a flex item refuses to shrink below its content and
    // the list pushes past the menu's max-height instead of scrolling.
    expect(options).toContain("min-height: 0;");
  });

  it("keeps the details row free of the legacy bottom separator", () => {
    expect(css).not.toContain("#commitDetails td:after");
  });

  it("shows the commit dot hue on the details resize grip line hover", () => {
    const gripHover =
      css.match(
        /#commitDetailsResizeHandle:hover:before,\s*#commitDetailsResizeHandle:focus-visible:before \{[^}]+\}/
      )?.[0] ?? "";

    expect(gripHover).toContain(
      "background-color: var(--git-graph-color, var(--vscode-focusBorder, var(--ngg-neutral-border-heavy)));"
    );
    // The grab area itself stays transparent; only the grip line takes the hue
    expect(css).not.toMatch(
      /#commitDetailsResizeHandle:hover,\s*#commitDetailsResizeHandle:focus-visible \{/
    );
  });

  it("tints selected commit rows with their own graph dot color", () => {
    const selectedRow = css.match(
      /#commitTable tr\.commit\.commitDetailsOpen td,[^{]+\{[^}]+color-mix\([^}]+\}/
    )?.[0];

    expect(selectedRow).toBeDefined();
    expect(selectedRow).toContain("var(--git-graph-color");
    expect(selectedRow).toContain("var(--ngg-transparent)");
    // The open uncommitted row shares the rule so it tints gray, not blue.
    expect(selectedRow).toContain("#commitTable tr.unsavedChanges.commitDetailsOpen td");
  });

  it("lays out the tag details popup as a structured, non-squeezed grid", () => {
    const variant = ruleFor(css, "#dialog.tagDetails");
    const fields = ruleFor(css, "dl.tagDetailsFields");

    // The variant replaces the generic shrink-to-fit width with a predictable
    // budget so hashes and messages are not squeezed into a narrow column.
    expect(variant).toContain("width: min(460px, 90vw);");
    // The fields are a two-column label/value grid, not inline <b>/<br> flow.
    expect(fields).toContain("display: grid;");
    expect(fields).toContain("grid-template-columns: max-content 1fr;");
    // Labels use the description-foreground token like other secondary text.
    expect(ruleFor(css, "dl.tagDetailsFields dt")).toContain(
      "var(--vscode-descriptionForeground, var(--ngg-neutral-icon))"
    );
    // Values wrap long hashes/emails instead of overflowing the panel.
    expect(ruleFor(css, "dl.tagDetailsFields dd")).toContain("word-break: break-word;");
    // The message row spans the full grid width and preserves line breaks.
    expect(ruleFor(css, ".tagDetailsMessage")).toContain("grid-column: 1 / -1;");
    expect(ruleFor(css, ".tagDetailsMessage")).toContain("white-space: pre-wrap;");
    // Copy actions sit in a wrapping flex row.
    expect(ruleFor(css, ".tagDetailsActions")).toContain("display: flex;");
    expect(ruleFor(css, ".tagDetailsActions")).toContain("flex-wrap: wrap;");
  });

  it("uses the default ref border for signed tags while the tag icon keeps commit color", () => {
    const signedRef = ruleFor(css, ".gitRef.tag.signed");

    // The signed tag shares the default neutral border with every other ref so
    // all tags read consistently; only the green verified badge distinguishes it.
    expect(signedRef).toContain("border-color: var(--ngg-neutral-border-heavy);");
    expect(signedRef).not.toContain("border-color: var(--ngg-signed-ref);");
    // The tag icon background must NOT be overridden for signed tags, so it
    // keeps the commit color like every other ref icon. The only signed > svg
    // rule zeroes the right margin so the verified badge sits flush.
    const signedSvg = ruleFor(css, ".gitRef.tag.signed > svg");
    expect(signedSvg).not.toContain("background-color");
    expect(signedSvg).toContain("margin-right: 0;");
    // The verified badge carries the signature distinction on the green fill.
    // It is square (no border-radius) so there is no gap where it meets the
    // tag icon's commit-color background and the badge reads consistently.
    const badge = ruleFor(css, ".gitRefSignedBadge");
    expect(badge).toContain("background-color: var(--ngg-signed-ref);");
    expect(badge).toContain("border-radius: 0;");
    expect(badge).toContain("border-radius: 0;");
  });

  it("styles remote sublabels with an italic name and an OKLCH divider", () => {
    const alias = ruleFor(css, ".gitRefGroup > .gitRefAlias");
    expect(alias).toContain("background-color: var(--ngg-neutral-overlay-muted);");
    expect(alias).toContain("color: inherit;");
    expect(alias).toContain("font-style: italic;");
    expect(alias).toContain("border-left: 1px solid oklch(60% 0 0 / 0.45);");
    expect(ruleFor(css, ".gitRefGroup > .gitRefAlias > svg")).toContain("display: none;");
  });

  it("leaves ref label text on the inherited foreground without added weight", () => {
    // BUG-4: muting must never reach ref labels through a color override here,
    // and the checked-out branch keeps its border-only distinction (no bolding).
    for (const selector of [".gitRef", ".gitRefGroup"]) {
      expect(ruleFor(css, selector)).not.toContain("\n  color:");
    }
    for (const selector of [".gitRef.active", ".gitRefGroup.active"]) {
      const rule = ruleFor(css, selector);
      expect(rule).toContain("border-color: var(--git-graph-color);");
      expect(rule).not.toContain("font-weight");
    }
    expect(css).not.toContain("color-mix(in srgb");
  });

  it("renders the valid signature as a filled green circle with the glyph", () => {
    const valid = ruleFor(css, ".commitSignature-valid");

    // A filled signature-status green circle (not the old faint tint).
    expect(valid).toContain("background: var(--ngg-signed-ref);");
    expect(valid).not.toContain("color-mix");
  });

  it("gives every Worktrees popup row one shape with top-right upkeep icons and indented path (V2)", () => {
    const row = ruleFor(css, ".worktreeRow");
    expect(row).toContain("flex-direction: column;");
    const header = ruleFor(css, ".worktreeRowHeader");
    expect(header).toContain("align-items: flex-start;");
    expect(header).toContain("justify-content: space-between;");
    // Path and primary actions indent to the text column (16px icon + 6px gap).
    expect(ruleFor(css, ".worktreePath")).toContain("padding-left: 22px;");
    expect(ruleFor(css, ".worktreeActions")).toContain("padding-left: 22px;");
    const iconAction = ruleFor(css, ".worktreeIconAction");
    expect(iconAction).toContain("width: 26px;");
    expect(iconAction).toContain("height: 26px;");
    expect(iconAction).toContain("var(--vscode-button-secondaryBackground");
    expect(ruleFor(css, ".worktreeIconAction.danger:hover")).toContain(
      "var(--vscode-errorForeground"
    );
    expect(ruleFor(css, ".worktreeIconAction:focus-visible")).toContain(
      "var(--vscode-focusBorder)"
    );
  });
});
