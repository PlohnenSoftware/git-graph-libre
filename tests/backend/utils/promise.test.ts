// SPDX-License-Identifier: AGPL-3.0-or-later

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { withTimeout } from "@/backend/utils/promise";

describe("withTimeout", () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  const late = () => new Error("too late");

  it("passes on what the work answers, and leaves no timer behind", async () => {
    await expect(withTimeout(Promise.resolve("done"), 1000, late)).resolves.toBe("done");
    await expect(withTimeout(Promise.reject(new Error("no")), 1000, late)).rejects.toThrow("no");
    expect(vi.getTimerCount()).toBe(0);
  });

  it("stops waiting at the timeout, and ignores what the work answers later", async () => {
    let fail: (error: Error) => void = () => undefined;
    const work = new Promise<string>((_, reject) => {
      fail = reject;
    });
    const outcome = expect(withTimeout(work, 1000, late)).rejects.toThrow("too late");

    await vi.advanceTimersByTimeAsync(999);
    expect(vi.getTimerCount()).toBe(1);
    await vi.advanceTimersByTimeAsync(1);
    await outcome;
    // Vitest fails the run if nobody handles this rejection.
    fail(new Error("never seen"));
    await vi.advanceTimersByTimeAsync(0);
  });
});
