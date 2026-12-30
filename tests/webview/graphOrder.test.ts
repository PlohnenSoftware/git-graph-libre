// SPDX-License-Identifier: AGPL-3.0-or-later

import * as crypto from "node:crypto";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { GitCommitNode } from "@/backend/types";
import { DEFAULT_CONTEXT_MENU_ACTIONS_VISIBILITY } from "@/contextMenuVisibility";
import { Graph, type ParentsBeyondPage } from "@/webview/graph";

/**
 * Exact SHA-256 digest of `renderSnapshot` across the 14 curated merge/extra-row
 * fixtures and 2,000 seeded random rightly-ordered DAG histories, verified
 * character-for-character against `1269db3a:src/webview/graph.ts`.
 */
const ORDERED_SNAPSHOTS_SHA256 = "d48c85938083e7087d4690a233e76b248382b8b916c5aaf7cf88f50d4adfd7ac";

const DEFAULT_COLORS = [
  "oklch(65% 0.16 250)",
  "oklch(65% 0.16 350)",
  "oklch(65% 0.16 145)",
  "oklch(65% 0.16 70)",
  "oklch(65% 0.16 200)",
  "oklch(65% 0.16 30)"
];

function makeConfig(graphStyle: "rounded" | "angular" = "rounded"): Config {
  return {
    autoCenterCommitDetailsView: true,
    commitDetailsCompactFolders: false,
    commitDetailsFileViewMode: "tree",
    commitDetailsFormatMessage: false,
    uncommittedFileViewMode: "tree",
    contextMenuActionsVisibility: DEFAULT_CONTEXT_MENU_ACTIONS_VISIBILITY,
    fetchAvatars: false,
    showSignatureColumn: false,
    graphColors: DEFAULT_COLORS,
    customBranchGlobPatterns: [],
    graphFontSize: 13,
    graphRowHeight: 24,
    graphStyle,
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
}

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

function makeGraph(graphStyle: "rounded" | "angular" = "rounded") {
  document.body.innerHTML = '<div id="commitGraph"></div>';
  return new Graph("commitGraph", makeConfig(graphStyle));
}

function buildLookup(commits: readonly GitCommitNode[]): { [hash: string]: number } {
  return Object.fromEntries(commits.map((commit, index) => [commit.hash, index]));
}

/**
 * Counts layout passes (`determinePath`) and aborts immediately when the pass
 * count exceeds `maxSteps`, exposing an endless layout loop deterministically
 * without waiting on a test timeout.
 */
function loadCommitsWithStepLimit(
  graph: Graph,
  commits: GitCommitNode[],
  commitHead: string | null,
  commitLookup: { [hash: string]: number },
  maxSteps: number,
  beyondPage: ParentsBeyondPage = "all"
): number {
  let steps = 0;
  const internal = graph as unknown as { determinePath: (startAt: number) => void };
  const original = internal.determinePath.bind(graph);
  const spy = vi.spyOn(internal, "determinePath").mockImplementation((startAt: number) => {
    steps += 1;
    if (steps > maxSteps) {
      throw new Error(`Graph layout exceeded step limit (${maxSteps})`);
    }
    original(startAt);
  });
  try {
    graph.loadCommits(commits, commitHead, commitLookup, beyondPage);
    return steps;
  } finally {
    spy.mockRestore();
  }
}

function nonEmptyLinePaths(): string[] {
  return Array.from(document.querySelectorAll("#commitGraph path.line"))
    .map((path) => path.getAttribute("d") ?? "")
    .filter((d) => d !== "");
}

/** Asserts that every `L` or `C` segment in `d` moves downward or stays level (`y2 >= y1`). */
function assertNoUpwardSegments(d: string): void {
  const commands = d.match(/[MLC][^MLC]+/g) ?? [];
  let curY = 0;
  for (const command of commands) {
    const kind = command[0];
    const coords = (command.slice(1).match(/-?\d+(?:\.\d+)?/g) ?? []).map(Number);
    if (kind === "M") {
      curY = coords[1] ?? 0;
    } else {
      const nextY = (kind === "C" ? coords[5] : coords[1]) ?? 0;
      expect(nextY).toBeGreaterThanOrEqual(curY);
      curY = nextY;
    }
  }
}

/** Deterministic 32-bit PRNG (mulberry32) so generated histories are reproducible. */
function mulberry32(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4_294_967_296;
  };
}

