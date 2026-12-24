// SPDX-License-Identifier: AGPL-3.0-or-later

import * as fs from "node:fs";
import * as path from "node:path";

import { describe, expect, it, vi } from "vitest";

const bundlePath = path.resolve(process.cwd(), "l10n/bundle.l10n.json");
const bundleTranslations: Record<string, string> = JSON.parse(fs.readFileSync(bundlePath, "utf8"));

vi.mock("vscode", () => ({
  l10n: {
    t: (key: string, ...args: unknown[]) =>
      (bundleTranslations[key] ?? key).replace(/\{(\d+)\}/g, (_match, index: string) =>
        String(args[Number(index)] ?? `{${index}}`)
      ),
    uri: undefined
  },
  window: {
    showWarningMessage: vi.fn(async () => undefined)
  }
}));

import {
  createVscodeDeprecationWarning,
  isVscodeVersionBelow,
  UPCOMING_MINIMUM_VSCODE_VERSION
} from "@/extension/vscodeDeprecationWarning";

type ShownNotification = {
  message: string;
  options: { modal: boolean };
  items: string[];
};

function createWindowStub(options?: { fail?: boolean }) {
  const shown: ShownNotification[] = [];
  return {
    shown,
    api: {
      showWarningMessage(message: string, opts: { modal: boolean }, ...items: string[]) {
        shown.push({ message, options: opts, items });
        if (options?.fail) return Promise.reject(new Error("toast failed"));
        return Promise.resolve(undefined);
      }
    }
  };
}

describe("isVscodeVersionBelow", () => {
  it.each(["1.98.0", "1.98.2", "1.99.0", "1.100.9", "1.100.0-insider"])(
    "treats %s as below the upcoming minimum",
    (version) => {
      expect(isVscodeVersionBelow(version, UPCOMING_MINIMUM_VSCODE_VERSION)).toBe(true);
    }
  );

  it.each(["1.101.0", "1.101.1", "1.102.0", "1.110.3", "2.0.0", "1.101.0-insider"])(
    "treats %s as at or above the upcoming minimum",
    (version) => {
      expect(isVscodeVersionBelow(version, UPCOMING_MINIMUM_VSCODE_VERSION)).toBe(false);
    }
  );

  it.each(["", "unknown", "1.x", "not-a-version"])(
    "treats unparseable version %j as not below, so no warning is shown on a guess",
    (version) => {
      expect(isVscodeVersionBelow(version, UPCOMING_MINIMUM_VSCODE_VERSION)).toBe(false);
    }
  );
});

describe("createVscodeDeprecationWarning", () => {
  it("shows a non-modal warning naming the current and required versions on an old host", async () => {
    const window = createWindowStub();
    const warning = createVscodeDeprecationWarning({ hostVersion: "1.98.2", window: window.api });

    await warning.maybeShow();

    expect(window.shown).toEqual([
      {
        message: bundleTranslations["deprecation.vscode.message"]
          .replaceAll("{0}", "1.98.2")
          .replaceAll("{1}", UPCOMING_MINIMUM_VSCODE_VERSION),
        options: { modal: false },
        items: [bundleTranslations["dialog.dismiss"]]
      }
    ]);
  });

  it("shows at most once per session, even when called again", async () => {
    const window = createWindowStub();
    const warning = createVscodeDeprecationWarning({ hostVersion: "1.100.0", window: window.api });

    await warning.maybeShow();
    await warning.maybeShow();

    expect(window.shown).toHaveLength(1);
  });

  it.each(["1.101.0", "1.102.0", "unknown"])("shows nothing on host version %s", async (hostVersion) => {
    const window = createWindowStub();
    const warning = createVscodeDeprecationWarning({ hostVersion, window: window.api });

    await warning.maybeShow();

    expect(window.shown).toEqual([]);
  });

  it("never throws when the notification fails, and logs the failure", async () => {
    const window = createWindowStub({ fail: true });
    const logs: string[] = [];
    const warning = createVscodeDeprecationWarning({
      hostVersion: "1.98.0",
      window: window.api,
      logger: { log: (message: string) => logs.push(message) }
    });

    await expect(warning.maybeShow()).resolves.toBeUndefined();
    expect(logs.some((line) => line.includes("[deprecation]"))).toBe(true);
  });
});
