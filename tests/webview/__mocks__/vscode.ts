// SPDX-License-Identifier: AGPL-3.0-or-later AND MIT

import * as fs from "node:fs";
import * as path from "node:path";

// Load English translations from bundle.l10n.json
const l10nPath = path.resolve(__dirname, "../../../l10n/bundle.l10n.json");
const translations: Record<string, string> = JSON.parse(fs.readFileSync(l10nPath, "utf8"));

export const l10n = {
  t: (
    key: string,
    ...args: Array<string | number | boolean | Record<string, string | number | boolean>>
  ): string => {
    const template = translations[key] || key;

    // Handle object arguments (named parameters)
    if (args.length === 1 && typeof args[0] === "object" && !Array.isArray(args[0])) {
      return template.replace(/\{(\w+)\}/g, (_, name: string) => {
        const value = (args[0] as Record<string, string | number | boolean>)[name];
        return value !== undefined ? String(value) : `{${name}}`;
      });
    }

    // Handle positional arguments {0}, {1}, etc.
    if (args.length > 0) {
      return template.replace(/\{(\d+)\}/g, (_, index) => {
        const value = args[parseInt(index, 10)];
        return value !== undefined ? String(value) : `{${index}}`;
      });
    }

    return template;
  },
  uri: undefined
};

export const version = "1.101.0";
export const ConfigurationTarget = {
  Global: 1,
  Workspace: 2,
  WorkspaceFolder: 3
} as const;

export const ColorThemeKind = {
  Light: 1,
  Dark: 2,
  HighContrast: 3,
  HighContrastLight: 4
} as const;

type ConfigChangeEvent = {
  affectsConfiguration: (section: string) => boolean;
};
type MockExtension = {
  extensionPath: string;
  packageJSON: unknown;
};

const configChangeListeners = new Set<(event: ConfigChangeEvent) => void>();
const colorThemeChangeListeners = new Set<(theme: { kind: number }) => void>();
const extensionsChangeListeners = new Set<() => void>();
let activeColorThemeKind: number = ColorThemeKind.Dark;
let mockExtensions: MockExtension[] = [];

export const extensions = {
  get all(): readonly MockExtension[] {
    return mockExtensions;
  },
  onDidChange: (listener: () => void) => {
    extensionsChangeListeners.add(listener);
    return {
      dispose: () => {
        extensionsChangeListeners.delete(listener);
      }
    };
  }
};

export const Uri = {
  // As VS Code does it: forward slashes, and one in front of a drive letter.
  file: (fsPath: string) => {
    const uriPath = fsPath.replaceAll("\\", "/");
    return { fsPath, path: uriPath.startsWith("/") ? uriPath : `/${uriPath}` };
  },
  from: (components: { scheme: string; path?: string; query?: string }) => {
    const query = components.query ?? "";
    const value = `${components.scheme}:${components.path ?? ""}${query === "" ? "" : `?${query}`}`;
    return {
      scheme: components.scheme,
      path: components.path ?? "",
      query,
      value,
      toString: () => value
    };
  },
  parse: (value: string) => {
    const [schemeAndPath, query = ""] = value.split("?");
    return {
      path: schemeAndPath.replace(/^[^:]+:/, ""),
      query,
      value,
      toString: () => value
    };
  }
};

export const executedCommands: unknown[][] = [];
/** Settings this window doesn't know, as after an update without a reload. */
export const unregisteredConfigurationKeys = new Set<string>();
/** Errors for the next configuration writes, oldest first. */
export const configurationUpdateErrors: Error[] = [];
const manifestPath = path.resolve(__dirname, "../../../package.json");
const manifestSettings: Record<string, { default?: unknown }> = JSON.parse(
  fs.readFileSync(manifestPath, "utf8")
).contributes.configuration.properties;
type MockUri = {
  fsPath?: string;
  path?: string;
  query?: string;
  value?: string;
  toString?: () => string;
};