function pickRandomUnorderedParents(rand: () => number, row: number, count: number): string[] {
  const roll = rand();
  let parentCount = 3;
  if (roll < 0.15) parentCount = 0;
  else if (roll < 0.7) parentCount = 1;
  else if (roll < 0.9) parentCount = 2;
  if (parentCount === 0) return [""];

  const parents: string[] = [];
  for (let p = 0; p < parentCount; p++) {
    if (rand() < 0.12) {
      parents.push(`offpage_${row}_${p}`);
    } else {
      // Pick any row (above, equal, or below) so backward edges and cycles occur often.
      parents.push(`c${Math.floor(rand() * count)}`);
    }
  }
  return parents;
}

interface OrderedFixture {
  name: string;
  commits: GitCommitNode[];
  head: string | null;
  beyondPage: ParentsBeyondPage;
  style: "rounded" | "angular";
  expandAt: number | null;
}

function curatedOrderedFixtures(): OrderedFixture[] {
  const diamond = [
    makeCommit("head", ["m1"]),
    makeCommit("m1", ["left", "right"]),
    makeCommit("left", ["base"]),
    makeCommit("right", ["base"]),
    makeCommit("base", [""])
  ];
  const crissCross = [
    makeCommit("top", ["mLeft", "mRight"]),
    makeCommit("mLeft", ["a1", "b1"]),
    makeCommit("mRight", ["b1", "a1"]),
    makeCommit("a1", ["root"]),
    makeCommit("b1", ["root"]),
    makeCommit("root", [""])
  ];
  const ladder = [
    makeCommit("m3", ["t3", "m2"]),
    makeCommit("m2", ["t2", "m1"]),
    makeCommit("m1", ["t1", "t0"]),
    makeCommit("t3", ["base"]),
    makeCommit("t2", ["base"]),
    makeCommit("t1", ["base"]),
    makeCommit("t0", ["base"]),
    makeCommit("base", [""])
  ];
  const octopusAndExtras: GitCommitNode[] = [
    makeCommit("*", ["oct"]),
    {
      ...makeCommit("worktree:/wt", ["oct"]),
      worktreeChanges: { path: "/wt", count: 1, truncated: false }
    },
    {
      ...makeCommit("stash0", ["p1"]),
      stash: { ref: "stash@{0}" }
    },
    makeCommit("oct", ["p1", "p2", "p3", "offpage"]),
    makeCommit("p1", ["base"]),
    makeCommit("p2", ["base"]),
    makeCommit("p3", ["offpage2"]),
    makeCommit("base", [""]),
    makeCommit("orphanRoot", [""])
  ];

  const cases: OrderedFixture[] = [];
  for (const style of ["rounded", "angular"] as const) {
    cases.push(
      {
        name: `diamond-${style}`,
        commits: diamond,
        head: "head",
        beyondPage: "all",
        style,
        expandAt: null
      },
      {
        name: `diamond-expanded-${style}`,
        commits: diamond,
        head: "head",
        beyondPage: "none",
        style,
        expandAt: 1
      },
      {
        name: `crisscross-${style}`,
        commits: crissCross,
        head: "top",
        beyondPage: "all",
        style,
        expandAt: null
      },
      {
        name: `ladder-${style}`,
        commits: ladder,
        head: "m3",
        beyondPage: "all",
        style,
        expandAt: 2
      },
      {
        name: `octopus-all-${style}`,
        commits: octopusAndExtras,
        head: "oct",
        beyondPage: "all",
        style,
        expandAt: null
      },
      {
        name: `octopus-first-${style}`,
        commits: octopusAndExtras,
        head: "oct",
        beyondPage: "first",
        style,
        expandAt: null
      },
      {
        name: `octopus-none-${style}`,
        commits: octopusAndExtras,
        head: "oct",
        beyondPage: "none",
        style,
        expandAt: 3
      }
    );
  }
  return cases;
}

function chooseOrderedParentCount(rand: () => number, remaining: number): number {
  const roll = rand();
  if (remaining === 0) {
    if (roll < 0.65) return 0;
    return roll < 0.9 ? 1 : 2;
  }
  if (roll < 0.06) return 0;
  if (roll < 0.72) return 1;
  return roll < 0.94 ? 2 : 3;
}

