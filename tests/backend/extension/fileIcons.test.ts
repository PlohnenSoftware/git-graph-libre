// SPDX-License-Identifier: AGPL-3.0-or-later

import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";

import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("vscode", () => ({
  ColorThemeKind: {
    Light: 1,
    Dark: 2,
    HighContrast: 3,
    HighContrastLight: 4
  },
  extensions: { all: [] },
  window: { activeColorTheme: { kind: 2 } },
  workspace: { getConfiguration: () => ({ get: () => null }) }
}));

import {
  createFileIconService,
  extractFileExtensions,
  type FileIconColorThemeKind,
  type FileIconExtensionEntry,
  type FileIconHost,
  parseJsonc
} from "@/extension/fileIcons";

const tempDirs: string[] = [];

function makeTempDir(prefix: string): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

function writeFile(root: string, relPath: string, content: string | Buffer): string {
  const fullPath = path.join(root, relPath);
  fs.mkdirSync(path.dirname(fullPath), { recursive: true });
  fs.writeFileSync(fullPath, content);
  return fullPath;
}

function makeSvg(label: string): string {
  return `<svg xmlns="http://www.w3.org/2000/svg"><title>${label}</title></svg>`;
}

function decodeBase64DataUri(dataUri: string): string {
  const commaIndex = dataUri.indexOf(",");
  return Buffer.from(dataUri.slice(commaIndex + 1), "base64").toString("utf8");
}

function createPictureThemeFixture(rootDir: string): FileIconExtensionEntry {
  const extDir = path.join(rootDir, "picture-theme");
  for (const name of [
    "file-default",
    "file-light",
    "file-hc",
    "parent-win-ini",
    "win-ini",
    "parent-ini",
    "ini",
    "dts",
    "ts",
    "ts-light",
    "ts-hc",
    "lang-python",
    "lang-docker",
    "lang-makefile",
    "lang-config",
    "folder",
    "folder-open",
    "folder-light",
    "folder-src",
    "folder-src-open",
    "folder-nested-components",
    "folder-docs",
    "png-icon"
  ]) {
    writeFile(extDir, `icons/${name}.svg`, makeSvg(name));
  }
  writeFile(extDir, "icons/png-icon.png", Buffer.from([0x89, 0x50, 0x4e, 0x47]));

  // Theme file intentionally uses JSONC line comments, block comments, BOM,
  // trailing commas, and `../icons/` paths that use `..` while staying inside
  // the extension folder.
  const themeJsonc = `\uFEFF{
    // Picture theme with full precedence coverage
    "iconDefinitions": {
      "_file": { "iconPath": "../icons/file-default.svg" },
      "_file_light": { "iconPath": "../icons/file-light.svg" },
      "_file_hc": { "iconPath": "../icons/file-hc.svg" },
      "_parent_win_ini": { "iconPath": "../icons/parent-win-ini.svg" },
      "_win_ini": { "iconPath": "../icons/win-ini.svg" },
      "_parent_ini": { "iconPath": "../icons/parent-ini.svg" },
      "_ini": { "iconPath": "../icons/ini.svg" },
      "_dts": { "iconPath": "../icons/dts.svg" },
      "_ts": { "iconPath": "../icons/ts.svg" },
      "_ts_light": { "iconPath": "../icons/ts-light.svg" },
      "_ts_hc": { "iconPath": "../icons/ts-hc.svg" },
      "_python": { "iconPath": "../icons/lang-python.svg" },
      "_docker": { "iconPath": "../icons/lang-docker.svg" },
      "_makefile": { "iconPath": "../icons/lang-makefile.svg" },
      "_config": { "iconPath": "../icons/lang-config.svg" },
      "_folder": { "iconPath": "../icons/folder.svg" },
      "_folder_open": { "iconPath": "../icons/folder-open.svg" },
      "_folder_light": { "iconPath": "../icons/folder-light.svg" },
      "_folder_src": { "iconPath": "../icons/folder-src.svg" },
      "_folder_src_open": { "iconPath": "../icons/folder-src-open.svg" },
      "_folder_components": { "iconPath": "../icons/folder-nested-components.svg" },
      "_folder_docs": { "iconPath": "../icons/folder-docs.svg" },
      "_png": { "iconPath": "../icons/png-icon.png" },
      "_escaped": { "iconPath": "../../outside-secret.svg" },
      "_missing": { "iconPath": "../icons/does-not-exist.svg" },
    },
    /* Root associations */
    "file": "_file",
    "folder": "_folder",
    "folderExpanded": "_folder_open",
    "fileNames": {
      "system/win.ini": "_parent_win_ini",
      "win.ini": "_win_ini",
      "logo.png": "_png",
      "escape.txt": "_escaped",
      "missing.txt": "_missing",
    },
    "fileExtensions": {
      "system/ini": "_parent_ini",
      "ini": "_ini",
      "d.ts": "_dts",
      "ts": "_ts",
    },
    "folderNames": {
      "src": "_folder_src",
      "src/components": "_folder_components",
      "docs": "_folder_docs",
    },
    "folderNamesExpanded": {
      "src": "_folder_src_open",
    },
    "languageIds": {
      "python": "_python",
      "dockerfile": "_docker",
      "makefile": "_makefile",
      "appconfig": "_config",
    },
    "light": {
      "file": "_file_light",
      "folder": "_folder_light",
      "fileExtensions": {
        "ts": "_ts_light",
      },
    },
    "highContrast": {
      "file": "_file_hc",
      "fileExtensions": {
        "ts": "_ts_hc",
      },
    },
  }`;
  writeFile(extDir, "themes/picture-icon-theme.json", themeJsonc);

  return {
    extensionPath: extDir,
    packageJSON: {
      contributes: {
        iconThemes: [
          {
            id: "test-picture-theme",
            label: "Test Picture Theme",
            path: "./themes/picture-icon-theme.json"
          }
        ]
      }
    }
  };
}

