// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * Two builds of the Rust engine addon, head to head, on the same repositories.
 *
 *   pnpm run bench:engines -- --a /path/to/baseline.node
 *   pnpm run bench:engines -- --a base.node --b candidate.node --repo ~/src/git --repo ~/src/gix
 *   GGL_BENCH_A=base.node GGL_BENCH_REPOS=~/src/git:~/src/gix pnpm run bench:engines
 *
 * `bench-backends` measures the engine against the git CLI through the
 * extension's own seam. This measures one engine binary against another, so a
 * release can be checked against its predecessor: it calls every `#[napi]`
 * export of `engine/native/node/src/lib.rs` directly on the addon, with
 * arguments the extension really sends (a 250-commit page, a 750-commit "load
 * more", the HEAD commit, the widest commit, the largest file, a rename, a tag,
 * a stash), all derived from each repository with read-only git commands.
 *
 * Method
 * - A (baseline) and B (candidate) each run in their own child process, one
 *   process per build per round, interleaved A, B, A, B ... so machine load
 *   drift lands on both. Nothing is loaded into this process.
 * - In a process every operation runs `--warmup` untimed times, then `--reps`
 *   timed times; a round contributes `--reps` samples per operation, and the
 *   report pools `--rounds` rounds. Median and p90 are over the pooled samples.
 * - Peak RSS is `VmHWM` read from `/proc/self/status` when the process ends.
 * - Outputs are compared: the A and B results of the same call must be the same
 *   JSON (key order aside). Every difference is listed; none is hidden.
 * - An export a build lacks (`load_blame` in a pre-release) is reported n/a for
 *   that build; blame is then also checked line by line against
 *   `git blame --porcelain`, which is timed alongside.
 * - Repositories are only read: `GIT_OPTIONAL_LOCKS=0`, no gc, no commit-graph
 *   writes, and the git directory is snapshotted before and after to prove it.
 *
 * Arguments (flag beats environment beats default)
 *   --a <path>            baseline addon (required)               GGL_BENCH_A
 *   --b <path>            candidate (default: the local build)    GGL_BENCH_B
 *   --repo <path>         repository to measure, repeatable       GGL_BENCH_REPOS (path-delimited)
 *   --fixture             also run the generated fixture; it is the default dataset without --repo
 *   --no-fixture          never run it as a dataset (still used for a missing stash or worktree)
 *   --fixture-commits <n> fixture history length (default 2000)  GGL_BENCH_COMMITS
 *   --rounds <n>          interleaved rounds (default 5)          GGL_BENCH_ROUNDS
 *   --reps <n>            timed runs per operation and process (default 3)   GGL_BENCH_REPS
 *   --warmup <n>          untimed runs before them (default 1)    GGL_BENCH_WARMUP
 *   --only <regex>        only operations whose label matches     GGL_BENCH_ONLY
 *   --out <file>          JSON results (default node_modules/.cache/ggl-bench-engines/engines-<time>.json; not ggl-bench, which bench:backends deletes)
 *   --timeout <seconds>   limit per process (default 600)         GGL_BENCH_TIMEOUT
 *   --keep-fixture        leave the generated fixture on disk
 *   --list                show the planned operations and exit
 *
 * Not timed: engine_version, close_repository, close_all_repositories and
 * open_repository_count. `open_repository` is timed cold, by closing the handle
 * before each call. A deterministic fixture with stashes, linked worktrees, a
 * merge, a rename and a dirty tree is built with `git fast-import` (like
 * `bench-backends`) and stands in for anything a real repository lacks.
 *
 * The pure helpers live in `bench-engines-lib.mjs` (unit-tested), the fixture
 * and per-repository argument derivation in `bench-engines-datasets.mjs`. The
 * benchmark is not part of `pnpm run test`.
 */

