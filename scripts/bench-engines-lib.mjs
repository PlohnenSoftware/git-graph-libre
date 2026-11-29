// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * Pure helpers of `scripts/bench-engines.mjs`, kept apart from the process
 * spawning and the git plumbing so `tests/backend/benchEnginesLib.test.ts` can
 * pin them without a binary, a repository or a child process.
 *
 * Nothing in here touches the filesystem or starts a process; the one
 * dependency is `node:crypto` for digests and `node:path` for the default
 * addon location.
 */

import { createHash } from "node:crypto";
import * as path from "node:path";
import { parseArgs } from "node:util";

/** Rounds (one process per build per round) when nothing says otherwise. */
export const DEFAULT_ROUNDS = 5;
/** Timed runs of each operation inside one process, after the warm-up. */
export const DEFAULT_REPS = 3;
/** Untimed runs of each operation inside one process, before the timed ones. */
export const DEFAULT_WARMUP = 1;
/** Commits in the generated fixture, the same knob `bench-backends` uses. */
export const DEFAULT_FIXTURE_COMMITS = 2000;
/** Above this ratio (and absolute gap) B is reported slower than A, below its inverse faster. */
export const NOISE_RATIO = 1.1;
/** Gaps smaller than this many milliseconds are noise whatever the ratio says. */
export const NOISE_FLOOR_MS = 0.3;

/**
 * The binary's directory per `platform:arch`. Mirrors `PLATFORM_DIRECTORIES` in
 * `src/backend/engine/addon.ts`; a script cannot import TypeScript.
 */
const PLATFORM_DIRECTORIES = {
  "win32:x64": "win32-x64-msvc",
  "win32:arm64": "win32-arm64-msvc",
  "darwin:x64": "darwin-x64",
  "darwin:arm64": "darwin-arm64",
  "linux:x64": "linux-x64",
  "linux:arm64": "linux-arm64"
};

/** Where a local `pnpm run engine:build:release` leaves this host's addon, or null with none. */
export function defaultCandidateAddon(root, platform = process.platform, arch = process.arch) {
  const directory = PLATFORM_DIRECTORIES[`${platform}:${arch}`];
  if (directory === undefined) return null;
  return path.join(root, "engine", "native", directory, "git-graph-libre.node");
}

/* ---------- Statistics ---------- */

/** The median, interpolating between the two middle samples of an even count. NaN when empty. */
export function median(samples) {
  return percentile(samples, 50);
}

/**
 * The `p`-th percentile (0-100) by linear interpolation between closest ranks,
 * the definition NumPy and Excel call "inclusive". Does not mutate its input.
 * NaN for no samples.
 */
export function percentile(samples, p) {
  if (samples.length === 0) return Number.NaN;
  const sorted = [...samples].sort((a, b) => a - b);
  const clamped = Math.min(100, Math.max(0, p));
  const rank = ((sorted.length - 1) * clamped) / 100;
  const lower = Math.floor(rank);
  const upper = Math.ceil(rank);
  const low = sorted[lower];
  const high = sorted[upper];
  return low + (high - low) * (rank - lower);
}

/** Count, extremes, median and p90 of a sample list: what the report and the JSON carry. */
export function summarizeSamples(samples) {
  if (samples.length === 0) {
    return { n: 0, min: null, median: null, p90: null, max: null, mean: null };
  }
  const sum = samples.reduce((total, sample) => total + sample, 0);
  return {
    n: samples.length,
    min: Math.min(...samples),
    median: median(samples),
    p90: percentile(samples, 90),
    max: Math.max(...samples),
    mean: sum / samples.length
  };
}

/** The geometric mean, the right average for ratios. Null when empty or any value is not positive. */
export function geometricMean(values) {
  if (values.length === 0 || values.some((value) => Number.isNaN(value) || value <= 0)) return null;
  const logSum = values.reduce((total, value) => total + Math.log(value), 0);
  return Math.exp(logSum / values.length);
}

/* ---------- Ratios and formatting ---------- */

/** `b / a`, or null when either is missing or `a` is zero. */
export function ratio(b, a) {
  if (typeof a !== "number" || typeof b !== "number") return null;
  if (!Number.isFinite(a) || !Number.isFinite(b) || a <= 0) return null;
  return b / a;
}