function createFontThemeFixture(rootDir: string): FileIconExtensionEntry {
  const extDir = path.join(rootDir, "font-theme");
  writeFile(extDir, "fonts/seti.woff", Buffer.from("FAKE-WOFF-FONT-DATA"));
  writeFile(extDir, "fonts/alt.woff2", Buffer.from("FAKE-WOFF2-ALT-DATA"));

  const themeJson = JSON.stringify({
    fonts: [
      {
        id: "seti",
        src: [{ path: "../fonts/seti.woff", format: "woff" }],
        weight: "normal",
        style: "normal",
        size: "150%"
      },
      {
        id: "alt",
        src: [
          { path: "../fonts/alt.woff2", format: "woff2" },
          { path: "../../outside.woff", format: "woff" }
        ],
        weight: "bold",
        style: "italic",
        size: "120%"
      }
    ],
    iconDefinitions: {
      _default: { fontCharacter: "\\E023", fontColor: "#d4d7d6" },
      _default_light: { fontCharacter: "\\E023", fontColor: "#4d5a5e" },
      _ts: { fontCharacter: "\\E099", fontColor: "#519aba" },
      _ts_hc: { fontCharacter: "\\E099", fontColor: "#ffffff", fontSize: "160%" },
      _alt: { fontId: "alt", fontCharacter: "\uEA01", fontColor: "#cbcb41", fontSize: "130%" }
    },
    file: "_default",
    fileExtensions: {
      ts: "_ts"
    },
    fileNames: {
      "special.alt": "_alt"
    },
    languageIds: {
      python: "_ts"
    },
    light: {
      file: "_default_light"
    },
    highContrast: {
      fileExtensions: {
        ts: "_ts_hc"
      }
    }
  });
  writeFile(extDir, "themes/font-icon-theme.json", themeJson);

  return {
    extensionPath: extDir,
    packageJSON: {
      contributes: {
        iconThemes: [
          {
            id: "test-font-theme",
            label: "Test Font Theme",
            path: "./themes/font-icon-theme.json"
          }
        ]
      }
    }
  };
}