export const openedTextDocuments: MockUri[] = [];
export const openedExternalUris: Array<{ toString: () => string; value?: string }> = [];
export const clipboardWrites: string[] = [];
export const shownTextDocuments: Array<{
  document: { uri: MockUri };
  options: unknown;
}> = [];
export const shownOpenDialogs: unknown[] = [];
export const openDialogResults: Array<MockUri[] | undefined | Error> = [];
export const shownSaveDialogs: unknown[] = [];
export const saveDialogResults: Array<MockUri | undefined | Error> = [];
export const shownWarningMessages: unknown[][] = [];
export const warningMessageResults: Array<string | undefined | Error> = [];
export const configurationGlobalValues = new Map<string, unknown>();
export const configurationWorkspaceValues = new Map<string, unknown>();
export const configurationWorkspaceFolderValues = new Map<string, unknown>();
export const configurationUpdates: Array<{
  section: string;
  key: string;
  value: unknown;
  target: unknown;
}> = [];
export const createdTerminals: Array<{
  options: unknown;
  shown: boolean;
  sentText: string[];
}> = [];

export const commands = {
  executeCommand: async (...args: unknown[]) => {
    executedCommands.push(args);
  }
};

/**
 * Stand-in for `vscode.env.createTelemetryLogger`.
 *
 * Mirrors the one behavior the extension's design leans on: the logger, not
 * the extension, is what enforces VS Code's global telemetry setting. It does
 * NOT mirror logging-only mode — the real extension host suppresses sender
 * calls inside a test launch, which is exactly why the seam is verified
 * against a packaged build instead (see tests/extension/telemetry.test.ts).
 */
export type MockTelemetrySender = {
  sendEventData: (eventName: string, data?: Record<string, unknown>) => void;
  sendErrorData: (error: Error, data?: Record<string, unknown>) => void;
  flush?: () => void | Promise<void>;
};
export type MockTelemetryLogger = {
  sender: MockTelemetrySender;
  options: Record<string, unknown> | undefined;
  events: Array<{ name: string; data: Record<string, unknown> | undefined }>;
  disposed: boolean;
};

export const telemetryLoggers: MockTelemetryLogger[] = [];

export const env = {
  language: "en",
  isTelemetryEnabled: true,
  openExternal: async (uri: { toString: () => string; value?: string }) => {
    openedExternalUris.push(uri);
    return true;
  },
  clipboard: {
    writeText: async (text: string) => {
      clipboardWrites.push(text);
    }
  },
  createTelemetryLogger: (sender: MockTelemetrySender, options?: Record<string, unknown>) => {
    const record: MockTelemetryLogger = {
      sender,
      options,
      events: [],
      disposed: false
    };
    telemetryLoggers.push(record);
    return {
      get isUsageEnabled() {
        return env.isTelemetryEnabled;
      },
      get isErrorsEnabled() {
        return env.isTelemetryEnabled;
      },
      logUsage: (name: string, data?: Record<string, unknown>) => {
        if (!env.isTelemetryEnabled) return;
        record.events.push({ name, data });
        sender.sendEventData(name, data);
      },
      logError: () => {},
      dispose: () => {
        record.disposed = true;
      }
    };
  }
};

export const workspace = {
  getConfiguration: (section = "") => ({
    get: <T>(key: string, defaultValue?: T) => {
      const fullKey = configurationKey(section, key);
      if (configurationWorkspaceFolderValues.has(fullKey)) {
        return configurationWorkspaceFolderValues.get(fullKey) as T;
      }
      if (configurationWorkspaceValues.has(fullKey))
        return configurationWorkspaceValues.get(fullKey) as T;
      if (configurationGlobalValues.has(fullKey))
        return configurationGlobalValues.get(fullKey) as T;
      return defaultValue as T;
    },
    inspect: <T>(key: string) => {
      const fullKey = configurationKey(section, key);
      return {
        defaultValue: unregisteredConfigurationKeys.has(fullKey)
          ? undefined
          : (manifestSettings[fullKey]?.default as T | undefined),
        globalValue: configurationGlobalValues.get(fullKey) as T | undefined,
        workspaceValue: configurationWorkspaceValues.get(fullKey) as T | undefined,
        workspaceFolderValue: configurationWorkspaceFolderValues.get(fullKey) as T | undefined
      };
    },
    update: async (key: string, value: unknown, target: unknown) => {
      const fullKey = configurationKey(section, key);
      if (unregisteredConfigurationKeys.has(fullKey)) {
        throw new Error(
          `Unable to write to User Settings because ${fullKey} is not a registered configuration.`
        );
      }
      const failure = configurationUpdateErrors.shift();
      if (failure !== undefined) throw failure;
      configurationUpdates.push({ section, key, value, target });
      if (target === ConfigurationTarget.WorkspaceFolder) {
        setMapValue(configurationWorkspaceFolderValues, fullKey, value);
      } else if (target === ConfigurationTarget.Workspace) {
        setMapValue(configurationWorkspaceValues, fullKey, value);
      } else {
        setMapValue(configurationGlobalValues, fullKey, value);
      }
    }
  }),
  openTextDocument: async (uri: MockUri) => {
    openedTextDocuments.push(uri);
    return { uri };
  },
  onDidChangeConfiguration: (listener: (event: ConfigChangeEvent) => void) => {
    configChangeListeners.add(listener);
    return {
      dispose: () => {
        configChangeListeners.delete(listener);
      }
    };
  }
};