/** Milliseconds with the precision a reader needs at that magnitude. "n/a" for no value. */
export function formatMs(value) {
  if (typeof value !== "number" || !Number.isFinite(value)) return "n/a";
  if (value < 10) return `${value.toFixed(2)} ms`;
  if (value < 100) return `${value.toFixed(1)} ms`;
  return `${value.toFixed(0)} ms`;
}

/** A ratio as `0.83x`; "n/a" for none. */
export function formatRatio(value) {
  if (typeof value !== "number" || !Number.isFinite(value)) return "n/a";
  return `${value.toFixed(2)}x`;
}

/** Kibibytes as MiB with one decimal; "n/a" for none. */
export function formatKb(kb) {
  if (typeof kb !== "number" || !Number.isFinite(kb)) return "n/a";
  return `${(kb / 1024).toFixed(1)} MiB`;
}

/**
 * Whether B is slower, faster or the same as A. A change counts only when it
 * clears both the ratio threshold and the absolute floor, so a 0.02 ms
 * operation doubling is not reported as a regression.
 */
export function verdict(medianA, medianB) {
  const r = ratio(medianB, medianA);
  if (r === null) return "n/a";
  if (Math.abs(medianB - medianA) < NOISE_FLOOR_MS) return "same";
  if (r >= NOISE_RATIO) return "slower";
  if (r <= 1 / NOISE_RATIO) return "faster";
  return "same";
}

/**
 * A GitHub-flavored markdown table with padded columns, so the raw text reads
 * as well as the rendered one. `align` is one of "left" or "right" per column.
 */
export function markdownTable(headers, rows, align = []) {
  const widths = headers.map((header, column) =>
    Math.max(header.length, 3, ...rows.map((row) => String(row[column] ?? "").length))
  );
  const cell = (text, column) =>
    align[column] === "right"
      ? String(text ?? "").padStart(widths[column])
      : String(text ?? "").padEnd(widths[column]);
  const line = (cells) => `| ${cells.map(cell).join(" | ")} |`;
  const rule = widths.map((width, column) =>
    align[column] === "right" ? `${"-".repeat(width - 1)}:` : "-".repeat(width)
  );
  return [line(headers), `| ${rule.join(" | ")} |`, ...rows.map(line)].join("\n");
}

/* ---------- Argument parsing ---------- */

const OPTIONS = {
  a: { type: "string" },
  b: { type: "string" },
  repo: { type: "string", multiple: true },
  fixture: { type: "boolean" },
  "no-fixture": { type: "boolean" },
  "fixture-commits": { type: "string" },
  rounds: { type: "string" },
  reps: { type: "string" },
  warmup: { type: "string" },
  only: { type: "string" },
  out: { type: "string" },
  timeout: { type: "string" },
  "keep-fixture": { type: "boolean" },
  list: { type: "boolean" },
  help: { type: "boolean", short: "h" },
  worker: { type: "string" }
};

function toCount(name, text, minimum) {
  const value = Number(text);
  if (!Number.isInteger(value) || value < minimum) {
    throw new Error(`${name} must be an integer of at least ${minimum}, got "${text}"`);
  }
  return value;
}

/**
 * The run configuration from `argv` (without `node` and the script) and the
 * environment. A flag beats its `GGL_BENCH_*` variable, which beats the default.
 * Throws an `Error` whose message is the usage problem.
 *
 * Repositories come from every `--repo`, then `GGL_BENCH_REPOS` split on the
 * platform's path delimiter. The generated fixture runs when `--fixture` is
 * given, or when no repository is, unless `--no-fixture` says otherwise.
 */