function createLanguageExtensionFixture(): FileIconExtensionEntry {
  return {
    extensionPath: "/virtual/languages",
    packageJSON: {
      contributes: {
        languages: [
          { id: "python", extensions: [".py", ".pyw"] },
          { id: "dockerfile", filenames: ["Dockerfile"], filenamePatterns: ["Dockerfile.*"] },
          { id: "makefile", filenames: ["Makefile"] },
          { id: "appconfig", filenamePatterns: ["**/config/*.cfg"] }
        ]
      }
    }
  };
}

function createMutableHost(initial: {
  themeId: string | null;
  colorThemeKind?: FileIconColorThemeKind;
  extensions: FileIconExtensionEntry[];
}): {
  host: FileIconHost;
  setThemeId: (id: string | null) => void;
  setColorThemeKind: (kind: FileIconColorThemeKind) => void;
  setExtensions: (exts: FileIconExtensionEntry[]) => void;
} {
  let themeId = initial.themeId;
  let colorThemeKind: FileIconColorThemeKind = initial.colorThemeKind ?? "dark";
  let extensions = initial.extensions;
  const listeners = new Set<() => void>();
  const notify = () => {
    for (const listener of listeners) listener();
  };

  return {
    host: {
      getIconThemeId: () => themeId,
      getColorThemeKind: () => colorThemeKind,
      getExtensions: () => extensions,
      onDidChange: (listener) => {
        listeners.add(listener);
        return {
          dispose: () => {
            listeners.delete(listener);
          }
        };
      }
    },
    setThemeId: (next) => {
      themeId = next;
      notify();
    },
    setColorThemeKind: (next) => {
      colorThemeKind = next;
      notify();
    },
    setExtensions: (next) => {
      extensions = next;
      notify();
    }
  };
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir !== undefined) {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  }
});

describe("parseJsonc", () => {
  it("strips line comments, block comments, BOM, and trailing commas while preserving strings", () => {
    const raw = `\uFEFF{
      // line comment
      "url": "https://example.test/*not-a-comment*/,}",
      /* block
         comment */
      "arr": [1, 2,],
    }`;
    expect(parseJsonc(raw)).toEqual({
      url: "https://example.test/*not-a-comment*/,}",
      arr: [1, 2]
    });
  });

  it("rejects unterminated block comments and double commas", () => {
    expect(() => parseJsonc('{"a": 1 /* unterminated')).toThrow(SyntaxError);
    expect(() => parseJsonc("[1,,2]")).toThrow(SyntaxError);
  });
});

describe("extractFileExtensions", () => {
  it("returns extensions longest-first and does not treat a bare dotfile as an extension", () => {
    expect(extractFileExtensions("types.spec.d.ts")).toEqual(["spec.d.ts", "d.ts", "ts"]);
    expect(extractFileExtensions(".gitignore")).toEqual([]);
    expect(extractFileExtensions(".eslintrc.json")).toEqual(["json"]);
    expect(extractFileExtensions("dockerfile")).toEqual([]);
  });
});

