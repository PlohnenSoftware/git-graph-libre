// SPDX-License-Identifier: AGPL-3.0-or-later
import { describe, expect, it } from "vitest";
import type { GitUncommittedChanges } from "@/backend/types";
import type { LocalizedStrings } from "@/extension/webviewL10n";
import {
  getStagingDropAction,
  getWorktreeFileOpenAction,
  isUncommittedSection,
  renderUncommittedDetailsRowHtml
} from "@/webview/uncommittedDetailsView";

const l10n = {
  detailStaged: "Staged",
  detailUnstaged: "Unstaged",
  detailCollapseStaged: "Collapse staged files",
  detailExpandStaged: "Expand staged files",
  detailCollapseUnstaged: "Collapse unstaged files",
  detailExpandUnstaged: "Expand unstaged files",
  detailNoStagedFiles: "No staged changes",
  detailNoUnstagedFiles: "No unstaged changes",
  actionStageFile: "Stage File",
  actionUnstageFile: "Unstage File",
  detailResize: "Resize details",
  tooltipRenamedTo: " renamed to "
} as LocalizedStrings;

const changes: GitUncommittedChanges = {
  staged: [
    { path: "added.txt", oldPath: null, stagedKind: "A", unstagedKind: null },
    { path: "new.txt", oldPath: "old.txt", stagedKind: "R", unstagedKind: null }
  ],
  unstaged: [{ path: "work.txt", oldPath: null, stagedKind: null, unstagedKind: "M" }]
};

function render(sections = { stagedOpen: true, unstagedOpen: true }): string {
  return renderUncommittedDetailsRowHtml({
    changes,
    l10n,
    sections,
    detailsHeight: 250,
    contentColumnCount: 5
  });
}

describe("getStagingDropAction", () => {
  it("maps cross-section drops to staging commands and ignores same-section drops", () => {
    expect(getStagingDropAction("unstaged", "staged")).toBe("stageFiles");
    expect(getStagingDropAction("staged", "unstaged")).toBe("unstageFiles");
    expect(getStagingDropAction("staged", "staged")).toBeNull();
    expect(getStagingDropAction("unstaged", "unstaged")).toBeNull();
  });

  it("opens each read-only file kind the way the slice's table says", () => {
    expect(getWorktreeFileOpenAction("work.txt", "M")).toEqual({ action: "viewDiff", type: "M" });
    expect(getWorktreeFileOpenAction("gone.txt", "D")).toEqual({ action: "viewDiff", type: "D" });
    expect(getWorktreeFileOpenAction("new.txt", "R")).toEqual({ action: "viewDiff", type: "R" });
    expect(getWorktreeFileOpenAction("copy.txt", "C")).toEqual({ action: "viewDiff", type: "R" });
    expect(getWorktreeFileOpenAction("link.txt", "T")).toEqual({ action: "viewDiff", type: "T" });
    expect(getWorktreeFileOpenAction("added.txt", "A")).toEqual({ action: "openFile" });
    expect(getWorktreeFileOpenAction("untracked.txt", "?")).toEqual({ action: "openFile" });
    expect(getWorktreeFileOpenAction("sub/", "?")).toBeNull();
  });

  it("recognizes only the staged and unstaged section names", () => {
    expect(isUncommittedSection("staged")).toBe(true);
    expect(isUncommittedSection("unstaged")).toBe(true);
    expect(isUncommittedSection("summary")).toBe(false);
    expect(isUncommittedSection(undefined)).toBe(false);
  });
});

