// SPDX-License-Identifier: AGPL-3.0-or-later

/** Types for `bench-engines-lib.mjs`, so the TypeScript test suite can import it. */

export const DEFAULT_ROUNDS: number;
export const DEFAULT_REPS: number;
export const DEFAULT_WARMUP: number;
export const DEFAULT_FIXTURE_COMMITS: number;
export const NOISE_RATIO: number;
export const NOISE_FLOOR_MS: number;
export const USAGE: string;

export function defaultCandidateAddon(root: string, platform?: string, arch?: string): string | null;

export function median(samples: readonly number[]): number;
export function percentile(samples: readonly number[], p: number): number;
export type SampleSummary = {
  n: number;
  min: number | null;
  median: number | null;
  p90: number | null;
  max: number | null;
  mean: number | null;
};
export function summarizeSamples(samples: readonly number[]): SampleSummary;
export function geometricMean(values: readonly number[]): number | null;

export function ratio(b: number | null | undefined, a: number | null | undefined): number | null;
export function formatMs(value: number | null | undefined): string;
export function formatRatio(value: number | null | undefined): string;
export function formatKb(kb: number | null | undefined): string;
export function verdict(medianA: number, medianB: number): "slower" | "faster" | "same" | "n/a";
export function markdownTable(
  headers: readonly string[],
  rows: readonly (readonly unknown[])[],
  align?: readonly ("left" | "right")[]
): string;

export type BenchConfig = {
  help: boolean;
  list: boolean;
  worker: string | null;
  a: string | null;
  b: string | null;
  repos: string[];
  fixture: boolean;
  keepFixture: boolean;
  fixtureCommits: number;
  rounds: number;
  reps: number;
  warmup: number;
  only: string | null;
  out: string | null;
  timeoutMs: number;
};
export function parseBenchArgs(
  argv: readonly string[],
  env?: Readonly<Record<string, string | undefined>>,
  options?: { defaultB?: string | null }
): BenchConfig;

export type DiffEntry = { path: string; a: unknown; b: unknown };
export type Comparison = {
  identical: boolean;
  keyOrderOnly: boolean;
  unordered?: boolean;
  volatile?: boolean;
  totalDiffs: number;
  diffs: DiffEntry[];
};
export function sha256(text: string | Uint8Array): string;
export function canonicalize(value: unknown): unknown;
export function canonicalizeUnordered(value: unknown): unknown;
export function brief(value: unknown, limit?: number): string;
export function compareOutputs(
  textA: string,
  textB: string,
  maxDiffs?: number,
  options?: { unordered?: boolean; ignorePaths?: ReadonlySet<string> }
): Comparison;
export function diffPaths(textA: string, textB: string): Set<string>;

export function blameCommitsFromPorcelain(raw: string): (string | null)[];
export function blameCommitsFromEngine(json: string | { hunks?: { commitHash: string; lines: unknown[] }[] }): string[];
export function countBlameMismatches(expected: readonly unknown[], actual: readonly unknown[]): number;

export type DatasetRow = {
  label: string;
  a: SampleSummary | null;
  b: SampleSummary | null;
  ratio: number | null;
  verdict: string;
  identical: string;
};
export function renderDatasetTable(rows: readonly DatasetRow[]): string;
export function identicalCell(comparison: Comparison | null): string;

export type SnapshotDifference = { added: string[]; removed: string[]; changed: string[] };
export function diffSnapshots(
  before: ReadonlyMap<string, string>,
  after: ReadonlyMap<string, string>
): SnapshotDifference;
export function snapshotsEqual(difference: SnapshotDifference): boolean;