function chooseOrderedParents(rand: () => number, row: number, remaining: number): string[] {
  const parentCount = chooseOrderedParentCount(rand, remaining);
  if (parentCount === 0) return [""];

  const parents: string[] = [];
  const used = new Set<string>();
  for (let p = 0; p < parentCount; p++) {
    if (remaining === 0 || rand() < 0.1) {
      const off = `off_${row}_${p}`;
      used.add(off);
      parents.push(off);
    } else {
      const target = row + 1 + Math.floor(rand() * remaining);
      const hash = `c${target}`;
      if (!used.has(hash)) {
        used.add(hash);
        parents.push(hash);
      }
    }
  }
  return parents.length === 0 ? [""] : parents;
}

function generateOrderedDag(rand: () => number, index: number): OrderedFixture {
  const count = 1 + Math.floor(rand() * 32);
  const commits: GitCommitNode[] = [];
  for (let row = 0; row < count; row++) {
    if (row === 0 && rand() < 0.2) {
      commits.push(makeCommit("*", [count > 1 ? "c1" : "off_0"]));
      continue;
    }
    const parents = chooseOrderedParents(rand, row, count - 1 - row);
    const node = makeCommit(`c${row}`, parents);
    if (row > 0 && parents.length === 1 && parents[0] !== "") {
      const stashRoll = rand();
      if (stashRoll < 0.06) {
        node.stash = { ref: `stash@{${row}}` };
      } else {
        const worktreeRoll = rand();
        if (worktreeRoll < 0.06) {
          node.worktreeChanges = { path: `/wt/${row}`, count: 2, truncated: false };
        }
      }
    }
    commits.push(node);
  }

  const beyondModes: ParentsBeyondPage[] = ["all", "first", "none"];
  const style = index % 2 === 0 ? "rounded" : "angular";
  const beyondPage = beyondModes[index % 3];
  const expandAt = index % 5 === 0 ? Math.floor(rand() * count) : null;
  const headCommit = commits.find((c) => c.hash !== "*" && c.worktreeChanges === undefined);
  return {
    name: `rand-${index}`,
    commits,
    head: headCommit?.hash ?? null,
    beyondPage,
    style,
    expandAt
  };
}

function renderSnapshot(fixture: OrderedFixture): string {
  document.body.innerHTML = '<div id="commitGraph"></div>';
  const graph = new Graph("commitGraph", makeConfig(fixture.style));
  graph.loadCommits(
    fixture.commits,
    fixture.head,
    buildLookup(fixture.commits),
    fixture.beyondPage
  );
  graph.render(fixture.expandAt);
  const paths = Array.from(document.querySelectorAll("#commitGraph g path")).map(
    (p) => `${p.getAttribute("class")}:${p.getAttribute("stroke") ?? ""}:${p.getAttribute("d")}`
  );
  const groupHtml = document.querySelector("#commitGraph g")?.innerHTML ?? "";
  const colors = fixture.commits.map((_, i) => graph.getVertexColor(i)).join(",");
  return `${graph.getWidth()}|${graph.getHeight(fixture.expandAt)}|${colors}|${paths.join(";")}|${groupHtml}`;
}

function generate10kDag(count: number): {
  commits: GitCommitNode[];
  lookup: { [hash: string]: number };
} {
  const rand = mulberry32(0x10000da6);
  const commits: GitCommitNode[] = [];
  const lookup: { [hash: string]: number } = {};
  for (let i = 0; i < count; i++) {
    const hash = `c${i}`;
    lookup[hash] = i;
    if (i === count - 1) {
      commits.push(makeCommit(hash, [""]));
    } else if (i < count - 6 && i % 7 === 0) {
      const span = 2 + Math.floor(rand() * 5);
      commits.push(makeCommit(hash, [`c${i + 1}`, `c${i + span}`]));
    } else if (i < count - 4 && i % 5 === 2) {
      commits.push(makeCommit(hash, [`c${i + 2}`]));
    } else {
      commits.push(makeCommit(hash, [`c${i + 1}`]));
    }
  }
  return { commits, lookup };
}

