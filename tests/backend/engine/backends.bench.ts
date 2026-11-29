// SPDX-License-Identifier: AGPL-3.0-or-later

import * as cp from "node:child_process";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";

import { type SimpleGit, simpleGit } from "simple-git";

import { type EngineAddon, loadEngineAddon } from "@/backend/engine/addon";
import { type BlameDeps, readBlame } from "@/backend/engine/blame";
import {
  createRepoReader,
  didEngineDeclineRead,
  didEngineFailRead,
  didEngineServeRead,
  type RepoReader,
  resetEngineServedRead
} from "@/backend/engine/index";
import { readActivityHeatmap, readAuthorStats, type StatsDeps } from "@/backend/engine/stats";

/**
 * Engine against `git` CLI, on the same reads, through the same seam.
 *
 * `createRepoReader`, `readBlame` and `readAuthorStats`/`readActivityHeatmap`
 * take the backend preference and addon provider as arguments, so every arm
 * here runs the *extension's own* code path — not a hand-rolled approximation
 * of what the extension does. Anything these numbers show is what a user would
 * feel.
 *
 *   pnpm run bench:backends
 *   GGL_BENCH_REPO=/path/to/repo pnpm run bench:backends
 *   GGL_BENCH_REPO=/path/to/repo GGL_BENCH_BASELINE_ADDON=/path/to/old.node pnpm run bench:backends
 *
 * The engine side needs a built addon (`pnpm run engine:build:release`);
 * without one the engine arm is omitted and the CLI numbers still stand on
 * their own. Point `GGL_BENCH_REPO` at a real repository to measure that
 * instead of the generated one — the synthetic fixture is comparable across
 * runs and machines, a real repository is representative of one workload.
 */

/** Commits in the generated fixture. `git fast-import` makes this cheap. */
const FIXTURE_COMMITS = Number(process.env.GGL_BENCH_COMMITS ?? 2000);
/** Branches and tags, so the ref scan has something to do. */
const FIXTURE_BRANCHES = 40;
const FIXTURE_TAGS = 120;

let repoPath: string;
let generated: string | null = null;
let git: SimpleGit;
let headHash: string;
let olderHash: string;

/**
 * A repository with a history worth measuring, built through `fast-import`
 * rather than a few thousand `git commit` invocations — seconds instead of
 * minutes, and the shape is identical every time so two runs are comparable.
 */
function generateRepository(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "ggl-bench-"));
  cp.execFileSync("git", ["init", "--quiet", "-b", "main", dir]);

  const stream: string[] = [];
  const mark = (n: number) => `:${n}`;
  for (let i = 1; i <= FIXTURE_COMMITS; i++) {
    const when = 1600000000 + i * 60;
    stream.push(
      `commit refs/heads/main`,
      `mark ${mark(i)}`,
      `author Bench <bench@example.invalid> ${when} +0000`,
      `committer Bench <bench@example.invalid> ${when} +0000`,
      `data <<EOM\ncommit ${i}\n\nA body line so commit bodies have something to read.\nEOM`,
      ...(i > 1 ? [`from ${mark(i - 1)}`] : []),
      `M 100644 inline file-${i % 50}.txt`,
      `data <<EOM\ncontents ${i}\nEOM`,
      ""
    );
  }
  // Branches and tags spread across the history, so a ref scan is not trivial.
  for (let b = 0; b < FIXTURE_BRANCHES; b++) {
    const at = Math.max(1, Math.floor((FIXTURE_COMMITS / FIXTURE_BRANCHES) * (b + 1)));
    stream.push(`reset refs/heads/branch-${b}`, `from ${mark(at)}`, "");
  }
  for (let t = 0; t < FIXTURE_TAGS; t++) {
    const at = Math.max(1, Math.floor((FIXTURE_COMMITS / FIXTURE_TAGS) * (t + 1)));
    stream.push(`reset refs/tags/v0.0.${t}`, `from ${mark(at)}`, "");
  }

  cp.execFileSync("git", ["fast-import", "--quiet"], { cwd: dir, input: stream.join("\n") });
  cp.execFileSync("git", ["reset", "--hard", "--quiet", "main"], { cwd: dir });
  // Packed, because an unpacked object store measures loose-object IO rather
  // than either backend.
  cp.execFileSync("git", ["gc", "--quiet", "--aggressive"], { cwd: dir });
  // A remote, because the fixture is otherwise unrepresentative in a way that
  // silently distorts the result: simple-git adds ~50 ms to any git command
  // that produces empty stdout, so a repository with no remotes makes
  // `git remote -v` — and therefore the whole CLI repo-info read — look 50 ms
  // slower than it is anywhere real.
  cp.execFileSync("git", ["remote", "add", "origin", "https://example.invalid/bench.git"], {
    cwd: dir
  });
  return dir;
}

