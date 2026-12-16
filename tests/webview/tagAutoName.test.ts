// SPDX-License-Identifier: AGPL-3.0-or-later

import { describe, expect, it } from "vitest";

import { incrementTagName, MAX_TAG_INCREMENT_ATTEMPTS } from "@/webview/utils/tagAutoName";

describe("incrementTagName", () => {
  it.each([
    ["3.0.3", "3.0.4"],
    ["v1.12.2", "v1.12.3"],
    ["1.2.3.rc-1", "1.2.3.rc-2"],
    ["v1.12.0-pre.9", "v1.12.0-pre.10"],
    ["v1.12.99", "v1.12.100"],
    ["release/2026.12.0", "release/2026.12.1"],
    ["123", "124"],
    ["v0", "v1"]
  ])("increments trailing integer of %s to %s", (baseTag, expected) => {
    expect(incrementTagName(baseTag)).toBe(expected);
  });

  it.each([
    ["v01", "v02"],
    ["v009", "v010"],
    ["v09", "v10"],
    ["build-00", "build-01"],
    ["build-099", "build-100"]
  ])("preserves leading-zero padding and carries naturally for %s -> %s", (baseTag, expected) => {
    expect(incrementTagName(baseTag)).toBe(expected);
  });

  it("increments arbitrarily long numeric suffixes without float precision loss", () => {
    expect(incrementTagName("build-9007199254740993")).toBe("build-9007199254740994");
    expect(incrementTagName("build-99999999999999999999")).toBe("build-100000000000000000000");
  });

  it.each([
    ["empty string", ""],
    ["plain word", "latest"],
    ["non-numeric suffix", "release-alpha"],
    ["digits only in the middle", "v1.2-rc"],
    ["trailing space", "v1.2.3 "]
  ])("returns empty string for %s (%j)", (_label, baseTag) => {
    expect(incrementTagName(baseTag)).toBe("");
  });

  it("skips existing tag collisions until a free name is found", () => {
    const existing = new Set(["v1.12.2", "v1.12.3", "v1.12.4"]);
    expect(incrementTagName("v1.12.2", existing)).toBe("v1.12.5");
  });

  it("preserves zero-padding width while skipping collisions", () => {
    const existing = new Set(["v02", "v03"]);
    expect(incrementTagName("v01", existing)).toBe("v04");

    const carryExisting = new Set(["v09", "v10"]);
    expect(incrementTagName("v08", carryExisting)).toBe("v11");
  });

  it("returns empty string when collisions exhaust the attempt cap", () => {
    const existing = new Set<string>();
    for (let i = 1; i <= MAX_TAG_INCREMENT_ATTEMPTS; i += 1) {
      existing.add(`v1.0.${i}`);
    }
    expect(incrementTagName("v1.0.0", existing)).toBe("");
  });

  it("returns the last candidate within the cap when earlier ones collide", () => {
    const existing = new Set<string>();
    for (let i = 1; i < MAX_TAG_INCREMENT_ATTEMPTS; i += 1) {
      existing.add(`v1.0.${i}`);
    }
    expect(incrementTagName("v1.0.0", existing)).toBe(`v1.0.${MAX_TAG_INCREMENT_ATTEMPTS}`);
  });
});