import * as cp from "node:child_process";
import * as fs from "node:fs";
import { createRequire } from "node:module";
import * as os from "node:os";
import * as path from "node:path";
import { performance } from "node:perf_hooks";
import { fileURLToPath } from "node:url";
import {
  buildPlan,
  deriveFacts,
  generateFixture,
  gitCommonDir,
  gitPath,
  snapshotTree,
  UNTIMED
} from "./bench-engines-datasets.mjs";
import {
  blameCommitsFromEngine,
  blameCommitsFromPorcelain,
  compareOutputs,
  countBlameMismatches,
  defaultCandidateAddon,
  diffSnapshots,
  formatKb,
  formatMs,
  formatRatio,
  geometricMean,
  identicalCell,
  markdownTable,
  median,
  parseBenchArgs,
  ratio,
  renderDatasetTable,
  sha256,
  snapshotsEqual,
  summarizeSamples,
  USAGE,
  verdict
} from "./bench-engines-lib.mjs";

const scriptPath = fileURLToPath(import.meta.url);
const root = path.resolve(path.dirname(scriptPath), "..");

/* ---------- Worker: one build, one process, every planned call ---------- */

function peakRssKb() {
  try {
    const status = fs.readFileSync("/proc/self/status", "utf8");
    const match = /^VmHWM:\s+(\d+) kB/m.exec(status);
    if (match) return Number(match[1]);
  } catch {
    // Not Linux: fall through to the portable reading.
  }
  return process.resourceUsage().maxRSS;
}

/** The text a call's result is compared as: JSON for values, `ERROR: ...` for a rejection. */
function outputText(result) {
  return typeof result === "string" ? result : JSON.stringify(result ?? null);
}

/**
 * Calls `step(index)` `count` times and collects the results, strictly one
 * after another. The calls are timed, so they must never overlap (parallel
 * calls would measure each other); the recursion keeps that order explicit
 * where a loop with an `await` in it would only imply it.
 */
async function collectSequentially(count, step, done = []) {
  if (done.length >= count) return done;
  done.push(await step(done.length));
  return collectSequentially(count, step, done);
}

/** One timed call of one planned operation: its wall time and its output text. */
async function attemptCall(addon, testCase) {
  if (testCase.cold) addon.closeRepository(testCase.repo);
  const started = performance.now();
  try {
    const value = await addon[testCase.fn](...testCase.args);
    return { ms: performance.now() - started, text: outputText(value), error: false };
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    return { ms: performance.now() - started, text: `ERROR: ${message}`, error: true };
  }
}

/** Warm up and time one planned operation; the result record the parent aggregates. */
async function runCase(addon, spec, index) {
  const testCase = spec.cases[index];
  if (typeof addon[testCase.fn] !== "function") return { index, missing: true };
  const attempt = () => attemptCall(addon, testCase);
  const warm = await collectSequentially(spec.warmup, attempt);
  const timed = await collectSequentially(spec.reps, attempt);
  const last = timed.at(-1);
  if (spec.outDir !== null) fs.writeFileSync(path.join(spec.outDir, `${index}.txt`), last.text);
  return {
    index,
    firstMs: (warm[0] ?? timed[0]).ms,
    samples: timed.map((run) => run.ms),
    error: last.error,
    bytes: Buffer.byteLength(last.text),
    digest: sha256(last.text),
    stable: new Set(timed.map((run) => sha256(run.text))).size === 1,
    hwmKb: peakRssKb()
  };
}

async function runWorker(specFile) {
  const spec = JSON.parse(fs.readFileSync(specFile, "utf8"));
  const addon = createRequire(spec.addon)(spec.addon);
  const afterLoadKb = peakRssKb();
  const results = await collectSequentially(spec.cases.length, (index) =>
    runCase(addon, spec, index)
  );
  fs.writeFileSync(
    spec.resultFile,
    JSON.stringify({ results, afterLoadKb, peakKb: peakRssKb(), pid: process.pid })
  );
}

/* ---------- Parent: orchestration ---------- */

function log(message) {
  process.stderr.write(`${message}\n`);
}

