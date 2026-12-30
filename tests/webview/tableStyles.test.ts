// SPDX-License-Identifier: AGPL-3.0-or-later

import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { readDropdownCss, readWebviewCss } from "./utils/webviewCss";

const css = readWebviewCss();
const dropdownCss = readDropdownCss();
const webviewCss = `${css}\n${dropdownCss}`;

describe("commit table styles", () => {
  it("keeps a stable vertical scrollbar for loading and short graphs", () => {
    expect(css.match(/^html \{[^}]+\}/m)?.[0] ?? "").toContain("overflow-y: scroll;");
    expect(css.match(/^body \{[^}]+\}/m)?.[0] ?? "").toContain("min-height: calc(100vh + 1px);");
  });

  it("keeps table headers sticky below the floating top bar", () => {
    const th = css.match(/^#commitTable th \{[^}]+\}/m)?.[0] ?? "";
    expect(th).toContain("position: sticky;");
    expect(th).toContain("top: var(--ngg-sticky-top, 0px);");
    expect(th).toContain("var(--vscode-editor-background)");
    expect(th).toContain("var(--vscode-panel-border");
  });

  it("floats the top bar and pins the status strip only while busy or in error", () => {
    const topBar = css.match(/^#topBar \{[^}]+\}/m)?.[0] ?? "";
    expect(topBar).toContain("position: sticky;");
    expect(topBar).toContain("top: 0;");
    expect(topBar).toContain("var(--vscode-editor-background)");

    const pinned = css.match(/^\.statusStrip:not\(\[data-state="ready"\]\) \{[^}]+\}/m)?.[0] ?? "";
    expect(pinned).toContain("position: sticky;");
    expect(pinned).toContain("top: 0;");
    expect(pinned).toContain("z-index: 1;");
    // The strip keeps its height and leaves the screen under #topBar's negative
    // sticky top rather than collapsing via a scrolled class or transition.
    expect(css).not.toMatch(/\.scrolled\b/);
    expect(css.match(/^\.statusStrip \{[^}]+\}/m)?.[0] ?? "").not.toContain("transition");
    expect(css).not.toContain("#scrollShadow");
  });

  it("aligns the version to the right of the readiness status", () => {
    const version = css.match(/^\.statusVersion \{[^}]+\}/m)?.[0] ?? "";
    expect(version).toContain("margin-left: auto;");
    expect(version).toContain("flex: 0 0 auto;");
  });

  it("lets the toolbar wrap and shrink for narrow views", () => {
    const controls = css.match(/^#controls \{[^}]+\}/m)?.[0] ?? "";
    expect(controls).toContain("display: flex;");
    expect(controls).toContain("flex-wrap: wrap;");
    expect(controls).toContain("padding: 8px;");

    expect(css).toContain("@media (max-width: 640px)");
    expect(css).toContain(".toolbarGroup .dropdown {");
    expect(css).toContain("#branchControl .dropdown");
    expect(css).toContain("flex-basis: 200px;");
    expect(css).toContain("#authorControl .dropdown");
    expect(css).toContain("flex-basis: 160px;");
    expect(css).toContain("#tagControl .dropdown");
    expect(css).toContain("flex-basis: 140px;");
    const currentValue = dropdownCss.match(/^\.dropdownCurrentValue \{[^}]+\}/m)?.[0] ?? "";
    expect(currentValue).toContain("max-width: 100%;");
    expect(currentValue).toContain("text-overflow: ellipsis;");
  });

  it("keeps the find widget on its own toolbar row", () => {
    const find = css.match(/^\.toolbarFind \{[^}]+\}/m)?.[0] ?? "";

    expect(find).toContain("order: 10;");
    expect(find).toContain("flex: 0 0 100%;");
    expect(find).toContain("max-width: 100%;");
    expect(find).toContain("justify-content: flex-end;");
    expect(css).toMatch(/^\.toolbarIconButton\[hidden\] \{\s*display: none;/m);
  });

  it("keeps revealed commit rows clear of the sticky overlay", () => {
    expect(css).toContain("scroll-margin-top: calc(var(--ngg-sticky-top, 0px) + 40px);");
  });

  it("uses VS Code theme tokens for interactive row states", () => {
    expect(css).toContain("var(--vscode-list-hoverBackground");
    expect(css).toContain("var(--vscode-focusBorder)");
    expect(css).toContain("var(--vscode-list-activeSelectionBackground");
  });

  it("renders a dedicated centered view for repositories with no commits", () => {
    const row = css.match(/^\.noCommitsRow td \{[^}]+\}/m)?.[0] ?? "";
    expect(row).toContain("text-align: center;");
    expect(row).toContain("white-space: normal;");

    const view = css.match(/^\.noCommitsView \{[^}]+\}/m)?.[0] ?? "";
    expect(view).toContain("display: inline-flex;");
    expect(view).toContain("flex-direction: column;");
    expect(view).toContain("align-items: center;");

    const icon = css.match(/^\.noCommitsView \.noCommitsIcon \{[^}]+\}/m)?.[0] ?? "";
    expect(icon).toContain("var(--vscode-descriptionForeground, var(--ngg-neutral-icon))");

    const hint = css.match(/^\.noCommitsView \.noCommitsHint \{[^}]+\}/m)?.[0] ?? "";
    expect(hint).toContain("var(--vscode-descriptionForeground, var(--ngg-neutral-icon))");

    // The generic filtered-to-nothing row must stay a separate surface.
    expect(css).toMatch(/^\.emptyGraphRow td \{/m);
  });

  it("mutes only the commit message of muted rows", () => {
    const muted = css.match(
      /#commitTable tr\.commit\.mutedCommit td:nth-child\(2\) \.commitMessage,[\s\S]*?\{[^}]+\}/
    )?.[0];

    expect(muted).toBeDefined();
    expect(muted).toContain("var(--vscode-descriptionForeground");
    // Stash graph rows share the same message-only scoping.
    expect(muted).toContain(
      "#commitTable tr.stashGraphRow.mutedCommit td:nth-child(2) .commitMessage"
    );
    // The mute color must stay scoped to the message span: `.gitRef` and
    // `.gitRefGroup` set no color of their own, so a cell-level or
    // merge-row-level rule would gray branch and tag labels too.
    expect(css).not.toContain("#commitTable tr.commit.mergeCommit td:nth-child(2)");
    expect(css).not.toMatch(/#commitTable tr\.commit\.mutedCommit td:nth-child\(2\)\s*\{/);
    expect(css).not.toMatch(/#commitTable tr\.stashGraphRow\.mutedCommit td:nth-child\(2\)\s*\{/);
  });

  it("colors commit type prefixes through Reflog tokens and keeps muted rows muted (PF9)", () => {
    const tokens = readFileSync(join(process.cwd(), "media/tokens.css"), "utf8");
    const rootBlock = /:root \{([\s\S]*?)\n\}/.exec(tokens)?.[1] ?? "";
    const lightBlock = /body\.vscode-light \{([\s\S]*?)\n\}/.exec(tokens)?.[1] ?? "";
    expect(tokens).toContain("body.vscode-high-contrast-light,\nbody.vscode-light {");

    const mapping = [
      ["feat", "--ngg-reflog-kind-commit"],
      ["fix", "--ngg-reflog-kind-reset"],
      ["docs", "--ngg-reflog-kind-checkout"],
      ["test", "--ngg-reflog-kind-rebase"],
      ["refactor", "--ngg-reflog-kind-merge"],
      ["perf", "--ngg-reflog-kind-revert"]
    ] as const;

    for (const [type, reflogToken] of mapping) {
      const decl = `--ngg-commit-type-${type}: var(${reflogToken});`;
      // Both :root and body.vscode-light declare the alias so light themes
      // re-evaluate var(--ngg-reflog-kind-*) instead of inheriting the dark
      // resolved value from :root.
      expect(rootBlock, `:root ${type}`).toContain(decl);
      expect(lightBlock, `light ${type}`).toContain(decl);

      const rule = css.match(
        new RegExp(
          `#commitTable tr\\.commit:not\\(\\.mutedCommit\\) td:nth-child\\(2\\) \\.commitMessage \\.commitType-${type} \\{[^}]+\\}`
        )
      )?.[0];
      expect(rule, `.commitType-${type} rule`).toBeDefined();
      expect(rule).toContain(`color: var(--ngg-commit-type-${type});`);
    }
  });

  it("renders grouped local and remote refs as one segmented badge", () => {
    expect(css).toContain(".gitRefGroup {");
    expect(css).toContain("display: inline-flex;");
    expect(css).toContain(".gitRefGroup > .gitRefAlias {");
    expect(css).toContain("border-left: 1px solid oklch(60% 0 0 / 0.45);");
    expect(css).toContain(".gitRefGroup > .gitRefAlias > svg");
    expect(css).toContain("display: none;");
  });

  it("keeps the stash list styled as a panel above the table", () => {
    const stashList = css.match(/^#stashList \{[^}]+\}/m)?.[0] ?? "";

    expect(stashList).toContain("border: 1px solid var(--vscode-panel-border");
    expect(stashList).toContain("border-radius: 5px;");
    expect(stashList).toContain("background-color: var(--vscode-sideBar-background");
    expect(css).toContain(".stashListHeader {");
    expect(css).toContain(".stashRow {");
  });

  it("marks the checked-out branch label with a colored border and no bold weight", () => {
    // Bolding is scoped to the commit description (the opt-in
    // `repository.boldCheckedOutCommit` setting wraps the message in <b>), never
    // to ref labels. The checked-out branch is distinguished by its graph-color
    // border alone, so no ref surface may carry a font weight: not the active
    // label, not the group container its alias children would inherit from, and
    // not any broader group-child or alias override.
    const active = css.match(/^\.gitRef\.active \{[^}]+\}/m)?.[0] ?? "";
    expect(active).toContain("border-color: var(--git-graph-color);");
    expect(active).not.toContain("font-weight");

    const group = css.match(/^\.gitRefGroup\.active \{[^}]+\}/m)?.[0] ?? "";
    expect(group).toContain("border-color: var(--git-graph-color);");
    expect(group).not.toContain("font-weight");
    expect(css).not.toContain(".gitRefGroup.active > .gitRef");
    expect(css).not.toMatch(/\.gitRefAlias[^{]*\{[^}]*font-weight/);
  });

  it("distinguishes signed tags with the shared signature color", () => {
    expect(css).toContain("--ngg-signed-ref:");
    // Theme token first, OKLCH fallback last, per the styling guide.
    expect(css).toContain("var(--vscode-testing-iconPassed");
    expect(css).toContain("var(--ngg-success)");
    expect(css).toContain(".gitRef.tag.signed {");
    // The signed tag shares the default neutral border with every other ref;
    // the green verified badge (not the border) carries the distinction.
    expect(css).toContain("border-color: var(--ngg-neutral-border-heavy);");
    // The tag icon keeps its commit-color background: the only
    // `.gitRef.tag.signed > svg` rule zeroes the right margin so the verified
    // badge sits flush (it does not override the background). The verified
    // badge carries the signature-status green fill instead.
    expect(css).toContain(".gitRef.tag.signed > svg {");
    expect(css).toContain("margin-right: 0;");
    expect(css).toContain(".gitRefSignedBadge {");
    expect(css).toContain("background-color: var(--ngg-signed-ref);");
  });

  it("gives a branch checked out elsewhere a worktree segment in the lane color (W11, #97)", () => {
    const badge = css.match(/^\.gitRefWorktreeBadge \{[^}]+\}/m)?.[0] ?? "";
    expect(badge).not.toBe("");
    // Takes the lane color like the branch icon beside it, with a 1px oklab
    // divider keeping the two squares apart; no editor badge tokens or raw
    // color literals may slip into the segment.
    expect(badge).toContain("background-color: var(--git-graph-color);");
    expect(badge).toContain("color: var(--vscode-editor-background);");
    expect(badge).not.toContain("--vscode-badge-background");
    expect(badge).not.toContain("--vscode-badge-foreground");
    expect(badge).toMatch(
      /border-left:\s*1px solid\s+color-mix\(in oklab, var\(--vscode-editor-background\) 45%, var\(--git-graph-color\)\);/
    );
    expect(badge).not.toMatch(/#[0-9a-fA-F]{3,8}\b|rgba?\(|hsla?\(/);
    // Built like the signed-tag badge: same box metrics, and the branch icon
    // gives up its right margin so the segment sits flush against it.
    expect(badge).toContain("width: 14px;");
    expect(badge).toContain("height: 14px;");
    expect(css).toContain(".gitRef.inWorktree > svg {");
    expect(css.match(/^\.gitRefWorktreeBadge > svg \{[^}]+\}/m)?.[0] ?? "").toContain(
      "fill: currentColor;"
    );
  });

  it("colors the tag details signature line by status", () => {
    expect(css).toContain(".tagSignature-valid {");
    expect(css).toContain(".tagSignature-bad,");
    expect(css).toContain(".tagSignature-failed {");
    expect(css).toContain(".tagSignature-unknown,");
    expect(css).toContain(".tagSignature-unsigned {");
    expect(css).toContain("var(--vscode-testing-iconFailed");
  });

  it("gives context-menu checkbox items a stable check slot", () => {
    expect(css).toContain("#contextMenu li.contextMenuItemCheckbox");
    expect(css).toContain(".contextMenuCheck {");
    expect(css).toContain("justify-content: center;");
  });

  it("keeps one text column in a menu that mixes checkable and plain items", () => {
    // A plain item reserves the check slot (6px + 16px + 4px) wherever a
    // sibling can be checked, so both kinds start their text at 26px.
    const plainInCheckMenu = css.match(
      /^#contextMenu:has\(> \.contextMenuItemCheckbox\) > li\.contextMenuItem:not\(\.contextMenuItemCheckbox\) \{[^}]+\}/m
    )?.[0];
    expect(plainInCheckMenu).toContain("padding-left: 26px;");
    expect(css.match(/^#contextMenu li\.contextMenuItemCheckbox \{[^}]+\}/m)?.[0]).toContain(
      "padding-left: 6px;"
    );
    const check = css.match(/^\.contextMenuCheck \{[^}]+\}/m)?.[0] ?? "";
    expect(check).toContain("width: 16px;");
    expect(check).toContain("margin-right: 4px;");
  });

  it("covers dialog, settings, rebase, and toolbar checkboxes in the shared rule set", () => {
    // Every checkbox site joins the same shared selectors; only metrics differ.
    for (const site of [
      '#dialog table.dialogForm input[type="checkbox"],',
      '.settingsExtensionInput[type="checkbox"],',
      '.rebaseEditorCheckbox[type="checkbox"],',
      "#showRemoteBranchesCheckbox"
    ]) {
      expect(css).toContain(site);
    }
    // The shared box is 16px; the toolbar checkbox keeps its compact 14px
    // size. Its tick needs no override — the clip-path is in percentages, so
    // it scales with the box.
    const toolbarBlocks = [...css.matchAll(/#showRemoteBranchesCheckbox \{[^}]+\}/g)].map(
      (match) => match[0]
    );
    expect(toolbarBlocks.some((block) => block.includes("width: 14px;"))).toBe(true);
    expect(css).toContain("#showRemoteBranchesCheckbox:checked::after,");
    // No per-site tick metrics: the compact box must not carry its own
    // position/size block, or the two sites can drift apart again.
    const tickOverride = /#showRemoteBranchesCheckbox:checked::after \{[^}]*(?:left|width):/;
    expect(tickOverride.test(css)).toBe(false);
    // The opt-in Remotes dropdown (remotesControl: dropdown) sizes like its
    // sibling filter groups, and whichever remotes control is not selected
    // by the setting is removed from layout, not merely made invisible.
    expect(css).toContain("#remoteControl .dropdown {");
    expect(css).toContain(".toolbarGroup[hidden],");
    expect(css).toContain("#showRemoteBranchesControl[hidden] {");
    expect(css).toContain("outline: 1px solid var(--vscode-focusBorder);");
    expect(css).not.toContain("accent-color");
  });

  it("lets the stash list scroll away without collapsing its height", () => {
    // The toolbar and the table's column headers stay reachable via #topBar's
    // negative sticky top; the stash list keeps its height and scrolls out of
    // view with the page rather than collapsing via a scrolled class.
    const topBar = css.match(/#topBar \{[^}]+\}/)?.[0] ?? "";
    expect(topBar).toContain("position: sticky;");
    expect(topBar).toContain("top: 0;");
    expect(css).not.toMatch(/\.scrolled\b/);
    // Nothing here may animate: #topBar and the sticky header move in one frame.
    const stashList = css.match(/#stashList \{[^}]+\}/)?.[0] ?? "";
    expect(stashList).not.toContain("transition");
    // The column headers stay sticky, offset by the pinned part of the top bar.
    expect(css).toContain("top: var(--ngg-sticky-top, 0px);");
    // An empty slot must collapse, or it offsets the sticky table header.
    expect(css).toContain("#stashListSlot:empty");
  });

  it("exempts the stash ring from the background-stroke rule", () => {
    // A `stroke` set as a presentation attribute in graph.ts loses to any CSS
    // rule. The global halo rule must therefore skip the stash ring, or the
    // ring is repainted in the editor background and never appears — the bug
    // this exemption exists for.
    expect(css).toContain("#commitGraph circle:not(.current):not(.stashRing),");
    const ring = css.match(/#commitGraph circle\.stashRing \{[^}]+\}/)?.[0] ?? "";
    expect(ring).toContain("stroke-width: 2;");
    expect(ring).toContain("stroke-opacity: 1;");
    // The ring must not be given a `stroke` here; its color is the lane color
    // supplied per node at render time.
    expect(ring).not.toContain("stroke:");
  });

  it("keeps the graph visible above full-row states", () => {
    expect(css).toContain("z-index: 5;");
    expect(css).toContain("pointer-events: none;");
    expect(css).toContain("#commitTable tr.commit:hover td");
    expect(css).toContain("#commitTable tr.commit.commitDetailsOpen td");
    expect(css).toContain("#commitTable tr.commit.commitSelected td");
    expect(css).toContain("#commitTable tr.commit.blinking td");
  });

  it("uses the configurable persistent reveal highlight color", () => {
    expect(css).toContain("--ngg-reveal-highlight: oklch(90% 0.25 150 / 0.42);");
    expect(css).toContain("animation: headPulse 900ms ease-in-out infinite;");
    expect(css).toContain("var(--ngg-reveal-highlight) 20%");
    expect(css).toContain("background-color: var(--ngg-reveal-highlight);");
    expect(css).toContain("@media (prefers-reduced-motion: reduce)");
  });

  it("styles find matches with shared OKLCH highlights", () => {
    expect(css).toContain("--ngg-find-highlight: oklch(80% 0.2 150 / 0.28);");
    expect(css).toContain("--ngg-find-active: oklch(90% 0.25 150 / 0.42);");
    expect(css).toContain("#commitTable tr.commit.findMatch td");
    expect(css).toContain("background-color: var(--ngg-find-highlight);");
    expect(css).toContain("#commitTable tr.commit.findMatchActive td");
    expect(css).toContain("background-color: var(--ngg-find-active);");
    expect(css).toContain(".toolbarFindInput");
    expect(css).toContain(".toolbarIconButton:disabled");
  });

  it("pins each commit details section header while its body scrolls", () => {
    const toggle = css.match(/^\.commitDetailsToggle \{[^}]+\}/m)?.[0] ?? "";
    expect(toggle).toContain("position: sticky;");
    expect(toggle).toContain("top: 0;");
    expect(toggle).toContain("z-index: 1;");
    // Opaque, or the scrolled content shows through the pinned header.
    expect(toggle).toContain("background-color: var(--vscode-editor-background);");
    expect(toggle).not.toMatch(/background(-color)?:\s*var\(--vscode-toolbar-hoverBackground/);
    // The header must stay a direct child of the scrolling pane.
    for (const id of ["commitDetailsSummary", "commitDetailsFiles"]) {
      const pane = css.match(new RegExp(`^#${id} \\{[^}]+\\}`, "m"))?.[0] ?? "";
      expect(pane).toMatch(/overflow-y: (auto|scroll);/);
    }
  });

  it("styles commit detail collapse controls with theme tokens", () => {
    expect(css).toContain(".commitDetailsToggle {");
    const commitDetailsToggleCss = css.match(/\.commitDetailsToggle \{[^}]+\}/)?.[0] ?? "";
    expect(commitDetailsToggleCss).toContain("box-sizing: border-box;");
    expect(commitDetailsToggleCss).toContain("margin: 0;");
    expect(commitDetailsToggleCss).toContain("padding: 0;");
    expect(css).toContain("#commitDetails.summaryCollapsed.filesCollapsed");
    expect(css).toContain("var(--vscode-toolbar-hoverBackground");
    expect(css).toContain(".commitDetailsPaneBody.hidden");
    expect(css).toContain("#commitDetailsFilesBody > ul.gitFileList");
    expect(css.match(/^#commitDetailsSummary \{[^}]+\}/m)?.[0] ?? "").toContain("padding: 0;");
    expect(css.match(/^#commitDetailsFiles \{[^}]+\}/m)?.[0] ?? "").toContain("padding: 0;");
    expect(css).toContain("#commitDetailsResizeHandle");
    expect(css).toContain("body.commitDetailsResizing");
    expect(css).toContain("cursor: ns-resize;");
    expect(css).not.toContain("#commitDetailsClose");
  });

  // The status strip is chrome, like the column headers it sits above: an
  // I-beam there invites a selection that means nothing.
  it("treats the status strip as unselectable chrome", () => {
    const unselectable = css.match(/^#commitGraph,[^{]+\{[^}]+\}/m)?.[0] ?? "";
    expect(unselectable).toContain(".statusStrip,");
    expect(unselectable).toContain("#commitTable th,");
    expect(unselectable).toContain("user-select: none;");

    expect(css.match(/^\.statusStrip \{[^}]+\}/m)?.[0] ?? "").toContain("cursor: default;");
  });

  it("marks a ready strip by engine state: amber when unavailable, hollow when off", () => {
    const amber =
      css.match(
        /^\.statusStrip\[data-state="ready"\]\[data-engine="unavailable"\] \.statusIndicator \{[^}]+\}/m
      )?.[0] ?? "";
    expect(amber).toContain("var(--vscode-editorWarning-foreground, var(--ngg-warning))");
    expect(css.match(/--ngg-warning:\s*([^;]+);/)?.[1]).toMatch(/^oklch\(/);
    // The notes qualify "Ready" only: busy and error states keep their own
    // text, and each reveal names its own note so the two never show together.
    expect(css.match(/^\.statusEngineNote \{[^}]+\}/m)?.[0] ?? "").toContain("display: none;");
    expect(css).toMatch(
      /^\.statusStrip\[data-state="ready"\]\[data-engine="unavailable"\] #statusEngineNote \{\s*display: inline;/m
    );
    // Switched off by the backend setting: said on the strip too, so an
    // accidental git-cli is discoverable — the Ready green as a hollow ring,
    // never the amber.
    const off =
      css.match(
        /^\.statusStrip\[data-state="ready"\]\[data-engine="off"\] \.statusIndicator \{[^}]+\}/m
      )?.[0] ?? "";
    expect(off).toContain("background-color: var(--ngg-transparent);");
    expect(off).toContain(
      "border: 2px solid var(--vscode-testing-iconPassed, var(--ngg-success));"
    );
    expect(off).toContain("box-sizing: border-box;");
    expect(off).not.toContain("ngg-warning");
    expect(css).toMatch(
      /^\.statusStrip\[data-state="ready"\]\[data-engine="off"\] #statusEngineOffNote \{\s*display: inline;/m
    );
  });

  it("styles the component popup as an editor hover, outside the clipped strip", () => {
    const popup = css.match(/^\.componentStatusPopup \{[^}]+\}/m)?.[0] ?? "";
    expect(popup).toContain("position: fixed;");
    expect(popup).toContain("var(--vscode-editorHoverWidget-background");
    expect(popup).toContain("var(--vscode-editorHoverWidget-border");
    expect(css).toMatch(/^\.componentStatusPopup\[hidden\] \{\s*display: none;/m);
    expect(
      css.match(/^\.componentStatusRow\[data-tone="warning"\] \.componentStatusDot \{[^}]+\}/m)?.[0]
    ).toContain("var(--ngg-warning)");
    expect(css.match(/^\.statusSummary:focus-visible \{[^}]+\}/m)?.[0] ?? "").toContain(
      "var(--vscode-focusBorder)"
    );
    // A click opens the popup at once, so the indicator reads as clickable.
    expect(css.match(/^\.statusSummary \{[^}]+\}/m)?.[0] ?? "").not.toContain("cursor: pointer;");
  });

  it("styles the staged and unstaged panes with drag affordances", () => {
    expect(css).toContain(".uncommittedFile {");
    expect(css.match(/^\.uncommittedFile \{[^}]+\}/m)?.[0] ?? "").toContain("cursor: grab;");
    expect(css).toContain(".uncommittedStatus {");
    expect(css).toContain(".uncommittedEmpty {");
    // The drop highlight reuses the focus ring token, not a new solid color,
    // and paints the whole pane container, not just the file list.
    const dropTarget = css.match(/^\.uncommittedPane\.dropTarget \{[^}]+\}/m)?.[0] ?? "";
    expect(dropTarget).toContain("var(--vscode-focusBorder)");
    expect(dropTarget).toContain("outline: 1px dashed");
    // Pane rows stay draggable list items with per-file stage buttons. Folder
    // rows are draggable too and share the drag-opacity rule, so assert the
    // selector list rather than a standalone file-only rule.
    expect(css).toContain(".uncommittedFile.dragging,");
    expect(css).toContain(".uncommittedFolder.dragging {");
    expect(css).toContain(".uncommittedFolderHeader {");
  });

  it("uses OKLCH for owned CSS fallback colors", () => {
    expect(webviewCss).toContain("oklch(");
    expect(webviewCss).not.toMatch(/rgba?\(/);
    expect(webviewCss).not.toMatch(/hsla?\(/);
    expect(webviewCss).not.toMatch(/#[0-9a-fA-F]{3,8}/);
    expect(webviewCss).not.toMatch(/(?<!-)\btransparent\b/);
    // Tints interpolate in a perceptual space so saturated hues stay exact.
    expect(webviewCss).not.toMatch(/color-mix\(\s*in srgb/);
  });

  it("draws +N like the badges it stands for, with a visible focus ring", () => {
    const badge = css.match(/^\.gitRef \{[^}]+\}/m)?.[0] ?? "";
    const more = css.match(/^\.refBadgeMore \{[^}]+\}/m)?.[0] ?? "";
    for (const declaration of [
      "height: 18px;",
      "line-height: 18px;",
      "background-color: var(--ngg-neutral-overlay-muted);",
      "border: 1px solid var(--ngg-neutral-border-heavy);",
      "border-radius: 5px;",
      "vertical-align: top;",
      "font-size: 12px;"
    ]) {
      expect(badge).toContain(declaration);
      expect(more).toContain(declaration);
    }
    // A button is border-box by default, which would make it 2px lower.
    expect(more).toContain("box-sizing: content-box;");
    expect(css.match(/^\.refBadgeMore:focus-visible \{[^}]+\}/m)?.[0] ?? "").toContain(
      "outline: 1px solid var(--vscode-focusBorder);"
    );
  });

  it("takes a badge that doesn't fit out of the row, so it can't catch the clicks (#120)", () => {
    expect(css.match(/^#commitTable \.refBadgeCollapsed \{[^}]+\}/m)?.[0] ?? "").toContain(
      "display: none;"
    );
  });

  it("lets a cut badge take its height from its content, like the others", () => {
    // At 125% a 1px border is 0.8px, so a fixed height would stand out.
    const cut = css.match(/^#commitTable \.refBadgeCut \{[^}]+\}/m)?.[0] ?? "";
    expect(cut).toContain("height: auto;");
    expect(cut).not.toMatch(/height: \d/);
  });

  it("cuts the name of the first badge, and its remotes before that", () => {
    expect(css.match(/^#commitTable \.refBadgeCut \{[^}]+\}/m)?.[0] ?? "").toContain(
      "text-overflow: ellipsis;"
    );
    expect(
      css.match(/^\.refBadgeCut > \.gitRef:not\(\.gitRefAlias\) \{[^}]+\}/m)?.[0] ?? ""
    ).toContain("flex-shrink: 0;");
  });

  it("keeps the list of ref badges in the window, above the table and below menus", () => {
    const popover = css.match(/^\.refBadgePopover \{[^}]+\}/m)?.[0] ?? "";
    expect(popover).toContain("position: fixed;");
    expect(popover).toContain("overflow: auto;");
    expect(popover).toContain("z-index: 60;");
    expect(popover).toContain("var(--vscode-editorHoverWidget-background");
  });

  it("keeps the uncommitted identity token equal to the graph's muted color", () => {
    const token = css.match(/--ngg-uncommitted:\s*([^;]+);/)?.[1]?.trim();
    const graph = readFileSync(join(process.cwd(), "src/webview/graph.ts"), "utf8");
    const muted = graph.match(/MUTED_GRAPH_COLOR\s*=\s*"([^"]+)"/)?.[1];
    expect(token).toBeDefined();
    expect(muted).toBeDefined();
    expect(token).toBe(muted);
  });

  it("styles theme file icons at 16px without tinting them with git status colors", () => {
    const img = css.match(/^\.gitFileThemeIcon \{[^}]+\}/m)?.[0] ?? "";
    expect(img).toContain("width: 16px;");
    expect(img).toContain("height: 16px;");

    const glyph = css.match(/^\.gitFileThemeGlyph \{[^}]+\}/m)?.[0] ?? "";
    expect(glyph).toContain("width: 16px;");
    expect(glyph).toContain("height: 16px;");
    expect(glyph).toContain("line-height: 1;");
    expect(glyph).toContain("color: var(--vscode-editor-foreground);");

    const fileRow = css.match(/^\.gitFile \{[^}]+\}/m)?.[0] ?? "";
    expect(fileRow).toContain("min-height: 22px;");
  });
});
