// SPDX-License-Identifier: AGPL-3.0-or-later

import * as fs from "node:fs";
import * as path from "node:path";

import { describe, expect, it } from "vitest";
import { BLAME_HEAT_SCHEME_IDS, HEAT_SCHEMES } from "@/blameHeatSchemes";
import { DEFAULT_REF_BADGE_OVERFLOW_MODE, REF_BADGE_OVERFLOW_MODES } from "@/refBadgeOverflowMode";

type PackageManifest = {
  activationEvents: string[];
  capabilities?: { untrustedWorkspaces?: { supported: boolean | "limited" } };
  contributes: {
    commands: Array<{ command: string; title?: string; shortTitle?: string }>;
    menus?: Record<string, Array<{ command: string; group?: string; when?: string }>>;
    configuration: {
      properties: Record<
        string,
        {
          type: string;
          default: unknown;
          enum?: string[];
          enumDescriptions?: string[];
          pattern?: string;
          items?: { pattern?: string; properties?: Record<string, { type: string }> };
          properties?: Record<
            string,
            {
              type?: string;
              properties?: Record<string, { type?: string; default?: unknown }>;
            }
          >;
          minimum?: number;
          maximum?: number;
          tags?: string[];
          description: string;
        }
      >;
    };
  };
};

function readManifest(): PackageManifest {
  const manifestPath = path.resolve(__dirname, "../../package.json");
  return JSON.parse(fs.readFileSync(manifestPath, "utf8")) as PackageManifest;
}