export function parseBenchArgs(argv, env = {}, options = {}) {
  // `pnpm run bench:engines -- --a x` hands the script a leading `--` of its own.
  const args = argv[0] === "--" ? argv.slice(1) : argv;
  const { values } = parseArgs({ args, options: OPTIONS, allowPositionals: false });
  const pick = (flag, variable) => values[flag] ?? env[variable];

  const repos = [
    ...(values.repo ?? []),
    ...(env.GGL_BENCH_REPOS ?? "").split(path.delimiter).filter((entry) => entry !== "")
  ];
  const noFixture = values["no-fixture"] === true;
  const fixture = !noFixture && (values.fixture === true || repos.length === 0);
  if (!fixture && repos.length === 0 && values.help !== true && values.worker === undefined) {
    throw new Error("--no-fixture needs at least one --repo");
  }

  const a = pick("a", "GGL_BENCH_A");
  const b = pick("b", "GGL_BENCH_B") ?? options.defaultB ?? null;
  const worker = values.worker ?? null;
  if (values.help !== true && worker === null && (a === undefined || a === "")) {
    throw new Error("the baseline addon is required: pass --a <path> or set GGL_BENCH_A");
  }
  if (values.help !== true && worker === null && (b === null || b === "")) {
    throw new Error("no candidate addon: pass --b <path> or set GGL_BENCH_B");
  }

  return {
    help: values.help === true,
    list: values.list === true,
    worker,
    a: a ?? null,
    b,
    repos,
    fixture,
    keepFixture: values["keep-fixture"] === true,
    fixtureCommits: toCount(
      "--fixture-commits",
      pick("fixture-commits", "GGL_BENCH_COMMITS") ?? DEFAULT_FIXTURE_COMMITS,
      200
    ),
    rounds: toCount("--rounds", pick("rounds", "GGL_BENCH_ROUNDS") ?? DEFAULT_ROUNDS, 1),
    reps: toCount("--reps", pick("reps", "GGL_BENCH_REPS") ?? DEFAULT_REPS, 1),
    warmup: toCount("--warmup", pick("warmup", "GGL_BENCH_WARMUP") ?? DEFAULT_WARMUP, 0),
    only: pick("only", "GGL_BENCH_ONLY") ?? null,
    out: pick("out", "GGL_BENCH_OUT") ?? null,
    timeoutMs: toCount("--timeout", pick("timeout", "GGL_BENCH_TIMEOUT") ?? 600, 1) * 1000
  };
}

/** The usage text, shown by `--help`. */
export const USAGE = `Usage: node scripts/bench-engines.mjs --a <baseline.node> [options]

  --a <path>            baseline addon (required; env GGL_BENCH_A)
  --b <path>            candidate addon (default: this checkout's built engine; env GGL_BENCH_B)
  --repo <path>         a repository to measure; repeatable (env GGL_BENCH_REPOS, path-delimited)
  --fixture             also run the generated fixture (the default when no --repo is given)
  --no-fixture          never run the fixture (it is still built for a stash or worktree some
                        repository lacks, when an operation needs one)
  --fixture-commits <n> fixture size (default 2000; env GGL_BENCH_COMMITS)
  --rounds <n>          interleaved rounds, one process per build each (default 5; GGL_BENCH_ROUNDS)
  --reps <n>            timed runs of each operation per process (default 3; GGL_BENCH_REPS)
  --warmup <n>          untimed runs before them (default 1; GGL_BENCH_WARMUP)
  --only <regex>        only operations whose label matches (env GGL_BENCH_ONLY)
  --out <file>          JSON results (default node_modules/.cache/ggl-bench-engines/engines-<time>.json; not ggl-bench, which bench:backends deletes)
  --timeout <seconds>   per-process limit (default 600; GGL_BENCH_TIMEOUT)
  --keep-fixture        leave the generated fixture on disk and print its path
  --list                print the operations planned for each dataset and exit
  -h, --help            this text`;

/* ---------- Output comparison ---------- */

/** Every JSON path at which two texts differ, for naming a call's volatile fields. */
export function diffPaths(textA, textB) {
  const result = compareOutputs(textA, textB, Number.MAX_SAFE_INTEGER);
  return new Set(result.diffs.map((diff) => diff.path));
}

/** SHA-256 of a string, hex. */
export function sha256(text) {
  return createHash("sha256").update(text).digest("hex");
}

/** Orders strings by UTF-16 code units, the order a default `sort()` uses, without `localeCompare`. */
function compareText(x, y) {
  if (x < y) return -1;
  return x > y ? 1 : 0;
}

/** The value with every object's keys sorted, so two JSON texts differing only in key order match. */
export function canonicalize(value) {
  if (Array.isArray(value)) return value.map(canonicalize);
  if (value !== null && typeof value === "object") {
    const sorted = {};
    for (const key of Object.keys(value).toSorted(compareText))
      sorted[key] = canonicalize(value[key]);
    return sorted;
  }
  return value;
}