describe("fileIcons service — picture theme", () => {
  it("follows VS Code's exact file and folder lookup order, case-insensitively", async () => {
    const root = makeTempDir("ggl-file-icons-picture-");
    writeFile(root, "outside-secret.svg", makeSvg("secret"));
    const pictureExt = createPictureThemeFixture(root);
    const langExt = createLanguageExtensionFixture();
    const logs: string[] = [];
    const { host } = createMutableHost({
      themeId: "test-picture-theme",
      extensions: [pictureExt, langExt]
    });
    const service = createFileIconService({ host, log: (line) => logs.push(line) });

    const res = await service.resolveIcons({
      files: [
        "a/SYSTEM/WIN.INI", // 1. file name with parent folder
        "other/WIN.INI", // 2. file name
        "a/system/boot.INI", // 3. extension with parent folder
        "other/boot.ini", // 4. extension
        "types/global.D.TS", // 4b. longer extension wins over ts
        "src/index.ts", // 4c. shorter extension
        "scripts/build.PY", // 5a. language by extension
        "docker/Dockerfile", // 5b. language by filename
        "docker/Dockerfile.prod", // 5c. language by filenamePattern
        "ops/config/app.cfg", // 5d. language by path filenamePattern
        "assets/logo.png", // PNG image data URI
        "unknown/readme.xyz" // 6. default `file`
      ],
      folders: ["src", "src/components", "docs", "other"]
    });

    expect(res.active).toBe(true);
    expect(res.fonts).toEqual([]);
    expect(res.files).toEqual({
      "a/SYSTEM/WIN.INI": "_parent_win_ini",
      "other/WIN.INI": "_win_ini",
      "a/system/boot.INI": "_parent_ini",
      "other/boot.ini": "_ini",
      "types/global.D.TS": "_dts",
      "src/index.ts": "_ts",
      "scripts/build.PY": "_python",
      "docker/Dockerfile": "_docker",
      "docker/Dockerfile.prod": "_docker",
      "ops/config/app.cfg": "_config",
      "assets/logo.png": "_png",
      "unknown/readme.xyz": "_file"
    });
    // Both Dockerfile paths share one deduplicated icon definition.
    expect(res.definitions._docker).toMatchObject({ kind: "image" });
    if (res.definitions._docker.kind === "image") {
      expect(res.definitions._docker.dataUri.startsWith("data:image/svg+xml;base64,")).toBe(true);
      expect(decodeBase64DataUri(res.definitions._docker.dataUri)).toContain("lang-docker");
    }
    expect(res.definitions._png).toMatchObject({ kind: "image" });
    if (res.definitions._png.kind === "image") {
      expect(res.definitions._png.dataUri.startsWith("data:image/png;base64,")).toBe(true);
    }

    // Folders: expanded/collapsed, parent-scoped, named-without-expanded, and generic fallback.
    expect(res.folders).toEqual({
      src: { closed: "_folder_src", open: "_folder_src_open" },
      "src/components": { closed: "_folder_components", open: "_folder_components" },
      docs: { closed: "_folder_docs", open: "_folder_docs" },
      other: { closed: "_folder", open: "_folder_open" }
    });
    expect(logs).toEqual([]);
    service.dispose();
  });

  it("applies light and highContrast overlays by active color theme and invalidates on change", async () => {
    const root = makeTempDir("ggl-file-icons-variants-");
    const pictureExt = createPictureThemeFixture(root);
    const { host, setColorThemeKind } = createMutableHost({
      themeId: "test-picture-theme",
      colorThemeKind: "dark",
      extensions: [pictureExt]
    });
    const service = createFileIconService({ host });
    const notifications: number[] = [];
    service.onThemeChanged(() => notifications.push(Date.now()));

    const darkRes = await service.resolveIcons({
      files: ["a.ts", "plain.unknown"],
      folders: ["other"]
    });
    expect(darkRes.files["a.ts"]).toBe("_ts");
    expect(darkRes.files["plain.unknown"]).toBe("_file");
    expect(darkRes.folders.other).toEqual({ closed: "_folder", open: "_folder_open" });

    setColorThemeKind("light");
    expect(notifications).toHaveLength(1);
    const lightRes = await service.resolveIcons({
      files: ["a.ts", "plain.unknown"],
      folders: ["other"]
    });
    expect(lightRes.themeRevision).toBeGreaterThan(darkRes.themeRevision);
    expect(lightRes.files["a.ts"]).toBe("_ts_light");
    expect(lightRes.files["plain.unknown"]).toBe("_file_light");
    expect(lightRes.folders.other).toEqual({ closed: "_folder_light", open: "_folder_open" });

    setColorThemeKind("highContrast");
    expect(notifications).toHaveLength(2);
    const hcRes = await service.resolveIcons({
      files: ["a.ts", "plain.unknown"],
      folders: ["other"]
    });
    expect(hcRes.files["a.ts"]).toBe("_ts_hc");
    expect(hcRes.files["plain.unknown"]).toBe("_file_hc");

    // HighContrastLight uses the light icon set for dark-on-light contrast.
    setColorThemeKind("highContrastLight");
    const hcLightRes = await service.resolveIcons({
      files: ["a.ts", "plain.unknown"],
      folders: []
    });
    expect(hcLightRes.files["a.ts"]).toBe("_ts_light");
    expect(hcLightRes.files["plain.unknown"]).toBe("_file_light");

    service.dispose();
  });

  it("rejects icon paths escaping the extension folder and missing files, logging once each", async () => {
    const root = makeTempDir("ggl-file-icons-escape-");
    writeFile(root, "outside-secret.svg", makeSvg("secret"));
    const pictureExt = createPictureThemeFixture(root);
    const logs: string[] = [];
    const { host } = createMutableHost({
      themeId: "test-picture-theme",
      extensions: [pictureExt]
    });
    const service = createFileIconService({ host, log: (line) => logs.push(line) });

    const first = await service.resolveIcons({
      files: ["escape.txt", "missing.txt", "ok.ts"],
      folders: []
    });
    expect(first.files["escape.txt"]).toBeUndefined();
    expect(first.files["missing.txt"]).toBeUndefined();
    expect(first.files["ok.ts"]).toBe("_ts");
    expect(logs).toHaveLength(2);
    expect(logs[0]).toContain("escapes extension");
    expect(logs[1]).toContain("_missing");

    // Cached failure: a second request does not log again.
    await service.resolveIcons({ files: ["escape.txt", "missing.txt"], folders: [] });
    expect(logs).toHaveLength(2);
    service.dispose();
  });

  it("reads a theme whose extension folder is a link, and still rejects paths outside it", async () => {
    const root = makeTempDir("ggl-file-icons-link-");
    writeFile(root, "store/outside-secret.svg", makeSvg("secret"));
    const installed = createPictureThemeFixture(path.join(root, "store"));
    const linkDir = path.join(root, "extensions");
    fs.symlinkSync(installed.extensionPath, linkDir, "junction");
    const fontExt = createFontThemeFixture(path.join(root, "store"));
    const fontLinkDir = path.join(root, "font-extension");
    fs.symlinkSync(fontExt.extensionPath, fontLinkDir, "junction");
    const logs: string[] = [];
    const { host, setThemeId } = createMutableHost({
      themeId: "test-picture-theme",
      extensions: [
        { ...installed, extensionPath: linkDir },
        { ...fontExt, extensionPath: fontLinkDir }
      ]
    });
    const service = createFileIconService({ host, log: (line) => logs.push(line) });

    const pictures = await service.resolveIcons({ files: ["ok.ts", "escape.txt"], folders: [] });
    expect(pictures.files).toEqual({ "ok.ts": "_ts" });
    expect(logs).toHaveLength(1);
    expect(logs[0]).toContain("escapes extension");

    setThemeId("test-font-theme");
    const glyphs = await service.resolveIcons({ files: ["ok.ts"], folders: [] });
    expect(glyphs.fonts.length).toBeGreaterThan(0);
    expect(logs).toHaveLength(1);
    service.dispose();
  });
});

