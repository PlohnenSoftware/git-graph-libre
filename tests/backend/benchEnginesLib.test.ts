// SPDX-License-Identifier: AGPL-3.0-or-later

import * as path from "node:path";
import { describe, expect, it } from "vitest";
import {
  blameCommitsFromEngine,
  blameCommitsFromPorcelain,
  canonicalize,
  compareOutputs,
  countBlameMismatches,
  DEFAULT_REPS,
  DEFAULT_ROUNDS,
  DEFAULT_WARMUP,
  defaultCandidateAddon,
  diffPaths,
  diffSnapshots,
  formatKb,
  formatMs,
  formatRatio,
  geometricMean,
  identicalCell,
  markdownTable,
  median,
  parseBenchArgs,
  percentile,
  ratio,
  renderDatasetTable,
  snapshotsEqual,
  summarizeSamples,
  verdict
} from "../../scripts/bench-engines-lib.mjs";

/**
 * The pure helpers of `scripts/bench-engines.mjs`: statistics, ratio and table
 * formatting, argument parsing and output comparison. The benchmark itself
 * (child processes, git, two addons) is not part of the suite.
 */

describe("median and percentile", () => {
  it("takes the middle sample of an odd count and averages the middle two of an even one", () => {
    expect(median([5, 1, 3])).toBe(3);
    expect(median([4, 1, 3, 2])).toBe(2.5);
  });

  it("interpolates between closest ranks, like NumPy's default", () => {
    const ten = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10];
    expect(percentile(ten, 90)).toBeCloseTo(9.1, 10);
    expect(percentile(ten, 0)).toBe(1);
    expect(percentile(ten, 100)).toBe(10);
  });

  it("does not reorder its input and clamps out-of-range percentiles", () => {
    const samples = [3, 1, 2];
    expect(percentile(samples, 250)).toBe(3);
    expect(percentile(samples, -5)).toBe(1);
    expect(samples).toEqual([3, 1, 2]);
  });

  it("answers NaN for no samples and the sample itself for one", () => {
    expect(median([])).toBeNaN();
    expect(percentile([7], 90)).toBe(7);
  });

  it("summarizes a sample list", () => {
    const summary = summarizeSamples([1, 2, 3, 4, 100]);
    expect(summary).toMatchObject({ n: 5, min: 1, median: 3, max: 100, mean: 22 });
    expect(summary.p90).toBeCloseTo(61.6, 10);
    expect(summarizeSamples([])).toEqual({
      n: 0,
      min: null,
      median: null,
      p90: null,
      max: null,
      mean: null
    });
  });

  it("averages ratios geometrically and refuses non-positive ones", () => {
    expect(geometricMean([0.5, 2])).toBeCloseTo(1, 10);
    expect(geometricMean([4, 9])).toBeCloseTo(6, 10);
    expect(geometricMean([])).toBeNull();
    expect(geometricMean([1, 0])).toBeNull();
  });
});