/** Like `canonicalize`, and every array sorted by its elements' canonical JSON: a multiset view. */
export function canonicalizeUnordered(value) {
  if (Array.isArray(value)) {
    return value
      .map(canonicalizeUnordered)
      .toSorted((x, y) => compareText(JSON.stringify(x), JSON.stringify(y)));
  }
  if (value !== null && typeof value === "object") {
    const sorted = {};
    for (const key of Object.keys(value).toSorted(compareText)) {
      sorted[key] = canonicalizeUnordered(value[key]);
    }
    return sorted;
  }
  return value;
}

function parseJson(text) {
  try {
    return { ok: true, value: JSON.parse(text) };
  } catch {
    return { ok: false, value: null };
  }
}

/** A short, single-line rendering of a value for a diff entry. */
export function brief(value, limit = 80) {
  const text =
    typeof value === "string" ? JSON.stringify(value) : (JSON.stringify(value) ?? "undefined");
  return text.length <= limit ? text : `${text.slice(0, limit - 3)}...`;
}

/** Count one difference and keep its entry while there is room. */
function recordDiff(out, state, entry) {
  state.total += 1;
  if (out.length < state.max) out.push(entry);
}

function collectArrayDiffs(a, b, where, out, state) {
  if (a.length !== b.length && !state.ignore?.has(`${where}.length`)) {
    recordDiff(out, state, { path: `${where}.length`, a: a.length, b: b.length });
  }
  for (let i = 0; i < Math.min(a.length, b.length); i++) {
    collectDiffs(a[i], b[i], `${where}[${i}]`, out, state);
  }
}

function collectObjectDiffs(a, b, where, out, state) {
  const keys = new Set([...Object.keys(a), ...Object.keys(b)]);
  for (const key of [...keys].toSorted(compareText)) {
    const at = `${where}.${key}`;
    if (state.ignore?.has(at)) continue;
    if (key in a && key in b) {
      collectDiffs(a[key], b[key], at, out, state);
      continue;
    }
    recordDiff(out, state, {
      path: at,
      a: key in a ? brief(a[key]) : "(absent)",
      b: key in b ? brief(b[key]) : "(absent)"
    });
  }
}

function isObject(value) {
  return value !== null && typeof value === "object";
}

function collectDiffs(a, b, where, out, state) {
  if (a === b) return;
  if (state.ignore?.has(where)) {
    state.ignored += 1;
  } else if (Array.isArray(a) && Array.isArray(b)) {
    collectArrayDiffs(a, b, where, out, state);
  } else if (isObject(a) && isObject(b)) {
    collectObjectDiffs(a, b, where, out, state);
  } else {
    recordDiff(out, state, { path: where, a: brief(a), b: brief(b) });
  }
}

const sameJson = (x, y) => JSON.stringify(x) === JSON.stringify(y);

/** The comparison of two parsed JSON values; see `compareOutputs`. */
function compareParsed(valueA, valueB, maxDiffs, options) {
  if (sameJson(canonicalize(valueA), canonicalize(valueB))) {
    return { identical: true, keyOrderOnly: true, totalDiffs: 0, diffs: [] };
  }
  const unordered = options.unordered === true;
  const [left, right] = unordered
    ? [canonicalizeUnordered(valueA), canonicalizeUnordered(valueB)]
    : [valueA, valueB];
  if (unordered && sameJson(left, right)) {
    return { identical: true, keyOrderOnly: false, unordered: true, totalDiffs: 0, diffs: [] };
  }
  const diffs = [];
  const state = { total: 0, max: maxDiffs, ignore: options.ignorePaths, ignored: 0 };
  collectDiffs(left, right, "$", diffs, state);
  if (state.total === 0) {
    // Every difference was at a path the caller knows to be volatile.
    return { identical: true, keyOrderOnly: false, volatile: true, totalDiffs: 0, diffs: [] };
  }
  return { identical: false, keyOrderOnly: false, totalDiffs: state.total, diffs };
}

/**
 * Whether two outputs of the same call are the same value.
 *
 * Byte-identical text is `identical`. JSON that differs only in key order is
 * still `identical` (the extension parses it) with `keyOrderOnly` set. Anything
 * else is `identical: false`, with up to `maxDiffs` entries naming the JSON
 * path and both values, and `totalDiffs` counting them all. Text that is not
 * JSON (an error message) is compared as a string. With `options.unordered`
 * (for a call whose own answers vary in order from run to run) arrays are
 * compared as multisets, and a match is `identical` with `unordered` set.
 * `options.ignorePaths` (a Set of paths as `diffPaths` lists them) skips fields
 * known to vary between runs; a match that needed it is `identical` with
 * `volatile` set.
 */