describe("extension manifest", () => {
  // VS Code's Workspace Trust and Git's repository ownership trust are two
  // different gates. The extension runs Git in the workspace, so it stays off
  // in Restricted Mode, and inside a trusted workspace Git's own ownership
  // check still applies — which is what the startup screen's trust action is
  // for. Declared rather than left to the default so the two cannot blur.
  it("declares that it does not run in untrusted workspaces", () => {
    expect(readManifest().capabilities?.untrustedWorkspaces).toEqual({ supported: false });
  });

  it("activates at startup as well as in Git workspaces", () => {
    const manifest = readManifest();
    const commands = manifest.contributes.commands.map((command) => command.command);

    // The extension deliberately activates at startup (as upstream Git Graph does)
    // so that activate() runs in a non-Git workspace too: the StatusBarItem is
    // created with numRepos === 0 and shows the watching eye while the repo
    // watcher waits for a repository to appear. Without onStartupFinished the
    // workspaceContains events can never fire in a folder with no .git, and the
    // status bar item cannot exist.
    expect(manifest.activationEvents).toContain("onStartupFinished");
    expect(manifest.activationEvents).toContain("workspaceContains:.git");
    // workspaceContains:**/.git was removed (verified 2026-08-25 against real
    // VS Code 1.134.0): a glob-bearing workspaceContains resolves through VS
    // Code's file search, which hard-excludes .git directories (even with
    // files.exclude's **/.git un-excluded), so the event never fires. Only the
    // non-glob root check contributes, and onStartupFinished covers the rest.
    expect(manifest.activationEvents).not.toContain("workspaceContains:**/.git");
    // VS Code generates onCommand activation for contributed commands since 1.74,
    // so listing them in activationEvents would only duplicate the manifest.
    expect(commands.length).toBeGreaterThan(0);
    expect(manifest.activationEvents.filter((event) => event.startsWith("onCommand:"))).toEqual([]);
  });

  it("contributes bounded graph density settings", () => {
    const manifest = readManifest();
    const properties = manifest.contributes.configuration.properties;

    expect(properties["git-graph-libre.graph.fontSize"]).toMatchObject({
      type: "number",
      default: 13,
      minimum: 8,
      maximum: 24,
      description: "%config.graph.fontSize%"
    });
    expect(properties["git-graph-libre.graph.rowHeight"]).toMatchObject({
      type: "number",
      default: 24,
      minimum: 18,
      maximum: 48,
      description: "%config.graph.rowHeight%"
    });
    expect(properties["git-graph-libre.shortHashLength"]).toMatchObject({
      type: "number",
      default: 8,
      minimum: 4,
      maximum: 64,
      description: "%config.shortHashLength%"
    });
  });

  it("contributes commit details file view settings", () => {
    const manifest = readManifest();
    const properties = manifest.contributes.configuration.properties;

    expect(properties["git-graph-libre.commitDetails.fileViewMode"]).toMatchObject({
      type: "string",
      enum: ["tree", "list"],
      enumDescriptions: [
        "%config.commitDetails.fileViewMode.tree%",
        "%config.commitDetails.fileViewMode.list%"
      ],
      default: "tree",
      description: "%config.commitDetails.fileViewMode%"
    });
    expect(properties["git-graph-libre.commitDetails.compactFolders"]).toMatchObject({
      type: "boolean",
      default: false,
      description: "%config.commitDetails.compactFolders%"
    });
  });

  // The settings hub renders `config.<key>.title` as a setting's label, and
  // falls back to printing the raw configuration key when there is none —
  // which is what it did for every setting until these were added. Requiring
  // the English title here is what makes `pnpm run l10n:check` then require
  // the other four languages.
  it("contributes a localized title for every setting", () => {
    const manifest = readManifest();
    const nls = JSON.parse(
      fs.readFileSync(path.join(__dirname, "../../package.nls.json"), "utf8")
    ) as Record<string, string>;

    const withoutTitle = Object.keys(manifest.contributes.configuration.properties)
      .filter((key) => key.startsWith("git-graph-libre."))
      .filter(
        (key) => typeof nls[`config.${key.slice("git-graph-libre.".length)}.title`] !== "string"
      );

    expect(withoutTitle).toEqual([]);
  });

  // Boolean settings whose default is load-bearing. Two of them encode a
  // deliberate behavior flip and one a deliberate opt-out, so a silent default
  // change here would be a user-visible regression:
  //  - muteMergeCommits: merge-commit dimming used to be hardcoded on.
  //  - boldCheckedOutCommit: the checked-out commit message used to be bolded
  //    unconditionally.
  //  - fetchTagsByDefault: on, so the Fetch dialog's tags option is pre-checked.
  //  - dialog.merge.noFastForward / dialog.pullBranch.noFastForward: these two
  //    reproduce the values the merge and pull dialogs used to hardcode, so
  //    flipping either changes what those dialogs do out of the box.
  //  - dialog.createBranch.checkout: on, so the create-branch dialog checks
  //    out the new branch unless the user opts out.
  //  - restoreTabOnStartup: on, so a graph tab comes back with its window
  //    like every other editor tab unless the user opts out.
  it.each([
    ["git-graph-libre.columns.signature", false],
    ["git-graph-libre.commitDetails.formatMessage", false],
    ["git-graph-libre.explorer.addToGitignore", true],
    ["git-graph-libre.repository.muteMergeCommits", false],
    ["git-graph-libre.repository.boldCheckedOutCommit", false],
    ["git-graph-libre.repository.useMailmap", false],
    ["git-graph-libre.repository.showWorktreeChanges", false],
    ["git-graph-libre.repository.colorCommitTypes", false],
    ["git-graph-libre.repository.fetchTagsByDefault", true],
    ["git-graph-libre.dialog.addTag.autoIncrementName", false],
    ["git-graph-libre.dialog.addTag.showPushTargets", false],
    ["git-graph-libre.dialog.merge.noFastForward", true],
    ["git-graph-libre.dialog.pullBranch.noFastForward", false],
    ["git-graph-libre.dialog.createBranch.checkout", true],
    ["git-graph-libre.dialog.createBranch.showPushTargets", false],
    ["git-graph-libre.dialog.multiMerge.showLaneMode", false],
    ["git-graph-libre.restoreTabOnStartup", true],
    ["git-graph-libre.showStatusStrip", true],
    ["git-graph-libre.showPushAllTagsButton", false],
    ["git-graph-libre.showPullButton", false],
    ["git-graph-libre.showSyncBranch", false]
  ])("contributes %s as a boolean defaulting to %s", (key, expectedDefault) => {
    const manifest = readManifest();
    const setting = manifest.contributes.configuration.properties[key];

    expect(setting).toMatchObject({
      type: "boolean",
      default: expectedDefault,
      description: `%${key.replace("git-graph-libre.", "config.")}%`
    });
  });

  // Origin is what issue #46 asked for and the one remote contacted by default;
  // a stale boolean would turn the three-way choice back into on or off.
  it("contributes showTagRemotes as off, origin or all defaulting to origin", () => {
    const manifest = readManifest();
    const key = "git-graph-libre.repository.showTagRemotes";
    const setting = manifest.contributes.configuration.properties[key];

    expect(setting).toMatchObject({
      type: "string",
      enum: ["off", "origin", "all"],
      default: "origin",
      description: "%config.repository.showTagRemotes%"
    });
    expect(setting.enumDescriptions).toHaveLength(3);
  });

  // The order and the default are the maintainer's decision on issue #120.
  it("contributes refBadgeOverflow as prioritized, inOrder or off defaulting to prioritized", () => {
    const manifest = readManifest();
    const key = "git-graph-libre.repository.refBadgeOverflow";
    const setting = manifest.contributes.configuration.properties[key];

    expect(setting).toMatchObject({
      type: "string",
      enum: [...REF_BADGE_OVERFLOW_MODES],
      default: DEFAULT_REF_BADGE_OVERFLOW_MODE,
      description: "%config.repository.refBadgeOverflow%"
    });
    expect(setting.enumDescriptions).toHaveLength(3);
  });

  // The quick Show Remote Branches checkbox is the toolbar's long-standing
  // remotes control; the multi-select dropdown is opt-in, so the default
  // must stay "checkbox" or every existing user's toolbar changes shape.
  it("contributes remotesControl as checkbox or dropdown defaulting to checkbox", () => {
    const manifest = readManifest();
    const setting = manifest.contributes.configuration.properties["git-graph-libre.remotesControl"];

    expect(setting).toMatchObject({
      type: "string",
      enum: ["checkbox", "dropdown"],
      default: "checkbox",
      description: "%config.remotesControl%"
    });
    expect(setting.enumDescriptions).toHaveLength(2);
  });

  it("contributes repository.order as path, name or lastUsed defaulting to path", () => {
    const setting =
      readManifest().contributes.configuration.properties["git-graph-libre.repository.order"];

    expect(setting).toMatchObject({
      type: "string",
      enum: ["path", "name", "lastUsed"],
      default: "path",
      description: "%config.repository.order%"
    });
    expect(setting.enumDescriptions).toHaveLength(3);
  });

  it("contributes the worktree folder template as text, empty by default", () => {
    const setting =
      readManifest().contributes.configuration.properties[
        "git-graph-libre.repository.worktreePathTemplate"
      ];

    expect(setting).toMatchObject({
      type: "string",
      default: "",
      description: "%config.repository.worktreePathTemplate%"
    });
  });

  // The default is the consent model: nothing is sent until the user answers,
  // so a default of "enabled" — or a slip back to a boolean, where VS Code
  // would treat an absent value as false-ish rather than as "not asked" —
  // would collect data nobody agreed to.
  it("contributes telemetry consent as three states defaulting to unset", () => {
    const manifest = readManifest();
    const setting =
      manifest.contributes.configuration.properties["git-graph-libre.telemetry.enabled"];

    expect(setting).toMatchObject({
      type: "string",
      default: "unset",
      enum: ["unset", "enabled", "disabled"],
      enumDescriptions: [
        "%config.telemetry.enabled.unset%",
        "%config.telemetry.enabled.enabled%",
        "%config.telemetry.enabled.disabled%"
      ],
      // markdownDescription, not description: the disclosure link in the text
      // is only clickable in the settings UI when it is rendered as markdown.
      markdownDescription: "%config.telemetry.enabled%"
    });
  });

  // The tags are what put this setting in front of a user looking for a
  // telemetry switch, so they are asserted rather than assumed.
  it("tags the telemetry setting so it surfaces in the telemetry settings view", () => {
    const manifest = readManifest();
    const setting =
      manifest.contributes.configuration.properties["git-graph-libre.telemetry.enabled"];

    expect(setting.tags).toEqual(expect.arrayContaining(["telemetry", "usesOnlineServices"]));
  });

  // The default is the optimization model: the engine is tried where it is
  // available and the CLI covers everything else, so a default of "git-cli" —
  // or a slip to a boolean — would silently disable the engine everywhere.
  it("contributes the backend switch as two states defaulting to auto", () => {
    const manifest = readManifest();
    const setting = manifest.contributes.configuration.properties["git-graph-libre.backend"];

    expect(setting).toMatchObject({
      type: "string",
      default: "auto",
      enum: ["auto", "git-cli"],
      enumDescriptions: ["%config.backend.auto%", "%config.backend.git-cli%"],
      description: "%config.backend%"
    });
  });

  it("contributes blame.heatScheme matching the built-in heat schemes in order", () => {
    const manifest = readManifest();
    const setting =
      manifest.contributes.configuration.properties["git-graph-libre.blame.heatScheme"];

    expect(setting).toMatchObject({
      type: "string",
      default: "default",
      enum: [...BLAME_HEAT_SCHEME_IDS],
      enumDescriptions: [
        "%config.blame.heatScheme.default%",
        ...HEAT_SCHEMES.map((scheme) => scheme.label)
      ],
      description: "%config.blame.heatScheme%"
    });
  });

  it("contributes custom branch glob preset settings", () => {
    const manifest = readManifest();
    const setting =
      manifest.contributes.configuration.properties["git-graph-libre.customBranchGlobPatterns"];

    expect(setting).toMatchObject({
      type: "array",
      default: [],
      description: "%config.customBranchGlobPatterns%"
    });
    expect(setting.items?.properties).toMatchObject({
      name: { type: "string" },
      glob: { type: "string" }
    });
  });

  it("contributes an OKLCH graph color palette accepted by its own pattern", () => {
    const manifest = readManifest();
    const colors = manifest.contributes.configuration.properties["git-graph-libre.graphColors"];
    const defaults = colors.default as string[];
    const itemPattern = colors.items?.pattern;

    expect(itemPattern).toBeDefined();
    if (itemPattern === undefined) return;
    const pattern = new RegExp(itemPattern);

    expect(defaults).toHaveLength(12);
    for (const value of defaults) {
      expect(value).toMatch(/^oklch\(/);
      expect(value).toMatch(pattern);
    }
    expect("#0085d9").toMatch(pattern);
    expect("rgb(0, 133, 217)").toMatch(pattern);
    expect("blue").not.toMatch(pattern);
  });

  it("contributes the reveal highlight color setting with the required default", () => {
    const manifest = readManifest();
    const setting =
      manifest.contributes.configuration.properties["git-graph-libre.revealHighlightColor"];

    expect(setting).toMatchObject({
      type: "string",
      default: "oklch(90% 0.25 150 / 0.42)",
      description: "%config.revealHighlightColor%"
    });
    expect(setting.pattern).toBeDefined();
    if (setting.pattern === undefined) return;
    const pattern = new RegExp(setting.pattern);
    expect(setting.default).toMatch(pattern);
    expect("#0085d9").toMatch(pattern);
    expect("rgb(0, 133, 217)").toMatch(pattern);
    expect("blue").not.toMatch(pattern);
  });

  it("contributes Show File History in explorer and editor context menus without an editor title icon", () => {
    const manifest = readManifest();
    const command = manifest.contributes.commands.find(
      (entry) => entry.command === "git-graph-libre.showFileHistory"
    );
    expect(command).toMatchObject({
      command: "git-graph-libre.showFileHistory",
      title: "%command.showFileHistory%"
    });

    expect(manifest.contributes.menus?.["explorer/context"]).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          command: "git-graph-libre.showFileHistory",
          when: "!explorerResourceIsFolder && resourceScheme == file"
        })
      ])
    );
    expect(manifest.contributes.menus?.["editor/context"]).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          command: "git-graph-libre.showFileHistory",
          when: "resourceScheme == file"
        })
      ])
    );
    expect(manifest.contributes.menus?.["editor/title"]).toBeUndefined();
    expect(
      manifest.contributes.menus?.commandPalette?.some(
        (entry) => entry.command === "git-graph-libre.showFileHistory"
      )
    ).toBe(false);
  });

  it("contributes Add to .gitignore in the explorer context menu for files and folders behind its opt-out setting", () => {
    const manifest = readManifest();
    const command = manifest.contributes.commands.find(
      (entry) => entry.command === "git-graph-libre.addToGitignore"
    );
    expect(command).toMatchObject({
      category: "Git Graph Libre",
      command: "git-graph-libre.addToGitignore",
      title: "%command.addToGitignore%",
      shortTitle: "%command.addToGitignore.shortTitle%"
    });

    const explorerEntry = manifest.contributes.menus?.["explorer/context"]?.find(
      (entry) => entry.command === "git-graph-libre.addToGitignore"
    );
    expect(explorerEntry).toEqual({
      command: "git-graph-libre.addToGitignore",
      group: "7_git-graph-libre",
      when: "resourceScheme == file && config.git-graph-libre.explorer.addToGitignore"
    });
    expect(explorerEntry?.when).not.toContain("!explorerResourceIsFolder");
    expect(
      manifest.contributes.menus?.commandPalette?.some(
        (entry) => entry.command === "git-graph-libre.addToGitignore"
      )
    ).toBe(false);
  });

  // Maintainer override (2026-11-23, release 1.11.0): Blame is wired from the
  // Command Palette and the editor, Explorer, SCM and Commit Details context
  // menus, never from an editor/title bar icon.
  it("contributes Blame context menus without an editor/title icon and declares showBlame visibility", () => {
    const manifest = readManifest();
    const showBlameCmd = manifest.contributes.commands.find(
      (entry) => entry.command === "git-graph-libre.showBlame"
    );
    expect(showBlameCmd).toMatchObject({
      command: "git-graph-libre.showBlame",
      title: "%command.showBlame%",
      shortTitle: "%command.showBlame.shortTitle%"
    });

    const menus = manifest.contributes.menus ?? {};
    expect(menus["editor/title"]).toBeUndefined();
    expect(menus["editor/context"]).toContainEqual(
      expect.objectContaining({
        command: "git-graph-libre.showBlame",
        when: "resourceScheme == file"
      })
    );
    expect(menus["explorer/context"]).toContainEqual(
      expect.objectContaining({
        command: "git-graph-libre.showBlame",
        when: "!explorerResourceIsFolder && resourceScheme == file"
      })
    );
    expect(menus["scm/resourceState/context"]).toContainEqual(
      expect.objectContaining({
        command: "git-graph-libre.showBlame",
        when: "scmProvider == git && (scmResourceGroup == workingTree || scmResourceGroup == index)"
      })
    );

    const visibilitySchema =
      manifest.contributes.configuration.properties["git-graph-libre.contextMenuActionsVisibility"];
    expect(visibilitySchema.properties?.branch?.properties?.pruneMerged).toEqual({
      type: "boolean",
      default: true,
      description: "%config.contextMenuActionsVisibility.branch.pruneMerged%"
    });
    expect(visibilitySchema.properties?.commitDetailsViewFile?.properties?.showBlame).toEqual({
      type: "boolean",
      default: true
    });
  });
});