function describeAddon(label, file) {
  const absolute = path.resolve(file);
  if (!fs.existsSync(absolute)) {
    const hint = label === "B" ? " (build it with `pnpm run engine:build:release`)" : "";
    throw new Error(`${label} addon not found: ${absolute}${hint}`);
  }
  const bytes = fs.readFileSync(absolute);
  // A throwaway process, so this one never loads either addon.
  const probe = cp.spawnSync(
    process.execPath,
    [
      "-e",
      "const a=require(process.argv[1]);process.stdout.write(JSON.stringify({version:a.engineVersion(),exports:Object.keys(a).sort()}))",
      absolute
    ],
    { encoding: "utf8" }
  );
  if (probe.status !== 0) throw new Error(`${label} addon does not load: ${probe.stderr}`);
  const { version, exports } = JSON.parse(probe.stdout);
  return { label, path: absolute, size: bytes.length, sha256: sha256(bytes), version, exports };
}

/** One process of one build: the plan's calls, timed. Returns the worker's result object. */
function spawnWorker(settings, workDir, build, cases, round, outDir) {
  const tag = `${build.label}-${round}`;
  const specFile = path.join(workDir, `spec-${tag}.json`);
  const resultFile = path.join(workDir, `result-${tag}.json`);
  fs.writeFileSync(
    specFile,
    JSON.stringify({
      addon: build.path,
      cases: cases.map(({ fn, repo, args, cold }) => ({ fn, repo, args, cold: cold === true })),
      warmup: settings.warmup,
      reps: settings.reps,
      outDir,
      resultFile
    })
  );
  const run = cp.spawnSync(process.execPath, [scriptPath, "--worker", specFile], {
    stdio: ["ignore", "ignore", "inherit"],
    timeout: settings.timeoutMs,
    killSignal: "SIGKILL"
  });
  if (run.status !== 0 || !fs.existsSync(resultFile)) {
    throw new Error(
      `${build.label} worker failed (status ${run.status}, signal ${run.signal}) in round ${round}`
    );
  }
  return JSON.parse(fs.readFileSync(resultFile, "utf8"));
}

/** `git blame --porcelain` timed `reps` times, returning the samples and the last raw output. */
function timeBlameCli(repo, rev, file, reps) {
  const args = ["-C", repo, "-c", "core.quotePath=false", "blame", "--porcelain", rev, "--", file];
  const options = {
    maxBuffer: 256 * 1024 * 1024,
    encoding: "utf8",
    env: { ...process.env, GIT_OPTIONAL_LOCKS: "0" }
  };
  const samples = [];
  let raw = "";
  for (let i = 0; i < reps; i++) {
    const started = performance.now();
    raw = cp.execFileSync(gitPath(), args, options);
    samples.push(performance.now() - started);
  }
  return { samples, raw };
}

/** The first line of an error output saved by a worker, for the report. */
function errorText(dir, index) {
  const text = fs.readFileSync(path.join(dir, `${index}.txt`), "utf8");
  return text.split("\n")[0].slice(0, 160);
}

/** `name`, or `name-2`, `name-3` ... for the first one not in `taken`, which it then joins. */
function uniqueName(name, taken) {
  let candidate = name;
  let suffix = 2;
  while (taken.has(candidate)) {
    candidate = `${name}-${suffix}`;
    suffix += 1;
  }
  taken.add(candidate);
  return candidate;
}

/* ---------- Parent: measuring one dataset ---------- */

const BUILD_LABELS = ["A", "B"];

function newTrack() {
  return {
    samples: [],
    first: [],
    rise: [],
    digests: [],
    missing: false,
    error: false,
    unstable: false,
    bytes: 0
  };
}

/** Fold one worker's results into the per-case tracks and the RSS lists of its build. */
function absorbOutcome(tracks, rss, label, outcome) {
  rss[label].afterLoad.push(outcome.afterLoadKb);
  rss[label].peak.push(outcome.peakKb);
  // The high-water mark only ever rises, so the growth while one operation ran is
  // what it added on top of everything before it in this process.
  let previousKb = outcome.afterLoadKb;
  for (const result of outcome.results) {
    const track = tracks[label][result.index];
    if (result.missing) {
      track.missing = true;
      continue;
    }
    track.samples.push(...result.samples);
    track.first.push(result.firstMs);
    track.rise.push(result.hwmKb - previousKb);
    previousKb = Math.max(previousKb, result.hwmKb);
    track.error ||= result.error;
    track.unstable ||= !result.stable;
    track.digests.push(result.digest);
    track.bytes = result.bytes;
  }
}

