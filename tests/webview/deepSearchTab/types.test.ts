// SPDX-License-Identifier: AGPL-3.0-or-later

import { describe, expect, it } from "vitest";

import {
  isDeepSearchable,
  normalizeDeepSearchFilters,
  normalizeDeepSearchQuery
} from "@/deepSearchTabTypes";

describe("normalizeDeepSearchQuery", () => {
  it("keeps a query as asked, its text trimmed", () => {
    expect(
      normalizeDeepSearchQuery({ text: "  fix ", includeUnreachable: true, onlyUnreachable: false })
    ).toEqual({ text: "fix", includeUnreachable: true, onlyUnreachable: false });
  });

  it("includes unreachable commits when nothing else is asked for", () => {
    expect(normalizeDeepSearchQuery({ text: "", onlyUnreachable: true })).toEqual({
      text: "",
      includeUnreachable: true,
      onlyUnreachable: true
    });
  });

  it("falls back field by field on anything malformed", () => {
    const nothing = { text: "", includeUnreachable: false, onlyUnreachable: false };
    for (const value of [
      null,
      "text",
      { text: 5, includeUnreachable: "yes", onlyUnreachable: 1 },
      { text: "a\0b" }
    ]) {
      expect(normalizeDeepSearchQuery(value)).toEqual(nothing);
    }
  });
});

describe("normalizeDeepSearchFilters", () => {
  it("keeps the graph's filters, its custom branch patterns included", () => {
    const filters = {
      showRemoteBranches: false,
      hiddenRemotes: ["backup"],
      showTags: false,
      branches: ["main", "--glob=heads/feature/*"],
      authors: ["-dash", "Alice"],
      tags: ["v1.0.0"]
    };
    expect(normalizeDeepSearchFilters(filters)).toEqual(filters);
  });

  it("drops what Git would read as an option, and what is no name", () => {
    expect(
      normalizeDeepSearchFilters({
        branches: ["--output=/tmp/x", "-n1", ""],
        authors: [7, "a\nb"],
        tags: "v1",
        hiddenRemotes: null
      })
    ).toEqual({
      showRemoteBranches: true,
      hiddenRemotes: [],
      showTags: true,
      branches: null,
      authors: null,
      tags: null
    });
  });
});

describe("isDeepSearchable", () => {
  it("needs a text, or the unreachable filter", () => {
    const query = { text: "", includeUnreachable: true, onlyUnreachable: false };
    expect(isDeepSearchable(query)).toBe(false);
    expect(isDeepSearchable({ ...query, text: "x" })).toBe(true);
    expect(isDeepSearchable({ ...query, onlyUnreachable: true })).toBe(true);
  });
});