describe("fileIcons service — font theme", () => {
  it("loads font data URIs, decodes glyph escapes, applies color/size, and leaves folders empty", async () => {
    const root = makeTempDir("ggl-file-icons-font-");
    const fontExt = createFontThemeFixture(root);
    const langExt = createLanguageExtensionFixture();
    const { host, setColorThemeKind } = createMutableHost({
      themeId: "test-font-theme",
      colorThemeKind: "dark",
      extensions: [fontExt, langExt]
    });
    const service = createFileIconService({ host });

    const first = await service.resolveIcons({
      files: ["app.ts", "tool.py", "special.alt", "notes.unknown"],
      folders: ["src"]
    });

    expect(first.active).toBe(true);
    expect(first.fonts).toHaveLength(2);
    expect(first.fonts[0].src[0].dataUri).toMatch(/^data:font\/woff;base64,/);
    expect(first.fonts[0].src[0].format).toBe("woff");
    expect(first.fonts[0].size).toBe("150%");
    expect(first.fonts[1].src[0].dataUri).toMatch(/^data:font\/woff2;base64,/);
    expect(first.fonts[1].weight).toBe("bold");
    expect(first.fonts[1].style).toBe("italic");

    expect(first.files).toEqual({
      "app.ts": "_ts",
      "tool.py": "_ts",
      "special.alt": "_alt",
      "notes.unknown": "_default"
    });
    expect(first.definitions._ts).toEqual({
      kind: "font",
      fontFamily: first.fonts[0].family,
      character: "\uE099",
      color: "#519aba",
      size: "150%"
    });
    expect(first.definitions._alt).toEqual({
      kind: "font",
      fontFamily: first.fonts[1].family,
      character: "\uEA01",
      color: "#cbcb41",
      size: "130%"
    });
    // Seti-like font theme defines no folder icons: folders fall back to GGL's default icon.
    expect(first.folders).toEqual({});

    // Second request with loadedFontRevision skips re-sending font binaries.
    const second = await service.resolveIcons({
      files: ["app.ts"],
      folders: [],
      loadedFontRevision: first.themeRevision
    });
    expect(second.fonts).toEqual([]);
    expect(second.files["app.ts"]).toBe("_ts");

    // High contrast variant uses updated fontSize and fontColor with a fresh font family name.
    setColorThemeKind("highContrast");
    const hc = await service.resolveIcons({ files: ["app.ts"], folders: [] });
    expect(hc.fonts[0].family).not.toBe(first.fonts[0].family);
    expect(hc.definitions._ts_hc).toEqual({
      kind: "font",
      fontFamily: hc.fonts[0].family,
      character: "\uE099",
      color: "#ffffff",
      size: "160%"
    });

    service.dispose();
  });

  it("rejects font sources that leave the extension directory and falls back cleanly", async () => {
    const root = makeTempDir("ggl-file-icons-font-escape-");
    writeFile(root, "outside.woff", Buffer.from("SECRET-FONT"));
    const extDir = path.join(root, "bad-font-theme");
    writeFile(
      extDir,
      "themes/bad-font.json",
      JSON.stringify({
        fonts: [{ id: "bad", src: [{ path: "../../outside.woff", format: "woff" }] }],
        iconDefinitions: { _ts: { fontCharacter: "\\E099", fontColor: "#519aba" } },
        fileExtensions: { ts: "_ts" }
      })
    );
    const logs: string[] = [];
    const { host } = createMutableHost({
      themeId: "bad-font-theme",
      extensions: [
        {
          extensionPath: extDir,
          packageJSON: {
            contributes: {
              iconThemes: [{ id: "bad-font-theme", path: "./themes/bad-font.json" }]
            }
          }
        }
      ]
    });
    const service = createFileIconService({ host, log: (line) => logs.push(line) });

    const res = await service.resolveIcons({ files: ["a.ts"], folders: [] });
    expect(res.active).toBe(true);
    expect(res.fonts).toEqual([]);
    expect(res.files["a.ts"]).toBeUndefined();
    expect(logs.some((line) => line.includes("escapes extension"))).toBe(true);
    service.dispose();
  });
});