describe("ratio and formatting", () => {
  it("divides B by A and declines without two usable numbers", () => {
    expect(ratio(2, 4)).toBe(0.5);
    expect(ratio(2, 0)).toBeNull();
    expect(ratio(null, 4)).toBeNull();
    expect(ratio(2, undefined)).toBeNull();
    expect(ratio(Number.NaN, 4)).toBeNull();
  });

  it("formats milliseconds with precision that follows magnitude", () => {
    expect(formatMs(0.034)).toBe("0.03 ms");
    expect(formatMs(12.345)).toBe("12.3 ms");
    expect(formatMs(1234.5)).toBe("1235 ms");
    expect(formatMs(null)).toBe("n/a");
    expect(formatMs(Number.NaN)).toBe("n/a");
  });

  it("formats ratios and memory", () => {
    expect(formatRatio(0.834)).toBe("0.83x");
    expect(formatRatio(null)).toBe("n/a");
    expect(formatKb(2048)).toBe("2.0 MiB");
    expect(formatKb(undefined)).toBe("n/a");
  });

  it("calls a change real only past both the ratio threshold and the absolute floor", () => {
    expect(verdict(100, 125)).toBe("slower");
    expect(verdict(100, 70)).toBe("faster");
    expect(verdict(100, 105)).toBe("same");
    // 0.03 ms to 0.06 ms is a doubling, and noise.
    expect(verdict(0.03, 0.06)).toBe("same");
    expect(verdict(0, 5)).toBe("n/a");
  });

  it("renders a padded markdown table with right-aligned numbers", () => {
    const table = markdownTable(
      ["name", "ms"],
      [
        ["a", "1.0"],
        ["longer", "22.0"]
      ],
      ["left", "right"]
    );
    expect(table.split("\n")).toEqual([
      "| name   |   ms |",
      "| ------ | ---: |",
      "| a      |  1.0 |",
      "| longer | 22.0 |"
    ]);
  });

  it("renders a dataset table with n/a for a build that lacks the export", () => {
    const table = renderDatasetTable([
      {
        label: "load_blame",
        a: null,
        b: summarizeSamples([16, 17, 18]),
        ratio: null,
        verdict: "n/a",
        identical: "n/a"
      },
      {
        label: "load_commits (250)",
        a: summarizeSamples([10, 10, 10]),
        b: summarizeSamples([8, 8, 8]),
        ratio: 0.8,
        verdict: "faster",
        identical: "yes"
      }
    ]);
    const lines = table.split("\n");
    expect(lines[0]).toContain("B/A");
    expect(lines[2]).toMatch(/load_blame\s+\|\s+n\/a \|\s+n\/a \|\s+17\.0 ms \|/);
    expect(lines[3]).toContain("0.80x");
    expect(lines[3]).toContain("faster");
  });
});

describe("parseBenchArgs", () => {
  const env = {};

  it("requires the baseline addon", () => {
    expect(() => parseBenchArgs([], env, { defaultB: "/x/b.node" })).toThrow(/baseline addon/);
  });

  it("defaults B to the local build, and to the fixture when no repository is named", () => {
    const config = parseBenchArgs(["--a", "/base.node"], env, { defaultB: "/x/b.node" });
    expect(config).toMatchObject({
      a: "/base.node",
      b: "/x/b.node",
      fixture: true,
      repos: [],
      rounds: DEFAULT_ROUNDS,
      reps: DEFAULT_REPS,
      warmup: DEFAULT_WARMUP,
      timeoutMs: 600_000
    });
  });

  it("refuses to run without a candidate", () => {
    expect(() => parseBenchArgs(["--a", "/base.node"], env, { defaultB: null })).toThrow(
      /candidate/
    );
  });

  it("runs only the named repositories unless the fixture is asked for too", () => {
    const only = parseBenchArgs(["--a", "a", "--repo", "/r1", "--repo", "/r2"], env, {
      defaultB: "b"
    });
    expect(only.repos).toEqual(["/r1", "/r2"]);
    expect(only.fixture).toBe(false);
    const both = parseBenchArgs(["--a", "a", "--repo", "/r1", "--fixture"], env, { defaultB: "b" });
    expect(both.fixture).toBe(true);
  });

  it("lets --no-fixture drop the default dataset but not leave none", () => {
    expect(() => parseBenchArgs(["--a", "a", "--no-fixture"], env, { defaultB: "b" })).toThrow(
      /--no-fixture needs/
    );
    const config = parseBenchArgs(["--a", "a", "--no-fixture", "--repo", "/r"], env, {
      defaultB: "b"
    });
    expect(config.fixture).toBe(false);
  });

  it("reads the environment, with a flag beating its variable", () => {
    const config = parseBenchArgs(
      ["--rounds", "7"],
      {
        GGL_BENCH_A: "/env-a.node",
        GGL_BENCH_B: "/env-b.node",
        GGL_BENCH_ROUNDS: "3",
        GGL_BENCH_REPS: "9",
        GGL_BENCH_REPOS: ["/r1", "/r2"].join(path.delimiter),
        GGL_BENCH_COMMITS: "500",
        GGL_BENCH_ONLY: "load_commits"
      },
      { defaultB: "/default.node" }
    );
    expect(config).toMatchObject({
      a: "/env-a.node",
      b: "/env-b.node",
      rounds: 7,
      reps: 9,
      repos: ["/r1", "/r2"],
      fixtureCommits: 500,
      only: "load_commits"
    });
  });

  it("rejects counts that are not whole numbers in range", () => {
    expect(() => parseBenchArgs(["--a", "a", "--rounds", "0"], env, { defaultB: "b" })).toThrow(
      /--rounds/
    );
    expect(() => parseBenchArgs(["--a", "a", "--reps", "2.5"], env, { defaultB: "b" })).toThrow(
      /--reps/
    );
    expect(() => parseBenchArgs(["--a", "a", "--warmup", "x"], env, { defaultB: "b" })).toThrow(
      /--warmup/
    );
    expect(() => parseBenchArgs(["--bogus"], env)).toThrow();
  });

  it("drops the leading -- that pnpm run passes through", () => {
    expect(parseBenchArgs(["--", "--help"], env).help).toBe(true);
    expect(parseBenchArgs(["--", "--a", "x"], env, { defaultB: "b" }).a).toBe("x");
  });

  it("answers --help and the internal --worker without the required addons", () => {
    expect(parseBenchArgs(["--help"], env).help).toBe(true);
    expect(parseBenchArgs(["--worker", "/spec.json"], env).worker).toBe("/spec.json");
  });

  it("finds the local build next to the checked-in engine layout", () => {
    expect(defaultCandidateAddon("/repo", "linux", "x64")).toBe(
      path.join("/repo", "engine", "native", "linux-x64", "git-graph-libre.node")
    );
    expect(defaultCandidateAddon("/repo", "win32", "arm64")).toContain("win32-arm64-msvc");
    expect(defaultCandidateAddon("/repo", "freebsd", "x64")).toBeNull();
  });
});