describe("renderUncommittedDetailsRowHtml", () => {
  it("renders staged and unstaged panes with toggles and file rows", () => {
    document.body.innerHTML = `<table><tr>${render()}</tr></table>`;

    expect(document.getElementById("uncommittedStagedToggle")?.textContent).toContain("Staged");
    expect(document.getElementById("uncommittedUnstagedToggle")?.textContent).toContain("Unstaged");
    const items = [...document.querySelectorAll(".uncommittedFile")];
    expect(items).toHaveLength(3);
    for (const item of items) {
      expect(item.getAttribute("draggable")).toBe("true");
      expect(item.querySelector(".uncommittedStatus")).not.toBeNull();
      expect(item.querySelector(".gitFileName")).not.toBeNull();
      expect(item.querySelector(".uncommittedMoveFile")).not.toBeNull();
    }
  });

  it("emits the shared resize handle with its ARIA contract", () => {
    document.body.innerHTML = `<table><tr>${render()}</tr></table>`;

    const handle = document.getElementById("commitDetailsResizeHandle");
    expect(handle?.getAttribute("role")).toBe("separator");
    expect(handle?.getAttribute("aria-valuenow")).toBe("250");
    expect(handle?.getAttribute("aria-label")).toBeDefined();
  });

  it("marks each row with its section and path for drag payloads", () => {
    document.body.innerHTML = `<table><tr>${render()}</tr></table>`;

    const staged = document.querySelector('.uncommittedFile[data-filepath="added.txt"]');
    expect(staged?.getAttribute("data-section")).toBe("staged");
    const unstaged = document.querySelector('.uncommittedFile[data-filepath="work.txt"]');
    expect(unstaged?.getAttribute("data-section")).toBe("unstaged");
  });

  it("offers unstage on staged rows and stage on unstaged rows", () => {
    document.body.innerHTML = `<table><tr>${render()}</tr></table>`;

    const stagedButton = document.querySelector('.uncommittedMoveFile[data-filepath="added.txt"]');
    expect(stagedButton?.getAttribute("title")).toBe("Unstage File");
    expect(stagedButton?.querySelector("svg.octicon-arrow-right")).not.toBeNull();
    expect(stagedButton?.querySelector("svg.octicon-arrow-down")).toBeNull();
    const unstagedButton = document.querySelector('.uncommittedMoveFile[data-filepath="work.txt"]');
    expect(unstagedButton?.getAttribute("title")).toBe("Stage File");
    expect(unstagedButton?.querySelector("svg.octicon-arrow-left")).not.toBeNull();
    expect(unstagedButton?.querySelector("svg.octicon-arrow-up")).toBeNull();
    expect(document.querySelector("svg.octicon-arrow-down, svg.octicon-arrow-up")).toBeNull();
  });

  it("shows rename origins in tooltips instead of the row text", () => {
    document.body.innerHTML = `<table><tr>${render()}</tr></table>`;

    const renamed = document.querySelector('.uncommittedFile[data-filepath="new.txt"]');
    expect(renamed?.getAttribute("title")).toContain("old.txt renamed to new.txt");
    expect(renamed?.querySelector(".gitFileName")?.textContent).toBe("new.txt");
  });

  it("escapes hostile paths in names, tooltips, and attributes", () => {
    const hostile: GitUncommittedChanges = {
      staged: [{ path: '"><img src=x>', oldPath: null, stagedKind: "A", unstagedKind: null }],
      unstaged: []
    };
    const html = renderUncommittedDetailsRowHtml({
      contentColumnCount: 5,
      changes: hostile,
      l10n,
      sections: { stagedOpen: true, unstagedOpen: true },
      detailsHeight: 250
    });

    expect(html).not.toContain('"><img src=x>');
    expect(html).toContain("&quot;&gt;&lt;img src=x&gt;");
  });

  it("renders empty states when a pane has no files", () => {
    const html = renderUncommittedDetailsRowHtml({
      contentColumnCount: 5,
      changes: { staged: [], unstaged: [] },
      l10n,
      sections: { stagedOpen: true, unstagedOpen: true },
      detailsHeight: 250
    });
    document.body.innerHTML = `<table><tr>${html}</tr></table>`;

    expect(document.body.textContent).toContain("No staged changes");
    expect(document.body.textContent).toContain("No unstaged changes");
    expect(document.querySelector(".uncommittedFile")).toBeNull();
  });

  it("renders a read-only panel with no staging button and nothing to drag", () => {
    const withFolder: GitUncommittedChanges = {
      staged: changes.staged,
      unstaged: [
        { path: "src/work.txt", oldPath: null, stagedKind: null, unstagedKind: "M" },
        { path: "sub/", oldPath: null, stagedKind: null, unstagedKind: "?" }
      ]
    };
    const html = renderUncommittedDetailsRowHtml({
      contentColumnCount: 5,
      changes: withFolder,
      l10n,
      sections: { stagedOpen: true, unstagedOpen: true },
      detailsHeight: 250,
      readOnly: true
    });
    document.body.innerHTML = `<table><tr>${html}</tr></table>`;

    expect(document.querySelector(".uncommittedMoveFile")).toBeNull();
    expect(document.querySelector('[draggable="true"]')).toBeNull();
    expect(document.querySelector(".uncommittedFolder")?.getAttribute("data-paths")).toBeNull();
    // Files are keyboard-activatable buttons carrying their kind and old path.
    const renamed = document.querySelector('.uncommittedFile[data-filepath="new.txt"]');
    expect(renamed?.getAttribute("role")).toBe("button");
    expect(renamed?.getAttribute("tabindex")).toBe("0");
    expect(renamed?.getAttribute("data-kind")).toBe("R");
    expect(decodeURIComponent(renamed?.getAttribute("data-oldfilepath") ?? "")).toBe("old.txt");
    const added = document.querySelector('.uncommittedFile[data-filepath="added.txt"]');
    expect(added?.getAttribute("data-kind")).toBe("A");
    // An untracked folder does not look clickable.
    const folder = [...document.querySelectorAll(".uncommittedFile")].find(
      (item) => item.textContent?.includes("sub/") === true
    );
    expect(folder?.getAttribute("role")).toBeNull();
    expect(folder?.getAttribute("tabindex")).toBeNull();
    // The pane toggles stay, so the sections still collapse.
    expect(document.getElementById("uncommittedStagedToggle")).not.toBeNull();
  });

  it("collapses closed panes and labels their toggles", () => {
    document.body.innerHTML = `<table><tr>${render({
      stagedOpen: false,
      unstagedOpen: true
    })}</tr></table>`;

    expect(document.getElementById("commitDetailsSummaryBody")?.className).toContain("hidden");
    expect(document.getElementById("commitDetailsFilesBody")?.className).not.toContain("hidden");
    expect(document.getElementById("uncommittedStagedToggle")?.getAttribute("aria-expanded")).toBe(
      "false"
    );
    expect(document.getElementById("uncommittedStagedToggle")?.getAttribute("aria-label")).toBe(
      "Expand staged files"
    );
  });
});