describe("fileIcons service — fallbacks and error handling", () => {
  it("stays inactive with no log when no icon theme is configured", async () => {
    const logs: string[] = [];
    const { host } = createMutableHost({ themeId: null, extensions: [] });
    const service = createFileIconService({ host, log: (line) => logs.push(line) });

    const res = await service.resolveIcons({ files: ["a.ts"], folders: ["src"] });
    expect(res.active).toBe(false);
    expect(res.definitions).toEqual({});
    expect(res.files).toEqual({});
    expect(res.folders).toEqual({});
    expect(logs).toEqual([]);
    service.dispose();
  });

  it("logs once and falls back when the configured theme is missing from installed extensions", async () => {
    const logs: string[] = [];
    const { host } = createMutableHost({ themeId: "missing-theme", extensions: [] });
    const service = createFileIconService({ host, log: (line) => logs.push(line) });

    const res = await service.resolveIcons({ files: ["a.ts"], folders: [] });
    expect(res.active).toBe(false);
    expect(logs).toHaveLength(1);
    expect(logs[0]).toContain("missing-theme");

    // Repeated call reuses the cached inactive state without spamming logs.
    await service.resolveIcons({ files: ["b.ts"], folders: [] });
    expect(logs).toHaveLength(1);
    service.dispose();
  });

  it("logs once and falls back on a broken JSON theme file", async () => {
    const root = makeTempDir("ggl-file-icons-broken-");
    const extDir = path.join(root, "broken-theme");
    writeFile(extDir, "themes/broken.json", "{ not valid json");
    const logs: string[] = [];
    const { host } = createMutableHost({
      themeId: "broken-theme",
      extensions: [
        {
          extensionPath: extDir,
          packageJSON: {
            contributes: {
              iconThemes: [{ id: "broken-theme", path: "./themes/broken.json" }]
            }
          }
        }
      ]
    });
    const service = createFileIconService({ host, log: (line) => logs.push(line) });

    const res = await service.resolveIcons({ files: ["a.ts"], folders: [] });
    expect(res.active).toBe(false);
    expect(logs).toHaveLength(1);
    expect(logs[0]).toContain("failed to load icon theme");
    service.dispose();
  });

  it("rejects a theme manifest path that leaves its own extension directory", async () => {
    const root = makeTempDir("ggl-file-icons-manifest-escape-");
    const extDir = path.join(root, "escape-theme");
    fs.mkdirSync(extDir, { recursive: true });
    writeFile(root, "outside-theme.json", JSON.stringify({ iconDefinitions: {} }));
    const logs: string[] = [];
    const { host } = createMutableHost({
      themeId: "escape-theme",
      extensions: [
        {
          extensionPath: extDir,
          packageJSON: {
            contributes: {
              iconThemes: [{ id: "escape-theme", path: "../outside-theme.json" }]
            }
          }
        }
      ]
    });
    const service = createFileIconService({ host, log: (line) => logs.push(line) });

    const res = await service.resolveIcons({ files: ["a.ts"], folders: [] });
    expect(res.active).toBe(false);
    expect(logs).toHaveLength(1);
    expect(logs[0]).toContain("escapes extension");
    service.dispose();
  });

  it("reloads when extensions change so a newly installed theme takes effect", async () => {
    const root = makeTempDir("ggl-file-icons-reload-");
    const pictureExt = createPictureThemeFixture(root);
    const { host, setExtensions } = createMutableHost({
      themeId: "test-picture-theme",
      extensions: []
    });
    const service = createFileIconService({ host });

    const before = await service.resolveIcons({ files: ["index.ts"], folders: [] });
    expect(before.active).toBe(false);

    setExtensions([pictureExt]);
    const after = await service.resolveIcons({ files: ["index.ts"], folders: [] });
    expect(after.active).toBe(true);
    expect(after.files["index.ts"]).toBe("_ts");
    service.dispose();
  });
});