/** Timed runs per operation, after an untimed warm-up. Odd, so the median is a real sample. */
const RUNS = Number(process.env.GGL_BENCH_RUNS ?? 11);

/**
 * A baseline engine build to measure beside the current one, as a path to its
 * `.node` file (for example the one inside a released `.vsix`). Optional: with
 * it unset the benchmark is the two-column comparison it always was.
 */
const BASELINE_PATH = process.env.GGL_BENCH_BASELINE_ADDON ?? "";

type ArmKey = "cli" | "baseline" | "engine";

/** How many calls of one addon export finished, and how many threw. */
type Probe = { resolved: number; threw: number };

/** The addon exports the blame and Statistics seams call, which the probe counts. */
const PROBED_EXPORTS = ["loadBlame", "authorStats", "activityHeatmap"];

/**
 * An addon whose blame and Statistics exports count their outcomes. Those two
 * seams do not record whether the engine served them the way `createRepoReader`
 * does, and "the engine's export returned" is exactly the fact the benchmark
 * needs. An export the addon lacks stays missing, so the seam sees what it
 * would see in production and falls back.
 */
function probeAddon(addon: EngineAddon): { addon: EngineAddon; probe: Probe } {
  const probe: Probe = { resolved: 0, threw: 0 };
  const wrapped = new Proxy(addon, {
    get(target, property) {
      const member: unknown = Reflect.get(target, property);
      if (typeof member !== "function" || !PROBED_EXPORTS.includes(String(property))) return member;
      return async (...args: unknown[]) => {
        try {
          const payload: unknown = await Reflect.apply(member, target, args);
          probe.resolved++;
          return payload;
        } catch (error: unknown) {
          probe.threw++;
          throw error;
        }
      };
    }
  });
  return { addon: wrapped, probe };
}

/** One way of serving the same operations: the Git CLI, or one engine build. */
type Arm = {
  key: ArmKey;
  label: string;
  reader: RepoReader;
  blame: BlameDeps;
  stats: StatsDeps;
  /** Null for the CLI arm, which never loads an addon. */
  addon: EngineAddon | null;
  probe: Probe;
};

type Case = {
  name: string;
  /** Which seam serves it: `createRepoReader`, `readBlame` or the Statistics reads. */
  kind: "reader" | "blame" | "stats";
  run: (arm: Arm) => Promise<unknown>;
  /** Addon exports an arm needs for this to be an engine read at all. */
  needs?: readonly (keyof EngineAddon)[];
};

let arms: Arm[] = [];
let blameFile = "";
let blameRev = "";
let largeCommit: { hash: string; files: number } = { hash: "", files: 0 };

/** An addon loaded from a path, the way the production loader does but without its version check. */
function loadAddonFile(file: string): EngineAddon {
  const holder = { exports: {} as EngineAddon };
  process.dlopen(holder as unknown as NodeJS.Module, path.resolve(file));
  return holder.exports;
}

function makeArm(key: ArmKey, label: string, addon: EngineAddon | null): Arm {
  const wrapped = addon === null ? null : probeAddon(addon);
  const provider = () => wrapped?.addon ?? null;
  const backend = () => (key === "cli" ? ("git-cli" as const) : ("auto" as const));
  return {
    key,
    label,
    addon,
    probe: wrapped?.probe ?? { resolved: 0, threw: 0 },
    // The baseline gets its addon injected; the current build goes through the
    // production loader, which is what ships.
    reader: createRepoReader({
      preference: backend(),
      gitPath: "git",
      ...(key === "baseline" ? { addonProvider: provider } : {})
    }),
    blame: {
      backend,
      // Git is taken to have accepted the repository: the benchmark reads a
      // repository its own user chose.
      isVerified: () => true,
      addonProvider: provider
    },
    stats: { backend, isVerified: () => true, addonProvider: provider }
  };
}