describe("graph layout on unordered commits", () => {
  beforeEach(() => {
    document.body.innerHTML = "";
  });

  it("terminates within the step limit when a parent comes before its child and omits the upward line", () => {
    const graph = makeGraph();
    const commits = [makeCommit("parent", [""]), makeCommit("child", ["parent"])];

    const steps = loadCommitsWithStepLimit(graph, commits, "child", buildLookup(commits), 20);
    graph.render(null);

    expect(steps).toBeLessThanOrEqual(4);
    expect(nonEmptyLinePaths()).toEqual([]);
    const rects = document.querySelectorAll("#commitGraph g rect");
    const circles = document.querySelectorAll("#commitGraph g circle");
    // Row 0 (`parent`) stays a root square at y = 12; row 1 (`child`) stays a commit circle at y = 36.
    expect(rects).toHaveLength(1);
    expect(rects[0]?.getAttribute("y")).toBe("8");
    expect(circles).toHaveLength(1);
    expect(circles[0]?.getAttribute("cy")).toBe("36");
  });

  it("keeps downward lines and omits only upward lines when one commit in a chain is out of order", () => {
    const graph = makeGraph();
    // Chain A -> B -> C presented as [B, A, C]: B -> C goes down, A -> B would go up.
    const commits = [makeCommit("B", ["C"]), makeCommit("A", ["B"]), makeCommit("C", [""])];

    const steps = loadCommitsWithStepLimit(graph, commits, "A", buildLookup(commits), 20);
    graph.render(null);

    expect(steps).toBeLessThanOrEqual(6);
    expect(nonEmptyLinePaths()).toEqual(["M8,12.0L8,60.0"]);
    const circles = Array.from(document.querySelectorAll("#commitGraph g circle"));
    expect(circles).toHaveLength(2);
    // B sits on lane 0 at row 0; A steps onto lane 1 at row 1 so it does not overlap B -> C.
    expect(
      circles.map((c) => [Number(c.getAttribute("cx")), Number(c.getAttribute("cy"))])
    ).toEqual([
      [8, 12],
      [24, 36]
    ]);
  });

  it.each([
    ["first parent above, second below", ["p1", "p2"], ["p1", "merge", "p2"]],
    ["second parent above, first below", ["p1", "p2"], ["p2", "merge", "p1"]]
  ])("terminates on a merge commit with %s", (_label, mergeParents, order) => {
    const graph = makeGraph();
    const byHash: Record<string, GitCommitNode> = {
      merge: makeCommit("merge", mergeParents),
      p1: makeCommit("p1", ["base"]),
      p2: makeCommit("p2", ["base"]),
      base: makeCommit("base", [""])
    };
    const commits = [...order.map((hash) => byHash[hash]), byHash.base];

    const steps = loadCommitsWithStepLimit(graph, commits, "merge", buildLookup(commits), 30);
    graph.render(null);

    expect(steps).toBeLessThanOrEqual(10);
    const paths = nonEmptyLinePaths();
    // Only the two downward branch lines (`p_top -> base` and `merge -> p_bottom -> base`) are drawn;
    // the upward merge parent edge is omitted without phantom downward lines.
    expect(paths).toHaveLength(2);
    for (const d of paths) assertNoUpwardSegments(d);
    expect(paths.some((d) => d.includes(",36.0"))).toBe(true);
  });

  it("terminates when both parents of a merge commit appear above it", () => {
    const graph = makeGraph();
    const commits = [
      makeCommit("p1", [""]),
      makeCommit("p2", [""]),
      makeCommit("merge", ["p1", "p2"])
    ];

    const steps = loadCommitsWithStepLimit(graph, commits, "merge", buildLookup(commits), 20);
    graph.render(null);

    expect(steps).toBeLessThanOrEqual(6);
    expect(nonEmptyLinePaths()).toEqual([]);
    expect(document.querySelectorAll("#commitGraph g rect")).toHaveLength(2);
    expect(document.querySelectorAll("#commitGraph g circle")).toHaveLength(1);
  });

  it("terminates on mutual-parent cycles, self-parents, and out-of-range lookup entries", () => {
    const cycleGraph = makeGraph();
    const cycle = [makeCommit("a", ["b"]), makeCommit("b", ["a"])];
    loadCommitsWithStepLimit(cycleGraph, cycle, "a", buildLookup(cycle), 20);
    cycleGraph.render(null);
    // `a -> b` goes down and is drawn; `b -> a` would go up and is omitted.
    expect(nonEmptyLinePaths()).toEqual(["M8,12.0L8,36.0"]);
    expect(document.querySelectorAll("#commitGraph g circle")).toHaveLength(2);

    const selfGraph = makeGraph();
    const self = [makeCommit("self", ["self"])];
    loadCommitsWithStepLimit(selfGraph, self, "self", buildLookup(self), 20);
    selfGraph.render(null);
    expect(nonEmptyLinePaths()).toEqual([]);
    expect(document.querySelectorAll("#commitGraph g circle")).toHaveLength(1);

    const bogusLookupGraph = makeGraph();
    const single = [makeCommit("only", ["ghost"])];
    loadCommitsWithStepLimit(bogusLookupGraph, single, "only", { only: 0, ghost: 99 }, 20);
    bogusLookupGraph.render(null);
    expect(nonEmptyLinePaths()).toEqual([]);
    expect(document.querySelectorAll("#commitGraph g circle")).toHaveLength(1);
  });

  it("terminates without upward lines across 200 random unordered commit lists", () => {
    const rand = mulberry32(0x524d3501);
    const beyondModes: ParentsBeyondPage[] = ["all", "first", "none"];

    for (let trial = 0; trial < 200; trial++) {
      const count = 2 + Math.floor(rand() * 24);
      const commits: GitCommitNode[] = [];
      for (let row = 0; row < count; row++) {
        commits.push(makeCommit(`c${row}`, pickRandomUnorderedParents(rand, row, count)));
      }

      const style = trial % 2 === 0 ? "rounded" : "angular";
      const beyond = beyondModes[trial % beyondModes.length];
      const graph = makeGraph(style);
      const maxSteps = count * 5 + 10;
      const steps = loadCommitsWithStepLimit(
        graph,
        commits,
        "c0",
        buildLookup(commits),
        maxSteps,
        beyond
      );
      graph.render(null);

      expect(steps).toBeLessThanOrEqual(maxSteps);
      for (const d of nonEmptyLinePaths()) {
        assertNoUpwardSegments(d);
      }
      const drawnNodes = document.querySelectorAll("#commitGraph g circle, #commitGraph g rect");
      expect(drawnNodes).toHaveLength(count);
    }
  });
});

