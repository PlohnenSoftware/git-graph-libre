// SPDX-License-Identifier: AGPL-3.0-or-later AND MIT

import path from "node:path";

import { defineConfig } from "vitest/config";

const alias = [
  { find: /^@\//, replacement: path.resolve(__dirname, "src") + "/" },
  { find: /^@tests\//, replacement: path.resolve(__dirname, "tests") + "/" }
];

// Starting `git` costs 40-70 ms on Windows, against a few on Linux, and a test
// against real repositories starts up to hundreds. Vitest's own limits (5 s a
// test, 10 s a hook) fit Linux and macOS only. They are set per project because
// `--hookTimeout` on the command line does not reach one.
const limits = process.platform === "win32" ? { testTimeout: 60_000, hookTimeout: 60_000 } : {};

export default defineConfig({
  test: {
    projects: [
      {
        resolve: { alias },
        test: {
          ...limits,
          name: "backend",
          include: ["tests/backend/**/*.test.ts"]
        }
      },
      {
        resolve: {
          alias: [
            ...alias,
            {
              find: "vscode",
              replacement: path.resolve(__dirname, "tests/webview/__mocks__/vscode.ts")
            }
          ]
        },
        test: {
          ...limits,
          name: "webview",
          environment: "jsdom",
          include: ["tests/webview/**/*.test.ts"],
          setupFiles: ["tests/webview/setup.ts"]
        }
      }
    ]
  }
});