export const window = {
  get activeColorTheme() {
    return { kind: activeColorThemeKind };
  },
  onDidChangeActiveColorTheme: (listener: (theme: { kind: number }) => void) => {
    colorThemeChangeListeners.add(listener);
    return {
      dispose: () => {
        colorThemeChangeListeners.delete(listener);
      }
    };
  },
  showOpenDialog: async (options: unknown) => {
    shownOpenDialogs.push(options);
    const next = openDialogResults.shift();
    if (next instanceof Error) throw next;
    return next;
  },
  showSaveDialog: async (options: unknown) => {
    shownSaveDialogs.push(options);
    const next = saveDialogResults.shift();
    if (next instanceof Error) throw next;
    return next;
  },
  showWarningMessage: async (...args: unknown[]) => {
    shownWarningMessages.push(args);
    const next = warningMessageResults.shift();
    if (next instanceof Error) throw next;
    return next;
  },
  createTerminal: (options: unknown) => {
    const terminal = {
      options,
      shown: false,
      sentText: [] as string[]
    };
    createdTerminals.push(terminal);
    return {
      show: () => {
        terminal.shown = true;
      },
      sendText: (text: string) => {
        terminal.sentText.push(text);
      }
    };
  },
  showTextDocument: async (document: { uri: { fsPath: string } }, options: unknown) => {
    shownTextDocuments.push({ document, options });
  }
};

export function setConfigurationValue(
  section: string,
  key: string,
  value: unknown,
  scope: "global" | "workspace" | "workspaceFolder" = "global"
) {
  const fullKey = configurationKey(section, key);
  if (scope === "workspaceFolder") {
    setMapValue(configurationWorkspaceFolderValues, fullKey, value);
  } else if (scope === "workspace") {
    setMapValue(configurationWorkspaceValues, fullKey, value);
  } else {
    setMapValue(configurationGlobalValues, fullKey, value);
  }
}

export function setMockExtensions(next: MockExtension[]) {
  mockExtensions = [...next];
}

export function fireExtensionsChange() {
  for (const listener of [...extensionsChangeListeners]) {
    listener();
  }
}

export function setActiveColorTheme(kind: number) {
  activeColorThemeKind = kind;
  for (const listener of [...colorThemeChangeListeners]) {
    listener({ kind });
  }
}

export function fireConfigurationChange(section: string) {
  const event: ConfigChangeEvent = {
    affectsConfiguration: (candidate: string) =>
      candidate === section ||
      section.startsWith(`${candidate}.`) ||
      candidate.startsWith(`${section}.`)
  };
  for (const listener of [...configChangeListeners]) {
    listener(event);
  }
}

export function resetVscodeMock() {
  configChangeListeners.clear();
  colorThemeChangeListeners.clear();
  extensionsChangeListeners.clear();
  activeColorThemeKind = ColorThemeKind.Dark;
  mockExtensions = [];
  executedCommands.splice(0);
  telemetryLoggers.splice(0);
  env.isTelemetryEnabled = true;
  openedTextDocuments.splice(0);
  openedExternalUris.splice(0);
  clipboardWrites.splice(0);
  shownTextDocuments.splice(0);
  shownOpenDialogs.splice(0);
  openDialogResults.splice(0);
  shownSaveDialogs.splice(0);
  saveDialogResults.splice(0);
  shownWarningMessages.splice(0);
  warningMessageResults.splice(0);
  configurationGlobalValues.clear();
  configurationWorkspaceValues.clear();
  configurationWorkspaceFolderValues.clear();
  configurationUpdates.splice(0);
  configurationUpdateErrors.splice(0);
  unregisteredConfigurationKeys.clear();
  createdTerminals.splice(0);
}

function configurationKey(section: string, key: string) {
  return section === "" ? key : `${section}.${key}`;
}

function setMapValue(map: Map<string, unknown>, key: string, value: unknown) {
  if (value === undefined) {
    map.delete(key);
  } else {
    map.set(key, value);
  }
}