/** One interleaved round: A's process, B's process, then the git CLI reference for blame. */
function runRound(ctx, round) {
  for (const label of BUILD_LABELS) {
    log(`  ${ctx.dataset.name}: round ${round + 1}/${ctx.settings.rounds} ${label}`);
    const outcome = spawnWorker(
      ctx.settings,
      ctx.workDir,
      ctx.builds[label],
      ctx.cases,
      `${ctx.dataset.name}-${round}`,
      ctx.outDir(label, round)
    );
    absorbOutcome(ctx.tracks, ctx.rss, label, outcome);
  }
  // The CLI reference for blame is timed in the same round, between the builds' processes.
  for (const [index, reference] of ctx.cli) {
    const { repo, cli } = ctx.cases[index];
    const timed = timeBlameCli(repo, cli.rev, cli.file, ctx.settings.reps);
    reference.samples.push(...timed.samples);
    if (round === 0) reference.commits = blameCommitsFromPorcelain(timed.raw);
  }
}

function newContext(settings, builds, workDir, dataset, cases) {
  const tracks = {
    A: cases.map(() => newTrack()),
    B: cases.map(() => newTrack())
  };
  const blameIndexes = cases.flatMap((testCase, index) =>
    testCase.cli?.kind === "blame" ? [index] : []
  );
  return {
    settings,
    builds,
    workDir,
    dataset,
    cases,
    tracks,
    rss: { A: { afterLoad: [], peak: [] }, B: { afterLoad: [], peak: [] } },
    cli: new Map(blameIndexes.map((index) => [index, { samples: [], commits: [] }])),
    // Every process saves its outputs, so a call that answers differently from one
    // process to the next can be diffed against itself, not only against the other build.
    outDir: (label, round) => path.join(workDir, `${dataset.name}-${label}-${round}`)
  };
}

function readOutput(ctx, label, round, index) {
  return fs.readFileSync(path.join(ctx.outDir(label, round), `${index}.txt`), "utf8");
}

/**
 * A call can answer differently from one process to the next on its own (a "now"
 * timestamp, an unordered map). Name how, per build, before blaming a build.
 */
function ownVariation(ctx, index) {
  const unstable = {};
  const volatilePaths = new Set();
  for (const label of BUILD_LABELS) {
    const { digests, unstable: variesInProcess } = ctx.tracks[label][index];
    const other = digests.findIndex((digest) => digest !== digests[0]);
    if (other <= 0 && !variesInProcess) continue;
    // Varying only between the runs of one process leaves nothing to diff across processes.
    const own =
      other > 0
        ? compareOutputs(
            readOutput(ctx, label, 0, index),
            readOutput(ctx, label, other, index),
            1000
          )
        : { identical: false, totalDiffs: 0, diffs: [] };
    unstable[label] = own;
    for (const diff of own.diffs) volatilePaths.add(diff.path);
  }
  return { unstable, volatilePaths };
}

/** A against B for a case both builds answer, tolerant only of variation a build shows on its own. */
function compareBuilds(ctx, index) {
  const { unstable, volatilePaths } = ownVariation(ctx, index);
  const textA = readOutput(ctx, "A", 0, index);
  const textB = readOutput(ctx, "B", 0, index);
  let comparison = compareOutputs(textA, textB);
  const varies = Object.keys(unstable).length > 0;
  if (!comparison.identical && varies) {
    const tolerant = [
      compareOutputs(textA, textB, 5, { unordered: true }),
      compareOutputs(textA, textB, 5, { ignorePaths: volatilePaths })
    ];
    comparison = tolerant.find((result) => result.identical) ?? tolerant[0];
  }
  return varies ? { ...comparison, unstable } : comparison;
}

