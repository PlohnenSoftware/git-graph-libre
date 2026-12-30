// SPDX-License-Identifier: AGPL-3.0-or-later

import { beforeEach, describe, expect, it } from "vitest";
import type { GitCommitNode } from "@/backend/types";
import { DEFAULT_CONTEXT_MENU_ACTIONS_VISIBILITY } from "@/contextMenuVisibility";
import { COMMIT_DETAILS_DEFAULT_HEIGHT } from "@/webview/commitDetailsView";
import { Graph, parentsBeyondPage } from "@/webview/graph";

const config: Config = {
  autoCenterCommitDetailsView: true,
  commitDetailsCompactFolders: false,
  commitDetailsFormatMessage: false,
  commitDetailsFileViewMode: "tree",
  uncommittedFileViewMode: "tree",
  contextMenuActionsVisibility: DEFAULT_CONTEXT_MENU_ACTIONS_VISIBILITY,
  fetchAvatars: false,
  showSignatureColumn: false,
  graphColors: ["oklch(65% 0.16 250)"],
  customBranchGlobPatterns: [],
  graphFontSize: 13,
  graphRowHeight: 24,
  graphStyle: "rounded",
  revealHighlightColor: "oklch(90% 0.25 150 / 0.42)",
  grid: { x: 16, y: 24, offsetX: 8, offsetY: 12, expandY: 250 },
  includeReflog: false,
  includeOtherRefs: false,
  includeUnreachableCommits: false,
  initialLoadCommits: 300,
  loadMoreCommits: 100,
  muteCommitsNotAncestorsOfHead: false,
  muteMergeCommits: false,
  boldCheckedOutCommit: false,
  showWorktreeChanges: false,
  colorCommitTypes: false,
  fetchTagsByDefault: true,
  showTagRemotes: "all",
  refBadgeOverflow: "prioritized",
  worktreePathTemplate: "",
  addTagAutoIncrementName: false,
  addTagShowPushTargets: false,
  mergeNoFastForward: true,
  pullBranchNoFastForward: false,
  createBranchCheckout: true,
  createBranchShowPushTargets: false,
  multiMergeShowLaneMode: false,
  onlyFollowFirstParent: false,
  showCurrentBranchByDefault: false,
  showRemoteBranches: true,
  remotesControl: "checkbox",
  showStashes: true,
  stashDisplay: "both",
  showTags: true,
  showPushAllTagsButton: false,
  showPullButton: false,
  showSyncBranch: false,
  showStatusStrip: true,
  shortHashLength: 8
};

function makeCommit(hash: string, parentHashes: string[] = []): GitCommitNode {
  return {
    hash,
    parentHashes,
    author: "Dev",
    email: "dev@example.com",
    date: 1_700_000_000,
    message: hash === "*" ? "Uncommitted changes" : `Commit ${hash}`,
    refs: []
  };
}

function makeGraph() {
  document.body.innerHTML = '<div id="commitGraph"></div>';
  return new Graph("commitGraph", config);
}