describe("compareOutputs", () => {
  it("calls byte-identical text identical", () => {
    expect(compareOutputs('{"a":1}', '{"a":1}')).toMatchObject({ identical: true, totalDiffs: 0 });
  });

  it("treats a different key order as the same JSON, and says so", () => {
    const result = compareOutputs('{"a":1,"b":[1,2]}', '{"b":[1,2],"a":1}');
    expect(result).toMatchObject({ identical: true, keyOrderOnly: true });
    expect(identicalCell(result)).toBe("yes (key order)");
  });

  it("names the path and both values of each difference", () => {
    const result = compareOutputs(
      '{"commits":[{"hash":"aaa","date":1},{"hash":"bbb","date":2}],"head":"x"}',
      '{"commits":[{"hash":"aaa","date":1},{"hash":"ccc","date":2}],"head":"y"}'
    );
    expect(result.identical).toBe(false);
    expect(result.totalDiffs).toBe(2);
    expect(result.diffs).toEqual([
      { path: "$.commits[1].hash", a: '"bbb"', b: '"ccc"' },
      { path: "$.head", a: '"x"', b: '"y"' }
    ]);
    expect(identicalCell(result)).toBe("NO");
  });

  it("reports array length and missing keys, and caps the entries it lists", () => {
    const lengths = compareOutputs("[1,2,3]", "[1,2]");
    expect(lengths.diffs).toEqual([{ path: "$.length", a: 3, b: 2 }]);
    const keys = compareOutputs('{"a":1}', '{"b":1}');
    expect(keys.diffs).toEqual([
      { path: "$.a", a: "1", b: "(absent)" },
      { path: "$.b", a: "(absent)", b: "1" }
    ]);
    const many = compareOutputs(
      JSON.stringify(Array.from({ length: 20 }, (_, i) => i)),
      JSON.stringify(Array.from({ length: 20 }, (_, i) => i + 1)),
      3
    );
    expect(many.totalDiffs).toBe(20);
    expect(many.diffs).toHaveLength(3);
  });

  it("compares text that is not JSON as a string", () => {
    expect(compareOutputs("ERROR: a", "ERROR: a").identical).toBe(true);
    const result = compareOutputs("ERROR: a", "ERROR: b");
    expect(result).toMatchObject({ identical: false, totalDiffs: 1 });
    expect(result.diffs[0]?.path).toBe("(text)");
    expect(compareOutputs("[1]", "oops").identical).toBe(false);
  });

  it("compares arrays as multisets when a call's own answers vary in order", () => {
    const a = '[{"h":1,"n":2},{"h":2,"n":5}]';
    const b = '[{"h":2,"n":5},{"h":1,"n":2}]';
    expect(compareOutputs(a, b).identical).toBe(false);
    const unordered = compareOutputs(a, b, 5, { unordered: true });
    expect(unordered).toMatchObject({ identical: true, unordered: true });
    expect(identicalCell(unordered)).toBe("yes (unordered)");
    expect(
      compareOutputs(a, '[{"h":2,"n":6},{"h":1,"n":2}]', 5, { unordered: true }).identical
    ).toBe(false);
  });

  it("sets aside paths known to be volatile, and only those", () => {
    const a = '{"commits":[{"hash":"*","date":1},{"hash":"a","date":5}]}';
    const b = '{"commits":[{"hash":"*","date":2},{"hash":"a","date":5}]}';
    const volatile = diffPaths(a, b);
    expect([...volatile]).toEqual(["$.commits[0].date"]);
    const tolerant = compareOutputs(a, b, 5, { ignorePaths: volatile });
    expect(tolerant).toMatchObject({ identical: true, volatile: true });
    expect(identicalCell(tolerant)).toBe("yes (volatile field)");
    const real = '{"commits":[{"hash":"*","date":2},{"hash":"a","date":6}]}';
    expect(compareOutputs(a, real, 5, { ignorePaths: volatile }).diffs).toEqual([
      { path: "$.commits[1].date", a: "5", b: "6" }
    ]);
  });

  it("canonicalizes nested key order", () => {
    expect(JSON.stringify(canonicalize({ b: { d: 1, c: 2 }, a: [{ y: 1, x: 2 }] }))).toBe(
      '{"a":[{"x":2,"y":1}],"b":{"c":2,"d":1}}'
    );
    expect(identicalCell(null)).toBe("n/a");
  });
});