/** Each build's blame against the git CLI's, line by line. */
function blameReference(ctx, index) {
  const reference = ctx.cli.get(index);
  if (reference === undefined) return null;
  const engineBuilds = [];
  for (const label of BUILD_LABELS) {
    const track = ctx.tracks[label][index];
    if (track.missing) continue;
    const engineCommits = track.error
      ? []
      : blameCommitsFromEngine(readOutput(ctx, label, 0, index));
    engineBuilds.push({
      build: label,
      lines: engineCommits.length,
      mismatches: countBlameMismatches(reference.commits, engineCommits)
    });
  }
  return {
    summary: summarizeSamples(reference.samples),
    lines: reference.commits.length,
    engineBuilds
  };
}

/** `pick` applied to a build's track for the case, or null where the build lacks the export. */
function trackValue(ctx, label, index, pick) {
  const track = ctx.tracks[label][index];
  return track.missing ? null : pick(track);
}

function buildRow(ctx, index) {
  const testCase = ctx.cases[index];
  const [trackA, trackB] = [ctx.tracks.A[index], ctx.tracks.B[index]];
  const a = trackValue(ctx, "A", index, (track) => summarizeSamples(track.samples));
  const b = trackValue(ctx, "B", index, (track) => summarizeSamples(track.samples));
  const both = a !== null && b !== null;
  const comparison = both ? compareBuilds(ctx, index) : null;
  return {
    id: index,
    label: testCase.label,
    op: testCase.op,
    fn: testCase.fn,
    repo: testCase.repo,
    onFixture: testCase.fixture === true,
    a,
    b,
    ratio: both ? ratio(b.median, a.median) : null,
    verdict: both ? verdict(a.median, b.median) : "n/a",
    identical: identicalCell(comparison),
    comparison,
    aError: trackA.error ? errorText(ctx.outDir("A", 0), index) : null,
    bError: trackB.error ? errorText(ctx.outDir("B", 0), index) : null,
    bytes: trackB.bytes || trackA.bytes,
    firstMs: {
      A: trackValue(ctx, "A", index, (track) => median(track.first)),
      B: trackValue(ctx, "B", index, (track) => median(track.first))
    },
    rssRiseKb: {
      A: trackValue(ctx, "A", index, (track) => median(track.rise)),
      B: trackValue(ctx, "B", index, (track) => median(track.rise))
    },
    rawSamples: { A: trackA.samples, B: trackB.samples },
    cli: blameReference(ctx, index)
  };
}

/** Everything one dataset measures: rounds, aggregation, output comparison. */
function measureDataset(settings, builds, workDir, dataset, plan) {
  const ctx = newContext(settings, builds, workDir, dataset, plan.cases);
  for (let round = 0; round < settings.rounds; round++) {
    for (const label of BUILD_LABELS) fs.mkdirSync(ctx.outDir(label, round), { recursive: true });
  }
  for (let round = 0; round < settings.rounds; round++) runRound(ctx, round);
  return { rows: plan.cases.map((_, index) => buildRow(ctx, index)), rss: ctx.rss };
}

/* ---------- Report ---------- */

function exportsLine(builds) {
  const onlyInB = builds.B.exports.filter((name) => !builds.A.exports.includes(name));
  const onlyInA = builds.A.exports.filter((name) => !builds.B.exports.includes(name));
  return `Exports only in B: ${onlyInB.join(", ") || "none"}. Only in A: ${onlyInA.join(", ") || "none"}.`;
}

function reportHeader(report) {
  const { builds, config: settings } = report;
  const buildRows = BUILD_LABELS.map((key) => {
    const build = builds[key];
    return [key, build.path, build.version, `${build.size}`, build.sha256.slice(0, 16)];
  });
  const pooled = settings.rounds * settings.reps;
  const method =
    `Rounds: ${settings.rounds} (A,B interleaved, one process each); per process ` +
    `${settings.warmup} warm-up + ${settings.reps} timed runs per operation; medians and p90 ` +
    `over ${pooled} pooled samples. Host: ${report.host.cpus} cores, node ${report.host.node}.`;
  const untimed = UNTIMED.map(([name, reason]) => `${name} (${reason})`).join("; ");
  return [
    "# Engine benchmark: A (baseline) vs B (candidate)",
    "",
    markdownTable(["", "path", "version", "size", "sha256"], buildRows),
    "",
    exportsLine(builds),
    method,
    `Not timed: ${untimed}.`,
    ""
  ];
}