describe("graph layout parity on ordered commit lists", () => {
  beforeEach(() => {
    document.body.innerHTML = "";
  });

  it("preserves exact rendered SVG paths and geometry across curated merge histories and 2,000 random ordered DAGs", () => {
    const hash = crypto.createHash("sha256");

    for (const fixture of curatedOrderedFixtures()) {
      hash.update(`${fixture.name}\n${renderSnapshot(fixture)}\n`);
    }

    const rand = mulberry32(0x2000d465);
    for (let i = 0; i < 2000; i++) {
      const fixture = generateOrderedDag(rand, i);
      hash.update(`${fixture.name}\n${renderSnapshot(fixture)}\n`);
    }

    expect(hash.digest("hex")).toBe(ORDERED_SNAPSHOTS_SHA256);
  });

  it("lays out 10,000 ordered and partially inverted commits within a bounded pass count", () => {
    const dag10k = generate10kDag(10_000);
    const orderedGraph = makeGraph();
    const orderedSteps = loadCommitsWithStepLimit(
      orderedGraph,
      dag10k.commits,
      "c0",
      dag10k.lookup,
      30_000,
      "none"
    );
    expect(orderedSteps).toBeLessThan(20_000);
    expect(orderedGraph.getWidth()).toBeGreaterThan(0);

    // Flip every 50th commit's parent upward to ensure a 10,000-row list with
    // inversions also finishes promptly without looping.
    const invertedCommits = dag10k.commits.map((commit, index) =>
      index >= 50 && index % 50 === 0
        ? makeCommit(commit.hash, [`c${index - 25}`, ...commit.parentHashes.slice(1)])
        : commit
    );
    const unorderedGraph = makeGraph();
    const unorderedSteps = loadCommitsWithStepLimit(
      unorderedGraph,
      invertedCommits,
      "c0",
      dag10k.lookup,
      30_000,
      "none"
    );
    expect(unorderedSteps).toBeLessThan(20_000);
    expect(unorderedGraph.getWidth()).toBeGreaterThan(0);
  });
});