describe("blame against git", () => {
  const A = "a".repeat(40);
  const B = "b".repeat(40);

  it("reads each line's commit from porcelain output, once per content line", () => {
    const raw = [
      `${A} 1 1 2`,
      "author X",
      "summary first",
      "filename f.txt",
      "\tone",
      `${A} 2 2`,
      "\ttwo",
      `${B} 3 3 1`,
      "author Y",
      "filename f.txt",
      "\tthree"
    ].join("\n");
    expect(blameCommitsFromPorcelain(raw)).toEqual([A, A, B]);
  });

  it("expands the engine's hunks to one commit per line", () => {
    const json = JSON.stringify({
      hunks: [
        { commitHash: A, lines: [1, 2] },
        { commitHash: B, lines: [3] }
      ]
    });
    expect(blameCommitsFromEngine(json)).toEqual([A, A, B]);
    expect(blameCommitsFromEngine({})).toEqual([]);
  });

  it("counts differing lines and any length gap as mismatches", () => {
    expect(countBlameMismatches([A, A, B], [A, A, B])).toBe(0);
    expect(countBlameMismatches([A, A, B], [A, B, B])).toBe(1);
    expect(countBlameMismatches([A, A, B], [A, A])).toBe(1);
    expect(countBlameMismatches([A], [B, B, B])).toBe(3);
  });
});

describe("read-only guard", () => {
  it("lists what was added, removed and changed between two snapshots", () => {
    const before = new Map([
      ["index", "10:1"],
      ["HEAD", "5:1"],
      ["gone", "1:1"]
    ]);
    const after = new Map([
      ["index", "10:2"],
      ["HEAD", "5:1"],
      ["new", "1:1"]
    ]);
    const difference = diffSnapshots(before, after);
    expect(difference).toEqual({ added: ["new"], removed: ["gone"], changed: ["index"] });
    expect(snapshotsEqual(difference)).toBe(false);
    expect(snapshotsEqual(diffSnapshots(before, new Map(before)))).toBe(true);
  });
});
