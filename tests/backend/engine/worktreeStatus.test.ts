// SPDX-License-Identifier: AGPL-3.0-or-later

import { describe, expect, it } from "vitest";

import { parseEngineStatus } from "@/backend/engine/worktreeStatus";

const LIMIT = 20;

const payload = (count: unknown, truncated: unknown = false) =>
  JSON.stringify({ count, truncated });

describe("parseEngineStatus", () => {
  it("says clean only when there is no change at all", () => {
    expect(parseEngineStatus(payload(0), LIMIT)).toEqual({
      state: "clean",
      count: 0,
      truncated: false
    });
    for (const [count, truncated] of [
      [1, false],
      [LIMIT, false],
      [LIMIT, true]
    ]) {
      const expected = { state: "dirty", count, truncated };
      expect(parseEngineStatus(payload(count, truncated), LIMIT)).toEqual(expected);
    }
    // With a limit of zero, a change is never counted.
    expect(parseEngineStatus(payload(0, true), 0)?.state).toBe("dirty");
  });

  it.each([
    ["no JSON", "{"],
    ["null", "null"],
    ["a number", "3"],
    ["a list", "[]"],
    ["no count", JSON.stringify({ truncated: false })],
    ["no flag", JSON.stringify({ count: 1 })],
    ["a count in a string", payload("1")],
    ["half a change", payload(1.5)],
    ["fewer than none", payload(-1)],
    ["more than the limit", payload(LIMIT + 1)],
    ["a flag that is a number", payload(1, 0)]
  ])("refuses %s", (_name, answer) => {
    expect(parseEngineStatus(answer, LIMIT)).toBeNull();
  });
});
