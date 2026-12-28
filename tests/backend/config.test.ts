// SPDX-License-Identifier: AGPL-3.0-or-later

import { afterEach, describe, expect, it, vi } from "vitest";

const settings = vi.hoisted(() => new Map<string, unknown>());

vi.mock("vscode", () => ({
  workspace: {
    getConfiguration: (section: string) => ({
      get: <T>(key: string, defaultValue: T): T =>
        (settings.get(`${section}.${key}`) as T | undefined) ?? defaultValue,
      inspect: <T>(key: string) => ({
        globalValue: settings.get(`${section}.${key}`) as T | undefined
      })
    })
  }
}));

/** A folder-template placeholder, built at run time so no string literal in this file spells one. */
function token(name: string): string {
  return `\${${name}}`;
}

describe("configuration", () => {
  afterEach(() => {
    settings.clear();
    vi.resetModules();
  });

  it("normalizes context menu action visibility from user settings", async () => {
    settings.set("git-graph-libre.contextMenuActionsVisibility", {
      tag: { push: false },
      bogusGroup: { anything: false }
    });

    const { config } = await import("@/config");
    const visibility = config.contextMenuActionsVisibility();

    expect(visibility.tag.push).toBe(false);
    expect(visibility.tag.delete).toBe(true);
    expect("bogusGroup" in visibility).toBe(false);
  });

  it("bounds graph density settings before they reach the webview", async () => {
    settings.set("git-graph-libre.graph.fontSize", 40);
    settings.set("git-graph-libre.graph.rowHeight", 10);

    const { config } = await import("@/config");

    expect(config.graphFontSize()).toBe(24);
    expect(config.graphRowHeight()).toBe(18);
  });

  it("keeps checked-out commit bolding off until it is turned on", async () => {
    const { config } = await import("@/config");
    expect(config.boldCheckedOutCommit()).toBe(false);

    settings.set("git-graph-libre.repository.boldCheckedOutCommit", true);
    expect(config.boldCheckedOutCommit()).toBe(true);
  });

  it("keeps the mailmap off until it is turned on", async () => {
    const { config } = await import("@/config");
    expect(config.useMailmap()).toBe(false);

    settings.set("git-graph-libre.repository.useMailmap", true);
    expect(config.useMailmap()).toBe(true);
  });

  it("keeps worktree change rows off until they are turned on", async () => {
    const { config } = await import("@/config");
    expect(config.showWorktreeChanges()).toBe(false);

    settings.set("git-graph-libre.repository.showWorktreeChanges", true);
    expect(config.showWorktreeChanges()).toBe(true);
  });

  it("keeps commit message formatting off until it is turned on", async () => {
    const { config } = await import("@/config");
    expect(config.commitDetailsFormatMessage()).toBe(false);

    settings.set("git-graph-libre.commitDetails.formatMessage", true);
    expect(config.commitDetailsFormatMessage()).toBe(true);
  });

  it("keeps commit type coloring off until it is turned on", async () => {
    const { config } = await import("@/config");
    expect(config.colorCommitTypes()).toBe(false);

    settings.set("git-graph-libre.repository.colorCommitTypes", true);
    expect(config.colorCommitTypes()).toBe(true);
  });

  it("checks origin only by default, honors off and all, and rejects anything else", async () => {
    const { config } = await import("@/config");
    expect(config.showTagRemotes()).toBe("origin");

    settings.set("git-graph-libre.repository.showTagRemotes", "off");
    expect(config.showTagRemotes()).toBe("off");
    settings.set("git-graph-libre.repository.showTagRemotes", "all");
    expect(config.showTagRemotes()).toBe("all");
    // The unreleased boolean and any other value mean the default.
    for (const stale of [true, false, "everything", 3, null]) {
      settings.set("git-graph-libre.repository.showTagRemotes", stale);
      expect(config.showTagRemotes()).toBe("origin");
    }
  });

  it("collapses ref badges by priority by default, honors inOrder and off, and rejects anything else", async () => {
    const { config } = await import("@/config");
    expect(config.refBadgeOverflow()).toBe("prioritized");

    for (const mode of ["inOrder", "off", "prioritized"]) {
      settings.set("git-graph-libre.repository.refBadgeOverflow", mode);
      expect(config.refBadgeOverflow()).toBe(mode);
    }
    for (const stale of [true, false, "everything", 3, null]) {
      settings.set("git-graph-libre.repository.refBadgeOverflow", stale);
      expect(config.refBadgeOverflow()).toBe("prioritized");
    }
  });

  it("uses the default worktree folder unless the template is text, trimmed", async () => {
    const { config } = await import("@/config");
    expect(config.worktreePathTemplate()).toBe("");

    settings.set(
      "git-graph-libre.repository.worktreePathTemplate",
      `  ${token("repo")}.worktrees/${token("branch")}  `
    );
    expect(config.worktreePathTemplate()).toBe(`${token("repo")}.worktrees/${token("branch")}`);
    for (const stale of [true, 3, null]) {
      settings.set("git-graph-libre.repository.worktreePathTemplate", stale);
      expect(config.worktreePathTemplate()).toBe("");
    }
  });

  it("lists worktrees outside the workspace by default and honors an opt-out", async () => {
    const { config } = await import("@/config");
    expect(config.worktreesOutsideWorkspace()).toBe(true);

    settings.set("git-graph-libre.repository.worktreesOutsideWorkspace", false);
    expect(config.worktreesOutsideWorkspace()).toBe(false);
  });

  it("shows the status strip by default and honors an opt-out", async () => {
    const { config } = await import("@/config");
    expect(config.showStatusStrip()).toBe(true);

    settings.set("git-graph-libre.showStatusStrip", false);
    expect(config.showStatusStrip()).toBe(false);
  });

  it("hides the toolbar Push All Tags button by default and honors an opt-in", async () => {
    const { config } = await import("@/config");
    expect(config.showPushAllTagsButton()).toBe(false);

    settings.set("git-graph-libre.showPushAllTagsButton", true);
    expect(config.showPushAllTagsButton()).toBe(true);
  });

  it("hides the toolbar pull button by default and honors an opt-in", async () => {
    const { config } = await import("@/config");
    expect(config.showPullButton()).toBe(false);

    settings.set("git-graph-libre.showPullButton", true);
    expect(config.showPullButton()).toBe(true);
  });

  it("hides Sync by default and honors an opt-in", async () => {
    const { config } = await import("@/config");
    expect(config.showSyncBranch()).toBe(false);

    settings.set("git-graph-libre.showSyncBranch", true);
    expect(config.showSyncBranch()).toBe(true);
  });

  it("pre-checks fetch tags by default and honors an opt-out", async () => {
    const { config } = await import("@/config");
    expect(config.fetchTagsByDefault()).toBe(true);

    settings.set("git-graph-libre.repository.fetchTagsByDefault", false);
    expect(config.fetchTagsByDefault()).toBe(false);
  });

  it("pre-checks the merge dialog's no-fast-forward option and honors an opt-out", async () => {
    const { config } = await import("@/config");
    expect(config.mergeNoFastForward()).toBe(true);

    settings.set("git-graph-libre.dialog.merge.noFastForward", false);
    expect(config.mergeNoFastForward()).toBe(false);
  });

  it("leaves the pull dialog's no-fast-forward option unchecked and honors an opt-in", async () => {
    const { config } = await import("@/config");
    expect(config.pullBranchNoFastForward()).toBe(false);

    settings.set("git-graph-libre.dialog.pullBranch.noFastForward", true);
    expect(config.pullBranchNoFastForward()).toBe(true);
  });

  it("pre-checks the create-branch dialog's checkout option and honors an opt-out", async () => {
    const { config } = await import("@/config");
    expect(config.createBranchCheckout()).toBe(true);

    settings.set("git-graph-libre.dialog.createBranch.checkout", false);
    expect(config.createBranchCheckout()).toBe(false);
  });

  it("leaves Add Tag auto-increment off by default and honors an opt-in", async () => {
    const { config } = await import("@/config");
    expect(config.addTagAutoIncrementName()).toBe(false);

    settings.set("git-graph-libre.dialog.addTag.autoIncrementName", true);
    expect(config.addTagAutoIncrementName()).toBe(true);
  });

  it("hides Add Tag remote push targets by default and honors an opt-in", async () => {
    const { config } = await import("@/config");
    expect(config.addTagShowPushTargets()).toBe(false);

    settings.set("git-graph-libre.dialog.addTag.showPushTargets", true);
    expect(config.addTagShowPushTargets()).toBe(true);
  });

  it("hides create-branch push targets by default and honors an opt-in", async () => {
    const { config } = await import("@/config");
    expect(config.createBranchShowPushTargets()).toBe(false);

    settings.set("git-graph-libre.dialog.createBranch.showPushTargets", true);
    expect(config.createBranchShowPushTargets()).toBe(true);
  });

  it("hides the multi-merge single-lane mode by default and honors an opt-in", async () => {
    const { config } = await import("@/config");
    expect(config.multiMergeShowLaneMode()).toBe(false);

    settings.set("git-graph-libre.dialog.multiMerge.showLaneMode", true);
    expect(config.multiMergeShowLaneMode()).toBe(true);
  });

  it("keeps the signature column off by default and reads its permanent setting", async () => {
    const { config } = await import("@/config");
    expect(config.showSignatureColumn()).toBe(false);

    settings.set("git-graph-libre.columns.signature", true);
    expect(config.showSignatureColumn()).toBe(true);
  });

  it("enables the Explorer Add to .gitignore action by default and honors an opt-out", async () => {
    const { config } = await import("@/config");
    expect(config.explorerAddToGitignore()).toBe(true);

    settings.set("git-graph-libre.explorer.addToGitignore", false);
    expect(config.explorerAddToGitignore()).toBe(false);
  });

  it("falls back when graph density settings are invalid", async () => {
    settings.set("git-graph-libre.graph.fontSize", Number.NaN);
    settings.set("git-graph-libre.graph.rowHeight", "compact");

    const { config } = await import("@/config");

    expect(config.graphFontSize()).toBe(13);
    expect(config.graphRowHeight()).toBe(24);
  });

  it("bounds short hash display length before it reaches the webview", async () => {
    settings.set("git-graph-libre.shortHashLength", 100);

    const { config } = await import("@/config");

    expect(config.shortHashLength()).toBe(64);
  });

  it("falls back when short hash display length is invalid", async () => {
    settings.set("git-graph-libre.shortHashLength", Number.NaN);

    const { config } = await import("@/config");

    expect(config.shortHashLength()).toBe(8);
  });

  it("reads commit details file view settings with safe defaults", async () => {
    settings.set("git-graph-libre.commitDetails.fileViewMode", "list");
    settings.set("git-graph-libre.commitDetails.compactFolders", true);

    const { config } = await import("@/config");

    expect(config.commitDetailsFileViewMode()).toBe("list");
    expect(config.commitDetailsCompactFolders()).toBe(true);
  });

  it("falls back when commit details file view mode is invalid", async () => {
    settings.set("git-graph-libre.commitDetails.fileViewMode", "cards");

    const { config } = await import("@/config");

    expect(config.commitDetailsFileViewMode()).toBe("tree");
  });

  it.each(["table", "graph", "both"] as const)("reads the %s stash display mode", async (mode) => {
    settings.set("git-graph-libre.repository.stashDisplay", mode);
    const { config } = await import("@/config");
    expect(config.stashDisplay()).toBe(mode);
  });

  it("defaults invalid stash display modes to both", async () => {
    settings.set("git-graph-libre.repository.stashDisplay", "cards");
    const { config } = await import("@/config");
    expect(config.stashDisplay()).toBe("both");
  });

  it.each(["path", "name", "lastUsed"] as const)("reads the %s repository order", async (order) => {
    settings.set("git-graph-libre.repository.order", order);
    const { config } = await import("@/config");
    expect(config.repositoryOrder()).toBe(order);
  });

  it("defaults an invalid repository order to the path order", async () => {
    settings.set("git-graph-libre.repository.order", "newest");
    const { config } = await import("@/config");
    expect(config.repositoryOrder()).toBe("path");
  });

  it.each(["checkbox", "dropdown"] as const)("reads the %s remotes control", async (mode) => {
    settings.set("git-graph-libre.remotesControl", mode);
    const { config } = await import("@/config");
    expect(config.remotesControl()).toBe(mode);
  });

  it("defaults invalid remotes control modes to the quick checkbox", async () => {
    settings.set("git-graph-libre.remotesControl", "cards");
    const { config } = await import("@/config");
    expect(config.remotesControl()).toBe("checkbox");
  });

  it.each(["auto", "git-cli"] as const)("reads the %s engine backend", async (backend) => {
    settings.set("git-graph-libre.backend", backend);
    const { config } = await import("@/config");
    expect(config.backend()).toBe(backend);
  });

  it("defaults invalid engine backends to auto", async () => {
    settings.set("git-graph-libre.backend", "turbo");
    const { config } = await import("@/config");
    expect(config.backend()).toBe("auto");
  });

  it("reads the configured blame heat scheme and rejects unknown values back to default", async () => {
    const { config } = await import("@/config");
    expect(config.blameHeatScheme()).toBe("default");

    settings.set("git-graph-libre.blame.heatScheme", "viridis");
    expect(config.blameHeatScheme()).toBe("viridis");
    settings.set("git-graph-libre.blame.heatScheme", "blue-orange-icb");
    expect(config.blameHeatScheme()).toBe("blue-orange-icb");

    for (const stale of ["rainbow", "", 42, true, null]) {
      settings.set("git-graph-libre.blame.heatScheme", stale);
      expect(config.blameHeatScheme()).toBe("default");
    }
  });

  it("accepts OKLCH, HEX, and RGB graph colors and filters invalid values", async () => {
    settings.set("git-graph-libre.graphColors", [
      "oklch(65% 0.17 245)",
      "oklch(62% 0.24 350 / 0.8)",
      "#0085d9",
      "rgb(0, 133, 217)",
      "red",
      "oklch(banana)"
    ]);

    const { config } = await import("@/config");

    expect(config.graphColors()).toEqual([
      "oklch(65% 0.17 245)",
      "oklch(62% 0.24 350 / 0.8)",
      "#0085d9",
      "rgb(0, 133, 217)"
    ]);
  });

  it("accepts OKLCH, HEX, and RGB reveal highlight colors", async () => {
    settings.set("git-graph-libre.revealHighlightColor", "#0085d9");

    const { config } = await import("@/config");

    expect(config.revealHighlightColor()).toBe("#0085d9");

    settings.set("git-graph-libre.revealHighlightColor", "red");
    expect(config.revealHighlightColor()).toBe("oklch(90% 0.25 150 / 0.42)");
  });

  it("provides an OKLCH default graph color palette", async () => {
    const { config } = await import("@/config");

    const colors = config.graphColors();

    expect(colors).toHaveLength(12);
    for (const color of colors) {
      expect(color).toMatch(/^oklch\(/);
    }
  });

  it("honors values stored under the legacy graphColours key", async () => {
    settings.set("git-graph-libre.graphColours", ["#0085d9"]);

    const { config } = await import("@/config");

    expect(config.graphColors()).toEqual(["#0085d9"]);
  });

  it("prefers the renamed graphColors key over the legacy key", async () => {
    settings.set("git-graph-libre.graphColours", ["#0085d9"]);
    settings.set("git-graph-libre.graphColors", ["rgb(1, 2, 3)"]);

    const { config } = await import("@/config");

    expect(config.graphColors()).toEqual(["rgb(1, 2, 3)"]);
  });

  it("normalizes tab icon themes from renamed and legacy keys", async () => {
    settings.set("git-graph-libre.tabIconColourTheme", "grey");

    const { config } = await import("@/config");

    expect(config.tabIconColorTheme()).toBe("grey");
  });

  it("maps the legacy colour tab icon value to color", async () => {
    settings.set("git-graph-libre.tabIconColourTheme", "colour");

    const { config } = await import("@/config");

    expect(config.tabIconColorTheme()).toBe("color");
  });

  it("normalizes custom branch glob presets before they reach the webview", async () => {
    settings.set("git-graph-libre.customBranchGlobPatterns", [
      { name: "Features", glob: "heads/feature/*" },
      { name: " Releases ", glob: " refs/remotes/origin/release/* " },
      { name: "", glob: "heads/empty/*" },
      { name: "Bad", glob: "" },
      { name: "Wrong" }
    ]);

    const { config } = await import("@/config");

    expect(config.customBranchGlobPatterns()).toEqual([
      { name: "Features", glob: "--glob=heads/feature/*" },
      { name: "Releases", glob: "--glob=refs/remotes/origin/release/*" }
    ]);
  });

  it.each([
    { accessor: "autoCenterCommitDetailsView", expected: true },
    { accessor: "blameHeatScheme", expected: "default" },
    { accessor: "dateFormat", expected: "Date & Time" },
    { accessor: "dateType", expected: "Author Date" },
    { accessor: "explorerAddToGitignore", expected: true },
    { accessor: "fetchAvatars", expected: false },
    { accessor: "graphStyle", expected: "rounded" },
    { accessor: "graphFontSize", expected: 13 },
    { accessor: "graphRowHeight", expected: 24 },
    { accessor: "revealHighlightColor", expected: "oklch(90% 0.25 150 / 0.42)" },
    { accessor: "shortHashLength", expected: 8 },
    { accessor: "initialLoadCommits", expected: 250 },
    { accessor: "includeReflog", expected: false },
    { accessor: "includeUnreachableCommits", expected: false },
    { accessor: "loadMoreCommits", expected: 750 },
    { accessor: "maxDepthOfRepoSearch", expected: 1 },
    { accessor: "muteCommitsNotAncestorsOfHead", expected: false },
    { accessor: "muteMergeCommits", expected: false },
    { accessor: "boldCheckedOutCommit", expected: false },
    { accessor: "useMailmap", expected: false },
    { accessor: "showWorktreeChanges", expected: false },
    { accessor: "colorCommitTypes", expected: false },
    { accessor: "fetchTagsByDefault", expected: true },
    { accessor: "showTagRemotes", expected: "origin" },
    { accessor: "refBadgeOverflow", expected: "prioritized" },
    { accessor: "worktreesOutsideWorkspace", expected: true },
    { accessor: "addTagAutoIncrementName", expected: false },
    { accessor: "addTagShowPushTargets", expected: false },
    { accessor: "mergeNoFastForward", expected: true },
    { accessor: "pullBranchNoFastForward", expected: false },
    { accessor: "createBranchCheckout", expected: true },
    { accessor: "createBranchShowPushTargets", expected: false },
    { accessor: "multiMergeShowLaneMode", expected: false },
    { accessor: "onlyFollowFirstParent", expected: false },
    { accessor: "showCurrentBranchByDefault", expected: false },
    { accessor: "showRemoteBranches", expected: true },
    { accessor: "remotesControl", expected: "checkbox" },
    { accessor: "showStatusBarItem", expected: true },
    { accessor: "showStatusStrip", expected: true },
    { accessor: "restoreTabOnStartup", expected: true },
    { accessor: "repositoryOrder", expected: "path" },
    { accessor: "showStashes", expected: true },
    { accessor: "stashDisplay", expected: "both" },
    { accessor: "showTags", expected: true },
    { accessor: "showUncommittedChanges", expected: true },
    { accessor: "telemetryConsent", expected: "unset" },
    { accessor: "showSignatureColumn", expected: false },
    { accessor: "commitDetailsCompactFolders", expected: false },
    { accessor: "commitDetailsFileViewMode", expected: "tree" },
    { accessor: "tabIconColorTheme", expected: "color" },
    { accessor: "showPushAllTagsButton", expected: false },
    { accessor: "showPullButton", expected: false },
    { accessor: "showSyncBranch", expected: false },
    { accessor: "backend", expected: "auto" },
    { accessor: "gitPath", expected: "git" },
    { accessor: "customBranchGlobPatterns", expected: [] }
  ])("reads $accessor with its manifest default", async ({ accessor, expected }) => {
    const { config } = await import("@/config");
    const read = (config as unknown as Record<string, () => unknown>)[accessor];

    expect(read()).toEqual(expected);
  });

  it("returns the default graph colors when nothing is configured", async () => {
    const { config } = await import("@/config");

    const colors = config.graphColors();

    expect(colors.length).toBeGreaterThan(0);
    expect(colors.every((color) => typeof color === "string")).toBe(true);
  });

  it.each([
    {
      name: "drops graph colors that are not valid color values",
      setting: "git-graph-libre.graphColors",
      value: ["oklch(65% 0.16 250)", "not-a-color", 42],
      accessor: "graphColors",
      expected: ["oklch(65% 0.16 250)"]
    },
    {
      name: "reads graph colors from the legacy British spelling",
      setting: "git-graph-libre.graphColours",
      value: ["oklch(70% 0.1 20)"],
      accessor: "graphColors",
      expected: ["oklch(70% 0.1 20)"]
    },
    {
      name: "reads the grey tab icon theme from the legacy British spelling",
      setting: "git-graph-libre.tabIconColourTheme",
      value: "grey",
      accessor: "tabIconColorTheme",
      expected: "grey"
    },
    {
      name: "takes the git executable path from the git extension settings",
      setting: "git.path",
      value: "/usr/local/bin/git",
      accessor: "gitPath",
      expected: "/usr/local/bin/git"
    },
    {
      name: "preserves an explicit maxDepthOfRepoSearch of 0",
      setting: "git-graph-libre.maxDepthOfRepoSearch",
      value: 0,
      accessor: "maxDepthOfRepoSearch",
      expected: 0
    },
    {
      name: "preserves an explicit maxDepthOfRepoSearch above the default",
      setting: "git-graph-libre.maxDepthOfRepoSearch",
      value: 3,
      accessor: "maxDepthOfRepoSearch",
      expected: 3
    },
    {
      name: "falls back when the reveal highlight color is not a color",
      setting: "git-graph-libre.revealHighlightColor",
      value: "definitely not a color",
      accessor: "revealHighlightColor",
      expected: "oklch(90% 0.25 150 / 0.42)"
    }
  ])("$name", async ({ setting, value, accessor, expected }) => {
    settings.set(setting, value);

    const { config } = await import("@/config");
    const read = (config as unknown as Record<string, () => unknown>)[accessor];

    expect(read()).toEqual(expected);
  });
});

describe("pickGitPath", () => {
  const present = new Set(["/opt/git/bin/git", "C:/Program Files (x86)/Git/cmd/git.exe"]);
  const exists = (candidate: string) => present.has(candidate);

  it.each([
    { name: "unset", raw: null },
    { name: "an empty string", raw: "" },
    { name: "a blank string", raw: "   " },
    { name: "an empty list", raw: [] },
    { name: "a list of blank and non-text entries", raw: ["", 3, null, " "] },
    { name: "a list of missing files", raw: ["/nowhere/git", "/also/missing/git"] },
    { name: "a number", raw: 7 }
  ])("falls back to git for $name", async ({ raw }) => {
    const { pickGitPath } = await import("@/config");

    expect(pickGitPath(raw, exists)).toBe("git");
  });

  it("returns a string as written, even when the file is missing", async () => {
    const { pickGitPath } = await import("@/config");

    expect(pickGitPath("/nowhere/git", exists)).toBe("/nowhere/git");
    expect(pickGitPath("C:/Program Files (x86)/Git/cmd/git.exe", exists)).toBe(
      "C:/Program Files (x86)/Git/cmd/git.exe"
    );
  });

  it("takes the first entry of a list that exists, skipping missing ones", async () => {
    const { pickGitPath } = await import("@/config");

    expect(pickGitPath(["/nowhere/git", "/opt/git/bin/git", "/another/git"], exists)).toBe(
      "/opt/git/bin/git"
    );
  });

  it("counts a bare name in a list as existing", async () => {
    const { pickGitPath } = await import("@/config");

    expect(pickGitPath(["/nowhere/git", "git", "/opt/git/bin/git"], exists)).toBe("git");
    expect(pickGitPath(["/nowhere/git", "git.exe"], exists)).toBe("git.exe");
  });

  it("reads git.path through the accessor, checking list entries on disk", async () => {
    const fs = await import("node:fs");
    const os = await import("node:os");
    const path = await import("node:path");
    const folder = fs.mkdtempSync(path.join(os.tmpdir(), "ggl-git-path-"));
    try {
      const real = path.join(folder, "git");
      fs.writeFileSync(real, "");
      settings.set("git.path", [path.join(folder, "missing"), real, path.join(folder, "later")]);
      const { config } = await import("@/config");

      expect(config.gitPath()).toBe(real);
    } finally {
      fs.rmSync(folder, { recursive: true, force: true });
      settings.clear();
      vi.resetModules();
    }
  });
});