function guardText(guard) {
  if (guard === null) return "not applicable (generated)";
  return snapshotsEqual(guard) ? "git directory unchanged" : `CHANGED ${JSON.stringify(guard)}`;
}

const countVerdict = (rows, wanted) => rows.filter((row) => row.verdict === wanted).length;

function blameTable(cliRows) {
  const mismatches = (row, label) => {
    const entry = row.cli.engineBuilds.find((candidate) => candidate.build === label);
    return entry ? `${entry.mismatches}` : "n/a";
  };
  return markdownTable(
    [
      "operation",
      "git CLI median",
      "A median",
      "B median",
      "B vs git",
      "lines",
      "mismatches A",
      "mismatches B"
    ],
    cliRows.map((row) => [
      row.label,
      formatMs(row.cli.summary.median),
      formatMs(row.a?.median),
      formatMs(row.b?.median),
      formatRatio(ratio(row.b?.median, row.cli.summary.median)),
      `${row.cli.lines}`,
      mismatches(row, "A"),
      mismatches(row, "B")
    ]),
    ["left", "right", "right", "right", "right", "right", "right", "right"]
  );
}

function datasetSection(dataset) {
  const generated = dataset.generated ? " (generated fixture)" : "";
  const skipped = dataset.skipped.map((entry) => `${entry.label} (${entry.reason})`).join("; ");
  const ratios = dataset.rows.map((row) => row.ratio).filter((value) => value !== null);
  const counts = ["faster", "slower", "same"]
    .map((wanted) => `${wanted} ${countVerdict(dataset.rows, wanted)}`)
    .join(", ");
  const cliRows = dataset.rows.filter((row) => row.cli !== null);
  const lines = [
    `## ${dataset.name}`,
    "",
    `${dataset.path} - ${dataset.facts.commitCount} commits${generated}. Read-only guard: ${guardText(dataset.guard)}.`,
    "",
    renderDatasetTable(dataset.rows),
    ""
  ];
  if (dataset.rows.some((row) => row.onFixture)) {
    lines.push(
      "Rows tagged [fixture] ran on the generated fixture: this repository has none of that.",
      ""
    );
  }
  if (dataset.skipped.length > 0) lines.push(`Skipped: ${skipped}.`, "");
  lines.push(
    `Geometric mean of B/A over ${ratios.length} operations: ${formatRatio(geometricMean(ratios))}; ${counts}.`,
    ""
  );
  if (cliRows.length > 0) {
    lines.push(
      "Blame against `git blame --porcelain` (same revision, every line's commit compared):",
      "",
      blameTable(cliRows),
      ""
    );
  }
  return lines;
}

function rssSection(report) {
  const rssRows = report.datasets.flatMap((dataset) =>
    BUILD_LABELS.map((key) => {
      const sample = dataset.rss[key];
      return [
        dataset.name,
        key,
        formatKb(median(sample.afterLoad)),
        formatKb(median(sample.peak)),
        formatKb(Math.max(...sample.peak))
      ];
    })
  );
  const table = markdownTable(
    ["dataset", "build", "after addon load", "peak median", "peak max"],
    rssRows,
    ["left", "left", "right", "right", "right"]
  );
  return ["## Peak RSS (VmHWM of each process, at exit)", "", table, ""];
}

function rssGrowthSection(report) {
  const lines = [
    "## Where peak RSS grows",
    "",
    "Growth of the process high-water mark while each operation ran (median over rounds), so an operation shows only what it added on top of those before it. Operations adding under 1 MiB to both builds are left out.",
    ""
  ];
  for (const dataset of report.datasets) {
    const grew = dataset.rows
      .filter((row) => Math.max(row.rssRiseKb.A ?? 0, row.rssRiseKb.B ?? 0) >= 1024)
      .toSorted((x, y) => (y.rssRiseKb.B ?? 0) - (x.rssRiseKb.B ?? 0));
    if (grew.length === 0) continue;
    const table = markdownTable(
      ["operation", "A grows by", "B grows by"],
      grew.map((row) => [row.label, formatKb(row.rssRiseKb.A), formatKb(row.rssRiseKb.B)]),
      ["left", "right", "right"]
    );
    lines.push(`${dataset.name}:`, "", table, "");
  }
  return lines;
}