function gitText(args: string[]): string {
  return cp.execFileSync("git", args, { cwd: repoPath, encoding: "utf8", maxBuffer: 1 << 30 });
}

/** Source extensions worth blaming: files with real history, not data or translations. */
const BLAME_EXTENSIONS = new Set([".c", ".h", ".ts", ".tsx", ".js", ".py", ".rs", ".go", ".java"]);

/** The largest source file at HEAD under 1 MiB (falling back to any blob under 1 MiB for fixtures). */
function pickBlameFile(): string {
  let bestSource = { size: 0, file: "" };
  let bestAny = { size: 0, file: "" };
  for (const record of gitText(["ls-tree", "-r", "-l", "-z", "HEAD"]).split("\0")) {
    const match = /^\d+ blob [0-9a-f]+\s+(\d+)\t([\s\S]*)$/.exec(record);
    if (match === null) continue;
    const size = Number(match[1]);
    const file = match[2] ?? "";
    if (size >= 1 << 20 || size === 0) continue;
    if (size > bestAny.size) bestAny = { size, file };
    if (BLAME_EXTENSIONS.has(path.extname(file)) && size > bestSource.size) {
      bestSource = { size, file };
    }
  }
  return bestSource.file !== "" ? bestSource.file : bestAny.file;
}

/** The non-merge commit with the most changed files among the newest `window`. */
function pickLargeCommit(window: number): { hash: string; files: number } {
  const log = gitText([
    "log",
    "-n",
    String(window),
    "--no-merges",
    "--format=%x01%H",
    "--name-only"
  ]);
  let best = { hash: headHash, files: 0 };
  for (const chunk of log.split("\x01").slice(1)) {
    const [hash, ...rest] = chunk.split("\n");
    const files = rest.filter((line) => line !== "").length;
    if (hash !== undefined && files > best.files) best = { hash: hash.trim(), files };
  }
  return best;
}

function setUp(): void {
  const provided = process.env.GGL_BENCH_REPO;
  if (provided !== undefined && provided !== "") {
    repoPath = fs.realpathSync(provided);
  } else {
    generated = generateRepository();
    repoPath = generated;
  }
  git = simpleGit({ baseDir: repoPath, binary: "git" });

  const log = gitText(["log", "--format=%H", "-n", "40"]).trim().split("\n");
  headHash = log[0] ?? "";
  olderHash = log[log.length - 1] ?? headHash;
  blameRev = headHash;
  blameFile = process.env.GGL_BENCH_BLAME_FILE ?? pickBlameFile();
  const chosen = process.env.GGL_BENCH_COMMIT;
  largeCommit =
    chosen !== undefined && chosen !== ""
      ? { hash: chosen, files: -1 }
      : pickLargeCommit(Number(process.env.GGL_BENCH_LARGE_WINDOW ?? 1000));

  const current = loadEngineAddon();
  arms = [makeArm("cli", "git CLI", null)];
  if (BASELINE_PATH !== "")
    arms.push(makeArm("baseline", "baseline", loadAddonFile(BASELINE_PATH)));
  if (current !== null) arms.push(makeArm("engine", "engine", current));
}

/** The arguments every `loadCommits` case shares, so every arm asks the same question. */
function commitsArgs(maxCommits: number) {
  return {
    repoPath,
    git,
    hard: false,
    maxCommits,
    // The show-all load: no branch filter, which is what opening the graph
    // does and the shape the engine is allowed to serve.
    branchName: "",
    dateType: "Commit Date" as const,
    showUncommittedChanges: true,
    showRemoteBranches: true,
    showTags: true
  };
}

const SEARCH_TERM = process.env.GGL_BENCH_SEARCH ?? "fix";

