// SPDX-License-Identifier: AGPL-3.0-or-later

import { afterEach, describe, expect, it, vi } from "vitest";

import { killProcessTree } from "@/backend/utils/processTree";

afterEach(() => vi.unstubAllEnvs());

describe("killProcessTree", () => {
  it("runs taskkill /T /F from the system directory on Windows", () => {
    const on = vi.fn();
    const start = vi.fn(() => ({ on })) as never;
    const child = { pid: 4242, kill: vi.fn() };
    vi.stubEnv("SystemRoot", String.raw`C:\Windows`);
    killProcessTree(child, "win32", start);
    expect(start).toHaveBeenCalledWith(
      String.raw`C:\Windows\System32\taskkill.exe`,
      ["/pid", "4242", "/T", "/F"],
      { stdio: "ignore", windowsHide: true }
    );
    expect(child.kill).not.toHaveBeenCalled();
  });

  it("falls back to killing the child when taskkill cannot start", () => {
    let onError: () => void = () => undefined;
    const start = vi.fn(() => ({
      on: (_event: string, listener: () => void) => {
        onError = listener;
      }
    })) as never;
    const child = { pid: 1, kill: vi.fn() };
    killProcessTree(child, "win32", start);
    onError();
    expect(child.kill).toHaveBeenCalledOnce();
  });

  it("does nothing for a child that never started", () => {
    const child = { pid: undefined, kill: vi.fn() };
    killProcessTree(child, "linux");
    expect(child.kill).not.toHaveBeenCalled();
  });
});