/** The lines naming each build's own run-to-run variation of one case. */
function variationNotes(prefix, row) {
  return Object.entries(row.comparison?.unstable ?? {}).map(([build, unstable]) => {
    const first = unstable.diffs?.[0];
    const example = first
      ? ` (${unstable.totalDiffs} difference(s), e.g. ${first.path}: ${first.a} | ${first.b})`
      : "";
    return `${prefix}: ${build} answers differently from one process to the next${example}; A and B are compared with that variation set aside`;
  });
}

function notableNotes(report) {
  return report.datasets.flatMap((dataset) =>
    dataset.rows.flatMap((row) => {
      const prefix = `${dataset.name} / ${row.label}`;
      const lines = [];
      if (row.aError) lines.push(`${prefix}: A rejected: ${row.aError}`);
      if (row.bError) lines.push(`${prefix}: B rejected: ${row.bError}`);
      return [...lines, ...variationNotes(prefix, row)];
    })
  );
}

function differencesSection(report) {
  const different = report.datasets.flatMap((dataset) =>
    dataset.rows
      .filter((row) => row.comparison && !row.comparison.identical)
      .map((row) => ({ dataset: dataset.name, row }))
  );
  const lines = ["## Output differences (A vs B)", ""];
  if (different.length === 0) {
    lines.push("None: every operation both builds answer returned identical output.", "");
  }
  for (const { dataset, row } of different) {
    lines.push(
      `- ${dataset} / ${row.label}: ${row.comparison.totalDiffs} difference(s)`,
      ...row.comparison.diffs.map((diff) => `    ${diff.path}: A ${diff.a} | B ${diff.b}`)
    );
  }
  const notable = notableNotes(report);
  if (notable.length > 0) {
    lines.push(
      "",
      "Operations that answered an error or varied between processes:",
      ...notable.map((line) => `- ${line}`)
    );
  }
  lines.push("");
  return lines;
}

function renderReport(report) {
  return [
    ...reportHeader(report),
    ...report.datasets.flatMap(datasetSection),
    ...rssSection(report),
    ...rssGrowthSection(report),
    ...differencesSection(report)
  ].join("\n");
}

/* ---------- Main ---------- */

/** The fixture, generated on first use: a dataset of its own and the stand-in for a missing stash. */
function createFixtureProvider(settings) {
  let fixture = null;
  return {
    get() {
      if (fixture === null) {
        log(`generating fixture (${settings.fixtureCommits} commits) ...`);
        const made = generateFixture(settings.fixtureCommits);
        fixture = { ...made, facts: deriveFacts(made.repo) };
      }
      return fixture;
    },
    current: () => fixture
  };
}

function listDatasets(settings) {
  const taken = new Set();
  const datasets = [];
  if (settings.fixture) datasets.push({ name: uniqueName("fixture", taken), generated: true });
  for (const repo of settings.repos) {
    const resolved = fs.realpathSync(repo);
    datasets.push({
      name: uniqueName(path.basename(resolved), taken),
      path: resolved,
      generated: false
    });
  }
  return datasets;
}

function newReport(settings, builds) {
  return {
    schema: 1,
    createdAt: new Date().toISOString(),
    host: {
      cpus: os.cpus().length,
      node: process.version,
      platform: `${process.platform}-${process.arch}`
    },
    config: { ...settings, a: builds.A.path, b: builds.B.path },
    builds,
    datasets: []
  };
}

function factsSummary(facts) {
  return {
    commitCount: facts.commitCount,
    head: facts.head,
    many: facts.many ? { hash: facts.many.hash, files: facts.many.files } : null,
    largeFile: facts.largeFile,
    blameFile: facts.blameFile,
    churn: facts.churn,
    rename: facts.rename,
    tag: facts.tag,
    stashes: facts.stashes.length,
    worktrees: facts.worktreeCount
  };
}