function buildCases(): Case[] {
  return [
    {
      name: "view load (repo info + first 250)",
      kind: "reader",
      run: async ({ reader }) => {
        await reader.loadRepoInfo({ repoPath, showStashes: true, git });
        return reader.loadCommits(commitsArgs(250));
      }
    },
    {
      name: "loadRepoInfo",
      kind: "reader",
      run: ({ reader }) => reader.loadRepoInfo({ repoPath, showStashes: true, git })
    },
    {
      name: "load more (1,000 commits)",
      kind: "reader",
      run: ({ reader }) => reader.loadCommits(commitsArgs(1000))
    },
    {
      name: "commit details (HEAD)",
      kind: "reader",
      run: ({ reader }) =>
        reader.loadCommitDetails({ repoPath, git, commitHash: headHash, dateType: "Commit Date" })
    },
    {
      name: `commit details (large, ${largeCommit.files} files)`,
      kind: "reader",
      run: ({ reader }) =>
        reader.loadCommitDetails({
          repoPath,
          git,
          commitHash: largeCommit.hash,
          dateType: "Commit Date"
        })
    },
    {
      name: "commit comparison (40 apart)",
      kind: "reader",
      run: ({ reader }) =>
        reader.loadCommitComparison({
          repoPath,
          git,
          commitHash: headHash,
          baseRef: olderHash,
          compareRef: headHash,
          dateType: "Commit Date"
        })
    },
    {
      name: `search all history ("${SEARCH_TERM}")`,
      kind: "reader",
      run: ({ reader }) =>
        reader.searchCommits({
          repoPath,
          git,
          query: SEARCH_TERM,
          maxResults: 50,
          showRemoteBranches: true,
          showTags: true,
          branches: null,
          authors: null,
          tags: null,
          dateType: "Commit Date" as const
        })
    },
    { name: "remote url", kind: "reader", run: ({ reader }) => reader.getRemoteUrl(repoPath) },
    {
      name: `blame (${blameFile})`,
      kind: "blame",
      needs: ["loadBlame"],
      run: async (arm) => {
        const result = await readBlame(
          git,
          repoPath,
          { filePath: blameFile, rev: blameRev },
          arm.blame
        );
        // A blame that errors or refuses the file is not a measurement.
        if (result.state !== "lines") throw new Error(`blame returned state ${result.state}`);
        return result;
      }
    },
    {
      name: "statistics (authors + activity)",
      kind: "stats",
      needs: ["authorStats", "activityHeatmap"],
      run: async (arm) => {
        const [authors, activity] = await Promise.all([
          readAuthorStats(repoPath, arm.stats),
          readActivityHeatmap(repoPath, arm.stats)
        ]);
        if (authors.state !== "ok" || activity.state !== "ok") throw new Error("unavailable");
        return [authors, activity];
      }
    }
  ];
}

/** What an arm did for one operation: its samples, or why it has none. */
type Cell =
  | { status: "ok"; samples: number[] }
  | { status: "fallback" | "n/a" | "failed"; samples: never[] };

/**
 * Runs one untimed pass and says whether the arm's own backend served it.
 * Without this a decline reads as a 1.0x speedup, because both columns are
 * then timing the same CLI code.
 */
async function classify(testCase: Case, arm: Arm): Promise<Cell["status"]> {
  if (arm.key === "cli") {
    if (testCase.kind === "stats") return "n/a"; // Statistics is engine-only: no CLI twin.
    await testCase.run(arm);
    return "ok";
  }
  if (testCase.needs?.some((member) => typeof arm.addon?.[member] !== "function")) {
    return "n/a";
  }
  resetEngineServedRead();
  const before = { ...arm.probe };
  try {
    await testCase.run(arm);
  } catch {
    return "failed";
  }
  if (testCase.kind === "reader") {
    return didEngineServeRead() && !didEngineFailRead() && !didEngineDeclineRead()
      ? "ok"
      : "fallback";
  }
  return arm.probe.resolved > before.resolved && arm.probe.threw === before.threw
    ? "ok"
    : "fallback";
}

/**
 * Times every arm that serves the operation, alternating the order each round
 * so drift in machine load lands on all of them. Each arm has had one untimed
 * pass first (`classify`), which opens its repository handle.
 */
async function measure(testCase: Case): Promise<Map<ArmKey, Cell>> {
  const cells = new Map<ArmKey, Cell>();
  const timed: Arm[] = [];
  for (const arm of arms) {
    const status = await classify(testCase, arm);
    if (status === "ok") {
      cells.set(arm.key, { status, samples: [] });
      timed.push(arm);
    } else {
      cells.set(arm.key, { status, samples: [] });
    }
  }
  for (let round = 0; round < RUNS; round++) {
    for (let offset = 0; offset < timed.length; offset++) {
      const arm = timed[(round + offset) % timed.length];
      if (arm === undefined) continue;
      const started = performance.now();
      await testCase.run(arm);
      const elapsed = performance.now() - started;
      const cell = cells.get(arm.key);
      if (cell?.status === "ok") cell.samples.push(elapsed);
    }
  }
  return cells;
}