describe("graph rendering", () => {
  beforeEach(() => {
    document.body.innerHTML = "";
  });

  it("initializes SVG mask colors with OKLCH values", () => {
    makeGraph();

    const stops = document.querySelectorAll("#commitGraph stop");

    expect(stops[0]?.getAttribute("stop-color")).toBe("oklch(100% 0 0)");
    expect(stops[1]?.getAttribute("stop-color")).toBe("oklch(0% 0 0)");
  });

  it("renders committed and uncommitted graph strokes with OKLCH colors", () => {
    const graph = makeGraph();
    const commits = [makeCommit("*", ["abc123"]), makeCommit("abc123")];

    graph.loadCommits(commits, "abc123", { "*": 0, abc123: 1 });
    graph.render(null);

    const strokes = Array.from(document.querySelectorAll("#commitGraph path.line")).map((path) =>
      path.getAttribute("stroke")
    );
    const currentCircle = document.querySelector("#commitGraph circle.current");

    expect(strokes).toContain("oklch(60% 0 0)");
    expect(currentCircle?.getAttribute("stroke")).toBe("oklch(60% 0 0)");
  });

  it("renders root commits (no parents) as squares and other commits as circles", () => {
    const graph = makeGraph();
    const commits = [makeCommit("abc123", ["def456"]), makeCommit("def456")];

    graph.loadCommits(commits, "abc123", { abc123: 0, def456: 1 });
    graph.render(null);

    const rects = document.querySelectorAll("#commitGraph g rect");
    const circles = document.querySelectorAll("#commitGraph g circle");

    expect(rects).toHaveLength(1);
    expect(circles).toHaveLength(1);
    expect(rects[0]?.getAttribute("width")).toBe("8");
    expect(rects[0]?.getAttribute("height")).toBe("8");
  });

  it("keeps a commit whose parent is not loaded a circle, not a root square", () => {
    const graph = makeGraph();
    // A page boundary: def456's parent exists in the repository but is below
    // the loaded window, so no vertex is drawn for it. Only a commit git
    // itself reports parentless may take the square.
    const commits = [makeCommit("abc123", ["def456"]), makeCommit("def456", ["unloaded1"])];

    graph.loadCommits(commits, "abc123", { abc123: 0, def456: 1 });
    graph.render(null);

    expect(document.querySelectorAll("#commitGraph g rect")).toHaveLength(0);
    expect(document.querySelectorAll("#commitGraph g circle")).toHaveLength(2);
  });

  it("renders a true root in the backends' shape (one empty parent) as a square", () => {
    const graph = makeGraph();
    // Both backends normalize a parentless commit to [""]: the CLI's
    // "".split(" ") and the engine mapper do the same.
    const commits = [makeCommit("abc123", ["def456"]), makeCommit("def456", [""])];

    graph.loadCommits(commits, "abc123", { abc123: 0, def456: 1 });
    graph.render(null);

    expect(document.querySelectorAll("#commitGraph g rect")).toHaveLength(1);
    expect(document.querySelectorAll("#commitGraph g circle")).toHaveLength(1);
  });

  it.each([
    ["outside", "loaded"],
    ["loaded", "outside"]
  ])("draws both merge edges when parents are %s and %s", (first, second) => {
    const graph = makeGraph();
    const commits = [makeCommit("merge", [first, second]), makeCommit("loaded")];
    graph.loadCommits(commits, "merge", { merge: 0, loaded: 1 });
    graph.render(null);

    const paths = Array.from(document.querySelectorAll("#commitGraph path.line"));
    const mergeEdges = paths.filter((path) => path.getAttribute("d")?.startsWith("M8,12.0"));
    expect(mergeEdges).toHaveLength(2);
    expect(paths.some((path) => path.getAttribute("d")?.endsWith(",60.0"))).toBe(true);
    expect(document.querySelectorAll("#commitGraph g circle")).toHaveLength(1);
    expect(document.querySelectorAll("#commitGraph g rect")).toHaveLength(1);
  });

  it("draws separate continuations when neither merge parent is loaded", () => {
    const graph = makeGraph();
    graph.loadCommits([makeCommit("merge", ["outside1", "outside2"])], "merge", { merge: 0 });
    graph.render(null);

    const paths = Array.from(document.querySelectorAll("#commitGraph path.line"));
    expect(paths).toHaveLength(2);
    expect(paths.every((path) => path.getAttribute("d")?.startsWith("M8,12.0"))).toBe(true);
    expect(new Set(paths.map((path) => path.getAttribute("d"))).size).toBe(2);
    expect(document.querySelectorAll("#commitGraph g circle")).toHaveLength(1);
    expect(document.querySelectorAll("#commitGraph g rect")).toHaveLength(0);
  });

  it("continues a last-row parent beyond the page and reconnects it on load more", () => {
    const graph = makeGraph();
    graph.loadCommits([makeCommit("child", ["parent"])], "child", { child: 0 });
    graph.render(null);
    expect(document.querySelector("#commitGraph path.line")?.getAttribute("d")).toBe(
      "M8,12.0L8,36.0"
    );

    graph.loadCommits([makeCommit("child", ["parent"]), makeCommit("parent")], "child", {
      child: 0,
      parent: 1
    });
    graph.render(null);
    expect(document.querySelector("#commitGraph path.line")?.getAttribute("d")).toBe(
      "M8,12.0L8,36.0"
    );
    expect(document.querySelectorAll("#commitGraph path.line")).toHaveLength(1);
    expect(document.querySelectorAll("#commitGraph g rect")).toHaveLength(1);
  });

  it("replaces a merge continuation with a connection when its parent loads", () => {
    const graph = makeGraph();
    const commits = [makeCommit("merge", ["outside", "loaded"]), makeCommit("loaded")];
    graph.loadCommits(commits, "merge", { merge: 0, loaded: 1 });
    graph.render(null);

    graph.loadCommits([...commits, makeCommit("outside")], "merge", {
      merge: 0,
      loaded: 1,
      outside: 2
    });
    graph.render(null);
    const paths = Array.from(document.querySelectorAll("#commitGraph path.line"));
    expect(paths.filter((path) => path.getAttribute("d")?.startsWith("M8,12.0"))).toHaveLength(2);
    expect(paths.some((path) => path.getAttribute("d")?.endsWith(",84.0"))).toBe(false);
    expect(document.querySelectorAll("#commitGraph g rect")).toHaveLength(2);
  });

  it("does not draw a continuation from a standalone root above other history", () => {
    const graph = makeGraph();
    graph.loadCommits([makeCommit("root", [""]), makeCommit("otherRoot")], "root", {
      root: 0,
      otherRoot: 1
    });
    graph.render(null);
    const paths = Array.from(document.querySelectorAll("#commitGraph path.line"));
    expect(paths.every((path) => path.getAttribute("d") === "")).toBe(true);
  });

  it("continues only a merge's first parent when the walk follows first parents", () => {
    const graph = makeGraph();
    const commits = [makeCommit("merge", ["outside", "side"]), makeCommit("loaded")];
    graph.loadCommits(commits, "merge", { merge: 0, loaded: 1 }, "first");
    graph.render(null);

    // `git log --first-parent` still prints `side`, but never walks it.
    const paths = Array.from(document.querySelectorAll("#commitGraph path.line"))
      .map((path) => path.getAttribute("d"))
      .filter((d) => d !== "");
    expect(paths).toHaveLength(1);
    expect(paths[0]?.startsWith("M8,12.0")).toBe(true);
    expect(paths[0]?.endsWith(",60.0")).toBe(true);
    expect(document.querySelectorAll("#commitGraph g circle")).toHaveLength(1);
  });

  it("draws a parent the walk filtered out as neither a line nor a root", () => {
    const graph = makeGraph();
    const commits = [makeCommit("child", ["filtered"]), makeCommit("merge", ["kept", "filtered"])];
    graph.loadCommits(commits, "child", { child: 0, merge: 1 }, "none");
    graph.render(null);

    const paths = Array.from(document.querySelectorAll("#commitGraph path.line"));
    expect(paths.every((path) => path.getAttribute("d") === "")).toBe(true);
    expect(document.querySelectorAll("#commitGraph g circle")).toHaveLength(2);
    expect(document.querySelectorAll("#commitGraph g rect")).toHaveLength(0);
  });

  it.each([
    [{ moreAvailable: true, onlyFollowFirstParent: false, authorFiltered: false }, "all"],
    [{ moreAvailable: true, onlyFollowFirstParent: true, authorFiltered: false }, "first"],
    [{ moreAvailable: true, onlyFollowFirstParent: false, authorFiltered: true }, "none"],
    [{ moreAvailable: true, onlyFollowFirstParent: true, authorFiltered: true }, "none"],
    [{ moreAvailable: false, onlyFollowFirstParent: false, authorFiltered: false }, "none"]
  ] as const)("continues %o parents as %s", (walk, expected) => {
    expect(parentsBeyondPage(walk)).toBe(expected);
  });

  it("draws stash nodes as a ringed pendant of their base", () => {
    const graph = makeGraph();
    const stash = {
      ...makeCommit("feed1234", ["abc123"]),
      message: "WIP on main: stash polish",
      refs: [],
      stash: { ref: "stash@{0}" }
    };
    // Backend order: the stash row precedes its base, like any child.
    const commits = [stash, makeCommit("abc123", ["def456"]), makeCommit("def456")];

    graph.loadCommits(commits, "abc123", { feed1234: 0, abc123: 1, def456: 2 });
    graph.render(null);

    // The base and root keep their plain dot and square; the stash draws an
    // unfilled ring in the lane color plus a smaller filled dot inside it.
    // Both radii come from NODE_RADIUS (4): ring 4, dot -2 = 2. With the 2px
    // band the ring's outer edge lands at 5, so the marker is only slightly
    // wider than a commit dot and the dot fills the hole rather than
    // floating in it.
    const ring = document.querySelector("#commitGraph g circle.stashRing");
    const dot = document.querySelector("#commitGraph g circle.stashDot");
    expect(ring?.getAttribute("r")).toBe("4");
    expect(ring?.getAttribute("fill")).toBe("none");
    expect(dot?.getAttribute("r")).toBe("2");
    expect(dot?.getAttribute("fill")).toBe("oklch(65% 0.16 250)");
    expect(dot?.getAttribute("cx")).toBe(ring?.getAttribute("cx"));
    expect(dot?.getAttribute("cy")).toBe(ring?.getAttribute("cy"));
    const circles = document.querySelectorAll("#commitGraph g circle");
    expect(circles).toHaveLength(3);
    // The ring's lane color is a presentation attribute, which any CSS rule
    // outranks. It must carry the class that exempts it from the global
    // background-stroke rule, or it is repainted invisible (regression).
    expect(ring?.getAttribute("stroke")).toBe("oklch(65% 0.16 250)");
    expect(ring?.classList.contains("stashRing")).toBe(true);
  });

  function makeWorktreeRow(path: string, parentHash: string): GitCommitNode {
    return {
      ...makeCommit(`worktree:${path}`, [parentHash]),
      author: "",
      email: "",
      date: 0,
      message: "Uncommitted Changes (2)",
      signature: null,
      worktreeChanges: { path, count: 2, truncated: false }
    };
  }

  function grayStrokes() {
    return Array.from(document.querySelectorAll("#commitGraph path.line"))
      .map((path) => path.getAttribute("stroke"))
      .filter((stroke) => stroke === "oklch(60% 0 0)");
  }

  it("draws a worktree row above a branch's newest commit with a gray dot and line (WT2)", () => {
    const graph = makeGraph();
    const commits = [
      makeWorktreeRow("/repos/other", "abc123"),
      makeCommit("abc123", ["def456"]),
      makeCommit("def456")
    ];

    graph.loadCommits(commits, "abc123", { "worktree:/repos/other": 0, abc123: 1, def456: 2 });
    graph.render(null);

    const circles = document.querySelectorAll("#commitGraph g circle");
    expect(circles[0]?.getAttribute("fill")).toBe("oklch(60% 0 0)");
    expect(circles[0]?.classList.contains("current")).toBe(false);
    expect(grayStrokes().length).toBeGreaterThan(0);
  });

  it("draws a worktree row above an older commit with a gray dot and line (WT2)", () => {
    const graph = makeGraph();
    const commits = [
      makeCommit("abc123", ["def456"]),
      makeWorktreeRow("/repos/other", "def456"),
      makeCommit("def456")
    ];

    graph.loadCommits(commits, "abc123", { abc123: 0, "worktree:/repos/other": 1, def456: 2 });
    graph.render(null);

    const circles = document.querySelectorAll("#commitGraph g circle");
    expect(circles[1]?.getAttribute("fill")).toBe("oklch(60% 0 0)");
    expect(grayStrokes().length).toBeGreaterThan(0);
  });

  it("draws two worktree rows on one commit (WT2)", () => {
    const graph = makeGraph();
    const commits = [
      makeWorktreeRow("/repos/first", "abc123"),
      makeWorktreeRow("/repos/second", "abc123"),
      makeCommit("abc123")
    ];

    graph.loadCommits(commits, "abc123", {
      "worktree:/repos/first": 0,
      "worktree:/repos/second": 1,
      abc123: 2
    });
    graph.render(null);

    const circles = document.querySelectorAll("#commitGraph g circle");
    expect(circles[0]?.getAttribute("fill")).toBe("oklch(60% 0 0)");
    expect(circles[1]?.getAttribute("fill")).toBe("oklch(60% 0 0)");
    expect(grayStrokes().length).toBeGreaterThan(0);
  });

  it("draws a detached worktree row on the open worktree's commit (WT2)", () => {
    const graph = makeGraph();
    const commits = [
      makeCommit("*", ["abc123"]),
      makeWorktreeRow("/repos/other", "abc123"),
      makeCommit("abc123")
    ];

    graph.loadCommits(commits, "abc123", { "*": 0, "worktree:/repos/other": 1, abc123: 2 });
    graph.render(null);

    const circles = document.querySelectorAll("#commitGraph g circle");
    // The hollow current dot stays the open worktree's; the worktree row is filled gray.
    expect(circles[0]?.classList.contains("current")).toBe(true);
    expect(circles[1]?.getAttribute("fill")).toBe("oklch(60% 0 0)");
    expect(circles[1]?.classList.contains("current")).toBe(false);
    expect(grayStrokes().length).toBeGreaterThan(0);
  });

  it("does not trail a line below a root commit that has no parent", () => {
    const graph = makeGraph();
    // "Ra" is a root (no parents) that is NOT at the bottom of the graph; "B" is
    // an older orphan root beneath it. A root has no parent, so no line should
    // extend downward from "Ra" toward "B".
    const commits = [makeCommit("A", ["Ra"]), makeCommit("Ra"), makeCommit("B")];

    graph.loadCommits(commits, "A", { A: 0, Ra: 1, B: 2 });
    graph.render(null);

    const ys = Array.from(document.querySelectorAll("#commitGraph g path.line"))
      .flatMap((path) => {
        const d = path.getAttribute("d") ?? "";
        return (d.match(/-?\d+(?:\.\d+)?/g) ?? []).map(Number);
      })
      .filter((_, index) => index % 2 === 1);

    // The line must reach the root "Ra" (row 1 -> y = 36) but never the orphan
    // root "B" beneath it (row 2 -> y = 60).
    expect(ys).toContain(36);
    expect(ys).not.toContain(60);
  });

  it("lays out a multi-merge chain with tip-first parents as a diagonal ladder", () => {
    document.body.innerHTML = '<div id="commitGraph"></div>';
    const graph = new Graph("commitGraph", {
      ...config,
      graphColors: [
        "oklch(59% 0.21 245)",
        "oklch(59% 0.21 350)",
        "oklch(59% 0.21 145)",
        "oklch(59% 0.21 70)"
      ]
    });
    const commits = [
      makeCommit("m3", ["t3", "m2"]),
      makeCommit("m2", ["t2", "m1"]),
      makeCommit("m1", ["t1", "t0"]),
      makeCommit("t3", ["base"]),
      makeCommit("t2", ["base"]),
      makeCommit("t1", ["base"]),
      makeCommit("t0", ["base"]),
      makeCommit("base")
    ];
    const lookup = Object.fromEntries(commits.map((commit, index) => [commit.hash, index]));

    graph.loadCommits(commits, "m3", lookup);
    graph.render(null);

    const circleXs = Array.from(document.querySelectorAll("#commitGraph g circle")).map((circle) =>
      Number(circle.getAttribute("cx"))
    );
    // grid.x = 16, offsetX = 8 -> lanes 0, 1, 2, 3 sit at x = 8, 24, 40, 56.
    // Merges m3..m1 step across lanes 0..2, and tips t3..t0 match lanes 0..3.
    expect(circleXs).toEqual([8, 24, 40, 8, 24, 40, 56]);
    expect(graph.getVertexColor(0)).toBe(graph.getVertexColor(3));
    expect(graph.getVertexColor(1)).toBe(graph.getVertexColor(4));
    expect(graph.getVertexColor(2)).toBe(graph.getVertexColor(5));
    expect(new Set([0, 1, 2].map((row) => graph.getVertexColor(row))).size).toBe(3);
  });

  it("stacks single-lane multi-merge commits on lane 0", () => {
    document.body.innerHTML = '<div id="commitGraph"></div>';
    const graph = new Graph("commitGraph", {
      ...config,
      graphColors: [
        "oklch(59% 0.21 245)",
        "oklch(59% 0.21 350)",
        "oklch(59% 0.21 145)",
        "oklch(59% 0.21 70)"
      ]
    });
    const commits = [
      makeCommit("m3", ["m2", "t3"]),
      makeCommit("m2", ["m1", "t2"]),
      makeCommit("m1", ["t0", "t1"]),
      makeCommit("t3", ["base"]),
      makeCommit("t2", ["base"]),
      makeCommit("t1", ["base"]),
      makeCommit("t0", ["base"]),
      makeCommit("base")
    ];
    const lookup = Object.fromEntries(commits.map((commit, index) => [commit.hash, index]));

    graph.loadCommits(commits, "m3", lookup);
    graph.render(null);

    const mergeXs = Array.from(document.querySelectorAll("#commitGraph g circle"))
      .slice(0, 3)
      .map((circle) => Number(circle.getAttribute("cx")));
    expect(mergeXs).toEqual([8, 8, 8]);
  });

  it("replaces rendered groups, applies width limits, and clears the graph", () => {
    const graph = makeGraph();
    const commits = [makeCommit("abc123", ["def456"]), makeCommit("def456")];
    const expandedCommit: ExpandedCommit = {
      id: 0,
      hash: "abc123",
      srcElem: null,
      commitDetails: null,
      fileTree: null,
      comparison: null,
      detailsHeight: COMMIT_DETAILS_DEFAULT_HEIGHT,
      summaryOpen: true,
      filesOpen: true
    };

    graph.loadCommits(commits, "abc123", { abc123: 0, def456: 1 });
    graph.render(null);
    const firstGroup = document.querySelector("#commitGraph g");

    graph.limitMaxWidth(20);
    graph.render(expandedCommit.id);

    const svg = document.querySelector("#commitGraph svg");
    const groups = document.querySelectorAll("#commitGraph g");
    const stops = document.querySelectorAll("#commitGraph stop");

    expect(groups).toHaveLength(1);
    expect(groups[0]).not.toBe(firstGroup);
    expect(svg?.getAttribute("height")).toBe("298");
    expect(stops[0]?.getAttribute("offset")).toBe("0.5");
    expect(stops[1]?.getAttribute("offset")).toBe("1.25");

    graph.clear();

    expect(document.querySelector("#commitGraph g")).toBeNull();
    expect(svg?.getAttribute("width")).toBe("0");
    expect(svg?.getAttribute("height")).toBe("0");
  });
});
