// SPDX-License-Identifier: AGPL-3.0-or-later

import { describe, expect, it } from "vitest";
import {
  fitRefBadges as fitWithCut,
  type RefBadgeKind,
  reservedMessageWidth
} from "@/webview/refBadgeFit";

const MARKER = 30;
const ELLIPSIS_WIDTH = 15;

/** The visible badges, where the cut isn't the point. */
const fitRefBadges = (...args: Parameters<typeof fitWithCut>) => fitWithCut(...args).visible;

function space(available: number, message = 400) {
  return { available, message, marker: MARKER, ellipsis: ELLIPSIS_WIDTH };
}

describe("room kept for the commit message", () => {
  it.each([
    [100, 72],
    [300, 90],
    [1000, 140]
  ])("of a %spx column is %spx", (available, reserved) => {
    expect(reservedMessageWidth(available)).toBe(reserved);
  });
});

describe("which ref badges fit", () => {
  const kinds: RefBadgeKind[] = ["tag", "worktreeHead", "remote", "local", "checkedOut"];
  const widths = [50, 50, 50, 50, 50];

  it("keeps every badge while the message has its room", () => {
    // 250 for the badges and 30% for the message.
    expect(fitRefBadges(kinds, widths, space(358), "prioritized")).toEqual(kinds.map(() => true));
    expect(fitRefBadges(kinds, widths, space(357), "prioritized")).toContain(false);
  });

  it("keeps every badge beside a message shorter than its room", () => {
    expect(fitRefBadges(kinds, widths, space(260, 10), "prioritized")).toEqual(
      kinds.map(() => true)
    );
  });

  // Each step makes room for one more badge, in the order the maintainer set in #120.
  it.each([
    [95, ["checkedOut"]],
    [202, ["checkedOut", "local"]],
    [258, ["checkedOut", "local", "remote"]],
    [329, ["checkedOut", "local", "remote", "worktreeHead"]]
  ])("in %spx keeps %j first when prioritized", (available, expected) => {
    const visible = fitRefBadges(kinds, widths, space(available), "prioritized");
    expect(kinds.filter((_, index) => visible[index]).sort()).toEqual([...expected].sort());
  });

  it("keeps the leading badges when in order", () => {
    expect(fitRefBadges(kinds, widths, space(202), "inOrder")).toEqual([
      true,
      true,
      false,
      false,
      false
    ]);
  });

  it("collapses an other ref before a tag when prioritized", () => {
    expect(fitRefBadges(["other", "tag"], [50, 50], space(160), "prioritized")).toEqual([
      false,
      true
    ]);
    expect(fitRefBadges(["other", "tag"], [50, 50], space(400), "prioritized")).toEqual([
      true,
      true
    ]);
  });

  it("keeps the order of badges of the same kind", () => {
    const tags: RefBadgeKind[] = ["tag", "tag", "tag"];
    expect(fitRefBadges(tags, [50, 50, 50], space(175), "prioritized")).toEqual([
      true,
      false,
      false
    ]);
  });

  it("never shows a less important badge beside a first one that is cut", () => {
    expect(fitWithCut(["tag", "local"], [20, 500], space(300), "prioritized")).toEqual({
      visible: [false, true],
      cut: { index: 1, width: 255 }
    });
  });

  it("gives the first badge the message's room before cutting it", () => {
    expect(fitWithCut(["checkedOut", "tag"], [255, 50], space(300), "prioritized")).toEqual({
      visible: [true, false],
      cut: null
    });
    expect(fitWithCut(["checkedOut", "tag"], [256, 50], space(300), "prioritized")).toEqual({
      visible: [true, false],
      cut: { index: 0, width: 255 }
    });
  });

  it("reserves no room for +N beside a single badge", () => {
    expect(fitWithCut(["local"], [285], space(300), "prioritized").cut).toBeNull();
    expect(fitWithCut(["local"], [286], space(300), "prioritized").cut).toEqual({
      index: 0,
      width: 285
    });
  });

  it.each(["inOrder", "off"] as const)("keeps the leading badge, cut, when %s", (mode) => {
    const { visible, cut } = fitWithCut(["tag", "local"], [500, 20], space(300), mode);
    expect(visible).toEqual([true, false]);
    expect(cut).toEqual({ index: 0, width: mode === "off" ? 270 : 255 });
  });

  it("leaves the icon in the narrowest column", () => {
    expect(fitWithCut(["local"], [200], space(20), "prioritized").cut?.width).toBe(25);
    expect(fitWithCut(["local"], [25], space(20), "prioritized").cut).toBeNull();
  });

  it("leaves out only the badges past the edge when off", () => {
    expect(fitRefBadges(["tag", "local", "tag"], [100, 100, 100], space(215), "off")).toEqual([
      true,
      true,
      false
    ]);
    expect(fitRefBadges(["tag", "local"], [100, 100], space(214), "off")).toEqual([true, false]);
  });

  it("isn't thrown off by the rounding of fractional widths", () => {
    expect(fitRefBadges(["tag", "tag"], [0.1, 0.2], space(0.3, 0), "inOrder")).toEqual([
      true,
      true
    ]);
  });
});
