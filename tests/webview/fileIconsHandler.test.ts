// SPDX-License-Identifier: AGPL-3.0-or-later

import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";

import {
  ColorThemeKind,
  fireConfigurationChange,
  fireExtensionsChange,
  resetVscodeMock,
  setActiveColorTheme,
  setConfigurationValue,
  setMockExtensions
} from "@tests/webview/__mocks__/vscode";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { AvatarManager } from "@/avatarManager";
import type { GitClient } from "@/backend/gitClient";
import type { Config } from "@/config";
import { registerMessageHandlers } from "@/extension/messageHandler";
import type { RepoManager } from "@/extension/repoManager";
import type { WebviewBridge } from "@/extension/webviewBridge";
import type { ExtensionState } from "@/extensionState";
import type { RepoFileWatcher } from "@/repoFileWatcher";
import type { RequestMessage, ResponseMessage } from "@/types";

const tempDirs: string[] = [];

function makeTempThemeDir(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "ggl-file-icons-handler-"));
  tempDirs.push(dir);
  fs.mkdirSync(path.join(dir, "icons"), { recursive: true });
  fs.writeFileSync(
    path.join(dir, "icons/ts-dark.svg"),
    '<svg xmlns="http://www.w3.org/2000/svg"><title>dark</title></svg>'
  );
  fs.writeFileSync(
    path.join(dir, "icons/ts-light.svg"),
    '<svg xmlns="http://www.w3.org/2000/svg"><title>light</title></svg>'
  );
  fs.writeFileSync(
    path.join(dir, "theme.json"),
    JSON.stringify({
      iconDefinitions: {
        _ts_dark: { iconPath: "./icons/ts-dark.svg" },
        _ts_light: { iconPath: "./icons/ts-light.svg" }
      },
      fileExtensions: { ts: "_ts_dark" },
      light: { fileExtensions: { ts: "_ts_light" } }
    })
  );
  return dir;
}

function createHarness() {
  const handlers = new Map<
    RequestMessage["command"],
    (msg: RequestMessage) => void | Promise<void>
  >();
  const posts: ResponseMessage[] = [];
  const logs: string[] = [];
  const bridge = {
    post: (msg: ResponseMessage) => {
      posts.push(msg);
      return Promise.resolve(true);
    },
    onMessage: <T extends RequestMessage["command"]>(
      command: T,
      handler: (msg: Extract<RequestMessage, { command: T }>) => void | Promise<void>
    ) => {
      handlers.set(command, handler as (msg: RequestMessage) => void | Promise<void>);
    }
  } as unknown as WebviewBridge;

  const registered = registerMessageHandlers(bridge, {
    config: {
      dateType: () => "Author Date",
      uncommittedFileViewMode: () => "tree",
      hideBranches: () => [],
      showUncommittedChanges: () => false,
      shortHashLength: () => 8,
      gitPath: () => "git",
      useMailmap: () => false,
      showTagRemotes: () => "off",
      backend: () => "git-cli"
    } as unknown as Config,
    gitClient: {
      getInstance: vi.fn(),
      setRepo: vi.fn(),
      setGitPath: vi.fn()
    } as unknown as GitClient,
    repoManager: {
      getRepos: () => ({}),
      setRepoState: vi.fn()
    } as unknown as RepoManager,
    extensionState: {} as ExtensionState,
    avatarManager: { fetchAvatarImage: vi.fn() } as unknown as AvatarManager,
    repoFileWatcher: {
      mute: vi.fn(),
      unmute: vi.fn(),
      start: vi.fn()
    } as unknown as RepoFileWatcher,
    outputChannel: { appendLine: (line: string) => logs.push(line) }
  });

  return { handlers, posts, logs, registered };
}

beforeEach(() => {
  resetVscodeMock();
});

afterEach(() => {
  resetVscodeMock();
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir !== undefined) fs.rmSync(dir, { recursive: true, force: true });
  }
});

describe("fileIcons message handler", () => {
  it("resolves icons from the active VS Code icon theme and notifies on theme/color/extension changes", async () => {
    const themeDir = makeTempThemeDir();
    setMockExtensions([
      {
        extensionPath: themeDir,
        packageJSON: {
          contributes: {
            iconThemes: [{ id: "sample-icons", path: "./theme.json" }]
          }
        }
      }
    ]);
    setConfigurationValue("workbench", "iconTheme", "sample-icons");

    const { handlers, posts, registered } = createHarness();
    const fileIconsHandler = handlers.get("fileIcons");
    expect(fileIconsHandler).toBeDefined();

    await fileIconsHandler?.({
      command: "fileIcons",
      requestId: 1,
      files: ["src/app.ts"],
      folders: []
    });

    const firstReply = posts.at(-1);
    expect(firstReply).toMatchObject({
      command: "fileIcons",
      requestId: 1,
      active: true,
      files: { "src/app.ts": "_ts_dark" }
    });

    // Unrelated configuration changes do not invalidate or notify the webview.
    const countBeforeUnrelated = posts.length;
    fireConfigurationChange("editor.fontSize");
    expect(posts).toHaveLength(countBeforeUnrelated);

    // Changing the color theme pushes `fileIconThemeChanged` and serves the light variant.
    setActiveColorTheme(ColorThemeKind.Light);
    expect(posts.at(-1)).toEqual({ command: "fileIconThemeChanged" });

    await fileIconsHandler?.({
      command: "fileIcons",
      requestId: 2,
      files: ["src/app.ts"],
      folders: []
    });
    expect(posts.at(-1)).toMatchObject({
      command: "fileIcons",
      requestId: 2,
      active: true,
      files: { "src/app.ts": "_ts_light" }
    });

    // Changing workbench.iconTheme to null notifies the webview and falls back cleanly.
    setConfigurationValue("workbench", "iconTheme", null);
    fireConfigurationChange("workbench.iconTheme");
    expect(posts.at(-1)).toEqual({ command: "fileIconThemeChanged" });

    await fileIconsHandler?.({
      command: "fileIcons",
      requestId: 3,
      files: ["src/app.ts"],
      folders: []
    });
    expect(posts.at(-1)).toMatchObject({
      command: "fileIcons",
      requestId: 3,
      active: false,
      files: {}
    });

    // Installed extension changes notify the webview too.
    fireExtensionsChange();
    expect(posts.at(-1)).toEqual({ command: "fileIconThemeChanged" });

    // After dispose, theme changes no longer post to the disposed webview.
    const countBeforeDispose = posts.length;
    registered.dispose();
    setActiveColorTheme(ColorThemeKind.Dark);
    fireConfigurationChange("workbench.iconTheme");
    fireExtensionsChange();
    expect(posts).toHaveLength(countBeforeDispose);
  });
});