export function compareOutputs(textA, textB, maxDiffs = 5, options = {}) {
  if (textA === textB) return { identical: true, keyOrderOnly: false, totalDiffs: 0, diffs: [] };
  const parsedA = parseJson(textA);
  const parsedB = parseJson(textB);
  if (parsedA.ok && parsedB.ok)
    return compareParsed(parsedA.value, parsedB.value, maxDiffs, options);
  return {
    identical: false,
    keyOrderOnly: false,
    totalDiffs: 1,
    diffs: [{ path: "(text)", a: brief(textA), b: brief(textB) }]
  };
}

/* ---------- Blame against the git CLI ---------- */

/**
 * The commit of each line, in file order, from `git blame --porcelain` output.
 * A header line starts a line's record with its commit hash; the tab-prefixed
 * content line ends it.
 */
export function blameCommitsFromPorcelain(raw) {
  const commits = [];
  let current = null;
  for (const line of raw.split("\n")) {
    if (line.startsWith("\t")) {
      commits.push(current);
      current = null;
    } else if (current === null && /^[0-9a-f]{40} /.test(line)) {
      current = line.slice(0, 40);
    }
  }
  return commits;
}

/** The commit of each line, in file order, from the engine's `load_blame` JSON. */
export function blameCommitsFromEngine(json) {
  const parsed = typeof json === "string" ? JSON.parse(json) : json;
  return (parsed.hunks ?? []).flatMap((hunk) => hunk.lines.map(() => hunk.commitHash));
}

/** Lines whose commit differs, plus every line one side has and the other lacks. */
export function countBlameMismatches(expected, actual) {
  let mismatches = Math.abs(expected.length - actual.length);
  for (let i = 0; i < Math.min(expected.length, actual.length); i++) {
    if (expected[i] !== actual[i]) mismatches += 1;
  }
  return mismatches;
}

/* ---------- Report ---------- */

/**
 * One dataset's operation table: A and B medians and p90, the B/A ratio with
 * its verdict, and whether the outputs agreed. `rows` are the dataset's case
 * records; a build that lacks the export shows "n/a".
 */
export function renderDatasetTable(rows) {
  const headers = [
    "operation",
    "A median",
    "A p90",
    "B median",
    "B p90",
    "B/A",
    "verdict",
    "identical"
  ];
  const body = rows.map((row) => [
    row.label,
    formatMs(row.a?.median),
    formatMs(row.a?.p90),
    formatMs(row.b?.median),
    formatMs(row.b?.p90),
    formatRatio(row.ratio),
    row.verdict,
    row.identical
  ]);
  return markdownTable(headers, body, [
    "left",
    "right",
    "right",
    "right",
    "right",
    "right",
    "left",
    "left"
  ]);
}

/** The text of the "identical" column for one compared case. */
export function identicalCell(comparison) {
  if (comparison === null) return "n/a";
  if (comparison.identical) {
    if (comparison.keyOrderOnly) return "yes (key order)";
    if (comparison.volatile) return "yes (volatile field)";
    return comparison.unordered ? "yes (unordered)" : "yes";
  }
  return "NO";
}

/* ---------- Read-only guard ---------- */

/**
 * What changed between two snapshots of a directory tree, each a Map from
 * relative path to a `"<size>:<mtimeMs>"` stamp. The benchmark snapshots every
 * measured repository's git directory before and after: both engines promise
 * to only read, and this is how a run proves it kept the promise.
 */
export function diffSnapshots(before, after) {
  const added = [];
  const removed = [];
  const changed = [];
  for (const [file, stamp] of after) {
    if (!before.has(file)) added.push(file);
    else if (before.get(file) !== stamp) changed.push(file);
  }
  for (const file of before.keys()) if (!after.has(file)) removed.push(file);
  return {
    added: added.toSorted(compareText),
    removed: removed.toSorted(compareText),
    changed: changed.toSorted(compareText)
  };
}

/** True when `diffSnapshots` found nothing. */
export function snapshotsEqual(difference) {
  return (
    difference.added.length === 0 &&
    difference.removed.length === 0 &&
    difference.changed.length === 0
  );
}