/** The facts and plan of a dataset, with the snapshot that proves a real repository stayed untouched. */
function prepareDataset(env, dataset) {
  let guardDir = null;
  let before = null;
  if (dataset.generated) {
    dataset.path = env.fixtures.get().repo;
  } else {
    guardDir = gitCommonDir(dataset.path);
    before = snapshotTree(guardDir);
  }
  const facts = dataset.generated ? env.fixtures.get().facts : deriveFacts(dataset.path);
  const needsFixture = facts.stashes.length === 0 || facts.worktreeCount < 2;
  const plan = buildPlan(dataset.path, facts, needsFixture ? env.fixtures.get() : null);
  if (env.only !== null) plan.cases = plan.cases.filter((c) => env.only.test(c.label));
  return { facts, plan, guardDir, before };
}

function printPlan(dataset, plan) {
  console.log(`${dataset.name} (${dataset.path})`);
  for (const c of plan.cases) console.log(`  ${c.label}  -> ${c.fn}`);
  for (const s of plan.skipped) console.log(`  skipped ${s.label}: ${s.reason}`);
}

/** Measure one dataset into its report entry, or print its plan (and return null) for `--list`. */
function runDataset(env, dataset) {
  const { facts, plan, guardDir, before } = prepareDataset(env, dataset);
  if (env.settings.list) {
    printPlan(dataset, plan);
    return null;
  }
  log(`${dataset.name}: ${plan.cases.length} operations, ${facts.commitCount} commits`);
  const { rows, rss } = measureDataset(env.settings, env.builds, env.workDir, dataset, plan);
  return {
    name: dataset.name,
    path: dataset.path,
    generated: dataset.generated,
    guard: before === null ? null : diffSnapshots(before, snapshotTree(guardDir)),
    facts: factsSummary(facts),
    skipped: plan.skipped,
    rows,
    rss
  };
}

function resultsFile(settings, report) {
  if (settings.out !== null) return settings.out;
  const stamp = report.createdAt.replace(/[:.]/g, "-");
  return path.join(root, "node_modules", ".cache", "ggl-bench-engines", `engines-${stamp}.json`);
}

function main(settings) {
  const builds = {
    A: describeAddon("A", settings.a),
    B: describeAddon("B", settings.b ?? defaultCandidateAddon(root))
  };
  const workDir = fs.mkdtempSync(path.join(os.tmpdir(), "ggl-bench-engines-run-"));
  const fixtures = createFixtureProvider(settings);
  const env = {
    settings,
    builds,
    workDir,
    fixtures,
    only: settings.only === null ? null : new RegExp(settings.only)
  };

  try {
    const report = newReport(settings, builds);
    for (const dataset of listDatasets(settings)) {
      const entry = runDataset(env, dataset);
      if (entry !== null) report.datasets.push(entry);
    }
    if (settings.list) return;

    const outFile = resultsFile(settings, report);
    fs.mkdirSync(path.dirname(outFile), { recursive: true });
    fs.writeFileSync(outFile, `${JSON.stringify(report, null, 1)}\n`);
    console.log(renderReport(report));
    console.log(`Results: ${outFile}`);
    if (fixtures.current() !== null && settings.keepFixture) {
      console.log(`Fixture kept at ${fixtures.current().repo}`);
    }
  } finally {
    fs.rmSync(workDir, { recursive: true, force: true });
    const fixture = fixtures.current();
    if (fixture !== null && !settings.keepFixture) {
      fs.rmSync(fixture.root, { recursive: true, force: true });
    }
  }
}

function parseCommandLine() {
  try {
    return parseBenchArgs(process.argv.slice(2), process.env, {
      defaultB: defaultCandidateAddon(root)
    });
  } catch (error) {
    console.error(`${error.message}\n\n${USAGE}`);
    process.exit(2);
  }
}

const commandLine = parseCommandLine();
try {
  if (commandLine.help) console.log(USAGE);
  else if (commandLine.worker === null) main(commandLine);
  else await runWorker(commandLine.worker);
} catch (error) {
  console.error(error);
  process.exitCode = 1;
}