function median(samples: number[]): number {
  const sorted = [...samples].sort((a, b) => a - b);
  return sorted[(sorted.length - 1) >> 1] ?? Number.NaN;
}

function pad(text: string, width: number, right = false): string {
  return right ? text.padStart(width) : text.padEnd(width);
}

function ms(value: number): string {
  return `${value < 10 ? value.toFixed(2) : value.toFixed(1)} ms`;
}

const STATUS_TEXT = { fallback: "CLI fallback", "n/a": "n/a", failed: "failed" } as const;

function describe(cell: Cell | undefined): string {
  if (cell === undefined) return "-";
  return cell.status === "ok" ? ms(median(cell.samples)) : STATUS_TEXT[cell.status];
}

function speedup(from: Cell | undefined, to: Cell | undefined): string {
  if (from?.status !== "ok" || to?.status !== "ok") return "-";
  return `${(median(from.samples) / median(to.samples)).toFixed(1)}x`;
}

function spread(cell: Cell | undefined): string {
  if (cell?.status !== "ok") return "-";
  const sorted = [...cell.samples].sort((a, b) => a - b);
  return `${ms(sorted[0] ?? Number.NaN)}-${ms(sorted[sorted.length - 1] ?? Number.NaN)}`;
}

function versionOf(addon: EngineAddon | null): string {
  try {
    return addon === null ? "not built" : addon.engineVersion();
  } catch {
    return "unknown";
  }
}

async function main(): Promise<void> {
  setUp();
  const baseline = arms.find((arm) => arm.key === "baseline");
  const current = arms.find((arm) => arm.key === "engine");

  console.log(`repository   ${repoPath}`);
  console.log(
    `commits      ${gitText(["rev-list", "--count", "HEAD"]).trim()} (HEAD ${headHash.slice(0, 10)})`
  );
  console.log(`git          ${gitText(["--version"]).trim()}`);
  console.log(
    `runs         ${RUNS} timed, median reported, one untimed pass first; arms alternate`
  );
  console.log(
    `engine       ${current ? `current build ${versionOf(current.addon)}` : "NOT BUILT - run pnpm run engine:build"}`
  );
  if (baseline) console.log(`baseline     ${versionOf(baseline.addon)} (${BASELINE_PATH})`);
  console.log(`blame        ${blameFile} at ${blameRev.slice(0, 10)}`);
  console.log("");

  const columns = arms.map((arm) => arm.key);
  const results: [Case, Map<ArmKey, Cell>][] = [];
  for (const testCase of buildCases()) results.push([testCase, await measure(testCase)]);

  const header =
    pad("operation", 44) +
    columns
      .map((key) => pad(arms.find((arm) => arm.key === key)?.label ?? key, 16, true))
      .join("") +
    (baseline && current ? pad("now vs baseline", 17, true) : "") +
    (current ? pad("now vs CLI", 12, true) : "");
  console.log(header);
  console.log("-".repeat(header.length));
  for (const [testCase, cells] of results) {
    console.log(
      pad(testCase.name, 44) +
        columns.map((key) => pad(describe(cells.get(key)), 16, true)).join("") +
        (baseline && current
          ? pad(speedup(cells.get("baseline"), cells.get("engine")), 17, true)
          : "") +
        (current ? pad(speedup(cells.get("cli"), cells.get("engine")), 12, true) : "")
    );
  }

  console.log("");
  console.log("fastest-slowest sample per cell");
  for (const [testCase, cells] of results) {
    console.log(
      pad(testCase.name, 44) + columns.map((key) => pad(spread(cells.get(key)), 26, true)).join("")
    );
  }

  const declined = results.some(([, cells]) =>
    [...cells.values()].some((cell) => cell.status === "fallback")
  );
  if (declined) {
    console.log("");
    console.log("Cells marked `CLI fallback` are an engine declining the read and the CLI");
    console.log("answering it, so they time the CLI, not the engine. `n/a` is an export the");
    console.log("build does not have, or an operation with no Git CLI twin.");
  }

  for (const arm of arms) arm.addon?.closeAllRepositories();
  if (generated !== null) fs.rmSync(generated, { recursive: true, force: true });
}

main().catch((error: unknown) => {
  console.error(error);
  process.exitCode = 1;
});
